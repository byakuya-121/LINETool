// OpenChat保護Bot の権限と $ コマンド。権限は部屋ごと。
// Root は Bot 本人（保護に使っているアカウント）だけで、配ったり外したりはできない。LINE の管理者・副管理者にも自動では権限を付けない。
// 強制退会や全消しのような被害の大きい操作は、権限を悪用されたときのためコマンドに入れない。

const RULE_LABELS = { flood: "連投", repeat: "同じ文", newLink: "新人のリンク", allLinks: "全員のリンク" };
export const GRANTABLE = ["状態", "記録", "停止", "設定", "一覧"]; // 個別権限・TMP で渡せるもの。「停止」は $再開 も含む
const HIGH_CMDS = [...GRANTABLE, "tmp", "解除"];
const TMP_DEFAULT = ["状態", "記録"];
const TMP_MAX_MS = 24 * 60 * 60 * 1000;
const PERMS_MAX = 100;
const PING_GAP_MS = 30 * 1000;
const RATE_MAX = 10; // 1分あたりの返信数。連打で Bot に大量に発言させない
const RATE_MS = 60 * 1000;

const NAMES = {
  起動: "起動", 状態: "状態", 記録: "記録", 停止: "停止", 再開: "再開", 設定: "設定", 権限一覧: "一覧", 一覧: "一覧",
  権限: "権限", tmp: "tmp", ホワイト: "ホワイト", 禁止: "禁止", 解除: "解除", ヘルプ: "ヘルプ", help: "ヘルプ", logset: "logset",
};
const PING_HEAD = "[*]Byakuya Bot Tool起動開始\n👾保護指定エリア[";
const USAGE = {
  起動: "$起動",
  状態: "$状態",
  記録: "$記録",
  停止: "$停止 ／ $再開",
  設定: "$設定 連投 オン（またはオフ）",
  一覧: "$権限一覧",
  権限: "$権限 @名前 最高\n$権限 @名前 個別 状態,記録",
  tmp: "$TMP @名前 30分 状態,停止",
  ホワイト: "$ホワイト @名前",
  禁止: "$禁止 @名前",
  解除: "$解除 @名前",
  logset: "$logset（Bot の返信を全部消す）",
};

const clockJst = (ms) => new Date(ms).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const shortJst = (ms) => new Date(ms).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
const oneLine = (s) => String(s).replace(/\s+/g, " ").trim().slice(0, 30);

const tmpActive = (p, now = Date.now()) => !!p?.tmp && p.tmp.until > now;
const isEmpty = (p) => !p.role && !p.tmp && !p.white && !p.ban;

// 画面と一覧に出す形。期限の切れた TMP は出さない
export function listPerms(perms) {
  return [...perms].filter(([, p]) => p.role || tmpActive(p) || p.white || p.ban).map(([pid, p]) => ({
    pid,
    name: p.name,
    role: p.role ?? "",
    cmds: p.role === "custom" ? p.cmds : [],
    tmp: tmpActive(p) ? p.tmp : null,
    white: !!p.white,
    ban: !!p.ban,
    by: p.by,
    at: p.at,
  }));
}
// 発言を消さない人：ホワイトと、副官レベルの最高権限
export const isShielded = (perms, pid) => {
  const p = perms.get(pid);
  return !!p && (!!p.white || (p.role === "high" && !p.ban));
};

function describe(p) {
  return [
    p.ban && "⛔ コマンド禁止",
    p.role === "high" && "🔱 最高権限",
    p.role === "custom" && `🎫 個別（${p.cmds.join("・")}）`,
    p.tmp && `⏳ TMP（${p.tmp.cmds.join("・")}）${shortJst(p.tmp.until)}まで`,
    p.white && "🤍 ホワイト",
  ].filter(Boolean).join(" ／ ");
}

// メンションの部分を取り除いた文と、メンションされた人の ID。名前に空白が入っていても区切りを間違えない
export function parseCommand(text, metadata) {
  let list = [];
  try { list = JSON.parse(metadata?.MENTION ?? "{}").MENTIONEES ?? []; } catch { /* 壊れていたらメンションなしとして扱う */ }
  if (!Array.isArray(list)) list = [];
  let rest = text;
  for (const { S, E } of [...list].sort((a, b) => Number(b.S) - Number(a.S))) rest = `${rest.slice(0, Number(S))} ${rest.slice(Number(E))}`;
  const [head = "", ...args] = rest.normalize("NFKC").trim().split(/[\s,、]+/).filter(Boolean);
  if (!head.startsWith("$")) return null;
  const key = head.slice(1).toLowerCase();
  if (!Object.hasOwn(NAMES, key)) return null;
  return { name: NAMES[key], args, targets: [...new Set(list.map((m) => String(m.M ?? "")).filter(Boolean))], all: list.some((m) => m.A) };
}

