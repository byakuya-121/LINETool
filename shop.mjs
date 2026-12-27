// 期間パスの販売。支払いは PayPay の画面で行う（PayPay for Developers の Web ペイメント）。
// 購入と同意の記録は暗号化して1つのファイルに残す。PayPay には LINE のユーザーID を渡さず、注文番号だけを渡す。
// PayPay の通知（Webhook）には署名がなく偽造できるので使わない。払われたかは、毎回こちらから PayPay に聞く。
import { createCipheriv, createDecipheriv, createHash, createHmac, randomInt, randomBytes, scryptSync } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// 値段を変えるときは index.html の Shop の表示も直す
export const SHOP_PLANS = {
  day: { name: "1日パス", yen: 50, days: 1 },
  week: { name: "1週間パス", yen: 150, days: 7 },
  month: { name: "1か月パス", yen: 620, days: 30 },
};
const OPEN_PER_HOUR = 10; // 支払い画面を作れる回数（1人あたり）
const OPEN_KEEP_MS = 14 * DAY; // 払われなかった注文を残す期間
const SWEEP_MS = Number(process.env.SHOP_SWEEP_MS) || 20_000; // 支払い待ちの注文を PayPay に聞く間隔
const WAIT_MS = 10 * 60 * 1000; // 支払い画面の期限が切れたあとも、これだけは待つ
const REFUND_CHECK_MS = Number(process.env.SHOP_REFUND_MS) || HOUR; // 返金されていないかを確かめる間隔
const HOSTS = { live: "https://apigw.paypay.ne.jp", test: "https://apigw.sandbox.paypay.ne.jp" };

const fail = (status, message) => Object.assign(new Error(message), { status });

