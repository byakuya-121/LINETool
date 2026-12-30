import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const js = readFileSync(new URL("../index.js", import.meta.url), "utf8");
const server = readFileSync(new URL("../server.mjs", import.meta.url), "utf8");
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");

class El {
  constructor(tag) {
    this.tagName = String(tag || "div").toUpperCase();
    this.children = [];
    this.className = "";
    this.textContent = "";
    this.title = "";
    this.value = "";
    this.checked = false;
    this.type = "";
    this.style = {};
    this.attrs = {};
    this.hidden = false;
    this.open = false;
    this.listeners = {};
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
  addEventListener(type, fn) {
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(fn);
  }
  fire(type, ev) {
    for (const fn of this.listeners[type] || []) fn(ev || { target: this, currentTarget: this });
  }
  get text() {
    return this.textContent + this.children.map((c) => (c.text !== undefined ? c.text : String(c))).join("");
  }
  findAll(pred, out = []) {
    if (pred(this)) out.push(this);
    for (const c of this.children) if (c && typeof c.findAll === "function") c.findAll(pred, out);
    return out;
  }
}

const els = {};
const $ = (id) => els[id] || (els[id] = new El("div"));
for (const id of ["metaSendText", "metaSendJson", "metaMentionTarget", "metaMentionView", "metaMentionEditor", "metaRemixBar", "metaSelInfo", "metaMentionPid"]) {
  const e = new El("input");
  e.value = "";
  els[id] = e;
}
els.metaMentionTarget.appendChild(Object.assign(new El("option"), { value: "__all__" }));
els.metaMentionTarget.value = "__all__";

const ctx = {
  document: {
    createElement: (t) => new El(t),
    createTextNode: (t) => ({ text: String(t) }),
    addEventListener: () => {},
    activeElement: null,
  },
  $,
  navigator: {},
  Promise,
  setTimeout,
  clearTimeout,
  console,
  metaLast: null,
  chatMidInput: Object.assign(new El("input"), { value: "m123" }),
  isChatMid: () => true,
  api: () => Promise.resolve({ members: [] }),
  setMsg: () => {},
  addLog: () => {},
  showToast: () => {},
  metaTime: (t) => (t ? "00:00" : ""),
  metaCodeEl: (t) => Object.assign(new El("pre"), { textContent: String(t) }),
  metaMentionTable: () => new El("table"),
  renderMetaDiffInto: () => {},
};

const start1 = js.indexOf("function metaMentionOf(m) {");
const end1 = js.indexOf("function metaComputeStats(messages) {");
assert.ok(start1 > 0 && end1 > start1, "preview helpers must exist");
const start2 = js.indexOf("// ---------- メンション・ビルダー");
const end2 = js.indexOf("function metaCollectEditor() {");
assert.ok(start2 > 0 && end2 > start2, "builder / virtual chat block must exist");
const exported = "{ metaMentionBuild, metaBuildDirectAll, metaFindWordNear, metaRemixSync, metaRemixRebase, metaShiftMention, metaWriteMentionList, metaParseEditorMention, metaJsonEditor, renderMetaMentionPreview, vchatRenderText, vchatBubble, vchatClockStr, vchatDayLabel, vchatAvatarColor, vchatPickRoomBg, vchatBgPreset, vchatApplyBg, vchatGrouped, vchatMatch, VCHAT_BG_PRESETS }";
vm.createContext(ctx);
vm.runInContext(
  js.slice(start1, end1) + "\n" + js.slice(start2, end2) + "\n;globalThis.__mb = " + exported + ";",
  ctx
);
const mb = ctx.__mb;
const setRemix = (v) => vm.runInContext("metaRemix = " + JSON.stringify(v) + ";", ctx);
const resetEditor = (text, mentionees) => {
  els.metaSendText.value = text;
  els.metaSendJson.value = mentionees
    ? JSON.stringify({ MENTION: JSON.stringify({ MENTIONEES: mentionees }) }, null, 2)
    : "";
  mb.metaRemixRebase();
};
const mentionFromJson = () => JSON.parse(JSON.parse(els.metaSendJson.value).MENTION).MENTIONEES;

test("metaMentionBuild computes S/E from the selected range and appends a mention", () => {
  resetEditor("@All テスト", []);
  els.metaSendText.selectionStart = 0;
  els.metaSendText.selectionEnd = 4;
  els.metaMentionTarget.value = "__all__";
  els.metaMentionPid.value = "";
  const entry = mb.metaMentionBuild();
  assert.equal(entry.S, "0");
  assert.equal(entry.E, "4");
  assert.equal(entry.A, "1");
  assert.equal(entry.M, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(mentionFromJson())), [{ S: "0", E: "4", A: "1" }]);

  resetEditor("hello 太郎", []);
  els.metaSendText.selectionStart = 6;
  els.metaSendText.selectionEnd = 8;
  els.metaMentionTarget.value = "p999";
  els.metaSendPid = undefined;
  const e2 = mb.metaMentionBuild();
  assert.deepEqual(JSON.parse(JSON.stringify(e2)), { S: "6", E: "8", M: "p999", A: "0" });
  assert.equal(mentionFromJson().length, 1);

  els.metaSendText.selectionStart = 2;
  els.metaSendText.selectionEnd = 2;
  assert.throws(() => mb.metaMentionBuild(), /選択/);
});