function parseMinutes(s) {
  const m = /^(\d{1,4})(分|時間)$/.exec(s ?? "");
  return m ? Number(m[1]) * (m[2] === "分" ? 60 : 3600) * 1000 : 0;
}

// 部屋の履歴から Bot の返信を選ぶ。手で打った発言を巻き込まないよう、$ コマンドへのリプライと、起動の文だけを Bot の返信とみなす。
// messages は { id, mine, text, metadata, replyTo } の並び
export function findBotReplies(messages) {
  const commands = new Set(messages.filter((m) => parseCommand(m.text, m.metadata)).map((m) => m.id));
  return messages.filter((m) => m.mine && !commands.has(m.id) && m.replyTo && (commands.has(m.replyTo) || m.text.startsWith(PING_HEAD))).map((m) => m.id);
}

// room は { chatMid, rules, perms: Map, paused }。書き換えたら onChange() を呼ぶ
export function createCommands({ room, guard, myPid, launchedAt, getMember, reply, cleanReplies, onChange }) {
  const { perms, rules } = room;
  const replies = [];
  let lastPing = 0;

  // { root, high, cmds }。何も使えない人は null
  function access(pid) {
    if (pid === myPid) return { root: true, cmds: Object.keys(USAGE) };
    const p = perms.get(pid);
    if (!p || p.ban) return null;
    if (p.role === "high") return { high: true, cmds: HIGH_CMDS };
    const cmds = GRANTABLE.filter((c) => (p.role === "custom" && p.cmds.includes(c)) || (tmpActive(p) && p.tmp.cmds.includes(c)));
    return cmds.length ? { cmds } : null;
  }
  function pickCmds(words) {
    const bad = words.filter((w) => !GRANTABLE.includes(w));
    if (bad.length) throw new Error(`渡せないコマンドです：${oneLine(bad.join("・"))}\n渡せるもの：${GRANTABLE.join("・")}`);
    return GRANTABLE.filter((c) => words.includes(c));
  }
  async function target({ targets, all }, usage) {
    if (all || targets.length !== 1) throw new Error(`相手を1人だけ @ でメンションしてください\n例：${usage}`);
    const [pid] = targets;
    if (pid === myPid) throw new Error("Root（Bot 本人）の権限は変えられません");
    const known = perms.get(pid);
    const name = await getMember(pid).then((m) => m.name, () => known?.name);
    if (!name) throw new Error("その人の情報を確認できませんでした");
    return { pid, name: oneLine(name) };
  }
  function edit({ pid, name }, by, change) {
    for (const [k, p] of perms) { // 期限の切れた TMP を片づける
      if (p.tmp && !tmpActive(p)) p.tmp = null;
      if (isEmpty(p)) perms.delete(k);
    }
    if (!perms.has(pid) && perms.size >= PERMS_MAX) throw new Error(`権限を付けられるのは、1部屋${PERMS_MAX}人までです`);
    const p = { ...perms.get(pid), ...change, name, by, at: Date.now() };
    if (isEmpty(p)) perms.delete(pid);
    else perms.set(pid, p);
    onChange();
    return p;
  }

  const run = {
    起動: () => `${PING_HEAD}${room.chatMid}]\n起動時刻[${clockJst(launchedAt)}]`,
    状態: () => [
      room.paused ? "⏸ 保護を一時停止中" : "🛡️ 保護中",
      `対象：${Object.keys(RULE_LABELS).filter((k) => rules[k]).map((k) => RULE_LABELS[k]).join("・")}`,
      `確認 ${guard.checked}件 ／ 削除 ${guard.deleted}件${guard.failed ? ` ／ 失敗 ${guard.failed}件` : ""}`,
    ].join("\n"),
    記録: () => (guard.log.length
      ? `📋 最近の削除\n${guard.log.slice(0, 5).map((e) => `${shortJst(e.at)} ${oneLine(e.name)}：${e.reason}・${e.deleted}件`).join("\n")}`
      : "📋 まだ削除した発言はありません"),
    停止() {
      if (room.paused) return "⏸ すでに一時停止中です";
      room.paused = true;
      onChange();
      return "⏸ 保護を一時停止しました\n戻すには $再開";
    },
    再開() {
      if (!room.paused) return "🛡️ すでに保護中です";
      room.paused = false;
      onChange();
      return "🛡️ 保護を再開しました";
    },
    設定({ args }) {
      const [label, value] = args;
      const rule = Object.keys(RULE_LABELS).find((k) => RULE_LABELS[k] === label);
      const on = { オン: true, on: true, オフ: false, off: false }[value?.toLowerCase()];
      if (!rule || on === undefined) throw new Error(`使い方：${USAGE.設定}\n対象：${Object.values(RULE_LABELS).join("・")}`);
      if (!Object.entries(rules).some(([k, v]) => (k === rule ? on : v))) throw new Error("消す対象は1つ以上必要です。全部止めるなら $停止 を使ってください");
      rules[rule] = on;
      onChange();
      return `⚙️ ${label}を${on ? "オン" : "オフ"}にしました`;
    },
    一覧() {
      const list = listPerms(perms);
      const lines = list.slice(0, 20).map((p) => `${p.name}：${describe(p)}`);
      return `👑 Root：Bot 本人\n${lines.join("\n") || "ほかに権限のある人はいません"}${list.length > 20 ? `\nほか${list.length - 20}人` : ""}`;
    },
    async 権限(cmd, by) {
      const [kind, ...words] = cmd.args;
      if (kind !== "最高" && kind !== "個別") throw new Error(`使い方：\n${USAGE.権限}`);
      const cmds = kind === "個別" ? pickCmds(words) : [];
      if (kind === "個別" && !cmds.length) throw new Error(`使えるコマンドを選んでください：${GRANTABLE.join("・")}`);
      const who = await target(cmd, "$権限 @名前 最高");
      return `✅ ${who.name}\n${describe(edit(who, by, { role: kind === "最高" ? "high" : "custom", cmds }))}`;
    },
    async tmp(cmd, by, me) {
      const [time, ...words] = cmd.args;
      const ms = parseMinutes(time);
      if (!ms || ms > TMP_MAX_MS) throw new Error(`時間は1分〜24時間で指定してください\n例：${USAGE.tmp}`);
      const cmds = words.length ? pickCmds(words) : TMP_DEFAULT;
      const who = await target(cmd, USAGE.tmp);
      if (!me.root && perms.get(who.pid)?.role === "high") throw new Error("自分と同じ権限の人は変えられません");
      return `✅ ${who.name}\n${describe(edit(who, by, { tmp: { cmds, until: Date.now() + ms } }))}`;
    },
    async ホワイト(cmd, by) {
      const who = await target(cmd, USAGE.ホワイト);
      edit(who, by, { white: true });
      return `🤍 ${who.name} の発言は、消さないようにしました`;
    },
    async 禁止(cmd, by) {
      const who = await target(cmd, USAGE.禁止);
      edit(who, by, { ban: true });
      return `⛔ ${who.name} は、コマンドを使えないようにしました`;
    },
    async 解除(cmd, by, me) {
      const who = await target(cmd, USAGE.解除);
      const p = perms.get(who.pid);
      if (me.root) {
        if (!p) return `${who.name} に付いている権限はありません`;
        edit(who, by, { role: null, cmds: [], tmp: null, white: false, ban: false });
        return `✅ ${who.name} の権限をすべて外しました`;
      }
      if (p?.role === "high") throw new Error("自分と同じ権限の人は変えられません");
      if (!tmpActive(p)) throw new Error("最高権限で外せるのは TMP 権限だけです");
      edit(who, by, { tmp: null });
      return `✅ ${who.name} の TMP 権限を外しました`;
    },
    logset: cleanReplies,
    ヘルプ: (cmd, by, me) => `👾 使えるコマンド\n${Object.keys(USAGE).filter((c) => me.cmds.includes(c)).map((c) => USAGE[c]).join("\n")}`,
  };

  // コマンドとして扱ったら true。権限のない人には何も返さない（反応させて遊ばれないようにする）
  return async function handle({ id, from, text, metadata }) {
    const cmd = parseCommand(text, metadata);
    if (!cmd) return false;
    const me = access(from);
    if (!me || (cmd.name !== "ヘルプ" && !me.cmds.includes(cmd.name === "再開" ? "停止" : cmd.name))) return false;
    if (cmd.name === "起動" && (cmd.args.length || cmd.targets.length)) return false;
    const now = Date.now();
    while (replies.length && now - replies[0] > RATE_MS) replies.shift();
    // Root は回数に含めない。ほかの人に連打されても、Root が $禁止 で止められるようにする
    if ((!me.root && replies.length >= RATE_MAX) || (cmd.name === "起動" && now - lastPing < PING_GAP_MS)) return true;
    if (!me.root) replies.push(now);
    if (cmd.name === "起動") lastPing = now;
    let answer;
    try {
      const by = me.root ? "Root" : perms.get(from).name;
      answer = await run[cmd.name]({ ...cmd, id }, by, me);
    } catch (e) {
      answer = `⚠️ ${e.message}`;
    }
    if (answer) await reply(id, answer);
    return true;
  };
}
