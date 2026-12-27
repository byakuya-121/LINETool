// OpenChat保護Bot：荒らしの判定と自動削除
// 誤って消した発言は元に戻せないので、迷う場面（役職や参加日が取れない等）では消さない。
import { createHash } from "node:crypto";

export const GUARD_RULES = { flood: true, repeat: true, newLink: true, allLinks: false };

const FLOOD_COUNT = 7;
const FLOOD_MS = 10 * 1000;
const REPEAT_COUNT = 3;
const REPEAT_MS = 2 * 60 * 1000;
const REPEAT_MIN_LEN = 6;
const RAID_PEOPLE = 3; // 何人かで同じ長文を貼る荒らし。短い文だとあいさつを巻き込むので長文だけ見る
const RAID_MIN_LEN = 20;
const NEW_MEMBER_MS = 24 * 60 * 60 * 1000;
const KEEP_MS = Math.max(FLOOD_MS, REPEAT_MS);
const MEMBER_CACHE_MS = 10 * 60 * 1000;
const DELETE_GAP_MS = 250;
const MAX_FAILS = 5;
const LOG_MAX = 50;
const PING_COMMAND = "$起動"; // 動いているかの確認。自分と管理者・副管理者が送ったときだけリプライする
const PING_GAP_MS = 30 * 1000;

const URL_RE = /https?:\/\/\S+|(?<![\w@.])(?:[a-z0-9-]+\.)+(?:com|net|org|jp|io|me|xyz|top|info|biz|cc|gg|ly|link|click|site|shop|online)(?![\w-])(?:\/\S*)?/i;

