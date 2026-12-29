import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

// LINE の中で開くための入口（LIFF のエンドポイント URL は https://<サイト>/liff）。
// LINE の SDK はこの1枚だけで動かし、ログイン情報を扱うツール本体には読み込ませない。
// 版を固定し、中身のハッシュも確かめる。版を上げるときは INTEGRITY も一緒に変える。
const SDK = "https://static.line-scdn.net/liff/edge/versions/2.32.1/sdk.js";
const INTEGRITY = "sha384-peXbvRhYaTjUqQn7WAERjzdIo/Wiuk8JPhVO33g46OOxBLgkAcWsMStV3Nlw57X7";

export const isLiffId = (id) => /^\d{5,20}-[A-Za-z0-9]{4,20}$/.test(id);

// 準備が終わったら（失敗や時間切れでも）ツール本体へ進む
const boot = (id) => `
const go = () => location.replace("/");
let late = setTimeout(go, 8000);
(async () => {
  try {
    await liff.init({ liffId: "${id}" });
    if (liff.isInClient()) {
      sessionStorage.setItem("lt_in_line", "1");
      const idToken = liff.getIDToken();
      if (idToken) {
        clearTimeout(late);
        late = setTimeout(go, 20000);
        await fetch("/api/liff/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ idToken }) });
      }
    }
  } catch (e) { console.warn("LIFF:", e); }
  clearTimeout(late);
  go();
})();
`;

export function liffPage(id) {
  const script = boot(id);
  const hash = createHash("sha256").update(script).digest("base64");
  return {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": [
        "default-src 'none'",
        `script-src 'sha256-${hash}' https://static.line-scdn.net`,
        "connect-src 'self' https://api.line.me https://liff.line.me https://liffsdk.line-scdn.net https://static.line-scdn.net",
        "style-src 'unsafe-inline'",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'none'",
      ].join("; "),
    },
    html: `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Byakuya Bot Tool</title>
<style>body{margin:0;min-height:100vh;display:grid;place-content:center;gap:12px;text-align:center;background:#05080a;color:#cfe;font:16px sans-serif}a{color:#39ff88}</style></head>
<body><p>ひらいています…</p><a href="/">進まないときはこちら</a>
<script src="${SDK}" integrity="${INTEGRITY}" crossorigin="anonymous"></script>
<script>${script}</script></body></html>`,
  };
}

// LIFF の ID トークンを LINE に確かめてもらい、開いた人の番号（sub）を返す。だめなら空文字
export async function verifyIdToken(liffId, idToken) {
  const channelId = liffId.split("-")[0];
  if (typeof idToken !== "string" || idToken.length > 4096) return "";
  const good = (p) => p?.iss === "https://access.line.me" && p.aud === channelId && p.exp * 1000 > Date.now() && /^U[0-9a-f]{32}$/.test(p.sub);
  try {
    if (!good(JSON.parse(Buffer.from(idToken.split(".")[1], "base64url").toString("utf8")))) return ""; // 明らかに違うものは問い合わせない
    const r = await fetch("https://api.line.me/oauth2/v2.1/verify", {
      method: "POST",
      body: new URLSearchParams({ id_token: idToken, client_id: channelId }),
      signal: AbortSignal.timeout(8000),
    });
    const p = await r.json();
    return r.ok && good(p) ? p.sub : "";
  } catch {
    return "";
  }
}

const KEEP_MS = 30 * 24 * 60 * 60 * 1000; // 最後に開いてから30日
const MAX_FAILS = 3;

// 開発者のログイン情報を、LIFF の番号ごとに暗号化して残す。だれを残してよいかは呼ぶ側が決める。
export async function createLiffStore({ dir, secret, credOf }) {
  const all = new Map(); // sub → { mid, cred, until, fails }
  const watched = new WeakSet();
  const file = dir ? join(dir, "liff-login.bin") : "";
  let key = null;
  let saving = Promise.resolve();
  if (dir && secret.length >= 32) {
    try {
      await mkdir(dir, { recursive: true });
      key = scryptSync(secret, "linetool-liff", 32);
      const b = await readFile(file);
      const d = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12), { authTagLength: 16 });
      d.setAuthTag(b.subarray(12, 28));
      for (const [sub, r] of JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8"))) all.set(sub, r);
    } catch (e) {
      if (e.code !== "ENOENT") console.warn(`LIFF の自動ログインの記録を読めませんでした: ${e.code ?? e.message}`);
    }
  }
  function save() {
    const run = saving.then(async () => {
      const iv = randomBytes(12);
      const c = createCipheriv("aes-256-gcm", key, iv);
      const body = Buffer.concat([c.update(JSON.stringify([...all]), "utf8"), c.final()]);
      await writeFile(`${file}.tmp`, Buffer.concat([iv, c.getAuthTag(), body]), { mode: 0o600 });
      await rename(`${file}.tmp`, file);
    });
    saving = run.catch((e) => console.warn(`LIFF の自動ログインを保存できませんでした: ${e.code ?? e.message}`));
    return run;
  }
  async function put(sub, mid, client) {
    const rec = { mid, cred: await credOf(client), until: Date.now() + KEEP_MS, fails: 0 };
    all.set(sub, rec);
    await save();
    if (watched.has(client)) return;
    watched.add(client);
    let timer;
    client.base.on?.("update:authtoken", () => { // LINE がトークンを新しくしたら、保存し直す
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const now = all.get(sub);
        if (now?.mid !== mid) return; // ログアウトなどで消えた
        now.cred = await credOf(client);
        save().catch(() => {});
      }, 1500);
      timer.unref();
    });
  }
  function find(sub) {
    const rec = all.get(sub);
    if (!rec || rec.until > Date.now()) return rec;
    all.delete(sub);
    save().catch(() => {});
  }
  function failed(sub) {
    const rec = all.get(sub);
    if (!rec) return;
    if (++rec.fails >= MAX_FAILS) all.delete(sub);
    save().catch(() => {});
  }
  async function forget(mid) {
    const mine = [...all].filter(([, r]) => r.mid === mid);
    if (!mine.length) return;
    for (const [sub] of mine) all.delete(sub);
    await save();
  }
  return { ready: !!key, put, find, failed, forget };
}
