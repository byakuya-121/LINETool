import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const js = readFileSync(new URL("../index.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
const server = readFileSync(new URL("../server.mjs", import.meta.url), "utf8");
const adsJson = JSON.parse(readFileSync(new URL("../ads.json", import.meta.url), "utf8"));

function memoryStore() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _map: m };
}
const start = js.indexOf("const AD_SLOTS =");
const end = js.indexOf("function adAct(ad) {");
assert.ok(start > 0 && end > start, "ads helpers block must exist in index.js");
const localStorage = memoryStore();
const sessionStorage = memoryStore();
const ctx = { localStorage, sessionStorage, document: { querySelector: () => null } };
vm.runInNewContext(
  js.slice(start, end) +
    "\n;globalThis.__ads = { AD_SLOTS, AD_SLOT_LABEL, adNormalize, adCustomList, adOffSet, adAllAds, adSlotAds, adEveryAd, adSlotsText, adStatsTotals, adBump, adWriteJson, AD_CUSTOM_KEY, AD_OFF_KEY, AD_STATS_KEY, AD_HIDE_KEY };",
  ctx
);
const A = ctx.__ads;

test("ads.json has unique ids and covers all four slots", () => {
  assert.ok(Array.isArray(adsJson.ads) && adsJson.ads.length >= 3);
  const ids = new Set();
  const slots = new Set(adsJson.ads.flatMap((a) => a.slots));
  for (const a of adsJson.ads) {
    assert.match(a.id, /^[A-Za-z0-9_-]+$/);
    assert.ok(!ids.has(a.id), "duplicate ad id: " + a.id);
    ids.add(a.id);
    assert.ok(a.title);
  }
  for (const slot of ["top", "dash", "dev", "meta"]) assert.ok(slots.has(slot), "ads.json must cover slot " + slot);
});

