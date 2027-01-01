import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const js = readFileSync(new URL("../index.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");

class El {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.className = "";
    this.textContent = "";
    this.title = "";
    this.style = {};
    this.attrs = {};
  }
  appendChild(c) { this.children.push(c); return c; }
  append(...cs) { for (const c of cs) this.appendChild(c); }
  replaceChildren(...cs) { this.children = []; this.append(...cs); }
  setAttribute(k, v) { this.attrs[k] = v; }
  get text() {
    return this.textContent + this.children.map((c) => (c.text !== undefined ? c.text : String(c))).join("");
  }
}

const start = js.indexOf("function xlColLetter(i) {");
const end = js.indexOf("function renderMetaAnalytics(messages) {");
assert.ok(start > 0 && end > start, "xl helpers block must exist in index.js");
const ctx = { document: { createElement: (t) => new El(t) } };
vm.runInNewContext(js.slice(start, end) + "\n;globalThis.__xl = { xlColLetter, xlTable, fillKpiGrid, metaPct };", ctx);
const { xlColLetter, xlTable, fillKpiGrid, metaPct } = ctx.__xl;

test("xlColLetter maps column indexes to Excel letters", () => {
  assert.equal(xlColLetter(0), "A");
  assert.equal(xlColLetter(5), "F");
  assert.equal(xlColLetter(25), "Z");
  assert.equal(xlColLetter(26), "AA");
});

test("xlTable renders column letters, row numbers and bordered cells", () => {
  const wrap = xlTable({
    columns: [{ label: "キー" }, { label: "出現", num: true }],
    rows: [
      ["MENTION", { text: "3", title: "出た回数", cls: "warn" }],
      [{ text: "STKVER", cls: "key-cell" }, "1"],
    ],
  });
  assert.equal(wrap.className, "xl-wrap");
  const table = wrap.children[0];
  assert.equal(table.tagName, "TABLE");
  assert.equal(table.className, "xl");
  const thead = table.children[0];
  const letters = thead.children[0];
  assert.equal(letters.className, "xl-letters");
  assert.deepEqual(letters.children.map((c) => c.textContent), ["", "A", "B"]);
  const heads = thead.children[1];
  assert.equal(heads.className, "xl-heads");
  assert.deepEqual(heads.children.map((c) => c.textContent), ["", "キー", "出現"]);
  const tbody = table.children[1];
  const row1 = tbody.children[0];
  assert.equal(row1.children[0].className, "xl-rownum");
  assert.equal(row1.children[0].textContent, "1");
  assert.equal(row1.children[1].text, "MENTION");
  assert.equal(row1.children[2].className, "num warn");
  assert.equal(row1.children[2].title, "出た回数");
  assert.equal(row1.children[2].text, "3");
  const row2 = tbody.children[1];
  assert.equal(row2.children[0].textContent, "2");
  assert.equal(row2.children[1].className, "key-cell");
  assert.equal(row2.children[1].text, "STKVER");
});

test("xlTable accepts arrays of items inside one cell (top values / senders)", () => {
  const wrap = xlTable({
    columns: [{ label: "最頻値" }],
    rows: [[[{ text: "×3 true", cls: "xl-tag" }, { text: "×2 null", cls: "xl-tag" }]]],
  });
  const td = wrap.children[0].children[1].children[0].children[1];
  assert.equal(td.children.length, 2);
  assert.equal(td.children[0].text, "×3 true");
  assert.equal(td.children[1].className, "xl-tag");
});

test("fillKpiGrid and metaPct summarise numbers as cells", () => {
  const grid = new El("div");
  fillKpiGrid(grid, [["発言", 12], ["失敗", 1, "warn", "エラーの数"]]);
  assert.equal(grid.className, "xl-kpis");
  assert.equal(grid.children.length, 2);
  assert.equal(grid.children[0].children[0].textContent, "発言");
  assert.equal(grid.children[0].children[1].textContent, "12");
  assert.equal(grid.children[1].className, "xl-kpi warn");
  assert.equal(grid.children[1].title, "エラーの数");
  assert.equal(metaPct(1, 4), "25%");
  assert.equal(metaPct(0, 0), "—");
});

test("metadata analytics render into Excel-style grids", () => {
  assert.match(js, /ms\.appendChild\(xlTable\(\{/);
  assert.match(js, /stEl\.appendChild\(xlTable\(\{/);
  assert.match(js, /un\.appendChild\(xlTable\(\{/);
  assert.match(js, /out\.appendChild\(xlTable\(\{/);
  assert.match(js, /fillKpiGrid\(\$\("metaSummary"\),/);
  assert.match(html, /<div id="metaSummary" class="xl-kpis" aria-label="解析サマリー"><\/div>/);
});

test("metadata room ships the beginner help panel", () => {
  assert.match(html, /<details class="meta-help" id="metaHelpBox" open>/);
  // ヘルプは 2 カラムの左枠に入れず、Room 全体の幅で表示する
  assert.match(html, /<div class="meta-dev">\s*<details class="meta-help" id="metaHelpBox" open>/);
  const mainIdx = html.indexOf('<div class="card meta-dev-main">');
  // ヘルプと本体の間には広告枠（#adMeta）が入る
  const helpEnd = html.indexOf('</details>\n    <!-- 広告枠（メタデータ解析の上部） -->\n    <div id="adMeta"');
  const adEnd = html.indexOf('<div class="card meta-dev-main">');
  assert.ok(helpEnd > 0 && helpEnd < mainIdx && adEnd > helpEnd, "help panel must sit above the ad slot and the two-column room");
  for (const phrase of [
    "メタデータ（contentMetadata）って何？",
    "使い方（4ステップ）",
    "データの扱い（送る？残る？）",
    "用語ミニ辞典",
    "読み込んで解析",
    "localStorage",
    "4000文字",
    "不可視@",
    "最頻値",
  ]) {
    assert.ok(html.includes(phrase), "help panel must mention: " + phrase);
  }
});

test("help and Excel grid styles exist and CSS has no stray quote", () => {
  assert.match(css, /\.meta-help > summary \{/);
  assert.match(css, /\.meta-dev > \.meta-help \{ grid-column: 1 \/ -1; margin: 0; \}/);
  assert.match(css, /\.meta-help-card:nth-child\(3\), \.meta-help-card:nth-child\(4\) \{ grid-column: 1 \/ -1; \}/);
  assert.match(css, /\.meta-help \.xl-help th, \.meta-help \.xl-help td \{[^}]*padding: 7px 11px;/);
  assert.match(css, /\.xl-wrap \{/);
  assert.match(css, /\.xl thead tr\.xl-letters th \{/);
  assert.match(css, /\.xl thead tr\.xl-heads th \{ top: 19px; \}/);
  assert.match(css, /\.xl tbody th\.xl-rownum \{ position: sticky; left: 0;/);
  assert.doesNotMatch(css, /(^|\n)'\r?\n/);
});
