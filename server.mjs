// Byakuya Bot Tool サーバー（管理者ツール対応完全版）
import http from "node:http";
import { gunzipSync, inflateSync, inflateRawSync } from "node:zlib";
import { createHash, randomUUID, randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import QRCode from "qrcode";
import { readFile, appendFile, mkdir, rm, writeFile, rename } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loginWithPassword, loginWithAuthToken, loginWithQR } from "@evex-dev/linejs";
import { GUARD_RULES } from "./guard.mjs";
import { createGuardHost, credOf } from "./guardhost.mjs";
import { fetchJoined, mapPool } from "./joined.mjs";
import { createLiffStore, isLiffId, liffPage, verifyIdToken } from "./liff.mjs";
import { createShop } from "./shop.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const HOST = process.env.HOST || (process.env.RENDER ? "0.0.0.0" : "127.0.0.1");
const PORT = Number(process.env.PORT) || 3000;
const ON_RENDER = !!process.env.RENDER;
const COOKIE_SECURE = ON_RENDER || process.env.COOKIE_SECURE === "1" ? "; Secure" : "";

const ALLOWED_HOSTS = new Set([
  `127.0.0.1:${PORT}`,
  `localhost:${PORT}`,
  ...(process.env.RENDER_EXTERNAL_HOSTNAME ? [process.env.RENDER_EXTERNAL_HOSTNAME] : []),
  ...(process.env.ALLOWED_HOSTS || "").split(",").map((s) => s.trim()).filter(Boolean),
]);

const SIGNATURE = "— by Byakuya Bot Tool";
const SHORTENER_HISTORY_LIMIT = 100;

const SESSION_COOKIE = "lt_sid";
const SESSION_IDLE_MS = 12 * 60 * 60 * 1000;
const SESSION_ANON_IDLE_MS = 30 * 60 * 1000; // 未ログインのまま放置されたセッションは早めに捨てる
const SESSION_MAX = Number(process.env.SESSION_MAX) || 5000;
const sessions = new Map();

function newSession(id) {
  return {
    id,
    lastSeen: Date.now(),
    client: null,
    recordKey: randomBytes(32), // 発言の記録を暗号化する鍵（メモリ上だけに置く）
    loginPromise: null,
    state: { status: "idle", pincode: null, error: null, qrSvg: null },
    recorders: new Map(),
    shortenerHistory: [],
    shortenerRequestInFlight: false,
    shortenerRateLimitUntil: 0,
    scheduled: new Map(),
    job: null, // 管理者ツールのバックグラウンド処理（強制退会・ノート削除）
    adminConfirm: null, // 実行前の確認（1 回限り・期限つき）
    mutes: new Map(), // オールミュート中の部屋: chatMid → { ac, deleted, myPid, myMid }
    guardMid: "", // OpenChat保護Bot はアカウントごとに動くので、だれのセッションかだけ覚える
    readcheck: null, // OC既読チェックの進行状況
    linkHandle: null, // 発行済みアクセスリンクのハンドル
    deviceHandle: null, // 端末内自動ログインのハンドル
    liffSub: "", // LIFF で開いた人の番号（LINE に確かめたもの）
    bulkNote: null, // 全管理OCノート一括投稿の確認（1回限り・期限つき）
  };
}

// ログイン試行の上限（繰り返しログインによるアカウント制限/BANを防ぐ）。IP 単位で数える。
const LOGIN_MAX_ATTEMPTS = 6;
const LOGIN_WINDOW_MS = 12 * 60 * 60 * 1000; // 12 時間あたり 6 回まで
const loginAttemptsByIp = new Map(); // ip → { attempts, windowStart }

function clientIp(req) {
  // これらのヘッダーは誰でも付けられるので、前段のプロキシが上書きする Render 上でだけ使う。
  // cf-connecting-ip は Cloudflare が付け直す値。x-forwarded-for の先頭は利用者が偽装できる。
  if (ON_RENDER) {
    const cf = req.headers["cf-connecting-ip"];
    if (cf) return String(cf).trim();
    const xff = req.headers["x-forwarded-for"];
    if (xff) return String(xff).split(",")[0].trim();
  }
  return (req.socket && req.socket.remoteAddress) || "unknown";
}
// 試行を 1 回分消費する。上限超過なら { blocked:true, mins } を返す。
function loginGate(req) {
  const ip = clientIp(req);
  const now = Date.now();
  if (loginAttemptsByIp.size > 5000) { // 期限切れエントリの掃除
    for (const [k, v] of loginAttemptsByIp) if (now - v.windowStart > LOGIN_WINDOW_MS) loginAttemptsByIp.delete(k);
  }
  let e = loginAttemptsByIp.get(ip);
  if (!e || now - e.windowStart > LOGIN_WINDOW_MS) {
    e = { attempts: 0, windowStart: now };
    loginAttemptsByIp.set(ip, e);
  }
  if (e.attempts >= LOGIN_MAX_ATTEMPTS) {
    const mins = Math.max(1, Math.ceil((e.windowStart + LOGIN_WINDOW_MS - now) / 60000));
    return { blocked: true, mins };
  }
  e.attempts++;
  return { blocked: false };
}
// ログイン成功時に呼ぶ。その IP のカウンタをリセットする。
function loginGateReset(req) {
  loginAttemptsByIp.delete(clientIp(req));
}
function loginBlockedJson(res, g) {
  const h = Math.floor(g.mins / 60), m = g.mins % 60;
  const wait = h > 0 ? `約${h}時間${m > 0 ? m + "分" : ""}` : `約${g.mins}分`;
  return sendJson(res, 429, {
    error: `アカウント保護のため、ログインの試行は12時間に${LOGIN_MAX_ATTEMPTS}回までです。${wait}後にもう一度お試しください。`,
  });
}

const ACCESS_TTL_MS = 24 * 60 * 60 * 1000; // アクセスリンク/端末ログインの有効期限（24時間）
const accessHandles = new Map(); // handle → { authToken, expiresAt, device }
function pruneAccess() {
  const now = Date.now();
  for (const [h, v] of accessHandles) if (v.expiresAt <= now) accessHandles.delete(h);
}
function issueAccess(authToken, device) {
  pruneAccess();
  const handle = randomBytes(24).toString("base64url");
  accessHandles.set(handle, { authToken, expiresAt: Date.now() + ACCESS_TTL_MS, device });
  return handle;
}
function originOf(req) {
  const host = req.headers.host || "";
  const fwd = req.headers["x-forwarded-proto"];
  const proto = fwd
    ? String(fwd).split(",")[0].trim()
    : (/^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(host) || /^\d+\.\d+\.\d+\.\d+/.test(host) ? "http" : "https");
  return `${proto}://${host}`;
}

const isAnon = (s) => !s.client && !s.loginPromise;

// 既存のセッションだけを探す（新しくは作らない）
function findSession(req) {
  const m = /(?:^|;\s*)lt_sid=([0-9a-f-]{36})/.exec(req.headers.cookie || "");
  const s = m ? sessions.get(m[1]) : undefined;
  if (s) s.lastSeen = Date.now();
  return s;
}

// 上限に達したら、いちばん長く使われていない未ログインのセッションを捨てる。ログイン中のものは消さない。
function makeRoomForSession() {
  if (sessions.size < SESSION_MAX) return;
  let oldest = null;
  for (const s of sessions.values()) if (isAnon(s) && (!oldest || s.lastSeen < oldest.lastSeen)) oldest = s;
  if (!oldest) throw httpError(503, "ただいま混み合っています。しばらくしてからお試しください");
  destroySession(oldest);
}

function getSession(req, res) {
  let s = findSession(req);
  if (!s) {
    makeRoomForSession();
    s = newSession(randomUUID());
    sessions.set(s.id, s);
    res.setHeader(
      "set-cookie",
      `${SESSION_COOKIE}=${s.id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_IDLE_MS / 1000}${COOKIE_SECURE}`,
    );
  }
  s.lastSeen = Date.now();
  return s;
}

function destroySession(s) {
  for (const r of s.recorders.values()) r.ac.abort();
  for (const mt of s.mutes.values()) mt.ac.abort();
  s.mutes.clear();
  if (s.readcheck && !s.readcheck.done) s.readcheck.ac.abort();
  for (const item of s.scheduled.values()) if (item.timer) clearTimeout(item.timer);
  s.scheduled.clear();
  s.recorders.clear();
  s.client = null;
  sessions.delete(s.id);
  if (s.guardMid) guardHost.onIdle(s.guardMid);
  rm(recordDirFor(s), { recursive: true, force: true }).catch(() => {});
}

setInterval(() => {
  const now = Date.now();
  for (const s of [...sessions.values()]) {
    if (now - s.lastSeen > (isAnon(s) ? SESSION_ANON_IDLE_MS : SESSION_IDLE_MS)) destroySession(s);
  }
}, 10 * 60 * 1000).unref();

// ---------- 開発者（ROOT）と期間パス ----------
// 環境変数 ROOT_MIDS に開発者の「LINEのユーザーID」を書く（複数ならカンマ区切り）。期限なしで使える。
// 期間パスは PASS_OPEN=1 にするまで無効。それまでは PASS_MIDS に登録があっても ROOT だけが使える。
const ROOTS = new Set((process.env.ROOT_MIDS || "").split(/[\s,]+/).filter((m) => /^u[0-9a-z]+$/.test(m)));
const PASS_OPEN = process.env.PASS_OPEN === "1";
// 環境変数 PASS_MIDS に「LINEのユーザーID=最終日:種類」を並べる（カンマか改行区切り。最終日は日本時間の終わりまで有効）。
// 種類は day / week / month。バッジの見た目に使うだけで、省略してもパスは有効。
// 例: PASS_MIDS="u0123...=2027-01-31:month,u4567...=2027-01-03:week"
// ID は LINE から受け取ったものと照合するので、画面側からは書き換えられない。
const PASSES = new Map();
for (const part of (process.env.PASS_MIDS || "").split(/[\s,]+/).filter(Boolean)) {
  const m = /^(u[0-9a-z]+)=(\d{4}-\d{2}-\d{2})(?::(day|week|month))?$/.exec(part);
  const until = m ? Date.parse(`${m[2]}T23:59:59.999+09:00`) : NaN;
  if (Number.isNaN(until)) console.warn("PASS_MIDS に読めない項目があります（u...=2027-01-31:month の形で書いてください）");
  else PASSES.set(m[1], { until, kind: m[3] ?? "pass" });
}

