import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const js = readFileSync(new URL("../index.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");

class El {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.className = "";
    this.textContent = "";
    this.title = "";
    this.dataset = {};
    this.style = {};
    this.attrs = {};
    this.hidden = false;
    this.open = false;
    this.classNameSet = new Set();
    const self = this;
    this.classList = {
      add(...cs) { for (const c of cs) self.classNameSet.add(c); },
      remove(...cs) { for (const c of cs) self.classNameSet.delete(c); },
      toggle(c, on) { if (on === undefined ? !self.classNameSet.has(c) : on) self.classNameSet.add(c); else self.classNameSet.delete(c); },
      contains(c) { return self.classNameSet.has(c); },
    };
  }
  appendChild(c) { this.children.push(c); return c; }
  append(...cs) { for (const c of cs) this.appendChild(c); }
  replaceChildren(...cs) { this.children = []; this.append(...cs); }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener() {}
  get text() {
    return this.textContent + this.children.map((c) => (c.text !== undefined ? c.text : String(c))).join("");
  }
  findAll(pred, out = []) {
    if (pred(this)) out.push(this);
    for (const c of this.children) if (c && typeof c.findAll === "function") c.findAll(pred, out);
    return out;
  }
}

const start = js.indexOf("const META_VIEW_MAX_LINES = 400;");
const end = js.indexOf("function metaMentionOf(m) {");
assert.ok(start > 0 && end > start, "metadata viewer helpers must exist in index.js");
const ctx = {
  document: { createElement: (t) => new El(t), createTextNode: (t) => ({ text: String(t) }) },
  navigator: {},
  showToast: () => {},
  setTimeout,
  clearTimeout,
  console,
};
vm.runInNewContext(js.slice(start, end) + "\n;globalThis.__mv = { metaJsonSpans, metaCodeEl, metaTreeEl, metaKVBlock, metaMentionTable };", ctx);
const { metaJsonSpans, metaKVBlock, metaTreeEl } = ctx.__mv;

test("metaJsonSpans colorizes keys, strings, numbers, bools and null", () => {
  const spans = metaJsonSpans('{"S":"0","E":4,"A":true,"B":null}');
  const byCls = {};
  for (const sp of spans) (byCls[sp.cls || "plain"] = byCls[sp.cls || "plain"] || []).push(sp.text);
  assert.ok(byCls["mj-key"].includes('"S"'));
  assert.ok(byCls["mj-key"].includes('"E"'));
  assert.ok(byCls["mj-str"].includes('"0"'));
  assert.ok(byCls["mj-num"].includes("4"));
  assert.ok(byCls["mj-bool"].includes("true"));
  assert.ok(byCls["mj-null"].includes("null"));
  assert.equal(spans.map((s) => s.text).join(""), '{"S":"0","E":4,"A":true,"B":null}');
});

test("metaKVBlock renders tabs, one-click JSON copy and mention table", () => {
  const raw = JSON.stringify({ MENTIONEES: [{ S: "0", E: "4", M: "p1", A: "1" }] });
  const m = { text: "@All hi", metadata: [] };
  const kv = { key: "MENTION", raw, kind: "json", parsed: JSON.parse(raw) };
  const box = metaKVBlock(m, kv);
  const tabs = box.findAll((el) => el.className === "meta-tab").map((el) => el.textContent);
  assert.deepEqual(tabs, ["ツリー", "整形", "生"]);
  const copies = box.findAll((el) => String(el.className).includes("meta-copy-btn")).map((el) => el.textContent);
  assert.ok(copies.includes("⧉ JSONコピー"));
  assert.ok(copies.includes("生コピー"));
  const tree = box.findAll((el) => el.className === "meta-view")[0];
  assert.ok(tree.findText ? true : tree.text.includes("MENTIONEES"));
  const rows = box.findAll((el) => el.tagName === "TR");
  assert.equal(rows.length, 2);
  assert.ok(rows[1].text.includes("A=1") || rows[1].text.includes("1（@All）"));
  assert.ok(rows[1].text.includes("p1"));
  assert.ok(rows[1].text.includes("「@All」"));
});

test("metaKVBlock for a plain value only shows the raw pane", () => {
  const box = metaKVBlock({ text: "hi" }, { key: "STKVER", raw: "133", kind: "text", parsed: null });
  const tabs = box.findAll((el) => el.className === "meta-tab").map((el) => el.textContent);
  assert.deepEqual(tabs, ["生"]);
  const code = box.findAll((el) => el.className === "meta-code")[0];
  assert.ok(code.text.includes("133"));
});

test("metaTreeEl folds deep nodes and keeps top levels open", () => {
  const tree = metaTreeEl({ a: { b: { c: { d: 1 } } } });
  const nodes = tree.findAll((el) => el.className === "mt-node");
  assert.equal(nodes.length, 4);
  assert.equal(nodes[0].open, true);
  assert.equal(nodes[1].open, true);
  assert.equal(nodes[2].open, false);
  assert.equal(nodes[3].open, false);
});

test("raw message viewer and copy buttons are wired into the UI", () => {
  assert.match(js, /rawDet\.append\(rawSum, rawBar, metaBuildPanes\(rawDefs, "json"\)\);/);
  assert.match(js, /acts\.appendChild\(metaCopyBtn\("⧉ JSONコピー"/);
  assert.match(js, /function metaOpenViewer\(title, defs\)/);
});

test("viewer styles exist with light-theme override", () => {
  assert.match(css, /\.meta-view \{/);
  assert.match(css, /\.meta-tab\.on \{/);
  assert.match(css, /html\[data-theme="byakuya"\] \.meta-view \{/);
  assert.match(css, /\.meta-viewer-overlay \{/);
  assert.match(css, /\.meta-viewer-overlay\[hidden\] \{ display: none; \}/);
  assert.doesNotMatch(css, /(^|\n)'\r?\n/);
});
