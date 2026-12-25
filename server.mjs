// Byakuya Bot Tool サーバー（管理者ツール対応完全版）
import http from "node:http";
import { createHash, randomUUID } from "node:crypto";
import QRCode from "qrcode";
import { readFile, appendFile, mkdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loginWithPassword, loginWithAuthToken } from "@evex-dev/linejs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const HOST = process.env.HOST || (process.env.RENDER ? "0.0.0.0" : "127.0.0.1");
const PORT = Number(process.env.PORT) || 3000;
const COOKIE_SECURE = process.env.COOKIE_SECURE === "1" ? "; Secure" : "";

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
const sessions = new Map();

function newSession(id) {
  return {
    id,
    lastSeen: Date.now(),
    client: null,
    loginPromise: null,
    state: { status: "idle", pincode: null, error: null },
    recorders: new Map(),
    shortenerHistory: [],
    shortenerRequestInFlight: false,
    shortenerRateLimitUntil: 0,
    scheduled: new Map(),
  };
}

function getSession(req, res) {
  const m = /(?:^|;\s*)lt_sid=([0-9a-f-]{36})/.exec(req.headers.cookie || "");
  let s = m ? sessions.get(m[1]) : undefined;
  if (!s) {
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
  for (const item of s.scheduled.values()) if (item.timer) clearTimeout(item.timer);
  s.scheduled.clear();
  s.recorders.clear();
  s.client = null;
  sessions.delete(s.id);
}

setInterval(() => {
  const now = Date.now();
  for (const s of [...sessions.values()]) {
    if (now - s.lastSeen > SESSION_IDLE_MS) destroySession(s);
  }
}, 10 * 60 * 1000).unref();

const SCHEDULE_MAX_PENDING = 20;
const SCHEDULE_MAX_AHEAD_MS = 7 * 24 * 60 * 60 * 1000;
let scheduleSeq = 0;

function publicSchedule(item) {
  const { timer, ...rest } = item;
  return rest;
}

async function fireScheduled(s, item) {
  item.timer = null;
  if (item.status !== "pending") return;
  try {
    if (!s.client) throw new Error("ログアウトされたため送信できませんでした");
    const chat = await s.client.getSquareChat(item.chatMid);
    await chat.sendMessage(item.text);
    item.status = "sent";
  } catch (e) {
    item.status = "failed";
    item.error = String(e?.message ?? e);
  }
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

const RECORD_DIR = join(__dirname, "records");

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
    appendFile(join(dir, `${chatMid}.jsonl`), JSON.stringify(rec) + "\n", "utf8").catch(() => {});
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

async function resolveSquareMidOf(s, chatMid) {
  const chat = await s.client.getSquareChat(chatMid);
  const squareMid = String(chat.raw?.squareMid ?? "");
  if (!squareMid.startsWith("s")) throw new Error("このチャットのノート情報を取得できませんでした");
  return squareMid;
}

async function listAllNotePostIds(s, squareMid) {
  const seen = new Set();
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
      if (id) seen.add(id);
    }
    const info = res.result?.scrollInfo;
    if (!info || info.empty === true || !info.postId) break;
    if (String(info.postId) === cursor) break;
    cursor = String(info.postId);
  }
  return [...seen];
}

async function readRecords(s, chatMid, pid) {
  let raw = "";
  try {
    raw = await readFile(join(recordDirFor(s), `${chatMid}.jsonl`), "utf8");
  } catch {
    return [];
  }
  const all = raw.split("\n").filter(Boolean).map((line) => JSON.parse(line));
  return all.filter((r) => r.fromMid === pid).slice(-200).reverse();
}

const STATIC_FILES = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/index.html": ["index.html", "text/html; charset=utf-8"],
  "/style.css": ["style.css", "text/css; charset=utf-8"],
  "/index.js": ["index.js", "text/javascript; charset=utf-8"],
  "/img/logo.jpg": ["img/logo.jpg", "image/jpeg"],
  "/img/support-qr.png": ["img/support-qr.png", "image/png"],
  "/img/welcome.webp": ["img/welcome.webp", "image/webp"],
  "/img/deco-left.gif": ["img/deco-left.gif", "image/gif"],
  "/img/deco-right.webp": ["img/deco-right.webp", "image/webp"],
  "/img/deco-photo.webp": ["img/deco-photo.webp", "image/webp"],
};