const envValue = (name) => (process.env[name] || "").trim().replace(/^(["'])(.*)\1$/, "$2"); // 貼り付けで混ざりやすい空白と引用符を除く
const LIFF_ID = envValue("LIFF_ID");
if (LIFF_ID && !isLiffId(LIFF_ID)) console.warn("LIFF_ID の形が正しくないため、LINE 内で開く入口は止めています");
const GUARD_DIR = envValue("GUARD_DIR");
// ---------- 期間パスの販売（PayPay） ----------
// 必要な環境変数: PAYPAY_API_KEY、PAYPAY_API_SECRET、PAYPAY_MERCHANT_ID、SHOP_CONTACT（画面に出す問い合わせ先）、GUARD_DIR、GUARD_KEY。
// 本番用のキーを入れたら PAYPAY_LIVE=1 も入れる。なければテスト環境（サンドボックス）につなぐ。
// SHOP_SELLER（販売者名）は省略でき、省略すると「請求があれば開示」と表示する。
// 一般の人が買えるのは PASS_OPEN=1 と PAYPAY_LIVE=1 の両方があるときだけ。それまでは ROOT だけが試せる。
// 販売を止めても（PASS_OPEN を外しても）、購入済みのパスは期限まで使える。
const shop = await createShop({
  dir: GUARD_DIR,
  secret: envValue("GUARD_KEY"),
  apiKey: envValue("PAYPAY_API_KEY"),
  apiSecret: envValue("PAYPAY_API_SECRET"),
  merchantId: envValue("PAYPAY_MERCHANT_ID"),
  live: envValue("PAYPAY_LIVE") === "1",
  contact: envValue("SHOP_CONTACT"),
  seller: envValue("SHOP_SELLER"),
  consentText: /<section class="pass-consent"[\s\S]*?<\/section>/.exec((await readFile(join(__dirname, "index.html"), "utf8")).replace(/\r\n/g, "\n"))?.[0] ?? "",
});
const SHOP_OPEN = PASS_OPEN && shop.ready && !shop.test;

async function myUserMid(s) {
  const base = s.client.base;
  return String((base.profile ?? (await base.talk.getProfile()))?.mid ?? "");
}
// kind: root=開発者 / day・week・month・pass=期間パス / local=無課金
function passOfMid(mid) {
  if (ROOTS.has(mid)) return { kind: "root", until: Infinity };
  const given = PASS_OPEN ? PASSES.get(mid) : null;
  const bought = shop.passOf(mid);
  const pass = given && given.until > bought.until ? given : bought;
  return pass.until > Date.now() ? pass : { kind: "local", until: 0 };
}
// 保護Bot だけの無料公開。2027年1月25日の終わり（日本時間）まで、だれでも使える。限定テーマとアクセスリンクは対象外
const GUARD_FREE_UNTIL = Date.parse("2027-01-26T00:00:00+09:00");
function guardPassOf(mid) {
  const pass = passOfMid(mid);
  return Date.now() < GUARD_FREE_UNTIL && pass.until < GUARD_FREE_UNTIL ? { kind: "free", until: GUARD_FREE_UNTIL } : pass;
}
async function requirePass(s) {
  const mid = await guardMidOf(s);
  if (guardPassOf(mid).until <= Date.now()) throw httpError(403, PASS_OPEN ? "この機能は期間パスを持っている人だけが使えます" : "この機能は準備中です。いまは開発者だけが使えます");
  return mid;
}

// ---------- OpenChat保護Bot（期間パス限定） ----------
// サーバーの再起動後も続けるには、環境変数 GUARD_DIR（消えない保存先。Render なら Disk の Mount Path）と
// GUARD_KEY（32文字以上のランダムな文字列。保存するログイン情報の暗号化に使う）の両方が要る。
const guardHost = await createGuardHost({
  dir: GUARD_DIR,
  secret: envValue("GUARD_KEY"),
  passOf: guardPassOf,
  openRoom: (client, chatMid) => requireAdmin({ client }, chatMid),
  async getMember(client, pid) {
    const { squareMember } = await client.base.square.getSquareMember({ squareMemberMid: pid });
    if (squareMember?.role == null) throw new Error("役職を確認できませんでした"); // 不明な人の発言は消さない
    return toMember(squareMember);
  },
  login: (cred) => loginWithAuthToken(cred, { device: "IOSIPAD" }),
  findClient: (mid) => findLiveClient(mid),
});
const findLiveClient = (mid) => [...sessions.values()].filter((s) => s.client && s.guardMid === mid).sort((x, y) => y.lastSeen - x.lastSeen)[0]?.client ?? null;

// ---------- LIFF の自動ログイン（開発者だけ） ----------
// 保存先と暗号化の鍵は保護Bot と同じ GUARD_DIR と GUARD_KEY を使う。
const liffStore = await createLiffStore({ dir: GUARD_DIR, secret: envValue("GUARD_KEY"), credOf });
const LIFF_TRIES = 30; // 10分あたり。ID トークンの確認を LINE に送りすぎない
const liffTries = new Map(); // ip → { n, at }
function liffGate(req) {
  const now = Date.now();
  for (const [k, v] of liffTries) if (now - v.at > 600000) liffTries.delete(k);
  const ip = clientIp(req);
  const e = liffTries.get(ip) ?? { n: 0, at: now };
  liffTries.set(ip, e);
  if (++e.n > LIFF_TRIES) throw httpError(429, "少し時間をおいてから開き直してください");
}
// 動いている接続があれば使い、なければ保存した情報でログインする
async function liffClient({ mid, cred }) {
  const live = findLiveClient(mid) ?? guardHost.clientOf(mid);
  if (live) {
    try {
      await live.base.square.getJoinedSquares({ limit: 1 });
      return live;
    } catch { /* 切れていたら、ログインし直す */ }
  }
  const client = await loginWithAuthToken(cred, { device: "IOSIPAD" });
  if (String(client.base.profile?.mid ?? "") !== mid) throw new Error("保存したログイン情報が別のアカウントのものでした");
  return client;
}

async function guardMidOf(s) {
  if (!s.client) throw httpError(401, "先にログインしてください");
  if (!s.guardMid) {
    const mid = await myUserMid(s);
    if (!s.client) throw httpError(401, "先にログインしてください"); // 待っている間にログアウトした
    if (!mid) throw httpError(502, "LINE のプロフィールを確認できませんでした");
    s.guardMid = mid;
    guardHost.onLogin(mid);
  }
  return s.guardMid;
}
// ---------- アクセスリンクの発行回数（無課金は合計2回まで） ----------
// LINE アカウントごとに数える。GUARD_DIR があればファイルに残し、再起動しても回数が戻らないようにする。
const LINK_FREE_MAX = 2;
const LINK_FILE = GUARD_DIR ? join(GUARD_DIR, "link-counts.json") : "";
const linkCounts = new Map(); // ユーザーID のハッシュ → 発行した回数
if (LINK_FILE) {
  try {
    for (const [k, n] of Object.entries(JSON.parse(await readFile(LINK_FILE, "utf8")))) linkCounts.set(k, n);
  } catch (e) {
    if (e.code !== "ENOENT") console.warn(`アクセスリンクの回数を読めませんでした: ${e.code ?? e.message}`);
  }
}
const linkKey = (mid) => createHash("sha256").update(`link:${mid}`).digest("base64url");
let linkSaving = Promise.resolve();
function countLink(mid) {
  linkCounts.set(linkKey(mid), (linkCounts.get(linkKey(mid)) ?? 0) + 1);
  if (!LINK_FILE) return linkSaving;
  linkSaving = linkSaving.then(async () => {
    await mkdir(GUARD_DIR, { recursive: true });
    await writeFile(`${LINK_FILE}.tmp`, JSON.stringify(Object.fromEntries(linkCounts)));
    await rename(`${LINK_FILE}.tmp`, LINK_FILE);
  }).catch((e) => console.warn(`アクセスリンクの回数を保存できませんでした: ${e.code ?? e.message}`));
  return linkSaving;
}
function linkQuota(mid) {
  const unlimited = passOfMid(mid).kind !== "local";
  return { unlimited, max: LINK_FREE_MAX, left: unlimited ? null : Math.max(0, LINK_FREE_MAX - (linkCounts.get(linkKey(mid)) ?? 0)), open: PASS_OPEN };
}

function readRules(rules) {
  const out = {};
  for (const [k, def] of Object.entries(GUARD_RULES)) out[k] = typeof rules?.[k] === "boolean" ? rules[k] : def;
  if (!Object.values(out).some(Boolean)) throw httpError(400, "消す対象を1つ以上選んでください");
  return out;
}

// ---------- 管理者ツール（管理・副管理OCのみ） ----------
// 流れ: prepare（対象を確定し、確認トークンを発行）→ 画面で確認ボタン → execute（トークンで実行）
const ADMIN_CONFIRM_MS = 2 * 60 * 1000;
const ADMIN_JOB_INTERVAL_MS = { kick: 1000, notes: 1500, msg: 900, note: 1500, meta: 1200 };
const ADMIN_MAX_CONSECUTIVE_FAILS = 5;
const ADMIN_ACTIONS = { kick: "kick", "kick-all": "kick", notes: "notes", "notes-all": "notes", nuke: "nuke" };

function toMember(m) {
  return {
    pid: String(m.squareMemberMid),
    name: m.displayName || "(名前なし)",
    role: normalizeRole(m.role),
    joinedAt: Number(m.createdAt) || 0,
  };
}

async function fetchMembers(s, chat) {
  const refs = await chat.getMembers();
  const out = [];
  for (let i = 0; i < refs.length; i += 10) {
    out.push(...await Promise.all(refs.slice(i, i + 10).map(async (ref) => {
      if (ref.displayName && ref.role != null) return toMember(ref);
      try {
        const { squareMember } = await s.client.base.square.getSquareMember({ squareMemberMid: ref.squareMemberMid });
        return toMember(squareMember);
      } catch {
        return { pid: ref.squareMemberMid, name: "(取得できませんでした)", role: null, joinedAt: 0 };
      }
    })));
  }
  return out;
}

// メンバー解析Room用: アイコンの URL を1つに寄せる（元の値も残して詳細で見せる）
function memberIconOf(m) {
  if (!m) return { url: "", raw: "" };
  const raw = [m.profileImageUrl, m.profileImageObsHash, m.pictureUrl, m.picturePath, m.avatarUrl]
    .find((v) => typeof v === "string" && v.trim());
  if (!raw) return { url: "", raw: "" };
  const v = raw.trim();
  if (/^https?:\/\//i.test(v)) return { url: v, raw: v };
  if (v.startsWith("//")) return { url: "https:" + v, raw: v };
  if (v.startsWith("/")) return { url: "https://profile.line-scdn.net" + v, raw: v };
  return { url: "https://obs.line-scdn.net/" + v, raw: v };
}

function toMemberDetail(m) {
  const icon = memberIconOf(m);
  return {
    pid: String(m.squareMemberMid ?? m.pid ?? ""),
    name: m.displayName || m.name || "(名前なし)",
    role: normalizeRole(m.role),
    joinedAt: Number(m.createdAt ?? m.joinedAt ?? 0) || 0,
    iconUrl: icon.url,
    iconRaw: icon.raw,
    coverUrl: typeof m.coverImageUrl === "string" ? m.coverImageUrl : "",
    state: m.squareMembershipState === undefined || m.squareMembershipState === null ? null : Number(m.squareMembershipState),
  };
}

// 自分が管理者(1)か副管理者(2)でなければ 403。
// profile.mid（u...）とオープンチャットのメンバー ID（p...）は別物なので、myMembership で判定する。
async function requireAdmin(s, chatMid) {
  const chat = await s.client.getSquareChat(chatMid);
  const squareMid = String(chat.raw?.squareMid ?? "");
  if (!squareMid.startsWith("s")) throw httpError(400, "このオープンチャットの情報を取得できませんでした");
  const { myMembership } = await s.client.base.square.getSquare({ squareMid });
  const myRole = normalizeRole(myMembership?.role);
  if (!myMembership?.squareMemberMid || (myRole !== 1 && myRole !== 2)) {
    throw httpError(403, "この操作は管理者・副管理者のみ実行できます");
  }
  return { chat, squareMid, myPid: String(myMembership.squareMemberMid), myRole };
}

// 管理者は副管理者とメンバーを、副管理者はメンバーだけを退会させられる
function canKick(ctx, m) {
  if (m.pid === ctx.myPid) return false;
  return m.role === 10 || (m.role === 2 && ctx.myRole === 1);
}

function assertNoRunningJob(s) {
  if (s.job?.status === "running") throw httpError(409, "別の処理が実行中です。終わるまでお待ちください");
}

// ブラウザ側で操作ログと保護リストをアカウントごとに分けるためのキー
function accountKey(s) {
  return createHash("sha256").update(String(s.client.base?.profile?.mid ?? "")).digest("hex").slice(0, 16);
}

// 1件ずつ裏で実行する。同時に1つだけ。items は { id, name }。
function startJob(s, type, items, worker, chatInfo) {
  assertNoRunningJob(s);
  const job = { type, status: "running", total: items.length, done: 0, ok: 0, failed: 0, error: "", id: randomUUID(), ...chatInfo, results: [] };
  s.job = job;
  (async () => {
    let streak = 0;
    for (const item of items) {
      if (job.status !== "running") return;
      if (!s.client) {
        job.status = "error";
        job.error = "ログアウトされたため中断しました";
        return;
      }
      let error = "";
      try {
        await worker(item);
        job.ok++;
        streak = 0;
      } catch (e) {
        job.failed++;
        error = String(e?.message ?? e);
        job.error = error;
        streak++;
      }
      job.results.push({ at: Date.now(), id: item.id, name: item.name, ok: !error, error });
      job.done++;
      if (streak >= ADMIN_MAX_CONSECUTIVE_FAILS) {
        job.status = "error";
        job.error = `失敗が続いたため中断しました: ${job.error}`;
        return;
      }
      if (job.done < job.total) await sleepMs(ADMIN_JOB_INTERVAL_MS[item.kind ?? type]);
    }
    if (job.status === "running") job.status = "done";
  })();
  return job;
}

// サーバーが返す範囲のメッセージ履歴を集める（古いものは取得できないことがある）
async function listSquareMessages(s, chatMid) {
  const out = new Map();
  let syncToken;
  for (let page = 0; page < 150 && out.size < 2000; page++) {
    let r;
    try {
      r = await s.client.base.square.fetchSquareChatEvents({ squareChatMid: chatMid, syncToken });
    } catch (e) {
      throw new Error(`メッセージ一覧の取得に失敗しました: ${e?.message ?? e}`);
    }
    const events = Array.isArray(r?.events) ? r.events : [];
    for (const ev of events) {
      const sm = ev?.payload?.sendMessage?.squareMessage ?? ev?.payload?.receiveMessage?.squareMessage;
      const id = sm?.message?.id;
      if (id) out.set(String(id), String(sm.message.text ?? "").replace(/\s+/g, " ").slice(0, 40) || "（メッセージ）");
    }
    const next = r?.syncToken;
    if (!events.length || !next || next === syncToken) break;
    syncToken = next;
  }
  return out;
}

// ---------- メタデータ解析 ----------
// contentMetadata の値は JSON 文字列 / Base64 / ただの文字列が混ざる。読める形にほどく。
const META_VALUE_MAX = 4000;
const META_DECODE_MAX_DEPTH = 4;
const META_PRINTABLE_RE = /^[\x09\x0a\x0d\x20-\x7e\u00a0-\uffff]*$/;

function metaTryBase64(t) {
  if (t.length < 8 || !/^[A-Za-z0-9+/=_-]+$/.test(t)) return null;
  try {
    const b64 = t.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const buf = Buffer.from(padded, "base64");
    return buf.length ? buf : null;
  } catch { return null; }
}

function metaTryHex(t) {
  if (t.length < 8 || t.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(t)) return null;
  try { return Buffer.from(t, "hex"); } catch { return null; }
}

function metaInflateBuffer(buf) {
  if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
    try { return ["gzip", gunzipSync(buf)]; } catch {}
  }
  if (buf.length >= 2 && buf[0] === 0x78 && ((buf[0] << 8) | buf[1]) % 31 === 0) {
    try { return ["deflate", inflateSync(buf)]; } catch {}
  }
  if (buf.length >= 2) {
    try {
      const out = inflateRawSync(buf);
      if (out.length) return ["deflate-raw", out];
    } catch {}
  }
  return null;
}

function decodeMetaBuffer(buf, depth, chain) {
  if (!buf || !buf.length) return null;
  const infl = metaInflateBuffer(buf);
  if (infl) {
    const [name, out] = infl;
    const asText = out.toString("utf8");
    if (asText && !asText.includes("\uFFFD") && META_PRINTABLE_RE.test(asText)) {
      return decodeMetaText(asText, depth, [...chain, name]);
    }
    return { kind: [...chain, name, "binary"].join("-"), parsed: out.toString("hex").slice(0, 400), layers: [...chain, name], depth };
  }
  const text = buf.toString("utf8");
  if (text && !text.includes("\uFFFD") && META_PRINTABLE_RE.test(text)) {
    return decodeMetaText(text, depth, chain);
  }
  return null;
}

// JSON / URLエンコード / hex / Base64 / gzip・deflate を、解ける限り繰り返しほどく
function decodeMetaText(text, depth, chain) {
  const t = String(text ?? "");
  const trim = t.trim();
  if (!trim) return { kind: chain.length ? chain.join("-") + "-text" : "text", parsed: chain.length ? t : null, layers: chain, depth };
  if (trim.startsWith("{") || trim.startsWith("[")) {
    try {
      const parsed = JSON.parse(trim);
      const ch = [...chain, "json"];
      return { kind: ch.join("-"), parsed, layers: ch, depth };
    } catch {}
  }
  if (depth < META_DECODE_MAX_DEPTH) {
    if (/%[0-9A-Fa-f]{2}/.test(trim)) {
      try {
        const dec = decodeURIComponent(trim);
        if (dec !== trim) return decodeMetaText(dec, depth + 1, [...chain, "urlencoded"]);
      } catch {}
    }
    const hexBuf = metaTryHex(trim);
    if (hexBuf) {
      const r = decodeMetaBuffer(hexBuf, depth + 1, [...chain, "hex"]);
      if (r) return r;
    }
    const b64Buf = metaTryBase64(trim);
    if (b64Buf) {
      const r = decodeMetaBuffer(b64Buf, depth + 1, [...chain, "base64"]);
      if (r) return r;
    }
  }
  return {
    kind: chain.length ? chain.join("-") + "-text" : "text",
    parsed: chain.length ? t : null,
    layers: chain,
    depth,
  };
}

function decodeMetaValue(v) {
  if (v && typeof v === "object") return { kind: "object", parsed: v, layers: [] };
  const s = String(v ?? "");
  if (!s.trim()) return { kind: "text", parsed: null, layers: [] };
  const r = decodeMetaText(s, 0, []);
  if (r.kind === "text") return { kind: "text", parsed: null, layers: [] };
  return r;
}

function scanMessageEntry(sm, evType) {
  const m = sm?.message ?? sm;
  if (!m || m.id === undefined || m.id === null) return null;
  if (m.text === undefined && m.contentMetadata === undefined && m.contentType === undefined) return null;
  const metaObj = m.contentMetadata && typeof m.contentMetadata === "object"
    ? m.contentMetadata
    : (m.contentMetadata ? { _raw: m.contentMetadata } : {});
  const metadata = Object.keys(metaObj).map((key) => {
    const raw = metaObj[key];
    const dec = decodeMetaValue(raw);
    return { key, raw: typeof raw === "string" ? raw : JSON.stringify(raw), kind: dec.kind, parsed: dec.parsed ?? null, layers: dec.layers ?? [] };
  });
  const created = Number(m.createdTime ?? m.createdAt ?? 0);
  return {
    id: String(m.id),
    eventType: evType || "",
    from: String(m.from ?? m._from ?? ""),
    createdTime: Number.isFinite(created) && created > 0 ? created : null,
    contentType: m.contentType === undefined || m.contentType === null ? null : (Number.isFinite(Number(m.contentType)) ? Number(m.contentType) : null),
    contentTypeRaw: m.contentType ?? null,
    text: String(m.text ?? ""),
    metadata,
    threadMid: String(m.threadInfo?.threadMid ?? m.threadMid ?? ""),
    raw: m,
  };
}

// 送信直後の発言を、イベント列から拾い直す
async function findMetaEcho(base, chatMid, text, wantIds, since) {
  let best = null;
  let syncToken;
  for (let page = 0; page < 12; page++) {
    let r;
    try { r = await base.square.fetchSquareChatEvents({ squareChatMid: chatMid, syncToken }); } catch { break; }
    const events = Array.isArray(r?.events) ? r.events : [];
    for (const ev of events) {
      const sm = ev?.payload?.sendMessage?.squareMessage ?? ev?.payload?.receiveMessage?.squareMessage;
      if (!sm) continue;
      const entry = scanMessageEntry(sm, ev?.type ?? "");
      if (!entry) continue;
      if (wantIds.includes(entry.id)) return entry;
      if (entry.text === text && (entry.createdTime === null || entry.createdTime >= since - 10000)) {
        if (!best || (entry.createdTime ?? 0) >= (best.createdTime ?? 0)) best = entry;
      }
    }
    const next = r?.syncToken;
    if (!events.length || !next || next === syncToken) break;
    syncToken = next;
  }
  return best;
}

function parseMentionList(kv) {
  let m = kv?.parsed;
  if (!m || typeof m !== "object") {
    try { m = JSON.parse(kv?.raw ?? ""); } catch { m = null; }
  }
  return m && Array.isArray(m.MENTIONEES) ? m.MENTIONEES : null;
}

// スキャン結果からキー統計・MENTION 集計・未知名キーをまとめる
function computeMetaStats(messages) {
  const keyStats = {};
  const mention = { total: 0, entries: 0, messages: 0, allFlag: 0, invisible: 0, dupPid: 0, outOfRange: 0, sGtE: 0, splitSurrogate: 0, withPid: 0, uniquePids: 0, allRate: 0 };
  const unknown = {};
  const pids = new Set();
  for (const m of messages || []) {
    const text = String(m?.text ?? "");
    const ctKey = m?.contentType === null || m?.contentType === undefined ? "null" : String(m.contentType);
    const sender = m?.mine ? "自分" : (m?.from || "?");
    for (const kv of m?.metadata || []) {
      const len = String(kv.raw ?? "").length;
      let st = keyStats[kv.key];
      if (!st) st = keyStats[kv.key] = { key: kv.key, count: 0, senders: [], contentTypes: [], minLen: len, maxLen: len, values: {} };
      st.count++;
      if (!st.senders.includes(sender)) st.senders.push(sender);
      if (!st.contentTypes.includes(ctKey)) st.contentTypes.push(ctKey);
      if (len < st.minLen) st.minLen = len;
      if (len > st.maxLen) st.maxLen = len;
      const vkey = kv.raw.length > 120 ? kv.raw.slice(0, 120) + "…" : kv.raw;
      st.values[vkey] = (st.values[vkey] || 0) + 1;

      if (kv.key === "MENTION") {
        const list = parseMentionList(kv);
        if (list) {
          mention.messages++;
          mention.entries += list.length;
          mention.total += list.length;
          const seenPid = new Set();
          for (const me of list) {
            const S = Number(me?.S), E = Number(me?.E);
            const pid = me?.M === undefined || me?.M === null ? "" : String(me.M);
            if (String(me?.A ?? "0") === "1") mention.allFlag++;
            if (S === 0 && E === 1) mention.invisible++;
            if (pid) {
              mention.withPid++;
              pids.add(pid);
              if (seenPid.has(pid)) mention.dupPid++;
              seenPid.add(pid);
            }
            if (Number.isFinite(S) && Number.isFinite(E)) {
              if (S > E) mention.sGtE++;
              if (S < 0 || E > text.length || E < 0) mention.outOfRange++;
              else if (E > S) {
                const cS = text.charCodeAt(S), cE = text.charCodeAt(E - 1);
                if ((cS >= 0xdc00 && cS <= 0xdfff) || (cE >= 0xd800 && cE <= 0xdbff)) mention.splitSurrogate++;
              }
            }
          }
        }
      } else {
        let uk = unknown[kv.key];
        if (!uk) uk = unknown[kv.key] = { key: kv.key, count: 0, samples: [] };
        uk.count++;
        if (uk.samples.length < 5 && !uk.samples.includes(vkey)) uk.samples.push(vkey);
      }
    }
  }
  for (const st of Object.values(keyStats)) {
    st.top = Object.entries(st.values).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([value, count]) => ({ value, count }));
    delete st.values;
  }
  mention.uniquePids = pids.size;
  mention.allRate = mention.entries ? Math.round((mention.allFlag / mention.entries) * 100) : 0;
  return { keys: keyStats, mention, unknown: Object.values(unknown) };
}

// 送信前の contentMetadata と、保存後に拾えた echo をキー単位で比べる
function diffMetaValues(before, echoEntry) {
  const beforeStr = {};
  for (const [k, v] of Object.entries(before && typeof before === "object" ? before : {})) {
    beforeStr[String(k)] = typeof v === "string" ? v : (v === null || v === undefined ? "" : JSON.stringify(v));
  }
  const afterStr = {};
  for (const kv of echoEntry?.metadata || []) afterStr[kv.key] = kv.raw;
  const survived = [], dropped = [], added = [], changed = [];
  for (const k of Object.keys(beforeStr)) {
    if (!(k in afterStr)) dropped.push(k);
    else if (afterStr[k] !== beforeStr[k]) changed.push({ key: k, before: beforeStr[k], after: afterStr[k] });
    else survived.push(k);
  }
  for (const k of Object.keys(afterStr)) if (!(k in beforeStr)) added.push(k);
  return {
    survived, dropped, added, changed,
    beforeCount: Object.keys(beforeStr).length,
    afterCount: Object.keys(afterStr).length,
    echo: !!echoEntry,
  };
}

function buildMetaInput(src) {
  if (src !== undefined && src !== null && (typeof src !== "object" || Array.isArray(src))) {
    return { error: 'メタデータは {"KEY": "値"} の形で指定してください' };
  }
  const entries = Object.entries(src && typeof src === "object" ? src : {});
  if (entries.length > 30) return { error: "メタデータのキーは 30 個までです" };
  const contentMetadata = {};
  for (const [k, v] of entries) {
    const key = String(k).trim();
    if (!key || key.length > 100) return { error: "メタデータのキー名が正しくありません（1〜100 文字）" };
    let val;
    if (typeof v === "string") val = v;
    else if (v === null || v === undefined) val = "";
    else val = JSON.stringify(v);
    if (val.length > META_VALUE_MAX) return { error: `メタデータ「${key}」の値が長すぎます（${META_VALUE_MAX} 文字まで）` };
    contentMetadata[key] = val;
  }
  return { contentMetadata, entries };
}

// 1部屋の contentMetadata を集める。syncToken を渡すと前回の続きから差分だけ拾う
async function scanChatMeta(s, chatMid, opts = {}) {
  const base = s.client.base ?? s.client;
  const limit = Number.isInteger(opts.limit) && opts.limit > 0 ? Math.min(opts.limit, 200) : 50;
  let myPid = "";
  try {
    const chat = await s.client.getSquareChat(chatMid);
    const squareMid = String(chat.raw?.squareMid ?? "");
    if (squareMid.startsWith("s")) {
      const sq = await base.square.getSquare({ squareMid });
      myPid = String(sq?.myMembership?.squareMemberMid ?? "");
    }
  } catch {}
  async function collect(startToken) {
    const found = new Map();
    let syncToken = startToken;
    let failedWithToken = false;
    for (let page = 0; page < 60 && found.size < 1500; page++) {
      let r;
      try { r = await base.square.fetchSquareChatEvents({ squareChatMid: chatMid, syncToken }); }
      catch (e) {
        if (startToken) { failedWithToken = true; break; }
        throw new Error(`メッセージの取得に失敗しました: ${e?.message ?? e}`);
      }
      const events = Array.isArray(r?.events) ? r.events : [];
      for (const ev of events) {
        const sm = ev?.payload?.sendMessage?.squareMessage ?? ev?.payload?.receiveMessage?.squareMessage;
        if (!sm) continue;
        const entry = scanMessageEntry(sm, ev?.type ?? "");
        if (!entry) continue;
        entry.mine = !!myPid && entry.from === myPid;
        if (!found.has(entry.id)) found.set(entry.id, entry);
      }
      const next = r?.syncToken;
      if (!events.length || !next || next === syncToken) {
        if (next) syncToken = next;
        break;
      }
      syncToken = next;
    }
    return { found, syncToken, failedWithToken };
  }
  const startToken = typeof opts.syncToken === "string" && opts.syncToken ? opts.syncToken : "";
  let res = null;
  let incremental = false;
  if (startToken) {
    res = await collect(startToken);
    if (res.failedWithToken || !res.found) { res = await collect(undefined); res.failedWithToken = false; }
    else incremental = true;
  } else {
    res = await collect(undefined);
  }
  delete res.failedWithToken;
  const all = [...res.found.values()];
  const messages = all.slice(-limit);
  const keys = {};
  for (const m of messages) for (const kv of m.metadata) keys[kv.key] = (keys[kv.key] ?? 0) + 1;
  const stats = computeMetaStats(messages);
  return {
    chatMid, myPid, scanned: all.length, returned: messages.length,
    incremental, syncToken: res.syncToken || startToken || "",
    keys, stats, messages,
  };
}

function collectSentIds(result) {
  const ids = [];
  const queue = [result];
  let seen = 0;
  while (queue.length && seen++ < 300) {
    const cur = queue.shift();
    if (!cur || typeof cur !== "object") continue;
    if (Array.isArray(cur)) { for (const v of cur) queue.push(v); continue; }
    for (const [k, v] of Object.entries(cur)) {
      if (v && typeof v === "object") queue.push(v);
      else if ((k === "id" || k === "messageId") && /^\d{5,}$/.test(String(v))) ids.push(String(v));
    }
  }
  return [...new Set(ids)];
}

// オールミュート：ミュート中の部屋では、届いた発言を片っ端から削除して使えなくする。
// 自分（管理アカウント）の発言だけは残すので、解除の連絡などはできる。
function startMute(s, { chatMid, myPid, myMid }) {
  if (s.mutes.has(chatMid)) return s.mutes.get(chatMid);
  const entry = { ac: new AbortController(), deleted: 0, myPid: myPid || "", myMid: myMid || "" };
  s.mutes.set(chatMid, entry);
  (async () => {
    const chat = await s.client.getSquareChat(chatMid);
    chat.on("message", async (msg) => {
      try {
        const m = msg.raw?.message;
        const messageId = m?.id;
        if (!messageId) return;
        const from = String(msg.from?.id ?? m?.from ?? m?._from ?? "");
        if (from && (from === entry.myPid || from === entry.myMid)) return; // 自分の発言は消さない
        const threadMid = msg.raw?.threadInfo?.threadMid ?? m?.threadMid;
        try {
          await s.client.base.square.destroyMessage({ squareChatMid: chatMid, messageId, ...(threadMid ? { threadMid } : {}) });
        } catch {
          await s.client.base.square.destroyMessage({ squareChatMid: chatMid, messageId });
        }
        entry.deleted++;
      } catch {}
    });
    chat.listen({ signal: entry.ac.signal, onError: () => {} }).catch(() => {});
  })().catch(() => {});
  return entry;
}

function stopMute(s, chatMid) {
  const mt = s.mutes.get(chatMid);
  if (!mt) return false;
  mt.ac.abort();
  s.mutes.delete(chatMid);
  return true;
}

// メッセージ ID（数字文字列）の大小比較。a が b 以上なら true。
function msgIdGte(a, b) {
  try { return BigInt(a) >= BigInt(b); } catch { return String(a) >= String(b); }
}

// OC既読チェック：指定 OC に目印メッセージを送り、一定時間だけ
// NOTIFIED_MARK_AS_READ イベントを拾って、その目印を既読した人を集める。
const READCHECK_MS = 30 * 60 * 1000; // 停止ボタンまで計測。暴走防止の上限だけ設ける。
const MENTION_ALL = "@All";
async function runReadCheck(s, chatMid, marker, deleteMarker, mention) {
  const probeText = mention ? `${MENTION_ALL} ${marker}` : marker;
  const rc = {
    id: randomUUID(), chatMid, probeText, probeId: null, myPid: "",
    startedAt: Date.now(), durationMs: READCHECK_MS,
    total: 0, names: new Map(), readers: new Map(),
    deleteMarker: deleteMarker !== false, markerDeleted: false,
    done: false, error: "", ac: new AbortController(),
  };
  s.readcheck = rc;
  (async () => {
    try {
      const chat = await s.client.getSquareChat(chatMid);
      try {
        const members = await fetchMembers(s, chat);
        rc.total = members.length;
        for (const m of members) rc.names.set(m.pid, { name: m.name, role: m.role });
      } catch {}
      // いまの位置（syncToken）まで読み飛ばす。ここで拾った過去の既読は数えない。
      let syncToken;
      for (let i = 0; i < 150; i++) {
        const r = await s.client.base.square.fetchSquareChatEvents({ squareChatMid: chatMid, syncToken });
        const events = Array.isArray(r?.events) ? r.events : [];
        const next = r?.syncToken;
        if (!events.length || !next || next === syncToken) { syncToken = next ?? syncToken; break; }
        syncToken = next;
      }
      // 目印メッセージを送る
      if (mention) {
        const MENTION = JSON.stringify({ MENTIONEES: [{ S: "0", E: String(MENTION_ALL.length), A: "1" }] });
        await s.client.base.square.sendMessage({ squareChatMid: chatMid, text: probeText, contentMetadata: { MENTION } });
      } else {
        await chat.sendMessage(probeText);
      }
      // 既読イベントを集める
      while (!rc.ac.signal.aborted && Date.now() - rc.startedAt < rc.durationMs) {
        let r;
        try { r = await s.client.base.square.fetchSquareChatEvents({ squareChatMid: chatMid, syncToken }); }
        catch { await sleepMs(1500); continue; }
        const events = Array.isArray(r?.events) ? r.events : [];
        for (const ev of events) {
          const sm = ev?.payload?.sendMessage?.squareMessage ?? ev?.payload?.receiveMessage?.squareMessage;
          if (!rc.probeId && sm?.message && String(sm.message.text ?? "") === probeText) {
            rc.probeId = String(sm.message.id);
            rc.myPid = String(sm.message.from ?? sm.message._from ?? "");
          }
          const mar = ev?.payload?.notifiedMarkAsRead;
          if (mar?.sMemberMid && rc.probeId && String(mar.sMemberMid) !== rc.myPid) {
            if (msgIdGte(String(mar.messageId ?? "0"), rc.probeId) && !rc.readers.has(mar.sMemberMid)) {
              const info = rc.names.get(mar.sMemberMid);
              rc.readers.set(mar.sMemberMid, { name: info?.name || String(mar.sMemberMid), role: info?.role ?? 10, at: Date.now() });
            }
          }
        }
        const next = r?.syncToken;
        if (next && next !== syncToken) syncToken = next;
        if (!events.length) await sleepMs(1500);
      }
    } catch (e) {
      rc.error = e?.message ?? String(e);
    } finally {
      if (rc.deleteMarker && rc.probeId) {
        try { await s.client.base.square.destroyMessage({ squareChatMid: rc.chatMid, messageId: rc.probeId }); rc.markerDeleted = true; } catch {}
      }
      rc.done = true;
    }
  })().catch((e) => { rc.error = e?.message ?? String(e); rc.done = true; });
  return rc;
}

function readCheckStatus(rc) {
  if (!rc) return { running: false };
  return {
    running: true, id: rc.id, chatMid: rc.chatMid, done: rc.done, error: rc.error, probeText: rc.probeText,
    total: rc.total, hasProbe: !!rc.probeId, markerDeleted: rc.markerDeleted,
    elapsed: Date.now() - rc.startedAt,
    count: rc.readers.size,
    readers: [...rc.readers].map(([pid, v]) => ({ pid, name: v.name, role: v.role ?? 10, at: v.at })).sort((a, b) => a.at - b.at),
  };
}

async function deleteNote(s, squareMid, postId) {
  const r = await s.client.base.timeline.deletePost({ homeId: squareMid, postId });
  if (Number(r?.code ?? -1) !== 0) throw new Error(`code ${r?.code}`);
}

function isIdList(ids, max, test) {
  return Array.isArray(ids) && ids.length > 0 && ids.length <= max && ids.every((v) => typeof v === "string" && test(v));
}

const SCHEDULE_MAX_PENDING = 20;
const SCHEDULE_MAX_AHEAD_MS = 7 * 24 * 60 * 60 * 1000;
let scheduleSeq = 0;

function publicSchedule(item) {
  const { timer, ...rest } = item;
  return rest;
}

// 繰り返し予約の次回発火時刻（ユーザーのタイムゾーンで hh:mm を解釈）。見つからなければ NaN。
function nextOccurrence(repeat, hh, mm, weekdays, tzOffset, afterMs) {
  const off = (Number(tzOffset) || 0) * 60000;
  for (let addDays = 0; addDays <= 14; addDays++) {
    const localAfter = new Date(afterMs - off);
    const cand = Date.UTC(localAfter.getUTCFullYear(), localAfter.getUTCMonth(), localAfter.getUTCDate() + addDays, hh, mm) + off;
    if (cand <= afterMs) continue;
    if (repeat === "weekly") {
      const dow = new Date(cand - off).getUTCDay();
      if (!weekdays.includes(dow)) continue;
    }
    return cand;
  }
  return NaN;
}

async function fireScheduled(s, item) {
  item.timer = null;
  if (item.status !== "pending") return;
  let ok = false;
  try {
    if (!s.client) throw new Error("ログアウトされたため送信できませんでした");
    const chat = await s.client.getSquareChat(item.chatMid);
    await chat.sendMessage(item.text);
    ok = true;
    item.lastError = "";
  } catch (e) {
    item.lastError = String(e?.message ?? e);
  }
  item.lastStatus = ok ? "sent" : "failed";
  item.lastRunAt = Date.now();
  // 繰り返しなら次回を予約し、pending のまま継続
  if (item.repeat && item.repeat !== "none") {
    const next = nextOccurrence(item.repeat, item.hh, item.mm, item.weekdays, item.tzOffset, Date.now());
    if (Number.isFinite(next)) {
      item.sendAt = next;
      item.timer = setTimeout(() => fireScheduled(s, item), next - Date.now());
      return;
    }
  }
  item.status = ok ? "sent" : "failed";
  item.error = item.lastError;
  item.doneAt = Date.now();
}

function validateShortenerInput(body) {
  const originalUrl = typeof body.originalUrl === "string" ? body.originalUrl.trim() : "";
  const title = typeof body.title === "string" ? body.title.trim().slice(0, 100) : "";
  const customCode = typeof body.customCode === "string" ? body.customCode.trim() : "";
  if (!originalUrl || originalUrl.length > 5000) throw new Error("URLは1〜5000文字で入力してください");
  let parsed;
  try { parsed = new URL(originalUrl); } catch { throw new Error("URLの形式が正しくありません"); }
  if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname) throw new Error("http:// または https:// のURLだけ利用できます");
  if (customCode && !/^[A-Za-z0-9_]{5,30}$/.test(customCode)) throw new Error("カスタムコードは英数字と _ の5〜30文字で入力してください");
  return { originalUrl, title, customCode };
}

// 発言の記録はセッションごとの鍵で暗号化し、セッションが終わったら消す。
// 鍵はメモリ上にしかないため、前回の起動で残ったファイルは読めない。起動時にまとめて消す。
const RECORD_DIR = join(__dirname, "records", "sessions");
await rm(RECORD_DIR, { recursive: true, force: true }).catch(() => {});

function sealRecord(key, text) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}

