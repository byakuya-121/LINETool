import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync, gzipSync, inflateSync, inflateRawSync } from "node:zlib";
import vm from "node:vm";

const src = readFileSync(new URL("../server.mjs", import.meta.url), "utf8");
const start = src.indexOf("const META_VALUE_MAX = 4000;");
const end = src.indexOf("function collectSentIds(result) {");
assert.ok(start > 0 && end > start, "metadata helper block must exist in server.mjs");
const ctx = { Buffer, gunzipSync, inflateSync, inflateRawSync, console };
vm.runInNewContext(src.slice(start, end) + "\n;globalThis.__meta = { decodeMetaValue, computeMetaStats, diffMetaValues, buildMetaInput };", ctx);
const plain = (v) => JSON.parse(JSON.stringify(v));
const { decodeMetaValue, computeMetaStats, diffMetaValues, buildMetaInput } = ctx.__meta;

test("decodeMetaValue: plain / json / urlencoded", () => {
  assert.deepEqual({ kind: decodeMetaValue("hello").kind, parsed: decodeMetaValue("hello").parsed }, { kind: "text", parsed: null });
  assert.equal(decodeMetaValue('{"a":1}').kind, "json");
  assert.deepEqual(plain(decodeMetaValue('{"a":1}').parsed), { a: 1 });
  const enc = encodeURIComponent('{"MENTIONEES":[]}');
  assert.equal(decodeMetaValue(enc).kind, "urlencoded-json");
  assert.deepEqual(plain(decodeMetaValue(enc).parsed), { MENTIONEES: [] });
  assert.equal(decodeMetaValue("hello%20world").kind, "urlencoded-text");
});

test("decodeMetaValue: base64 / hex / gzip and recursive chains", () => {
  const j = '{"k":"v"}';
  assert.equal(decodeMetaValue(Buffer.from(j).toString("base64")).kind, "base64-json");
  assert.equal(decodeMetaValue(Buffer.from(j).toString("hex")).kind, "hex-json");
  const gz = gzipSync(Buffer.from(j)).toString("base64");
  const d = decodeMetaValue(gz);
  assert.equal(d.kind, "base64-gzip-json");
  assert.deepEqual(plain(d.parsed), { k: "v" });
  const twice = Buffer.from(Buffer.from(j).toString("base64")).toString("base64");
  const d2 = decodeMetaValue(twice);
  assert.equal(d2.kind, "base64-base64-json");
  assert.deepEqual(plain(d2.parsed), { k: "v" });
  assert.equal(decodeMetaValue(Buffer.from("plain text here").toString("base64")).kind, "base64-text");
  assert.ok(decodeMetaValue(gz).layers.includes("gzip"));
});

test("computeMetaStats: key table, mentions, unknown keys", () => {
  const messages = [
    {
      id: "1", from: "u1", mine: true, contentType: 1, text: "@All hi",
      metadata: [
        { key: "MENTION", raw: JSON.stringify({ MENTIONEES: [{ S: "0", E: "4", A: "1" }] }), parsed: { MENTIONEES: [{ S: "0", E: "4", A: "1" }] }, kind: "json" },
        { key: "SQUARECHAT_POLL", raw: "abc", parsed: null, kind: "text" },
      ],
    },
    {
      id: "2", from: "u2", mine: false, contentType: 0, text: "\u200bhi @a @a",
      metadata: [
        { key: "MENTION", raw: JSON.stringify({ MENTIONEES: [{ S: "0", E: "1", M: "p1" }, { S: "5", E: "7", M: "p1" }, { S: "8", E: "99", M: "p2" }] }), parsed: { MENTIONEES: [{ S: "0", E: "1", M: "p1" }, { S: "5", E: "7", M: "p1" }, { S: "8", E: "99", M: "p2" }] }, kind: "json" },
      ],
    },
  ];
  const st = computeMetaStats(messages);
  assert.equal(st.keys.MENTION.count, 2);
  assert.deepEqual(plain(st.keys.MENTION.senders).sort(), ["自分", "u2"].sort());
  assert.deepEqual(plain(st.keys.MENTION.contentTypes).sort(), ["0", "1"]);
  assert.equal(st.mention.entries, 4);
  assert.equal(st.mention.allFlag, 1);
  assert.equal(st.mention.invisible, 1);
  assert.equal(st.mention.dupPid, 1);
  assert.equal(st.mention.outOfRange, 1);
  assert.equal(st.mention.uniquePids, 2);
  assert.equal(st.mention.withPid, 3);
  assert.equal(st.unknown.length, 1);
  assert.equal(st.unknown[0].key, "SQUARECHAT_POLL");
  assert.equal(st.keys.MENTION.minLen, 42);
  assert.equal(st.keys.MENTION.maxLen, 98);
  assert.equal(st.keys.MENTION.top.length, 2);
});

test("diffMetaValues: survived / dropped / added / changed", () => {
  const before = { A: "1", B: "x", C: "old" };
  const echo = { metadata: [
    { key: "A", raw: "1" },
    { key: "C", raw: "new" },
    { key: "D", raw: "extra" },
  ] };
  const d = diffMetaValues(before, echo);
  assert.deepEqual(plain(d.survived), ["A"]);
  assert.deepEqual(plain(d.dropped), ["B"]);
  assert.deepEqual(plain(d.added), ["D"]);
  assert.deepEqual(plain(d.changed), [{ key: "C", before: "old", after: "new" }]);
  assert.equal(d.echo, true);
  const empty = diffMetaValues({ A: "1" }, null);
  assert.deepEqual(plain(empty.dropped), ["A"]);
  assert.equal(empty.echo, false);
});

test("buildMetaInput validates limits", () => {
  assert.equal(buildMetaInput({ K: "v" }).contentMetadata.K, "v");
  assert.ok(buildMetaInput({ K: "x".repeat(4001) }).error);
  assert.ok(buildMetaInput("nope").error);
  assert.equal(buildMetaInput({ N: 5 }).contentMetadata.N, "5");
});
