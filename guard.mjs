// OpenChat保護Bot：荒らしの判定と自動削除
// 誤って消した発言は元に戻せないので、迷う場面（役職や参加日が取れない等）では消さない。
import { createHash } from "node:crypto";
import { createCommands, findBotReplies, isShielded } from "./guardcmd.mjs";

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
const SENT_MAX = 500; // 覚えておく Bot の返信の数
const HISTORY_PAGES = 150;
const CLEAN_NOTE_MS = 5000;

const URL_RE = /https?:\/\/\S+|(?<![\w@.])(?:[a-z0-9-]+\.)+(?:com|net|org|jp|io|me|xyz|top|info|biz|cc|gg|ly|link|click|site|shop|online)(?![\w-])(?:\/\S*)?/i;

export const hasUrl = (text) => URL_RE.test(text.normalize("NFKC"));
const normalize = (text) => text.normalize("NFKC").replace(/[\u200b-\u200f\u2060\ufeff]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const hash = (text) => createHash("sha256").update(text).digest("base64url");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
// room は { chatMid, name, rules, perms, paused }。コマンドで書き換えたら onChange() を呼ぶ。
export function startGuard({ client, chat, room, myPid, carry, passUntil, getMember, onStop, onChange }) {
  const { chatMid, name, rules, perms } = room;
  const ac = new AbortController();
  const judge = createJudge(rules);
  const members = new Map();
  const queued = new Set();
  const queue = [];
  const errors = [];
  let working = false;
  let fails = 0;

  const guard = { chatMid, name, rules, startedAt: carry?.startedAt ?? Date.now(), status: "running", stopReason: "", checked: carry?.checked ?? 0, deleted: carry?.deleted ?? 0, failed: carry?.failed ?? 0, lastAt: 0, replyError: "", log: carry?.log ?? [], stop };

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
      if (room.paused) {
        queue.length = 0;
        break;
      }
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

  async function reply(messageId, text) {
    try {
      const r = await client.base.square.sendMessage({ squareChatMid: chatMid, relatedMessageId: messageId, text });
      guard.replyError = "";
      const id = String(r?.createdSquareMessage?.message?.id ?? "");
      if (id) {
        room.sent = [...(room.sent ?? []), id].slice(-SENT_MAX);
        onChange?.();
      }
      return id;
    } catch {
      guard.replyError = "コマンドに返信できませんでした。この部屋で発言できるか確認してください";
      return "";
    }
  }

  // LINE が返す範囲の履歴を読む（古いものは取得できないことがある）
  async function readHistory() {
    const messages = [];
    const gone = new Set();
    let syncToken;
    for (let page = 0; page < HISTORY_PAGES && guard.status === "running"; page++) {
      const r = await client.base.square.fetchSquareChatEvents({ squareChatMid: chatMid, syncToken });
      const events = Array.isArray(r?.events) ? r.events : [];
      for (const { payload } of events) {
        const removed = payload?.notifiedDestroyMessage?.messageId;
        if (removed) gone.add(String(removed));
        const m = (payload?.sendMessage ?? payload?.receiveMessage)?.squareMessage?.message;
        if (!m?.id) continue;
        const from = String(m.from ?? m._from ?? "");
        messages.push({
          id: String(m.id),
          mine: !!from && (from === myPid || from === client.base.profile?.mid),
          text: typeof m.text === "string" ? m.text : "",
          metadata: m.contentMetadata,
          replyTo: m.relatedMessageId ? String(m.relatedMessageId) : "",
        });
      }
      if (!events.length || !r.syncToken || r.syncToken === syncToken) break;
      syncToken = r.syncToken;
    }
    return { messages, gone };
  }
  const removeOwn = (messageId) => client.base.square.destroyMessage({ squareChatMid: chatMid, messageId });
  let cleaning = false;
  // $logset：Bot の返信を全部消す。結果のお知らせも、少ししたら消す
  async function cleanReplies({ id: commandId }) {
    if (cleaning) return;
    cleaning = true;
    let ok = 0;
    let streak = 0;
    let unread = false;
    try {
      const tracked = room.sent ?? [];
      const ids = new Set(tracked);
      try {
        const { messages, gone } = await readHistory();
        for (const id of findBotReplies(messages)) ids.add(id);
        for (const id of gone) ids.delete(id);
      } catch {
        unread = true;
      }
      const done = new Set(tracked.filter((id) => !ids.has(id)));
      for (const id of ids) {
        if (guard.status !== "running" || streak >= MAX_FAILS) break;
        try {
          await removeOwn(id);
          done.add(id);
          ok++;
          streak = 0;
        } catch {
          streak++;
        }
        await sleep(DELETE_GAP_MS);
      }
      const left = ids.size - ok;
      room.sent = (room.sent ?? []).filter((id) => !done.has(id));
      onChange?.();
      if (guard.status !== "running") return;
      const note = await reply(commandId, [
        left ? `⚠️ Bot の返信を${ok}件消しました。${left}件は消せませんでした` : ok ? `🧹 Bot の返信を${ok}件消しました` : "🧹 消す返信はありませんでした",
        unread && "過去の履歴を読めなかったため、記録のある返信だけが対象です",
      ].filter(Boolean).join("\n"));
      if (!note) return;
      await sleep(CLEAN_NOTE_MS);
      await removeOwn(note);
      room.sent = room.sent.filter((id) => id !== note);
      onChange?.();
    } catch { /* お知らせを消せなくても、次の $logset で消える */ } finally {
      cleaning = false;
    }
  }

  const command = createCommands({
    room,
    guard,
    myPid,
    launchedAt: Date.now(),
    getMember,
    onChange: () => onChange?.(),
    reply,
    cleanReplies,
  });

  async function onMessage(msg) {
    const m = msg.raw?.message;
    let from = String(msg.from?.id ?? m?.from ?? m?._from ?? "");
    if (from && from === client.base.profile?.mid) from = myPid; // 自分の発言が、部屋での ID ではなくアカウントの ID で届いた場合
    if (guard.status !== "running" || !m?.id || !from || !passOk()) return;
    guard.lastAt = Date.now();
    const text = typeof m.text === "string" ? m.text : "";
    const threadMid = msg.raw?.threadInfo?.threadMid ?? m.threadMid;
    if (!threadMid) command({ id: String(m.id), from, text, metadata: m.contentMetadata }).catch(() => {});
    if (from === myPid || room.paused) return;
    guard.checked++;
    const hit = judge({ id: String(m.id), from, text, threadMid, at: Date.now() });
    if (!hit) return;

    if (isShielded(perms, from)) return;
    const author = await member(from);
    if (author.role !== 10) return; // 管理者・副管理者の発言は消さない
    if (hit.newOnly && !(author.joinedAt > 0 && Date.now() - author.joinedAt < NEW_MEMBER_MS)) return;
    let entry = null;
    for (const item of hit.targets) {
      if (queued.has(item.id) || item.from === myPid || isShielded(perms, item.from)) continue;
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