function openRecord(key, line) {
  const b = Buffer.from(line, "base64");
  const d = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12), { authTagLength: 16 });
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
}

function recordDirFor(s) {
  return join(RECORD_DIR, createHash("sha256").update(s.id).digest("hex").slice(0, 32));
}

async function startRecording(s, chatMid) {
  if (s.recorders.has(chatMid)) return;
  const dir = recordDirFor(s);
  await mkdir(dir, { recursive: true });
  const chat = await s.client.getSquareChat(chatMid);
  const ac = new AbortController();
  chat.on("message", (msg) => {
    const m = msg.raw?.message;
    if (!m || typeof m.text !== "string" || m.text === "") return;
    const rec = {
      at: Number(m.createdTime) || Date.now(),
      fromMid: msg.from?.id || m._from || m.from || "",
      text: m.text,
    };
    appendFile(join(dir, `${chatMid}.enc`), sealRecord(s.recordKey, JSON.stringify(rec)) + "\n", "utf8").catch(() => {});
  });
  chat.listen({ signal: ac.signal, onError: () => {} }).catch(() => {});
  s.recorders.set(chatMid, { ac });
}

function stopRecording(s, chatMid) {
  const r = s.recorders.get(chatMid);
  if (r) {
    r.ac.abort();
    s.recorders.delete(chatMid);
  }
}

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

