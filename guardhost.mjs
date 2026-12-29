// OpenChat保護Bot を LINE アカウントごとに持ち、止まったら自動で再開する。
// ログイン情報をファイルに残すのは、本人が「自動で再開」をオンにして、保護中の部屋があるときだけ。
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { startGuard } from "./guard.mjs";
import { listPerms } from "./guardcmd.mjs";

export const GUARD_MAX_ROOMS = 5;
// 再開に失敗したときの待ち時間。使い切ったらあきらめる（何度もログインを試して制限されるのを防ぐ）
const RETRY_MS = (process.env.GUARD_RETRY_MS || "5000,60000,180000,600000,1800000,3600000").split(",").map(Number);
const STABLE_MS = 10 * 60 * 1000; // これだけ続けて動いたら、失敗の回数を数え直す
const SAVE_DELAY_MS = 1500;

const fail = (status, message) => Object.assign(new Error(message), { status });

// 次にログインし直すために残す情報
export async function credOf(client) {
  const refreshToken = await client.base.storage?.get("refreshToken");
  const expire = await client.base.storage?.get("expire");
  return {
    accessToken: client.authToken,
    ...(typeof refreshToken === "string" ? { refreshToken } : {}),
    ...(typeof expire === "number" ? { expire } : {}),
  };
}

