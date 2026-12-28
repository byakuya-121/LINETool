// 参加中のオープンチャット一覧。
// ライブラリの fetchJoinedSquareChats は最初の200件の記録しか読まず、参加数が多いと
// 新しく入った部屋が漏れる。ここでは続きを最後まで読み、2通りの取り方を合わせる。
const MAX_PAGES = 60;

async function fromList(square, out) {
  let continuationToken;
  for (let i = 0; i < MAX_PAGES; i++) {
    const r = await square.getJoinedSquareChats({ request: { limit: 100, continuationToken } });
    for (const chat of r?.chats ?? []) if (chat?.squareChatMid) out.set(chat.squareChatMid, chat);
    const next = r?.continuationToken;
    if (!next || next === continuationToken) return true;
    continuationToken = next;
  }
  return false;
}

async function fromEvents(square, out) {
  const me = new Map(); // 部屋ごとの自分の ID。自分が抜けた記録を見分ける
  let syncToken;
  let continuationToken;
  for (let i = 0; i < MAX_PAGES; i++) {
    const r = await square.fetchMyEvents({ limit: 200, syncToken, continuationToken });
    const events = r?.events ?? [];
    for (const { payload: p } of events) {
      const joined = p?.notifiedCreateSquareChatMember;
      if (joined?.chat?.squareChatMid) {
        const mid = joined.chat.squareChatMid;
        out.set(mid, joined.chat);
        me.set(mid, joined.chatMember?.squareMemberMid);
      }
      const left = p?.notifiedLeaveSquareChat;
      if (left?.squareMemberMid && left.squareMemberMid === me.get(left.squareChatMid)) out.delete(left.squareChatMid);
      const kicked = p?.notifiedKickoutFromSquare;
      if (kicked?.kickees?.some((k) => k?.squareMemberMid && k.squareMemberMid === me.get(kicked.squareChatMid))) out.delete(kicked.squareChatMid);
      out.delete(p?.notifiedDeleteSquareChat?.squareChat?.squareChatMid);
      out.delete(p?.notifiedShutdownSquare?.squareChatMid);
    }
    const moved = (r?.syncToken && r.syncToken !== syncToken) || (r?.continuationToken && r.continuationToken !== continuationToken);
    if (!events.length || !moved) return true;
    syncToken = r.syncToken ?? syncToken;
    continuationToken = r.continuationToken;
  }
  return false;
}

// { chats: [{ raw }], partial }。partial は、どちらの取り方も途中で終わったとき true
export async function fetchJoined(client) {
  const { square } = client.base;
  const events = new Map();
  const list = new Map();
  const results = await Promise.allSettled([fromEvents(square, events), fromList(square, list)]);
  const all = new Map([...events, ...list]);
  if (!all.size && results.every((r) => r.status === "rejected")) throw results[0].reason;
  return {
    chats: [...all.values()].map((raw) => ({ raw })),
    partial: !results.some((r) => r.status === "fulfilled" && r.value),
  };
}

// 部屋が多くても LINE に一度に送りすぎないよう、同時に size 件ずつ進める
export async function mapPool(items, size, fn) {
  const out = new Array(items.length);
  let at = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (at < items.length) {
      const i = at++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}