// 部屋ごとの自分の役職。{ roles: squareMid → 役職（取れなければ null）, failed }
async function myRolesIn(s, chats) {
  const mids = [...new Set(chats.map((c) => String(c.raw?.squareMid ?? "")).filter(Boolean))];
  const roles = new Map();
  let failed = 0;
  await mapPool(mids, 8, async (squareMid) => {
    try {
      const { myMembership } = await s.client.base.square.getSquare({ squareMid });
      roles.set(squareMid, normalizeRole(myMembership?.role));
    } catch {
      roles.set(squareMid, null);
      failed++;
    }
  });
  return { roles, failed };
}

async function resolveSquareMidOf(s, chatMid) {
  // 参加中一覧から squareMid を引く（getSquareChat が NOT_FOUND を返す部屋でも取得できる）
  try {
    const { chats } = await fetchJoined(s.client);
    const hit = chats.find((c) => c.raw?.squareChatMid === chatMid);
    const mid = String(hit?.raw?.squareMid ?? "");
    if (mid.startsWith("s")) return mid;
  } catch {}
  const chat = await s.client.getSquareChat(chatMid);
  const squareMid = String(chat.raw?.squareMid ?? "");
  if (!squareMid.startsWith("s")) throw new Error("このチャットのノート情報を取得できませんでした");
  return squareMid;
}

// wanted を渡すと、その投稿がすべて見つかった時点で読むのをやめる
async function listAllNotes(s, squareMid, wanted) {
  const seen = new Map();
  let cursor;
  for (let page = 0; page < 200 && seen.size < 1000; page++) {
    const res = await s.client.base.timeline.listPost({
      homeId: squareMid,
      sourceType: "TIMELINE",
      ...(cursor ? { postId: cursor } : {}),
    });
    if (!res || Number(res.code) !== 0) throw new Error(`ノート一覧の取得に失敗しました（code ${res?.code}）`);
    const feeds = Array.isArray(res.result?.feeds) ? res.result.feeds : [];
    for (const f of feeds) {
      const id = String(f?.post?.postInfo?.postId ?? f?.post?.postId ?? "");
      if (id) seen.set(id, String(f.post.contents?.text ?? f.post.text ?? ""));
    }
    if (wanted?.every((id) => seen.has(id))) break;
    const info = res.result?.scrollInfo;
    if (!info || info.empty === true || !info.postId) break;
    if (String(info.postId) === cursor) break;
    cursor = String(info.postId);
  }
  return seen;
}

async function listAllNotePostIds(s, squareMid) {
  return [...(await listAllNotes(s, squareMid)).keys()];
}

async function readRecords(s, chatMid, pid) {
  let raw = "";
  try {
    raw = await readFile(join(recordDirFor(s), `${chatMid}.enc`), "utf8");
  } catch {
    return [];
  }
  const all = raw.split("\n").filter(Boolean).map((line) => JSON.parse(openRecord(s.recordKey, line)));
  return all.filter((r) => r.fromMid === pid).slice(-200).reverse();
}

const STATIC_FILES = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/index.html": ["index.html", "text/html; charset=utf-8"],
  "/style.css": ["style.css", "text/css; charset=utf-8"],
  "/index.js": ["index.js", "text/javascript; charset=utf-8"],
  "/img/logo.jpg": ["img/logo.jpg", "image/jpeg"],
  "/img/ogp.jpg": ["img/ogp.jpg", "image/jpeg"],
  ...Object.fromEntries(["local", "day", "week", "month", "root"].map((k) => [`/img/badge-${k}.svg`, [`img/badge-${k}.svg`, "image/svg+xml"]])),
  "/img/lock-chain.svg": ["img/lock-chain.svg", "image/svg+xml"],
  "/img/line-logo.svg": ["img/line-logo.svg", "image/svg+xml"],
  "/img/support-qr.png": ["img/support-qr.png", "image/png"],
  "/img/welcome.webp": ["img/welcome.webp", "image/webp"],
  "/img/deco-left.gif": ["img/deco-left.gif", "image/gif"],
  "/img/deco-right.webp": ["img/deco-right.webp", "image/webp"],
  "/img/deco-photo.webp": ["img/deco-photo.webp", "image/webp"],
};

// どの応答にも付ける防御用ヘッダー
function setSecurityHeaders(res) {
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("x-frame-options", "DENY");
  res.setHeader("referrer-policy", "no-referrer"); // アクセスリンクの鍵を外部サイトに渡さない
  res.setHeader("permissions-policy", "camera=(), microphone=(), geolocation=()");
  if (ON_RENDER) res.setHeader("strict-transport-security", "max-age=31536000");
}

