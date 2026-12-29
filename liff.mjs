import { createHash } from "node:crypto";

// LINE の中で開くための入口（LIFF のエンドポイント URL は https://<サイト>/liff）。
// LINE の SDK はこの1枚だけで動かし、ログイン情報を扱うツール本体には読み込ませない。
// 版を固定し、中身のハッシュも確かめる。版を上げるときは INTEGRITY も一緒に変える。
const SDK = "https://static.line-scdn.net/liff/edge/versions/2.32.1/sdk.js";
const INTEGRITY = "sha384-peXbvRhYaTjUqQn7WAERjzdIo/Wiuk8JPhVO33g46OOxBLgkAcWsMStV3Nlw57X7";

export const isLiffId = (id) => /^\d{5,20}-[A-Za-z0-9]{4,20}$/.test(id);

// 準備が終わったら（失敗や時間切れでも）ツール本体へ進む
const boot = (id) => `
const go = () => location.replace("/");
const late = setTimeout(go, 8000);
(async () => {
  try {
    await liff.init({ liffId: "${id}" });
    if (liff.isInClient()) sessionStorage.setItem("lt_in_line", "1");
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
        "connect-src https://api.line.me https://liff.line.me https://liffsdk.line-scdn.net https://static.line-scdn.net",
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