test("metaShiftMention moves S/E by ±1 and clamps at 0", () => {
  resetEditor("abcd", [{ S: "1", E: "3", A: "0" }]);
  mb.metaShiftMention(0, "S", -1);
  assert.equal(mentionFromJson()[0].S, "0");
  mb.metaShiftMention(0, "S", -1);
  assert.equal(mentionFromJson()[0].S, "0", "S must not go below 0");
  mb.metaShiftMention(0, "E", 1);
  assert.equal(mentionFromJson()[0].E, "4");
  mb.metaShiftMention(0, "E", -1);
  assert.equal(mentionFromJson()[0].E, "3");
});

test("remix follows the same word when the text is edited around it", () => {
  els.metaSendText.value = "abc テスト xyz";
  els.metaSendJson.value = JSON.stringify({ MENTION: JSON.stringify({ MENTIONEES: [{ S: "4", E: "7", M: "p1", A: "0" }] }) }, null, 2);
  // start remix like metaLoadToEditor does
  setRemix({ id: "42", lastText: "", words: [] });
  mb.metaRemixRebase();
  els.metaSendText.value = "前文 abc テスト xyz";
  assert.equal(mb.metaRemixSync(), true);
  let list = mentionFromJson();
  assert.equal(list[0].S, "7");
  assert.equal(list[0].E, "10");
  assert.equal(list[0].M, "p1");
  assert.equal(list[0].A, "0");
  // editing after the word keeps the same S/E
  els.metaSendText.value = "前文 abc テスト xyz !!";
  assert.equal(mb.metaRemixSync(), false);
  list = mentionFromJson();
  assert.equal(list[0].S, "7");
  assert.equal(list[0].E, "10");
  // duplicate word: pick the occurrence closest to the old position
  els.metaSendText.value = "テスト 前文 abc テスト xyz";
  mb.metaRemixSync();
  list = mentionFromJson();
  assert.equal(els.metaSendText.value.slice(Number(list[0].S), Number(list[0].E)), "テスト");
  assert.equal(list[0].S, "11");
  // word removed: S/E stay as-is so the preview can warn
  els.metaSendText.value = "前文 abc xyz";
  mb.metaRemixSync();
  list = mentionFromJson();
  assert.equal(list[0].S, "11");
  assert.equal(list[0].E, "14");
});

test("remix finds the nearest word and ignores overlapping used ranges", () => {
  const used = [];
  const p1 = mb.metaFindWordNear("@a @a @a", "@a", 4, used);
  assert.equal(p1, 3);
  used.push([p1, p1 + 2]);
  const p2 = mb.metaFindWordNear("@a @a @a", "@a", 3, used);
  assert.ok(p2 === 0 || p2 === 6);
  assert.equal(mb.metaFindWordNear("abc", "zzz", 0, []), -1);
});