test("server exposes GET /api/ads and normalizes ad fields", () => {
  assert.match(server, /url\.pathname === "\/api\/ads"/);
  assert.match(server, /function normalizeAd\(a\)/);
  assert.match(server, /readFile\(join\(__dirname, "ads\.json"\)/);
  const s = server.indexOf("function normalizeAdId(v) {");
  const e = server.indexOf("function normalizeRole(role) {");
  const sctx = {};
  vm.runInNewContext(server.slice(s, e) + "\n;globalThis.__n = { normalizeAdId, normalizeAd };", sctx);
  const { normalizeAd, normalizeAdId } = sctx.__n;
  assert.equal(normalizeAdId("good-id_1"), "good-id_1");
  assert.equal(normalizeAdId("bad id!"), "");
  const n = normalizeAd({ id: "x", title: " T ", slots: ["top", "bogus"], accent: "red", action: { type: "url", url: "javascript:alert(1)" } });
  assert.deepEqual(n.slots, ["top"]);
  assert.equal(n.accent, "#38bdff");
  assert.equal(n.action.url, "");
  assert.equal(n.active, true);
  assert.equal(normalizeAd({ id: "y", action: { type: "panel", panel: "memberlab" } }).action.panel, "memberlab");
});

test("client ad helpers filter active/off, slots and stats totals", () => {
  assert.deepEqual([...A.AD_SLOTS], ["top", "dash", "dev", "meta"]);
  assert.equal(A.adSlotsText(["top", "meta"]), "上バー / メタ解析");
  // local ad + off toggle
  const custom = A.adNormalize({ id: "local-1", title: "Local", slots: ["top", "dash"], action: { type: "panel", panel: "metainspect" } });
  A.adWriteJson(localStorage, A.AD_CUSTOM_KEY, [custom]);
  assert.equal(A.adAllAds().length, 1);
  assert.equal(A.adSlotAds("top").length, 1);
  assert.equal(A.adSlotAds("meta").length, 0);
  A.adWriteJson(localStorage, A.AD_OFF_KEY, ["local-1"]);
  assert.equal(A.adAllAds().length, 0);
  assert.equal(A.adSlotAds("top").length, 0);
  // inactive ad is never shown
  A.adWriteJson(localStorage, A.AD_OFF_KEY, []);
  A.adWriteJson(localStorage, A.AD_CUSTOM_KEY, [A.adNormalize({ id: "local-2", title: "Off", active: false })]);
  assert.equal(A.adAllAds().length, 0);
  // hidden per session hides only that ad in that slot
  A.adWriteJson(localStorage, A.AD_CUSTOM_KEY, [custom]);
  A.adWriteJson(sessionStorage, A.AD_HIDE_KEY, ["top:local-1"]);
  assert.equal(A.adSlotAds("top").length, 0);
  assert.equal(A.adSlotAds("dash").length, 1);
  // stats
  A.adBump("local-1", "imp");
  A.adBump("local-1", "imp");
  A.adBump("local-1", "click");
  const totals = A.adStatsTotals();
  assert.equal(totals.imp, 2);
  assert.equal(totals.click, 1);
});

test("ads slots and ad manager room are wired in html/css/js", () => {
  for (const slot of ["top", "dash", "dev", "meta"]) {
    assert.match(html, new RegExp('data-ad-slot="' + slot + '"'));
  }
  assert.match(html, /data-panel="adlab"/);
  assert.match(html, /<section class="panel" data-panel="adlab">/);
  for (const id of ["adLabTag", "adLabStats", "adLabList", "adLabMsg", "adAddForm", "adAddTitle", "adAddBody", "adAddEmoji", "adAddBadge", "adAddAccent", "adAddAction", "adAddTarget", "adAddCta", "adReloadBtn", "adResetStatsBtn"]) {
    assert.ok(html.includes('id="' + id + '"'), "adlab must have #" + id);
  }
  assert.match(js, /if \(name === "adlab"\) renderAdLab\(\)/);
  assert.match(js, /startAds\(\);/);
  assert.match(js, /"adlab"/); // dev backdrop includes adlab
  assert.match(js, /function renderAdLab\(\)/);
  assert.match(js, /\/api\/ads/);
  assert.match(js, /function adRotate\(\)/);
  assert.match(css, /\.ad-card\s*\{/);
  assert.match(css, /\.ad-slot-meta\s*\{[^}]*grid-column: 1 \/ -1/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.ad-card\s*\{\s*animation: none/);
  // CLI
  assert.match(js, /const CLI_BUILTINS = \[[^\]]*"ads"/);
  assert.match(js, /if \(cmd === "ads"\)/);
  assert.match(js, /function cliAdsCmd\(sub, rest\)/);
  assert.match(js, /\["ads \[on\|off <番号>\]"/);
});

test("ad actions avoid raw html injection and use safe navigation", () => {
  assert.match(js, /textContent = ad\.title/);
  assert.match(js, /function adAct\(ad\)/);
  assert.match(js, /window\.open\(act\.url, "_blank", "noopener,noreferrer"\)/);
  assert.match(js, /\.panel\[data-panel="' \+ CSS\.escape\(name\) \+ '"\]/);
});

test("menu action accepts a safe image and is offered in the ad form", () => {
  const s = server.indexOf("function normalizeAdId(v) {");
  const e = server.indexOf("function normalizeRole(role) {");
  const sctx = {};
  vm.runInNewContext(server.slice(s, e) + "\n;globalThis.__n = { normalizeAd };", sctx);
  const { normalizeAd } = sctx.__n;
  assert.equal(normalizeAd({ id: "m", action: { type: "menu" } }).action.type, "menu");
  assert.equal(normalizeAd({ id: "m", action: { type: "menu", image: "/img/shop-menu.jpg" } }).action.image, "/img/shop-menu.jpg");
  assert.equal(normalizeAd({ id: "m", action: { type: "menu", image: "javascript:alert(1)" } }).action.image, undefined);
  // client side keeps the type and sanitizes the image the same way
  const c = A.adNormalize({ id: "m", action: { type: "menu", image: "https://example.com/menu.png" } });
  assert.equal(c.action.type, "menu");
  assert.equal(c.action.image, "https://example.com/menu.png");
  assert.equal(A.adNormalize({ id: "m", action: { type: "menu", image: "javascript:alert(1)" } }).action.image, "");
  // ads.json ships an ad that opens the menu
  assert.ok(adsJson.ads.some((a) => a.action && a.action.type === "menu"));
  // form + wiring
  assert.match(html, /<option value="menu">メニューを表示/);
  assert.match(html, /id="shopMenuOverlay"/);
  assert.match(html, /id="shopMenuBody"/);
  assert.match(html, /id="shopMenuClose"/);
  assert.match(js, /if \(act\.type === "menu"\) \{ if \(typeof openShopMenu === "function"\) openShopMenu\(act\); return; \}/);
  assert.match(js, /if \(e\.key === "Escape"\) \{ closeNotice\(\); closeShop\(\); closeShopMenu\(\); \}/);
  assert.match(js, /function openShopMenu\(act\)/);
  assert.match(js, /function closeShopMenu\(\)/);
  assert.match(css, /\.shop-menu-dialog\s*\{/);
  assert.match(css, /\.sm-price-val\s*\{/);
});

test("shop menu sheet renders the menu prices and notes without html injection", () => {
  const doc = {
    createElement: () => {
      const el = { className: "", textContent: "", children: [], append(...kids) { this.children.push(...kids); }, replaceChildren() { this.children = []; } };
      return el;
    },
  };
  const ctx2 = { localStorage, sessionStorage, document: doc };
  vm.runInNewContext(js.slice(start, end) + "\n;globalThis.__m = { SHOP_MENU, renderShopMenu };", ctx2);
  const { SHOP_MENU, renderShopMenu } = ctx2.__m;
  assert.equal(SHOP_MENU.sections.length, 2);
  const body = doc.createElement("div");
  renderShopMenu(body, "");
  const text = JSON.stringify(body);
  for (const expect of ["LINE垢(1)", "2,500円", "LINE垢作成方法(1)", "4,500円", "iPhoneで2つのLINEが使えるファイル(2)", "垢作成方法+iPhone複垢ファイル+やり方", "10,000円", "↓1,000円お得↓", "捨てGmail作成サイト(1)", "無限PayPay（PayPay送金URLを無限に作成）(1)", "100円", "PayPay増殖方法(1)", "350円", "支払い方法・注意点", "支払いは基本PayPayでお願いします。", "基本返金はできません。"]) {
    assert.ok(text.includes(expect), "menu sheet must contain " + expect);
  }
  assert.ok(text.includes("/img/support-qr.png"));
  assert.ok(text.includes("追加はこちらから"));
  // image override: renders a single image instead of the sheet
  const imgBody = doc.createElement("div");
  renderShopMenu(imgBody, "https://example.com/menu.png");
  assert.equal(imgBody.children.length, 1);
  assert.equal(imgBody.children[0].src, "https://example.com/menu.png");
});