function sendJson(res, code, body) {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8" });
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

    const s = getSession(req, res);
    const url = new URL(req.url, `http://localhost:${PORT}`);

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
      s.state = { status: "logging_in", pincode: null, error: null };
      try {
        s.client = await loginWithAuthToken(token, { device: "IOSIPAD" });
        s.state = { status: "ok", pincode: null, error: null };
        return sendJson(res, 200, { status: "ok" });
      } catch (e) {
        s.state = { status: "error", pincode: null, error: String(e?.message ?? e) };
        return sendJson(res, 401, { error: `トークンでのログインに失敗しました: ${s.state.error}` });
      }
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
      const { chatMid, text, targets, signature } = await readJson(req);
      if (!isChatMid(chatMid)) {
        return sendJson(res, 400, { error: "オープンチャットの ID（m で始まる文字列）が正しくありません" });
      }
      const list = Array.isArray(targets) ? targets.filter((t) => t && typeof t.pid === "string" && t.pid) : [];
      if (!list.length) {
        return sendJson(res, 400, { error: "メンション対象がありません" });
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

    if (req.method === "GET" && url.pathname === "/api/chats") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      try {
        const chats = await s.client.fetchJoinedSquareChats();
        const list = chats.map((c) => ({
          name: c.raw?.name || "(名前なし)",
          mid: c.raw?.squareChatMid || "",
        })).filter((c) => c.mid);
        return sendJson(res, 200, { chats: list });
      } catch (e) {
        return sendJson(res, 500, { error: `一覧の取得に失敗しました: ${e?.message ?? e}` });
      }
    }

    // 管理・副管理OC一覧取得API
    if (req.method === "GET" && url.pathname === "/api/admin/chats") {
      if (!s.client) return sendJson(res, 401, { error: "先にログインしてください" });
      try {
        const chats = await s.client.fetchJoinedSquareChats();
        const adminChats = [];
        const myMid = s.client.base?.profile?.mid;

        for (const c of chats) {
          const mid = c.raw?.squareChatMid;
          if (!mid) continue;
          try {
            const chat = await s.client.getSquareChat(mid);
            const memberRefs = await chat.getMembers();
            let myRole = 10;
            
            for (const ref of memberRefs) {
              if (myMid && ref.squareMemberMid === myMid) {
                const { squareMember } = await s.client.base.square.getSquareMember({
                  squareMemberMid: ref.squareMemberMid,
                });
                myRole = normalizeRole(squareMember?.role);
                break;
              }
            }

            if (myRole === 1 || myRole === 2) {
              adminChats.push({
                name: c.raw?.name || "(名前なし)",
                mid,
                role: myRole,
              });
            }
          } catch {}
        }

        return sendJson(res, 200, { chats: adminChats });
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
        const chat = await s.client.getSquareChat(chatMid);
        const squareMid = String(chat.raw?.squareMid ?? "");
        if (!squareMid.startsWith("s")) {
          return sendJson(res, 400, { error: "このチャットはノートに対応していない可能性があります" });
        }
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
      const { chatMid, text, signature, sendAt } = await readJson(req);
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
      const at = typeof sendAt === "number" ? sendAt : Date.parse(String(sendAt));
      if (!Number.isFinite(at) || at < now + 60_000) {
        return sendJson(res, 400, { error: "送信時刻は 1 分以上先にしてください" });
      }
      if (at > now + SCHEDULE_MAX_AHEAD_MS) return sendJson(res, 400, { error: "予約は 7 日先までです" });
      const pending = [...s.scheduled.values()].filter((i) => i.status === "pending").length;
      if (pending >= SCHEDULE_MAX_PENDING) {
        return sendJson(res, 400, { error: `予約は ${SCHEDULE_MAX_PENDING} 件までです` });
      }
      const item = { id: String(++scheduleSeq), chatMid, text: message, sendAt: at, status: "pending", error: "", doneAt: 0, timer: null };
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

    if (req.method === "GET" && url.pathname === "/api/announcements") {
      try {
        const data = JSON.parse(await readFile(join(__dirname, "notices.json"), "utf8"));
        return sendJson(res, 200, data);
      } catch {
        return sendJson(res, 200, { version: "", updates: [] });
      }
    }

    if (req.method === "POST" && url.pathname === "/api/logout") {
      destroySession(s);
      res.setHeader("set-cookie", `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${COOKIE_SECURE}`);
      return sendJson(res, 200, { status: "idle" });
    }

    const file = STATIC_FILES[url.pathname];
    if (req.method === "GET" && file) {
      const body = await readFile(join(__dirname, file[0]));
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
  console.log(`起動しました: http://${HOST}:${PORT}  （ALLOWED_HOSTS: ${[...ALLOWED_HOSTS].join(", ")}）`);
});