// 実行できるスクリプトを index.js と、index.html に直接書いたものだけに絞る
function cspFor(html) {
  const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((m) => `'sha256-${createHash("sha256").update(m[1].replace(/\r\n/g, "\n")).digest("base64")}'`);
  return [
    "default-src 'none'",
    `script-src 'self' ${hashes.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://profile.line-scdn.net",
    "connect-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

function sendJson(res, code, body) {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

async function readJson(req, limit = 16 * 1024) {
  const ct = String(req.headers["content-type"] ?? "").toLowerCase();
  if (!ct.startsWith("application/json")) throw httpError(415, "Content-Type は application/json にしてください");
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > limit) throw httpError(413, "リクエストが大きすぎます");
  }
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw httpError(400, "JSON の形式が正しくありません");
  }
}

const ROLE_BY_NAME = { ADMIN: 1, CO_ADMIN: 2, MEMBER: 10 };
function normalizeAdId(v) {
  return typeof v === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(v) ? v : "";
}
function normalizeAd(a) {
  const action = a.action && typeof a.action === "object" ? a.action : {};
  const type = action.type === "url" || action.type === "panel" || action.type === "shop" || action.type === "menu" ? action.type : "panel";
  const slots = Array.isArray(a.slots) ? a.slots.map(String).filter((s) => /^(top|dash|dev|meta)$/.test(s)) : [];
  const accent = /^#[0-9a-fA-F]{3,8}$/.test(String(a.accent || "")) ? String(a.accent) : "#38bdff";
  return {
    id: normalizeAdId(a.id),
    emoji: String(a.emoji || "📣").slice(0, 8),
    badge: String(a.badge || "PR").slice(0, 12),
    title: String(a.title || "").slice(0, 80),
    body: String(a.body || "").slice(0, 200),
    cta: String(a.cta || "開く").slice(0, 20),
    accent,
    slots: slots.length ? slots : ["top"],
    action: type === "url"
      ? { type, url: /^https?:\/\//i.test(String(action.url || "")) ? String(action.url).slice(0, 500) : "" }
      : type === "panel"
        ? { type, panel: String(action.panel || "roomlab").slice(0, 40) }
        : type === "menu"
          ? { type, ...(/^(https?:\/\/|\/img\/[A-Za-z0-9._-]+$)/i.test(String(action.image || "")) ? { image: String(action.image).slice(0, 500) } : {}) }
          : { type },
    active: a.active !== false,
    weight: Math.min(10, Math.max(1, Number(a.weight) || 1)),
  };
}
function normalizeRole(role) {
  if (typeof role === "number") return role;
  if (typeof role === "string") {
    if (/^\d+$/.test(role)) return Number(role);
    return ROLE_BY_NAME[role.toUpperCase()] ?? 10;
  }
  return 10;
}

function isChatMid(value) {
  return typeof value === "string" && /^m[0-9A-Za-z]{10,}$/.test(value);
}

const server = http.createServer(async (req, res) => {
  try {
    setSecurityHeaders(res);
    if (!ALLOWED_HOSTS.has(req.headers.host ?? "")) {
      return sendJson(res, 403, { error: "許可されていないホストです" });
    }
    if (req.headers.origin) {
      let originHost = "";
      try { originHost = new URL(req.headers.origin).host; } catch {}
      if (!ALLOWED_HOSTS.has(originHost)) {
        return sendJson(res, 403, { error: "許可されていないオリジンです" });
      }
    }

    const url = new URL(req.url, `http://localhost:${PORT}`);
    // セッションを新しく作るのはトップページと API だけ。画像・ping・お知らせ・404 では作らない。
    const needsSession = url.pathname === "/" || url.pathname === "/index.html"
      || (url.pathname.startsWith("/api/") && url.pathname !== "/api/ping" && url.pathname !== "/api/announcements");
    const s = needsSession ? getSession(req, res) : findSession(req);

    if (req.method === "GET" && url.pathname === "/api/shortener/history") {
      return sendJson(res, 200, { history: s.shortenerHistory });
    }

    if (req.method === "POST" && url.pathname === "/api/shortener") {
      let input;
      try { input = validateShortenerInput(await readJson(req)); }
      catch (e) { return sendJson(res, e.status ?? 400, { error: e.message }); }
      if (s.shortenerRequestInFlight) return sendJson(res, 429, { error: "短縮処理中です。完了してから再度お試しください" });
      if (Date.now() < s.shortenerRateLimitUntil) {
        const seconds = Math.ceil((s.shortenerRateLimitUntil - Date.now()) / 1000);
        return sendJson(res, 429, { error: `is.gdの利用制限に達しました。約${seconds}秒待ってから再試行してください` });
      }
      try {
        const history = s.shortenerHistory;
        const cached = history.find((item) => item.originalUrl === input.originalUrl && item.customCode === input.customCode);
        if (cached) return sendJson(res, 200, { shortUrl: cached.shortUrl, cached: true, history });

        s.shortenerRequestInFlight = true;
        const endpoint = new URL("https://is.gd/create.php");
        endpoint.searchParams.set("format", "json");
        endpoint.searchParams.set("url", input.originalUrl);
        if (input.customCode) endpoint.searchParams.set("shorturl", input.customCode);
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        let response;
        try {
          response = await fetch(endpoint, { signal: controller.signal, headers: { "accept": "application/json" } });
        } finally { clearTimeout(timeout); }
        const result = await response.json().catch(() => ({}));
        if (result.errorcode) {
          if (Number(result.errorcode) === 3) s.shortenerRateLimitUntil = Date.now() + 60_000;
          const message = String(result.errormessage || "is.gdでエラーが発生しました");
          return sendJson(res, Number(result.errorcode) === 3 ? 429 : 400, { error: message, errorCode: Number(result.errorcode) });
        }
        const shortUrl = typeof result.shorturl === "string" ? result.shorturl : "";
        if (!response.ok || !/^https:\/\/is\.gd\/[A-Za-z0-9_]+$/.test(shortUrl)) {
          return sendJson(res, 502, { error: "is.gdから正しい短縮URLを取得できませんでした" });
        }
        const entry = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, title: input.title, originalUrl: input.originalUrl, shortUrl, customCode: input.customCode, createdAt: new Date().toISOString() };
        const nextHistory = [entry, ...history].slice(0, SHORTENER_HISTORY_LIMIT);
        s.shortenerHistory = nextHistory;
        return sendJson(res, 200, { shortUrl, cached: false, history: nextHistory });
      } catch (e) {
        const message = e?.name === "AbortError" ? "is.gdへの接続がタイムアウトしました" : `短縮URLを発行できませんでした: ${e?.message ?? e}`;
        return sendJson(res, 502, { error: message });
      } finally {
        s.shortenerRequestInFlight = false;
      }
    }

    if (req.method === "GET" && url.pathname === "/api/ping") {
      return sendJson(res, 200, { t: Date.now() });
    }

    if (req.method === "GET" && url.pathname === "/api/status") {
      return sendJson(res, 200, { ...s.state, loggedIn: s.client !== null });
    }

    if (req.method === "POST" && url.pathname === "/api/login") {
      if (s.client) return sendJson(res, 200, { status: "ok" });
      if (s.loginPromise) return sendJson(res, 202, { status: "pending" });

      const { email, password } = await readJson(req);
      if (typeof email !== "string" || typeof password !== "string" || !email || !password) {
        return sendJson(res, 400, { error: "メールアドレスとパスワードを入力してください" });
      }

      const g = loginGate(req);
      if (g.blocked) return loginBlockedJson(res, g);

      s.state = { status: "logging_in", pincode: null, error: null };
      s.loginPromise = loginWithPassword(
        {
          email,
          password,
          onPincodeRequest(pincode) {
            s.state = { ...s.state, pincode: String(pincode) };
          },
        },
        { device: "IOSIPAD" },
      )
        .then((c) => {
          s.client = c;
          s.state = { status: "ok", pincode: null, error: null };
          loginGateReset(req);
        })
        .catch((e) => {
          s.state = { status: "error", pincode: null, error: String(e?.message ?? e) };
        })
        .finally(() => {
          s.loginPromise = null;
        });

      return sendJson(res, 202, { status: "started" });
    }

    if (req.method === "POST" && url.pathname === "/api/login-token") {
      if (s.client) return sendJson(res, 200, { status: "ok" });
      const { authToken } = await readJson(req);
      const token = typeof authToken === "string" ? authToken.trim() : "";
      if (!token || token.length > 4096) {
        return sendJson(res, 400, { error: "認証トークンを入力してください" });
      }
      const gt = loginGate(req);
      if (gt.blocked) return loginBlockedJson(res, gt);
      s.state = { status: "logging_in", pincode: null, error: null };
      try {
        s.client = await loginWithAuthToken(token, { device: "IOSIPAD" });
        s.state = { status: "ok", pincode: null, error: null };
        loginGateReset(req);
        return sendJson(res, 200, { status: "ok" });
      } catch (e) {
        s.state = { status: "error", pincode: null, error: String(e?.message ?? e) };
        return sendJson(res, 401, { error: `トークンでのログインに失敗しました: ${s.state.error}` });
      }
    }

    // LIFF で開いたとき。本人だと確かめ、保存があればログインまで済ませる
    if (req.method === "POST" && url.pathname === "/api/liff/login") {
      if (!isLiffId(LIFF_ID)) return sendJson(res, 404, { error: "LIFF は使えません" });
      liffGate(req);
      const { idToken } = await readJson(req);
      const sub = await verifyIdToken(LIFF_ID, idToken);
      if (!sub) return sendJson(res, 401, { error: "LINE で本人を確認できませんでした" });
      s.liffSub = sub;
      if (s.client) return sendJson(res, 200, { status: "ok" });
      const rec = liffStore.find(sub);
      if (!rec || !ROOTS.has(rec.mid) || s.loginPromise || s.state.status === "logging_in") return sendJson(res, 200, { status: "none" });
      s.state = { status: "logging_in", pincode: null, error: null };
      try {
        const client = await liffClient(rec);
        if (liffStore.find(sub) !== rec) { // 待っている間にログアウトした
          s.state = { status: "idle", pincode: null, error: null };
          return sendJson(res, 200, { status: "none" });
        }
        await liffStore.put(sub, rec.mid, client).catch(() => {}); // 期限を延ばせなくても、ログインはできる
        s.client = client;
        s.state = { status: "ok", pincode: null, error: null };
        return sendJson(res, 200, { status: "ok" });
      } catch (e) {
        console.warn(`LIFF の自動ログインに失敗しました: ${e?.message ?? e}`);
        liffStore.failed(sub);
        s.state = { status: "idle", pincode: null, error: null };
        return sendJson(res, 200, { status: "none" });
      }
    }

    // 次からは LIFF のリンクだけで入れるようにする。残すのは開発者のログイン情報だけ
    if (req.method === "POST" && url.pathname === "/api/liff/keep") {
      const mid = await guardMidOf(s);
      if (!s.liffSub || !liffStore.ready || !ROOTS.has(mid)) return sendJson(res, 200, { saved: false });
      await liffStore.put(s.liffSub, mid, s.client);
      return sendJson(res, 200, { saved: true });
    }

    if (req.method === "POST" && url.pathname === "/api/liff/forget") {
      await liffStore.forget(await guardMidOf(s));
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "POST" && url.pathname === "/api/login-qr") {
      if (s.client) return sendJson(res, 200, { status: "ok" });
      if (s.loginPromise) return sendJson(res, 202, { status: "started" });
      const gq = loginGate(req);
      if (gq.blocked) return loginBlockedJson(res, gq);
      s.state = { status: "logging_in", pincode: null, error: null, qrSvg: null, qrUrl: null };
      s.loginPromise = loginWithQR(
        {
          async onReceiveQRUrl(qrUrl) {
            try {
              const svg = await QRCode.toString(String(qrUrl), { type: "svg", margin: 2, color: { dark: "#000000", light: "#ffffff" } });
              s.state = { ...s.state, qrSvg: svg, qrUrl: String(qrUrl) };
            } catch {
              s.state = { ...s.state, qrUrl: String(qrUrl) }; // QR 画像が作れなくてもリンクは出す
            }
          },
          onPincodeRequest(pincode) {
            s.state = { ...s.state, pincode: String(pincode) };
          },
        },
        { device: "IOSIPAD" },
      )
        .then((c) => {
          s.client = c;
          s.state = { status: "ok", pincode: null, error: null, qrSvg: null, qrUrl: null };
          loginGateReset(req);
        })
        .catch((e) => {
          s.state = { status: "error", pincode: null, error: String(e?.message ?? e), qrSvg: null, qrUrl: null };
        })
        .finally(() => {
          s.loginPromise = null;
        });
      return sendJson(res, 202, { status: "started" });
    }

    if (req.method === "GET" && url.pathname === "/api/access/quota") {
      return sendJson(res, 200, linkQuota(await guardMidOf(s)));
    }

    if (req.method === "POST" && url.pathname === "/api/access/issue") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const token = s.client.authToken;
      if (!token) return sendJson(res, 400, { error: "このログイン方法ではアクセスリンクを発行できません" });
      const body = await readJson(req).catch(() => ({}));
      const kind = body && body.purpose === "device" ? "device" : "link";
      const mid = await guardMidOf(s);
      if (kind === "link" && linkQuota(mid).left === 0) {
        return sendJson(res, 403, { error: `無課金で発行できるのは${LINK_FREE_MAX}回までです。期間パスがあると、何回でも発行できます` });
      }
      const prev = kind === "device" ? s.deviceHandle : s.linkHandle;
      if (prev) accessHandles.delete(prev); // 再発行で前のものを無効化
      const handle = issueAccess(token, kind === "device");
      if (kind === "device") s.deviceHandle = handle; else s.linkHandle = handle;
      const v = accessHandles.get(handle);
      if (kind === "device") return sendJson(res, 200, { handle, expiresAt: v.expiresAt });
      if (!linkQuota(mid).unlimited) await countLink(mid);
      return sendJson(res, 200, { quota: linkQuota(mid), url: `${originOf(req)}/?k=${handle}`, expiresAt: v.expiresAt });
    }

    if (req.method === "POST" && url.pathname === "/api/access/consume") {
      const body = await readJson(req).catch(() => ({}));
      const handle = body && typeof body.handle === "string" ? body.handle.trim() : "";
      pruneAccess();
      const v = handle && accessHandles.get(handle);
      if (!v) return sendJson(res, 404, { error: "リンクが無効か、期限切れです" });
      if (s.client) return sendJson(res, 200, { status: "ok" });
      const ga = loginGate(req);
      if (ga.blocked) return loginBlockedJson(res, ga);
      s.state = { status: "logging_in", pincode: null, error: null };
      try {
        s.client = await loginWithAuthToken(v.authToken, { device: "IOSIPAD" });
        s.state = { status: "ok", pincode: null, error: null };
        loginGateReset(req);
        if (v.device) { // 自動ログインは、使っている間は延ばす。ログアウトで消せるように覚えておく
          v.expiresAt = Date.now() + ACCESS_TTL_MS;
          s.deviceHandle = handle;
        }
        return sendJson(res, 200, { status: "ok" });
      } catch (e) {
        accessHandles.delete(handle); // 失敗したトークンは捨てる
        s.state = { status: "error", pincode: null, error: String(e?.message ?? e) };
        return sendJson(res, 401, { error: `自動ログインに失敗しました: ${s.state.error}` });
      }
    }

    if (req.method === "POST" && url.pathname === "/api/access/forget") {
      const body = await readJson(req).catch(() => ({}));
      const handle = body && typeof body.handle === "string" ? body.handle.trim() : "";
      if (handle) accessHandles.delete(handle);
      if (s.deviceHandle === handle) s.deviceHandle = null;
      if (s.linkHandle === handle) s.linkHandle = null;
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "GET" && url.pathname === "/api/share-qr") {
      if (!s.client) return sendJson(res, 401, { error: "ログインしていません" });
      try {
        const base = s.client.base ?? s.client;
        const userId = String(base.profile?.userid ?? "");
        if (!userId) return sendJson(res, 400, { error: "LINE ID が未設定のため、QR コードは作れません" });
        const link = `https://line.me/ti/p/~${userId}`;
        const svg = await QRCode.toString(link, { type: "svg", margin: 2, color: { dark: "#000000", light: "#ffffff" } });
        return sendJson(res, 200, { svg });
      } catch (e) {
        return sendJson(res, 500, { error: `QR コードを作れませんでした: ${e?.message ?? e}` });
      }
    }

    if (req.method === "POST" && url.pathname === "/api/profile") {
      if (!s.client) return sendJson(res, 401, { error: "ログインしていません" });
      const body = await readJson(req);
      const profileAttributes = {};
      if (typeof body.name === "string") {
        const name = body.name.trim();
        if (name.length < 1 || name.length > 20) return sendJson(res, 400, { error: "名前は 1〜20 文字で入力してください" });
        profileAttributes[2] = { value: name, meta: {} };
      }
      if (typeof body.statusMessage === "string") {
        const sm = body.statusMessage.trim();
        if (sm.length > 500) return sendJson(res, 400, { error: "ステータスは 500 文字までです" });
        profileAttributes[16] = { value: sm, meta: {} };
      }
      if (Object.keys(profileAttributes).length === 0) return sendJson(res, 400, { error: "変更する項目がありません" });
      try {
        const base = s.client.base ?? s.client;
        await base.talk.updateProfileAttributes({ request: { profileAttributes } });
        if (base.profile) {
          if (profileAttributes[2]) base.profile.displayName = profileAttributes[2].value;
          if (profileAttributes[16]) base.profile.statusMessage = profileAttributes[16].value;
        }
        return sendJson(res, 200, { ok: true });
      } catch (e) {
        return sendJson(res, 500, { error: `変更に失敗しました: ${e?.message ?? e}` });
      }
    }

    if (req.method === "GET" && url.pathname === "/api/me") {
      if (!s.client) return sendJson(res, 401, { error: "ログインしていません" });
      try {
        const base = s.client.base ?? s.client;
        const talk = base.talk ?? s.client.talk;
        if (!talk || typeof talk.getProfile !== "function") {
          throw new Error("LINEJS の talk サービスが見つかりません（client.base.talk）");
        }
        const p = base.profile ?? (await talk.getProfile());
        const picture = p?.pictureStatus ? `https://profile.line-scdn.net/${p.pictureStatus}` : "";
        return sendJson(res, 200, {
          mid: String(p?.mid ?? ""),
          name: String(p?.displayName ?? ""),
          pictureUrl: picture,
          statusMessage: String(p?.statusMessage ?? ""),
          userId: String(p?.userid ?? ""),
        });
      } catch (e) {
        return sendJson(res, 500, { error: `プロフィールの取得に失敗しました: ${e?.message ?? e}` });
      }
    }

    if (req.method === "GET" && url.pathname === "/api/token-check") {
      if (!s.client) return sendJson(res, 200, { valid: false, reason: "ログインしていません" });
      try {
        await s.client.base.square.getJoinedSquares({ limit: 1 });
        return sendJson(res, 200, { valid: true, checkedAt: Date.now() });
      } catch (e) {
        return sendJson(res, 200, { valid: false, reason: String(e?.message ?? e), checkedAt: Date.now() });
      }
    }

    if (url.pathname === "/api/token") {
      return sendJson(res, 410, { error: "認証トークンの表示は廃止されました" });
    }

    if (req.method === "POST" && url.pathname === "/api/send") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });

      const { chatMid, text, signature } = await readJson(req);
      if (!isChatMid(chatMid)) {
        return sendJson(res, 400, { error: "オープンチャットの ID（m で始まる文字列）が正しくありません" });
      }
      let message = typeof text === "string" ? text.trim() : "";
      if (message.length === 0 || message.length > 500) {
        return sendJson(res, 400, { error: "メッセージは 1〜500 文字で入力してください" });
      }

      if (signature) {
        message = `${message}\n\n${SIGNATURE}`;
        if (message.length > 500) {
          return sendJson(res, 400, { error: "署名を付けると 500 文字を超えます。短くしてください" });
        }
      }

      try {
        const chat = await s.client.getSquareChat(chatMid);
        await chat.sendMessage(message);
        return sendJson(res, 200, { ok: true });
      } catch (e) {
        return sendJson(res, 500, { error: `送信に失敗しました: ${e?.message ?? e}` });
      }
    }

    if (req.method === "POST" && url.pathname === "/api/mention-attack") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const { chatMid, text, targets, signature, ghostAll } = await readJson(req);
      if (!isChatMid(chatMid)) {
        return sendJson(res, 400, { error: "オープンチャットの ID（m で始まる文字列）が正しくありません" });
      }
      const ghost = ghostAll === true;
      const list = Array.isArray(targets) ? targets.filter((t) => t && typeof t.pid === "string" && t.pid) : [];
      if (!ghost && !list.length) {
        return sendJson(res, 400, { error: "メンション対象がありません" });
      }

      // $$ALL ゴーストメンション: 本文に $$ALL を付けて普通のメッセージとして送るだけ
      if (ghost) {
        let ghostBody = typeof text === "string" ? text.trim() : "";
        if (signature) {
          const suffix = `\n\n${SIGNATURE}`;
          if (ghostBody.length + suffix.length + 6 <= 500) ghostBody = `${ghostBody}${suffix}`;
        }
        const GHOST_TOKEN = "$$ALL";
        ghostBody = ghostBody ? `${ghostBody}\n${GHOST_TOKEN}` : GHOST_TOKEN;
        if (ghostBody.length > 500) ghostBody = `${ghostBody.slice(0, 500 - GHOST_TOKEN.length - 1)}\n${GHOST_TOKEN}`;
        try {
          const chat = await s.client.getSquareChat(chatMid);
          await chat.sendMessage(ghostBody);
          return sendJson(res, 200, { ok: true, ghostAll: true });
        } catch (e) {
          return sendJson(res, 500, { error: `ゴーストメンション送信に失敗しました: ${e?.message ?? e}` });
        }
      }

      const mentionEntries = list.map((t) => ({
        pid: t.pid,
        label: `@${String(t.name || "member").replace(/[\r\n\s]+/g, "_")}`,
      }));

      let body = typeof text === "string" ? text.trim() : "";
      const mentionsText = mentionEntries.map((m) => m.label).join(" ");
      body = body ? `${body}\n${mentionsText}` : mentionsText;
      if (signature) {
        const suffix = `\n\n${SIGNATURE}`;
        if (body.length + suffix.length <= 500) {
          body = `${body}${suffix}`;
        }
      }
      if (body.length > 500) {
        body = body.slice(0, 500);
      }

      const mentionees = [];
      let searchFrom = 0;
      for (const m of mentionEntries) {
        const start = body.indexOf(m.label, searchFrom);
        if (start === -1) break;
        const end = start + m.label.length;
        mentionees.push({
          S: String(start),
          E: String(end),
          M: m.pid,
        });
        searchFrom = end;
      }

      const contentMetadata = {
        MENTION: JSON.stringify({ MENTIONEES: mentionees }),
      };

      try {
        const chat = await s.client.getSquareChat(chatMid);
        if (typeof chat.sendMessageWithMention === "function") {
          await chat.sendMessageWithMention(body, list.map((t) => t.pid));
          return sendJson(res, 200, { ok: true, fallbackPlainText: false });
        }
        const base = s.client.base ?? s.client;
        if (base?.square?.sendMessage && mentionees.length > 0) {
          try {
            await base.square.sendMessage({
              squareChatMid: chatMid,
              text: body,
              contentMetadata,
            });
            return sendJson(res, 200, { ok: true, fallbackPlainText: false });
          } catch {}
        }
        await chat.sendMessage(body);
        return sendJson(res, 200, { ok: true, fallbackPlainText: true });
      } catch (e) {
        return sendJson(res, 500, { error: `メンション送信に失敗しました: ${e?.message ?? e}` });
      }
    }

    // メタデータ解析: 直近の発言から contentMetadata を集めて decode して返す
    // syncToken を付けると前回の続きから差分だけ拾う（初回や token 失効時は全体を取り直す）
    if (req.method === "GET" && url.pathname === "/api/meta/scan") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const chatMid = url.searchParams.get("chatMid") ?? "";
      if (!isChatMid(chatMid)) return sendJson(res, 400, { error: "オープンチャットの ID が正しくありません" });
      const n = Number(url.searchParams.get("limit"));
      const limit = Number.isInteger(n) && n > 0 ? Math.min(n, 200) : 50;
      const syncToken = url.searchParams.get("syncToken") ?? "";
      const noToken = url.searchParams.get("full") === "1";
      try {
        const r = await scanChatMeta(s, chatMid, { limit, syncToken: noToken ? "" : syncToken });
        return sendJson(res, 200, r);
      } catch (e) {
        return sendJson(res, 500, { error: e?.message ?? String(e) });
      }
    }

    // メタデータ自由入力で1通送り、サーバーが保存した形をそのまま拾い直す
    if (req.method === "POST" && url.pathname === "/api/meta/send") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const body = await readJson(req, 64 * 1024);
      const chatMid = String(body?.chatMid ?? "");
      if (!isChatMid(chatMid)) return sendJson(res, 400, { error: "オープンチャットの ID が正しくありません" });
      const text = typeof body?.text === "string" ? body.text : "";
      if (text.length > 500) return sendJson(res, 400, { error: "本文は 500 文字までです" });
      const built = buildMetaInput(body?.metadata);
      if (built.error) return sendJson(res, 400, { error: built.error });
      const contentMetadata = built.contentMetadata;
      if (!text && !built.entries.length) return sendJson(res, 400, { error: "本文かメタデータのどちらかを入れてください" });
      const base = s.client.base ?? s.client;
      const startedAt = Date.now();
      let sendResult = null;
      try {
        if (base?.square?.sendMessage) {
          sendResult = await base.square.sendMessage({ squareChatMid: chatMid, text, ...(built.entries.length ? { contentMetadata } : {}) });
        } else {
          const chat = await s.client.getSquareChat(chatMid);
          sendResult = await chat.sendMessage(text);
        }
      } catch (e) {
        return sendJson(res, 500, { error: `送信に失敗しました: ${e?.message ?? e}` });
      }
      let echo = null;
      try { echo = await findMetaEcho(base, chatMid, text, collectSentIds(sendResult), startedAt); } catch {}
      const diff = diffMetaValues(contentMetadata, echo);
      return sendJson(res, 200, { ok: true, chatMid, sent: { text, contentMetadata }, echo, diff });
    }

    // メンション・ビルダー用: 部屋メンバー一覧（pid / 名前）。管理者でなくても読める
    if (req.method === "GET" && url.pathname === "/api/meta/members") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const chatMid = url.searchParams.get("chatMid") ?? "";
      if (!isChatMid(chatMid)) return sendJson(res, 400, { error: "オープンチャットの ID が正しくありません" });
      try {
        const chat = await s.client.getSquareChat(chatMid);
        const members = await fetchMembers(s, chat);
        let myPid = "";
        try {
          const squareMid = String(chat.raw?.squareMid ?? "");
          if (squareMid.startsWith("s")) {
            const sq = await s.client.base.square.getSquare({ squareMid });
            myPid = String(sq?.myMembership?.squareMemberMid ?? "");
          }
        } catch {}
        return sendJson(res, 200, {
          chatMid, myPid,
          members: members.map((m) => ({
            pid: String(m.pid ?? ""),
            name: m.name || "",
            role: m.role ?? null,
            me: !!myPid && String(m.pid) === myPid,
          })),
        });
      } catch (e) {
        return sendJson(res, 500, { error: `メンバー一覧の取得に失敗しました: ${e?.message ?? e}` });
      }
    }

    // メンバー解析Room: 名前・参加日時・PID・権限・アイコン画像をまとめて返す
    if (req.method === "GET" && url.pathname === "/api/memberlab/members") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const chatMid = url.searchParams.get("chatMid") ?? "";
      if (!isChatMid(chatMid)) return sendJson(res, 400, { error: "オープンチャットの ID が正しくありません" });
      try {
        const chat = await s.client.getSquareChat(chatMid);
        const refs = await chat.getMembers();
        const members = [];
        for (let i = 0; i < refs.length; i += 10) {
          members.push(...await Promise.all(refs.slice(i, i + 10).map(async (ref) => {
            let full = ref;
            const haveIcon = !!memberIconOf(ref).url;
            const haveDate = Number(ref.createdAt ?? ref.joinedAt ?? 0) > 0;
            if (!haveIcon || !haveDate) {
              try {
                const { squareMember } = await s.client.base.square.getSquareMember({ squareMemberMid: ref.squareMemberMid });
                if (squareMember) full = { ...ref, ...squareMember, displayName: squareMember.displayName || ref.displayName };
              } catch {}
            }
            return toMemberDetail(full);
          })));
        }
        let myPid = "";
        let myRole = null;
        let chatName = String(chat.raw?.name ?? "");
        try {
          const squareMid = String(chat.raw?.squareMid ?? "");
          if (squareMid.startsWith("s")) {
            const sq = await s.client.base.square.getSquare({ squareMid });
            myPid = String(sq?.myMembership?.squareMemberMid ?? "");
            if (sq?.myMembership?.role !== undefined && sq?.myMembership?.role !== null) myRole = normalizeRole(sq.myMembership.role);
            if (!chatName && sq?.square?.name) chatName = String(sq.square.name);
          }
        } catch {}
        for (const m of members) m.me = !!myPid && m.pid === myPid;
        members.sort((a, b) => (a.role - b.role) || ((b.joinedAt || 0) - (a.joinedAt || 0)) || a.name.localeCompare(b.name, "ja"));
        return sendJson(res, 200, {
          ok: true, chatMid, chatName, memberCount: refs.length, myPid, myRole,
          fetchedAt: Date.now(), members,
        });
      } catch (e) {
        return sendJson(res, 500, { error: `メンバー一覧の取得に失敗しました: ${e?.message ?? e}` });
      }
    }

    // メンバー解析Room: 1人の詳細（生の squareMember を含む）
    if (req.method === "GET" && url.pathname === "/api/memberlab/member") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const chatMid = url.searchParams.get("chatMid") ?? "";
      const pid = url.searchParams.get("pid") ?? "";
      if (!isChatMid(chatMid)) return sendJson(res, 400, { error: "オープンチャットの ID が正しくありません" });
      if (!/^[0-9A-Za-z_-]{6,80}$/.test(pid)) return sendJson(res, 400, { error: "メンバーの ID が正しくありません" });
      try {
        const { squareMember } = await s.client.base.square.getSquareMember({ squareMemberMid: pid });
        if (!squareMember) return sendJson(res, 404, { error: "メンバーが見つかりませんでした" });
        return sendJson(res, 200, {
          ok: true, chatMid, pid,
          detail: toMemberDetail(squareMember),
          raw: squareMember,
        });
      } catch (e) {
        return sendJson(res, 500, { error: `メンバー詳細の取得に失敗しました: ${e?.message ?? e}` });
      }
    }

    // メッセージ即削除（消える通知プローブ / 手動削除用）
    if (req.method === "POST" && url.pathname === "/api/meta/destroy") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const body = await readJson(req, 16 * 1024);
      const chatMid = String(body?.chatMid ?? "");
      if (!isChatMid(chatMid)) return sendJson(res, 400, { error: "オープンチャットの ID が正しくありません" });
      const messageId = String(body?.messageId ?? "");
      if (!/^\d{5,}$/.test(messageId)) return sendJson(res, 400, { error: "メッセージ ID が正しくありません" });
      const threadMid = String(body?.threadMid ?? "");
      const base = s.client.base ?? s.client;
      try {
        await base.square.destroyMessage({ squareChatMid: chatMid, messageId, ...(threadMid ? { threadMid } : {}) });
      } catch (e) {
        try { await base.square.destroyMessage({ squareChatMid: chatMid, messageId }); }
        catch (e2) { return sendJson(res, 500, { error: `削除に失敗しました: ${e2?.message ?? e2}` }); }
      }
      return sendJson(res, 200, { ok: true, messageId, destroyed: true });
    }

    // 消える通知プローブ: 送信 → echo 取得 → 即削除を1回で行う
    if (req.method === "POST" && url.pathname === "/api/meta/vanish") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const body = await readJson(req, 64 * 1024);
      const chatMid = String(body?.chatMid ?? "");
      if (!isChatMid(chatMid)) return sendJson(res, 400, { error: "オープンチャットの ID が正しくありません" });
      const text = typeof body?.text === "string" ? body.text : "";
      if (text.length > 500) return sendJson(res, 400, { error: "本文は 500 文字までです" });
      const built = buildMetaInput(body?.metadata);
      if (built.error) return sendJson(res, 400, { error: built.error });
      const contentMetadata = built.contentMetadata;
      if (!text && !built.entries.length) return sendJson(res, 400, { error: "本文かメタデータのどちらかを入れてください" });
      const base = s.client.base ?? s.client;
      const startedAt = Date.now();
      let sendResult = null;
      try {
        if (base?.square?.sendMessage) {
          sendResult = await base.square.sendMessage({ squareChatMid: chatMid, text, ...(built.entries.length ? { contentMetadata } : {}) });
        } else {
          const chat = await s.client.getSquareChat(chatMid);
          sendResult = await chat.sendMessage(text);
        }
      } catch (e) {
        return sendJson(res, 500, { error: `送信に失敗しました: ${e?.message ?? e}` });
      }
      const sentIds = collectSentIds(sendResult);
      let echo = null;
      try { echo = await findMetaEcho(base, chatMid, text, sentIds, startedAt); } catch {}
      const diff = diffMetaValues(contentMetadata, echo);
      const messageId = String(echo?.id || sentIds[0] || "");
      let destroyed = false;
      let destroyError = "";
      if (!messageId) {
        destroyError = "送信したメッセージの ID を拾えませんでした";
      } else {
        try {
          await base.square.destroyMessage({ squareChatMid: chatMid, messageId, ...(echo?.threadMid ? { threadMid: echo.threadMid } : {}) });
          destroyed = true;
        } catch {
          try {
            await base.square.destroyMessage({ squareChatMid: chatMid, messageId });
            destroyed = true;
          } catch (e2) {
            destroyError = `削除に失敗しました: ${e2?.message ?? e2}`;
          }
        }
      }
      return sendJson(res, 200, {
        ok: true, chatMid, sent: { text, contentMetadata }, echo, diff,
        messageId, destroyed, destroyError,
      });
    }

    // 不可視@自動スキャン: 不可視@文（ゼロ幅 + MENTION S0 E1）と通常文（空白なし）を交互に送り、
    // echo で正規化されないか（キーが消されないか・S/E が書き換わらないか）を自動比較する
    if (req.method === "POST" && url.pathname === "/api/meta/invisible-scan") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const body = await readJson(req, 64 * 1024);
      const chatMid = String(body?.chatMid ?? "");
      if (!isChatMid(chatMid)) return sendJson(res, 400, { error: "オープンチャットの ID が正しくありません" });
      const ZW = "\u200b";
      const baseRaw = typeof body?.baseText === "string" && body.baseText.trim() ? body.baseText : "不可視テスト";
      const baseText = baseRaw.slice(0, 480);
      const pairsNum = Number(body?.pairs);
      const pairs = Number.isInteger(pairsNum) ? Math.min(5, Math.max(1, pairsNum)) : 1;
      const gapMs = 1200;
      const base = s.client.base ?? s.client;
      let myPid = typeof body?.myPid === "string" ? body.myPid : "";
      if (!myPid) {
        try {
          const chat = await s.client.getSquareChat(chatMid);
          const squareMid = String(chat.raw?.squareMid ?? "");
          if (squareMid.startsWith("s")) {
            const sq = await base.square.getSquare({ squareMid });
            myPid = String(sq?.myMembership?.squareMemberMid ?? "");
          }
        } catch {}
      }
      const invisText = ZW + baseText;
      const plainText = baseText;
      const invisEntry = { S: "0", E: "1", ...(myPid ? { M: myPid } : {}), A: "0" };
      const sequence = [];
      for (let i = 0; i < pairs; i++) {
        sequence.push({ kind: "invisible", label: `不可視@ #${i + 1}`, text: invisText, metadata: { MENTION: JSON.stringify({ MENTIONEES: [invisEntry] }) } });
        sequence.push({ kind: "plain", label: `通常文 #${i + 1}`, text: plainText, metadata: {} });
      }
      const results = [];
      for (let i = 0; i < sequence.length; i++) {
        const item = sequence[i];
        const startedAt = Date.now();
        try {
          const sendResult = await base.square.sendMessage({ squareChatMid: chatMid, text: item.text, ...(Object.keys(item.metadata).length ? { contentMetadata: item.metadata } : {}) });
          let echo = null;
          try { echo = await findMetaEcho(base, chatMid, item.text, collectSentIds(sendResult), startedAt); } catch {}
          const diff = diffMetaValues(item.metadata, echo);
          const echoText = echo ? String(echo.text ?? "") : null;
          const echoMention = echo ? (echo.metadata || []).find((kv) => kv.key === "MENTION") : null;
          let echoEntries = null;
          if (echoMention) {
            try {
              const o = JSON.parse(echoMention.raw);
              echoEntries = o && Array.isArray(o.MENTIONEES) ? o.MENTIONEES : null;
            } catch {}
          }
          const checks = {
            echo: !!echo,
            mentionKey: !!echoMention,
            s0e1: !!(echoEntries && echoEntries.some((me) => String(me && me.S) === "0" && String(me && me.E) === "1")),
            zeroWidth: echoText !== null ? echoText.startsWith(ZW) : false,
            textSame: echoText !== null ? echoText === item.text : false,
            normalized: echoText !== null && echoText !== item.text,
            mentionEntries: echoEntries,
          };
          results.push({ kind: item.kind, label: item.label, ok: true, text: item.text, metadata: item.metadata, echo, diff, checks });
        } catch (e) {
          results.push({ kind: item.kind, label: item.label, error: `送信に失敗しました: ${e?.message ?? e}` });
        }
        if (i < sequence.length - 1) await sleepMs(gapMs);
      }
      const invis = results.filter((r) => r.kind === "invisible" && r.ok);
      const plain = results.filter((r) => r.kind === "plain" && r.ok);
      const summary = {
        total: results.length,
        invisibleSent: invis.length,
        plainSent: plain.length,
        mentionKept: invis.filter((r) => r.checks.mentionKey && r.checks.s0e1).length,
        zeroKept: invis.filter((r) => r.checks.zeroWidth).length,
        textChanged: results.filter((r) => r.ok && r.checks.normalized).length,
        plainGotMention: plain.filter((r) => r.checks.mentionKey).length,
        errors: results.filter((r) => r.error).length,
      };
      return sendJson(res, 200, { ok: true, chatMid, myPid, baseText, results, summary });
    }

    // プローブ送信: 1通ずつ送って echo とキー単位で比較。batch で複数パターンをまとめて検証できる
    if (req.method === "POST" && url.pathname === "/api/meta/probe") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const body = await readJson(req, 512 * 1024);
      const chatMid = String(body?.chatMid ?? "");
      if (!isChatMid(chatMid)) return sendJson(res, 400, { error: "オープンチャットの ID が正しくありません" });
      const batch = Array.isArray(body?.batch) ? body.batch : [{ label: body?.label ?? "", text: body?.text, metadata: body?.metadata }];
      if (!batch.length) return sendJson(res, 400, { error: "テスト内容がありません" });
      if (batch.length > 20) return sendJson(res, 400, { error: "まとめて送れるのは 20 件までです" });
      const gapMs = Math.min(5000, Math.max(500, Number(body?.intervalMs) || 1200));
      const base = s.client.base ?? s.client;
      const results = [];
      for (let i = 0; i < batch.length; i++) {
        const item = batch[i] && typeof batch[i] === "object" ? batch[i] : {};
        const label = String(item.label ?? `#${i + 1}`).slice(0, 80);
        const text = typeof item.text === "string" ? item.text : "";
        if (text.length > 500) {
          results.push({ label, error: `本文は 500 文字までです（${text.length} 文字）`, textLen: text.length });
          continue;
        }
        const built = buildMetaInput(item.metadata);
        if (built.error) {
          results.push({ label, error: built.error, textLen: text.length, keys: Object.keys(item.metadata && typeof item.metadata === "object" ? item.metadata : {}).map((k) => k + "(" + (typeof item.metadata[k] === "string" ? item.metadata[k].length : JSON.stringify(item.metadata[k] ?? "").length) + ")" ) });
          continue;
        }
        if (!text && !built.entries.length) { results.push({ label, error: "本文かメタデータのどちらかを入れてください" }); continue; }
        const startedAt = Date.now();
        try {
          let sendResult = null;
          if (base?.square?.sendMessage) {
            sendResult = await base.square.sendMessage({ squareChatMid: chatMid, text, ...(built.entries.length ? { contentMetadata: built.contentMetadata } : {}) });
          } else {
            const chat = await s.client.getSquareChat(chatMid);
            sendResult = await chat.sendMessage(text);
          }
          let echo = null;
          try { echo = await findMetaEcho(base, chatMid, text, collectSentIds(sendResult), startedAt); } catch {}
          const diff = diffMetaValues(built.contentMetadata, echo);
          results.push({ label, ok: true, text, textLen: text.length, metadata: built.contentMetadata, echo, diff });
        } catch (e) {
          results.push({ label, error: `送信に失敗しました: ${e?.message ?? e}`, textLen: text.length });
        }
        if (i < batch.length - 1) await sleepMs(gapMs);
      }
      return sendJson(res, 200, { ok: true, chatMid, results });
    }

    // 全管理OCのメタデータを一括スキャン（bulk-note と同じ prepare → run 方式）
    if (req.method === "POST" && url.pathname === "/api/meta/scan-all/prepare") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      try {
        const { chats } = await fetchJoined(s.client);
        const { roles, failed } = await myRolesIn(s, chats);
        const seen = new Set();
        const targets = [];
        for (const c of chats) {
          const squareMid = c.raw?.squareMid;
          const chatMid = c.raw?.squareChatMid;
          if (!squareMid || !chatMid || !String(squareMid).startsWith("s")) continue;
          const role = roles.get(squareMid);
          if ((role === 1 || role === 2) && !seen.has(chatMid)) {
            seen.add(chatMid);
            targets.push({ id: chatMid, squareMid, name: c.raw?.name || "(名前なし)" });
          }
        }
        if (targets.length === 0) return sendJson(res, 400, { error: "あなたが管理者・副管理者のOCが見つかりませんでした" });
        s.bulkMeta = { token: randomUUID(), targets, expires: Date.now() + 120000 };
        return sendJson(res, 200, { count: targets.length, names: targets.slice(0, 10).map((t) => t.name), failed, token: s.bulkMeta.token });
      } catch (e) {
        return sendJson(res, 500, { error: `対象OCの取得に失敗しました: ${e?.message ?? e}` });
      }
    }

    if (req.method === "POST" && url.pathname === "/api/meta/scan-all/run") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const runBody = await readJson(req).catch(() => ({}));
      const bm = s.bulkMeta;
      if (!bm || bm.token !== (runBody && runBody.token) || Date.now() > bm.expires) {
        s.bulkMeta = null;
        return sendJson(res, 400, { error: "確認の有効期限が切れました。もう一度やり直してください" });
      }
      const items = bm.targets;
      s.bulkMeta = null;
      const aggregate = {
        chats: 0, messages: 0, withMeta: 0, failed: 0,
        keys: {}, unknown: {},
        mention: { entries: 0, allFlag: 0, invisible: 0, dupPid: 0, outOfRange: 0, sGtE: 0, splitSurrogate: 0, withPid: 0, uniquePids: 0 },
      };
      const worker = async (item) => {
        try {
          const r = await scanChatMeta(s, item.id, { limit: 200 });
          aggregate.chats++;
          aggregate.messages += r.returned;
          aggregate.withMeta += r.messages.filter((m) => m.metadata.length).length;
          for (const [k, st] of Object.entries(r.stats.keys)) {
            const cur = aggregate.keys[k] || (aggregate.keys[k] = { key: k, count: 0, chats: [], senders: [], minLen: st.minLen, maxLen: st.maxLen, top: {} });
            cur.count += st.count;
            if (!cur.chats.includes(item.name)) cur.chats.push(item.name);
            for (const sd of st.senders) if (!cur.senders.includes(sd)) cur.senders.push(sd);
            cur.minLen = Math.min(cur.minLen, st.minLen);
            cur.maxLen = Math.max(cur.maxLen, st.maxLen);
            for (const t of st.top || []) {
              const tk = t.value.length > 120 ? t.value.slice(0, 120) + "…" : t.value;
              cur.top[tk] = (cur.top[tk] || 0) + t.count;
            }
          }
          for (const uk of r.stats.unknown) {
            let cur = aggregate.unknown[uk.key];
            if (!cur) cur = aggregate.unknown[uk.key] = { key: uk.key, count: 0, samples: [] };
            cur.count += uk.count;
            for (const sample of uk.samples) if (cur.samples.length < 5 && !cur.samples.includes(sample)) cur.samples.push(sample);
          }
          const mt = r.stats.mention;
          for (const k of ["entries", "allFlag", "invisible", "dupPid", "outOfRange", "sGtE", "splitSurrogate", "withPid"]) aggregate.mention[k] += mt[k] || 0;
          aggregate.mention.uniquePids += mt.uniquePids || 0;
        } catch (e) {
          aggregate.failed++;
          throw e;
        }
      };
      try {
        const job = startJob(s, "meta", items, worker, { label: "全管理OCメタ解析", aggregate });
        return sendJson(res, 200, { id: job.id, total: items.length });
      } catch (e) {
        return sendJson(res, e?.status ?? 500, { error: String(e?.message ?? e) });
      }
    }

    if (req.method === "GET" && url.pathname === "/api/chats") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      try {
        const { chats, partial } = await fetchJoined(s.client);
        const base = chats.map((c) => ({
          name: c.raw?.name || "(名前なし)",
          mid: c.raw?.squareChatMid || "",
        })).filter((c) => c.mid);
        // 各OCの現在のメンバー数を並列取得（取れなければ null）
        const list = await mapPool(base, 20, async (c) => {
          try {
            const st = await s.client.base.square.getSquareChatStatus({ squareChatMid: c.mid });
            const count = st?.chatStatus?.otherStatus?.memberCount;
            return { ...c, count: Number.isFinite(count) ? count : null };
          } catch {
            return { ...c, count: null };
          }
        });
        return sendJson(res, 200, { chats: list, partial });
      } catch (e) {
        return sendJson(res, 500, { error: `一覧の取得に失敗しました: ${e?.message ?? e}` });
      }
    }

    // 全OC横断ビュー：人数・未読・最新メッセージをまとめて取得
    if (req.method === "GET" && url.pathname === "/api/overview") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      try {
        const { chats } = await fetchJoined(s.client);
        const base = chats.map((c) => ({
          name: c.raw?.name || "(名前なし)",
          mid: c.raw?.squareChatMid || "",
        })).filter((c) => c.mid);
        const rooms = await mapPool(base, 20, async (c) => {
          try {
            const st = await s.client.base.square.getSquareChatStatus({ squareChatMid: c.mid });
            const cs = st?.chatStatus ?? {};
            const other = cs.otherStatus ?? {};
            const msg = cs.lastMessage?.message ?? {};
            return {
              ...c,
              memberCount: Number.isFinite(other.memberCount) ? other.memberCount : null,
              unreadCount: Number.isFinite(other.unreadMessageCount) ? other.unreadMessageCount : null,
              lastText: typeof msg.text === "string" ? msg.text.slice(0, 120) : "",
              lastSender: typeof cs.senderDisplayName === "string" ? cs.senderDisplayName : "",
              lastAt: Number(msg.createdTime) || 0,
              ok: true,
            };
          } catch {
            return { ...c, memberCount: null, unreadCount: null, lastText: "", lastSender: "", lastAt: 0, ok: false };
          }
        });
        return sendJson(res, 200, { rooms });
      } catch (e) {
        return sendJson(res, 500, { error: `横断ビューの取得に失敗しました: ${e?.message ?? e}` });
      }
    }

    // 管理・副管理OC一覧取得API
    if (req.method === "GET" && url.pathname === "/api/admin/chats") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      try {
        const { chats } = await fetchJoined(s.client);
        const { roles, failed } = await myRolesIn(s, chats);
        const adminChats = [];
        for (const c of chats) {
          const mid = c.raw?.squareChatMid;
          const squareMid = c.raw?.squareMid;
          if (!mid || !squareMid) continue;
          const role = roles.get(squareMid);
          if (role === 1 || role === 2) adminChats.push({ name: c.raw?.name || "(名前なし)", mid, role });
        }
        return sendJson(res, 200, { chats: adminChats, failed, account: accountKey(s) });
      } catch (e) {
        return sendJson(res, 500, { error: `管理者OC一覧の取得に失敗しました: ${e?.message ?? e}` });
      }
    }

    if (req.method === "GET" && url.pathname === "/api/chat-detail") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const mid = url.searchParams.get("mid") ?? "";
      if (!isChatMid(mid)) return sendJson(res, 400, { error: "チャットの ID が正しくありません" });

      try {
        const chat = await s.client.getSquareChat(mid);
        const memberRefs = (await chat.getMembers()).slice(0, 300);

        const members = [];
        for (let i = 0; i < memberRefs.length; i += 10) {
          const batch = memberRefs.slice(i, i + 10);
          const details = await Promise.all(batch.map(async (ref) => {
            try {
              const { squareMember } = await s.client.base.square.getSquareMember({
                squareMemberMid: ref.squareMemberMid,
              });
              return {
                pid: ref.squareMemberMid,
                name: squareMember?.displayName || "(名前なし)",
                role: normalizeRole(squareMember?.role),
              };
            } catch {
              return { pid: ref.squareMemberMid, name: "(取得できませんでした)", role: 10 };
            }
          }));
          members.push(...details);
        }

        members.sort((a, b) => a.role - b.role);

        return sendJson(res, 200, {
          name: chat.raw?.name || "(名前なし)",
          mid,
          memberCount: members.length,
          members,
        });
      } catch (e) {
        return sendJson(res, 500, { error: `詳細の取得に失敗しました: ${e?.message ?? e}` });
      }
    }

    if (req.method === "GET" && url.pathname === "/api/notes/count") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const chatMid = url.searchParams.get("mid") ?? "";
      if (!isChatMid(chatMid)) return sendJson(res, 400, { error: "チャットの ID が正しくありません" });
      try {
        const squareMid = await resolveSquareMidOf(s, chatMid);
        const ids = await listAllNotePostIds(s, squareMid);
        return sendJson(res, 200, { count: ids.length });
      } catch (e) {
        return sendJson(res, 500, { error: `件数の取得に失敗しました: ${e?.message ?? e}` });
      }
    }

    if (req.method === "POST" && url.pathname === "/api/notes/delete-all") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const { chatMid, expectedCount } = await readJson(req);
      if (!isChatMid(chatMid)) return sendJson(res, 400, { error: "チャットの ID が正しくありません" });
      try {
        const squareMid = await resolveSquareMidOf(s, chatMid);
        const ids = await listAllNotePostIds(s, squareMid);
        if (ids.length !== Number(expectedCount)) {
          return sendJson(res, 409, { error: `件数が変わりました（${ids.length} 件）。もう一度確認してください` });
        }
        let deleted = 0;
        let failed = 0;
        let rateLimited = false;
        for (const postId of ids) {
          try {
            const r = await s.client.base.timeline.deletePost({ homeId: squareMid, postId });
            const code = Number(r?.code ?? -1);
            if (code === 0) deleted++;
            else if (code === 701) { rateLimited = true; break; }
            else failed++;
          } catch (e) {
            if (String(e?.message ?? e).includes("701")) { rateLimited = true; break; }
            failed++;
          }
          await sleepMs(1000);
        }
        return sendJson(res, 200, { total: ids.length, deleted, failed, rateLimited });
      } catch (e) {
        return sendJson(res, 500, { error: `削除に失敗しました: ${e?.message ?? e}` });
      }
    }

    if (req.method === "GET" && url.pathname === "/api/notes-list") {
      if (!s.client) return sendJson(res, 401, { error: "ログインしていません" });
      const chatMid = url.searchParams.get("chatMid") ?? "";
      const cursor = url.searchParams.get("cursor") ?? "";
      if (!isChatMid(chatMid)) return sendJson(res, 400, { error: "チャットの ID が正しくありません" });
      try {
        const squareMid = await resolveSquareMidOf(s, chatMid);
        const res2 = await s.client.base.timeline.listPost({
          homeId: squareMid,
          sourceType: "TIMELINE",
          ...(cursor ? { postId: cursor } : {}),
        });
        if (!res2 || Number(res2.code) !== 0) throw new Error(`ノート一覧の取得に失敗しました（code ${res2?.code}）`);
        const feeds = Array.isArray(res2.result?.feeds) ? res2.result.feeds : [];
        const notes = feeds.map((f) => {
          const post = f?.post ?? {};
          const info = post.postInfo ?? {};
          return {
            postId: String(info.postId ?? post.postId ?? ""),
            text: String(post.contents?.text ?? post.text ?? ""),
            createdTime: String(info.createdTime ?? ""),
          };
        }).filter((n) => n.postId);
        const info = res2.result?.scrollInfo;
        const next = info && info.empty !== true && info.postId ? String(info.postId) : "";
        return sendJson(res, 200, { chatMid, notes, next });
      } catch (e) {
        return sendJson(res, 500, { error: `ノートを読めませんでした: ${e?.message ?? e}` });
      }
    }

    if (req.method === "POST" && url.pathname === "/api/bulk-note/prepare") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const { text, signature } = await readJson(req);
      let body = typeof text === "string" ? text.trim() : "";
      if (body.length === 0 || body.length > 500) return sendJson(res, 400, { error: "ノートは 1〜500 文字で入力してください" });
      if (signature) {
        body = `${body}\n\n${SIGNATURE}`;
        if (body.length > 500) return sendJson(res, 400, { error: "署名を付けると 500 文字を超えます" });
      }
      try {
        const { chats } = await fetchJoined(s.client);
        const { roles, failed } = await myRolesIn(s, chats);
        const seen = new Set();
        const targets = [];
        for (const c of chats) {
          const squareMid = c.raw?.squareMid;
          if (!squareMid || !String(squareMid).startsWith("s")) continue;
          const role = roles.get(squareMid);
          if ((role === 1 || role === 2) && !seen.has(squareMid)) {
            seen.add(squareMid);
            targets.push({ id: squareMid, squareMid, name: c.raw?.name || "(名前なし)", kind: "note" });
          }
        }
        if (targets.length === 0) return sendJson(res, 400, { error: "あなたが管理者・副管理者のOCが見つかりませんでした" });
        s.bulkNote = { token: randomUUID(), body, targets, expires: Date.now() + 120000 };
        return sendJson(res, 200, { count: targets.length, names: targets.slice(0, 10).map((t) => t.name), failed, token: s.bulkNote.token });
      } catch (e) {
        return sendJson(res, 500, { error: `対象OCの取得に失敗しました: ${e?.message ?? e}` });
      }
    }

    if (req.method === "POST" && url.pathname === "/api/bulk-note/run") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const runBody = await readJson(req).catch(() => ({}));
      const bn = s.bulkNote;
      if (!bn || bn.token !== (runBody && runBody.token) || Date.now() > bn.expires) {
        s.bulkNote = null;
        return sendJson(res, 400, { error: "確認の有効期限が切れました。もう一度やり直してください" });
      }
      const body = bn.body;
      const items = bn.targets;
      s.bulkNote = null;
      const worker = async (item) => {
        await s.client.base.timeline.createPost({ homeId: item.squareMid, text: body });
      };
      try {
        const job = startJob(s, "note", items, worker, { label: "全管理OCノート" });
        return sendJson(res, 200, { id: job.id, total: items.length });
      } catch (e) {
        return sendJson(res, e?.status ?? 500, { error: String(e?.message ?? e) });
      }
    }

    if (req.method === "POST" && url.pathname === "/api/note") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const { chatMid, text, signature } = await readJson(req);
      if (!isChatMid(chatMid)) return sendJson(res, 400, { error: "チャットの ID が正しくありません" });
      let body = typeof text === "string" ? text.trim() : "";
      if (body.length === 0 || body.length > 500) {
        return sendJson(res, 400, { error: "ノートは 1〜500 文字で入力してください" });
      }
      if (signature) {
        body = `${body}\n\n${SIGNATURE}`;
        if (body.length > 500) return sendJson(res, 400, { error: "署名を付けると 500 文字を超えます" });
      }
      try {
        const squareMid = await resolveSquareMidOf(s, chatMid);
        const result = await s.client.base.timeline.createPost({ homeId: squareMid, text: body });
        return sendJson(res, 200, { ok: true, postId: String(result?.postId ?? result?.post?.postId ?? "") });
      } catch (e) {
        const msg = String(e?.message ?? e);
        const rateLimited = msg.includes("701");
        return sendJson(res, rateLimited ? 429 : 500, {
          error: rateLimited ? "レート制限（701）に当たりました。しばらく待ってください" : `ノートの投稿に失敗しました: ${msg}`,
          rateLimited,
        });
      }
    }

    // LINE への実通報（オープンチャット単位）
    if (req.method === "POST" && url.pathname === "/api/report") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const { chatMid, reportType, otherReason } = await readJson(req);
      if (!isChatMid(chatMid)) return sendJson(res, 400, { error: "チャットの ID が正しくありません" });
      const rt = Number(reportType);
      const ALLOWED_REPORT_TYPES = new Set([1, 2, 3, 4, 6, 7]);
      if (!ALLOWED_REPORT_TYPES.has(rt)) return sendJson(res, 400, { error: "通報理由を選んでください" });
      let reason = typeof otherReason === "string" ? otherReason.trim() : "";
      if (rt === 4 && reason.length === 0) {
        return sendJson(res, 400, { error: "「その他」を選んだ場合は補足を入力してください" });
      }
      if (reason.length > 500) return sendJson(res, 400, { error: "補足は 500 文字以内で入力してください" });
      try {
        const chat = await s.client.getSquareChat(chatMid);
        const squareMid = String(chat.raw?.squareMid ?? "");
        if (!squareMid.startsWith("s")) {
          return sendJson(res, 400, { error: "このオープンチャットは通報に対応していない可能性があります" });
        }
        await s.client.base.square.reportSquareChat({
          request: { squareMid, squareChatMid: chatMid, reportType: rt, otherReason: reason },
        });
        return sendJson(res, 200, { ok: true, name: String(chat.raw?.name ?? "") });
      } catch (e) {
        return sendJson(res, 500, { error: `通報に失敗しました: ${e?.message ?? e}` });
      }
    }

    if (req.method === "POST" && url.pathname === "/api/record") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const { chatMid, on } = await readJson(req);
      if (!isChatMid(chatMid)) return sendJson(res, 400, { error: "チャットの ID が正しくありません" });
      try {
        if (on) await startRecording(s, chatMid);
        else stopRecording(s, chatMid);
        return sendJson(res, 200, { recording: s.recorders.has(chatMid) });
      } catch (e) {
        return sendJson(res, 500, { error: `記録の切り替えに失敗しました: ${e?.message ?? e}` });
      }
    }

    if (req.method === "GET" && url.pathname === "/api/records") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const chatMid = url.searchParams.get("mid") ?? "";
      const pid = url.searchParams.get("pid") ?? "";
      if (!isChatMid(chatMid)) return sendJson(res, 400, { error: "チャットの ID が正しくありません" });
      const messages = await readRecords(s, chatMid, pid);
      return sendJson(res, 200, { recording: s.recorders.has(chatMid), messages });
    }

    if (req.method === "GET" && url.pathname === "/api/schedule") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const items = [...s.scheduled.values()].sort((a, b) => a.sendAt - b.sendAt).map(publicSchedule);
      return sendJson(res, 200, { items });
    }

    if (req.method === "POST" && url.pathname === "/api/schedule") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const { chatMid, text, signature, sendAt, repeat, time, weekdays, tzOffset } = await readJson(req);
      if (!isChatMid(chatMid)) return sendJson(res, 400, { error: "オープンチャットの ID が正しくありません" });
      let message = typeof text === "string" ? text.trim() : "";
      if (message.length === 0 || message.length > 500) {
        return sendJson(res, 400, { error: "メッセージは 1〜500 文字で入力してください" });
      }
      if (signature) {
        message = `${message}\n\n${SIGNATURE}`;
        if (message.length > 500) return sendJson(res, 400, { error: "署名を付けると 500 文字を超えます" });
      }
      const now = Date.now();
      const mode = repeat === "daily" || repeat === "weekly" ? repeat : "none";
      let at, hh = 0, mm = 0, days = [];
      const tz = Number.isFinite(tzOffset) ? tzOffset : 0;
      if (mode === "none") {
        at = typeof sendAt === "number" ? sendAt : Date.parse(String(sendAt));
        if (!Number.isFinite(at) || at < now + 60_000) {
          return sendJson(res, 400, { error: "送信時刻は 1 分以上先にしてください" });
        }
        if (at > now + SCHEDULE_MAX_AHEAD_MS) return sendJson(res, 400, { error: "予約は 7 日先までです" });
      } else {
        const m = /^(\d{1,2}):(\d{2})$/.exec(String(time ?? ""));
        if (!m) return sendJson(res, 400, { error: "時刻は HH:MM の形式で入力してください" });
        hh = Number(m[1]); mm = Number(m[2]);
        if (hh > 23 || mm > 59) return sendJson(res, 400, { error: "時刻が正しくありません" });
        if (mode === "weekly") {
          days = Array.isArray(weekdays) ? [...new Set(weekdays.map(Number).filter((d) => d >= 0 && d <= 6))] : [];
          if (!days.length) return sendJson(res, 400, { error: "曜日を 1 つ以上選んでください" });
        }
        at = nextOccurrence(mode, hh, mm, days, tz, now);
        if (!Number.isFinite(at)) return sendJson(res, 400, { error: "次回の送信時刻を計算できませんでした" });
      }
      const pending = [...s.scheduled.values()].filter((i) => i.status === "pending").length;
      if (pending >= SCHEDULE_MAX_PENDING) {
        return sendJson(res, 400, { error: `予約は ${SCHEDULE_MAX_PENDING} 件までです` });
      }
      const item = { id: String(++scheduleSeq), chatMid, text: message, sendAt: at, status: "pending", error: "", doneAt: 0, timer: null, repeat: mode, hh, mm, weekdays: days, tzOffset: tz, lastStatus: "", lastError: "", lastRunAt: 0 };
      item.timer = setTimeout(() => fireScheduled(s, item), at - now);
      s.scheduled.set(item.id, item);
      return sendJson(res, 200, { item: publicSchedule(item) });
    }

    if (req.method === "POST" && url.pathname === "/api/schedule/cancel") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const { id } = await readJson(req);
      const item = s.scheduled.get(String(id ?? ""));
      if (!item) return sendJson(res, 404, { error: "予約が見つかりません" });
      if (item.status !== "pending") return sendJson(res, 400, { error: "送信済みか、すでに取り消されています" });
      clearTimeout(item.timer);
      item.timer = null;
      item.status = "cancelled";
      item.doneAt = Date.now();
      return sendJson(res, 200, { item: publicSchedule(item) });
    }

    if (req.method === "GET" && url.pathname === "/api/admin/members") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const chatMid = url.searchParams.get("chatMid") ?? "";
      if (!isChatMid(chatMid)) return sendJson(res, 400, { error: "オープンチャットの ID が正しくありません" });
      const ctx = await requireAdmin(s, chatMid);
      const members = (await fetchMembers(s, ctx.chat))
        .map((m) => ({ ...m, me: m.pid === ctx.myPid, kickable: canKick(ctx, m) }))
        .sort((a, b) => (a.role ?? 99) - (b.role ?? 99));
      return sendJson(res, 200, { chatMid, members });
    }

    if (req.method === "GET" && url.pathname === "/api/admin/job") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      if (!s.job) return sendJson(res, 200, { job: null, account: accountKey(s) });
      // 結果は、ブラウザがまだ受け取っていない分（from 以降）だけ返す
      const { results, ...job } = s.job;
      const n = Number(url.searchParams.get("from"));
      const from = url.searchParams.get("id") === job.id && Number.isInteger(n) && n > 0 ? n : 0;
      return sendJson(res, 200, { job, from, results: results.slice(from), account: accountKey(s) });
    }

    if (req.method === "POST" && url.pathname === "/api/admin/job/stop") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      if (s.job?.status === "running") s.job.status = "stopped";
      return sendJson(res, 200, { ok: true });
    }

    // 実行前の確認。ここでは何も変更しない。対象はここで確定し、execute では変えられない。
    if (req.method === "POST" && url.pathname === "/api/readcheck/start") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const body = await readJson(req);
      const chatMid = String(body?.chatMid ?? "");
      if (!isChatMid(chatMid)) return sendJson(res, 400, { error: "オープンチャットの ID が正しくありません" });
      if (s.readcheck && !s.readcheck.done) return sendJson(res, 409, { error: "既読チェックの実行中です" });
      const probeText = typeof body?.text === "string" && body.text.trim() ? body.text.slice(0, 100) : "$byakuyaTool👾";
      const rc = await runReadCheck(s, chatMid, probeText, body?.deleteMarker !== false, body?.mention === true);
      return sendJson(res, 200, { id: rc.id, probeText: rc.probeText });
    }

    if (req.method === "GET" && url.pathname === "/api/readcheck/status") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      return sendJson(res, 200, readCheckStatus(s.readcheck));
    }

    if (req.method === "POST" && url.pathname === "/api/readcheck/stop") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      if (s.readcheck && !s.readcheck.done) s.readcheck.ac.abort();
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "GET" && url.pathname === "/api/pass") {
      const { kind, until } = passOfMid(await guardMidOf(s));
      const root = kind === "root";
      const guard = guardPassOf(s.guardMid);
      const on = guardHost.view(s.guardMid).rooms.filter((r) => r.status !== "stopped" && !r.paused).length;
      return sendJson(res, 200, { active: kind !== "local", kind, root, open: PASS_OPEN, until: root ? null : until, guarding: on, guard: { active: guard.kind !== "local", kind: guard.kind, until: root ? null : guard.until } });
    }

    if (req.method === "GET" && url.pathname === "/api/shop") {
      const mid = s.client ? await guardMidOf(s) : "";
      const root = ROOTS.has(mid);
      return sendJson(res, 200, {
        ...shop.info(),
        open: SHOP_OPEN,
        canBuy: SHOP_OPEN || (root && shop.ready), // ROOT は販売を始める前でも試せる
        test: shop.test,
        loggedIn: !!mid,
        until: mid && !root ? passOfMid(mid).until : 0,
        mine: mid ? shop.mine(mid) : [],
        ...(root ? { sales: shop.sales(), problems: [...shop.problems, ...(shop.test ? ["PAYPAY_LIVE=1 がまだです（テスト環境につながっています）"] : []), ...(PASS_OPEN ? [] : ["PASS_OPEN=1 がまだです"])] } : {}),
      });
    }
    if (req.method === "POST" && url.pathname === "/api/shop/buy") {
      const mid = await guardMidOf(s);
      const { plan, agree } = await readJson(req);
      if (!SHOP_OPEN && !ROOTS.has(mid)) throw httpError(403, "期間パスはまだ販売していません");
      if (agree !== true) throw httpError(400, "購入前の確認を読んで、同意にチェックを入れてください");
      return sendJson(res, 200, await shop.buy(mid, String(plan ?? ""), originOf(req)));
    }
    if (req.method === "POST" && url.pathname === "/api/shop/check") {
      const mid = await guardMidOf(s);
      return sendJson(res, 200, { order: await shop.check(mid, String((await readJson(req)).id ?? "")) });
    }
    if (req.method === "POST" && url.pathname === "/api/shop/extend") {
      if (!ROOTS.has(await guardMidOf(s))) throw httpError(403, "開発者だけが使えます");
      await shop.extend(String((await readJson(req)).id ?? ""));
      return sendJson(res, 200, { sales: shop.sales() });
    }
    // 支払い画面からの戻り先。外部サイトから直接トップへ戻すと、SameSite=Strict の Cookie が届かずログインが切れるので、1枚はさむ
    if (req.method === "GET" && url.pathname === "/shop/return") {
      const id = url.searchParams.get("order") ?? "";
      const to = /^LT-[2-9A-Z]{12}$/.test(id) ? `/?order=${id}` : "/?order=cancel";
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      return res.end(`<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="refresh" content="0;url=${to}"><title>もどっています…</title><body><p><a href="${to}">ツールへもどる</a></p></body></html>`);
    }

    if (req.method === "GET" && url.pathname === "/api/guard") {
      return sendJson(res, 200, guardHost.view(await requirePass(s)));
    }

    if (req.method === "POST" && (url.pathname === "/api/guard/start" || url.pathname === "/api/guard/rules")) {
      const mid = await requirePass(s);
      const { chatMid, rules } = await readJson(req);
      if (!isChatMid(chatMid)) return sendJson(res, 400, { error: "オープンチャットの ID が正しくありません" });
      if (url.pathname === "/api/guard/start") await guardHost.start(s.client, mid, chatMid, readRules(rules));
      else await guardHost.setRules(mid, chatMid, readRules(rules));
      return sendJson(res, 200, guardHost.view(mid));
    }

    if (req.method === "POST" && url.pathname === "/api/guard/perms/remove") {
      const mid = await requirePass(s);
      const { chatMid, pid } = await readJson(req);
      await guardHost.removePerm(mid, chatMid, pid);
      return sendJson(res, 200, guardHost.view(mid));
    }

    // 止めるだけ・保存をやめるだけなら、パスが切れていてもできる
    if (req.method === "POST" && url.pathname === "/api/guard/stop") {
      const mid = await guardMidOf(s);
      const { chatMid } = await readJson(req);
      await guardHost.stop(mid, chatMid);
      return sendJson(res, 200, guardHost.view(mid));
    }
    if (req.method === "POST" && url.pathname === "/api/guard/resume") {
      const mid = await guardMidOf(s);
      const on = (await readJson(req)).on === true;
      if (on) await requirePass(s);
      await guardHost.setResume(mid, on);
      return sendJson(res, 200, guardHost.view(mid));
    }

    if (req.method === "GET" && url.pathname === "/api/admin/mutes") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const muted = [...s.mutes].map(([chatMid, mt]) => ({ chatMid, deleted: mt.deleted }));
      return sendJson(res, 200, { muted });
    }

    if (req.method === "POST" && url.pathname === "/api/admin/mute/stop") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const { chatMid } = await readJson(req);
      if (!isChatMid(chatMid)) return sendJson(res, 400, { error: "オープンチャットの ID が正しくありません" });
      await requireAdmin(s, chatMid);
      stopMute(s, chatMid);
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "POST" && url.pathname === "/api/admin/prepare") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const { action, chatMid, ids, protectedPids = [] } = await readJson(req, 64 * 1024);
      if (typeof action !== "string" || !Object.hasOwn(ADMIN_ACTIONS, action)) return sendJson(res, 400, { error: "操作の種類が正しくありません" });
      if (!isChatMid(chatMid)) return sendJson(res, 400, { error: "オープンチャットの ID が正しくありません" });
      if (action === "kick" && !isIdList(ids, 500, (v) => /^p[0-9A-Za-z]{10,64}$/.test(v))) {
        return sendJson(res, 400, { error: "強制退会させる人を 1〜500 人選んでください" });
      }
      if (action === "notes" && !isIdList(ids, 200, (v) => /^[0-9A-Za-z_-]{1,64}$/.test(v))) {
        return sendJson(res, 400, { error: "削除するノートを 1〜200 件選んでください" });
      }
      if (!Array.isArray(protectedPids) || protectedPids.length > 500 || !protectedPids.every((v) => typeof v === "string")) {
        return sendJson(res, 400, { error: "保護リストの形式が正しくありません" });
      }
      const shielded = new Set(protectedPids);
      s.adminConfirm = null;
      assertNoRunningJob(s);
      const ctx = await requireAdmin(s, chatMid);

      let targets = [];
      let skipped = 0;
      let protectedCount = 0;
      let msgCount = 0;
      let noteCount = 0;
      if (action === "kick") {
        const all = [...new Set(ids)];
        const picked = all.filter((pid) => !shielded.has(pid));
        protectedCount = all.length - picked.length;
        for (let i = 0; i < picked.length; i += 10) {
          const found = await Promise.all(picked.slice(i, i + 10).map(async (pid) => {
            try {
              const { squareMember } = await s.client.base.square.getSquareMember({ squareMemberMid: pid });
              return squareMember?.squareMid === ctx.squareMid ? toMember(squareMember) : null;
            } catch {
              return null;
            }
          }));
          for (const m of found) {
            if (!m || !canKick(ctx, m)) { skipped++; continue; }
            targets.push({ id: m.pid, name: m.name });
          }
        }
      } else if (action === "kick-all") {
        // 全員退会では、管理者・副管理者は常に対象外
        const members = (await fetchMembers(s, ctx.chat)).filter((m) => m.pid !== ctx.myPid);
        const normal = members.filter((m) => m.role === 10);
        const hit = normal.filter((m) => !shielded.has(m.pid));
        skipped = members.length - normal.length;
        protectedCount = normal.length - hit.length;
        targets = hit.map((m) => ({ id: m.pid, name: m.name }));
      } else if (action === "nuke") {
        const [msgs, notes] = await Promise.all([
          listSquareMessages(s, chatMid),
          listAllNotes(s, ctx.squareMid),
        ]);
        msgCount = msgs.size;
        noteCount = notes.size;
        targets = [
          ...[...msgs].map(([id, name]) => ({ kind: "msg", id, name: `💬 ${name}` })),
          ...[...notes].map(([id, name]) => ({ kind: "note", id, name: `📝 ${(name || "（本文なし）").slice(0, 40)}` })),
        ];
      } else {
        const picked = action === "notes" ? [...new Set(ids)] : undefined;
        const notes = await listAllNotes(s, ctx.squareMid, picked);
        targets = (picked ?? [...notes.keys()]).map((id) => ({ id, name: (notes.get(id) || "（本文なし）").slice(0, 80) }));
      }
      if (targets.length === 0) {
        return sendJson(res, 400, { error: action.startsWith("kick") ? "強制退会できる対象がいません" : action === "nuke" ? "消すメッセージ・ノートがありません" : "削除するノートがありません" });
      }

      const token = randomUUID();
      const chatName = ctx.chat.raw?.name || "(名前なし)";
      s.adminConfirm = { token, action, squareMid: ctx.squareMid, myPid: ctx.myPid, myMid: s.client.base?.profile?.mid, chatInfo: { chatMid, chatName }, targets, expiresAt: Date.now() + ADMIN_CONFIRM_MS };
      return sendJson(res, 200, {
        token, action, skipped, protectedCount, chatName, chatMid, msgCount, noteCount,
        names: targets.slice(0, 100).map((t) => t.name),
        namesMore: Math.max(0, targets.length - 100),
        count: targets.length,
        expiresInSec: ADMIN_CONFIRM_MS / 1000,
      });
    }

    if (req.method === "POST" && url.pathname === "/api/admin/execute") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      const { token } = await readJson(req);
      const c = s.adminConfirm;
      if (!c || typeof token !== "string" || c.token !== token || Date.now() > c.expiresAt) {
        return sendJson(res, 409, { error: "確認の期限が切れました。もう一度やり直してください" });
      }
      const type = ADMIN_ACTIONS[c.action];
      s.adminConfirm = null;
      const worker =
        type === "kick" ? (item) => s.client.base.square.deleteOtherFromSquare(item.id)
        : type === "notes" ? (item) => deleteNote(s, c.squareMid, item.id)
        : (item) => item.kind === "msg"
            ? s.client.base.square.destroyMessage({ squareChatMid: c.chatInfo.chatMid, messageId: item.id })
            : deleteNote(s, c.squareMid, item.id);
      if (c.action === "nuke") startMute(s, { chatMid: c.chatInfo.chatMid, myPid: c.myPid, myMid: c.myMid });
      return sendJson(res, 200, { id: startJob(s, type, c.targets, worker, c.chatInfo).id, muted: c.action === "nuke" });
    }

    if (req.method === "GET" && url.pathname === "/api/announcements") {
      try {
        const data = JSON.parse(await readFile(join(__dirname, "notices.json"), "utf8"));
        return sendJson(res, 200, data);
      } catch {
        return sendJson(res, 200, { version: "", updates: [] });
      }
    }

    // 広告（ads.json）。広告枠に出す候補を返すだけの読み取り専用 API
    if (req.method === "GET" && url.pathname === "/api/ads") {
      try {
        const data = JSON.parse(await readFile(join(__dirname, "ads.json"), "utf8"));
        const ads = (Array.isArray(data.ads) ? data.ads : [])
          .filter((a) => a && typeof a === "object" && normalizeAdId(a.id))
          .map(normalizeAd);
        const rotateMs = Math.min(60000, Math.max(2000, Number(data.rotateMs) || 6500));
        return sendJson(res, 200, { version: String(data.version || ""), rotateMs, ads });
      } catch (e) {
        return sendJson(res, 200, { version: "", rotateMs: 6500, ads: [], error: `広告ファイルを読めませんでした: ${e?.message ?? e}` });
      }
    }

    if (req.method === "POST" && url.pathname === "/api/logout") {
      if (s.linkHandle) accessHandles.delete(s.linkHandle);
      if (s.deviceHandle) accessHandles.delete(s.deviceHandle);
      if (s.client) await guardMidOf(s).then((mid) => liffStore.forget(mid)).catch((e) => console.warn(`LIFF の自動ログインを消せませんでした: ${e.message}`));
      if (s.guardMid) await guardHost.forget(s.guardMid);
      destroySession(s);
      res.setHeader("set-cookie", `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${COOKIE_SECURE}`);
      return sendJson(res, 200, { status: "idle" });
    }

    if (req.method === "GET" && url.pathname === "/liff") {
      if (!isLiffId(LIFF_ID)) {
        res.writeHead(302, { location: "/", "cache-control": "no-store" });
        return res.end();
      }
      const page = liffPage(LIFF_ID);
      res.writeHead(200, page.headers);
      return res.end(page.html);
    }

    const file = STATIC_FILES[url.pathname];
    if (req.method === "GET" && file) {
      const body = await readFile(join(__dirname, file[0]));
      if (file[0] === "index.html") res.setHeader("content-security-policy", cspFor(body.toString("utf8")));
      res.writeHead(200, { "content-type": file[1] });
      return res.end(body);
    }

    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not Found");
  } catch (e) {
    sendJson(res, e?.status ?? 500, { error: String(e?.message ?? e) });
  }
});

server.listen(PORT, HOST, () => {
  guardHost.restore().catch((e) => console.warn(`保護を再開できませんでした: ${e.message}`));
  console.log(`起動しました: http://${HOST}:${PORT}  （ALLOWED_HOSTS: ${[...ALLOWED_HOSTS].join(", ")}）`);
});