test("editable parameter table renders S/E/M/A controls and updates JSON on input", () => {
  resetEditor("@All テスト", [{ S: "0", E: "4", A: "1" }]);
  mb.renderMetaMentionPreview();
  const table = els.metaMentionEditor.findAll((el) => el.className === "meta-mv-table")[0];
  assert.ok(table, "parameter table must render");
  const nums = table.findAll((el) => el.tagName === "INPUT" && el.type === "number");
  assert.equal(nums.length, 2, "S and E number inputs");
  const texts = table.findAll((el) => el.tagName === "INPUT" && el.type === "text");
  assert.equal(texts.length, 1, "M input");
  const checks = table.findAll((el) => el.tagName === "INPUT" && el.type === "checkbox");
  assert.equal(checks.length, 1, "A checkbox");
  const shifts = table.findAll((el) => el.className === "mv-shift");
  assert.equal(shifts.length, 4, "S-/S+/E-/E+ buttons");
  nums[0].value = "1";
  nums[0].fire("input");
  assert.equal(mentionFromJson()[0].S, "1");
  nums[1].value = "6";
  nums[1].fire("input");
  assert.equal(mentionFromJson()[0].E, "6");
  texts[0].value = "p77";
  texts[0].fire("input");
  assert.equal(mentionFromJson()[0].M, "p77");
  checks[0].checked = false;
  checks[0].fire("change");
  assert.equal(mentionFromJson()[0].A, "0");
  // preview view also exposes per-row shift buttons
  const viewShifts = els.metaMentionView.findAll((el) => el.className === "mv-shift");
  assert.equal(viewShifts.length, 4);
});

test("vchatRenderText marks mention spans and shows zero-width characters as chips", () => {
  const el = new El("div");
  mb.vchatRenderText(el, "\u200b@All テスト", [{ S: "1", E: "5", A: "1" }]);
  const marks = el.findAll((e) => e.tagName === "MARK");
  assert.equal(marks.length, 1);
  assert.ok(marks[0].className.includes("vchat-atall"));
  assert.equal(marks[0].text, "@All");
  const zw = el.findAll((e) => e.className === "vchat-zw");
  assert.equal(zw.length, 1);
  assert.equal(zw[0].textContent, "ZW");
  assert.ok(el.text.includes("テスト"));
});

test("server exposes members / destroy / vanish / invisible-scan endpoints", () => {
  assert.ok(server.includes('url.pathname === "/api/meta/members"'));
  assert.ok(server.includes('url.pathname === "/api/meta/destroy"'));
  assert.ok(server.includes('url.pathname === "/api/meta/vanish"'));
  assert.ok(server.includes('url.pathname === "/api/meta/invisible-scan"'));
  assert.ok(server.includes("destroyMessage({ squareChatMid: chatMid, messageId"));
  assert.ok(server.includes("mentionKept"));
  assert.ok(server.includes("plainGotMention"));
});

test("HTML ships mention builder, virtual LINE OpenChat, agro tools and mobile CSS", () => {
  for (const id of ["metaMentionTarget", "metaMentionPid", "metaMentionBuildBtn", "metaMentionEditor", "metaRemixBar", "vchatCard", "vchatLog", "vchatRawChk", "metaAgroBox", "metaInvisBtn", "metaInvisOut", "metaVanishBtn", "metaVanishOut"]) {
    assert.ok(html.includes('id="' + id + '"'), id + " should exist in index.html");
  }
  assert.ok(html.includes("{/}"), "dashboard brace icon is {/}");
  assert.ok(!html.includes('class="tile-ico">{}</span>'));
  assert.ok(css.includes(".meta-mv-table"));
  assert.ok(css.includes(".vchat-log"));
  assert.ok(css.includes(".meta-agro"));
  const mobile = css.slice(css.indexOf("@media (max-width: 600px)", css.indexOf(".vanish-echo")));
  assert.ok(mobile.includes(".mb-bar select"), "mobile block enlarges builder controls");
  assert.ok(mobile.includes("min-height: 42px"));
  assert.ok(mobile.includes("font-size: 16px"));
});

