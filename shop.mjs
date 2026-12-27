// 期間パスの販売。支払いは Stripe の画面で行い、カード情報はこのサーバーを通らない。
// 購入と同意の記録は暗号化して1つのファイルに残す。Stripe には LINE のユーザーID を渡さず、注文番号だけを渡す。
import { createCipheriv, createDecipheriv, createHash, createHmac, randomInt, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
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
const OPEN_KEEP_MS = 14 * DAY; // 払われなかった注文を残す期間（コンビニ払いなど、後から入金される方法に備える）
const SIGN_TOLERANCE_S = 300;

const fail = (status, message) => Object.assign(new Error(message), { status });

export async function createShop({ dir, secret, stripeKey, webhookSecret, contact, seller, consentText }) {
  const orders = new Map(); // 注文番号 → 注文
  const file = dir ? join(dir, "sales.bin") : "";
  const test = !/^(sk|rk)_live_/.test(stripeKey);
  const consent = createHash("sha256").update(consentText).digest("hex").slice(0, 16); // どの文面に同意したか
  const problems = [
    !stripeKey && "STRIPE_SECRET_KEY がありません",
    !webhookSecret && "STRIPE_WEBHOOK_SECRET がありません",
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
  // 今の内容がファイルに残ったら終わる。失敗したら投げる（Stripe には失敗を返し、通知をやり直してもらう）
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

  // ---------- Stripe ----------
  async function stripe(path, params, idempotencyKey) {
    let res;
    try {
      res = await fetch(`https://api.stripe.com/v1/${path}`, {
        method: params ? "POST" : "GET",
        headers: {
          authorization: `Bearer ${stripeKey}`,
          ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
        },
        body: params ? new URLSearchParams(params) : undefined,
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw fail(502, "決済サービスにつながりませんでした。少し待ってからお試しください");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.warn(`Stripe エラー: ${res.status} ${data?.error?.type ?? ""} ${data?.error?.code ?? ""}`);
      throw fail(502, "決済サービスでエラーが起きました。少し待ってからお試しください");
    }
    return data;
  }

  // 支払いが済んだ Checkout を注文に反映する。何度呼ばれても結果は同じ。
  async function settle(session) {
    const o = orders.get(String(session?.client_reference_id ?? ""));
    if (!o || session.id !== o.sessionId) return null;
    if (!o.paidAt && session.payment_status === "paid") {
      if (session.amount_total !== o.yen || session.currency !== "jpy" || session.livemode !== !o.test) {
        console.warn(`注文 ${o.id} の金額か種類が合わないため、有効にしませんでした`);
        return o;
      }
      o.paidAt = Date.now();
      o.payment = String(session.payment_intent ?? "");
      version++;
    }
    await flush();
    return o;
  }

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
      const o = { id, mid, plan, yen: p.yen, days: p.days, createdAt: now, consent, test, sessionId: "" };
      orders.set(id, o);
      try {
        const session = await stripe("checkout/sessions", {
          mode: "payment",
          locale: "ja",
          client_reference_id: id,
          "line_items[0][quantity]": "1",
          "line_items[0][price_data][currency]": "jpy",
          "line_items[0][price_data][unit_amount]": String(p.yen),
          "line_items[0][price_data][product_data][name]": `Byakuya Bot Tool ${p.name}（${p.days}日間）`,
          "payment_intent_data[description]": `${p.name} ${id}`,
          expires_at: String(Math.floor(now / 1000) + 3600),
          success_url: `${origin}/shop/return?order=${id}`,
          cancel_url: `${origin}/shop/return?cancel=1`,
        }, id);
        if (!session.id || !/^https?:\/\//.test(session.url ?? "")) throw fail(502, "支払い画面を作れませんでした");
        o.sessionId = session.id;
        version++;
        await flush(); // 記録が残ってから支払いに進ませる
        return { id, url: session.url };
      } catch (e) {
        orders.delete(id);
        throw e;
      }
    },

    // 支払い画面から戻ったときに確かめる。通知（Webhook）より先に戻ってきても、ここで有効になる。
    async check(mid, id) {
      let o = orders.get(id);
      if (!o || o.mid !== mid) throw fail(404, "この注文は、いまログインしているアカウントのものではありません");
      if (!o.paidAt && o.sessionId) o = (await settle(await stripe(`checkout/sessions/${encodeURIComponent(o.sessionId)}`))) ?? o;
      return view(o);
    },

    async webhook(raw, header) {
      if (!webhookSecret || !key) throw fail(503, "準備中です");
      const parts = String(header ?? "").split(",").map((v) => v.trim().split("="));
      const t = parts.find(([k]) => k === "t")?.[1] ?? "";
      const want = createHmac("sha256", webhookSecret).update(`${t}.`).update(raw).digest();
      const signed = parts.some(([k, v]) => {
        const got = k === "v1" && /^[0-9a-f]{64}$/.test(v ?? "") ? Buffer.from(v, "hex") : null;
        return got && timingSafeEqual(got, want);
      });
      if (!signed || !(Math.abs(Date.now() / 1000 - Number(t)) <= SIGN_TOLERANCE_S)) throw fail(400, "署名が正しくありません");
      const event = JSON.parse(raw.toString("utf8"));
      const obj = event?.data?.object;
      if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") await settle(obj);
      if (event.type === "charge.refunded" && obj?.payment_intent) {
        const o = [...orders.values()].find((x) => x.payment === obj.payment_intent);
        // 支払いより先に返金の通知が届いたときは、失敗を返して後でもう一度送ってもらう
        if (!o && /^LT-[2-9A-Z]{12}$/.test(String(obj.description ?? "").split(" ").pop())) throw fail(409, "支払いの記録がまだありません");
        if (o) {
          o.refundedYen = Number(obj.amount_refunded) || 0;
          if (obj.refunded === true) o.refunded = true; // 全額返金ならパスも終わる。一部返金では終わらない
          version++;
        }
        await flush();
      }
    },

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