export async function createShop({ dir, secret, apiKey, apiSecret, merchantId, live, contact, seller, consentText }) {
  const orders = new Map(); // 注文番号 → 注文
  const file = dir ? join(dir, "sales.bin") : "";
  const test = !live;
  const consent = createHash("sha256").update(consentText).digest("hex").slice(0, 16); // どの文面に同意したか
  const problems = [
    !apiKey && "PAYPAY_API_KEY がありません",
    !apiSecret && "PAYPAY_API_SECRET がありません",
    !merchantId && "PAYPAY_MERCHANT_ID がありません",
    !contact && "SHOP_CONTACT（問い合わせ先）がありません",
    !consentText && "同意の文面を読み取れません",
  ].filter(Boolean);
  let key = null;
  if (!dir || secret.length < 32) problems.push("購入の記録を残せません（GUARD_DIR と、32文字以上の GUARD_KEY が必要です）");
  else {
    key = scryptSync(secret, "linetool-shop", 32);
    try {
      await mkdir(dir, { recursive: true });
      const b = await readFile(file);
      const d = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12), { authTagLength: 16 });
      d.setAuthTag(b.subarray(12, 28));
      for (const o of JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8"))) orders.set(o.id, o);
    } catch (e) {
      if (e.code !== "ENOENT") { // 読めない記録を空のデータで上書きしないよう、販売ごと止める
        key = null;
        problems.push("購入の記録を読めません（GUARD_KEY を変えた場合は、元に戻してください）");
      }
    }
  }
  if (problems.length) console.warn(`期間パスの販売は使えません: ${problems.join(" / ")}`);

  // ---------- 保存 ----------
  let version = 0;
  let saved = 0;
  let saving = Promise.resolve();
  // 今の内容がファイルに残ったら終わる。失敗したら投げる（保存できるまで、次の確認でやり直す）
  function flush() {
    const run = saving.then(async () => {
      if (saved === version) return;
      if (!key) throw fail(503, "購入の記録を保存できません");
      const now = version;
      for (const [id, o] of orders) if (!o.paidAt && Date.now() - o.createdAt > OPEN_KEEP_MS) orders.delete(id);
      const iv = randomBytes(12);
      const c = createCipheriv("aes-256-gcm", key, iv);
      const body = Buffer.concat([c.update(JSON.stringify([...orders.values()]), "utf8"), c.final()]);
      await writeFile(`${file}.tmp`, Buffer.concat([iv, c.getAuthTag(), body]), { mode: 0o600 });
      await rename(`${file}.tmp`, file);
      saved = now;
    });
    saving = run.catch((e) => console.warn(`購入の記録を保存できませんでした: ${e.code ?? e.message}`));
    return run;
  }

  // ---------- 有効期限 ----------
  // 期限は保存せず、支払い済みの注文から毎回計算する。残っているときに買った分は、後ろに足す。
  function passOf(mid) {
    let until = 0;
    let kind = "local";
    const mine = [...orders.values()].filter((o) => o.mid === mid && o.paidAt && !o.refunded && !o.test).sort((a, b) => a.paidAt - b.paidAt);
    for (const o of mine) {
      until = Math.max(until, o.paidAt) + o.days * DAY + (o.extraMs ?? 0);
      kind = o.plan;
    }
    return { kind, until };
  }

  // ---------- PayPay ----------
  // 署名の作り方: https://www.paypay.ne.jp/opa/doc/jp/v1.0/api_authorization.html
  async function paypay(method, path, body) {
    const type = body ? "application/json;charset=UTF-8" : "empty";
    const text = body ? JSON.stringify(body) : "";
    const hash = body ? createHash("md5").update(type).update(text).digest("base64") : "empty";
    const nonce = randomBytes(6).toString("hex");
    const epoch = String(Math.floor(Date.now() / 1000));
    const mac = createHmac("sha256", apiSecret).update([path, method, nonce, epoch, type, hash].join("\n")).digest("base64");
    let res;
    try {
      res = await fetch(`${test ? HOSTS.test : HOSTS.live}${path}`, {
        method,
        headers: {
          authorization: `hmac OPA-Auth:${apiKey}:${mac}:${nonce}:${epoch}:${hash}`,
          "x-assume-merchant": merchantId,
          ...(body ? { "content-type": type } : {}),
        },
        body: body ? text : undefined,
        signal: AbortSignal.timeout(20000),
      });
    } catch {
      throw fail(502, "PayPay につながりませんでした。少し待ってからお試しください");
    }
    const json = await res.json().catch(() => ({}));
    const code = String(json?.resultInfo?.code ?? "");
    if (res.ok && code === "SUCCESS") return json.data ?? {};
    if (code !== "DYNAMIC_QR_PAYMENT_NOT_FOUND") console.warn(`PayPay エラー: ${res.status} ${code}`);
    throw Object.assign(fail(502, "PayPay でエラーが起きました。少し待ってからお試しください"), { code });
  }

  // PayPay に今の状態を聞いて、注文に反映する。何度呼んでも結果は同じ。
  async function refresh(o) {
    let d = null;
    try {
      d = await paypay("GET", `/v2/codes/payments/${o.id}`);
    } catch (e) {
      if (e.code !== "DYNAMIC_QR_PAYMENT_NOT_FOUND") throw e;
    }
    if (d && (d.merchantPaymentId !== o.id || d.amount?.amount !== o.yen || d.amount?.currency !== "JPY")) {
      console.warn(`注文 ${o.id} の番号か金額が合わないため、反映しませんでした`);
      d = null;
    }
    if (!o.paidAt) {
      if (d?.status === "COMPLETED") {
        o.paidAt = Date.now();
        o.payment = String(d.paymentId ?? "");
        delete o.closed;
        version++;
      } else if (!o.closed && (["FAILED", "EXPIRED", "CANCELED", "REFUNDED"].includes(d?.status) || Date.now() > o.expiresAt + WAIT_MS)) {
        o.closed = true; // もう払われない
        version++;
      }
    } else if (d) {
      const back = (d.refunds?.data ?? []).filter((r) => r.status === "REFUNDED");
      let yen = back.reduce((n, r) => n + (Number(r.amount?.amount) || 0), 0);
      if (d.status === "CANCELED" || (d.status === "REFUNDED" && !back.length)) yen = o.yen;
      if (yen > (o.refundedYen ?? 0)) {
        o.refundedYen = yen;
        if (yen >= o.yen) o.refunded = true; // 全額返金ならパスも終わる。一部返金では終わらない
        version++;
      }
    }
    await flush();
    return o;
  }

  // 買った人が画面を閉じても有効になるよう、支払い待ちの注文を聞いて回る。返金も同じ所で見つける。
  let sweeping = false;
  let refundsAt = 0;
  async function sweep() {
    if (sweeping || problems.length) return;
    sweeping = true;
    try {
      const now = Date.now();
      const list = [...orders.values()].filter((o) => o.test === test && o.expiresAt && !o.paidAt && !o.closed);
      if (now - refundsAt >= REFUND_CHECK_MS) {
        refundsAt = now;
        list.push(...[...orders.values()].filter((o) => o.test === test && o.paidAt && !o.refunded && passOf(o.mid).until > now));
      }
      for (const o of list) {
        await refresh(o).catch(() => {}); // 次の回でやり直す
        await new Promise((r) => setTimeout(r, 200));
      }
      await flush().catch(() => {});
    } finally {
      sweeping = false;
    }
  }
  if (!problems.length) setInterval(sweep, SWEEP_MS).unref();

  const view = (o) => ({ id: o.id, plan: o.plan, name: SHOP_PLANS[o.plan]?.name ?? o.plan, yen: o.yen, createdAt: o.createdAt, paidAt: o.paidAt ?? 0, refunded: !!o.refunded, refundedYen: o.refundedYen ?? 0, extraDays: (o.extraMs ?? 0) / DAY, test: o.test });

  return {
    passOf,
    ready: problems.length === 0,
    test,
    info: () => ({ contact, seller }),
    problems,

    async buy(mid, plan, origin) {
      if (problems.length) throw fail(503, "いまは購入できません");
      const p = Object.hasOwn(SHOP_PLANS, plan) ? SHOP_PLANS[plan] : null;
      if (!p) throw fail(400, "パスの種類を選んでください");
      const now = Date.now();
      if ([...orders.values()].filter((o) => o.mid === mid && !o.paidAt && now - o.createdAt < HOUR).length >= OPEN_PER_HOUR) {
        throw fail(429, "支払い画面を開いた回数が多すぎます。1時間ほど待ってからお試しください");
      }
      const letters = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
      const id = `LT-${Array.from({ length: 12 }, () => letters[randomInt(letters.length)]).join("")}`;
      const o = { id, mid, plan, yen: p.yen, days: p.days, createdAt: now, consent, test, expiresAt: 0 };
      orders.set(id, o);
      try {
        const d = await paypay("POST", "/v2/codes", {
          merchantPaymentId: id,
          codeType: "ORDER_QR",
          amount: { amount: p.yen, currency: "JPY" },
          orderDescription: `Byakuya Bot Tool ${p.name}（${p.days}日間）`,
          requestedAt: Math.floor(now / 1000),
          redirectUrl: `${origin}/shop/return?order=${id}`,
          redirectType: "WEB_LINK",
          isAuthorization: false,
        });
        if (!/^https:\/\//.test(d.url ?? "")) throw fail(502, "支払い画面を作れませんでした");
        o.expiresAt = Number(d.expiryDate) > 0 ? Number(d.expiryDate) * 1000 : now + HOUR;
        version++;
        await flush(); // 記録が残ってから支払いに進ませる
        return { id, url: d.url };
      } catch (e) {
        orders.delete(id);
        throw e;
      }
    },

    // 支払い画面から戻ったときに確かめる
    async check(mid, id) {
      const o = orders.get(id);
      if (!o || o.mid !== mid) throw fail(404, "この注文は、いまログインしているアカウントのものではありません");
      if (!o.paidAt && o.expiresAt && Date.now() - (o.askedAt ?? 0) > 1500) {
        Object.defineProperty(o, "askedAt", { value: Date.now(), writable: true, configurable: true }); // 保存しない
        await refresh(o);
      }
      return { ...view(o), closed: !!o.closed };
    },
    sweep,

    mine: (mid) => [...orders.values()].filter((o) => o.mid === mid && o.paidAt).sort((a, b) => b.paidAt - a.paidAt).slice(0, 10).map(view),
    sales() {
      const paid = [...orders.values()].filter((o) => o.paidAt).sort((a, b) => b.paidAt - a.paidAt);
      const live = paid.filter((o) => !o.test);
      return {
        count: live.length,
        yen: live.reduce((n, o) => n + o.yen - (o.refundedYen ?? 0), 0),
        list: paid.slice(0, 200).map((o) => ({ ...view(o), consent: o.consent, until: passOf(o.mid).until })),
      };
    },
    // 故障などで使えなかった分の延長（1日ずつ）
    async extend(id) {
      const o = orders.get(id);
      if (!o?.paidAt || o.refunded) throw fail(404, "延長できる注文が見つかりません");
      o.extraMs = (o.extraMs ?? 0) + DAY;
      version++;
      await flush();
    },
  };
}