test("metaBuildDirectAll mentions every member without A=1 using invisible chars", () => {
  const members = [
    { pid: "p1", name: "太郎", me: false },
    { pid: "p2", name: "花子", me: false },
    { pid: "pme", name: "自分", me: true },
    { pid: "p1", name: "太郎(重複)", me: false },
  ];
  const r = mb.metaBuildDirectAll("全員テスト", members);
  assert.equal(r.mentioned, 2, "self is skipped and duplicates are dropped");
  assert.equal(r.skipped, 0);
  assert.equal(r.text, "\u200b\u200b全員テスト");
  assert.deepEqual(JSON.parse(JSON.stringify(r.mentionees)), [
    { S: "0", E: "1", M: "p1", A: "0" },
    { S: "1", E: "2", M: "p2", A: "0" },
  ]);
  for (const me of r.mentionees) {
    assert.equal(me.A, "0", "never uses the A=1 (admin) flag");
    assert.equal(r.text.slice(Number(me.S), Number(me.E)), "\u200b");
  }
  // re-applying does not pile up invisible chars
  const r2 = mb.metaBuildDirectAll(r.text, members);
  assert.equal(r2.text, "\u200b\u200b全員テスト");

  // only self in the room: still mention self rather than throwing
  const solo = mb.metaBuildDirectAll("ひとり", [{ pid: "pme", me: true }]);
  assert.equal(solo.mentioned, 1);
  assert.equal(solo.mentionees[0].M, "pme");

  // 500 char cap: only as many invisible chars as fit remain
  const many = Array.from({ length: 12 }, (_, i) => ({ pid: "p" + i, me: false }));
  const long = mb.metaBuildDirectAll("あ".repeat(495), many);
  assert.equal(long.text.length, 500);
  assert.equal(long.mentioned, 5);
  assert.equal(long.skipped, 7);
  // text already at the 500 limit: refuse instead of overflowing
  assert.throws(() => mb.metaBuildDirectAll("あ".repeat(500), many), /500/);
  assert.throws(() => mb.metaBuildDirectAll("x", []), /メンバー/);
});

test("direct-all template button and CLI command are wired", () => {
  assert.ok(html.includes('id="metaTplDirectBtn"'), "template button exists");
  assert.ok(html.includes("全員直@"), "help mentions the direct-all template");
  assert.ok(js.includes('$("metaTplDirectBtn").addEventListener("click"'), "click handler exists");
  assert.ok(js.includes("function metaApplyDirectAll()"), "apply flow exists");
  assert.ok(js.includes('s === "direct"'), "CLI meta tpl direct is handled");
  assert.ok(js.includes("meta tpl all|zero|direct|clear"), "CLI help lists direct");
  assert.ok(js.includes("$$ALL ゴーストで入れました"), "falls back to $$ALL ghost when members cannot load");
});