// passOf(mid) → { until }、openRoom(client, chatMid) → { chat, myPid }（管理権限がなければ status 403 で失敗）、
// login(cred) → client、findClient(mid) → ログイン中のブラウザの client か null
export async function createGuardHost({ dir, secret, passOf, openRoom, getMember, login, findClient }) {
  const owners = new Map(); // LINE のユーザーID → owner
  let key = null;
  let problem = ""; // 自動再開を使えない理由。画面では開発者にだけ見せる
  if (!dir || !secret) problem = `環境変数 ${[!dir && "GUARD_DIR", !secret && "GUARD_KEY"].filter(Boolean).join(" と ")} がサーバーに届いていません`;
  else {
    if (secret.length < 32) problem = `GUARD_KEY が短すぎます（${secret.length}文字）。32文字以上にしてください`;
    else {
      try {
        await mkdir(dir, { recursive: true });
        await writeFile(join(dir, ".check"), "");
        key = scryptSync(secret, "linetool-guard", 32);
      } catch (e) {
        problem = `GUARD_DIR（${dir}）に書き込めません（${e.code ?? e.message}）。Disk が付いているか、Mount Path が合っているか確認してください`;
      }
    }
  }
  if (problem) console.warn(`自動再開は使えません: ${problem}`);

  // ---------- 保存 ----------
  const fileOf = (mid) => join(dir, `${createHash("sha256").update(mid).digest("hex")}.enc`);
  function seal(data) {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", key, iv);
    const body = Buffer.concat([c.update(JSON.stringify(data), "utf8"), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), body]);
  }
  function unseal(b) {
    const d = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12), { authTagLength: 16 });
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8"));
  }
  // 書き込みはアカウントごとに順番に行う
  function save(owner) {
    if (!key) return Promise.resolve();
    owner.saving = owner.saving.then(async () => {
      const file = fileOf(owner.mid);
      if (owner.gone || !owner.resume) return rm(file, { force: true });
      const active = wanted(owner).length > 0;
      if (active && owner.client) owner.cred = await credOf(owner.client);
      if (!active) owner.cred = null;
      const rooms = [...owner.rooms.values()].map(({ chatMid, name, rules, wanted, reason, paused, perms, sent }) => ({ chatMid, name, rules, wanted, reason, paused, perms: [...perms], sent: sent ?? [] }));
      await writeFile(`${file}.tmp`, seal({ mid: owner.mid, cred: owner.cred, rooms }), { mode: 0o600 });
      await rename(`${file}.tmp`, file);
    }).catch((e) => console.warn(`保護の設定を保存できませんでした: ${e.code ?? e.message}`));
    return owner.saving;
  }
  // LINE がトークンを新しくしたら保存し直す（古いままだと、次の再起動でログインできない）
  function useClient(owner, client) {
    owner.client = client;
    if (owner.watched.has(client)) return;
    owner.watched.add(client);
    client.base.on?.("update:authtoken", () => {
      if (owner.client !== client) return;
      clearTimeout(owner.saveTimer);
      owner.saveTimer = setTimeout(() => save(owner), SAVE_DELAY_MS);
      owner.saveTimer.unref();
    });
  }

  // ---------- 保護の開始・再開 ----------
  const wanted = (owner) => [...owner.rooms.values()].filter((r) => r.wanted);
  const isRunning = (room) => room.guard?.status === "running";

  function newOwner(mid) {
    const owner = { mid, client: null, cred: null, rooms: new Map(), resume: false, tries: 0, nextTryAt: 0, timer: null, reviving: false, gone: false, saving: Promise.resolve(), saveTimer: null, watched: new WeakSet() };
    owners.set(mid, owner);
    return owner;
  }
  function turnOff(room, reason) {
    room.wanted = false;
    room.reason = reason;
    room.guard?.stop(reason);
  }

  function launch(owner, room, client, ctx) {
    room.name = ctx.chat.raw?.name || room.name || "(名前なし)";
    room.reason = "";
    room.launchedAt = Date.now();
    room.guard = startGuard({
      client,
      chat: ctx.chat,
      room,
      myPid: ctx.myPid,
      carry: room.guard,
      passUntil: () => passOf(owner.mid).until,
      getMember: (pid) => getMember(client, pid),
      onChange: () => save(owner),
      onStop(guard, retry) {
        if (room.guard !== guard || !room.wanted) return;
        room.reason = guard.stopReason;
        if (retry) {
          if (Date.now() - room.launchedAt > STABLE_MS) owner.tries = 0;
          return schedule(owner);
        }
        room.wanted = false;
        save(owner);
      },
    });
  }

  function schedule(owner) {
    if (owner.gone || owner.timer || owner.reviving) return;
    if (owner.tries >= RETRY_MS.length) {
      for (const room of wanted(owner)) {
        if (!isRunning(room)) turnOff(room, "自動で再開できませんでした。ログインし直してから、もう一度オンにしてください");
      }
      save(owner);
      return;
    }
    const wait = RETRY_MS[owner.tries++];
    owner.nextTryAt = Date.now() + wait;
    owner.timer = setTimeout(() => revive(owner), wait);
    owner.timer.unref();
  }

  // 止まっている部屋を、動く client を使って始め直す
  async function revive(owner) {
    if (owner.gone || owner.reviving) return;
    clearTimeout(owner.timer);
    owner.timer = null;
    owner.nextTryAt = 0;
    const waiting = wanted(owner).filter((r) => !isRunning(r));
    if (!waiting.length) return;
    if (passOf(owner.mid).until <= Date.now()) {
      for (const room of waiting) turnOff(room, "期間パスの期限が切れました");
      save(owner);
      return;
    }
    owner.reviving = true;
    let retry = false;
    try {
      let client = findClient(owner.mid) ?? owner.client;
      if (!client) {
        client = await login(owner.cred);
        if (String(client.base.profile?.mid ?? "") !== owner.mid) throw new Error("保存したログイン情報が別のアカウントのものでした");
      }
      if (owner.gone) return;
      useClient(owner, client);
      for (const room of waiting) {
        try {
          const ctx = await openRoom(client, room.chatMid);
          if (owner.gone) return;
          if (!room.wanted || isRunning(room)) continue; // 待っている間に本人が操作した
          launch(owner, room, client, ctx);
          room.resumedAt = Date.now();
        } catch (e) {
          if (e?.status === 403) turnOff(room, "管理者・副管理者ではなくなったため、止まりました");
          else retry = true;
        }
      }
      save(owner);
    } catch {
      retry = true;
    } finally {
      owner.reviving = false;
    }
    if (retry) schedule(owner);
  }

  // ---------- 画面からの操作 ----------
  async function start(client, mid, chatMid, rules) {
    const ctx = await openRoom(client, chatMid);
    if (passOf(mid).until <= Date.now()) throw fail(403, "期間パスの期限が切れました");
    const owner = owners.get(mid) ?? newOwner(mid);
    const old = owner.rooms.get(chatMid);
    if (old && isRunning(old)) throw fail(409, "この部屋はすでに保護中です");
    if (wanted(owner).filter((r) => r !== old).length >= GUARD_MAX_ROOMS) throw fail(409, `同時に保護できるのは${GUARD_MAX_ROOMS}部屋までです`);
    const room = old ?? { chatMid, guard: null, perms: new Map() };
    Object.assign(room, { rules, wanted: true, paused: false, resumedAt: 0 });
    owner.rooms.set(chatMid, room);
    if (!owner.client || ![...owner.rooms.values()].some(isRunning)) useClient(owner, client);
    launch(owner, room, client, ctx);
    save(owner);
  }
  function stop(mid, chatMid) {
    const owner = owners.get(mid);
    const room = owner?.rooms.get(chatMid);
    if (!room?.wanted) return;
    turnOff(room, "手動でオフにしました");
    return save(owner);
  }
  // 判定は同じ rules を見ているので、動かしたまま変わる
  function setRules(mid, chatMid, rules) {
    const owner = owners.get(mid);
    const room = owner?.rooms.get(chatMid);
    if (!room) throw fail(404, "この部屋はまだ保護していません");
    Object.assign(room.rules, rules);
    return save(owner);
  }
  function removePerm(mid, chatMid, pid) {
    const owner = owners.get(mid);
    if (!owner?.rooms.get(chatMid)?.perms.delete(pid)) throw fail(404, "この人の権限は、もう外れています");
    return save(owner);
  }
  function setResume(mid, on) {
    if (on && !key) throw fail(409, "自動再開は、サーバーの準備がまだできていません");
    const owner = owners.get(mid) ?? newOwner(mid);
    owner.resume = on;
    return save(owner);
  }
  function view(mid) {
    const owner = owners.get(mid);
    const rooms = [...(owner?.rooms.values() ?? [])].map((r) => ({
      chatMid: r.chatMid,
      name: r.name,
      rules: r.rules,
      status: r.wanted ? (isRunning(r) ? "running" : "waiting") : "stopped",
      reason: r.reason ?? "",
      resumedAt: r.resumedAt ?? 0,
      startedAt: r.guard?.startedAt ?? 0,
      checked: r.guard?.checked ?? 0,
      deleted: r.guard?.deleted ?? 0,
      failed: r.guard?.failed ?? 0,
      lastAt: r.guard?.lastAt ?? 0,
      replyError: r.guard?.replyError ?? "",
      paused: !!r.paused,
      perms: listPerms(r.perms),
      log: r.guard?.log ?? [],
    }));
    return { rooms, max: GUARD_MAX_ROOMS, resume: { available: !!key, on: !!owner?.resume, problem: passOf(mid).kind === "root" ? problem : "" }, nextTryAt: owner?.nextTryAt ?? 0 };
  }

  // ログインし直したとき、再開待ちの部屋があればすぐ試す
  function onLogin(mid) {
    const owner = owners.get(mid);
    if (!owner || !owner.timer) return;
    owner.tries = 0;
    revive(owner);
  }
  // ブラウザのセッションが期限で消えたとき。自動再開がオンなら、開いていなくても続ける
  function onIdle(mid) {
    const owner = owners.get(mid);
    if (owner && !owner.resume && !findClient(mid)) forget(mid);
  }
  // ログアウト：止めて、保存したログイン情報も消す
  function forget(mid) {
    const owner = owners.get(mid);
    if (!owner) return;
    owner.gone = true;
    clearTimeout(owner.timer);
    clearTimeout(owner.saveTimer);
    for (const room of owner.rooms.values()) turnOff(room, "ログアウトしました");
    owners.delete(mid);
    return save(owner);
  }

  // 起動時：保存してある保護を読み込んで再開する
  async function restore() {
    if (!key) return;
    const files = (await readdir(dir)).filter((f) => /^[0-9a-f]{64}\.enc$/.test(f));
    for (const [i, f] of files.entries()) {
      try {
        const data = unseal(await readFile(join(dir, f)));
        if (owners.has(data.mid)) continue;
        const owner = newOwner(data.mid);
        owner.resume = true;
        owner.cred = data.cred;
        for (const r of data.rooms) owner.rooms.set(r.chatMid, { ...r, perms: new Map(r.perms ?? []), wanted: r.wanted && !!data.cred, guard: null, reason: r.wanted ? "サーバーが再起動しました" : r.reason });
        if (!wanted(owner).length) continue;
        owner.nextTryAt = Date.now() + i * 1000;
        owner.timer = setTimeout(() => revive(owner), i * 1000); // 一斉にログインしない
      } catch {
        console.warn("保存した保護の設定を1件読めませんでした（GUARD_KEY を変えた場合は、本人がオンにし直すと直ります）");
      }
    }
  }

  // 保護に使っている接続。動いている部屋がなければ null
  function clientOf(mid) {
    const owner = owners.get(mid);
    return owner && [...owner.rooms.values()].some(isRunning) ? owner.client : null;
  }

  return { clientOf, start, stop, setRules, removePerm, setResume, view, onLogin, onIdle, forget, restore };
}