export const hasUrl = (text) => URL_RE.test(text.normalize("NFKC"));
const normalize = (text) => text.normalize("NFKC").replace(/[\u200b-\u200f\u2060\ufeff]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const hash = (text) => createHash("sha256").update(text).digest("base64url");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const clockJst = (ms) => new Date(ms).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const pingText = (chatMid, launchedAt) => `[*]Byakuya Bot Tool起動開始\n👾保護指定エリア[${chatMid}]\n起動時刻[${clockJst(launchedAt)}]`;

// 1部屋ぶんの判定。発言の本文は持たず、同じ文かどうかを調べるハッシュだけを数分間だけ持つ。
export function createJudge(rules) {
  const byUser = new Map();
  const byText = new Map();
  let seen = 0;

  function push(map, key, item, now) {
    const list = (map.get(key) ?? []).filter((x) => now - x.at <= KEEP_MS).slice(-100);
    list.push(item);
    map.set(key, list);
    return list;
  }
  function sweep(now) {
    for (const map of [byUser, byText]) {
      for (const [k, list] of map) if (now - list[list.length - 1].at > KEEP_MS) map.delete(k);
    }
  }

  // { rule, reason, targets } か null。targets は消す候補（今回の発言と、その前の仲間）
  return function judge({ id, from, text = "", threadMid, at }) {
    if (++seen % 200 === 0) sweep(at);
    const item = { id, from, threadMid, at };
    const mine = push(byUser, from, item, at);
    const norm = normalize(text);
    const same = norm.length >= REPEAT_MIN_LEN ? push(byText, hash(norm), item, at) : [];

    if (rules.flood) {
      const burst = mine.filter((x) => at - x.at <= FLOOD_MS);
      if (burst.length >= FLOOD_COUNT) return { rule: "flood", reason: `連投（${FLOOD_MS / 1000}秒で${burst.length}件）`, targets: burst };
    }
    if (rules.repeat) {
      const own = same.filter((x) => x.from === from && at - x.at <= REPEAT_MS);
      if (own.length >= REPEAT_COUNT) return { rule: "repeat", reason: `同じ文の繰り返し（${own.length}回）`, targets: own };
      const people = new Set(same.map((x) => x.from)).size;
      if (people >= RAID_PEOPLE && norm.length >= RAID_MIN_LEN) {
        return { rule: "repeat", reason: `同じ長文を${people}人が投稿`, targets: [...same] };
      }
    }
    if ((rules.allLinks || rules.newLink) && hasUrl(text)) {
      return rules.allLinks
        ? { rule: "allLinks", reason: "リンクの投稿", targets: [item] }
        : { rule: "newLink", reason: "参加24時間以内のリンク投稿", targets: [item], newOnly: true };
    }
    return null;
  };
}

// carry は再開前の記録（件数などを引き継ぐ）。onStop(guard, retry) の retry は、つなぎ直せば続けられる止まり方かどうか。
// 1部屋の保護を始める。getMember(pid) は { name, role, joinedAt } を返す（role: 1=管理者 2=副管理者 10=メンバー）。
export function startGuard({ client, chat, chatMid, name, myPid, rules, carry, passUntil, getMember, onStop }) {
  const ac = new AbortController();
  const judge = createJudge(rules);
  const members = new Map();
  const queued = new Set();
  const queue = [];
  const errors = [];
  let working = false;
  let fails = 0;
  let lastPing = 0;
  const launchedAt = Date.now();

  const guard = { chatMid, name, rules, startedAt: carry?.startedAt ?? Date.now(), status: "running", stopReason: "", checked: carry?.checked ?? 0, deleted: carry?.deleted ?? 0, failed: carry?.failed ?? 0, pingError: "", log: carry?.log ?? [], stop };

  function stop(reason = "", retry = false) {
    if (guard.status !== "running") return;
    guard.status = "stopped";
    guard.stopReason = reason;
    queue.length = 0;
    clearInterval(timer);
    ac.abort();
    onStop?.(guard, retry);
  }
  const passOk = () => {
    if (passUntil() > Date.now()) return true;
    stop("期間パスの期限が切れました");
    return false;
  };
  const timer = setInterval(passOk, 30 * 1000);
  timer.unref();

  async function member(pid) {
    const hit = members.get(pid);
    if (hit && Date.now() - hit.at < MEMBER_CACHE_MS) return hit.m;
    const m = await getMember(pid);
    if (members.size > 2000) members.clear();
    members.set(pid, { m, at: Date.now() });
    return m;
  }

  function addLog(pid, who, hit, text) {
    const last = guard.log.find((e) => e.pid === pid && e.rule === hit.rule);
    if (last && Date.now() - last.at < 60 * 1000) {
      last.at = Date.now();
      last.reason = hit.reason;
      return last;
    }
    const entry = { at: Date.now(), pid, name: who.name, rule: hit.rule, reason: hit.reason, text: text.replace(/\s+/g, " ").slice(0, 40), deleted: 0, failed: 0 };
    guard.log.unshift(entry);
    guard.log.length = Math.min(guard.log.length, LOG_MAX);
    return entry;
  }

  async function drain() {
    if (working) return;
    working = true;
    while (queue.length && guard.status === "running" && passOk()) {
      const { item, entry } = queue.shift();
      const args = { squareChatMid: chatMid, messageId: item.id };
      try {
        await client.base.square.destroyMessage(item.threadMid ? { ...args, threadMid: item.threadMid } : args);
        guard.deleted++;
        entry.deleted++;
        fails = 0;
      } catch {
        guard.failed++;
        entry.failed++;
        if (++fails >= MAX_FAILS) stop("発言を続けて削除できませんでした。副管理者以上の権限があるか確認してください");
      }
      await sleep(DELETE_GAP_MS);
    }
    working = false;
  }

  async function replyPing(messageId, from) {
    if (Date.now() - lastPing < PING_GAP_MS) return;
    if (from !== myPid && ![1, 2].includes((await member(from)).role)) return;
    if (guard.status !== "running" || Date.now() - lastPing < PING_GAP_MS) return; // 役職の確認を待つ間に変わった場合
    lastPing = Date.now();
    try {
      await client.base.square.sendMessage({ squareChatMid: chatMid, relatedMessageId: messageId, text: pingText(chatMid, launchedAt) });
      guard.pingError = "";
    } catch {
      guard.pingError = `${PING_COMMAND} に返信できませんでした。この部屋で発言できるか確認してください`;
    }
  }

  async function onMessage(msg) {
    const m = msg.raw?.message;
    const from = String(msg.from?.id ?? m?.from ?? m?._from ?? "");
    if (guard.status !== "running" || !m?.id || !from || !passOk()) return;
    const text = typeof m.text === "string" ? m.text : "";
    const threadMid = msg.raw?.threadInfo?.threadMid ?? m.threadMid;
    if (!threadMid && text.normalize("NFKC").trim() === PING_COMMAND) replyPing(String(m.id), from).catch(() => {});
    if (from === myPid) return;
    guard.checked++;
    const hit = judge({ id: String(m.id), from, text, threadMid, at: Date.now() });
    if (!hit) return;

    const author = await member(from);
    if (author.role !== 10) return; // 管理者・副管理者の発言は消さない
    if (hit.newOnly && !(author.joinedAt > 0 && Date.now() - author.joinedAt < NEW_MEMBER_MS)) return;
    let entry = null;
    for (const item of hit.targets) {
      if (queued.has(item.id) || item.from === myPid) continue;
      if (item.from !== from && (await member(item.from)).role !== 10) continue;
      if (queued.has(item.id)) continue; // 上の確認を待つ間に、別の発言の処理が入れた場合
      if (queued.size > 5000) queued.clear();
      queued.add(item.id);
      entry ??= addLog(from, author, hit, text);
      queue.push({ item, entry });
    }
    if (entry) drain();
  }

  chat.on("message", (msg) => { onMessage(msg).catch(() => {}); });
  chat.listen({
    signal: ac.signal,
    onError: () => { // ライブラリは失敗しても無限に再接続するので、1分続いたら止めて知らせる
      const now = Date.now();
      errors.push(now);
      while (now - errors[0] > 60 * 1000) errors.shift();
      if (errors.length >= 15) stop("LINE との接続が切れました", true);
    },
  }).then(() => stop("LINE との接続が終了しました", true), () => stop("部屋の発言を受け取れませんでした", true));

  return guard;
}
