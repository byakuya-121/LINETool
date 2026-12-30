import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const js = readFileSync(new URL("../index.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
const server = readFileSync(new URL("../server.mjs", import.meta.url), "utf8");

const start = js.indexOf("const MEM_STATE_LABEL =");
const end = js.indexOf("function memFilteredMembers() {");
assert.ok(start > 0 && end > start, "memberlab helpers block must exist in index.js");
const ROLE_LABEL = { 1: ["管理者", "admin"], 2: ["副管理者", "co-admin"], 10: ["メンバー", "member"] };
const ctx = { ROLE_LABEL };
vm.runInNewContext(js.slice(start, end) + "\n;globalThis.__mem = { memRoleLabel, memStateLabel, memInitial, memHue, memShortPid, memDays, memComputeDiff, memFmtDate };", ctx);
const { memRoleLabel, memStateLabel, memInitial, memShortPid, memComputeDiff, memDays } = ctx.__mem;

test("memberlab tile and panel exist under the room dashboard", () => {
  assert.match(html, /<div class="tiles" id="roomTiles">[\s\S]*data-panel="memberlab"[\s\S]*<\/div>/);
  assert.match(html, /data-panel="memberlab">\s*<span class="tile-ico">👥<\/span>\s*<span class="tile-name">メンバー解析Room<\/span>/);
  assert.match(html, /<section class="panel" data-panel="memberlab">/);
  for (const id of ["memLoadBtn", "memRoleFilter", "memSearch", "memSort", "memDiffChk", "memSummary", "memDiffBox", "memTable", "memDetail", "memRoomTag", "memCopyBtn"]) {
    assert.ok(html.includes('id="' + id + '"'), "panel must have #" + id);
  }
  // 必須列: 名前・権限・PID・参加日・アイコン
  for (const col of ["アイコン", "名前", "権限", "PID", "参加日", "在籍", "状態", "前回比"]) {
    assert.ok(js.includes('label: "' + col + '"'), "member table column: " + col);
  }
});

test("memberlab api routes expose name, joinedAt, pid, role and icon", () => {
  assert.match(server, /url\.pathname === "\/api\/memberlab\/members"/);
  assert.match(server, /url\.pathname === "\/api\/memberlab\/member"/);
  assert.match(server, /function memberIconOf\(m\)/);
  assert.match(server, /profileImageUrl/);
  assert.match(server, /joinedAt: Number\(m\.createdAt/);
  assert.match(server, /state: m\.squareMembershipState/);
});

test("memberIconOf picks full URLs, //, /path and obs hashes", () => {
  const s = server.indexOf("function memberIconOf(m) {");
  const e = server.indexOf("function toMemberDetail(m) {");
  const sctx = { normalizeRole: (r) => (typeof r === "number" ? r : 10) };
  vm.runInNewContext(server.slice(s, e) + "\n;globalThis.__icon = { memberIconOf };", sctx);
  const { memberIconOf } = sctx.__icon;
  const full = memberIconOf({ profileImageUrl: "https://obs.line-scdn.net/a.jpg" });
  assert.equal(full.url, "https://obs.line-scdn.net/a.jpg");
  assert.equal(full.raw, "https://obs.line-scdn.net/a.jpg");
  assert.equal(memberIconOf({ profileImageUrl: "//cdn.example/x.png" }).url, "https://cdn.example/x.png");
  assert.equal(memberIconOf({ profileImageUrl: "/abc" }).url, "https://profile.line-scdn.net/abc");
  assert.equal(memberIconOf({ profileImageObsHash: "0hXYZ" }).url, "https://obs.line-scdn.net/0hXYZ");
  const none = memberIconOf({});
  assert.equal(none.url, "");
  assert.equal(none.raw, "");
});

test("member helpers format role, state, initial, short pid", () => {
  assert.equal(memRoleLabel(1), "管理者");
  assert.equal(memRoleLabel(2), "副管理者");
  assert.equal(memRoleLabel(10), "メンバー");
  assert.equal(memStateLabel(2), "参加中");
  assert.equal(memStateLabel(null), "—");
  assert.equal(memInitial("あや"), "あ");
  assert.equal(memInitial("@taro"), "t");
  assert.equal(memInitial(""), "?");
  assert.equal(memShortPid("p1234567890abcdef"), "p1234567…cdef");
  assert.equal(memShortPid("p123"), "p123");
  assert.equal(memDays(0), "—");
});

test("memComputeDiff reports joined, left, renamed, role and icon changes", () => {
  const prev = {
    at: 1000,
    members: [
      { pid: "p1", name: "A", role: 10, iconUrl: "" },
      { pid: "p2", name: "B", role: 10, iconUrl: "https://x/b.png" },
      { pid: "p3", name: "C", role: 10, iconUrl: "" },
    ],
  };
  const now = [
    { pid: "p1", name: "A2", role: 1, iconUrl: "" },
    { pid: "p2", name: "B", role: 10, iconUrl: "" },
    { pid: "p4", name: "D", role: 10, iconUrl: "https://x/d.png" },
  ];
  const d = memComputeDiff(prev, now);
  assert.equal(d.beforeCount, 3);
  assert.deepEqual(Array.from(d.added, (x) => x.pid + ":" + x.name), ["p4:D"]);
  assert.deepEqual(Array.from(d.removed, (x) => x.pid + ":" + x.name), ["p3:C"]);
  assert.equal(d.changed.length, 2);
  const p1 = d.changed.find((c) => c.pid === "p1");
  assert.deepEqual(Array.from(p1.fields, (f) => f.key), ["名前", "権限"]);
  const p2 = d.changed.find((c) => c.pid === "p2");
  assert.deepEqual(Array.from(p2.fields, (f) => f.key), ["アイコン"]);
  assert.equal(memComputeDiff(null, now), null);
});

test("memberlab is wired into navigation, room tags and CLI", () => {
  assert.match(js, /if \(name === "memberlab"\) openMemberPanel\(\);/);
  assert.match(js, /for \(const id of \["metaRoomTag", "memRoomTag", "cliRoom"\]\)/);
  assert.match(js, /if \(cmd === "members" \|\| cmd === "users"\) return cliMembersCmd\(rest\);/);
  assert.match(js, /if \(cmd === "member"\) return cliMemberCmd\(rest\);/);
  assert.match(js, /\["members \[検索語\]", "メンバー一覧/);
  assert.match(js, /\["member <番号\|名前\|pid>", "メンバー1人の詳細/);
  assert.match(js, /const MEM_SNAP_PREFIX = "lt_memberlab_snap_";/);
});

test("memberlab styles cover avatars, badges, diff and detail", () => {
  assert.match(css, /\.mem-ico\.sm \{ width: 26px; height: 26px;/);
  assert.match(css, /\.mem-ico\.lg \{ width: 72px; height: 72px;/);
  assert.match(css, /\.mem-ico img \{[^}]*object-fit: cover;/);
  assert.match(css, /\.mem-badge\.added \{/);
  assert.match(css, /\.mem-badge\.removed \{/);
  assert.match(css, /\.mem-badge\.changed \{/);
  assert.match(css, /\.mem-detail \{[^}]*display: grid;/);
  assert.match(css, /\.mem-field \{ display: grid; grid-template-columns: 96px/);
});