test("virtual LINE OpenChat renders real LINE-style rows, header frame and light bubble CSS", () => {
  // phone frame with status bar, room header, log and compose bar
  for (const id of ["vchatPhone", "vchatClock", "vchatRoomIco", "vchatRoomName", "vchatRoomSub", "vchatFieldBtn"]) {
    assert.ok(html.includes('id="' + id + '"'), id + " should exist in index.html");
  }
  assert.ok(html.includes("lo-head"), "room header exists");
  assert.ok(html.includes("lo-compose"), "compose bar exists");
  assert.ok(html.includes("lo-avatar") || css.includes(".vchat-avatar"), "avatar style exists");
  assert.ok(css.includes(".lo-phone"), "phone shell style exists");
  assert.ok(css.includes(".vchat-bubble") && css.includes("#8de45f"), "own bubble uses LINE green");
  assert.ok(css.includes(".vchat-day"), "date divider style exists");
  assert.ok(css.includes(".vchat-timebox") && css.includes(".vchat-read"), "time and read receipt style exists");

  // bubble structure: mine shows time/既読 on the left side of the green bubble, no avatar/name
  const mineRow = mb.vchatBubble({ id: "1", text: "テスト", mine: true, createdTime: new Date(2026, 11, 30, 18, 20).getTime(), metadata: [] });
  assert.ok(mineRow.className.includes("mine"));
  const mineAvatars = mineRow.findAll((e) => e.className === "vchat-avatar");
  assert.equal(mineAvatars.length, 0);
  const mineLine = mineRow.findAll((e) => e.className === "vchat-line")[0];
  assert.equal(mineLine.children[0].className, "vchat-timebox");
  assert.equal(mineLine.children[1].className, "vchat-bubble");
  assert.ok(mineLine.children[0].findAll((e) => e.className === "vchat-read").length === 1);
  assert.equal(mb.vchatClockStr(new Date(2026, 11, 30, 18, 5).getTime()), "18:05");

  // other's message gets an avatar + name above a white bubble, time on the right
  const otherRow = mb.vchatBubble({ id: "2", text: "こんにちは", from: "p1", createdTime: new Date(2026, 11, 30, 18, 21).getTime(), metadata: [] });
  assert.equal(otherRow.className, "vchat-row");
  const av = otherRow.findAll((e) => e.className === "vchat-avatar")[0];
  assert.ok(av && av.textContent.length === 1);
  const who = otherRow.findAll((e) => e.className === "vchat-who")[0];
  assert.ok(who && who.textContent.length > 0);
  const otherLine = otherRow.findAll((e) => e.className === "vchat-line")[0];
  assert.equal(otherLine.children[0].className, "vchat-bubble");
  assert.equal(otherLine.children[1].className, "vchat-timebox");
  assert.ok(mb.vchatDayLabel(new Date(2026, 11, 30).getTime()).includes("2026"));
  assert.match(mb.vchatAvatarColor("p1"), /^#[0-9a-f]{6}$/i);
});

test("vchatRenderText can hide zero-width chips for the real LINE look", () => {
  const el = new El("div");
  mb.vchatRenderText(el, "\u200b@All テスト", [{ S: "0", E: "1", M: "p1", A: "0" }], { showZw: false });
  assert.equal(el.findAll((e) => e.className === "vchat-zw").length, 0, "no ZW chip when hidden");
  const marks = el.findAll((e) => e.tagName === "MARK");
  assert.equal(marks.length, 1);
  assert.ok(marks[0].className.includes("vchat-mark-zw"), "invisible-only mention is tagged so CSS can hide it");
  assert.ok(el.text.includes("@All テスト"));
  // default still shows the chip (existing verification view)
  const el2 = new El("div");
  mb.vchatRenderText(el2, "\u200bテスト", []);
  assert.equal(el2.findAll((e) => e.className === "vchat-zw").length, 1);
});

test("vchatBubble groups consecutive messages and marks thread replies", () => {
  const m = { id: "3", text: "続き", from: "p1", createdTime: Date.now(), metadata: [], threadMid: "987654321000" };
  const row = mb.vchatBubble(m, false, { grouped: true, showZw: true });
  assert.ok(row.className.includes("grouped"));
  assert.equal(row.findAll((e) => e.className === "vchat-who").length, 0, "name hidden on grouped rows");
  const av = row.findAll((e) => e.className === "vchat-avatar")[0];
  assert.ok(av, "avatar stays as a spacer");
  const rep = row.findAll((e) => e.className === "vchat-reply")[0];
  assert.ok(rep && rep.textContent.includes("987654321000".slice(0, 14)));
  // ungrouped other row still has its name
  const solo = mb.vchatBubble({ ...m, threadMid: "" }, false);
  assert.equal(solo.findAll((e) => e.className === "vchat-who").length, 1);
  assert.equal(solo.findAll((e) => e.className === "vchat-reply").length, 0);
});

test("vchatPickRoomBg picks a stable preset per OC and applyBg shares it to phone and panel", () => {
  assert.ok(mb.VCHAT_BG_PRESETS.length >= 4);
  const a1 = mb.vchatPickRoomBg("m1234567890abcd", "テスト部屋");
  const a2 = mb.vchatPickRoomBg("m1234567890abcd", "テスト部屋");
  assert.equal(a1.id, a2.id, "deterministic for the same room");
  assert.ok(mb.VCHAT_BG_PRESETS.some((p) => p.id === a1.id));
  // explicit override via select wins
  els.vchatPhone = new El("div");
  const props = {};
  els.vchatPhone.style = { setProperty(k, v) { props[k] = v; } };
  els.vchatBgSel = Object.assign(new El("select"), { value: "sakura" });
  const picked = mb.vchatApplyBg();
  assert.equal(picked.id, "sakura");
  assert.equal(props["--oc-bg-a"], picked.a);
  assert.ok(props["--oc-bg-rank"]);
  // auto falls back to room hash when select is auto
  els.vchatBgSel.value = "auto";
  const auto = mb.vchatApplyBg();
  assert.equal(auto.id, mb.vchatPickRoomBg(els.chatMidInput ? "m123" : "m123", "OpenChat").id);
  els.vchatBgSel.value = "";
  els.vchatPhone.style = {};
});

test("vchatMatch filters by text/sender/metadata and vchatGrouped groups same sender within 3 minutes", () => {
  const m = {
    id: "55555555555", text: "@All テスト", from: "p1",
    createdTime: 1000000,
    metadata: [{ key: "MENTION", raw: '{"MENTIONEES":[]}' }],
  };
  assert.equal(mb.vchatMatch(m, "テスト"), true);
  assert.equal(mb.vchatMatch(m, "mention"), true, "matches metadata key case-insensitively");
  assert.equal(mb.vchatMatch(m, "MENTIONEES"), true, "matches metadata value");
  assert.equal(mb.vchatMatch(m, "555555"), true, "matches id");
  assert.equal(mb.vchatMatch(m, "ぬ"), false);
  assert.equal(mb.vchatMatch(m, ""), true);
  assert.equal(mb.vchatGrouped(null, m), false);
  assert.equal(mb.vchatGrouped(m, { ...m, id: "2", createdTime: 1000000 + 60000 }), true);
  assert.equal(mb.vchatGrouped(m, { ...m, id: "3", createdTime: 1000000 + 10 * 60000 }), false, "gap over 3 min breaks grouping");
  assert.equal(mb.vchatGrouped(m, { ...m, id: "4", from: "p2" }), false, "different sender breaks grouping");
});

test("virtual LINE search, ZW toggle, background picker and OC-matched panel background are wired", () => {
  for (const id of ["vchatTools", "vchatZwChk", "vchatBgSel", "vchatSearch", "vchatSearchBar", "vchatSearchInfo", "vchatSearchClear", "vchatSearchBtn", "vchatMenuBtn"]) {
    assert.ok(html.includes('id="' + id + '"'), id + " should exist in index.html");
  }
  assert.ok(html.includes('class="panel oc-bg" data-panel="metainspect"'), "metainspect panel carries the OC background class");
  assert.ok(css.includes(".panel.oc-bg[data-panel=\"metainspect\"]"), "OC background shared with analysis room");
  assert.ok(css.includes("--oc-bg-a"), "wallpaper uses shared CSS variables");
  assert.ok(css.includes(".vchat-row.grouped"), "grouped rows style exists");
  assert.ok(css.includes(".vchat-bubble::before"), "bubble tail exists");
  assert.ok(css.includes(".lo-phone.zw-hidden"), "ZW hide style exists");
  assert.ok(js.includes("vchatApplyBg()"), "render applies the OC background");
  assert.ok(js.includes("vchatMatch"), "search filter is wired");
});
