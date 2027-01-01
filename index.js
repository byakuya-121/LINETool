// フロントエンド。server.mjs が 127.0.0.1 で提供する API を呼びます。
const $ = (id) => document.getElementById(id);

const termsCard = $("termsCard");
const loginCard = $("loginCard");
const sendCard = $("sendCard");
const agree = $("agree");
const agreeBtn = $("agreeBtn");
const loginForm = $("loginForm");
const loginBtn = $("loginBtn");
const pincodeBox = $("pincodeBox");
const pincodeEl = $("pincode");
const loginMsg = $("loginMsg");
const sendForm = $("sendForm");
const sendBtn = $("sendBtn");
const sendMsg = $("sendMsg");
const logoutBtn = $("logoutBtn");

// ---------- お知らせ掲示板（表示はすべて textContent で行い、HTML として解釈しない） ----------
const noticeOpen = $("noticeOpen");
const noticeOverlay = $("noticeOverlay");
const noticeList = $("noticeList");
const noticeVersion = $("noticeVersion");

async function loadNotices() {
  try {
    const data = await api("/api/announcements");
    noticeVersion.textContent = `現在のバージョン ${data.version || "不明"}`;
    noticeList.textContent = "";
    for (const item of data.updates || []) {
      const det = document.createElement("details");
      det.className = "notice-item";
      const sum = document.createElement("summary");
      const date = document.createElement("span");
      date.className = "notice-date";
      date.textContent = item.date || "";
      const title = document.createElement("span");
      title.textContent = item.title || "";
      sum.append(date, title);
      const body = document.createElement("p");
      body.textContent = item.body || "";
      det.append(sum, body);
      noticeList.append(det);
    }
  } catch (err) {
    noticeVersion.textContent = `読み込みに失敗しました: ${err.message}`;
  }
}

function openNotice() {
  noticeOverlay.classList.remove("is-closing");
  noticeOverlay.style.display = "flex";
  loadNotices();
  $("noticeClose").focus();
}

function closeNotice() {
  if (noticeOverlay.style.display === "none") return;
  noticeOverlay.classList.add("is-closing");
  setTimeout(() => {
    noticeOverlay.style.display = "none";
    noticeOverlay.classList.remove("is-closing");
    noticeOpen.focus();
  }, 200);
}

// ---------- Shop ----------
const shopOverlay = $("shopOverlay");
function openShop() {
  if (!shopOverlay) return;
  shopOverlay.classList.remove("is-closing");
  shopOverlay.style.display = "flex";
  $("shopClose").focus();
  loadShop();
}
function closeShop() {
  if (!shopOverlay || shopOverlay.style.display === "none") return;
  shopOverlay.classList.add("is-closing");
  setTimeout(() => {
    shopOverlay.style.display = "none";
    shopOverlay.classList.remove("is-closing");
    $("shopOpen")?.focus();
  }, 200);
}

$("shopOpen")?.addEventListener("click", openShop);

// 買えるかどうかと金額はサーバーが決める。ここは選んで支払い画面へ移るだけ
const BUY_PLANS = { day: ["1日パス", 50, "24時間"], week: ["1週間パス", 150, "7日間"], month: ["1か月パス", 620, "30日間"] };
const buyBtns = [...document.querySelectorAll("[data-buy]")];
let shopInfo = null;
let buyPlan = "";
let buying = false;
const fmtDay = (t) => new Date(t).toLocaleString("ja-JP", { dateStyle: "medium", timeStyle: "short" });
function shopNote(text, kind = "") {
  $("shopNote").hidden = !text;
  $("shopNote").textContent = text;
  $("shopNote").className = `shop-note ${kind}`;
}
function drawBuy() {
  const canBuy = !!shopInfo?.canBuy;
  const loggedIn = !!shopInfo?.loggedIn;
  for (const b of buyBtns) {
    const on = b.dataset.buy === buyPlan;
    b.disabled = !canBuy || buying;
    b.textContent = !canBuy ? "準備中" : on ? "✓ 選択中" : "選ぶ";
    b.setAttribute("aria-pressed", String(on));
    b.closest(".price-card").classList.toggle("is-picked", on);
  }
  $("passAgree").disabled = !canBuy || buying;
  const p = BUY_PLANS[buyPlan];
  const ok = canBuy && loggedIn && p && $("passAgree").checked && !buying;
  $("buyBtn").disabled = !ok;
  $("buyBtn").textContent = buying ? "支払い画面を開いています…" : p ? `¥${p[1]} を PayPay で支払う` : "支払いへ進む";
  $("buySum").textContent = !shopInfo ? "読み込んでいます…"
    : !canBuy ? "期間パスはまだ準備中です。販売が始まるまでお待ちください。"
    : !loggedIn ? "購入するには、先に LINE でログインしてください。パスはログイン中のアカウントに付きます。"
    : !p ? "上からパスを選んでください。"
    : `${p[0]}　¥${p[1]}（${p[2]}・買い切り）${$("passAgree").checked ? "" : "　購入前の確認を読んで、チェックを入れてください。"}`;
}
function orderRow(o, admin) {
  const li = document.createElement("li");
  const main = document.createElement("p");
  main.textContent = `${o.test ? "【テスト】" : ""}${o.name}　¥${o.yen}${o.refunded ? "（返金済み）" : o.refundedYen ? `（¥${o.refundedYen} を返金）` : ""}${o.extraDays ? `（+${o.extraDays}日延長）` : ""}`;
  const sub = document.createElement("p");
  sub.className = "order-sub";
  sub.textContent = `${fmtDay(o.paidAt)}　注文番号 ${o.id}${admin && !o.test && o.until > Date.now() ? `　${fmtDay(o.until)} まで有効` : ""}`;
  li.append(main, sub);
  if (admin && !o.refunded && !o.test) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn ghost small";
    b.textContent = "1日延長";
    b.addEventListener("click", async () => {
      if (!confirm(`注文 ${o.id} の期間を1日延ばしますか？`)) return;
      b.disabled = true;
      try { await api("/api/shop/extend", { id: o.id }); showToast("1日延長しました"); }
      catch (err) { showToast(err.message, true); }
      loadShop();
    });
    li.append(b);
  }
  return li;
}
async function loadShop() {
  drawBuy();
  try { shopInfo = await api("/api/shop"); }
  catch (err) { setMsg($("buyMsg"), err.message, "err"); return; }
  const s = shopInfo;
  $("shopState").textContent = s.open ? "" : s.canBuy ? (s.test ? "（テスト中：本当のお金は動きません）" : "（販売前・開発者だけ購入できます）") : "（販売準備中）";
  $("lawSeller").textContent = s.seller || "請求があれば、遅れることなく開示します。";
  $("lawContact").textContent = s.contact || "販売を始めるときに掲載します。";
  $("shopMine").hidden = !s.mine.length;
  $("shopMineList").replaceChildren(...s.mine.map((o) => orderRow(o, false)));
  $("shopSales").hidden = !s.sales;
  if (s.sales) {
    $("shopProblems").replaceChildren(...s.problems.map((t) => Object.assign(document.createElement("li"), { textContent: `⚠️ ${t}` })));
    $("shopTotal").textContent = `売れた数 ${s.sales.count}件・合計 ¥${s.sales.yen.toLocaleString("ja-JP")}（返金を引いた額。手数料は引いていません）`;
    $("shopSalesList").replaceChildren(...s.sales.list.map((o) => orderRow(o, true)));
  }
  drawBuy();
}
for (const b of buyBtns) b.addEventListener("click", () => { buyPlan = b.dataset.buy; drawBuy(); });
$("passAgree").addEventListener("change", drawBuy);
$("buyBtn").addEventListener("click", async () => {
  if (buying) return;
  buying = true;
  setMsg($("buyMsg"), "");
  drawBuy();
  try {
    location.href = (await api("/api/shop/buy", { plan: buyPlan, agree: $("passAgree").checked })).url;
  } catch (err) {
    buying = false;
    setMsg($("buyMsg"), err.message, "err");
    drawBuy();
  }
});
addEventListener("pageshow", (e) => { if (e.persisted) { buying = false; drawBuy(); } }); // ブラウザの「戻る」で帰ってきたとき
// 支払い画面から戻ってきたとき
(async () => {
  const id = new URLSearchParams(location.search).get("order");
  if (!id) return;
  history.replaceState(null, "", "/");
  openShop();
  if (id === "cancel") return shopNote("支払いをやめました。料金はかかっていません。");
  shopNote("支払いを確認しています…");
  try {
    for (let i = 0; i < 8; i++) {
      const { order } = await api("/api/shop/check", { id });
      if (order.closed && !order.paidAt) return shopNote("支払いは完了していません。もう一度買うときは、パスを選び直してください。");
      if (order.paidAt) {
        shopNote(`✅ ${order.test ? "テスト購入が完了しました。" : `${order.name}が有効になりました。ありがとうございます！`}`, "ok");
        loadShop();
        loadPass().catch(() => {});
        return;
      }
      await new Promise((r) => setTimeout(r, 2500));
    }
    shopNote(`入金の確認を待っています。確認できしだい、自動で有効になります（注文番号 ${id}）。`);
  } catch (err) {
    shopNote(`${err.message}。支払いが済んでいれば、購入したアカウントでログインすると使えます（注文番号 ${id}）。`, "err");
  }
})();
$("shopClose")?.addEventListener("click", closeShop);
shopOverlay?.addEventListener("click", (e) => {
  if (e.target === shopOverlay) closeShop();
});
noticeOpen.addEventListener("click", openNotice);
$("noticeClose").addEventListener("click", closeNotice);
noticeOverlay.addEventListener("click", (e) => {
  if (e.target === noticeOverlay) closeNotice();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { closeNotice(); closeShop(); closeShopMenu(); }
});
const toast = $("toast");
const statusDot = $("statusDot");
const statusText = $("statusText");
const chatList = $("chatList");
const chatListMsg = $("chatListMsg");
const chatFilter = $("chatFilter");
const chatMidInput = $("chatMid");
const textInput = $("text");
const counter = $("counter");
const targetName = $("targetName");
const sendLog = $("sendLog");
const logEmpty = $("logEmpty");

let toastTimer = null;
let pollTimer = null;
let chats = [];
let selectedMid = "";

// ---------- 共通 ----------
function showToast(text, isError = false) {
  toast.textContent = text;
  toast.classList.toggle("err", isError);
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
}

function setMsg(el, text, kind) {
  if (!el) return;
  el.textContent = text;
  el.classList.remove("ok", "err");
  if (kind) {
    void el.offsetWidth; // アニメーションを再生し直す
    el.classList.add(kind);
  }
}

function setStatus(kind, text) {
  statusDot.className = `dot ${kind}`;
  statusText.textContent = text;
}

// 再読み込みで失われるもの。くり返し送信はこの画面が回しているので、閉じると残りが送られない
let localSends = 0;
const drafts = new Set(); // 書きかけの文章欄

async function api(path, body) {
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 202) throw new Error(data.error || `エラー (${res.status})`);
  const sentTexts = Object.values(body ?? {});
  for (const el of drafts) if (sentTexts.includes(el.value.trim()) || sentTexts.includes(el.value)) drafts.delete(el); // 送れた文章は書きかけではない
  return data;
}

function showCard(card) {
  card.classList.remove("hidden");
  $("heroArt").classList.toggle("hidden", card === sendCard);
  if (card === sendCard) {
    $("logoutBtn").classList.remove("hidden");
    loadMe();
    loadChats();
    loadPass().catch(() => {});
    startAds();
  }
}

// ---------- ログイン画面の AA アート（1 行ずつ出す） ----------
function revealArt(art) {
  const lines = art.textContent.split("\n");
  art.textContent = "";
  let latest = -1;
  let lastSpan = null;
  lines.forEach((line, i) => {
    [...line].forEach((ch, j) => {
      if (ch === " ") {
        art.appendChild(document.createTextNode(" "));
        return;
      }
      const span = document.createElement("span");
      span.className = "aa-ch";
      const delay = i * 0.1 + j * 0.012;
      span.style.animationDelay = `${delay.toFixed(3)}s`;
      if (delay > latest) { latest = delay; lastSpan = span; }
      span.textContent = ch;
      art.appendChild(span);
    });
    if (i < lines.length - 1) art.appendChild(document.createTextNode("\n"));
  });
  // 出し終えたらアニメを外す。約1000文字ぶんが残り続けると、画面全体の動きが重くなる
  lastSpan?.addEventListener("animationend", () => art.classList.add("aa-done"));
}

document.querySelectorAll(".aa-art").forEach(revealArt);

// ---------- 右上: ログイン中の自分 ----------
let meRealMid = "";
let meMidRevealed = false;
let meInfo = null;
let drawerMidRevealed = false;

function renderMeMid() {
  const el = $("meMid");
  if (!meRealMid) {
    el.textContent = "—";
    return;
  }
  el.textContent = meMidRevealed ? meRealMid : "•".repeat(Math.min(meRealMid.length, 16));
  $("meMidToggle").textContent = meMidRevealed ? "隠す" : "表示";
}

function renderDrawer() {
  const mid = meRealMid;
  $("dName").textContent = meInfo?.name || "（名前なし）";
  $("dUserId").textContent = meInfo?.userId || "（未設定）";
  $("dStatus").textContent = meInfo?.statusMessage || "（未設定）";
  $("dMid").textContent = mid ? (drawerMidRevealed ? mid : "•".repeat(Math.min(mid.length, 16))) : "—";
  $("dMidToggle").textContent = drawerMidRevealed ? "隠す" : "表示";
  const userId = meInfo?.userId || "";
  const link = userId ? `https://line.me/ti/p/~${userId}` : "";
  $("shareLink").textContent = link || "LINE ID が未設定のため作れません";
  $("shareCopyBtn").disabled = !link;
  $("editName").value = meInfo?.name || "";
  $("editStatus").value = meInfo?.statusMessage || "";
}

async function saveProfile(body, label) {
  if (!confirm(`LINE のプロフィールの${label}を変更します。よろしいですか？`)) return;
  setMsg($("drawerMsg"), "変更しています…");
  try {
    await api("/api/profile", body);
    setMsg($("drawerMsg"), `${label}を変更しました`, "ok");
    await loadMe();
    renderDrawer();
  } catch (err) {
    setMsg($("drawerMsg"), err.message, "err");
  }
}

$("qrBtn").addEventListener("click", async () => {
  const box = $("qrBox");
  try {
    const r = await api("/api/share-qr");
    box.innerHTML = r.svg;
    box.classList.remove("hidden");
    setMsg($("shareMsg"), "QR コードを表示しました", "ok");
  } catch (err) {
    box.classList.add("hidden");
    setMsg($("shareMsg"), err.message, "err");
  }
});

$("shareCopyBtn").addEventListener("click", async () => {
  const link = $("shareLink").textContent;
  try {
    await navigator.clipboard.writeText(link);
    setMsg($("shareMsg"), "コピーしました", "ok");
  } catch {
    setMsg($("shareMsg"), "コピーできませんでした。リンクを選んで手でコピーしてください", "err");
  }
});

$("nameForm").addEventListener("submit", (e) => {
  e.preventDefault();
  saveProfile({ name: $("editName").value }, "名前");
});
$("statusForm").addEventListener("submit", (e) => {
  e.preventDefault();
  saveProfile({ statusMessage: $("editStatus").value }, "ステータス");
});

$("picFile").addEventListener("change", () => {
  const file = $("picFile").files[0];
  const img = $("picPreview");
  if (!file) {
    img.classList.add("hidden");
    img.removeAttribute("src");
    return;
  }
  img.src = URL.createObjectURL(file);
  img.classList.remove("hidden");
});

$("pictureForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const file = $("picFile").files[0];
  if (!file) return setMsg($("drawerMsg"), "画像を選んでください", "err");
  if (!["image/jpeg", "image/png"].includes(file.type)) return setMsg($("drawerMsg"), "JPEG か PNG を選んでください", "err");
  if (file.size > 2 * 1024 * 1024) return setMsg($("drawerMsg"), "画像は 2MB 以下にしてください", "err");
  if (!confirm("LINE のプロフィール画像を変更します。よろしいですか？")) return;
  setMsg($("drawerMsg"), "変更しています…");
  try {
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("画像を読めませんでした"));
      reader.readAsDataURL(file);
    });
    await api("/api/profile-picture", { image: dataUrl, type: file.type });
    setMsg($("drawerMsg"), "プロフィール画像を変更しました。反映まで少し時間がかかることがあります", "ok");
    $("picFile").value = "";
    $("picPreview").classList.add("hidden");
    await loadMe();
  } catch (err) {
    setMsg($("drawerMsg"), err.message, "err");
  }
});

$("meBox").addEventListener("click", () => {
  if (!meInfo) return;
  renderDrawer();
  $("meDrawer").classList.remove("hidden");
});
$("drawerClose").addEventListener("click", () => $("meDrawer").classList.add("hidden"));
$("dMidToggle").addEventListener("click", () => {
  drawerMidRevealed = !drawerMidRevealed;
  renderDrawer();
});
$("meMidToggle").addEventListener("click", () => {
  if (!meRealMid) return;
  meMidRevealed = !meMidRevealed;
  renderMeMid();
});

async function loadMe() {
  const box = $("meBox");
  try {
    const me = await api("/api/me");
    $("meName").textContent = me.name || "（名前なし）";
    meRealMid = me.mid || "";
    meInfo = me;
    meMidRevealed = false;
    renderMeMid();
    statusText.textContent = `ログイン中：${me.name || "（名前なし）"}`;
    const initial = (me.name || "?").trim().charAt(0).toUpperCase() || "?";
    $("meInitial").textContent = initial;
    const img = $("meIcon");
    if (me.pictureUrl) {
      img.onload = () => { img.hidden = false; $("meInitial").hidden = true; };
      img.onerror = () => { img.hidden = true; $("meInitial").hidden = false; };
      img.src = me.pictureUrl;
    } else {
      img.hidden = true;
      $("meInitial").hidden = false;
    }
    box.classList.remove("hidden");
  } catch (err) {
    $("meName").textContent = "取得できませんでした";
    meRealMid = "";
    $("meMid").textContent = err.message;
    $("meMid").title = "";
    $("meIcon").hidden = true;
    $("meInitial").hidden = false;
    $("meInitial").textContent = "!";
    box.classList.remove("hidden");
  }
}

function timeNow() {
  return new Date().toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

// ---------- 利用規約 ----------
const termsBox = $("termsBox");
const scrollHint = $("scrollHint");

function checkTermsEnd() {
  const atEnd = termsBox.scrollTop + termsBox.clientHeight >= termsBox.scrollHeight - 6;
  if (atEnd) {
    agree.disabled = false;
    scrollHint.textContent = "読みました。同意できます";
    scrollHint.classList.add("done");
    termsBox.removeEventListener("scroll", checkTermsEnd);
  }
}

termsBox.addEventListener("scroll", checkTermsEnd);
window.addEventListener("load", checkTermsEnd);

agree.addEventListener("change", () => { agreeBtn.disabled = !agree.checked; });

agreeBtn.addEventListener("click", () => {
  termsCard.classList.add("hidden");
  showCard(loginCard);
  setStatus("idle", "未ログイン");
});

// ---------- パスワード・トークンの表示切り替え ----------
document.querySelectorAll(".pw-toggle").forEach((btn) => {
  btn.addEventListener("click", () => {
    const input = $(btn.dataset.target);
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    btn.textContent = show ? "隠す" : "表示";
    btn.setAttribute("aria-pressed", String(show));
    btn.setAttribute("aria-label", show ? "非表示にする" : "表示する");
  });
});

// ---------- ログイン方法の説明（?） ----------
const helpBtn = $("helpBtn");
const helpBox = $("helpBox");
helpBtn.addEventListener("click", () => {
  const open = helpBox.classList.toggle("hidden") === false;
  helpBtn.setAttribute("aria-expanded", String(open));
  helpBtn.classList.toggle("on", open);
});

// ---------- ログイン方法のタブ ----------
const tokenForm = $("tokenForm");
document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    const which = tab.dataset.tab;
    document.querySelectorAll(".tab").forEach((t) => {
      const on = t === tab;
      t.classList.toggle("on", on);
      t.setAttribute("aria-selected", String(on));
    });
    loginForm.classList.toggle("hidden", which !== "pw");
    tokenForm.classList.toggle("hidden", which !== "token");
    $("qrForm").classList.toggle("hidden", which !== "qr");
    pincodeBox.classList.add("hidden");
    setMsg(loginMsg, "");
    if (which === "qr") startQrLogin();
  });
});

// ---------- 認証トークンでログイン ----------
tokenForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!tokenHoldOk) {
    setMsg(loginMsg, "トークンでログインのボタンを長押ししてください", "err");
    return;
  }
  tokenHoldOk = false;
  const tokenLoginBtn = $("tokenLoginBtn");
  tokenLoginBtn.disabled = true;
  setMsg(loginMsg, "トークンでログインしています…");
  setStatus("busy", "ログイン中");
  try {
    await api("/api/login-token", { authToken: $("authToken").value });
    $("authToken").value = "";
    checkStatus();
  } catch (err) {
    setMsg(loginMsg, err.message, "err");
    setStatus("error", "エラー");
  } finally {
    tokenLoginBtn.disabled = false;
  }
});

// ---------- 認証トークンの表示・コピー ----------
const tokenValue = $("tokenValue");
const tokenToggleBtn = $("tokenToggleBtn");
let tokenCache = "";
let tokenRevealed = false;

async function fetchToken() {
  throw new Error("認証トークンの表示は廃止されました");
}

tokenToggleBtn.addEventListener("click", async () => {
  if (tokenRevealed) {
    tokenRevealed = false;
    tokenValue.textContent = "••••••••••••••••••••";
    tokenToggleBtn.textContent = "表示";
    return;
  }
  try {
    tokenValue.textContent = await fetchToken();
    tokenRevealed = true;
    tokenToggleBtn.textContent = "隠す";
    setMsg($("tokenMsg"), "");
  } catch (err) {
    setMsg($("tokenMsg"), err.message, "err");
  }
});

$("tokenCopyBtn").addEventListener("click", async () => {
  try {
    const token = await fetchToken();
    await navigator.clipboard.writeText(token);
    setMsg($("tokenMsg"), "コピーしました", "ok");
    showToast("トークンをコピーしました");
  } catch (err) {
    setMsg($("tokenMsg"), `コピーに失敗しました: ${err.message}`, "err");
  }
});

$("tokenCheckBtn").addEventListener("click", async () => {
  const btn = $("tokenCheckBtn");
  const result = $("tokenCheckResult");
  btn.disabled = true;
  result.className = "check-result";
  result.textContent = "確認中…";
  try {
    const r = await api("/api/token-check");
    const time = new Date(r.checkedAt || Date.now()).toLocaleTimeString("ja-JP");
    if (r.valid) {
      result.classList.add("ok");
      result.textContent = `有効です（${time} 確認）`;
    } else {
      result.classList.add("err");
      result.textContent = `無効、または切れています: ${r.reason || "不明"}`;
    }
  } catch (err) {
    result.classList.add("err");
    result.textContent = `確認できませんでした: ${err.message}`;
  } finally {
    btn.disabled = false;
  }
});

function resetTokenView() {
  tokenCache = "";
  tokenRevealed = false;
  tokenValue.textContent = "••••••••••••••••••••";
  tokenToggleBtn.textContent = "表示";
  setMsg($("tokenMsg"), "");
  $("tokenCheckResult").className = "check-result";
  $("tokenCheckResult").textContent = "未確認";
}

// ---------- メールアドレス ----------
const emailLocal = $("emailLocal");
const emailDomain = $("emailDomain");
const emailDomainCustom = $("emailDomainCustom");
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function syncEmail() {
  const custom = emailDomain.value === "__custom__";
  let address = "";
  if (custom) {
    address = emailDomainCustom.value.trim();
  } else {
    const local = emailLocal.value.trim();
    address = local ? `${local}@${emailDomain.value}` : "";
  }
  $("email").value = EMAIL_PATTERN.test(address) ? address : "";
}

emailDomain.addEventListener("change", () => {
  const custom = emailDomain.value === "__custom__";
  emailDomainCustom.classList.toggle("hidden", !custom);
  emailLocal.classList.toggle("hidden", custom);
  $("atSign").classList.toggle("hidden", custom);
  syncEmail();
});
emailLocal.addEventListener("input", syncEmail);
emailDomainCustom.addEventListener("input", syncEmail);
syncEmail();

// ---------- 長押し ----------
const HOLD_MS = 1200;
function attachHold(btn, onConfirm, hintEl) {
  let start = 0;
  let raf = 0;
  const tick = (now) => {
    const p = Math.min((now - start) / HOLD_MS, 1);
    btn.style.setProperty("--hold", p.toFixed(3));
    if (p >= 1) {
      cancel(false);
      onConfirm();
      return;
    }
    raf = requestAnimationFrame(tick);
  };
  const begin = () => {
    if (raf || btn.disabled) return;
    start = performance.now();
    raf = requestAnimationFrame(tick);
  };
  const cancel = (showHint = true) => {
    if (!raf) return;
    cancelAnimationFrame(raf);
    raf = 0;
    btn.style.setProperty("--hold", "0");
    if (showHint) setMsg(hintEl, "長押しで確定します", "");
  };
  btn.addEventListener("pointerdown", (e) => { if (e.button === 0) begin(); });
  ["pointerup", "pointerleave", "pointercancel"].forEach((ev) => btn.addEventListener(ev, () => cancel()));
  btn.addEventListener("keydown", (e) => {
    if ((e.key === " " || e.key === "Enter") && !e.repeat) {
      e.preventDefault();
      begin();
    }
  });
  btn.addEventListener("keyup", (e) => {
    if (e.key === " " || e.key === "Enter") cancel();
  });
}

let loginHoldOk = false;
let tokenHoldOk = false;
attachHold(loginBtn, () => { loginHoldOk = true; loginForm.requestSubmit(); }, loginMsg);
attachHold($("tokenLoginBtn"), () => { tokenHoldOk = true; tokenForm.requestSubmit(); }, loginMsg);

loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!loginHoldOk) {
    setMsg(loginMsg, "ログインボタンを長押ししてください", "err");
    return;
  }
  loginHoldOk = false;
  syncEmail();
  if (!$("email").value) {
    setMsg(loginMsg, "メールアドレスを正しく入力してください（例: name@gmail.com）", "err");
    return;
  }
  loginBtn.disabled = true;
  setMsg(loginMsg, "ログインしています…");
  setStatus("busy", "ログイン中");
  try {
    await api("/api/login", {
      email: $("email").value.trim(),
      password: $("password").value,
    });
    $("password").value = "";
    startPolling();
  } catch (err) {
    loginBtn.disabled = false;
    setMsg(loginMsg, err.message, "err");
    setStatus("error", "エラー");
  }
});

// LINE の中で開いたとき（/liff から来たとき）だけ、自動ログインをログイン画面で選べるようにする
let inLine = false;
try { inLine = sessionStorage.getItem("lt_in_line") === "1"; } catch {}
$("lineKeepBox").hidden = !inLine;

function startPolling() {
  clearInterval(pollTimer);
  pollTimer = setInterval(checkStatus, 1500);
  checkStatus();
}

async function checkStatus() {
  try {
    const s = await api("/api/status");
    if (s.pincode) {
      pincodeBox.classList.remove("hidden");
      pincodeEl.textContent = s.pincode;
    } else {
      pincodeBox.classList.add("hidden");
    }
    if (s.qrSvg) {
      const qbox = $("qrLoginBox");
      if (qbox && qbox.dataset.rendered !== "1") { qbox.innerHTML = s.qrSvg; qbox.dataset.rendered = "1"; }
    }
    const qsrow = $("qrSaveRow");
    if (qsrow) {
      if (s.qrSvg) qsrow.classList.remove("hidden");
      else qsrow.classList.add("hidden");
    }
    if (s.loggedIn) {
      qrStarted = false;
      clearInterval(pollTimer);
      loginBtn.disabled = false;
      loginCard.classList.add("hidden");
      showCard(sendCard);
      setStatus("ok", "ログイン中");
      showToast("ログインしました");
      if (inLine && $("lineKeep").checked) keepLogin().catch((err) => showToast(`自動ログインを設定できませんでした: ${err.message}`, true));
      return;
    }
    if (s.status === "error") {
      qrStarted = false;
      clearInterval(pollTimer);
      loginBtn.disabled = false;
      setMsg(loginMsg, `ログインに失敗しました: ${s.error}`, "err");
      setStatus("error", "エラー");
      return;
    }
    if (s.status === "logging_in") {
      setMsg(loginMsg, s.pincode ? "スマホの LINE で番号を確認してください" : (s.qrSvg ? "LINE で QR を読み取ってください" : "ログインの準備をしています…"));
    }
  } catch (err) {
    setMsg(loginMsg, err.message, "err");
  }
}

let qrStarted = false;
async function startQrLogin() {
  if (qrStarted) return;
  const box = $("qrLoginBox");
  box.dataset.rendered = "";
  box.innerHTML = '<p class="qr-loading">QR コードを準備しています…</p>';
  $("qrSaveRow").classList.add("hidden");
  setMsg(loginMsg, "");
  try {
    await api("/api/login-qr", {});
    qrStarted = true;
    startPolling();
  } catch (err) {
    setMsg(loginMsg, err.message, "err");
  }
}
$("qrRefreshBtn").addEventListener("click", () => {
  qrStarted = false;
  const box = $("qrLoginBox");
  box.dataset.rendered = "";
  startQrLogin();
});
async function qrToPngBlob() {
  const svg = $("qrLoginBox").querySelector("svg");
  if (!svg) return null;
  const clone = svg.cloneNode(true);
  clone.setAttribute("width", "480");
  clone.setAttribute("height", "480");
  const xml = new XMLSerializer().serializeToString(clone);
  const url = URL.createObjectURL(new Blob([xml], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    const c = document.createElement("canvas");
    c.width = 480; c.height = 480;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, 480, 480);
    ctx.drawImage(img, 0, 0, 480, 480);
    return await new Promise((r) => c.toBlob(r, "image/png"));
  } finally { URL.revokeObjectURL(url); }
}
$("qrSaveBtn").addEventListener("click", async () => {
  try {
    const blob = await qrToPngBlob();
    if (!blob) return showToast("QR がまだありません", true);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "line-login-qr.png";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    showToast("QR 画像を保存しました");
  } catch { showToast("保存に失敗しました", true); }
});
$("qrCopyImgBtn").addEventListener("click", async () => {
  try {
    const blob = await qrToPngBlob();
    if (!blob) return showToast("QR がまだありません", true);
    if (!navigator.clipboard || !window.ClipboardItem) return showToast("この環境では画像コピー非対応です", true);
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    showToast("QR 画像をコピーしました");
  } catch { showToast("コピーできませんでした", true); }
});

// ---------- チャット一覧 ----------
function renderChats() {
  const q = chatFilter.value.trim().toLowerCase();
  chatList.innerHTML = "";
  const visible = chats.filter((c) => !q || c.name.toLowerCase().includes(q));
  if (!chats.length) {
    setMsg(chatListMsg, "参加中のチャットが見つかりませんでした");
    return;
  }
  setMsg(chatListMsg, visible.length ? "" : "一致するチャットはありません");
  visible.forEach((chat, i) => {
    const li = document.createElement("li");
    li.style.animationDelay = `${Math.min(i, 12) * 40}ms`;
    if (chat.mid === selectedMid) li.classList.add("selected");
    const head = document.createElement("div");
    head.className = "chat-row";
    const name = document.createElement("span");
    name.className = "chat-name";
    name.textContent = chat.name;
    head.appendChild(name);
    if (Number.isFinite(chat.count)) {
      const cnt = document.createElement("span");
      cnt.className = "chat-count";
      cnt.textContent = `👥 ${chat.count}`;
      cnt.title = "メンバー数";
      head.appendChild(cnt);
    }
    const mid = document.createElement("code");
    mid.className = "chat-mid";
    mid.textContent = chat.mid;
    li.append(head, mid);
    li.addEventListener("click", () => {
      selectChat(chat);
      if (document.querySelector('.panel[data-panel="mentionattack"]')?.classList.contains("on")) {
        ensureMentionMembers(chat.mid, false).catch((err) => setMsg($("mentionAttackMsg"), err.message, "err"));
      }
    });
    chatList.appendChild(li);
  });
}

function selectChat(chat) {
  selectedMid = chat.mid;
  chatMidInput.value = chat.mid;
  $("schedChat").value = chat.mid;
  $("gdId").value = chat.mid;
  targetName.textContent = chat.name;
  if ($("mentionPoolInfo")) {
    const cached = mentionCache.get(chat.mid);
    $("mentionPoolInfo").textContent = cached
      ? `対象プール: ${cached.length} 人（${chat.name}）`
      : `選択中: ${chat.name}（${chat.mid}）— メンバー未取得`;
  }
  renderChats();
  refreshReadCheckTarget();
  refreshDevRoomTags();
}

// ---------- チャットの詳細 ----------
const composeView = $("composeView");
const detailView = $("detailView");
const detailName = $("detailName");
const detailMid = $("detailMid");
const detailCount = $("detailCount");
const detailMsg = $("detailMsg");
const memberList = $("memberList");
let currentDetailChat = null;
let currentMembers = [];

const ROLE_LABEL = { 1: ["管理者", "admin"], 2: ["副管理者", "co-admin"], 10: ["メンバー", "member"] };

async function openDetail(chat) {
  currentDetailChat = chat;
  composeView.classList.add("hidden");
  detailView.classList.remove("hidden");
  detailName.textContent = chat.name;
  detailMid.textContent = chat.mid;
  detailCount.textContent = "-";
  memberList.innerHTML = "";
  setMsg(detailMsg, "メンバーを読み込み中…");
  recordPanel.classList.add("hidden");
  api(`/api/records?mid=${encodeURIComponent(chat.mid)}&pid=`)
    .then((data) => setRecordingUI(data.recording))
    .catch(() => setRecordingUI(false));
  const slowTimer = setTimeout(() => {
    setMsg(detailMsg, "メンバーが多いため、時間がかかっています。しばらく待つか、もう一度開いてください");
  }, 12000);
  try {
    const d = await api(`/api/chat-detail?mid=${encodeURIComponent(chat.mid)}`);
    clearTimeout(slowTimer);
    detailName.textContent = d.name;
    detailCount.textContent = d.memberCount;
    setMsg(detailMsg, d.memberCount ? "" : "メンバーが見つかりませんでした");
    currentMembers = d.members;
    mentionCache.set(chat.mid, d.members);
    renderMembers();
  } catch (err) {
    clearTimeout(slowTimer);
    setMsg(detailMsg, err.message, "err");
  }
}

const memberSearch = $("memberSearch");
const roleFilter = $("roleFilter");

function renderMembers() {
  const q = memberSearch.value.trim().toLowerCase();
  const role = roleFilter.value;
  memberList.innerHTML = "";
  const shown = currentMembers.filter((m) => {
    const matchQ = !q || m.name.toLowerCase().includes(q) || m.pid.toLowerCase().includes(q);
    const matchRole = role === "all" || String(m.role) === role;
    return matchQ && matchRole;
  });
  if (currentMembers.length && !shown.length) {
    setMsg(detailMsg, "一致するメンバーはいません");
  } else if (detailMsg.textContent === "一致するメンバーはいません") {
    setMsg(detailMsg, "");
  }
  shown.forEach((m, i) => {
    const li = document.createElement("li");
    li.style.animationDelay = `${Math.min(i, 15) * 35}ms`;
    const [label, cls] = ROLE_LABEL[m.role] || [`不明（値: ${m.role}）`, "member"];
    const top = document.createElement("div");
    top.className = "member-top";
    const name = document.createElement("span");
    name.className = "member-name";
    name.textContent = m.name;
    const badge = document.createElement("span");
    badge.className = `role role-${cls}`;
    badge.textContent = label;
    top.append(name, badge);
    const pid = document.createElement("code");
    pid.className = "member-pid";
    pid.textContent = m.pid;
    const copy = document.createElement("button");
    copy.className = "btn ghost small member-copy";
    copy.type = "button";
    copy.textContent = "PIDをコピー";
    copy.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      try {
        await navigator.clipboard.writeText(m.pid);
        copy.textContent = "コピーしました";
      } catch {
        copy.textContent = "失敗しました";
      }
      setTimeout(() => { copy.textContent = "PIDをコピー"; }, 1500);
    });
    li.append(top, pid, copy);
    li.addEventListener("click", () => openRecords(m));
    memberList.appendChild(li);
  });
}

const recordBtn = $("recordBtn");
const recordPanel = $("recordPanel");
const recordTitle = $("recordTitle");
const recordList = $("recordList");
const recordMsg = $("recordMsg");
let recording = false;

function setRecordingUI(on) {
  recording = on;
  recordBtn.textContent = on ? "記録を停止" : "記録を開始";
  recordBtn.classList.toggle("on", on);
}

function fmtTime(ms) {
  return new Date(ms).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

async function openRecords(member) {
  if (!currentDetailChat) return;
  recordPanel.classList.remove("hidden");
  recordTitle.textContent = `${member.name} の発言`;
  recordList.innerHTML = "";
  setMsg(recordMsg, "読み込み中…");
  try {
    const data = await api(`/api/records?mid=${encodeURIComponent(currentDetailChat.mid)}&pid=${encodeURIComponent(member.pid)}`);
    setRecordingUI(data.recording);
    recordList.innerHTML = "";
    if (!data.messages.length) {
      setMsg(recordMsg, data.recording ? "まだ発言がありません" : "この人の発言はまだ記録されていません。「記録を開始」で記録を始めてください");
      return;
    }
    setMsg(recordMsg, "");
    data.messages.forEach((r) => {
      const li = document.createElement("li");
      const t = document.createElement("div");
      t.className = "log-time";
      t.textContent = fmtTime(r.at);
      const body = document.createElement("div");
      body.className = "log-text";
      body.textContent = r.text;
      li.append(t, body);
      recordList.appendChild(li);
    });
  } catch (err) {
    setMsg(recordMsg, err.message, "err");
  }
}

recordBtn.addEventListener("click", async () => {
  if (!currentDetailChat) return;
  recordBtn.disabled = true;
  try {
    const data = await api("/api/record", { chatMid: currentDetailChat.mid, on: !recording });
    setRecordingUI(data.recording);
    showToast(data.recording ? "記録を開始しました" : "記録を停止しました");
  } catch (err) {
    showToast(err.message, true);
  } finally {
    recordBtn.disabled = false;
  }
});

$("recordClose").addEventListener("click", () => recordPanel.classList.add("hidden"));
memberSearch.addEventListener("input", renderMembers);
roleFilter.addEventListener("change", renderMembers);

$("copyMidBtn").addEventListener("click", async () => {
  const mid = detailMid.textContent;
  if (!mid) return;
  try {
    await navigator.clipboard.writeText(mid);
    showToast("チャット ID をコピーしました");
  } catch {
    showToast("コピーに失敗しました", true);
  }
});

function closeDetail() {
  detailView.classList.add("hidden");
  composeView.classList.remove("hidden");
}

$("backBtn").addEventListener("click", closeDetail);

$("useTargetBtn").addEventListener("click", () => {
  if (!currentDetailChat) return;
  selectChat(currentDetailChat);
  closeDetail();
  textInput.focus();
});

async function loadChats() {
  chatList.innerHTML = "";
  setMsg(chatListMsg, "読み込み中…");
  try {
    const data = await api("/api/chats");
    chats = data.chats;
    renderChats();
    $("chatTotal").textContent = chats.length ? `全 ${chats.length} 件${data.partial ? "（一部を取得できませんでした。「更新」を押してください）" : ""}` : "";
  } catch (err) {
    setMsg(chatListMsg, err.message, "err");
  }
}

$("reloadChatsBtn").addEventListener("click", loadChats);
chatFilter.addEventListener("input", renderChats);

chatMidInput.addEventListener("input", () => {
  const v = chatMidInput.value.trim();
  const hit = chats.find((c) => c.mid === v);
  selectedMid = hit ? hit.mid : "";
  targetName.textContent = hit ? hit.name : (v ? "（手入力の ID）" : "未選択");
  renderChats();
  refreshDevRoomTags();
});

// ---------- 文字数カウンター ----------
textInput.addEventListener("input", () => {
  counter.textContent = `${textInput.value.length} / 500`;
});

// ---------- 送信 ----------
function addLog(chatName, text, ok, error) {
  logEmpty.classList.add("hidden");
  const li = document.createElement("li");
  li.className = ok ? "log-ok" : "log-err";
  const head = document.createElement("div");
  head.className = "log-head";
  const t = document.createElement("span");
  t.className = "log-time";
  t.textContent = timeNow();
  const mark = document.createElement("span");
  mark.className = "log-mark";
  mark.textContent = ok ? "✓ 送信" : "✕ 失敗";
  head.append(t, mark);
  const who = document.createElement("div");
  who.className = "log-target";
  who.textContent = chatName;
  const body = document.createElement("div");
  body.className = "log-text";
  body.textContent = ok ? text : `${text}（${error}）`;
  li.append(head, who, body);
  sendLog.prepend(li);
}

const burstCount = $("burstCount");
const burstInterval = $("burstInterval");
const stopBtn = $("stopBtn");
const MIN_INTERVAL = 4;
const NOTE_MIN_INTERVAL = 0.5;
const NOTE_DEFAULT_INTERVAL = 4;
const MAX_COUNT = 100;
let stopRequested = false;

function readBurst() {
  let count = parseInt(burstCount.value, 10);
  if (!Number.isFinite(count) || count < 1) count = 1;
  if (count > MAX_COUNT) count = MAX_COUNT;
  let interval = parseFloat(burstInterval.value);
  if (!Number.isFinite(interval)) interval = MIN_INTERVAL;
  if (interval < MIN_INTERVAL) interval = MIN_INTERVAL;
  burstCount.value = count;
  burstInterval.value = interval;
  return { count, interval };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function submitSend() {
  const chatMid = chatMidInput.value.trim();
  const text = textInput.value.trim();
  if (!chatMid || !text) return;
  const chatName = targetName.textContent;
  const { count, interval } = readBurst();
  const useSignature = $("signature").checked;
  if (count > 1 && !confirm(`「${chatName}」に ${count} 回、${interval} 秒間隔で送ります。よろしいですか？`)) return;
  stopRequested = false;
  sendBtn.disabled = true;
  stopBtn.classList.toggle("hidden", count === 1);
  setMsg(sendMsg, "");
  let sent = 0;
  localSends++;
  for (let i = 0; i < count; i++) {
    if (stopRequested) break;
    sendBtn.classList.remove("firing", "loading");
    void sendBtn.offsetWidth;
    sendBtn.classList.add("firing", "loading");
    setMsg(sendMsg, `送信中… ${i + 1} / ${count}`);
    try {
      await api("/api/send", { chatMid, text, signature: useSignature });
      addLog(chatName, text, true);
      sent++;
    } catch (err) {
      addLog(chatName, text, false, err.message);
      setMsg(sendMsg, err.message, "err");
      showToast(err.message, true);
      break;
    }
    if (i < count - 1 && !stopRequested) await sleep(interval * 1000);
  }
  localSends--;
  if (sent > 0) {
    setMsg(sendMsg, stopRequested ? `停止しました（${sent} 回送信）` : `${sent} 回送信しました`, "ok");
    showToast(`${sent} 回送信しました`);
    textInput.value = "";
    counter.textContent = "0 / 500";
  }
  sendBtn.disabled = false;
  sendBtn.classList.remove("loading");
  stopBtn.classList.add("hidden");
  stopRequested = false;
}

stopBtn.addEventListener("click", () => {
  stopRequested = true;
  setMsg(sendMsg, "停止しています…");
});
sendForm.addEventListener("submit", (e) => { e.preventDefault(); submitSend(); });
textInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    sendForm.requestSubmit();
  }
});

// ---------- is.gd 短縮URL ----------
const shortUrlInput = $("shortUrlInput");
const shortUrlTitle = $("shortUrlTitle");
const shortUrlCustom = $("shortUrlCustom");
const shortenerBtn = $("shortenerBtn");
const shortenerMsg = $("shortenerMsg");
const shortenerResult = $("shortenerResult");
const shortenedUrl = $("shortenedUrl");
const shortUrlHistory = $("shortUrlHistory");
const shortUrlEmpty = $("shortUrlEmpty");
let currentShortUrl = "";

function renderShortUrlHistory(items) {
  shortUrlHistory.replaceChildren();
  const rows = Array.isArray(items) ? items : [];
  shortUrlEmpty.classList.toggle("hidden", rows.length > 0);
  for (const item of rows) {
    const li = document.createElement("li");
    li.className = "shortener-history-item";
    const title = document.createElement("strong");
    title.textContent = item.title || "短縮URL";
    const short = document.createElement("a");
    short.href = item.shortUrl;
    short.target = "_blank";
    short.rel = "noopener noreferrer";
    short.textContent = item.shortUrl;
    const original = document.createElement("span");
    original.textContent = item.originalUrl;
    const date = document.createElement("time");
    date.textContent = item.createdAt ? new Date(item.createdAt).toLocaleString("ja-JP") : "";
    li.append(title, short, original, date);
    shortUrlHistory.append(li);
  }
}

async function loadShortUrlHistory() {
  try {
    const data = await api("/api/shortener/history");
    renderShortUrlHistory(data.history);
  } catch (err) {
    setMsg(shortenerMsg, `履歴を読み込めませんでした: ${err.message}`, "err");
  }
}

shortenerBtn.addEventListener("click", async () => {
  const originalUrl = shortUrlInput.value.trim();
  const title = shortUrlTitle.value.trim();
  const customCode = shortUrlCustom.value.trim();
  if (!originalUrl) {
    setMsg(shortenerMsg, "短縮するURLを入力してください", "err");
    shortUrlInput.focus();
    return;
  }
  try {
    const parsed = new URL(originalUrl);
    if (!["http:", "https:"].includes(parsed.protocol)) throw new Error();
  } catch {
    setMsg(shortenerMsg, "http:// または https:// から始まる正しいURLを入力してください", "err");
    shortUrlInput.focus();
    return;
  }
  if (customCode && !/^[A-Za-z0-9_]{5,30}$/.test(customCode)) {
    setMsg(shortenerMsg, "カスタムコードは英数字と _ の5〜30文字で入力してください", "err");
    shortUrlCustom.focus();
    return;
  }
  shortenerBtn.disabled = true;
  shortenerBtn.classList.add("loading");
  setMsg(shortenerMsg, "is.gdで短縮しています…");
  shortenerResult.classList.add("hidden");
  try {
    const data = await api("/api/shortener", { originalUrl, title, customCode });
    currentShortUrl = data.shortUrl;
    shortenedUrl.textContent = currentShortUrl;
    shortenerResult.classList.remove("hidden");
    setMsg(shortenerMsg, data.cached ? "発行済みのURLを履歴から再利用しました" : "短縮URLを発行しました", "ok");
    await loadShortUrlHistory();
  } catch (err) {
    setMsg(shortenerMsg, err.message, "err");
  } finally {
    shortenerBtn.disabled = false;
    shortenerBtn.classList.remove("loading");
  }
});

$("copyShortUrlBtn").addEventListener("click", async () => {
  if (!currentShortUrl) return;
  try {
    await navigator.clipboard.writeText(currentShortUrl);
    showToast("短縮URLをコピーしました");
  } catch {
    setMsg(shortenerMsg, "コピーできませんでした。URLを選択してコピーしてください", "err");
  }
});
$("reloadShortUrlsBtn").addEventListener("click", loadShortUrlHistory);
loadShortUrlHistory();

// ---------- 管理者ツール ----------
const adminChatList = $("adminChatList");
const adminToolMsg = $("adminToolMsg");
const adminDialog = $("adminConfirm");
const ADMIN_TITLE = {
  kick: "選択した人を強制退会させますか？",
  "kick-all": "一般メンバー全員を強制退会させますか？",
  notes: "選択したノートを削除しますか？",
  "notes-all": "すべてのノートを削除しますか？",
  nuke: "この OC を全消しして、オールミュートを始めますか？",
};
const ADMIN_JOB_LABEL = { kick: "強制退会", notes: "ノート削除", nuke: "全消し", meta: "全管理OCメタ解析" };
let adminChats = [];
let adminChat = null;
let adminMembers = [];
let adminNotes = [];
let adminNoteCursor = "";
let adminPending = null;
let adminJobTimer = null;
let adminMuted = new Map(); // chatMid → deleted 件数
let adminJobRunning = false;
let adminTab = "members";
let adminAccount = "";
let adminProtected = new Map(); // PID → { name, chatName }

// ---- 保護リストと操作ログ（このブラウザに、アカウントごとに保存） ----
const ADMIN_LOG_MAX = 1000;
const ADMIN_PROTECT_MAX = 500;
const adminKey = (name) => `lt_admin_${name}:${adminAccount}`;

function adminLoad(name, fallback) {
  try {
    return JSON.parse(localStorage.getItem(adminKey(name))) ?? fallback;
  } catch {
    return fallback;
  }
}

function adminSave(name, value) {
  try {
    localStorage.setItem(adminKey(name), JSON.stringify(value));
    return true;
  } catch {
    showToast("ブラウザに保存できませんでした", true);
    return false;
  }
}

function setAdminAccount(account) {
  if (!account || account === adminAccount) return false;
  adminAccount = account;
  adminProtected = new Map(adminLoad("protected", []));
  renderAdminLog();
  return true;
}

function toggleAdminProtect(m) {
  // 別のタブでの変更を消さないよう、保存済みの内容を読み直してから変える
  const next = new Map(adminLoad("protected", []));
  if (adminProtected.has(m.pid)) next.delete(m.pid);
  else if (next.size >= ADMIN_PROTECT_MAX) return showToast(`保護できるのは ${ADMIN_PROTECT_MAX} 人までです`, true);
  else next.set(m.pid, { name: m.name, chatName: adminChat.name });
  if (!adminSave("protected", [...next])) return;
  adminProtected = next;
  adminPickedMembers.delete(m.pid);
  renderAdminMembers();
}

// サーバーの結果のうち、まだ記録していない分だけを足す
function saveAdminResults(job, from, results) {
  const seen = adminLoad("seen", {});
  if ((seen.id === job.id ? seen.n : 0) !== from || !results.length) return;
  const rows = results.map((r) => ({ ...r, type: job.type, chatName: job.chatName, chatMid: job.chatMid }));
  if (!adminSave("log", [...rows.reverse(), ...adminLoad("log", [])].slice(0, ADMIN_LOG_MAX))) return;
  adminSave("seen", { id: job.id, n: from + results.length });
  renderAdminLog();
}

function renderAdminLog() {
  const log = adminAccount ? adminLoad("log", []) : [];
  $("adminLogCount").textContent = log.length ? `(${log.length})` : "";
  $("adminLogEmpty").classList.toggle("hidden", log.length > 0);
  $("adminLogClear").disabled = log.length === 0;
  $("adminLogList").replaceChildren(...log.map((r) => {
    const li = document.createElement("li");
    li.className = r.ok ? "admin-row locked-log" : "admin-row locked-log failed";
    const text = document.createElement("span");
    text.className = "admin-row-text";
    text.textContent = `${ADMIN_JOB_LABEL[r.type]}${r.ok ? "" : "（失敗）"}: ${r.name}`;
    const small = document.createElement("small");
    small.textContent = `${fmtTime(r.at)} ・ ${r.chatName} ・ ${r.id}${r.error ? ` ・ ${r.error}` : ""}`;
    text.append(small);
    li.append(text);
    return li;
  }));
}
const adminPickedMembers = new Set();
const adminPickedNotes = new Set();

// ログアウト時に、前のアカウントの内容を残さない
function resetAdminTool() {
  clearTimeout(adminJobTimer);
  adminJobRunning = false;
  adminAccount = "";
  adminProtected = new Map();
  adminChats = [];
  adminChat = null;
  adminMembers = [];
  adminNotes = [];
  adminPickedMembers.clear();
  adminPickedNotes.clear();
  adminDialog.close();
  adminChatList.replaceChildren();
  $("adminTarget").value = "";
  $("adminChatCount").textContent = "";
  adminMuted = new Map();
  renderAdminMute();
  $("adminMemberCount").textContent = "";
  renderAdminMembers();
  renderAdminNotes();
  renderAdminLog();
  $("adminJob").classList.add("hidden");
}

function renderAdminMute() {
  const el = $("adminMuteState");
  const on = adminChat && adminMuted.has(adminChat.mid);
  el.classList.toggle("hidden", !on);
  if (on) $("adminMuteText").textContent = `🔇 オールミュート中（自動削除 ${adminMuted.get(adminChat.mid)} 件）`;
}

async function loadAdminMutes() {
  try {
    const { muted } = await api("/api/admin/mutes");
    adminMuted = new Map(muted.map((m) => [m.chatMid, m.deleted]));
  } catch {
    return;
  }
  renderAdminChats();
  renderAdminMute();
}

function openAdminTool() {
  if (!adminChats.length) loadAdminChats();
  if (!adminChat) setMsg($("adminMemberMsg"), "上からオープンチャットを選んでください");
  if (!adminChat) setMsg($("adminNoteMsg"), "上からオープンチャットを選んでください");
  updateAdminButtons();
  loadAdminMutes();
  pollAdminJob();
}

async function loadAdminChats() {
  const btn = $("loadAdminChatsBtn");
  if (btn.disabled) return;
  btn.disabled = true;
  setMsg(adminToolMsg, "管理しているオープンチャットを確認中…");
  try {
    const data = await api("/api/admin/chats");
    setAdminAccount(data.account);
    adminChats = data.chats;
    renderAdminChats();
    const note = data.failed ? `（${data.failed} 件は権限を確認できませんでした）` : "";
    setMsg(adminToolMsg, (adminChats.length ? "" : "管理者・副管理者のオープンチャットはありません") + note);
  } catch (err) {
    setMsg(adminToolMsg, err.message, "err");
  } finally {
    btn.disabled = false;
  }
}

function roleBadge(role) {
  const [label, cls] = ROLE_LABEL[role] || ["不明", "member"];
  const badge = document.createElement("span");
  badge.className = `role role-${cls}`;
  badge.textContent = label;
  return badge;
}

function renderAdminChats() {
  $("adminChatCount").textContent = adminChats.length ? `(${adminChats.length})` : "";
  adminChatList.replaceChildren(...adminChats.map((chat) => {
    const li = document.createElement("li");
    li.classList.toggle("selected", adminChat?.mid === chat.mid);
    const top = document.createElement("div");
    top.className = "member-top";
    const name = document.createElement("span");
    name.className = "chat-name";
    name.textContent = chat.name;
    top.append(name, roleBadge(chat.role));
    if (adminMuted.has(chat.mid)) {
      const muteTag = document.createElement("span");
      muteTag.className = "role role-admin";
      muteTag.textContent = "🔇 ミュート中";
      top.append(muteTag);
    }
    const mid = document.createElement("code");
    mid.className = "chat-mid";
    mid.textContent = chat.mid;
    li.append(top, mid);
    li.addEventListener("click", () => {
      adminChat = chat;
      $("adminTarget").value = chat.mid;
      selectChat(chat);
      renderAdminChats();
      loadAdminMembers();
      loadAdminNotes(false);
      renderAdminMute();
    });
    return li;
  }));
}

function adminRow(set, id, title, sub, enabled, extra) {
  const li = document.createElement("li");
  const row = document.createElement("label");
  row.className = enabled ? "admin-row" : "admin-row locked";
  const box = document.createElement("input");
  box.type = "checkbox";
  box.disabled = !enabled;
  box.checked = set.has(id);
  box.addEventListener("change", () => {
    if (box.checked) set.add(id);
    else set.delete(id);
    updateAdminButtons();
  });
  const text = document.createElement("span");
  text.className = "admin-row-text";
  text.textContent = title;
  const small = document.createElement("small");
  small.textContent = sub;
  text.append(small);
  row.append(box, text);
  if (extra) row.append(extra);
  li.append(row);
  return li;
}

// 見た目がほぼ同じ名前をそろえる（全角半角・大文字小文字・空白・見えない文字の違いを無視）
const adminNorm = (v) => v.normalize("NFKC").toLowerCase().replace(/[\s\p{Cf}]/gu, "");

function shownAdminMembers() {
  const words = $("adminMemberSearch").value.split(/[、,，]/).map(adminNorm).filter(Boolean);
  const filter = $("adminMemberFilter").value;
  const sort = filter === "same" ? "name" : $("adminMemberSort").value;
  const known = (m) => m.role !== null && m.name !== "(名前なし)";
  const counts = new Map();
  if (filter === "same") {
    for (const m of adminMembers) if (known(m)) counts.set(adminNorm(m.name), (counts.get(adminNorm(m.name)) || 0) + 1);
  }
  const shown = adminMembers.filter((m) => {
    const name = adminNorm(m.name);
    if (words.length && !words.some((w) => name.includes(w) || m.pid.toLowerCase().includes(w))) return false;
    if (filter === "same") return known(m) && counts.get(name) > 1;
    if (filter === "protected") return adminProtected.has(m.pid);
    if (filter !== "all") return m.joinedAt > Date.now() - Number(filter) * 86400000;
    return true;
  });
  const newest = (a, b) => b.joinedAt - a.joinedAt;
  if (sort === "new") shown.sort(newest);
  if (sort === "name") shown.sort((a, b) => adminNorm(a.name).localeCompare(adminNorm(b.name), "ja") || newest(a, b));
  return shown;
}

const canPickMember = (m) => m.kickable && !adminProtected.has(m.pid);

function syncAdminAll(box, ids, set) {
  const n = ids.filter((id) => set.has(id)).length;
  box.disabled = ids.length === 0;
  box.checked = ids.length > 0 && n === ids.length;
  box.indeterminate = n > 0 && n < ids.length;
}

function toggleAdminAll(box, ids, set, render) {
  for (const id of ids) {
    if (box.checked) set.add(id);
    else set.delete(id);
  }
  render();
}

const adminMemberIds = () => shownAdminMembers().filter(canPickMember).map((m) => m.pid);
const adminNoteIds = () => adminNotes.map((n) => n.postId);

function showAdminTab(tab) {
  adminTab = tab;
  for (const [key, id] of [["members", "Members"], ["notes", "Notes"], ["log", "Log"]]) {
    const on = key === tab;
    $(`adminTab${id}`).classList.toggle("on", on);
    $(`adminTab${id}`).setAttribute("aria-selected", String(on));
    $(`adminPane${id}`).classList.toggle("hidden", !on);
    $(`adminOps${id}`).classList.toggle("hidden", !on);
  }
  updateAdminButtons();
}

function updateAdminButtons() {
  const m = adminPickedMembers.size;
  const n = adminPickedNotes.size;
  const ids = adminMemberIds();
  const hiddenCount = m - ids.filter((id) => adminPickedMembers.has(id)).length;
  $("adminPicked").textContent = {
    members: `選択中: ${m} 人${hiddenCount ? `（うち表示外 ${hiddenCount} 人）` : ""}`,
    notes: `選択中: ${n} 件`,
    log: "操作ログ",
  }[adminTab];
  $("adminUnpick").classList.toggle("hidden", !{ members: m, notes: n }[adminTab]);
  $("adminKickAllBtn").disabled = !adminChat;
  $("adminNotesAllBtn").disabled = !adminChat;
  $("adminNukeBtn").disabled = !adminChat;
  syncAdminAll($("adminMembersAll"), ids, adminPickedMembers);
  syncAdminAll($("adminNotesAll"), adminNoteIds(), adminPickedNotes);
  $("adminKickBtn").disabled = m === 0;
  $("adminKickBtn").textContent = m ? `選択した ${m} 人を強制退会` : "選択した人を強制退会";
  $("adminNotesDelBtn").disabled = n === 0;
  $("adminNotesDelBtn").textContent = n ? `選択した ${n} 件のノートを削除` : "選択したノートを削除";
}

function renderAdminMembers() {
  const shown = shownAdminMembers();
  $("adminMemberList").replaceChildren(...shown.map((m) => {
    const isProtected = adminProtected.has(m.pid);
    const extra = document.createElement("span");
    extra.className = "admin-row-extra";
    extra.append(roleBadge(m.role));
    if (m.kickable) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = isProtected ? "admin-shield on" : "admin-shield";
      btn.textContent = isProtected ? "保護中" : "保護";
      btn.setAttribute("aria-pressed", String(isProtected));
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        toggleAdminProtect(m);
      });
      extra.append(btn);
    }
    const joined = m.joinedAt ? `参加 ${new Date(m.joinedAt).toLocaleString("ja-JP", { dateStyle: "short", timeStyle: "short" })}` : "参加日 不明";
    return adminRow(adminPickedMembers, m.pid, m.me ? `${m.name}（自分）` : m.name, `${joined} ・ ${m.pid}`, canPickMember(m), extra);
  }));
  $("adminMemberCount").textContent = adminMembers.length ? `(${shown.length === adminMembers.length ? "" : `${shown.length}/`}${adminMembers.length})` : "";
  if (adminMembers.length) setMsg($("adminMemberMsg"), shown.length ? "" : "条件に合うメンバーはいません");
  updateAdminButtons();
}

async function loadAdminMembers() {
  const chat = adminChat;
  if (!chat) return;
  adminMembers = [];
  adminPickedMembers.clear();
  $("adminMemberCount").textContent = "";
  renderAdminMembers();
  setMsg($("adminMemberMsg"), "メンバーを読み込み中…");
  try {
    const data = await api(`/api/admin/members?chatMid=${encodeURIComponent(chat.mid)}`);
    if (adminChat !== chat) return;
    adminMembers = data.members;
    setMsg($("adminMemberMsg"), adminMembers.length ? "" : "メンバーが見つかりませんでした");
    renderAdminMembers();
  } catch (err) {
    if (adminChat === chat) setMsg($("adminMemberMsg"), err.message, "err");
  }
}

function renderAdminNotes() {
  $("adminNoteList").replaceChildren(...adminNotes.map((n) => {
    const time = Number(n.createdTime) ? fmtTime(Number(n.createdTime)) : n.postId;
    return adminRow(adminPickedNotes, n.postId, n.text.slice(0, 80) || "（本文なし）", time, true);
  }));
  $("adminNoteCount").textContent = adminNotes.length ? `(${adminNotes.length}${adminNoteCursor ? "+" : ""})` : "";
  $("adminNotesMore").classList.toggle("hidden", !adminNoteCursor);
  updateAdminButtons();
}

async function loadAdminNotes(more) {
  const chat = adminChat;
  if (!chat) return;
  if (!more) {
    adminNotes = [];
    adminNoteCursor = "";
    adminPickedNotes.clear();
    renderAdminNotes();
  }
  setMsg($("adminNoteMsg"), "ノートを読み込み中…");
  $("adminNotesMore").disabled = true;
  try {
    const cursor = adminNoteCursor;
    const data = await api(`/api/notes-list?chatMid=${encodeURIComponent(chat.mid)}&cursor=${encodeURIComponent(cursor)}`);
    if (adminChat !== chat) return;
    const known = new Set(adminNotes.map((n) => n.postId));
    adminNotes.push(...data.notes.filter((n) => !known.has(n.postId)));
    adminNoteCursor = data.next === cursor ? "" : data.next;
    setMsg($("adminNoteMsg"), adminNotes.length ? "" : "ノートはありません");
    renderAdminNotes();
  } catch (err) {
    if (adminChat === chat) setMsg($("adminNoteMsg"), err.message, "err");
  } finally {
    $("adminNotesMore").disabled = false;
  }
}

// 実行前の確認。対象はサーバーが確定し、その内容をここに表示する。
async function askAdminConfirm(action, ids, btn, msgEl) {
  if (!adminChat) return;
  btn.disabled = true;
  setMsg(msgEl, "対象を確認中…");
  try {
    const p = await api("/api/admin/prepare", { action, chatMid: adminChat.mid, ids, protectedPids: [...new Map(adminLoad("protected", [])).keys()] });
    adminPending = p;
    const isKick = action.startsWith("kick");
    $("acTitle").textContent = ADMIN_TITLE[action];
    $("acChat").textContent = p.chatName;
    $("acMid").textContent = p.chatMid;
    const unit = isKick ? "人" : "件";
    $("acCount").textContent = action === "nuke"
      ? `${p.count} 件（メッセージ ${p.msgCount} ・ ノート ${p.noteCount}）`
      : `${p.count} ${unit}${p.skipped ? `（対象外 ${p.skipped} 人を除く）` : ""}${p.protectedCount ? `（保護中 ${p.protectedCount} 人を除く）` : ""}`;
    $("acNames").replaceChildren(...p.names.map((name) => {
      const li = document.createElement("li");
      li.textContent = name;
      return li;
    }));
    if (p.namesMore) {
      const li = document.createElement("li");
      li.textContent = `…ほか ${p.namesMore} 件`;
      $("acNames").append(li);
    }
    $("acRun").textContent = isKick ? `${p.count} 人を強制退会する` : action === "nuke" ? `${p.count} 件を全部消す` : `${p.count} 件を削除する`;
    $("acRun").disabled = false;
    setMsg($("acMsg"), "");
    setMsg(msgEl, "");
    adminDialog.showModal();
    $("acCancel").focus();
  } catch (err) {
    setMsg(msgEl, err.message, "err");
  } finally {
    btn.disabled = false;
    updateAdminButtons();
  }
}

$("acCancel").addEventListener("click", () => adminDialog.close());
$("acForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!adminPending || $("acRun").disabled) return;
  $("acRun").disabled = true;
  try {
    await pollAdminJob(); // 前の処理の記録を受け取り終えてから始める
    const exec = await api("/api/admin/execute", { token: adminPending.token });
    adminJobRunning = true; // すぐ終わる処理でも、完了後に一覧を読み直す
    adminDialog.close();
    if (exec && exec.muted) loadAdminMutes(); // オールミュートはすぐ有効になるので表示も即反映
    pollAdminJob();
  } catch (err) {
    setMsg($("acMsg"), err.message, "err");
  }
});

async function pollAdminJob() {
  clearTimeout(adminJobTimer);
  let job;
  try {
    const seen = adminLoad("seen", {});
    const data = await api(`/api/admin/job?id=${encodeURIComponent(seen.id ?? "")}&from=${seen.n ?? 0}`);
    if (setAdminAccount(data.account)) return pollAdminJob(); // 記録済みの位置を読み直す
    job = data.job;
    if (job) saveAdminResults(job, data.from, data.results);
  } catch {
    return;
  }
  $("adminJob").classList.toggle("hidden", !job);
  if (!job) return;
  const running = job.status === "running";
  const state = { running: "実行中", done: "完了", stopped: "停止しました", error: "中断" }[job.status];
  const reason = job.error ? ` ・ ${job.error}` : "";
  $("adminJobText").textContent = `${ADMIN_JOB_LABEL[job.type]} ${state}: ${job.done} / ${job.total}（成功 ${job.ok}・失敗 ${job.failed}）${reason}`;
  $("adminJobBar").max = job.total;
  $("adminJobBar").value = job.done;
  $("adminJobStop").classList.toggle("hidden", !running);
  if (running) {
    adminJobTimer = setTimeout(pollAdminJob, 1000);
  } else if (adminJobRunning) {
    if (job.type === "kick") loadAdminMembers();
    else loadAdminNotes(false);
    loadAdminMutes();
  }
  adminJobRunning = running;
}

$("adminJobStop").addEventListener("click", async () => {
  try {
    await api("/api/admin/job/stop", {});
    pollAdminJob();
  } catch (err) {
    showToast(err.message, true);
  }
});
$("loadAdminChatsBtn").addEventListener("click", loadAdminChats);
$("adminNukeBtn").addEventListener("click", (e) => askAdminConfirm("nuke", undefined, e.currentTarget, $("adminMemberMsg")));
$("adminMuteStopBtn").addEventListener("click", async (e) => {
  if (!adminChat) return;
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    await api("/api/admin/mute/stop", { chatMid: adminChat.mid });
    showToast("オールミュートを解除しました");
    await loadAdminMutes();
  } catch (err) {
    showToast(err.message, true);
  } finally {
    btn.disabled = false;
  }
});
$("adminMembersReload").addEventListener("click", loadAdminMembers);
$("adminMemberSearch").addEventListener("input", renderAdminMembers);
$("adminTabMembers").addEventListener("click", () => showAdminTab("members"));
$("adminTabNotes").addEventListener("click", () => showAdminTab("notes"));
$("adminTabLog").addEventListener("click", () => showAdminTab("log"));
$("adminMemberFilter").addEventListener("change", renderAdminMembers);
$("adminMemberSort").addEventListener("change", renderAdminMembers);
$("adminUnpick").addEventListener("click", () => {
  (adminTab === "members" ? adminPickedMembers : adminPickedNotes).clear();
  renderAdminMembers();
  renderAdminNotes();
});
$("adminLogClear").addEventListener("click", () => {
  if (!confirm("操作ログをすべて消しますか？元に戻せません。")) return;
  if (adminSave("log", [])) renderAdminLog();
});
$("adminMembersAll").addEventListener("change", (e) => toggleAdminAll(e.currentTarget, adminMemberIds(), adminPickedMembers, renderAdminMembers));
$("adminNotesAll").addEventListener("change", (e) => toggleAdminAll(e.currentTarget, adminNoteIds(), adminPickedNotes, renderAdminNotes));
$("adminNotesReload").addEventListener("click", () => loadAdminNotes(false));
$("adminNotesMore").addEventListener("click", () => loadAdminNotes(true));
$("adminKickBtn").addEventListener("click", (e) => askAdminConfirm("kick", [...adminPickedMembers], e.currentTarget, $("adminMemberMsg")));
$("adminKickAllBtn").addEventListener("click", (e) => askAdminConfirm("kick-all", undefined, e.currentTarget, $("adminMemberMsg")));
$("adminNotesDelBtn").addEventListener("click", (e) => askAdminConfirm("notes", [...adminPickedNotes], e.currentTarget, $("adminNoteMsg")));
$("adminNotesAllBtn").addEventListener("click", (e) => askAdminConfirm("notes-all", undefined, e.currentTarget, $("adminNoteMsg")));

// ---------- ダッシュボード ----------
// 開発者ダッシュボード（LINE OpenChatRoom解析 と配下のRoom）でだけ背景アニメーションを出す
const DEV_BG_PANELS = new Set(["roomlab", "metainspect", "btcli", "memberlab", "adlab"]);
function setDevBackdrop(name) {
  document.body.classList.toggle("dev-space", DEV_BG_PANELS.has(name));
}
const dash = $("dash");
const dashBack = $("dashBack");
const isChatMid = (v) => typeof v === "string" && /^m[0-9A-Za-z]{10,}$/.test(v);

// 解析Room（#roomTiles に入っている tile）なら、戻り先は LINE OpenChatRoom解析 のダッシュボード
function roomParentOf(name) {
  const tile = document.querySelector(`#roomTiles .tile[data-panel="${CSS.escape(name)}"]`);
  return tile ? "roomlab" : "";
}

function openPanel(name) {
  closeDetail();
  if (name !== "btcli" && typeof cliMetaWatchStop === "function") cliMetaWatchStop(true);
  if (name === "metainspect") openMetaPanel();
  if (name === "memberlab") openMemberPanel();
  if (name === "btcli") openCliPanel();
  if (name === "adlab") renderAdLab();
  if (name === "notesearch") fillNoteRooms();
  if (name === "admintool") openAdminTool();
  if (name === "readcheck") openReadCheck();
  if (name === "guard") openGuardPanel();
  if (name === "access") openAccessPanel();
  if (name === "report") openReportPanel();
  if (name === "schedule") {
    $("schedChat").value = chatMidInput.value.trim();
    loadSchedule();
  }
  if (name === "overview") loadOverview();
  const targetPanel = document.querySelector(`.panel[data-panel="${name}"]`);
  if (!targetPanel) return;
  setDevBackdrop(name);
  sendCard.classList.toggle("admin-mode", name === "admintool");
  dash.classList.add("hidden");
  dashBack.classList.remove("hidden");
  dashBack.textContent = roomParentOf(name) ? "← Room一覧に戻る" : "← 機能一覧に戻る";
  $("targetBar").classList.toggle("hidden", !(name === "send" || name === "note" || name === "mentionattack" || name === "readcheck" || name === "metainspect" || name === "memberlab" || name === "btcli"));
  document.querySelectorAll(".panel").forEach((panel) => {
    panel.classList.toggle("on", panel === targetPanel);
  });
  if (name === "mentionattack") {
    const mid = chatMidInput.value.trim();
    if (!isChatMid(mid)) {
      setMsg($("mentionAttackMsg"), "左の「参加中のオープンチャット」から m... の部屋を選んでください", "err");
    } else {
      setMsg($("mentionAttackMsg"), "");
      ensureMentionMembers(mid, false).catch((err) => setMsg($("mentionAttackMsg"), err.message, "err"));
    }
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function showDashboard() {
  setDevBackdrop("");
  sendCard.classList.remove("admin-mode");
  document.querySelectorAll(".panel").forEach((p) => p.classList.remove("on"));
  $("targetBar").classList.add("hidden");
  dash.classList.remove("hidden");
  dashBack.classList.add("hidden");
}

document.querySelectorAll(".tile").forEach((tile) => {
  tile.addEventListener("click", () => openPanel(tile.dataset.panel));
});
// 解析Roomの中では Room一覧へ、それ以外は機能一覧へ戻る
function goBackFromPanel() {
  const on = document.querySelector(".panel.on");
  const parent = on ? roomParentOf(on.dataset.panel) : "";
  if (parent) openPanel(parent);
  else showDashboard();
}
dashBack.addEventListener("click", goBackFromPanel);

// ---------- 広告（広告枠） ----------
// ads.json（サーバー）＋ localStorage の自作広告を、4つの枠にローテーション表示する
const AD_SLOTS = ["top", "dash", "dev", "meta"];
const AD_SLOT_LABEL = { top: "上バー", dash: "機能一覧", dev: "Room一覧", meta: "メタ解析" };
const AD_CUSTOM_KEY = "byakuya.ads.custom.v1";
const AD_OFF_KEY = "byakuya.ads.off.v1";
const AD_STATS_KEY = "byakuya.ads.stats.v1";
const AD_HIDE_KEY = "byakuya.ads.hide.v1";
const AD_DEFAULT_ROTATE_MS = 6500;
let adServer = [];
let adRotateMs = AD_DEFAULT_ROTATE_MS;
let adTimer = 0;
let adStarted = false;
let adPaused = false;
const adIndex = new Map();
const adSeen = new Set();

function adReadJson(store, key, fallback) {
  try {
    const v = JSON.parse(store.getItem(key) || "null");
    return v == null ? fallback : v;
  } catch { return fallback; }
}
function adWriteJson(store, key, val) {
  try { store.setItem(key, JSON.stringify(val)); } catch { /* 保存できない環境では諦める */ }
}
function adNormalize(raw) {
  const a = raw && typeof raw === "object" ? raw : {};
  const act = a.action && typeof a.action === "object" ? a.action : {};
  const type = act.type === "url" || act.type === "shop" || act.type === "panel" || act.type === "menu" ? act.type : "panel";
  const slots = Array.isArray(a.slots) ? a.slots.map(String).filter((s) => AD_SLOTS.includes(s)) : [];
  const accent = /^#[0-9a-fA-F]{3,8}$/.test(String(a.accent || "")) ? String(a.accent) : "#38bdff";
  return {
    id: String(a.id || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40),
    emoji: String(a.emoji || "📣").slice(0, 8),
    badge: String(a.badge || "PR").slice(0, 12),
    title: String(a.title || "").slice(0, 80),
    body: String(a.body || "").slice(0, 200),
    cta: String(a.cta || "開く").slice(0, 20),
    accent,
    slots: slots.length ? slots : ["top"],
    action: type === "url"
      ? { type, url: /^https?:\/\//i.test(String(act.url || "")) ? String(act.url).slice(0, 500) : "" }
      : type === "panel"
        ? { type, panel: String(act.panel || "roomlab").slice(0, 40) }
        : type === "menu"
          ? { type, image: /^(https?:\/\/|\/img\/[A-Za-z0-9._-]+$)/i.test(String(act.image || "")) ? String(act.image).slice(0, 500) : "" }
          : { type },
    active: a.active !== false,
  };
}
function adCustomList() {
  const v = adReadJson(localStorage, AD_CUSTOM_KEY, []);
  return Array.isArray(v) ? v.map(adNormalize).filter((a) => a.id) : [];
}
function adOffSet() {
  const v = adReadJson(localStorage, AD_OFF_KEY, []);
  return new Set(Array.isArray(v) ? v.map(String) : []);
}
function adServerList() {
  return Array.isArray(adServer) ? adServer.map(adNormalize).filter((a) => a.id) : [];
}
function adEveryAd() {
  const custom = adCustomList();
  const customIds = new Set(custom.map((a) => a.id));
  return [...custom, ...adServerList().filter((a) => !customIds.has(a.id))];
}
function adAllAds() {
  const off = adOffSet();
  return adEveryAd().filter((a) => a.active && !off.has(a.id));
}
function adHiddenSets() {
  const v = adReadJson(sessionStorage, AD_HIDE_KEY, []);
  return new Set(Array.isArray(v) ? v.map(String) : []);
}
function adSlotAds(slot) {
  const hidden = adHiddenSets();
  return adAllAds().filter((a) => a.slots.includes(slot) && !hidden.has(slot + ":" + a.id));
}
function adSlotsText(slots) {
  return slots.map((s) => AD_SLOT_LABEL[s] || s).join(" / ");
}
function adStatsMap() {
  const v = adReadJson(localStorage, AD_STATS_KEY, {});
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
}
function adBump(id, field) {
  const m = adStatsMap();
  const s = m[id] && typeof m[id] === "object" ? m[id] : { imp: 0, click: 0 };
  s[field] = Number(s[field] || 0) + 1;
  m[id] = s;
  adWriteJson(localStorage, AD_STATS_KEY, m);
}
function adStatsTotals() {
  const m = adStatsMap();
  let imp = 0, click = 0;
  for (const id of Object.keys(m)) { imp += Number(m[id]?.imp || 0); click += Number(m[id]?.click || 0); }
  return { imp, click };
}
// 広告を押したときに開く Shop メニュー（画像の内容をそのまま HTML 化）
const SHOP_MENU = {
  title: "Menu",
  subtitle: "メニュー",
  qrNote: "追加はこちらから",
  qrImage: "/img/support-qr.png",
  sections: [
    { heading: "LINE関係", items: [
      { name: "LINE垢(1)", price: "2,500円" },
      { name: "LINE垢作成方法(1)", price: "4,500円" },
      { name: "iPhoneで2つのLINEが使えるファイル(2)", price: "2,000円" },
      { name: "↑のやり方のみ(2)", price: "4,500円" },
      { name: "垢作成方法+iPhone複垢ファイル+やり方", price: "10,000円", note: "↓1,000円お得↓" },
    ] },
    { heading: "SMS認証", items: [
      { name: "LINE SMS認証(2)", price: "2,500円" },
      { name: "他のSMS認証(2)", price: "2,000円" },
      { name: "捨てGmail作成サイト(1)", price: "500円" },
      { name: "Google垢無限作成方法(1)", price: "500円" },
      { name: "PayPay支払い可能なメン爆サイト(1)", price: "500円" },
      { name: "無限PayPay（PayPay送金URLを無限に作成）(1)", price: "100円" },
      { name: "PayPay増殖方法(1)", price: "350円" },
    ] },
  ],
  notesTitle: "支払い方法・注意点",
  notes: [
    "支払いは基本PayPayでお願いします。",
    "PayPay以外は手数料として10%UPします。",
    "ここのshopが詐欺などをした場合は、「ゆっきー、ZERO、hataqu」などが責任を取ります。",
    "お金欲しい人はあきとの案件あるので言ってください。",
    "基本返金はできません。",
  ],
};
function renderShopMenu(body, imageUrl) {
  if (!body) return;
  body.replaceChildren();
  if (imageUrl) {
    const img = document.createElement("img");
    img.className = "sm-image";
    img.src = imageUrl;
    img.alt = "Shop メニュー";
    body.append(img);
    return;
  }
  const head = document.createElement("div");
  head.className = "sm-head";
  const title = document.createElement("div");
  title.className = "sm-title";
  const t = document.createElement("b");
  t.id = "shopMenuTitle";
  t.textContent = SHOP_MENU.title;
  const sub = document.createElement("span");
  sub.textContent = SHOP_MENU.subtitle;
  title.append(t, sub);
  head.append(title);
  if (SHOP_MENU.qrImage || SHOP_MENU.qrNote) {
    const qr = document.createElement("div");
    qr.className = "sm-qr";
    const qn = document.createElement("span");
    qn.className = "sm-qr-note";
    qn.textContent = SHOP_MENU.qrNote;
    qr.append(qn);
    if (SHOP_MENU.qrImage) {
      const qi = document.createElement("img");
      qi.src = SHOP_MENU.qrImage;
      qi.alt = "追加用QRコード";
      qi.loading = "lazy";
      qr.append(qi);
    }
    head.append(qr);
  }
  body.append(head);
  for (const sec of SHOP_MENU.sections) {
    const s = document.createElement("section");
    s.className = "sm-sec";
    const h = document.createElement("h4");
    h.className = "sm-sec-title";
    h.textContent = sec.heading;
    const ul = document.createElement("ul");
    ul.className = "sm-items";
    for (const it of sec.items) {
      const li = document.createElement("li");
      li.className = "sm-item";
      const nm = document.createElement("span");
      nm.className = "sm-item-name";
      nm.textContent = it.name;
      const pw = document.createElement("span");
      pw.className = "sm-price";
      if (it.note) {
        const n = document.createElement("small");
        n.className = "sm-item-note";
        n.textContent = it.note;
        pw.append(n);
      }
      const pr = document.createElement("span");
      pr.className = "sm-price-val";
      pr.textContent = it.price;
      pw.append(pr);
      li.append(nm, pw);
      ul.append(li);
    }
    s.append(h, ul);
    body.append(s);
  }
  const notes = document.createElement("section");
  notes.className = "sm-sec sm-notes-sec";
  const nh = document.createElement("h4");
  nh.className = "sm-sec-title";
  nh.textContent = SHOP_MENU.notesTitle;
  const nw = document.createElement("div");
  nw.className = "sm-notes";
  for (const line of SHOP_MENU.notes) {
    const p = document.createElement("p");
    p.textContent = line;
    nw.append(p);
  }
  notes.append(nh, nw);
  body.append(notes);
}
function openShopMenu(act) {
  const ov = $("shopMenuOverlay");
  if (!ov) return;
  const body = $("shopMenuBody");
  const image = act && act.image ? String(act.image) : "";
  renderShopMenu(body, /^(https?:\/\/|\/img\/)/i.test(image) ? image : "");
  ov.classList.remove("is-closing");
  ov.style.display = "flex";
  $("shopMenuClose")?.focus();
}
function closeShopMenu() {
  const ov = $("shopMenuOverlay");
  if (!ov || ov.style.display === "none") return;
  ov.style.display = "none";
}
function adAct(ad) {
  const act = ad.action || {};
  if (act.type === "url") {
    if (/^https?:\/\//i.test(act.url || "")) window.open(act.url, "_blank", "noopener,noreferrer");
    return;
  }
  if (act.type === "menu") { if (typeof openShopMenu === "function") openShopMenu(act); return; }
  if (act.type === "shop") { if (typeof openShop === "function") openShop(); return; }
  const name = act.panel || "";
  if (name && document.querySelector('.panel[data-panel="' + CSS.escape(name) + '"]')) {
    if (typeof sendCard !== "undefined" && sendCard) sendCard.classList.remove("hidden");
    openPanel(name);
  }
}
$("shopMenuClose")?.addEventListener("click", closeShopMenu);
$("shopMenuOverlay")?.addEventListener("click", (e) => { if (e.target === $("shopMenuOverlay")) closeShopMenu(); });
function adRender(slot) {
  const el = document.querySelector('[data-ad-slot="' + slot + '"]');
  if (!el) return;
  const list = adSlotAds(slot);
  if (!list.length) { el.hidden = true; el.replaceChildren(); return; }
  el.hidden = false;
  const idx = (adIndex.get(slot) || 0) % list.length;
  adIndex.set(slot, idx);
  const ad = list[idx];
  const seenKey = slot + ":" + ad.id;
  if (!adSeen.has(seenKey)) { adSeen.add(seenKey); adBump(ad.id, "imp"); }

  const card = document.createElement("div");
  card.className = "ad-card";
  card.style.setProperty("--ad-accent", ad.accent);

  const main = document.createElement("button");
  main.type = "button";
  main.className = "ad-main";
  main.title = ad.title + " — " + ad.cta;
  const ico = document.createElement("span");
  ico.className = "ad-ico";
  ico.textContent = ad.emoji;
  const txt = document.createElement("span");
  txt.className = "ad-txt";
  const title = document.createElement("b");
  title.className = "ad-title";
  title.textContent = ad.title || "(無題)";
  txt.append(title);
  if (ad.body) {
    const bodyEl = document.createElement("span");
    bodyEl.className = "ad-body";
    bodyEl.textContent = ad.body;
    txt.append(bodyEl);
  }
  const cta = document.createElement("span");
  cta.className = "ad-cta";
  cta.textContent = ad.cta;
  main.append(ico, txt, cta);
  main.addEventListener("click", () => { adBump(ad.id, "click"); adAct(ad); renderAdLab(); });

  const side = document.createElement("span");
  side.className = "ad-side";
  const tag = document.createElement("span");
  tag.className = "ad-tag";
  tag.textContent = ad.badge ? "広告 · " + ad.badge : "広告";
  side.append(tag);
  if (list.length > 1) {
    const dots = document.createElement("span");
    dots.className = "ad-dots";
    for (let i = 0; i < list.length; i++) {
      const d = document.createElement("i");
      if (i === idx) d.className = "on";
      dots.append(d);
    }
    side.append(dots);
  }
  const close = document.createElement("button");
  close.type = "button";
  close.className = "ad-close";
  close.setAttribute("aria-label", "この広告を隠す");
  close.textContent = "✕";
  close.addEventListener("click", (e) => {
    e.stopPropagation();
    const hidden = adHiddenSets();
    hidden.add(seenKey);
    adWriteJson(sessionStorage, AD_HIDE_KEY, [...hidden]);
    adRender(slot);
  });
  side.append(close);

  card.append(main, side);
  el.replaceChildren(card);
}
function adRenderAll() {
  for (const slot of AD_SLOTS) adRender(slot);
  renderAdLab();
}
function adRotate() {
  if (adPaused || document.hidden) return;
  for (const slot of AD_SLOTS) {
    const n = adSlotAds(slot).length;
    if (n > 1) {
      adIndex.set(slot, ((adIndex.get(slot) || 0) + 1) % n);
      adRender(slot);
    }
  }
}
async function loadAds() {
  let rotate = AD_DEFAULT_ROTATE_MS;
  try {
    const r = await api("/api/ads");
    adServer = Array.isArray(r.ads) ? r.ads : [];
    rotate = Math.min(60000, Math.max(2000, Number(r.rotateMs) || AD_DEFAULT_ROTATE_MS));
  } catch { adServer = []; }
  adRotateMs = rotate;
  if (adTimer) clearInterval(adTimer);
  adTimer = setInterval(adRotate, adRotateMs);
  adRenderAll();
}
function startAds() {
  if (adStarted) return;
  adStarted = true;
  document.querySelectorAll(".ad-slot").forEach((el) => {
    el.addEventListener("pointerenter", () => { adPaused = true; });
    el.addEventListener("pointerleave", () => { adPaused = false; });
  });
  loadAds().catch(() => {});
}

// 広告枠Room（追加・ON/OFF・計測）
function renderAdLab() {
  const listEl = $("adLabList");
  if (!listEl) return;
  const all = adEveryAd();
  const off = adOffSet();
  const stats = adStatsMap();
  const totals = adStatsTotals();
  const active = all.filter((a) => a.active && !off.has(a.id));
  const tag = $("adLabTag");
  if (tag) tag.textContent = "配信中 " + active.length + " / 全 " + all.length + " 件";

  const kpis = $("adLabStats");
  if (kpis) {
    const rate = totals.imp ? Math.round((totals.click / totals.imp) * 100) + "%" : "—";
    const cells = [["配信中", active.length], ["全広告", all.length], ["表示回数", totals.imp], ["クリック数", totals.click], ["クリック率", rate], ["枠", AD_SLOTS.length]];
    kpis.replaceChildren();
    for (const [label, val] of cells) {
      const cell = document.createElement("div");
      cell.className = "xl-kpi";
      const lab = document.createElement("span");
      lab.className = "xl-kpi-label";
      lab.textContent = label;
      const v = document.createElement("b");
      v.className = "xl-kpi-val";
      v.textContent = String(val);
      cell.append(lab, v);
      kpis.append(cell);
    }
  }

  listEl.replaceChildren();
  if (!all.length) {
    const p = document.createElement("p");
    p.className = "msg";
    p.textContent = "広告がありません。右のフォームか ads.json で追加してください。";
    listEl.append(p);
    return;
  }
  all.forEach((a, i) => {
    const isOff = !a.active || off.has(a.id);
    const row = document.createElement("div");
    row.className = "ad-row" + (isOff ? " off" : "");
    row.style.setProperty("--ad-accent", a.accent);

    const ico = document.createElement("span");
    ico.className = "ad-row-ico";
    ico.textContent = a.emoji;

    const txt = document.createElement("div");
    txt.className = "ad-row-txt";
    const t = document.createElement("b");
    t.textContent = (i + 1) + ". " + (a.title || "(無題)");
    const b = document.createElement("span");
    b.className = "ad-row-body";
    b.textContent = a.body || "(本文なし)";
    const meta = document.createElement("small");
    const st = stats[a.id] || {};
    const where = a.action.type === "url" ? a.action.url || "URL未設定" : a.action.type === "shop" ? "Shopを開く" : a.action.type === "menu" ? "メニューを表示" : "機能: " + a.action.panel;
    meta.textContent = "枠: " + adSlotsText(a.slots) + " ／ 押下先: " + where + " ／ 表示 " + Number(st.imp || 0) + "・クリック " + Number(st.click || 0);
    txt.append(t, b, meta);

    const acts = document.createElement("div");
    acts.className = "ad-row-acts";
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "btn ghost small";
    toggle.textContent = isOff ? "ON にする" : "OFF にする";
    toggle.addEventListener("click", () => {
      const set = adOffSet();
      if (isOff) set.delete(a.id); else set.add(a.id);
      adWriteJson(localStorage, AD_OFF_KEY, [...set]);
      adRenderAll();
    });
    acts.append(toggle);
    const isCustom = a.id && adCustomList().some((c) => c.id === a.id);
    if (isCustom) {
      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn ghost small ad-del";
      del.textContent = "削除";
      del.addEventListener("click", () => {
        adWriteJson(localStorage, AD_CUSTOM_KEY, adCustomList().filter((c) => c.id !== a.id));
        adRenderAll();
        setMsg($("adLabMsg"), "広告を削除しました", "ok");
      });
      acts.append(del);
    }
    row.append(ico, txt, acts);
    listEl.append(row);
  });
}

$("adReloadBtn")?.addEventListener("click", () => { loadAds().then(() => setMsg($("adLabMsg"), "広告を再読込しました", "ok")).catch((err) => setMsg($("adLabMsg"), err.message, "err")); });
$("adResetStatsBtn")?.addEventListener("click", () => {
  adWriteJson(localStorage, AD_STATS_KEY, {});
  adSeen.clear();
  renderAdLab();
  setMsg($("adLabMsg"), "表示・クリックの計測をリセットしました", "ok");
});
$("adAddForm")?.addEventListener("submit", (e) => {
  e.preventDefault();
  const title = $("adAddTitle").value.trim();
  if (!title) { setMsg($("adLabMsg"), "タイトルを入力してください", "err"); return; }
  const slots = [...document.querySelectorAll('#adAddForm input[type="checkbox"]:checked')].map((c) => c.value);
  if (!slots.length) { setMsg($("adLabMsg"), "出す枠を1つ以上選んでください", "err"); return; }
  const type = $("adAddAction").value;
  const target = $("adAddTarget").value.trim();
  if (type === "url" && !/^https?:\/\//i.test(target)) { setMsg($("adLabMsg"), "URLは https:// から入力してください", "err"); return; }
  const ad = adNormalize({
    id: "local-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    emoji: $("adAddEmoji").value, badge: $("adAddBadge").value,
    title, body: $("adAddBody").value.trim(), cta: $("adAddCta").value.trim() || "開く",
    accent: $("adAddAccent").value, slots,
    action: type === "url" ? { type, url: target } : type === "panel" ? { type, panel: target || "roomlab" } : { type },
    active: true,
  });
  const list = adCustomList();
  list.push(ad);
  adWriteJson(localStorage, AD_CUSTOM_KEY, list);
  e.target.reset();
  adRenderAll();
  setMsg($("adLabMsg"), "「" + ad.title + "」を追加しました（枠: " + adSlotsText(ad.slots) + "）", "ok");
});



// ---------- OpenChat保護Bot（期間パス限定） ----------
// ここの表示の切り替えは案内のためだけ。使えるかどうかはサーバーが毎回確認する。
let gdTimer = 0;
const PASS_TEXT = "期間中、OpenChat保護Bot と限定テーマ4種を使えます。アクセスリンクも何回でも発行できます。";
const PLANS = {
  local: ["local", "LOCAL", "一般ローカル（無課金）", "基本の機能を無料で使えるプランです。アクセスリンクの発行は合計2回までで、OpenChat保護Bot と限定テーマは使えません。"],
  day: ["day", "1DAY", "1日パス", PASS_TEXT],
  week: ["week", "7DAYS", "1週間パス", PASS_TEXT],
  month: ["month", "30DAYS", "1か月パス", PASS_TEXT],
  pass: ["week", "PASS", "期間パス", PASS_TEXT], // 種類の登録がないパス
  root: ["root", "ROOT", "開発者（ROOT）", "このツールの開発者です。OpenChat保護Bot と限定テーマ4種を使え、アクセスリンクも何回でも発行できます。"],
};
let plan = { kind: "local", until: 0 };
let planTimer = 0;
let setThemePass = () => {}; // 限定テーマの鍵を開け閉めする。中身はカラーテーマの処理が入れる
function showPlan(kind, until = 0) {
  plan = { kind, until };
  setThemePass(kind !== "local");
  clearTimeout(planTimer);
  // 開いたままでも期限どおりに切り替わるよう、期限（長ければ1時間おき）に確認し直す
  if (until > 0) planTimer = setTimeout(recheckPlan, Math.min(Math.max(until - Date.now(), 0) + 1000, 60 * 60 * 1000));
  const [img, name, title] = PLANS[kind] ?? PLANS.local;
  $("planWrap").dataset.plan = img;
  $("planBadge").setAttribute("aria-label", `プラン：${title}`);
  $("planImg").src = `/img/badge-${img}.svg`;
  $("planName").textContent = name;
  fillPlanTip();
}
async function recheckPlan() {
  const { until } = plan;
  await loadPass().catch(() => {});
  if (Date.now() < until || (plan.kind !== "local" && plan.until !== until)) return;
  if (plan.kind !== "local") { // 通信できなくても期限は守る
    showPlan("local");
    syncTileSeal({ active: false });
  }
  showToast("期間パスが終わりました");
}
function fillPlanTip() {
  const [, , title, text] = PLANS[plan.kind] ?? PLANS.local;
  const loggedIn = !sendCard.classList.contains("hidden");
  $("planTitle").textContent = title;
  $("planText").textContent = loggedIn && plan.kind === "local" && freeUntil > Date.now()
    ? `基本の機能を無料で使えるプランです。いまは OpenChat保護Bot も${freeDay(freeUntil)}まで無料で使えます。アクセスリンクの発行は合計2回までで、限定テーマは使えません。`
    : loggedIn ? text : "ログインすると、あなたのプランに切り替わります。";
  const left = plan.until - Date.now();
  const day = 24 * 60 * 60 * 1000;
  $("planLimit").textContent = plan.kind === "root" ? "期限：なし"
    : left > 0 ? `期限：${new Date(plan.until).toLocaleString("ja-JP", { dateStyle: "long", timeStyle: "short" })} まで（残り${left >= day ? `${Math.floor(left / day)}日` : `約${Math.ceil(left / 3600000)}時間`}）`
    : "";
}
// マウスは乗せている間だけ、タップとキーボードは押すたびに開閉する
(function () {
  const wrap = $("planWrap");
  const btn = $("planBadge");
  let mouse = false;
  function open(on) {
    if (on) fillPlanTip();
    $("planTip").hidden = !on;
    btn.setAttribute("aria-expanded", String(on));
  }
  wrap.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") open(true); });
  wrap.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") open(false); });
  btn.addEventListener("pointerdown", (e) => { mouse = e.pointerType === "mouse"; });
  btn.addEventListener("click", (e) => { open((mouse && e.detail > 0) || $("planTip").hidden); });
  btn.addEventListener("blur", () => open(false));
  document.addEventListener("pointerdown", (e) => { if (!wrap.contains(e.target)) open(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") open(false); });
})();
// 保護Bot のタイルの鍵。パスがなければ鎖をかけ、パスが有効になったら一度だけ解除のアニメを見せる
const UNLOCK_KEY = "lt_unlock_seen";
const UNLOCK_MS = 2100;
const guardTile = document.querySelector('.tile[data-panel="guard"]');
let sealWatch = null;
let sealTimer = 0;
function syncTileSeal(pass) {
  sealWatch?.disconnect();
  sealWatch = null;
  const id = `${pass.kind}:${pass.until}`;
  let seen = null;
  try {
    if (pass.active) seen = localStorage.getItem(UNLOCK_KEY);
    else localStorage.removeItem(UNLOCK_KEY);
  } catch {}
  if (pass.active && seen === id) {
    if (!guardTile.classList.contains("unsealing")) guardTile.classList.remove("sealed");
    return;
  }
  clearTimeout(sealTimer);
  guardTile.classList.remove("unsealing");
  guardTile.classList.add("sealed");
  if (!pass.active) return;
  // 見えていない間に終わらないよう、タイルが画面に入ってから始める
  sealWatch = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.intersectionRatio >= 0.6)) return;
    sealWatch.disconnect();
    sealWatch = null;
    try { localStorage.setItem(UNLOCK_KEY, id); } catch {}
    guardTile.classList.add("unsealing");
    sealTimer = setTimeout(() => guardTile.classList.remove("sealed", "unsealing"), UNLOCK_MS);
  }, { threshold: 0.6 });
  sealWatch.observe(guardTile);
}
let freeUntil = 0; // 保護Bot の無料公開を使っているときの終わりの時刻
let freeTimer = 0;
const freeDay = (until) => new Date(until - 1).toLocaleDateString("ja-JP", { timeZone: "Asia/Tokyo", month: "long", day: "numeric" });
async function loadPass() {
  const pass = await api("/api/pass");
  showPlan(pass.kind, pass.until);
  $("planWrap").hidden = sendCard.classList.contains("hidden"); // バッジはログイン中だけ
  const { guard } = pass; // 保護Bot は、パスがなくても無料公開の間は使える
  const free = guard.kind === "free";
  freeUntil = free ? guard.until : 0;
  fillPlanTip();
  clearTimeout(freeTimer);
  if (free) freeTimer = setTimeout(() => loadPass().catch(() => {}), Math.min(guard.until - Date.now() + 1000, 60 * 60 * 1000)); // 終わったら鍵をかけ直す
  $("gdTileLock").textContent = pass.root ? "👑 ROOT" : free ? `🎁 ${freeDay(guard.until)}まで無料` : pass.active ? "期間パス利用中" : pass.open ? "期間パス限定" : "準備中";
  if (pass.guarding) $("gdTileLock").textContent = `🛡️ ${pass.guarding}部屋を保護中`;
  syncTileSeal(guard);
  $("gdSoon").hidden = pass.open;
  $("gdLocked").hidden = guard.active;
  $("gdMain").hidden = !guard.active;
  $("gdFreeNote").hidden = !free;
  if (guard.active) {
    $("gdUntil").textContent = pass.root
      ? "👑 開発者（ROOT）として利用中・期限なし"
      : free ? `🎁 無料公開中：${freeDay(guard.until)}まで、だれでも使えます`
      : `期間パス：${new Date(pass.until).toLocaleString("ja-JP", { dateStyle: "long", timeStyle: "short" })} まで`;
  }
  return pass;
}
async function openGuardPanel() {
  setMsg($("gdLockedMsg"), "");
  try {
    if (!(await loadPass()).guard.active) return;
  } catch (err) {
    setMsg($("gdLockedMsg"), err.message, "err");
    return;
  }
  await loadGuardRooms();
  pollGuard();
}
const GD_RULES = {
  flood: ["連投", "10秒に7件以上"],
  repeat: ["同じ文", "2分に3回以上、または3人以上が同じ長文"],
  newLink: ["新人のリンク", "参加から24時間以内の人"],
  allLinks: ["全員のリンク", "一般メンバーのリンクすべて"],
};
const GD_DEFAULT = { flood: true, repeat: true, newLink: true, allLinks: false };
const gdTime = (ms) => (new Date(ms).toDateString() === new Date().toDateString() ? "" : `${new Date(ms).getMonth() + 1}/${new Date(ms).getDate()} `) + fmtClock(ms);
const gdCards = new Map(); // chatMid → 部屋のカード。3秒ごとの更新で押しかけのボタンが消えないよう、作り直さず中身だけ変える
async function loadGuardRooms() {
  $("gdReload").disabled = true;
  setMsg($("gdMsg"), "管理しているオープンチャットを確認中…");
  try {
    const [{ chats: managed }, state] = await Promise.all([api("/api/admin/chats"), api("/api/guard")]);
    const known = new Map(state.rooms.map((r) => [r.chatMid, r]));
    const list = managed.map((c) => ({ chatMid: c.mid, name: c.name }));
    for (const r of state.rooms) if (!list.some((c) => c.chatMid === r.chatMid)) list.push(r);
    const on = (c) => (known.get(c.chatMid)?.status ?? "stopped") !== "stopped";
    list.sort((a, b) => on(b) - on(a)); // 保護中の部屋を上に
    for (const c of list) if (!gdCards.has(c.chatMid)) gdCards.set(c.chatMid, makeGuardCard(c));
    for (const mid of gdCards.keys()) if (!list.some((c) => c.chatMid === mid)) gdCards.delete(mid);
    $("gdRooms").replaceChildren(...list.map((c) => gdCards.get(c.chatMid).el));
    $("gdSearch").hidden = list.length < 6;
    setMsg($("gdMsg"), list.length ? "" : "管理者・副管理者になっているオープンチャットがありません");
    renderGuard(state);
    filterGuardRooms();
  } catch (err) {
    setMsg($("gdMsg"), err.message, "err");
  } finally {
    $("gdReload").disabled = false;
  }
}
function filterGuardRooms() {
  const q = $("gdSearch").hidden ? "" : $("gdSearch").value.trim().toLowerCase();
  for (const c of gdCards.values()) c.el.hidden = !c.name.textContent.toLowerCase().includes(q);
}
function gdEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
}
function makeGuardCard({ chatMid, name }) {
  const card = { rules: { ...GD_DEFAULT }, status: "stopped", busy: false, logKey: "", chips: {} };
  card.el = gdEl("div", "gd-room");
  card.name = gdEl("h4", "", name);
  card.state = gdEl("span", "gd-state");
  card.power = gdEl("button", "gd-power");
  card.power.type = "button";
  const head = gdEl("div", "gd-room-head");
  const text = gdEl("div", "gd-room-text");
  text.append(card.name, card.state);
  head.append(text, card.power);
  const chips = gdEl("div", "gd-chips");
  chips.setAttribute("role", "group");
  chips.setAttribute("aria-label", "消す対象");
  for (const [rule, [label, help]] of Object.entries(GD_RULES)) {
    const b = gdEl("button", "gd-chip");
    const words = gdEl("span");
    words.append(gdEl("b", "", label), gdEl("small", "", help));
    b.append(gdEl("i", "gd-tick"), words);
    b.type = "button";
    b.addEventListener("click", () => {
      const rules = { ...card.rules, [rule]: !card.rules[rule] };
      if (!Object.values(rules).some(Boolean)) return showToast("消す対象は1つ以上必要です", true);
      if (!card.known) { // まだ一度もオンにしていない部屋は、オンにしたときに送る
        card.rules = rules;
        return paintGuardCard(card);
      }
      guardAction(card, "/api/guard/rules", { chatMid, rules });
    });
    card.chips[rule] = b;
    chips.append(b);
  }
  card.power.addEventListener("click", () => guardAction(card, card.status === "stopped" ? "/api/guard/start" : "/api/guard/stop", { chatMid, rules: card.rules }));
  card.ruleDet = gdEl("details");
  card.ruleSum = gdEl("summary");
  card.ruleDet.append(card.ruleSum, chips);
  card.reason = gdEl("p", "gd-reason");
  card.stat = gdEl("dl", "gd-stat");
  card.det = gdEl("details");
  card.det.hidden = true;
  card.log = gdEl("ul", "gd-log");
  card.det.append(gdEl("summary", "", "消した発言の記録"), card.log);
  card.permDet = gdEl("details");
  card.permDet.hidden = true;
  card.permSum = gdEl("summary");
  card.perms = gdEl("ul", "gd-log");
  card.permDet.append(card.permSum, card.perms);
  card.el.append(head, card.reason, card.stat, card.ruleDet, card.permDet, card.det);
  paintGuardCard(card);
  return card;
}
async function guardAction(card, path, body) {
  if (card.busy) return;
  card.busy = path;
  paintGuardCard(card);
  let state = null;
  try {
    state = await api(path, body);
    if (path === "/api/guard/start") showToast("保護を始めました");
    if (path === "/api/guard/stop") showToast("保護を止めました");
  } catch (err) {
    showToast(err.message, true);
  }
  card.busy = "";
  if (state) renderGuard(state);
  paintGuardCard(card);
  pollGuard();
}
function paintGuardCard(card) {
  const on = card.status !== "stopped";
  card.el.dataset.status = card.paused ? "waiting" : card.status;
  card.ruleSum.textContent = `消す対象：${Object.keys(GD_RULES).filter((k) => card.rules[k]).map((k) => GD_RULES[k][0]).join("・")}`;
  if (card.shownOn !== on) card.ruleDet.open = card.shownOn = on; // オンの部屋だけ広げる。あとから本人が開け閉めした状態は変えない
  card.power.disabled = !!card.busy;
  card.power.textContent = on ? "■ 保護を止める" : "▶ 保護を始める";
  card.power.setAttribute("aria-label", `${card.name.textContent}：${on ? "保護を止める" : "保護を始める"}`);
  for (const [rule, b] of Object.entries(card.chips)) {
    b.setAttribute("aria-pressed", String(!!card.rules[rule]));
    b.disabled = !!card.busy;
  }
  if (card.busy === "/api/guard/start") card.state.textContent = "権限を確認しています…";
  else if (card.busy === "/api/guard/stop") card.state.textContent = "止めています…";
  else {
    card.state.textContent = card.paused ? "一時停止中" : card.status === "running" ? "保護中" : on ? "再開を待っています" : "オフ";
  }
}
function renderPerms(card, { chatMid, perms }) {
  const key = JSON.stringify(perms);
  if (key === card.permKey) return;
  card.permKey = key;
  card.permDet.hidden = !perms.length;
  card.permSum.textContent = `権限のある人（${perms.length}人）`;
  card.perms.replaceChildren(...perms.map((p) => {
    const li = gdEl("li", "gd-perm");
    const tags = gdEl("span", "gd-tags");
    const tag = (kind, text) => tags.append(gdEl("span", `gd-tag ${kind}`, text));
    if (p.ban) tag("ban", "⛔ コマンド禁止");
    if (p.role === "high") tag("high", "🔱 最高権限");
    if (p.role === "custom") tag("custom", `🎫 個別：${p.cmds.join("・")}`);
    if (p.tmp) tag("tmp", `⏳ TMP：${p.tmp.cmds.join("・")}（${gdTime(p.tmp.until)} まで）`);
    if (p.white) tag("white", "🤍 ホワイト");
    const text = gdEl("div", "gd-perm-text");
    text.append(gdEl("b", "", p.name), tags, gdEl("span", "gd-time", `${gdTime(p.at)}　${p.by} が設定`));
    const btn = gdEl("button", "btn ghost small", "外す");
    btn.type = "button";
    btn.setAttribute("aria-label", `${p.name} の権限を外す`);
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        renderGuard(await api("/api/guard/perms/remove", { chatMid, pid: p.pid }));
        showToast(`${p.name} の権限を外しました`);
      } catch (err) {
        btn.disabled = false;
        showToast(err.message, true);
      }
    });
    li.append(text, btn);
    return li;
  }));
}
function renderGuard({ rooms, resume, nextTryAt }) {
  for (const g of rooms) {
    const card = gdCards.get(g.chatMid);
    if (!card) continue;
    card.known = true;
    card.status = g.status;
    card.paused = g.paused && g.status === "running";
    card.rules = g.rules;
    card.name.textContent = g.name;
    const wait = Math.max(0, Math.ceil((nextTryAt - Date.now()) / 60000));
    card.reason.textContent = g.status === "waiting"
      ? `${g.reason}。${nextTryAt > Date.now() ? `約${wait}分以内に` : "いま"}つなぎ直します。`
      : g.status === "stopped" && g.reason !== "手動でオフにしました" ? g.reason
      : card.paused ? "コマンドで一時停止しています。部屋で $再開 と送るか、止めてから始め直すと戻ります。"
      : g.status === "running" && g.replyError ? g.replyError
      : g.status === "running" && g.resumedAt ? `${gdTime(g.resumedAt)} に自動で再開しました` : "";
    const nums = g.startedAt ? [["確認", `${g.checked}件`], ["削除", `${g.deleted}件`], ...(g.failed ? [["失敗", `${g.failed}件`]] : []), ["最後の受信", g.lastAt ? gdTime(g.lastAt) : "まだなし"]] : [];
    card.stat.replaceChildren(...nums.map(([k, v]) => {
      const cell = gdEl("div");
      cell.append(gdEl("dt", "", k), gdEl("dd", "", v));
      return cell;
    }));
    card.det.hidden = !g.log.length;
    renderPerms(card, g);
    const key = JSON.stringify(g.log);
    if (key !== card.logKey) {
      card.logKey = key;
      card.log.replaceChildren(...g.log.map((e) => {
        const li = gdEl("li");
        li.append(gdEl("span", "gd-time", gdTime(e.at)), gdEl("b", "", e.name), gdEl("span", "", `${e.reason}・削除 ${e.deleted} 件${e.failed ? `・失敗 ${e.failed} 件` : ""}`));
        if (e.text) li.append(gdEl("span", "gd-text", `「${e.text}」`));
        return li;
      }));
    }
    paintGuardCard(card);
  }
  const running = rooms.filter((g) => g.status === "running" && !g.paused).length;
  const waiting = rooms.filter((g) => g.status === "waiting").length;
  const paused = rooms.some((g) => g.status === "running" && g.paused);
  $("gdHero").dataset.status = running ? "running" : waiting || paused ? "waiting" : "stopped";
  $("gdHeadline").textContent = running ? `${running}部屋を保護中` : waiting ? "再開を待っています" : paused ? "一時停止中" : "保護はオフです";
  $("gdHint").hidden = !!(running || waiting || paused);
  $("gdTotal").textContent = rooms.reduce((n, g) => n + g.deleted, 0);
  $("gdResume").checked = resume.on;
  $("gdResume").disabled = !resume.available;
  $("gdAuto").classList.toggle("off", !resume.available);
  $("gdAutoHelp").textContent = resume.available
    ? "サーバーの再起動後や、このページを長く開かないときも続けます。オンの間は、ログイン情報を暗号化してサーバーに保存します。全部の部屋をオフにするか、ログアウトすると消えます。"
    : resume.problem
      ? `まだ使えません。${resume.problem}。直すまでは、サーバーが再起動するたびに保護が止まります。`
      : "サーバーの準備中のため、まだ使えません。再起動すると保護は止まります。";
}
async function pollGuard() {
  clearTimeout(gdTimer);
  if (!document.querySelector('.panel[data-panel="guard"]').classList.contains("on")) return;
  try {
    const state = await api("/api/guard");
    renderGuard(state);
    if (state.rooms.some((g) => g.status !== "stopped")) gdTimer = setTimeout(pollGuard, 3000);
  } catch (err) {
    setMsg($("gdMsg"), err.message, "err");
    loadPass().catch(() => {}); // 期限が切れていたら、案内の画面に切り替わる
  }
}
$("gdIdForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const chatMid = /m[0-9A-Za-z]{10,}/.exec($("gdId").value)?.[0];
  if (!chatMid) return setMsg($("gdMsg"), "部屋の ID（m から始まる文字）を入れてください", "err");
  const card = gdCards.get(chatMid);
  if (card && card.status !== "stopped") return setMsg($("gdMsg"), `「${card.name.textContent}」はすでに保護中です`);
  const btn = $("gdIdBtn");
  btn.disabled = true;
  setMsg($("gdMsg"), "権限を確認しています…");
  try {
    await api("/api/guard/start", { chatMid, rules: card?.rules ?? GD_DEFAULT });
    $("gdId").value = "";
    await loadGuardRooms();
    setMsg($("gdMsg"), `「${gdCards.get(chatMid)?.name.textContent ?? chatMid}」の保護を始めました。部屋で $起動 と送ると確認できます`, "ok");
    pollGuard();
  } catch (err) {
    setMsg($("gdMsg"), err.message, "err");
  } finally {
    btn.disabled = false;
  }
});
document.querySelectorAll(".gd-cmd").forEach((b) => b.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(b.dataset.copy);
    showToast(`「${b.dataset.copy}」をコピーしました`);
  } catch {
    showToast("コピーできませんでした", true);
  }
}));
if (matchMedia("(min-width: 1200px)").matches) $("gdCmdHelp").open = true;
$("gdReload").addEventListener("click", loadGuardRooms);
$("gdSearch").addEventListener("input", filterGuardRooms);
$("gdResume").addEventListener("change", async () => {
  const sw = $("gdResume");
  const on = sw.checked;
  sw.disabled = true;
  try {
    renderGuard(await api("/api/guard/resume", { on }));
    showToast(on ? "自動で再開するようにしました" : "自動再開をやめ、保存したログイン情報を消しました");
  } catch (err) {
    sw.checked = !on;
    sw.disabled = false;
    showToast(err.message, true);
  }
});
$("gdShop").addEventListener("click", openShop);

// ---------- 通報（LINE への実通報）----------
const REPORT_LABELS = { 1: "スパム / 宣伝目的", 2: "性的いやがらせ / 出会い目的", 3: "迷惑行為", 6: "なりすまし", 7: "詐欺", 4: "その他" };
let rpPendingMid = "";
function openReportPanel() {
  const sel = $("rpChat");
  if (!sel) return;
  const keep = rpPendingMid || sel.value;
  rpPendingMid = "";
  sel.replaceChildren();
  if (!chats.length) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "（参加中のオープンチャットがありません）";
    sel.appendChild(opt);
  }
  for (const c of chats) {
    const opt = document.createElement("option");
    opt.value = c.mid;
    opt.textContent = c.name || "（名前なし）";
    sel.appendChild(opt);
  }
  if (keep && chats.some((c) => c.mid === keep)) sel.value = keep;
  updateReportLink();
}
function selectedReportType() {
  const el = document.querySelector('input[name="rpReason"]:checked');
  return el ? Number(el.value) : 0;
}
function updateReportLink() {
  const wrap = $("rpLinkWrap");
  if (wrap) wrap.classList.add("hidden");
}
$("rpChat")?.addEventListener("change", updateReportLink);
$("rpLinkBtn")?.addEventListener("click", () => {
  const mid = $("rpChat").value;
  if (!isChatMid(mid)) return setMsg($("rpMsg"), "対象のオープンチャットを選んでください", "err");
  const url = location.origin + "/?report=" + encodeURIComponent(mid);
  $("rpLinkUrl").value = url;
  $("rpOpenLink").href = url;
  $("rpLinkWrap").classList.remove("hidden");
  setMsg($("rpMsg"), "通報リンクを発行しました。開くとこのボードが対象OC付きで表示されます。", "ok");
});
$("rpCopyLinkBtn")?.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("rpLinkUrl").value);
    showToast("コピーしました");
  } catch {
    $("rpLinkUrl").select();
    setMsg($("rpMsg"), "コピーできませんでした。手動で選択してコピーしてください。", "err");
  }
});
$("rpSendBtn")?.addEventListener("click", async () => {
  const mid = $("rpChat").value;
  if (!isChatMid(mid)) return setMsg($("rpMsg"), "対象のオープンチャットを選んでください", "err");
  const rt = selectedReportType();
  if (!rt) return setMsg($("rpMsg"), "通報する理由を選んでください", "err");
  const detail = $("rpDetail").value.trim();
  if (rt === 4 && !detail) return setMsg($("rpMsg"), "「その他」を選んだ場合は補足を入力してください", "err");
  const name = $("rpChat").selectedOptions[0]?.textContent || mid;
  if (!confirm(`「${name}」を LINE に通報します。\n理由: ${REPORT_LABELS[rt]}\n\nこの操作は取り消せません。送信しますか？`)) return;
  const btn = $("rpSendBtn");
  btn.disabled = true;
  setMsg($("rpMsg"), "通報を送信中…");
  try {
    const r = await api("/api/report", { chatMid: mid, reportType: rt, otherReason: detail });
    showToast("LINEに通報しました");
    setMsg($("rpMsg"), `通報しました（${r?.name || name}／${REPORT_LABELS[rt]}）`, "ok");
    const checked = document.querySelector('input[name="rpReason"]:checked');
    if (checked) checked.checked = false;
    $("rpDetail").value = "";
  } catch (e) {
    setMsg($("rpMsg"), e.message || "通報に失敗しました", "err");
  } finally {
    btn.disabled = false;
  }
});

// ---------- 全管理OCにノート一括投稿 ----------
let bnTimer = null;
function bnSetRunning(on) {
  $("bnBtn").classList.toggle("hidden", on);
  $("bnStopBtn").classList.toggle("hidden", !on);
}
function bnRenderJob(job) {
  const p = $("bnProgress");
  if (!job) { p.classList.add("hidden"); return; }
  p.classList.remove("hidden");
  const st = job.status === "running" ? "投稿中…" : job.status === "done" ? "完了" : job.status === "stopped" ? "停止しました" : "中断";
  p.textContent = `${st} ${job.done}/${job.total}（成功 ${job.ok} / 失敗 ${job.failed}）`;
}
async function bnPoll() {
  try {
    const r = await api("/api/admin/job");
    const job = r.job;
    bnRenderJob(job);
    if (!job || job.status !== "running") {
      clearInterval(bnTimer); bnTimer = null;
      bnSetRunning(false);
      if (job && job.status === "done") showToast(`ノートを ${job.ok} 件投稿しました`);
    }
  } catch { clearInterval(bnTimer); bnTimer = null; bnSetRunning(false); }
}
$("bnBtn").addEventListener("click", async () => {
  const text = $("bnText").value.trim();
  if (!text) { setMsg($("bnMsg"), "ノートの内容を入力してください", "err"); return; }
  setMsg($("bnMsg"), "対象の管理OCを確認しています…");
  let prep;
  try {
    prep = await api("/api/bulk-note/prepare", { text, signature: $("bnSig").checked });
  } catch (err) { setMsg($("bnMsg"), err.message, "err"); return; }
  if (!confirm(`管理している ${prep.count} 件のOCに、同じノートを投稿します。よろしいですか？`)) { setMsg($("bnMsg"), ""); return; }
  try {
    await api("/api/bulk-note/run", { token: prep.token });
    setMsg($("bnMsg"), "");
    bnSetRunning(true);
    bnRenderJob({ status: "running", done: 0, total: prep.count, ok: 0, failed: 0 });
    if (bnTimer) clearInterval(bnTimer);
    bnTimer = setInterval(bnPoll, 1200);
  } catch (err) { setMsg($("bnMsg"), err.message, "err"); bnSetRunning(false); }
});
$("bnStopBtn").addEventListener("click", async () => {
  try { await api("/api/admin/job/stop", {}); showToast("停止しました"); }
  catch (err) { showToast(err.message, true); }
});

// ---------- アクセスリンク / 端末内自動ログイン ----------
const DEVICE_KEY = "lt_device_key";
async function keepLogin() {
  const r = await api("/api/access/issue", { purpose: "device" });
  localStorage.setItem(DEVICE_KEY, r.handle);
  if (inLine && (await api("/api/liff/keep", {})).saved) showToast("30日間、LINE のリンクだけで入れます");
}
function fmtExpire(ms) { try { return new Date(ms).toLocaleString(); } catch { return ""; } }
function openAccessPanel() {
  $("accLinkWrap").classList.add("hidden");
  $("accLinkUrl").value = "";
  setMsg($("accMsg"), "");
  $("accRemember").checked = !!localStorage.getItem(DEVICE_KEY);
  $("accQuota").textContent = "";
  $("accUpsell").hidden = true;
  loadLinkQuota();
}
let linkLocked = false;
function showLinkQuota({ unlimited, max, left, open }) {
  linkLocked = left === 0;
  $("accQuota").textContent = unlimited ? "何回でも発行できます" : `無料で発行できる残り ${left} / ${max} 回`;
  $("accIssueBtn").textContent = linkLocked ? "🔒 アクセスリンクを発行" : "アクセスリンクを発行";
  $("accUpsell").hidden = !linkLocked;
  $("accSoon").hidden = open;
}
function loadLinkQuota() {
  return api("/api/access/quota").then(showLinkQuota, (err) => setMsg($("accMsg"), err.message, "err"));
}
$("accShop").addEventListener("click", openShop);
$("accIssueBtn").addEventListener("click", async () => {
  const btn = $("accIssueBtn");
  if (linkLocked) {
    await loadLinkQuota(); // パスを買った直後なら、ここで外れる
    if (linkLocked) return openShop();
  }
  btn.disabled = true;
  setMsg($("accMsg"), "発行しています…");
  try {
    const r = await api("/api/access/issue", { purpose: "link" });
    $("accLinkUrl").value = r.url;
    $("accExpire").textContent = `有効期限: ${fmtExpire(r.expiresAt)}`;
    $("accLinkWrap").classList.remove("hidden");
    setMsg($("accMsg"), "");
    showLinkQuota(r.quota);
  } catch (err) {
    setMsg($("accMsg"), err.message, "err");
    loadLinkQuota(); // 別の端末で使い切っていたら、案内を出す
  } finally {
    btn.disabled = false;
  }
});
$("accCopyBtn").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("accLinkUrl").value); showToast("アクセスリンクをコピーしました"); }
  catch { showToast("コピーできませんでした", true); }
});
$("accRemember").addEventListener("change", async (e) => {
  const on = e.currentTarget.checked;
  try {
    if (on) {
      showToast("この端末で自動ログインを有効にしました");
      await keepLogin();
    } else {
      const handle = localStorage.getItem(DEVICE_KEY);
      localStorage.removeItem(DEVICE_KEY);
      if (handle) await api("/api/access/forget", { handle }).catch(() => {});
      await api("/api/liff/forget", {});
      showToast("自動ログインを解除しました");
    }
  } catch (err) {
    e.currentTarget.checked = !on;
    setMsg($("accMsg"), err.message, "err");
  }
});

// ---------- OC既読チェック ----------
let rcTimer = null;
let rcLast = null;
let rcMentioned = new Set();
let rcMentionChat = "";
function updateMentionedCount() {
  const info = $("rcMentionedInfo");
  if (!info) return;
  const total = (rcLast && rcLast.readers) ? rcLast.readers.length : 0;
  info.textContent = rcMentioned.size ? `メンション送信済み: ${rcMentioned.size} / ${total} 人` : "";
}
function refreshReadCheckTarget() {
  const el = $("rcTarget");
  if (!el) return;
  const hit = chats.find((c) => c.mid === selectedMid);
  el.textContent = hit ? hit.name : (selectedMid ? selectedMid : "未選択");
  const running = !$("rcStopBtn").classList.contains("hidden");
  $("rcRunBtn").disabled = !isChatMid(selectedMid) || running;
}
function openReadCheck() {
  setMsg($("rcMsg"), isChatMid(selectedMid) ? "" : "左の一覧から OC を選んでください");
  refreshReadCheckTarget();
  pollReadCheck();
}
function renderReadCheck(st) {
  const step = $("rcResultStep");
  const mstep = $("rcMentionStep");
  if (!st.running) { step.hidden = true; if (mstep) mstep.hidden = true; return; }
  step.hidden = false;
  $("rcCount").textContent = `(${st.count})`;
  const sec = Math.floor(st.elapsed / 1000);
  if (st.error) $("rcProgress").textContent = `エラー: ${st.error}`;
  else if (!st.done) $("rcProgress").textContent = st.hasProbe ? `計測中… 経過 ${sec} 秒（「終了する」を押すまで集めます）` : "目印を送信中…";
  else $("rcProgress").textContent = `終了。${st.count} 人が既読しました。${st.markerDeleted ? "（目印を削除）" : ""}`;
  if (st.chatMid && st.chatMid !== rcMentionChat) {
    rcMentionChat = st.chatMid;
    rcMentioned = new Set();
  }
  const ul = $("rcReaders");
  ul.innerHTML = "";
  if (!st.readers.length) {
    const li = document.createElement("li");
    li.className = "rc-empty";
    li.textContent = st.done ? "既読した人はいませんでした（通知を切っている部屋では取得できません）。" : "まだ既読した人はいません。";
    ul.appendChild(li);
  } else {
    st.readers.forEach((r, i) => {
      const li = document.createElement("li");
      li.dataset.pid = r.pid;
      const sent = rcMentioned.has(r.pid);
      if (sent) li.classList.add("rc-sent");
      const check = document.createElement("button");
      check.type = "button";
      check.className = "rc-check" + (sent ? " on" : "");
      check.title = "メンション送信済みマーク（クリックで切替）";
      check.setAttribute("aria-pressed", String(sent));
      check.textContent = "✓";
      check.addEventListener("click", () => {
        const now = !rcMentioned.has(r.pid);
        if (now) rcMentioned.add(r.pid); else rcMentioned.delete(r.pid);
        check.classList.toggle("on", now);
        check.setAttribute("aria-pressed", String(now));
        li.classList.toggle("rc-sent", now);
        updateMentionedCount();
      });
      const who = document.createElement("div");
      who.className = "rc-who";
      const num = document.createElement("span");
      num.className = "rc-num";
      num.textContent = i + 1;
      who.append(num, roleBadge(r.role));
      const name = document.createElement("span");
      name.className = "rc-name";
      name.textContent = r.name;
      const pid = document.createElement("code");
      pid.className = "rc-pid";
      pid.textContent = r.pid;
      who.append(name, pid);
      const time = document.createElement("span");
      time.className = "rc-time";
      time.textContent = fmtClock(r.at);
      const one = document.createElement("button");
      one.type = "button";
      one.className = "btn ghost small rc-mention-one";
      one.textContent = "メンション";
      one.addEventListener("click", () => sendMentionOne(r, check, li, one));
      li.append(check, who, time, one);
      ul.appendChild(li);
    });
  }
  if (mstep) mstep.hidden = !(st.done && st.readers.length);
  updateMentionedCount();
}
async function sendMentionOne(r, check, li, btn) {
  const chatMid = rcLast && rcLast.chatMid;
  if (!isChatMid(chatMid)) return;
  if (!confirm(`「${r.name}」にこの部屋でメンションを送ります。部屋にメッセージが残り、本人に通知が飛びます。よろしいですか？`)) return;
  btn.disabled = true;
  try {
    await api("/api/mention-attack", {
      chatMid,
      text: $("rcMentionText").value.trim(),
      targets: [{ pid: r.pid, name: r.name }],
      signature: false,
    });
    rcMentioned.add(r.pid);
    check.classList.add("on");
    check.setAttribute("aria-pressed", "true");
    li.classList.add("rc-sent");
    updateMentionedCount();
    showToast(`${r.name} にメンションを送りました`);
  } catch (err) {
    showToast(err.message, true);
  } finally {
    btn.disabled = false;
  }
}
function setReadCheckRunning(running) {
  $("rcStopBtn").classList.toggle("hidden", !running);
  $("rcRunBtn").disabled = running || !isChatMid(selectedMid);
}
async function pollReadCheck() {
  clearTimeout(rcTimer);
  let st;
  try { st = await api("/api/readcheck/status"); } catch { return; }
  rcLast = st;
  renderReadCheck(st);
  const running = st.running && !st.done;
  setReadCheckRunning(running);
  if (running) rcTimer = setTimeout(pollReadCheck, 1500);
}
function fmtClock(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
const RC_MODE_KEY = "lt_readcheck_mode";
const rcModes = [...document.querySelectorAll('input[name="rcMode"]')];
const rcMention = () => rcModes.some((r) => r.checked && r.value === "mention");
const rcProbeText = () => `${rcMention() ? "@All " : ""}$byakuyaTool👾`;
function showProbe() { $("rcProbe").textContent = rcProbeText(); }
try {
  const saved = rcModes.find((r) => r.value === localStorage.getItem(RC_MODE_KEY));
  if (saved) saved.checked = true;
} catch {}
showProbe();
for (const r of rcModes) r.addEventListener("change", () => {
  try { localStorage.setItem(RC_MODE_KEY, r.value); } catch {}
  showProbe();
});
$("rcRunBtn").addEventListener("click", async () => {
  if (!isChatMid(selectedMid)) return;
  const name = (chats.find((c) => c.mid === selectedMid) || {}).name || selectedMid;
  const mention = rcMention();
  if (!confirm(`「${name}」に ${rcProbeText()} を送って既読チェックします。${mention ? "部屋の全員に通知が飛びます。" : ""}よろしいですか？`)) return;
  $("rcRunBtn").disabled = true;
  setMsg($("rcMsg"), "");
  try {
    await api("/api/readcheck/start", { chatMid: selectedMid, deleteMarker: $("rcDelMarker").checked, mention });
    setReadCheckRunning(true);
    pollReadCheck();
  } catch (err) {
    setMsg($("rcMsg"), err.message, "err");
    refreshReadCheckTarget();
  }
});
$("rcStopBtn").addEventListener("click", async () => {
  try { await api("/api/readcheck/stop", {}); } catch {}
  pollReadCheck();
});
$("rcCopyBtn").addEventListener("click", async () => {
  const readers = (rcLast && rcLast.readers) || [];
  if (!readers.length) { showToast("コピーする既読者がいません", true); return; }
  const label = (role) => (ROLE_LABEL[role] || ["不明"])[0];
  const text = readers.map((r, i) => `${i + 1}. [${label(r.role)}] ${r.name} / ${r.pid} / ${fmtClock(r.at)}`).join("\n");
  try { await navigator.clipboard.writeText(text); showToast(`${readers.length} 人分をコピーしました`); }
  catch { showToast("コピーできませんでした", true); }
});
$("rcMentionBtn").addEventListener("click", async () => {
  const readers = (rcLast && rcLast.readers) || [];
  const chatMid = rcLast && rcLast.chatMid;
  if (!readers.length || !isChatMid(chatMid)) { setMsg($("rcMentionMsg"), "既読者がいません", "err"); return; }
  if (!confirm(`既読した ${readers.length} 人にこの部屋でメンションを送ります。全員に通知が飛びます。よろしいですか？`)) return;
  const btn = $("rcMentionBtn");
  btn.disabled = true;
  const text = $("rcMentionText").value.trim();
  const batches = [];
  for (let i = 0; i < readers.length; i += 20) batches.push(readers.slice(i, i + 20));
  localSends++;
  try {
    for (let i = 0; i < batches.length; i++) {
      setMsg($("rcMentionMsg"), `送信中… ${i + 1} / ${batches.length} 組`);
      await api("/api/mention-attack", {
        chatMid,
        text,
        targets: batches[i].map((r) => ({ pid: r.pid, name: r.name })),
        signature: false,
      });
      if (i < batches.length - 1) await new Promise((r) => setTimeout(r, 4000));
    }
    for (const r of readers) rcMentioned.add(r.pid);
    if (rcLast) renderReadCheck(rcLast);
    setMsg($("rcMentionMsg"), `${readers.length} 人にメンションを送りました`, "ok");
  } catch (err) {
    setMsg($("rcMentionMsg"), err.message, "err");
  } finally {
    localSends--;
    btn.disabled = false;
  }
});

// ---------- 予約送信 ----------
const STATUS_LABEL = { pending: "予約中", sent: "送信済み", failed: "失敗", cancelled: "取り消し" };

function schedTime(ms) {
  return new Date(ms).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

const WEEKDAY_JP = ["日", "月", "火", "水", "木", "金", "土"];
function schedClock(item) {
  return `${String(item.hh).padStart(2, "0")}:${String(item.mm).padStart(2, "0")}`;
}

async function loadSchedule() {
  try {
    const data = await api("/api/schedule");
    const list = $("schedList");
    list.textContent = "";
    $("schedEmpty").classList.toggle("hidden", data.items.length > 0);
    for (const item of data.items) {
      const li = document.createElement("li");
      const head = document.createElement("div");
      const recurring = item.repeat && item.repeat !== "none";
      let label;
      const recurTail = item.status === "pending" ? `次回 ${schedTime(item.sendAt)}` : (item.status === "cancelled" ? "停止中" : (STATUS_LABEL[item.status] || item.status));
      if (item.repeat === "daily") {
        label = `毎日 ${schedClock(item)} ・ ${recurTail}`;
      } else if (item.repeat === "weekly") {
        const days = (item.weekdays || []).slice().sort().map((d) => WEEKDAY_JP[d]).join("");
        label = `毎週(${days}) ${schedClock(item)} ・ ${recurTail}`;
      } else {
        label = `${schedTime(item.sendAt)} ・ ${STATUS_LABEL[item.status] || item.status}`;
      }
      head.textContent = label;
      const body = document.createElement("div");
      body.textContent = item.text;
      li.append(head, body);
      if (recurring && item.lastRunAt) {
        const lr = document.createElement("div");
        lr.className = "msg sub";
        lr.textContent = `前回: ${schedTime(item.lastRunAt)} ${item.lastStatus === "sent" ? "✓ 送信" : "✕ 失敗"}${item.lastStatus === "failed" && item.lastError ? `（${item.lastError}）` : ""}`;
        li.append(lr);
      }
      if (item.status === "failed" && item.error) {
        const err = document.createElement("div");
        err.textContent = item.error;
        li.append(err);
      }
      if (item.status === "pending") {
        const cancel = document.createElement("button");
        cancel.className = "btn ghost small";
        cancel.type = "button";
        cancel.textContent = recurring ? "停止" : "取り消す";
        cancel.addEventListener("click", async () => {
          try {
            await api("/api/schedule/cancel", { id: item.id });
            loadSchedule();
          } catch (err) {
            setMsg($("schedMsg"), err.message, "err");
          }
        });
        li.append(cancel);
      }
      list.append(li);
    }
  } catch (err) {
    setMsg($("schedMsg"), err.message, "err");
  }
}

function updateSchedRepeatUI() {
  const mode = $("schedRepeat").value;
  $("schedAtRow").classList.toggle("hidden", mode !== "none");
  $("schedTimeRow").classList.toggle("hidden", mode === "none");
  $("schedWeekRow").classList.toggle("hidden", mode !== "weekly");
}
$("schedRepeat").addEventListener("change", updateSchedRepeatUI);
updateSchedRepeatUI();

$("schedAddBtn").addEventListener("click", async () => {
  const msgEl = $("schedMsg");
  const chatMid = $("schedChat").value.trim();
  const text = $("schedText").value.trim();
  const mode = $("schedRepeat").value;
  if (!isChatMid(chatMid)) return setMsg(msgEl, "チャットの ID（m で始まる）を入力してください", "err");
  if (!text) return setMsg(msgEl, "メッセージを入力してください", "err");

  const payload = { chatMid, text, signature: $("schedSig").checked, repeat: mode, tzOffset: new Date().getTimezoneOffset() };
  if (mode === "none") {
    const at = $("schedAt").value ? new Date($("schedAt").value).getTime() : NaN;
    if (!Number.isFinite(at)) return setMsg(msgEl, "送る日時を選んでください", "err");
    payload.sendAt = at;
  } else {
    const time = $("schedTime").value;
    if (!time) return setMsg(msgEl, "時刻を選んでください", "err");
    payload.time = time;
    if (mode === "weekly") {
      const days = [...document.querySelectorAll("#schedWeekdays input:checked")].map((c) => Number(c.value));
      if (!days.length) return setMsg(msgEl, "曜日を 1 つ以上選んでください", "err");
      payload.weekdays = days;
    }
  }

  const btn = $("schedAddBtn");
  btn.disabled = true;
  try {
    await api("/api/schedule", payload);
    $("schedText").value = "";
    setMsg(msgEl, "予約しました", "ok");
    loadSchedule();
  } catch (err) {
    setMsg(msgEl, err.message, "err");
  } finally {
    btn.disabled = false;
  }
});

// ---------- 全OC横断ビュー ----------
function overviewRelTime(ms) {
  if (!ms) return "";
  const d = Date.now() - ms;
  if (d < 60_000) return "たった今";
  if (d < 3_600_000) return `${Math.floor(d / 60_000)}分前`;
  if (d < 86_400_000) return `${Math.floor(d / 3_600_000)}時間前`;
  return new Date(ms).toLocaleDateString("ja-JP", { month: "numeric", day: "numeric" });
}

async function loadOverview() {
  const list = $("overviewList");
  const msg = $("overviewMsg");
  list.textContent = "";
  setMsg(msg, "読み込み中…");
  try {
    const data = await api("/api/overview");
    const rooms = data.rooms || [];
    if (!rooms.length) {
      setMsg(msg, "参加中のオープンチャットが見つかりませんでした");
      return;
    }
    // 未読が多い順に並べる
    rooms.sort((a, b) => (b.unreadCount || 0) - (a.unreadCount || 0));
    setMsg(msg, "");
    for (const r of rooms) {
      const li = document.createElement("li");
      li.className = "overview-item";

      const head = document.createElement("div");
      head.className = "ov-head";
      const name = document.createElement("span");
      name.className = "ov-name";
      name.textContent = r.name;
      head.appendChild(name);
      const badges = document.createElement("span");
      badges.className = "ov-badges";
      if (Number.isFinite(r.memberCount)) {
        const m = document.createElement("span");
        m.className = "ov-badge";
        m.textContent = `👥 ${r.memberCount}`;
        m.title = "メンバー数";
        badges.appendChild(m);
      }
      if (Number.isFinite(r.unreadCount) && r.unreadCount > 0) {
        const u = document.createElement("span");
        u.className = "ov-badge unread";
        u.textContent = `未読 ${r.unreadCount}`;
        badges.appendChild(u);
      }
      head.appendChild(badges);
      li.appendChild(head);

      const last = document.createElement("div");
      last.className = "ov-last";
      if (r.ok) {
        const who = r.lastSender ? `${r.lastSender}: ` : "";
        last.textContent = r.lastText ? `${who}${r.lastText}` : "（メッセージなし）";
      } else {
        last.textContent = "（情報を取得できませんでした）";
        last.classList.add("err");
      }
      li.appendChild(last);

      const foot = document.createElement("div");
      foot.className = "ov-foot";
      const when = document.createElement("span");
      when.textContent = overviewRelTime(r.lastAt);
      foot.appendChild(when);
      const open = document.createElement("button");
      open.className = "btn ghost small";
      open.type = "button";
      open.textContent = "この部屋を選ぶ";
      open.addEventListener("click", () => {
        selectChat({ mid: r.mid, name: r.name });
        showToast(`「${r.name}」を選択しました`);
      });
      foot.appendChild(open);
      li.appendChild(foot);

      list.appendChild(li);
    }
  } catch (err) {
    setMsg(msg, err.message, "err");
  }
}

$("overviewReload").addEventListener("click", loadOverview);

// ---------- 文字数カウンター ----------
$("countInput").addEventListener("input", (e) => {
  const s = e.target.value;
  const chars = Array.from(s).length;
  $("countNum").textContent = String(chars);
  $("countLines").textContent = String(s ? s.split("\n").length : 0);
  $("countWarn").classList.toggle("hidden", chars <= 500);
});

// ---------- ユニコード解析 ----------
const UNI_LIMIT = 300;
const INVISIBLE_RE = /\p{Cf}|\p{Zs}|\p{Cc}/u;
$("uniInput").addEventListener("input", (e) => {
  const chars = Array.from(e.target.value);
  const body = $("uniBody");
  body.replaceChildren();
  const shown = chars.slice(0, UNI_LIMIT);
  for (const ch of shown) {
    const cp = ch.codePointAt(0);
    const tr = document.createElement("tr");
    const cells = [
      ch === "\n" ? "改行" : ch === "\t" ? "タブ" : ch === " " ? "空白" : ch,
      "U+" + cp.toString(16).toUpperCase().padStart(4, "0"),
      String(cp),
      INVISIBLE_RE.test(ch) ? "見えない文字" : "",
    ];
    for (const text of cells) {
      const td = document.createElement("td");
      td.textContent = text;
      tr.appendChild(td);
    }
    body.appendChild(tr);
  }
  const extra = chars.length > UNI_LIMIT ? `（先頭 ${UNI_LIMIT} 文字のみ表示）` : "";
  $("uniSummary").textContent = chars.length ? `全 ${chars.length} 文字 ${extra}` : "";
});

// ---------- メタデータ解析 ----------
let metaLast = null;
let metaSnap = null;
let metaLastDiff = null;
let metaBulkTimer = null;
let cliWatchTimer = null;
const META_SNAP_PREFIX = "lt_meta_snap_";
const META_TPL_KEY = "lt_meta_tpls";

function metaTime(ms) {
  return ms ? fmtTime(ms) : "";
}

// ---------- contentMetadata ビューア（ツリー / 整形 / 生 + ワンコピー） ----------
const META_VIEW_MAX_LINES = 400;

// JSON 風の文字列を色分け用の断片に分ける（テキストはそのまま）
function metaJsonSpans(text) {
  const s = String(text == null ? "" : text);
  const out = [];
  const re = /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*")(\s*:)?|\b(?:true|false)\b|\bnull\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  let last = 0;
  let m;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push({ text: s.slice(last, m.index), cls: "" });
    if (m[1] !== undefined) {
      out.push({ text: m[1], cls: m[2] ? "mj-key" : "mj-str" });
      if (m[2]) out.push({ text: m[2], cls: "mj-punc" });
    } else if (m[0] === "true" || m[0] === "false") out.push({ text: m[0], cls: "mj-bool" });
    else if (m[0] === "null") out.push({ text: m[0], cls: "mj-null" });
    else out.push({ text: m[0], cls: "mj-num" });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ text: s.slice(last), cls: "" });
  return out;
}

// 行番号つき・色分けつきのコード表示。長い行は折り返す
function metaCodeEl(text, opts) {
  const lines = String(text == null ? "" : text).split("\n");
  const wrap = document.createElement("div");
  wrap.className = "meta-code" + (opts && opts.cls ? " " + opts.cls : "");
  const shown = lines.slice(0, META_VIEW_MAX_LINES);
  for (let i = 0; i < shown.length; i++) {
    const row = document.createElement("div");
    row.className = "mc-row";
    const ln = document.createElement("span");
    ln.className = "mc-ln";
    ln.textContent = String(i + 1);
    const lc = document.createElement("span");
    lc.className = "mc-lc";
    for (const sp of metaJsonSpans(shown[i])) {
      if (!sp.cls) lc.appendChild(document.createTextNode(sp.text));
      else {
        const em = document.createElement("span");
        em.className = sp.cls;
        em.textContent = sp.text;
        lc.appendChild(em);
      }
    }
    row.append(ln, lc);
    wrap.appendChild(row);
  }
  if (lines.length > shown.length) {
    const more = document.createElement("div");
    more.className = "mc-more";
    more.textContent = "… 残り " + (lines.length - shown.length) + " 行は省略（コピーは全文）";
    wrap.appendChild(more);
  }
  return wrap;
}

function metaPrimEl(v) {
  const span = document.createElement("span");
  if (v === null) {
    span.className = "mj-null";
    span.textContent = "null";
  } else if (typeof v === "string") {
    span.className = "mj-str";
    span.textContent = JSON.stringify(v);
  } else if (typeof v === "boolean") {
    span.className = "mj-bool";
    span.textContent = String(v);
  } else if (typeof v === "number") {
    span.className = "mj-num";
    span.textContent = String(v);
  } else {
    span.className = "mj-other";
    span.textContent = String(v);
  }
  return span;
}

// JSON を折りたためるツリーにする
function metaTreeNode(keyLabel, v, depth) {
  const isObj = v !== null && typeof v === "object";
  if (!isObj) {
    const row = document.createElement("div");
    row.className = "mt-row";
    if (keyLabel !== null && keyLabel !== undefined) {
      const k = document.createElement("span");
      k.className = "mt-key";
      k.textContent = keyLabel;
      const c = document.createElement("span");
      c.className = "mj-punc";
      c.textContent = ": ";
      row.append(k, c);
    }
    row.appendChild(metaPrimEl(v));
    return row;
  }
  const arr = Array.isArray(v);
  const entries = arr ? v.map((x, i) => [i, x]) : Object.entries(v);
  const box = document.createElement("details");
  box.className = "mt-node";
  box.open = depth < 2;
  const sum = document.createElement("summary");
  if (keyLabel !== null && keyLabel !== undefined) {
    const k = document.createElement("span");
    k.className = "mt-key";
    k.textContent = keyLabel;
    const c = document.createElement("span");
    c.className = "mj-punc";
    c.textContent = ": ";
    sum.append(k, c);
  }
  const openB = document.createElement("span");
  openB.className = "mj-punc";
  openB.textContent = arr ? "[" : "{";
  const cnt = document.createElement("span");
  cnt.className = "mt-count";
  cnt.textContent = " " + entries.length + (arr ? " 件 " : " キー ");
  const closeB = document.createElement("span");
  closeB.className = "mj-punc";
  closeB.textContent = arr ? "]" : "}";
  sum.append(openB, cnt, closeB);
  box.appendChild(sum);
  const kids = document.createElement("div");
  kids.className = "mt-kids";
  for (const [k, val] of entries) {
    kids.appendChild(metaTreeNode(arr ? "[" + k + "]" : String(k), val, depth + 1));
  }
  if (!entries.length) {
    const empty = document.createElement("div");
    empty.className = "mt-empty";
    empty.textContent = "（空）";
    kids.appendChild(empty);
  }
  box.appendChild(kids);
  return box;
}

function metaTreeEl(value) {
  const wrap = document.createElement("div");
  wrap.className = "meta-tree";
  wrap.appendChild(metaTreeNode(null, value, 0));
  return wrap;
}

// コピー（clipboard が使えない環境は execCommand にフォールバック）
async function metaCopyText(text, okMsg) {
  const t = String(text == null ? "" : text);
  try {
    await navigator.clipboard.writeText(t);
    showToast(okMsg || "コピーしました");
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = t;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      showToast(ok ? (okMsg || "コピーしました") : "コピーできませんでした", !ok);
      return ok;
    } catch {
      showToast("コピーできませんでした", true);
      return false;
    }
  }
}

function metaCopyBtn(label, getText, okMsg, cls) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn ghost small meta-copy-btn " + (cls || "meta-copy-json");
  btn.textContent = label;
  btn.title = "ワンクリックでコピー";
  btn.addEventListener("click", async () => {
    const ok = await metaCopyText(typeof getText === "function" ? getText() : getText, okMsg);
    if (!ok) return;
    const old = btn.textContent;
    btn.textContent = "✓ コピー済み";
    btn.classList.add("copied");
    clearTimeout(btn._copyT);
    btn._copyT = setTimeout(() => {
      btn.textContent = old;
      btn.classList.remove("copied");
    }, 1200);
  });
  return btn;
}

// タブ（ツリー / 整形 / 生）＋ワンコピー付きのビュー
function metaBuildPanes(defs, initialId) {
  const wrap = document.createElement("div");
  wrap.className = "meta-view";
  const bar = document.createElement("div");
  bar.className = "meta-view-bar";
  const tabs = document.createElement("div");
  tabs.className = "meta-tabs";
  const panes = document.createElement("div");
  panes.className = "meta-panes";
  const btns = new Map();
  const frames = new Map();
  let active = defs.find((d) => d.id === initialId) || defs[0];
  function select(id) {
    active = defs.find((d) => d.id === id) || defs[0];
    for (const [k, bt] of btns) {
      bt.classList.toggle("on", k === active.id);
      bt.setAttribute("aria-selected", k === active.id ? "true" : "false");
    }
    for (const [k, fr] of frames) fr.hidden = k !== active.id;
  }
  for (const d of defs) {
    const bt = document.createElement("button");
    bt.type = "button";
    bt.className = "meta-tab";
    bt.textContent = d.label;
    if (d.title) bt.title = d.title;
    bt.addEventListener("click", () => select(d.id));
    btns.set(d.id, bt);
    tabs.appendChild(bt);
    const fr = document.createElement("div");
    fr.className = "meta-pane";
    fr.dataset.pane = d.id;
    fr.appendChild(d.node);
    frames.set(d.id, fr);
    panes.appendChild(fr);
  }
  bar.appendChild(tabs);
  bar.appendChild(metaCopyBtn("⧉ JSONコピー", () => {
    const cur = active;
    return cur && cur.copy !== undefined && cur.copy !== null ? cur.copy : (cur ? cur.text : "");
  }, "表示中の内容をコピーしました"));
  wrap.append(bar, panes);
  select(initialId);
  wrap._metaActive = () => active;
  return wrap;
}

// 拡大表示（モーダル）
function metaOpenViewer(title, defs) {
  let over = document.getElementById("metaViewerOverlay");
  if (!over) {
    over = document.createElement("div");
    over.id = "metaViewerOverlay";
    over.className = "meta-viewer-overlay";
    over.hidden = true;
    const box = document.createElement("div");
    box.className = "meta-viewer";
    const head = document.createElement("div");
    head.className = "meta-viewer-head";
    const t = document.createElement("b");
    t.className = "meta-viewer-title";
    const x = document.createElement("button");
    x.type = "button";
    x.className = "btn ghost small meta-viewer-close";
    x.textContent = "✕ 閉じる";
    head.append(t, x);
    const body = document.createElement("div");
    body.className = "meta-viewer-body";
    box.append(head, body);
    over.appendChild(box);
    document.body.appendChild(over);
    const close = () => { over.hidden = true; };
    x.addEventListener("click", close);
    over.addEventListener("mousedown", (e) => { if (e.target === over) close(); });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !over.hidden) {
        e.stopPropagation();
        close();
      }
    }, true);
  }
  const titleEl = over.querySelector(".meta-viewer-title");
  if (titleEl) titleEl.textContent = title;
  const body = over.querySelector(".meta-viewer-body");
  body.replaceChildren();
  body.appendChild(metaBuildPanes(defs, defs[0] && defs[0].id));
  over.hidden = false;
}

// MENTION の内訳を表にする
function metaMentionTable(m, list) {
  const tbl = document.createElement("table");
  tbl.className = "meta-mt";
  const thead = document.createElement("thead");
  const hr = document.createElement("tr");
  for (const label of ["#", "本文の文字", "S", "E", "相手 (M)", "A"]) {
    const th = document.createElement("th");
    th.scope = "col";
    th.textContent = label;
    hr.appendChild(th);
  }
  thead.appendChild(hr);
  tbl.appendChild(thead);
  const tbody = document.createElement("tbody");
  const bodyText = String(m && m.text != null ? m.text : "");
  list.forEach((me, i) => {
    const tr = document.createElement("tr");
    const S = Number(me && me.S), E = Number(me && me.E);
    const td = (txt, cls, title) => {
      const c = document.createElement("td");
      c.textContent = txt;
      if (cls) c.className = cls;
      if (title) c.title = title;
      tr.appendChild(c);
    };
    td(String(i + 1), "num");
    const label = Number.isInteger(S) && Number.isInteger(E) && S >= 0 && E >= S
      ? "「" + bodyText.slice(S, E) + "」"
      : "(範囲不明)";
    td(label);
    td(me && me.S !== undefined ? String(me.S) : "", "num");
    td(me && me.E !== undefined ? String(me.E) : "", "num");
    const pid = me && me.M !== undefined && me.M !== null && me.M !== "" ? String(me.M) : "";
    td(pid || "なし（全員）", pid ? "pid" : "", pid);
    const isAll = String((me && me.A) ?? "0") === "1";
    td(isAll ? "1（@All）" : String((me && me.A) ?? "0"), isAll ? "mt-all" : "num");
    tbody.appendChild(tr);
  });
  tbl.appendChild(tbody);
  return tbl;
}

function metaKVBlock(m, kv) {
  const wrap = document.createElement("div");
  wrap.className = "meta-kv";

  const raw = String(kv.raw == null ? "" : kv.raw);
  let parsed = kv.parsed;
  if ((parsed === null || parsed === undefined) && /^\s*[\[{]/.test(raw)) {
    try { parsed = JSON.parse(raw); } catch { parsed = null; }
  }

  const head = document.createElement("div");
  head.className = "meta-key";
  const name = document.createElement("b");
  name.textContent = kv.key;
  const kind = document.createElement("span");
  kind.className = "meta-kind";
  kind.textContent = kv.kind || "text";
  const len = document.createElement("span");
  len.className = "meta-len";
  len.textContent = raw.length + " 字";
  len.title = "保存されていた文字列の長さ";

  const isObj = parsed !== null && typeof parsed === "object";
  const pretty = parsed !== null && parsed !== undefined && typeof parsed !== "string"
    ? JSON.stringify(parsed, null, 2)
    : (typeof parsed === "string" ? parsed : "");

  const defs = [];
  if (isObj) {
    defs.push({ id: "tree", label: "ツリー", text: pretty, copy: pretty, node: metaTreeEl(parsed), title: "折りたためるツリー表示" });
    defs.push({ id: "json", label: "整形", text: pretty, copy: pretty, node: metaCodeEl(pretty), title: "インデント付きの JSON" });
    defs.push({ id: "raw", label: "生", text: raw, copy: raw, node: metaCodeEl(raw), title: "保存されていた元の文字列" });
  } else if (pretty && pretty !== raw) {
    defs.push({ id: "json", label: "整形", text: pretty, copy: pretty, node: metaCodeEl(pretty) });
    defs.push({ id: "raw", label: "生", text: raw, copy: raw, node: metaCodeEl(raw) });
  } else {
    defs.push({ id: "raw", label: "生", text: raw, copy: raw, node: metaCodeEl(raw) });
  }
  const initial = isObj ? "tree" : defs[0].id;
  const view = metaBuildPanes(defs, initial);

  const acts = document.createElement("span");
  acts.className = "meta-kv-acts";
  acts.appendChild(metaCopyBtn("⧉ JSONコピー", () => {
    const cur = view._metaActive();
    return cur && cur.copy !== undefined && cur.copy !== null ? cur.copy : raw;
  }, kv.key + " をコピーしました"));
  acts.appendChild(metaCopyBtn("生コピー", () => raw, kv.key + "（生）をコピーしました", "meta-copy-raw"));
  const zoom = document.createElement("button");
  zoom.type = "button";
  zoom.className = "btn ghost small meta-zoom-btn";
  zoom.textContent = "⤢ 拡大";
  zoom.title = "広い画面で開く";
  zoom.addEventListener("click", () => metaOpenViewer(kv.key + " — " + (kv.kind || "text") + "（" + raw.length + " 字）", defs));
  acts.appendChild(zoom);
  head.append(name, kind, len, acts);
  wrap.appendChild(head);
  wrap.appendChild(view);

  let mention = null;
  if (kv.key === "MENTION") {
    mention = kv.parsed;
    if (!mention || typeof mention !== "object") {
      try { mention = JSON.parse(kv.raw); } catch { mention = null; }
    }
  }
  if (mention && Array.isArray(mention.MENTIONEES)) {
    const box = document.createElement("div");
    box.className = "meta-mentions-box";
    if (!mention.MENTIONEES.length) {
      const p = document.createElement("div");
      p.className = "find-meta";
      p.textContent = "MENTIONEES は空です";
      box.appendChild(p);
    } else {
      box.appendChild(metaMentionTable(m, mention.MENTIONEES));
    }
    wrap.appendChild(box);
  }
  return wrap;
}

function metaMentionOf(m) {
  for (const kv of m && m.metadata ? m.metadata : []) {
    if (kv.key !== "MENTION") continue;
    let obj = kv.parsed;
    if (!obj || typeof obj !== "object") {
      try { obj = JSON.parse(kv.raw); } catch { obj = null; }
    }
    if (obj && Array.isArray(obj.MENTIONEES)) return obj.MENTIONEES;
  }
  return null;
}

function metaRenderMentionedText(el, text, list) {
  el.replaceChildren();
  const s = String(text || "");
  const spans = [];
  for (const me of list || []) {
    const S = Number(me && me.S), E = Number(me && me.E);
    if (Number.isInteger(S) && Number.isInteger(E) && S >= 0 && E > S && E <= s.length) spans.push({ S, E });
  }
  spans.sort((a, b) => a.S - b.S);
  let pos = 0;
  for (const sp of spans) {
    if (sp.S < pos) continue;
    if (sp.S > pos) el.appendChild(document.createTextNode(s.slice(pos, sp.S)));
    const mark = document.createElement("mark");
    mark.className = "meta-hl";
    mark.textContent = s.slice(sp.S, sp.E);
    el.appendChild(mark);
    pos = sp.E;
  }
  if (pos < s.length) el.appendChild(document.createTextNode(s.slice(pos)));
}

// S/E を UTF-16 とコードポイントの両方で切ってみて、ずれやサロゲート分断を洗い出す
function metaMentionChecks(text, list) {
  const s = String(text || "");
  const cps = Array.from(s);
  return (list || []).map((me, i) => {
    const S = Number(me && me.S), E = Number(me && me.E);
    const valid = Number.isInteger(S) && Number.isInteger(E);
    const inRange = valid && S >= 0 && E >= S && E <= s.length;
    const utf16 = inRange ? s.slice(S, E) : null;
    let cpText = null, cpDiff = false;
    if (valid && S >= 0 && E >= S && E <= cps.length) {
      cpText = cps.slice(S, E).join("");
      if (utf16 !== null && cpText !== utf16) cpDiff = true;
    }
    const flags = [];
    if (!valid) flags.push("S/E が数値ではない");
    else {
      if (S > E) flags.push("S > E");
      if (S < 0 || E > s.length) flags.push("本文の範囲外（UTF-16 長 " + s.length + "）");
      if (S >= 0 && S < s.length) {
        const c = s.charCodeAt(S);
        if (c >= 0xdc00 && c <= 0xdfff) flags.push("S がサロゲートペアの途中");
      }
      if (E > 0 && E <= s.length) {
        const c = s.charCodeAt(E - 1);
        if (c >= 0xd800 && c <= 0xdbff) flags.push("E がサロゲートペアの途中");
      }
      if (utf16 === "") flags.push("抽出文字列が空");
    }
    if (cpDiff) flags.push("コードポイント位置として切ると「" + cpText + "」");
    return { i, S, E, A: me && me.A, M: me && me.M, utf16, cpText, cpDiff, flags };
  });
}

function metaJsonEditor() {
  const raw = $("metaSendJson").value.trim();
  if (!raw) return {};
  try {
    const obj = JSON.parse(raw);
    return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
  } catch { return {}; }
}

function metaParseEditorMention() {
  const obj = metaJsonEditor();
  let mv = obj.MENTION;
  if (!mv) return [];
  if (typeof mv === "string") {
    try { mv = JSON.parse(mv); } catch { return []; }
  }
  return mv && Array.isArray(mv.MENTIONEES) ? mv.MENTIONEES : [];
}

function metaWriteMentionList(list, opts = {}) {
  const obj = metaJsonEditor();
  obj.MENTION = JSON.stringify({ MENTIONEES: list });
  $("metaSendJson").value = JSON.stringify(obj, null, 2);
  metaRemixRebase(list);
  metaRenderMentionViewBox();
  if (opts.rebuildTable) metaRenderMentionEditorBox(list, $("metaSendText").value);
}

// リミックス: 「送信欄へ」で読み込んだ文の S/E を、本文の書き換えに追従させる
let metaRemix = null;

function metaRemixWordsFrom(text, list) {
  return (list || []).map((me) => {
    const S = Number(me && me.S), E = Number(me && me.E);
    const word = Number.isInteger(S) && Number.isInteger(E) && S >= 0 && E <= text.length && E >= S ? text.slice(S, E) : "";
    return { S, E, word };
  });
}

function metaRemixRebase(list) {
  if (!metaRemix) return;
  const text = $("metaSendText").value;
  const arr = list || metaParseEditorMention();
  metaRemix.lastText = text;
  metaRemix.words = metaRemixWordsFrom(text, arr);
}

// newText の中から word を探し、prevPos に一番近い（重なり合わない）位置を返す
function metaFindWordNear(text, word, prevPos, used) {
  if (!word) return -1;
  let best = -1;
  let bestDist = Infinity;
  let from = 0;
  while (from <= text.length) {
    const pos = text.indexOf(word, from);
    if (pos < 0) break;
    const clash = (used || []).some(([a, b]) => pos < b && pos + word.length > a);
    if (!clash) {
      const dist = Math.abs(pos - (Number.isFinite(prevPos) ? prevPos : 0));
      if (dist < bestDist) { best = pos; bestDist = dist; }
    }
    from = pos + Math.max(1, word.length);
  }
  return best;
}

function metaRemixSync() {
  if (!metaRemix) return false;
  const cur = $("metaSendText").value;
  if (cur === metaRemix.lastText) return false;
  const list = metaParseEditorMention();
  if (list.length !== metaRemix.words.length) {
    metaRemixRebase(list);
    return false;
  }
  const used = [];
  let changed = false;
  const next = list.map((me, i) => {
    const word = metaRemix.words[i] && metaRemix.words[i].word;
    if (!word) return me;
    const pref = Number.isFinite(Number(me.S)) ? Number(me.S) : 0;
    const pos = metaFindWordNear(cur, word, pref, used);
    if (pos < 0) return me;
    used.push([pos, pos + word.length]);
    const S = String(pos), E = String(pos + word.length);
    if (String(me.S) !== S || String(me.E) !== E) {
      changed = true;
      return Object.assign({}, me, { S, E });
    }
    return me;
  });
  metaRemix.lastText = cur;
  metaRemix.words = metaRemixWordsFrom(cur, next);
  if (changed) {
    const obj = metaJsonEditor();
    obj.MENTION = JSON.stringify({ MENTIONEES: next });
    $("metaSendJson").value = JSON.stringify(obj, null, 2);
  }
  return changed;
}

function renderMetaRemixBar() {
  const bar = $("metaRemixBar");
  if (!bar) return;
  bar.replaceChildren();
  if (!metaRemix) { bar.classList.add("hidden"); return; }
  bar.classList.remove("hidden");
  const span = document.createElement("span");
  span.textContent = "🔀 リミックス中: 本文を書き換えると S/E が同じ語に追従します（元の発言 #" + String(metaRemix.id || "?").slice(-6) + "）";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn ghost small";
  btn.textContent = "追従を解除";
  btn.addEventListener("click", () => {
    metaRemix = null;
    renderMetaRemixBar();
    setMsg($("metaSendMsg"), "リミックスの追従を解除しました（S/E はそのまま）", "ok");
  });
  bar.append(span, btn);
}

function metaShiftMention(i, field, delta) {
  const list = metaParseEditorMention();
  const me = list[i];
  if (!me) return;
  const cur = Number(me[field]);
  let nv = (Number.isFinite(cur) ? cur : 0) + delta;
  if (nv < 0) nv = 0;
  me[field] = String(nv);
  metaWriteMentionList(list, { rebuildTable: true });
  setMsg($("metaSendMsg"), "#" + (i + 1) + " の " + field + " を " + nv + " にしました", "ok");
}

function metaUpdateSelInfo() {
  const el = $("metaSelInfo");
  const ta = $("metaSendText");
  if (!el || !ta) return;
  const S = ta.selectionStart, E = ta.selectionEnd;
  if (typeof S === "number" && typeof E === "number" && E > S) {
    const sel = ta.value.slice(S, E);
    el.textContent = "選択中: 「" + (sel.length > 40 ? sel.slice(0, 40) + "…" : sel) + "」 S=" + S + " E=" + E + "（" + (E - S) + " 字）";
    el.classList.add("on");
  } else {
    el.textContent = "本文の語をドラッグ（スマホは長押し）で選択して「選択語を@化」→ S/E が自動計算されます";
    el.classList.remove("on");
  }
}

function metaRenderMentionViewBox() {
  const box = $("metaMentionView");
  if (!box) return;
  box.replaceChildren();
  const text = $("metaSendText").value;
  const list = metaParseEditorMention();
  const cpLen = Array.from(text).length;
  const head = document.createElement("div");
  head.className = "meta-mv-head";
  head.textContent = list.length
    ? "MENTION プレビュー（" + list.length + " 件・本文 UTF-16 " + text.length + " / コードポイント " + cpLen + (cpLen !== text.length ? "・絵文字あり" : "") + "）"
    : "MENTION プレビュー（送信欄の JSON に MENTION を入れると表示）";
  box.appendChild(head);
  const pre = document.createElement("div");
  pre.className = "meta-mv-text";
  if (text) metaRenderMentionedText(pre, text, list);
  else pre.textContent = "（本文なし）";
  box.appendChild(pre);
  for (const c of metaMentionChecks(text, list)) {
    const row = document.createElement("div");
    row.className = "meta-mv-row" + (c.flags.length ? " bad" : "");
    const txt = document.createElement("span");
    txt.className = "mv-row-txt";
    const who = c.M ? "M=" + c.M : "M=なし（全員）";
    const shown = c.utf16 === null ? "(範囲不正)" : "「" + (c.utf16 === "" ? "∅" : c.utf16) + "」";
    txt.textContent = "#" + (c.i + 1) + " S=" + c.S + " E=" + c.E + " " + shown + " " + who + " A=" + (c.A ?? "0") + (c.flags.length ? " ⚠ " + c.flags.join(" / ") : " ✓");
    const shifts = document.createElement("span");
    shifts.className = "mv-shifts";
    const mk = (label, field, delta, title) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "mv-shift";
      b.textContent = label;
      b.title = title;
      b.addEventListener("click", () => metaShiftMention(c.i, field, delta));
      return b;
    };
    shifts.append(
      mk("S−", "S", -1, "S を 1 減らす"),
      mk("S+", "S", 1, "S を 1 増やす"),
      mk("E−", "E", -1, "E を 1 減らす"),
      mk("E+", "E", 1, "E を 1 増やす")
    );
    row.append(txt, shifts);
    box.appendChild(row);
  }
}

function metaRenderMentionEditorBox(list, text) {
  const box = $("metaMentionEditor");
  if (!box) return;
  box.replaceChildren();
  const wrap = document.createElement("div");
  wrap.className = "mv-ed-wrap";
  const title = document.createElement("div");
  title.className = "mv-ed-title";
  title.textContent = "MENTION パラメータ表（S / E / M / A を直接編集）";
  wrap.appendChild(title);
  const scroll = document.createElement("div");
  scroll.className = "mv-ed-scroll";
  const tbl = document.createElement("table");
  tbl.className = "meta-mv-table";
  const thead = document.createElement("thead");
  const hr = document.createElement("tr");
  for (const label of ["#", "語", "S", "E", "ずらし", "相手 (M)", "A", ""]) {
    const th = document.createElement("th");
    th.scope = "col";
    th.textContent = label;
    hr.appendChild(th);
  }
  thead.appendChild(hr);
  tbl.appendChild(thead);
  const tbody = document.createElement("tbody");
  (list || []).forEach((me, i) => {
    const tr = document.createElement("tr");
    const td = (cls) => { const c = document.createElement("td"); if (cls) c.className = cls; tr.appendChild(c); return c; };
    td("num").textContent = String(i + 1);
    const wordTd = td("mv-word");
    const refreshWord = () => {
      const S = Number(me.S), E = Number(me.E);
      wordTd.textContent = Number.isInteger(S) && Number.isInteger(E) && S >= 0 && E >= S && E <= text.length
        ? "「" + (text.slice(S, E) || "∅") + "」"
        : "(範囲不正)";
    };
    refreshWord();
    const sTd = td();
    const sInp = document.createElement("input");
    sInp.type = "number"; sInp.step = "1"; sInp.min = "0"; sInp.className = "mv-num";
    sInp.value = me && me.S !== undefined ? String(me.S) : "";
    sInp.setAttribute("aria-label", "#" + (i + 1) + " S");
    sInp.addEventListener("input", () => {
      me.S = sInp.value;
      metaWriteMentionList(list);
      refreshWord();
    });
    sTd.appendChild(sInp);
    const eTd = td();
    const eInp = document.createElement("input");
    eInp.type = "number"; eInp.step = "1"; eInp.min = "0"; eInp.className = "mv-num";
    eInp.value = me && me.E !== undefined ? String(me.E) : "";
    eInp.setAttribute("aria-label", "#" + (i + 1) + " E");
    eInp.addEventListener("input", () => {
      me.E = eInp.value;
      metaWriteMentionList(list);
      refreshWord();
    });
    eTd.appendChild(eInp);
    const shTd = td();
    const shifts = document.createElement("span");
    shifts.className = "mv-shifts";
    for (const [label, field, delta, tip] of [["S−", "S", -1, "S-1"], ["S+", "S", 1, "S+1"], ["E−", "E", -1, "E-1"], ["E+", "E", 1, "E+1"]]) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "mv-shift"; b.textContent = label; b.title = tip;
      b.addEventListener("click", () => metaShiftMention(i, field, delta));
      shifts.appendChild(b);
    }
    shTd.appendChild(shifts);
    const mTd = td();
    const mInp = document.createElement("input");
    mInp.type = "text"; mInp.value = me && me.M !== undefined && me.M !== null ? String(me.M) : "";
    mInp.placeholder = me && String(me.A ?? "0") === "1" ? "A=1（全員）" : "pid / 空=全員";
    mInp.setAttribute("list", "metaMentionPidList");
    mInp.setAttribute("aria-label", "#" + (i + 1) + " M");
    mInp.addEventListener("input", () => {
      const v = mInp.value.trim();
      if (v) me.M = v; else delete me.M;
      metaWriteMentionList(list);
    });
    mTd.appendChild(mInp);
    const aTd = td("num");
    const aInp = document.createElement("input");
    aInp.type = "checkbox";
    aInp.checked = String((me && me.A) ?? "0") === "1";
    aInp.setAttribute("aria-label", "#" + (i + 1) + " A=1（@All）");
    aInp.addEventListener("change", () => {
      me.A = aInp.checked ? "1" : "0";
      metaWriteMentionList(list);
    });
    aTd.appendChild(aInp);
    const delTd = td();
    const del = document.createElement("button");
    del.type = "button"; del.className = "btn ghost small mv-del"; del.textContent = "×"; del.title = "この行を削除";
    del.addEventListener("click", () => {
      const cur = metaParseEditorMention();
      cur.splice(i, 1);
      metaWriteMentionList(cur, { rebuildTable: true });
      renderMetaRemixBar();
    });
    delTd.appendChild(del);
    tbody.appendChild(tr);
  });
  tbl.appendChild(tbody);
  scroll.appendChild(tbl);
  wrap.appendChild(scroll);
  const addBtn = document.createElement("button");
  addBtn.type = "button";
  addBtn.className = "btn ghost small mv-add";
  addBtn.textContent = "＋ MENTION 行を追加（選択範囲があればそこに）";
  addBtn.addEventListener("click", () => {
    const ta = $("metaSendText");
    const cur = metaParseEditorMention();
    const S = typeof ta.selectionStart === "number" ? ta.selectionStart : 0;
    const E = typeof ta.selectionEnd === "number" ? ta.selectionEnd : 0;
    cur.push({ S: String(S), E: String(E > S ? E : S), A: "0" });
    metaWriteMentionList(cur, { rebuildTable: true });
    renderMetaRemixBar();
  });
  wrap.appendChild(addBtn);
  box.appendChild(wrap);
}

function renderMetaMentionPreview() {
  metaRenderMentionViewBox();
  metaRenderMentionEditorBox(metaParseEditorMention(), $("metaSendText").value);
  renderMetaRemixBar();
  metaUpdateSelInfo();
}

function metaComputeStats(messages) {
  const keyStats = {};
  const mention = { entries: 0, messages: 0, allFlag: 0, invisible: 0, dupPid: 0, outOfRange: 0, sGtE: 0, splitSurrogate: 0, withPid: 0, uniquePids: 0, allRate: 0 };
  const unknown = {};
  const pids = new Set();
  for (const m of messages || []) {
    const text = String(m.text || "");
    const ctKey = m.contentType === null || m.contentType === undefined ? "null" : String(m.contentType);
    const sender = m.mine ? "自分" : (m.from || "?");
    for (const kv of m.metadata || []) {
      const len = String(kv.raw || "").length;
      let st = keyStats[kv.key];
      if (!st) st = keyStats[kv.key] = { key: kv.key, count: 0, senders: [], contentTypes: [], minLen: len, maxLen: len, values: {} };
      st.count++;
      if (!st.contentTypes.includes(ctKey)) st.contentTypes.push(ctKey);
      if (len < st.minLen) st.minLen = len;
      if (len > st.maxLen) st.maxLen = len;
      const vkey = kv.raw.length > 120 ? kv.raw.slice(0, 120) + "…" : kv.raw;
      st.values[vkey] = (st.values[vkey] || 0) + 1;
      if (kv.key === "MENTION") {
        const list = metaMentionOf(m);
        if (Array.isArray(list)) {
          mention.messages++;
          mention.entries += list.length;
          const seenPid = new Set();
          for (const me of list) {
            const S = Number(me && me.S), E = Number(me && me.E);
            const pid = me && me.M !== undefined && me.M !== null ? String(me.M) : "";
            if (String((me && me.A) ?? "0") === "1") mention.allFlag++;
            if (S === 0 && E === 1) mention.invisible++;
            if (pid) {
              mention.withPid++;
              pids.add(pid);
              if (seenPid.has(pid)) mention.dupPid++;
              seenPid.add(pid);
            }
            if (Number.isFinite(S) && Number.isFinite(E)) {
              if (S > E) mention.sGtE++;
              if (S < 0 || E > text.length || E < 0) mention.outOfRange++;
              else if (E > S) {
                const cS = text.charCodeAt(S), cE = text.charCodeAt(E - 1);
                if ((cS >= 0xdc00 && cS <= 0xdfff) || (cE >= 0xd800 && cE <= 0xdbff)) mention.splitSurrogate++;
              }
            }
          }
        }
      } else {
        let uk = unknown[kv.key];
        if (!uk) uk = unknown[kv.key] = { key: kv.key, count: 0, samples: [] };
        uk.count++;
        if (uk.samples.length < 5 && !uk.samples.includes(vkey)) uk.samples.push(vkey);
      }
    }
  }
  for (const st of Object.values(keyStats)) {
    st.top = Object.entries(st.values).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([value, count]) => ({ value, count }));
    delete st.values;
  }
  mention.uniquePids = pids.size;
  mention.allRate = mention.entries ? Math.round((mention.allFlag / mention.entries) * 100) : 0;
  return { keys: keyStats, mention, unknown: Object.values(unknown) };
}

// 送信前と echo（保存後）をキー単位で比べる
function metaDiffObjects(before, afterMeta) {
  const beforeStr = {};
  for (const [k, v] of Object.entries(before && typeof before === "object" ? before : {})) {
    beforeStr[String(k)] = typeof v === "string" ? v : (v === null || v === undefined ? "" : JSON.stringify(v));
  }
  const afterStr = {};
  for (const kv of afterMeta || []) afterStr[kv.key] = kv.raw;
  const survived = [], dropped = [], added = [], changed = [];
  for (const k of Object.keys(beforeStr)) {
    if (!(k in afterStr)) dropped.push(k);
    else if (afterStr[k] !== beforeStr[k]) changed.push({ key: k, before: beforeStr[k], after: afterStr[k] });
    else survived.push(k);
  }
  for (const k of Object.keys(afterStr)) if (!(k in beforeStr)) added.push(k);
  return { survived, dropped, added, changed, beforeCount: Object.keys(beforeStr).length, afterCount: Object.keys(afterStr).length, echo: !!afterMeta };
}

function metaClip(s, n = 160) {
  const t = String(s ?? "");
  return t.length > n ? t.slice(0, n) + "…（全 " + t.length + " 文字）" : t;
}

function renderMetaDiffInto(container, before, afterMeta, note) {
  if (!container) return;
  container.replaceChildren();
  const diff = metaDiffObjects(before, afterMeta);
  const head = document.createElement("div");
  head.className = "diff-head";
  head.textContent = (note ? note + ": " : "") + "送信 " + diff.beforeCount + " キー → 保存後 " + diff.afterCount + " キー" +
    (diff.echo ? "" : "（echo なし）") +
    "  生存 " + diff.survived.length + " / 消えた " + diff.dropped.length + " / 足された " + diff.added.length + " / 変更 " + diff.changed.length;
  container.appendChild(head);
  const addRow = (cls, tag, text) => {
    const row = document.createElement("div");
    row.className = "diff-row " + cls;
    const tg = document.createElement("span");
    tg.className = "diff-tag";
    tg.textContent = tag;
    const val = document.createElement("span");
    val.className = "diff-val";
    val.textContent = text;
    row.append(tg, val);
    container.appendChild(row);
  };
  for (const k of diff.dropped) addRow("dropped", "消えた", k + " = " + metaClip(Object.prototype.hasOwnProperty.call(before || {}, k) ? (typeof before[k] === "string" ? before[k] : JSON.stringify(before[k])) : "", 140));
  for (const k of diff.added) {
    let v = "";
    for (const kv of afterMeta || []) if (kv.key === k) v = kv.raw;
    addRow("added", "足された", k + " = " + metaClip(v, 140));
  }
  for (const c of diff.changed) addRow("changed", "値が変わった", c.key + ": " + metaClip(c.before, 100) + "  →  " + metaClip(c.after, 100));
  for (const k of diff.survived) addRow("same", "そのまま", k);
  if (!diff.echo) {
    const p = document.createElement("div");
    p.className = "diff-row";
    p.textContent = "保存後の発言を拾えませんでした（差分は判定できません）";
    container.appendChild(p);
  }
  metaLastDiff = diff;
  return diff;
}

function renderMetaEchoDiff(sentMeta, echo) {
  return renderMetaDiffInto($("metaEchoDiff"), sentMeta, echo ? echo.metadata : null, "echo 差分");
}

function fillMetaCtOptions(messages) {
  const sel = $("metaCt");
  if (!sel) return;
  const keep = sel.value;
  const cts = [...new Set((messages || []).map((m) => (m.contentType === null || m.contentType === undefined ? "null" : String(m.contentType))))].sort();
  sel.replaceChildren();
  const all = document.createElement("option");
  all.value = "";
  all.textContent = "すべての CT";
  sel.appendChild(all);
  for (const c of cts) {
    const o = document.createElement("option");
    o.value = c;
    o.textContent = "CT " + c;
    sel.appendChild(o);
  }
  sel.value = cts.includes(keep) ? keep : "";
}

function xlColLetter(i) {
  let s = "";
  let n = i;
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

// セルの見た目を1つ入れる: 文字列 / { text, cls, title } / { node }
function xlPutItem(td, it) {
  if (it === null || it === undefined) return;
  if (typeof it !== "object") {
    const span = document.createElement("span");
    span.textContent = String(it);
    td.appendChild(span);
    return;
  }
  if (it.node) {
    td.appendChild(it.node);
    return;
  }
  const span = document.createElement("span");
  span.textContent = String(it.text === undefined || it.text === null ? "" : it.text);
  if (it.cls) span.className = it.cls;
  if (it.title) span.title = it.title;
  td.appendChild(span);
}

// Excel風の表: 上に列記号 A B C…、左に行番号、1マスずつ罫線で区切る
function xlTable(opts) {
  const columns = opts.columns || [];
  const rows = opts.rows || [];
  const wrap = document.createElement("div");
  wrap.className = "xl-wrap" + (opts.wrapClass ? " " + opts.wrapClass : "");
  const table = document.createElement("table");
  table.className = "xl" + (opts.className ? " " + opts.className : "");
  const thead = document.createElement("thead");
  const trL = document.createElement("tr");
  trL.className = "xl-letters";
  const cornerL = document.createElement("th");
  cornerL.className = "xl-corner";
  cornerL.setAttribute("aria-hidden", "true");
  trL.appendChild(cornerL);
  columns.forEach((c, i) => {
    const th = document.createElement("th");
    th.scope = "col";
    th.className = "xl-colhead" + (c.num ? " num" : "");
    th.setAttribute("aria-hidden", "true");
    th.textContent = xlColLetter(i);
    trL.appendChild(th);
  });
  thead.appendChild(trL);
  const trH = document.createElement("tr");
  trH.className = "xl-heads";
  const cornerH = document.createElement("th");
  cornerH.className = "xl-corner";
  cornerH.setAttribute("aria-hidden", "true");
  trH.appendChild(cornerH);
  columns.forEach((c) => {
    const th = document.createElement("th");
    th.scope = "col";
    th.className = (c.num ? "num" : "") + (c.cls ? " " + c.cls : "");
    th.textContent = c.label;
    if (c.title) th.title = c.title;
    trH.appendChild(th);
  });
  thead.appendChild(trH);
  table.appendChild(thead);
  const tbody = document.createElement("tbody");
  rows.forEach((row, ri) => {
    const tr = document.createElement("tr");
    const rh = document.createElement("th");
    rh.scope = "row";
    rh.className = "xl-rownum";
    rh.textContent = String(ri + 1);
    tr.appendChild(rh);
    columns.forEach((c, ci) => {
      const spec = row[ci];
      const td = document.createElement("td");
      let cls = c.num ? "num" : "";
      if (spec && typeof spec === "object" && !Array.isArray(spec)) {
        if (spec.cls && !spec.node) cls = (cls ? cls + " " : "") + spec.cls;
        if (spec.title) td.title = spec.title;
      }
      td.className = cls;
      if (spec === null || spec === undefined) {
        // 空セル
      } else if (Array.isArray(spec)) {
        for (const it of spec) xlPutItem(td, it);
      } else if (typeof spec === "object" && spec.node) {
        td.appendChild(spec.node);
      } else if (typeof spec === "object" && spec.items) {
        for (const it of spec.items) xlPutItem(td, it);
      } else if (typeof spec === "object") {
        xlPutItem(td, spec);
      } else {
        td.textContent = String(spec);
      }
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  wrap.appendChild(table);
  return wrap;
}

// 数字をまとめたマス目（KPIストリップ）
function fillKpiGrid(el, items) {
  if (!el) return;
  el.replaceChildren();
  el.className = "xl-kpis";
  for (const it of items || []) {
    const label = it[0];
    const val = it[1];
    const cls = it[2] || "";
    const title = it[3] || "";
    const cell = document.createElement("div");
    cell.className = "xl-kpi" + (cls ? " " + cls : "");
    if (title) cell.title = title;
    const lb = document.createElement("span");
    lb.className = "xl-kpi-label";
    lb.textContent = String(label);
    const v = document.createElement("span");
    v.className = "xl-kpi-val";
    v.textContent = String(val);
    cell.append(lb, v);
    el.appendChild(cell);
  }
}

function metaPct(n, d) {
  const num = Number(n) || 0;
  const den = Number(d) || 0;
  if (den <= 0) return "—";
  return Math.round((num / den) * 100) + "%";
}

// 割合バー付きのマス（表の中のグラフ）
function xlBarCell(n, denom, text, warn) {
  const wrap = document.createElement("div");
  wrap.className = "xl-bar" + (warn ? " warn" : "");
  const track = document.createElement("span");
  const fill = document.createElement("i");
  fill.style.width = Math.min(100, Math.round(((Number(n) || 0) / Math.max(1, Number(denom) || 0)) * 100)) + "%";
  track.appendChild(fill);
  const num = document.createElement("b");
  num.textContent = text;
  wrap.append(track, num);
  return wrap;
}

function renderMetaAnalytics(messages) {
  const stats = metaComputeStats(messages);
  const items = Array.isArray(messages) ? messages : [];
  const keyList = Object.values(stats.keys).sort((a, b) => b.count - a.count);
  const withMeta = items.filter((m) => m && Array.isArray(m.metadata) && m.metadata.length > 0).length;
  // サマリー（数字をまとめたマス）
  fillKpiGrid($("metaSummary"), [
    ["発言", items.length, "", "解析の対象になった発言の数"],
    ["メタデータ付き", withMeta, "accent2", "contentMetadata が1個以上ある発言の数"],
    ["キーの種類", keyList.length, "", "出てきたキーの種類数"],
    ["MENTION 付き", stats.mention.messages, "accent2", "MENTION が付いている発言の数"],
    ["未知名キー", stats.unknown.length, stats.unknown.length ? "warn" : "", "MENTION 以外のキーの種類数"],
  ]);
  // MENTION 集計パネル（Excel風の表）
  const ms = $("metaMentionStats");
  if (ms) {
    ms.replaceChildren();
    const mt = stats.mention;
    if (!mt.entries) {
      const p = document.createElement("p");
      p.className = "find-meta";
      p.textContent = "MENTION はまだありません";
      ms.appendChild(p);
    } else {
      const rows = [
        ["MENTION エントリ", mt.entries, xlBarCell(mt.entries, mt.entries, "100%", false), "メンション指定（S/E の組）の合計"],
        ["@All（A=1）", mt.allFlag, xlBarCell(mt.allFlag, mt.entries, mt.allRate + "%", false), "全員メンションの指定数と割合"],
        ["不可視@（S=0 E=1）", mt.invisible, xlBarCell(mt.invisible, mt.entries, metaPct(mt.invisible, mt.entries), false), "見えない1文字に@を被せたもの"],
        ["同一 pid 重複", mt.dupPid, xlBarCell(mt.dupPid, Math.max(1, mt.withPid), metaPct(mt.dupPid, Math.max(1, mt.withPid)), mt.dupPid > 0), "同じ人を1通で複数回@した数"],
        ["範囲外 E / S<0", mt.outOfRange, xlBarCell(mt.outOfRange, mt.entries, metaPct(mt.outOfRange, mt.entries), mt.outOfRange > 0), "本文の外を指している指定"],
        ["S > E（反転）", mt.sGtE, xlBarCell(mt.sGtE, mt.entries, metaPct(mt.sGtE, mt.entries), mt.sGtE > 0), "開始と終了が逆になっている指定"],
        ["サロゲート分断", mt.splitSurrogate, xlBarCell(mt.splitSurrogate, mt.entries, metaPct(mt.splitSurrogate, mt.entries), mt.splitSurrogate > 0), "絵文字の途中で切れている指定"],
        ["M 付き", mt.withPid, xlBarCell(mt.withPid, mt.entries, metaPct(mt.withPid, mt.entries), false), "相手の pid が指定されている数"],
        ["ユニーク pid", mt.uniquePids, xlBarCell(mt.uniquePids, Math.max(1, mt.withPid), mt.uniquePids + " 人", false), "重複を除いた相手の人数"],
        ["MENTION 付き発言", mt.messages, xlBarCell(mt.messages, items.length, metaPct(mt.messages, items.length), false), "MENTION が付いている発言の数"],
      ];
      const tableRows = rows.map((r) => {
        const isWarn = r[2] && r[2].className && r[2].className.indexOf("warn") >= 0;
        const numCls = [Number(r[1]) > 0 ? "" : "zero", isWarn ? "warn" : ""].filter(Boolean).join(" ");
        const numCell = numCls ? { text: String(r[1]), cls: numCls } : String(r[1]);
        return [
          { text: r[0], cls: "xl-name" },
          numCell,
          { node: r[2] },
          { text: r[3], cls: "xl-note" },
        ];
      });
      ms.appendChild(xlTable({
        columns: [
          { label: "項目" },
          { label: "件数", num: true, title: "数えた数" },
          { label: "割合", title: "棒グラフとパーセント" },
          { label: "意味", title: "何を数えているか" },
        ],
        rows: tableRows,
      }));
    }
  }
  // キー統計テーブル（Excel風）
  const stEl = $("metaStats");
  if (stEl) {
    stEl.replaceChildren();
    if (!keyList.length) {
      const p = document.createElement("p");
      p.className = "find-meta";
      p.textContent = "メタデータ付きの発言はありません";
      stEl.appendChild(p);
    } else {
      const rows = keyList.map((st) => {
        const senders = st.senders || [];
        const cts = st.contentTypes || [];
        const topItems = (st.top || []).map((t) => ({
          text: "×" + t.count + " " + metaClip(t.value, 48),
          cls: "xl-tag",
          title: t.value,
        }));
        return [
          { text: st.key, cls: "key-cell", title: st.key },
          String(st.count),
          senders.length
            ? senders.slice(0, 3).map((sd, i) => ({
                text: (i ? " / " : "") + (sd === "自分" ? "自分" : metaClip(sd, 16)),
                cls: "xl-pid",
                title: sd,
              }))
            : { text: "—", cls: "zero" },
          cts.length ? cts.map((ct) => ({ text: ct, cls: "xl-tag" })) : { text: "—", cls: "zero" },
          st.minLen === st.maxLen ? String(st.minLen) : st.minLen + "〜" + st.maxLen,
          topItems.length ? topItems : { text: "—", cls: "zero" },
        ];
      });
      stEl.appendChild(xlTable({
        columns: [
          { label: "キー", title: "contentMetadata のキー名" },
          { label: "出現", num: true, title: "このキーが出てきた回数" },
          { label: "送信者", title: "このキーを付けた人（最大3人。マウスを乗せると全部見える）" },
          { label: "CT", title: "contentType（発言の種類）" },
          { label: "長さ", num: true, title: "値の文字数の最小〜最大" },
          { label: "最頻値", title: "よく出てくる値と回数（最大3つ）" },
        ],
        rows,
      }));
    }
  }
  // 未知名キー（Excel風）
  const un = $("metaUnknown");
  if (un) {
    un.replaceChildren();
    const ulist = stats.unknown.slice().sort((a, b) => b.count - a.count);
    if (!ulist.length) {
      const p = document.createElement("p");
      p.className = "find-meta";
      p.textContent = "MENTION 以外のキーはまだ見つかっていません";
      un.appendChild(p);
    } else {
      const rows = ulist.map((uk) => {
        const btns = (uk.samples || []).map((sample) => {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "meta-sample";
          b.title = "押すとテスト送信の JSON にこのキーと値を入れる";
          b.textContent = metaClip(sample, 60);
          b.addEventListener("click", () => metaAddKeyToEditor(uk.key, sample));
          return { node: b };
        });
        return [
          { text: uk.key, cls: "key-cell", title: uk.key },
          String(uk.count),
          btns.length ? btns : { text: "—", cls: "zero" },
        ];
      });
      un.appendChild(xlTable({
        columns: [
          { label: "未知名キー", title: "MENTION 以外のキー" },
          { label: "出現", num: true, title: "このキーが出てきた回数" },
          { label: "サンプル値（押すと右の送信欄に入る）", title: "実際に部屋で使われていた値" },
        ],
        rows,
      }));
    }
  }
  if ($("metaUnknownBox")) {
    const sum = $("metaUnknownBox").querySelector("summary");
    if (sum) sum.textContent = "未知名キーダッシュボード（MENTION 以外 " + stats.unknown.length + " 種）";
  }
}

function metaSnapKey(chatMid) {
  return META_SNAP_PREFIX + chatMid;
}

function loadMetaSnap(chatMid) {
  try {
    const raw = localStorage.getItem(metaSnapKey(chatMid));
    if (!raw) return null;
    const o = JSON.parse(raw);
    return o && typeof o === "object" && o.chatMid === chatMid ? o : null;
  } catch { return null; }
}

function saveMetaSnap(snap) {
  try { localStorage.setItem(metaSnapKey(snap.chatMid), JSON.stringify(snap)); } catch {}
}

function renderMetaSnapInfo(info) {
  const el = $("metaSnapInfo");
  if (!el) return;
  if (!info) { el.textContent = ""; return; }
  const parts = [];
  if (info.at) parts.push("前回スキャン " + metaTime(info.at));
  parts.push(info.incremental ? "差分取得（新規 " + info.newCount + " 件）" : "全体取得（前回から新規 " + info.newCount + " 件）");
  if (info.delta && info.delta.length) {
    parts.push("キー変化: " + info.delta.map((d) => d.key + " " + (d.before || 0) + "→" + (d.after || 0)).join(", "));
  } else if (info.at) {
    parts.push("キー件数の変化なし");
  }
  el.textContent = parts.join(" ・ ");
}

function metaBuildProbeBatch(kind) {
  const pid = metaLast && metaLast.myPid ? metaLast.myPid : "DUMMY_PID";
  const ZW = "\u200b";
  if (kind === "boundary") {
    const mk = (n) => "x".repeat(n);
    return {
      label: "境界値テスト",
      intervalMs: 1100,
      batch: [
        { label: "meta 値 3990 文字", text: "境界 3990", metadata: { BIG_3990: mk(3990) } },
        { label: "meta 値 4000 文字（上限）", text: "境界 4000", metadata: { BIG_4000: mk(4000) } },
        { label: "meta 値 4001 文字（超過→拒否想定）", text: "境界 4001", metadata: { BIG_4001: mk(4001) } },
        { label: "本文 499 文字", text: "境".repeat(499), metadata: { LEN499: "t" } },
        { label: "本文 500 文字（上限）", text: "境".repeat(500), metadata: { LEN500: "t" } },
        { label: "本文 501 文字（超過→拒否想定）", text: "境".repeat(501), metadata: { LEN501: "t" } },
      ],
    };
  }
  if (kind === "mention") {
    const overText = "@a 範囲外";
    return {
      label: "MENTION パターン一括テスト",
      intervalMs: 1100,
      batch: [
        { label: "A:1 単体（@All）", text: "@All テスト", metadata: { MENTION: JSON.stringify({ MENTIONEES: [{ S: "0", E: "4", A: "1" }] }) } },
        { label: "不可視@（S0 E1 ゼロ幅）", text: ZW + "不可視テスト", metadata: { MENTION: JSON.stringify({ MENTIONEES: [{ S: "0", E: "1", M: pid, A: "0" }] }) } },
        { label: "同一 pid 重複×3", text: "@a @a @a 重複", metadata: { MENTION: JSON.stringify({ MENTIONEES: [{ S: "0", E: "2", M: pid }, { S: "3", E: "5", M: pid }, { S: "6", E: "8", M: pid }] }) } },
        { label: "範囲外 E（本文長+5）", text: overText, metadata: { MENTION: JSON.stringify({ MENTIONEES: [{ S: "0", E: String(overText.length + 5), M: pid }] }) } },
        { label: "S>E（反転）", text: "@a 反転", metadata: { MENTION: JSON.stringify({ MENTIONEES: [{ S: "3", E: "0", M: pid }] }) } },
      ],
    };
  }
  return {
    label: "プローブ送信（MENTION + 3 キー）",
    intervalMs: 1100,
    batch: [
      {
        label: "MENTION + PROBE_A + PROBE_B + SQUARECHAT_POLL",
        text: "@All プローブ",
        metadata: {
          MENTION: JSON.stringify({ MENTIONEES: [{ S: "0", E: "4", A: "1" }] }),
          PROBE_A: "alpha",
          PROBE_B: JSON.stringify({ n: 1, nested: "b" }),
          SQUARECHAT_POLL: JSON.stringify({ q: "test", opts: ["a", "b"] }),
        },
      },
    ],
  };
}

function renderMetaProbeResults(label, results) {
  const out = $("metaProbeOut");
  if (!out) return;
  out.replaceChildren();
  const head = document.createElement("div");
  head.className = "diff-head";
  head.textContent = label + " の結果（" + results.length + " 件）";
  out.appendChild(head);
  for (const r of results) {
    const card = document.createElement("div");
    card.className = "probe-item " + (r.error ? "err" : "ok");
    const title = document.createElement("div");
    title.className = "probe-title";
    title.textContent = r.label + (r.error ? " — 拒否/エラー" : " — 送信OK");
    card.appendChild(title);
    const badges = document.createElement("div");
    badges.className = "probe-badges";
    const badge = (cls, text) => {
      const b = document.createElement("span");
      b.className = "probe-badge " + cls;
      b.textContent = text;
      badges.appendChild(b);
    };
    if (r.error) {
      badge("err", r.error);
    } else {
      const d = r.diff || metaDiffObjects(r.metadata, r.echo ? r.echo.metadata : null);
      if (!r.echo) badge("err", "echo なし");
      else {
        if (d.survived.length) badge("survived", "生存 " + d.survived.length + " [" + d.survived.join(",") + "]");
        if (d.dropped.length) badge("dropped", "消えた " + d.dropped.length + " [" + d.dropped.join(",") + "]");
        if (d.added.length) badge("added", "足された " + d.added.length + " [" + d.added.join(",") + "]");
        if (d.changed.length) badge("changed", "変更 " + d.changed.length);
        if (!d.dropped.length && !d.added.length && !d.changed.length) badge("survived", "完全一致");
      }
      if (r.textLen !== undefined) badge("", "本文 " + r.textLen + " 字");
      if (r.echo && r.echo.metadata) badge("", "echo " + r.echo.metadata.length + " キー");
    }
    card.appendChild(badges);
    if (r.diff && r.diff.changed && r.diff.changed.length) {
      const det = document.createElement("div");
      det.className = "probe-detail";
      det.textContent = r.diff.changed.map((c) => c.key + ": " + metaClip(c.before, 120) + " → " + metaClip(c.after, 120)).join("\n");
      card.appendChild(det);
    }
    if (r.error && r.keys && r.keys.length) {
      const det = document.createElement("div");
      det.className = "probe-detail";
      det.textContent = "送信しようとしたキー: " + r.keys.join(", ");
      card.appendChild(det);
    }
    out.appendChild(card);
  }
}

async function metaRunProbeBatch(kind) {
  const chatMid = metaRequireMid();
  const spec = metaBuildProbeBatch(kind);
  setMsg($("metaAutoMsg"), spec.label + " を " + spec.batch.length + " 件送信しています…（1件ずつ待ちます）");
  const r = await api("/api/meta/probe", { chatMid, batch: spec.batch, intervalMs: spec.intervalMs });
  renderMetaProbeResults(spec.label, r.results);
  const ok = r.results.filter((x) => x.ok).length;
  setMsg($("metaAutoMsg"), spec.label + ": " + ok + " / " + r.results.length + " 件送信（拒否 " + (r.results.length - ok) + " 件）", "ok");
  return r;
}

function renderMetaBulkAggregate(agg) {
  const out = $("metaBulkOut");
  if (!out) return;
  out.replaceChildren();
  if (!agg) return;
  const mt = agg.mention || {};
  const head = document.createElement("div");
  head.className = "diff-head";
  head.textContent = "全管理OCの横断ランキング";
  out.appendChild(head);
  const kpi = document.createElement("div");
  fillKpiGrid(kpi, [
    ["部屋", agg.chats || 0, "", "スキャンした管理OCの数"],
    ["発言", agg.messages || 0, "accent2", "読んだ発言の合計"],
    ["メタあり", agg.withMeta || 0, "accent2", "contentMetadata が付いていた発言"],
    ["失敗", agg.failed || 0, agg.failed ? "warn" : "", "読み込みに失敗した部屋"],
    ["MENTION", mt.entries || 0, "", "メンション指定の合計"],
    ["@All", mt.allFlag || 0, "", "@All（A=1）の数"],
    ["不可視@", mt.invisible || 0, "", "S=0 E=1 の数"],
    ["重複 pid", mt.dupPid || 0, mt.dupPid ? "warn" : "", "同じ人を1通で複数回@した数"],
  ]);
  out.appendChild(kpi);
  const keys = Object.values(agg.keys || {}).sort((a, b) => b.count - a.count);
  if (!keys.length) {
    const p = document.createElement("p");
    p.className = "find-meta";
    p.textContent = "メタデータは見つかりませんでした";
    out.appendChild(p);
    return;
  }
  const rows = keys.map((k) => {
    const topEntries = k.top && !Array.isArray(k.top) ? Object.entries(k.top).sort((a, b) => b[1] - a[1]).slice(0, 2) : [];
    const topItems = topEntries.map(([v, c]) => ({ text: "×" + c + " " + metaClip(v, 40), cls: "xl-tag", title: v }));
    const senders = k.senders || [];
    return [
      { text: k.key, cls: "key-cell", title: k.key },
      String(k.count),
      String((k.chats || []).length),
      senders.length
        ? senders.slice(0, 2).map((sd, i) => ({ text: (i ? " / " : "") + (sd === "自分" ? "自分" : metaClip(sd, 16)), cls: "xl-pid", title: sd }))
        : { text: "—", cls: "zero" },
      k.minLen === k.maxLen ? String(k.minLen) : k.minLen + "〜" + k.maxLen,
      topItems.length ? topItems : { text: "—", cls: "zero" },
    ];
  });
  out.appendChild(xlTable({
    className: "meta-bulk-table",
    columns: [
      { label: "キー", title: "contentMetadata のキー名" },
      { label: "合計", num: true, title: "全部屋での出現回数" },
      { label: "部屋数", num: true, title: "このキーがあった部屋の数" },
      { label: "送信者", title: "このキーを付けた人（最大2人）" },
      { label: "長さ", num: true, title: "値の文字数の最小〜最大" },
      { label: "最頻値", title: "よく出てくる値と回数（最大2つ）" },
    ],
    rows,
  }));
}

function metaSetBulkRunning(on) {
  $("metaBulkBtn").classList.toggle("hidden", on);
  $("metaBulkStopBtn").classList.toggle("hidden", !on);
}

async function metaBulkPoll() {
  try {
    const r = await api("/api/admin/job");
    const job = r.job;
    if (job && job.type === "meta") {
      const st = job.status === "running" ? "スキャン中…" : job.status === "done" ? "完了" : job.status === "stopped" ? "停止しました" : "中断";
      setMsg($("metaAutoMsg"), "全管理OC一括スキャン: " + st + " " + job.done + "/" + job.total + "（失敗 " + job.failed + "）");
      renderMetaBulkAggregate(job.aggregate);
      if (job.status !== "running") {
        clearInterval(metaBulkTimer);
        metaBulkTimer = null;
        metaSetBulkRunning(false);
        if (job.status === "done") setMsg($("metaAutoMsg"), "全管理OC一括スキャン完了: " + (job.aggregate.chats || 0) + " 部屋を解析しました", "ok");
      }
    } else if (!job || job.status !== "running") {
      clearInterval(metaBulkTimer);
      metaBulkTimer = null;
      metaSetBulkRunning(false);
    }
  } catch {
    clearInterval(metaBulkTimer);
    metaBulkTimer = null;
    metaSetBulkRunning(false);
  }
}

async function metaBulkScanStart() {
  setMsg($("metaAutoMsg"), "対象の管理OCを確認しています…");
  let prep;
  try {
    prep = await api("/api/meta/scan-all/prepare", {});
  } catch (err) {
    setMsg($("metaAutoMsg"), err.message, "err");
    return;
  }
  if (!confirm("管理している " + prep.count + " 件のOCの直近200件をスキャンし、キーの横断ランキングを作ります。よろしいですか？（数分かかります）")) {
    setMsg($("metaAutoMsg"), "");
    return;
  }
  try {
    await api("/api/meta/scan-all/run", { token: prep.token });
    metaSetBulkRunning(true);
    setMsg($("metaAutoMsg"), "全管理OC一括スキャン: 開始 " + prep.count + " 件…");
    if (metaBulkTimer) clearInterval(metaBulkTimer);
    metaBulkTimer = setInterval(metaBulkPoll, 1200);
  } catch (err) {
    metaSetBulkRunning(false);
    setMsg($("metaAutoMsg"), err.message, "err");
  }
}

// テンプレの保存・読み出し
function metaTplAll() {
  try {
    const o = JSON.parse(localStorage.getItem(META_TPL_KEY) || "{}");
    return o && typeof o === "object" && !Array.isArray(o) ? o : {};
  } catch { return {}; }
}
function metaTplStore(all) {
  try { localStorage.setItem(META_TPL_KEY, JSON.stringify(all)); } catch {}
}
function metaTplRefresh() {
  const sel = $("metaTplSel");
  if (!sel) return;
  const keep = sel.value;
  sel.replaceChildren();
  const first = document.createElement("option");
  first.value = "";
  first.textContent = "保存したテンプレ…";
  sel.appendChild(first);
  const all = metaTplAll();
  for (const name of Object.keys(all).sort()) {
    const o = document.createElement("option");
    o.value = name;
    o.textContent = name;
    sel.appendChild(o);
  }
  if (keep && Object.prototype.hasOwnProperty.call(all, keep)) sel.value = keep;
}
function metaTplSave(name) {
  const n = String(name || "").trim();
  if (!n) throw new Error("テンプレ名を入力してください");
  if (n.length > 40) throw new Error("テンプレ名は 40 文字までです");
  const all = metaTplAll();
  all[n] = { text: $("metaSendText").value, json: $("metaSendJson").value, savedAt: Date.now() };
  metaTplStore(all);
  metaTplRefresh();
  $("metaTplSel").value = n;
  $("metaTplName").value = n;
  return n;
}
function metaTplApply(name) {
  const n = String(name || "").trim();
  const all = metaTplAll();
  const t = all[n];
  if (!t) throw new Error("その名前のテンプレはありません: " + n);
  $("metaSendText").value = t.text || "";
  $("metaSendJson").value = t.json || "";
  $("metaTplName").value = n;
  metaRemixRebase();
  renderMetaMentionPreview();
  return n;
}
function metaTplDelete(name) {
  const n = String(name || "").trim();
  const all = metaTplAll();
  if (!Object.prototype.hasOwnProperty.call(all, n)) throw new Error("その名前のテンプレはありません: " + n);
  delete all[n];
  metaTplStore(all);
  metaTplRefresh();
  return n;
}

function metaItem(m) {
  const art = document.createElement("article");
  art.className = "meta-item";

  const head = document.createElement("div");
  head.className = "meta-head";
  const ct = document.createElement("span");
  ct.className = "meta-ct";
  ct.textContent = m.contentType === null ? "CT ?" : "CT " + m.contentType;
  const from = document.createElement("span");
  from.className = "find-meta";
  from.textContent = m.mine ? "自分" : (m.from || "(送信者不明)");
  const time = document.createElement("span");
  time.className = "find-meta";
  time.textContent = metaTime(m.createdTime);
  head.append(ct, from, time);
  const acts = document.createElement("span");
  acts.className = "meta-item-acts";
  const toEditor = document.createElement("button");
  toEditor.type = "button";
  toEditor.className = "btn ghost small";
  toEditor.textContent = "送信欄へ";
  toEditor.addEventListener("click", () => metaLoadToEditor(m));
  acts.appendChild(toEditor);
  if (m.metadata.length) {
    const metaObj = () => {
      const obj = {};
      for (const kv of m.metadata) obj[kv.key] = kv.raw;
      return obj;
    };
    acts.appendChild(metaCopyBtn("⧉ JSONコピー", () => JSON.stringify(metaObj(), null, 2), "contentMetadata をコピーしました"));
  }
  head.appendChild(acts);
  art.appendChild(head);

  const txt = document.createElement("div");
  txt.className = "meta-body";
  const mentionList = metaMentionOf(m);
  if (mentionList && mentionList.length && m.text) metaRenderMentionedText(txt, m.text, mentionList);
  else txt.textContent = m.text || "（本文なし）";
  art.appendChild(txt);

  if (m.threadMid) {
    const tr = document.createElement("div");
    tr.className = "find-meta";
    tr.textContent = "threadMid: " + m.threadMid;
    art.appendChild(tr);
  }

  if (m.metadata.length) {
    const chips = document.createElement("div");
    chips.className = "meta-chips";
    for (const kv of m.metadata) {
      const chip = document.createElement("span");
      chip.className = "meta-chip";
      chip.textContent = kv.kind === "text" ? kv.key : kv.key + " · " + kv.kind;
      chips.appendChild(chip);
    }
    art.appendChild(chips);

    const det = document.createElement("details");
    det.className = "meta-details";
    const sum = document.createElement("summary");
    sum.textContent = "contentMetadata の中身を見る（" + m.metadata.length + " キー）";
    det.appendChild(sum);
    for (const kv of m.metadata) det.appendChild(metaKVBlock(m, kv));

    const rawDet = document.createElement("details");
    rawDet.className = "meta-details meta-raw-det";
    const rawSum = document.createElement("summary");
    rawSum.textContent = "生データ（この発言の message 全体）";
    const rawPretty = JSON.stringify(m.raw, null, 2);
    const rawDefs = [
      { id: "json", label: "整形", text: rawPretty, copy: rawPretty, node: metaCodeEl(rawPretty), title: "インデント付きの JSON" },
      { id: "tree", label: "ツリー", text: rawPretty, copy: rawPretty, node: metaTreeEl(m.raw), title: "折りたためるツリー表示" },
    ];
    const rawBar = document.createElement("div");
    rawBar.className = "meta-raw-bar";
    rawBar.appendChild(metaCopyBtn("⧉ JSONコピー", () => rawPretty, "発言の生JSONをコピーしました"));
    const rawZoom = document.createElement("button");
    rawZoom.type = "button";
    rawZoom.className = "btn ghost small meta-zoom-btn";
    rawZoom.textContent = "⤢ 拡大";
    rawZoom.title = "広い画面で開く";
    rawZoom.addEventListener("click", () => metaOpenViewer("発言の生データ（message）", rawDefs));
    rawBar.appendChild(rawZoom);
    rawDet.append(rawSum, rawBar, metaBuildPanes(rawDefs, "json"));
    det.appendChild(rawDet);
    art.appendChild(det);
  } else {
    const none = document.createElement("div");
    none.className = "find-meta";
    none.textContent = "contentMetadata なし";
    art.appendChild(none);
  }
  return art;
}

function renderMetaKeys(keys) {
  const el = $("metaKeys");
  el.replaceChildren();
  const parts = Object.entries(keys || {}).sort((a, b) => b[1] - a[1]);
  if (!parts.length) return;
  const lead = document.createElement("span");
  lead.className = "find-meta";
  lead.textContent = "出てきたキー（押すと下のテスト送信に入る）:";
  el.appendChild(lead);
  for (const [key, n] of parts) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "meta-chip meta-chip-btn";
    b.textContent = key + " ×" + n;
    b.addEventListener("click", () => metaAddKeyToEditor(key));
    el.appendChild(b);
  }
}

function metaAddKeyToEditor(key, sample) {
  let obj = {};
  const cur = $("metaSendJson").value.trim();
  if (cur) {
    try {
      const p = JSON.parse(cur);
      if (p && typeof p === "object" && !Array.isArray(p)) obj = p;
    } catch {}
  }
  if (!(key in obj) || sample !== undefined) {
    obj[key] = sample !== undefined ? sample : key === "MENTION" ? JSON.stringify({ MENTIONEES: [{ S: "0", E: "4", A: "1" }] }) : "";
    $("metaSendJson").value = JSON.stringify(obj, null, 2);
  }
  renderMetaMentionPreview();
  setMsg($("metaSendMsg"), "テスト送信のメタデータに「" + key + "」を入れました" + (sample === undefined ? "（値は書き換えてください）" : ""), "ok");
}

function metaApplyFilters(messages) {
  const f = $("metaFilter").value;
  const q = ($("metaSearch") && $("metaSearch").value.trim().toLowerCase()) || "";
  const sender = ($("metaSender") && $("metaSender").value.trim().toLowerCase()) || "";
  const ct = ($("metaCt") && $("metaCt").value) || "";
  return (messages || []).filter((m) => {
    if (f === "meta" && !m.metadata.length) return false;
    if (f === "mine" && !m.mine) return false;
    if (f === "mention" && !m.metadata.some((kv) => kv.key === "MENTION")) return false;
    if (ct !== "" && String(m.contentType) !== ct) return false;
    if (sender) {
      if (sender === "自分" || sender === "mine" || sender === "me") {
        if (!m.mine) return false;
      } else if (!String(m.from || "").toLowerCase().includes(sender)) return false;
    }
    if (q) {
      const metaText = m.metadata.map((kv) => {
        let p = "";
        if (kv.parsed !== null && kv.parsed !== undefined) p = typeof kv.parsed === "string" ? kv.parsed : JSON.stringify(kv.parsed);
        return kv.key + " " + kv.raw + " " + p + " " + kv.kind;
      }).join(" ");
      const hay = ((m.text || "") + " " + (m.from || "") + " " + m.contentType + " " + metaText).toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderMetaList() {
  const listEl = $("metaList");
  listEl.replaceChildren();
  if (!metaLast) return;
  const items = metaApplyFilters(metaLast.messages).slice().reverse();
  renderMetaAnalytics(items.slice().reverse());
  if (!items.length) {
    const p = document.createElement("p");
    p.className = "msg";
    p.textContent = "条件に合う発言がありません";
    listEl.appendChild(p);
    return;
  }
  for (const m of items) listEl.appendChild(metaItem(m));
}

function metaRoomLabel() {
  const mid = chatMidInput.value.trim();
  if (!isChatMid(mid)) return "部屋: 未選択";
  const hit = chats.find((c) => c.mid === mid);
  const tname = targetName.textContent && targetName.textContent !== "未選択" && targetName.textContent !== "（手入力の ID）" ? targetName.textContent : "";
  const name = hit ? hit.name : (tname || "");
  return "部屋: " + (name ? name + " · " : "") + mid;
}

function refreshDevRoomTags() {
  const mid = chatMidInput.value.trim();
  const on = isChatMid(mid);
  for (const id of ["metaRoomTag", "memRoomTag", "cliRoom"]) {
    const el = $(id);
    if (!el) continue;
    el.textContent = metaRoomLabel();
    if (id === "cliRoom") el.classList.toggle("cli-room-on", on);
  }
  cliCwd = on ? mid : null;
  renderCliPrompt();
  if (typeof vchatSyncHeader === "function") vchatSyncHeader();
}

function metaRequireMid() {
  const chatMid = chatMidInput.value.trim();
  if (!isChatMid(chatMid)) throw new Error("部屋が選ばれていません。左の「参加中のオープンチャット」から選ぶか、CLI の use コマンドで切り替えてください");
  return chatMid;
}

function metaFilteredItems() {
  if (!metaLast) return [];
  return metaApplyFilters(metaLast.messages).slice().reverse(); // 1 番目 = 最新
}

function metaLoadToEditor(m) {
  $("metaSendText").value = m.text || "";
  const obj = {};
  for (const kv of m.metadata) obj[kv.key] = kv.raw;
  $("metaSendJson").value = Object.keys(obj).length ? JSON.stringify(obj, null, 2) : "";
  // リミックス開始: 読み込んだ時点の語を基準にして、以降の本文編集で S/E を追従させる
  metaRemix = { id: m.id || "", lastText: "", words: [] };
  metaRemixRebase();
  renderMetaMentionPreview();
  setMsg($("metaSendMsg"), "この発言の本文とメタデータを送信欄へ読み込みました（リミックス: 本文を書き換えると S/E が同じ語に追従）", "ok");
}

function openMetaPanel() {
  refreshDevRoomTags();
  metaEnsureMembers();
  renderMetaMentionPreview();
  vchatRender();
  const mid = chatMidInput.value.trim();
  if (!isChatMid(mid)) setMsg($("metaScanMsg"), "左の「参加中のオープンチャット」から m... の部屋を選んでください", "err");
}

async function metaScan(limit, opts = {}) {
  const chatMid = metaRequireMid();
  const n = Number.isFinite(limit) ? Math.min(Math.max(Math.round(limit), 1), 200) : 50;
  $("metaLimit").value = n;
  const prevMsg = metaLast && metaLast.chatMid === chatMid ? metaLast : null;
  const prevSnap = loadMetaSnap(chatMid);
  const full = opts.full !== undefined ? opts.full : !!($("metaFullChk") && $("metaFullChk").checked);
  const syncToken = !full && prevSnap && prevSnap.syncToken ? prevSnap.syncToken : "";
  const qs = "chatMid=" + encodeURIComponent(chatMid) + "&limit=" + n;
  let r;
  try {
    r = await api("/api/meta/scan?" + qs + (syncToken ? "&syncToken=" + encodeURIComponent(syncToken) : ""));
  } catch (err) {
    if (!syncToken) throw err;
    r = await api("/api/meta/scan?" + qs);
    r.incremental = false;
  }
  const prevIds = new Set(prevSnap && Array.isArray(prevSnap.ids) ? prevSnap.ids : []);
  const oldKeys = (prevSnap && prevSnap.keys) || {};
  let messages;
  if (r.incremental) {
    const seed = prevMsg && prevMsg.messages ? prevMsg.messages : (prevSnap && Array.isArray(prevSnap.messages) ? prevSnap.messages : []);
    const map = new Map(seed.map((m) => [m.id, m]));
    for (const m of r.messages || []) map.set(m.id, m);
    messages = [...map.values()].slice(-400);
  } else {
    messages = r.messages || [];
  }
  const keys = {};
  for (const m of messages) for (const kv of m.metadata) keys[kv.key] = (keys[kv.key] || 0) + 1;
  const delta = [];
  for (const k of new Set([...Object.keys(oldKeys), ...Object.keys(keys)])) {
    const b = oldKeys[k] || 0, a = keys[k] || 0;
    if (a !== b) delta.push({ key: k, before: b, after: a });
  }
  const freshIds = (r.messages || []).filter((m) => !prevIds.has(m.id)).length;
  const info = { at: prevSnap && prevSnap.at ? prevSnap.at : 0, incremental: !!r.incremental, newCount: freshIds, delta };
  metaLast = { ...r, messages, keys, incremental: !!r.incremental };
  metaSnap = { chatMid, at: Date.now(), syncToken: r.syncToken || syncToken || "", keys, ids: messages.map((m) => m.id), messages: messages.slice(-150) };
  saveMetaSnap(metaSnap);
  renderMetaSnapInfo(info);
  fillMetaCtOptions(messages);
  renderMetaKeys(keys);
  renderMetaList();
  refreshDevRoomTags();
  vchatIngest(messages);
  if (metaMembersMid !== chatMid || !metaMembers.length) metaLoadMembers(chatMid);
  return metaLast;
}

$("metaScanBtn").addEventListener("click", async () => {
  const rawLimit = parseInt($("metaLimit").value, 10);
  const limit = Number.isFinite(rawLimit) ? rawLimit : 50;
  const btn = $("metaScanBtn");
  btn.disabled = true;
  setMsg($("metaScanMsg"), "読み込んでいます…");
  try {
    const r = await metaScan(limit);
    const withMeta = r.messages.filter((m) => m.metadata.length).length;
    setMsg($("metaScanMsg"), (r.incremental ? "差分取得: 新規 " + r.returned + " 件" : r.scanned + " 件中 " + r.returned + " 件") + "を解析（全 " + r.messages.length + " 件・メタデータあり " + withMeta + " 件）", "ok");
  } catch (err) {
    setMsg($("metaScanMsg"), err.message, "err");
  } finally {
    btn.disabled = false;
  }
});

$("metaFilter").addEventListener("change", renderMetaList);
for (const id of ["metaSearch", "metaSender"]) {
  const el = $(id);
  if (el) el.addEventListener("input", renderMetaList);
}
if ($("metaCt")) $("metaCt").addEventListener("change", renderMetaList);
$("metaSendText").addEventListener("input", () => {
  metaRemixSync();
  metaUpdateSelInfo();
  renderMetaMentionPreview();
});
$("metaSendJson").addEventListener("input", () => {
  metaRemixRebase();
  renderMetaMentionPreview();
});
for (const evName of ["select", "keyup", "mouseup", "touchend"]) {
  const ta = $("metaSendText");
  if (ta) ta.addEventListener(evName, metaUpdateSelInfo);
}
if (typeof document !== "undefined" && document.addEventListener) {
  document.addEventListener("selectionchange", () => {
    if (typeof document.activeElement !== "undefined" && document.activeElement === $("metaSendText")) metaUpdateSelInfo();
  });
}
if ($("metaMentionBuildBtn")) {
  $("metaMentionBuildBtn").addEventListener("click", () => {
    try { metaMentionBuild(); } catch (err) { setMsg($("metaSendMsg"), err.message, "err"); }
  });
}
$("metaProbeBtn").addEventListener("click", async () => {
  const btn = $("metaProbeBtn");
  btn.disabled = true;
  try { await metaRunProbeBatch("probe"); } catch (err) { setMsg($("metaAutoMsg"), err.message, "err"); } finally { btn.disabled = false; }
});
$("metaBoundaryBtn").addEventListener("click", async () => {
  const btn = $("metaBoundaryBtn");
  btn.disabled = true;
  try { await metaRunProbeBatch("boundary"); } catch (err) { setMsg($("metaAutoMsg"), err.message, "err"); } finally { btn.disabled = false; }
});
$("metaMentionTestBtn").addEventListener("click", async () => {
  const btn = $("metaMentionTestBtn");
  btn.disabled = true;
  try { await metaRunProbeBatch("mention"); } catch (err) { setMsg($("metaAutoMsg"), err.message, "err"); } finally { btn.disabled = false; }
});
$("metaBulkBtn").addEventListener("click", metaBulkScanStart);
$("metaBulkStopBtn").addEventListener("click", async () => {
  try { await api("/api/admin/job/stop", {}); showToast("停止しました"); } catch (err) { showToast(err.message, true); }
});
$("metaTplSaveBtn").addEventListener("click", () => {
  try { const n = metaTplSave($("metaTplName").value || $("metaTplSel").value); setMsg($("metaSendMsg"), "テンプレ「" + n + "」を保存しました", "ok"); }
  catch (err) { setMsg($("metaSendMsg"), err.message, "err"); }
});
$("metaTplLoadBtn").addEventListener("click", () => {
  try { const n = metaTplApply($("metaTplSel").value); setMsg($("metaSendMsg"), "テンプレ「" + n + "」を読み込みました", "ok"); }
  catch (err) { setMsg($("metaSendMsg"), err.message, "err"); }
});
$("metaTplDelBtn").addEventListener("click", () => {
  try { const n = metaTplDelete($("metaTplSel").value); setMsg($("metaSendMsg"), "テンプレ「" + n + "」を削除しました", "ok"); }
  catch (err) { setMsg($("metaSendMsg"), err.message, "err"); }
});
metaTplRefresh();

// ---------- メンション・ビルダー / 仮想LINE OpenChat / 荒らし・実戦向け ----------
let metaMembers = [];
let metaMembersMid = "";
let metaMembersLoading = null;

function metaMemberName(pid) {
  const p = String(pid || "");
  if (!p) return "";
  if (metaLast && metaLast.myPid && p === String(metaLast.myPid)) return "自分";
  const hit = metaMembers.find((m) => String(m.pid) === p);
  if (hit) return (hit.name || "(名前なし)") + (hit.me ? "（自分）" : "");
  return p;
}

function renderMentionTargetOptions() {
  const sel = $("metaMentionTarget");
  const dl = $("metaMentionPidList");
  if (!sel) return;
  const keep = sel.value;
  sel.replaceChildren();
  const add = (v, label) => {
    const o = document.createElement("option");
    o.value = v;
    o.textContent = label;
    sel.appendChild(o);
  };
  add("__all__", "@All（A=1・全員）");
  add("__none__", "全員（Mなし）");
  for (const m of metaMembers) {
    add(String(m.pid), (m.name || "(名前なし)") + (m.me ? "・自分" : "") + " (" + String(m.pid).slice(-8) + ")");
  }
  if (keep && Array.from(sel.children || []).some((o) => o.value === keep)) sel.value = keep;
  if (dl) {
    dl.replaceChildren();
    for (const m of metaMembers) {
      const o = document.createElement("option");
      o.value = String(m.pid);
      o.label = m.name || "";
      dl.appendChild(o);
    }
  }
}

async function metaLoadMembers(chatMid, force) {
  if (!isChatMid(chatMid)) return;
  if (!force && metaMembersMid === chatMid && metaMembers.length) return;
  metaMembersMid = chatMid;
  metaMembersLoading = api("/api/meta/members?chatMid=" + encodeURIComponent(chatMid)).then((r) => {
    if (metaMembersMid !== chatMid) return;
    metaMembers = Array.isArray(r.members) ? r.members : [];
    if (r.myPid && metaLast && metaLast.chatMid === chatMid && !metaLast.myPid) metaLast.myPid = r.myPid;
    renderMentionTargetOptions();
    if (metaLast && metaLast.chatMid === chatMid) vchatRender();
  }).catch(() => {
    metaMembers = [];
    renderMentionTargetOptions();
  }).finally(() => { metaMembersLoading = null; });
  return metaMembersLoading;
}

function metaEnsureMembers() {
  const mid = chatMidInput.value.trim();
  if (!isChatMid(mid)) {
    if (metaMembersMid) {
      metaMembers = [];
      metaMembersMid = "";
      renderMentionTargetOptions();
    }
    return;
  }
  if (metaMembersMid !== mid && !metaMembersLoading) metaLoadMembers(mid);
}

// 本文の選択範囲から S/E を計算し、MENTIONEES に1件追記する
function metaMentionBuild() {
  const ta = $("metaSendText");
  const text = ta.value;
  const S = typeof ta.selectionStart === "number" ? ta.selectionStart : 0;
  const E = typeof ta.selectionEnd === "number" ? ta.selectionEnd : 0;
  if (E <= S) throw new Error("本文の語をドラッグ（スマホは長押し）で選択してから「選択語を@化」を押してください");
  const list = metaParseEditorMention().slice();
  const manualPid = ($("metaMentionPid") && $("metaMentionPid").value.trim()) || "";
  const selVal = $("metaMentionTarget") ? $("metaMentionTarget").value : "__all__";
  let entry;
  if (manualPid) entry = { S: String(S), E: String(E), M: manualPid, A: "0" };
  else if (selVal === "__all__") entry = { S: String(S), E: String(E), A: "1" };
  else if (selVal === "__none__") entry = { S: String(S), E: String(E), A: "0" };
  else entry = { S: String(S), E: String(E), M: selVal, A: "0" };
  list.push(entry);
  metaWriteMentionList(list, { rebuildTable: true });
  renderMetaRemixBar();
  setMsg($("metaSendMsg"), "「" + text.slice(S, E) + "」を @化 しました（S=" + S + " E=" + E + (entry.M ? " M=" + entry.M : "") + " A=" + entry.A + "）", "ok");
  return entry;
}

// 管理者権限（A=1）を使わずに全員へ通知を飛ばす「全員直@」を組む。
// 本文の先頭に不可視文字（ゼロ幅スペース）を人数分だけ並べ、1文字ずつ各メンバーの pid に割り当てる。
function metaBuildDirectAll(text, members, opts) {
  const ZW = "\u200b";
  const MAX_TEXT = 500;
  const body = String(text || "").replace(/^\u200b+/, "");
  const includeSelf = !!(opts && opts.includeSelf);
  const pick = (useAll) => {
    const seen = new Set();
    const out = [];
    for (const m of members || []) {
      const pid = String((m && m.pid) || "");
      if (!pid || seen.has(pid)) continue;
      if (!useAll && !includeSelf && m && m.me) continue;
      seen.add(pid);
      out.push(pid);
    }
    return out;
  };
  let pids = pick(false);
  if (!pids.length) pids = pick(true);
  if (!pids.length) throw new Error("直@できるメンバーがいません（メンバー一覧を取得できませんでした）");
  const room = Math.max(0, MAX_TEXT - body.length);
  if (room <= 0) throw new Error("本文が 500 文字いっぱいです。少し短くしてから全員直@にしてください");
  const usable = pids.slice(0, room);
  const mentionees = usable.map((pid, i) => ({ S: String(i), E: String(i + 1), M: pid, A: "0" }));
  return { text: ZW.repeat(usable.length) + body, mentionees, mentioned: usable.length, skipped: pids.length - usable.length };
}

// ---------- 仮想LINE OpenChat ----------
let vchatMessages = [];
let vchatSeen = new Set();
let vchatForceScroll = false;

// 背景プリセット: 解析中のOCに合わせて仮想LINEと解析Roomの壁紙を共有する
const VCHAT_BG_PRESETS = [
  { id: "line", label: "LINE標準", a: "#dcefe4", b: "#e4e9f2", dot: "rgba(255,255,255,0.85)", g1: "rgba(141,228,95,0.16)", g2: "rgba(122,162,247,0.12)", rank: "#13b364" },
  { id: "sakura", label: "さくら", a: "#fbe7ef", b: "#f1e6ee", dot: "rgba(255,255,255,0.86)", g1: "rgba(255,170,200,0.22)", g2: "rgba(255,214,150,0.14)", rank: "#e06b9c" },
  { id: "sky", label: "そら", a: "#dfeefb", b: "#e4e8f6", dot: "rgba(255,255,255,0.88)", g1: "rgba(122,180,255,0.20)", g2: "rgba(160,220,255,0.14)", rank: "#4f7cff" },
  { id: "mint", label: "ミント", a: "#d9f2e6", b: "#e2f0ea", dot: "rgba(255,255,255,0.85)", g1: "rgba(80,210,160,0.20)", g2: "rgba(190,240,120,0.14)", rank: "#06a647" },
  { id: "lemon", label: "レモン", a: "#fbf1d5", b: "#f1eddf", dot: "rgba(255,255,255,0.88)", g1: "rgba(255,210,90,0.22)", g2: "rgba(180,230,150,0.14)", rank: "#c98a00" },
];
const VCHAT_BG_KEY = "lt_vchat_bg";

function vchatPickRoomBg(mid, name) {
  const s = String(mid || "") + "|" + String(name || "");
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return VCHAT_BG_PRESETS[h % VCHAT_BG_PRESETS.length];
}

function vchatBgPreset() {
  let mode = "auto";
  const sel = $("vchatBgSel");
  if (sel && sel.value) mode = sel.value;
  else {
    try { mode = localStorage.getItem(VCHAT_BG_KEY) || "auto"; } catch { mode = "auto"; }
  }
  if (mode && mode !== "auto") {
    const hit = VCHAT_BG_PRESETS.find((p) => p.id === mode);
    if (hit) return hit;
  }
  const mid = chatMidInput && chatMidInput.value ? chatMidInput.value.trim() : "";
  return vchatPickRoomBg(mid, vchatRoomName());
}

function vchatApplyBg() {
  const p = vchatBgPreset();
  const panel = typeof document !== "undefined" && document.querySelector
    ? document.querySelector('.panel[data-panel="metainspect"]')
    : null;
  for (const el of [$("vchatPhone"), panel]) {
    if (!el || !el.style || typeof el.style.setProperty !== "function") continue;
    el.style.setProperty("--oc-bg-a", p.a);
    el.style.setProperty("--oc-bg-b", p.b);
    el.style.setProperty("--oc-bg-dot", p.dot);
    el.style.setProperty("--oc-bg-g1", p.g1);
    el.style.setProperty("--oc-bg-g2", p.g2);
    el.style.setProperty("--oc-bg-rank", p.rank);
  }
  const phone = $("vchatPhone");
  if (phone && phone.dataset) phone.dataset.bg = p.id;
  return p;
}

function vchatSenderKey(m) {
  const mine = !!(m && (m.mine || (metaLast && metaLast.myPid && m.from && String(m.from) === String(metaLast.myPid))));
  return mine ? "me" : "u:" + String((m && m.from) || "?");
}

function vchatGrouped(prev, cur) {
  if (!prev || !cur) return false;
  if (vchatSenderKey(prev) !== vchatSenderKey(cur)) return false;
  const ta = Number(prev.createdTime) || 0, tb = Number(cur.createdTime) || 0;
  if (ta && tb && Math.abs(tb - ta) > 180000) return false;
  return true;
}

function vchatMatch(m, q) {
  const needle = String(q || "").trim().toLowerCase();
  if (!needle) return true;
  if (!m || typeof m !== "object") return false;
  if (String(m.text || "").toLowerCase().includes(needle)) return true;
  if (String(m.id || "").toLowerCase().includes(needle)) return true;
  if (String(m.threadMid || "").toLowerCase().includes(needle)) return true;
  const fromName = typeof metaMemberName === "function" ? metaMemberName(m.from) : "";
  if (String(fromName || "").toLowerCase().includes(needle)) return true;
  if (String(m.from || "").toLowerCase().includes(needle)) return true;
  for (const kv of Array.isArray(m.metadata) ? m.metadata : []) {
    if (String(kv && kv.key || "").toLowerCase().includes(needle)) return true;
    if (String(kv && kv.raw || "").toLowerCase().includes(needle)) return true;
  }
  return false;
}

function vchatKey(m) {
  if (m && m.id) return "id:" + String(m.id);
  const metas = m && Array.isArray(m.metadata) ? m.metadata.map((kv) => kv.key + "=" + kv.raw).join("|") : "";
  return "x:" + String((m && m.createdTime) || 0) + ":" + String((m && m.text) || "") + ":" + metas;
}

function vchatIngest(list) {
  let added = 0;
  for (const m of list || []) {
    if (!m || typeof m !== "object") continue;
    const key = vchatKey(m);
    if (vchatSeen.has(key)) continue;
    vchatSeen.add(key);
    vchatMessages.push(m);
    added++;
  }
  vchatMessages.sort((a, b) => {
    const ta = Number(a && a.createdTime) || 0, tb = Number(b && b.createdTime) || 0;
    if (ta && tb && ta !== tb) return ta - tb;
    return 0;
  });
  if (vchatMessages.length > 150) vchatMessages = vchatMessages.slice(-150);
  if (added) { vchatForceScroll = true; vchatRender(); }
  return added;
}

function vchatRenderText(el, text, list, opts) {
  el.replaceChildren();
  const showZw = !opts || opts.showZw !== false;
  const s = String(text || "");
  const marks = new Array(s.length).fill(null);
  for (const me of list || []) {
    const S = Number(me && me.S), E = Number(me && me.E);
    if (Number.isInteger(S) && Number.isInteger(E) && S >= 0 && E > S && E <= s.length) {
      for (let i = S; i < E; i++) if (!marks[i]) marks[i] = me;
    }
  }
  const ZW = "\u200b";
  let i = 0;
  const appendChunk = (holder, chunk) => {
    let visible = 0;
    const parts = chunk.split(ZW);
    parts.forEach((p, idx) => {
      if (idx > 0) {
        if (showZw) {
          const zw = document.createElement("span");
          zw.className = "vchat-zw";
          zw.textContent = "ZW";
          zw.title = "ゼロ幅スペース (U+200B)";
          holder.appendChild(zw);
          visible++;
        } else {
          holder.appendChild(document.createTextNode(ZW));
        }
      }
      if (p) { holder.appendChild(document.createTextNode(p)); visible++; }
    });
    return visible;
  };
  while (i < s.length) {
    const me = marks[i];
    let j = i + 1;
    while (j < s.length && marks[j] === me) j++;
    const chunk = s.slice(i, j);
    const holder = me ? document.createElement("mark") : document.createElement("span");
    if (me) {
      holder.className = "vchat-mention" + (String(me.A ?? "0") === "1" ? " vchat-atall" : "");
      holder.title = "S=" + me.S + " E=" + me.E + (me.M ? " M=" + me.M : " A=1");
    } else {
      holder.className = "vchat-plain";
    }
    const visible = appendChunk(holder, chunk);
    if (me && !visible) holder.className += " vchat-mark-zw";
    el.appendChild(holder);
    i = j;
  }
}

function vchatAvatarColor(seed) {
  const palette = ["#4f7cff", "#f2777a", "#f59e42", "#45b36b", "#b07cf0", "#2fb6c9", "#e06b9c", "#7c8aa5"];
  const s = String(seed || "");
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return palette[h % palette.length];
}

function vchatInitial(name) {
  const chars = Array.from(String(name || "").trim());
  return chars.length ? chars[0] : "?";
}

function vchatClockStr(ms) {
  const n = Number(ms) || 0;
  if (!n) return "";
  const d = new Date(n);
  return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
}

function vchatDayLabel(ms) {
  const n = Number(ms) || 0;
  if (!n) return "";
  try {
    return new Date(n).toLocaleDateString("ja-JP", { year: "numeric", month: "long", day: "numeric", weekday: "short" });
  } catch {
    return "";
  }
}

function vchatRoomName() {
  const mid = chatMidInput && chatMidInput.value ? chatMidInput.value.trim() : "";
  const hit = typeof chats !== "undefined" && Array.isArray(chats) && isChatMid(mid) ? chats.find((ch) => ch.mid === mid) : null;
  const tn = typeof targetName !== "undefined" && targetName && targetName.textContent && targetName.textContent !== "未選択" && targetName.textContent !== "（手入力の ID）" ? targetName.textContent : "";
  return (hit ? hit.name : tn) || "OpenChat";
}

function vchatSyncHeader() {
  const name = vchatRoomName();
  const nameEl = $("vchatRoomName");
  if (nameEl) nameEl.textContent = name;
  const ico = $("vchatRoomIco");
  if (ico) ico.textContent = name && name !== "OpenChat" ? vchatInitial(name) : "#";
  const sub = $("vchatRoomSub");
  if (sub) {
    let txt = "OpenChat";
    try {
      const mid = chatMidInput && chatMidInput.value ? chatMidInput.value.trim() : "";
      if (mid && typeof metaMembers !== "undefined" && metaMembersMid === mid && Array.isArray(metaMembers) && metaMembers.length) {
        txt += "・メンバー " + metaMembers.length + "人";
      } else if (vchatMessages.length) {
        txt += "・" + vchatMessages.length + "件表示";
      }
    } catch {}
    sub.textContent = txt;
  }
  const clock = $("vchatClock");
  if (clock) {
    const d = new Date();
    clock.textContent = d.getHours() + ":" + String(d.getMinutes()).padStart(2, "0");
  }
  vchatApplyBg();
}

function vchatBubble(m, forceRaw, opts) {
  const grouped = !!(opts && opts.grouped);
  const showZw = !opts || opts.showZw !== false;
  const mine = !!(m.mine || (metaLast && metaLast.myPid && m.from && String(m.from) === String(metaLast.myPid)));
  const row = document.createElement("article");
  row.className = "vchat-row" + (mine ? " mine" : "") + (grouped ? " grouped" : "");
  const fromName = mine ? "自分" : (metaMemberName(m.from) || (m.from ? String(m.from).slice(0, 10) : "送信者不明"));
  if (!mine) {
    const av = document.createElement("span");
    av.className = "vchat-avatar";
    av.style.background = vchatAvatarColor(String(m.from || fromName));
    av.textContent = vchatInitial(fromName);
    av.title = fromName;
    row.appendChild(av);
  }
  const col = document.createElement("div");
  col.className = "vchat-col";
  if (!mine && !grouped) {
    const who = document.createElement("div");
    who.className = "vchat-who";
    who.textContent = fromName;
    who.title = String(m.from || "");
    col.appendChild(who);
  }
  if (m.threadMid) {
    const rep = document.createElement("div");
    rep.className = "vchat-reply";
    rep.textContent = "↩ スレッド返信 · " + String(m.threadMid).slice(0, 14);
    rep.title = "threadMid=" + String(m.threadMid);
    col.appendChild(rep);
  }

  const line = document.createElement("div");
  line.className = "vchat-line";
  const bubble = document.createElement("div");
  bubble.className = "vchat-bubble";
  const mentionList = metaMentionOf(m);
  if (m.text) vchatRenderText(bubble, m.text, mentionList || [], { showZw });
  else bubble.textContent = "（本文なし）";

  const tbox = document.createElement("span");
  tbox.className = "vchat-timebox";
  const time = document.createElement("span");
  time.className = "vchat-time";
  time.textContent = vchatClockStr(m.createdTime) || metaTime(m.createdTime);
  tbox.appendChild(time);
  if (mine) {
    const rd = document.createElement("span");
    rd.className = "vchat-read";
    rd.textContent = "既読";
    tbox.appendChild(rd);
  }
  if (mine) { line.appendChild(tbox); line.appendChild(bubble); }
  else { line.appendChild(bubble); line.appendChild(tbox); }
  col.appendChild(line);

  const metaLine = document.createElement("div");
  metaLine.className = "vchat-meta";
  const ct = document.createElement("span");
  ct.textContent = "CT " + (m.contentType === null || m.contentType === undefined ? "?" : m.contentType);
  metaLine.appendChild(ct);
  const metas = Array.isArray(m.metadata) ? m.metadata : [];
  const mkBadge = (cls, text, title) => {
    const b = document.createElement("span");
    b.className = "vchat-badge" + (cls ? " " + cls : "");
    b.textContent = text;
    if (title) b.title = title;
    metaLine.appendChild(b);
  };
  if (mentionList && mentionList.length) {
    const hasAll = mentionList.some((me) => String((me && me.A) ?? "0") === "1");
    const hasInvis = mentionList.some((me) => String(me && me.S) === "0" && String(me && me.E) === "1");
    mkBadge("", "@" + mentionList.length + "件", "MENTIONEES " + mentionList.length + " 件");
    if (hasAll) mkBadge("warn", "@All");
    if (hasInvis) mkBadge("warn", "不可視@");
  }
  for (const kv of metas) {
    if (kv.key === "MENTION") continue;
    mkBadge("", kv.key, kv.kind || "text");
  }
  if (!metas.length) mkBadge("", "メタデータなし");
  col.appendChild(metaLine);

  const det = document.createElement("details");
  det.className = "vchat-raw";
  if (forceRaw) det.open = true;
  const sum = document.createElement("summary");
  sum.textContent = "サーバー側の保存姿（id / metadata " + metas.length + " キー / 生JSON）";
  det.appendChild(sum);
  const body = document.createElement("div");
  body.className = "vchat-raw-body";

  const field = (label, val) => {
    const d = document.createElement("div");
    d.className = "vchat-field";
    const k = document.createElement("span");
    k.textContent = label;
    const v = document.createElement("span");
    v.textContent = val;
    d.append(k, v);
    body.appendChild(d);
  };
  field("id", String(m.id || "（なし）"));
  field("from", String(m.from || "（なし）") + (metaMemberName(m.from) ? " / " + metaMemberName(m.from) : ""));
  field("contentType", String(m.contentTypeRaw !== undefined ? m.contentTypeRaw : m.contentType));
  field("createdTime", String(m.createdTime || "（なし）") + (m.createdTime ? " / " + metaTime(m.createdTime) : ""));
  if (m.threadMid) field("threadMid", String(m.threadMid));
  if (m.eventType) field("eventType", String(m.eventType));

  for (const kv of metas) {
    const mb = document.createElement("div");
    mb.style.display = "grid";
    mb.style.gap = "2px";
    const kb = document.createElement("div");
    kb.className = "vchat-field";
    const k = document.createElement("span");
    k.textContent = kv.key + " [" + (kv.kind || "text") + " · " + String(kv.raw || "").length + "字]";
    const v = document.createElement("span");
    v.textContent = "";
    kb.append(k, v);
    mb.appendChild(kb);
    mb.appendChild(metaCodeEl(String(kv.raw == null ? "" : kv.raw)));
    if (kv.key === "MENTION") {
      let mv = kv.parsed;
      if (!mv || typeof mv !== "object") { try { mv = JSON.parse(kv.raw); } catch { mv = null; } }
      if (mv && Array.isArray(mv.MENTIONEES) && mv.MENTIONEES.length) mb.appendChild(metaMentionTable(m, mv.MENTIONEES));
    }
    body.appendChild(mb);
  }
  if (m._sentMeta) {
    const dbox = document.createElement("div");
    dbox.className = "meta-diff";
    body.appendChild(dbox);
    renderMetaDiffInto(dbox, m._sentMeta, metas, "送信前 → 保存後");
  }
  const rawTitle = document.createElement("div");
  rawTitle.className = "vchat-field";
  rawTitle.textContent = "生データ（message 全体）";
  body.appendChild(rawTitle);
  body.appendChild(metaCodeEl(JSON.stringify(m.raw || m, null, 2)));
  det.appendChild(body);
  col.appendChild(det);
  row.appendChild(col);
  return row;
}

function vchatRender() {
  const log = $("vchatLog");
  if (!log) return;
  vchatSyncHeader();
  const forceScroll = vchatForceScroll;
  vchatForceScroll = false;
  const nearBottom = !log.clientHeight || (log.scrollHeight - log.scrollTop - log.clientHeight <= 48);
  const prevTop = log.scrollTop || 0;
  log.replaceChildren();
  const metaOnly = !!($("vchatMetaOnlyChk") && $("vchatMetaOnlyChk").checked);
  const forceRaw = !!($("vchatRawChk") && $("vchatRawChk").checked);
  const showZw = !$("vchatZwChk") || !!$("vchatZwChk").checked;
  const phone = $("vchatPhone");
  if (phone && phone.classList) phone.classList.toggle("zw-hidden", !showZw);
  const q = ($("vchatSearch") && $("vchatSearch").value ? String($("vchatSearch").value) : "").trim();
  const base = vchatMessages.filter((m) => !metaOnly || (Array.isArray(m.metadata) && m.metadata.length));
  const list = q ? base.filter((m) => vchatMatch(m, q)) : base;
  const infoEl = $("vchatSearchInfo");
  if (infoEl) infoEl.textContent = q ? list.length + "件ヒット / " + base.length + "件" : "";
  if (!list.length) {
    const p = document.createElement("p");
    p.className = "vchat-empty";
    p.textContent = q
      ? "検索に一致する発言はありません（" + base.length + "件中0件）"
      : (base.length ? "条件に合うメッセージはありません" : "まだメッセージはありません。「送って解析」するか「解析結果から読み込む」で直近の発言を読み込みます");
    log.appendChild(p);
    return;
  }
  let lastDay = "";
  let prev = null;
  let prevDay = "";
  for (const m of list) {
    const day = vchatDayLabel(m.createdTime);
    if (day && day !== lastDay) {
      const d = document.createElement("div");
      d.className = "vchat-day";
      d.textContent = day;
      log.appendChild(d);
      lastDay = day;
    }
    const grouped = vchatGrouped(prev, m) && day === prevDay;
    log.appendChild(vchatBubble(m, forceRaw, { grouped, showZw }));
    prev = m;
    prevDay = day;
  }
  if (forceScroll || nearBottom) log.scrollTop = log.scrollHeight;
  else log.scrollTop = prevTop;
}

if ($("vchatRawChk")) $("vchatRawChk").addEventListener("change", vchatRender);
if ($("vchatMetaOnlyChk")) $("vchatMetaOnlyChk").addEventListener("change", vchatRender);
if ($("vchatZwChk")) $("vchatZwChk").addEventListener("change", vchatRender);
if ($("vchatSearch")) $("vchatSearch").addEventListener("input", vchatRender);
if ($("vchatSearchBtn")) $("vchatSearchBtn").addEventListener("click", () => {
  const bar = $("vchatSearchBar");
  const inp = $("vchatSearch");
  if (!bar) return;
  bar.classList.toggle("hidden");
  const open = !bar.classList.contains("hidden");
  const btn = $("vchatSearchBtn");
  if (btn) btn.classList.toggle("on", open);
  if (open && inp && inp.focus) inp.focus();
  vchatRender();
});
if ($("vchatSearchClear")) $("vchatSearchClear").addEventListener("click", () => {
  const inp = $("vchatSearch");
  if (inp) inp.value = "";
  if (inp && inp.focus) inp.focus();
  vchatRender();
});
if ($("vchatMenuBtn")) $("vchatMenuBtn").addEventListener("click", () => {
  const tools = $("vchatTools");
  if (tools) tools.classList.toggle("hidden");
});
if ($("vchatBgSel")) $("vchatBgSel").addEventListener("change", () => {
  try { localStorage.setItem(VCHAT_BG_KEY, $("vchatBgSel").value); } catch {}
  vchatApplyBg();
});
if ($("vchatClearBtn")) $("vchatClearBtn").addEventListener("click", () => {
  vchatMessages = [];
  vchatSeen = new Set();
  vchatRender();
  setMsg($("vchatMsg"), "仮想LINE OpenChat の表示をクリアしました", "ok");
});
if ($("vchatRefreshBtn")) $("vchatRefreshBtn").addEventListener("click", () => {
  if (!metaLast || !Array.isArray(metaLast.messages)) return setMsg($("vchatMsg"), "先に「読み込んで解析」を押してください", "err");
  const n = vchatIngest(metaLast.messages);
  setMsg($("vchatMsg"), n ? n + " 件の発言を仮想LINE OpenChat に読み込みました" : "新しい発言はありませんでした", "ok");
});
if ($("vchatFieldBtn")) $("vchatFieldBtn").addEventListener("click", () => {
  const el = $("metaSendText");
  if (el && el.focus) {
    if (el.scrollIntoView) el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.focus();
  }
});

// ---------- 荒らし・実戦向け: 不可視@自動スキャン / 消える通知プローブ ----------
function renderInvisibleScanResults(r) {
  const out = $("metaInvisOut");
  if (!out) return;
  out.replaceChildren();
  const s = r.summary || {};
  const head = document.createElement("div");
  head.className = "diff-head";
  head.textContent = "不可視@自動スキャン: 不可視@ " + (s.invisibleSent || 0) + " 件 / 通常文 " + (s.plainSent || 0) + " 件 送信";
  out.appendChild(head);
  const badges = document.createElement("div");
  badges.className = "probe-badges";
  const badge = (cls, text) => {
    const b = document.createElement("span");
    b.className = "probe-badge " + cls;
    b.textContent = text;
    badges.appendChild(b);
  };
  badge(s.invisibleSent && s.mentionKept === s.invisibleSent ? "survived" : "err", "MENTION(S0E1) 生存 " + (s.mentionKept || 0) + "/" + (s.invisibleSent || 0));
  badge(s.invisibleSent && s.zeroKept === s.invisibleSent ? "survived" : "err", "ゼロ幅 生存 " + (s.zeroKept || 0) + "/" + (s.invisibleSent || 0));
  badge(s.plainGotMention ? "changed" : "survived", s.plainGotMention ? "通常文に MENTION 付与 " + s.plainGotMention : "通常文は付与なし");
  badge(s.textChanged ? "changed" : "survived", s.textChanged ? "本文正規化 " + s.textChanged + " 件" : "本文そのまま");
  if (s.errors) badge("err", "エラー " + s.errors);
  out.appendChild(badges);
  for (const item of r.results || []) {
    const card = document.createElement("div");
    card.className = "probe-item " + (item.error ? "err" : "ok");
    const title = document.createElement("div");
    title.className = "probe-title";
    title.textContent = item.label + " — " + (item.error ? item.error : (item.kind === "invisible" ? "不可視@文" : "通常文"));
    card.appendChild(title);
    if (item.ok && item.checks) {
      const c = item.checks;
      const detail = document.createElement("div");
      detail.className = "probe-detail";
      detail.textContent = "echo: " + (c.echo ? "あり" : "なし")
        + " / MENTION: " + (c.mentionKey ? "あり" : "なし")
        + " / S0E1: " + (c.s0e1 ? "あり" : "なし")
        + " / ゼロ幅: " + (item.kind === "plain" ? "—" : (c.zeroWidth ? "維持" : "消えた"))
        + " / 本文: " + (c.textSame ? "一致" : (c.normalized ? "変化" : "—"));
      card.appendChild(detail);
      if (c.mentionEntries) {
        const pre = document.createElement("div");
        pre.className = "probe-detail";
        pre.textContent = "保存後の MENTION: " + JSON.stringify(c.mentionEntries);
        card.appendChild(pre);
      }
    }
    out.appendChild(card);
  }
}

if ($("metaInvisBtn")) $("metaInvisBtn").addEventListener("click", async () => {
  const btn = $("metaInvisBtn");
  btn.disabled = true;
  setMsg($("metaInvisMsg"), "不可視@文と通常文を交互に送信して echo を比較しています…");
  try {
    const chatMid = metaRequireMid();
    const baseText = ($("metaInvisText") && $("metaInvisText").value.trim()) || "不可視テスト";
    const pairs = parseInt($("metaInvisPairs") && $("metaInvisPairs").value, 10) || 1;
    const r = await api("/api/meta/invisible-scan", {
      chatMid, baseText, pairs,
      myPid: (metaLast && metaLast.myPid) || "",
    });
    renderInvisibleScanResults(r);
    for (const item of r.results || []) if (item.echo) vchatIngest([item.echo]);
    const s = r.summary || {};
    const verdict = s.invisibleSent && s.mentionKept === s.invisibleSent && s.zeroKept === s.invisibleSent && !s.plainGotMention && !s.textChanged
      ? "正規化なし（不可視@がそのまま残りました）"
      : "一部が正規化/付与されました（詳細を確認）";
    setMsg($("metaInvisMsg"), "完了: " + verdict, "ok");
    addLog("不可視@自動スキャン", baseText, true);
  } catch (err) {
    setMsg($("metaInvisMsg"), err.message, "err");
  } finally {
    btn.disabled = false;
  }
});

function renderVanishResult(r) {
  const out = $("metaVanishOut");
  if (!out) return;
  out.replaceChildren();
  const head = document.createElement("div");
  head.className = "diff-head";
  head.textContent = "消える通知プローブ: " + (r.destroyed ? "削除OK" : "削除失敗") + " / messageId=" + (r.messageId || "なし");
  out.appendChild(head);
  const badges = document.createElement("div");
  badges.className = "probe-badges";
  const badge = (cls, text) => {
    const b = document.createElement("span");
    b.className = "probe-badge " + cls;
    b.textContent = text;
    badges.appendChild(b);
  };
  badge(r.echo ? "survived" : "err", r.echo ? "echo 取得（" + (r.echo.metadata || []).length + " キー）" : "echo なし");
  badge(r.destroyed ? "survived" : "err", r.destroyed ? "destroyMessage 成功" : ("削除失敗: " + (r.destroyError || "不明")));
  if (r.diff) {
    if (r.diff.survived.length) badge("survived", "そのまま " + r.diff.survived.length);
    if (r.diff.dropped.length) badge("dropped", "消えた " + r.diff.dropped.length);
    if (r.diff.added.length) badge("added", "足された " + r.diff.added.length);
    if (r.diff.changed.length) badge("changed", "変更 " + r.diff.changed.length);
  }
  out.appendChild(badges);
  if (r.echo) {
    const box = document.createElement("div");
    box.className = "vanish-echo";
    box.appendChild(metaItem(r.echo));
    out.appendChild(box);
  }
}

if ($("metaVanishBtn")) $("metaVanishBtn").addEventListener("click", async () => {
  const btn = $("metaVanishBtn");
  btn.disabled = true;
  setMsg($("metaVanishMsg"), "送信 → echo 確認 → 即削除 を実行しています…");
  try {
    const chatMid = metaRequireMid();
    let text = "";
    let metadata = {};
    const useEditor = !!($("metaVanishEditor") && $("metaVanishEditor").checked);
    if (useEditor) {
      const ed = metaCollectEditor();
      text = ed.text;
      metadata = ed.metadata;
    } else {
      text = $("metaVanishText") ? $("metaVanishText").value : "";
      if (!text.trim()) throw new Error("消える通知の本文を入れてください");
      const at = text.indexOf("@All");
      if (at >= 0) metadata = { MENTION: JSON.stringify({ MENTIONEES: [{ S: String(at), E: String(at + 4), A: "1" }] }) };
    }
    const r = await api("/api/meta/vanish", { chatMid, text, metadata });
    renderVanishResult(r);
    if (r.echo) {
      r.echo._sentMeta = metadata;
      vchatIngest([r.echo]);
    }
    setMsg($("metaVanishMsg"), r.destroyed
      ? "送信→echo確認→削除まで成功しました（通知だけ飛んで部屋には残っていません）"
      : "送信しましたが削除に失敗しました: " + (r.destroyError || "不明"), r.destroyed ? "ok" : "err");
    addLog("消える通知プローブ", text || "(本文なし)", !!r.destroyed, r.destroyed ? "" : (r.destroyError || ""));
  } catch (err) {
    setMsg($("metaVanishMsg"), err.message, "err");
  } finally {
    btn.disabled = false;
  }
});

function metaCollectEditor() {
  const text = $("metaSendText").value;
  const raw = $("metaSendJson").value.trim();
  let metadata = {};
  if (raw) {
    let parsed;
    try { parsed = JSON.parse(raw); } catch (e) { throw new Error("メタデータの JSON が読めません: " + e.message); }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error('メタデータは {"KEY": "値"} の JSON オブジェクトにしてください');
    metadata = parsed;
  }
  if (!text && !Object.keys(metadata).length) throw new Error("本文かメタデータのどちらかを入れてください");
  return { text, metadata };
}

async function metaSend(chatMid, text, metadata) {
  const r = await api("/api/meta/send", { chatMid, text, metadata });
  renderMetaEchoDiff(metadata, r.echo);
  if (r.echo) {
    const d = r.diff || metaDiffObjects(metadata, r.echo.metadata);
    const note = d.dropped.length || d.added.length || d.changed.length
      ? "（消えた " + d.dropped.length + " / 追加 " + d.added.length + " / 変更 " + d.changed.length + "）"
      : "（キーは全てそのまま）";
    setMsg($("metaSendMsg"), "送信しました。保存された contentMetadata を " + r.echo.metadata.length + " キー読み取れました" + note, "ok");
    $("metaEcho").appendChild(metaItem(r.echo));
    r.echo._sentMeta = metadata;
    vchatIngest([r.echo]);
  } else {
    setMsg($("metaSendMsg"), "送信しました（保存後の内容は拾えませんでした。「読み込んで解析」を押すと出る場合があります）");
  }
  addLog("メタデータ送信", text || "(本文なし)", true);
  return r;
}

$("metaSendBtn").addEventListener("click", async () => {
  let payload;
  try {
    const chatMid = metaRequireMid();
    payload = { chatMid, ...metaCollectEditor() };
  } catch (err) {
    return setMsg($("metaSendMsg"), err.message, "err");
  }
  const btn = $("metaSendBtn");
  btn.disabled = true;
  setMsg($("metaSendMsg"), "送信して、保存された内容を拾い直しています…");
  $("metaEcho").replaceChildren();
  try {
    await metaSend(payload.chatMid, payload.text, payload.metadata);
  } catch (err) {
    setMsg($("metaSendMsg"), err.message, "err");
    addLog("メタデータ送信", payload.text || "(本文なし)", false, err.message);
  } finally {
    btn.disabled = false;
  }
});

$("metaTplAllBtn").addEventListener("click", () => {
  const t = $("metaSendText");
  if (!t.value.includes("@All")) t.value = t.value.trim() ? "@All " + t.value.trim() : "@All";
  const start = t.value.indexOf("@All");
  const end = start + "@All".length;
  let obj = {};
  try {
    const cur = JSON.parse($("metaSendJson").value.trim() || "{}");
    if (cur && typeof cur === "object" && !Array.isArray(cur)) obj = cur;
  } catch {}
  obj.MENTION = JSON.stringify({ MENTIONEES: [{ S: String(start), E: String(end), A: "1" }] });
  $("metaSendJson").value = JSON.stringify(obj, null, 2);
  metaRemixRebase();
  renderMetaMentionPreview();
  setMsg($("metaSendMsg"), "@All の位置に合わせた MENTION を入れました", "ok");
});

// 先頭にゼロ幅スペースを1個仕込み、その1文字に自分のメンションを被せる（見た目は普通の文）
$("metaTplZeroBtn").addEventListener("click", () => {
  const t = $("metaSendText");
  const ZW = "\u200b";
  if (!t.value.includes(ZW)) t.value = ZW + (t.value || "テスト");
  const start = t.value.indexOf(ZW);
  let obj = {};
  try {
    const cur = JSON.parse($("metaSendJson").value.trim() || "{}");
    if (cur && typeof cur === "object" && !Array.isArray(cur)) obj = cur;
  } catch {}
  const pid = metaLast && metaLast.myPid ? metaLast.myPid : "";
  const entry = { S: String(start), E: String(start + ZW.length), A: "0" };
  if (pid) entry.M = pid; else entry.M = "自分のpid";
  obj.MENTION = JSON.stringify({ MENTIONEES: [entry] });
  $("metaSendJson").value = JSON.stringify(obj, null, 2);
  metaRemixRebase();
  renderMetaMentionPreview();
  setMsg($("metaSendMsg"), pid
    ? "先頭の不可視文字に自分のメンションを仕込みました"
    : "先頭の不可視文字に MENTION を仕込みました（M は自分の pid に書き換えてください。先に読み込んで解析すると自動で入ります）", "ok");
});

// 管理者権限なしの @All: メンバー全員の pid に不可視文字を1個ずつ割り当てる（A=1 は使わない）
async function metaApplyDirectAll() {
  const mid = metaRequireMid();
  if (metaMembersMid !== mid || !metaMembers.length) await metaLoadMembers(mid);
  const ta = $("metaSendText");
  let obj = {};
  try {
    const cur = JSON.parse($("metaSendJson").value.trim() || "{}");
    if (cur && typeof cur === "object" && !Array.isArray(cur)) obj = cur;
  } catch {}
  if (!metaMembers.length) {
    // メンバー一覧が取れないときは $$ALL ゴーストへフォールバック
    let text = String(ta.value || "").replace(/^\u200b+/, "");
    if (!text.trim()) text = "全員テスト";
    if (!text.includes("$$ALL")) text = (text + "\n$$ALL").slice(0, 500);
    delete obj.MENTION;
    ta.value = text;
    $("metaSendJson").value = Object.keys(obj).length ? JSON.stringify(obj, null, 2) : "";
    metaRemixRebase();
    renderMetaMentionPreview();
    return { mode: "ghost", text, mentioned: 0, skipped: 0 };
  }
  const res = metaBuildDirectAll(ta.value, metaMembers);
  ta.value = res.text;
  obj.MENTION = JSON.stringify({ MENTIONEES: res.mentionees });
  $("metaSendJson").value = JSON.stringify(obj, null, 2);
  metaRemixRebase();
  renderMetaMentionPreview();
  return { mode: "direct", ...res };
}

$("metaTplDirectBtn").addEventListener("click", async () => {
  const btn = $("metaTplDirectBtn");
  if (btn) btn.disabled = true;
  setMsg($("metaSendMsg"), "メンバー一覧を取得して全員直@を組み立てています…");
  try {
    const r = await metaApplyDirectAll();
    if (r.mode === "ghost") {
      setMsg($("metaSendMsg"), "メンバー一覧を取れなかったので $$ALL ゴーストで入れました（権限不要・A=1 なし）", "ok");
    } else {
      setMsg($("metaSendMsg"), r.mentioned + " 人を A=1 なしで直@しました（先頭の不可視文字 " + r.mentioned + " 個に1人ずつ割り当て" + (r.skipped ? " / 500字の都合で " + r.skipped + " 人省略" : "") + "）。このまま送信すれば全員に通知が飛びます", "ok");
    }
  } catch (err) {
    setMsg($("metaSendMsg"), err.message, "err");
  } finally {
    if (btn) btn.disabled = false;
  }
});

$("metaTplClearBtn").addEventListener("click", () => {
  $("metaSendJson").value = "";
  metaRemixRebase();
  renderMetaMentionPreview();
  setMsg($("metaSendMsg"), "メタデータを空にしました（contentMetadata なしで送ります）", "ok");
});

$("metaCopyJsonBtn").addEventListener("click", async () => {
  if (!metaLast) return setMsg($("metaScanMsg"), "先に「読み込んで解析」を押してください", "err");
  try {
    await navigator.clipboard.writeText(JSON.stringify(metaLast, null, 2));
    showToast("解析結果を JSON でコピーしました");
  } catch {
    showToast("コピーできませんでした", true);
  }
});

$("metaCliBtn").addEventListener("click", () => openPanel("btcli"));

// ---------- メンバー解析Room ----------
const MEM_STATE_LABEL = { 1: "参加申請中", 2: "参加中", 3: "拒否", 4: "退会", 5: "追放", 6: "認証済み", 7: "参加処理中" };
const MEM_SNAP_PREFIX = "lt_memberlab_snap_";
let memLast = null;
let memReqSeq = 0;

function memSnapKey(chatMid) { return MEM_SNAP_PREFIX + chatMid; }
function memLoadSnap(chatMid) {
  try {
    const raw = JSON.parse(localStorage.getItem(memSnapKey(chatMid)) || "null");
    if (raw && Array.isArray(raw.members)) return raw;
  } catch {}
  return null;
}
function memSaveSnap(chatMid, snap) {
  try { localStorage.setItem(memSnapKey(chatMid), JSON.stringify(snap)); } catch {}
}
function memRoleLabel(role) {
  return (ROLE_LABEL[role] && ROLE_LABEL[role][0]) || `不明（値: ${role}）`;
}
function memStateLabel(state) {
  if (state === null || state === undefined) return "—";
  return MEM_STATE_LABEL[state] || `状態 ${state}`;
}
function memInitial(name) {
  const s = String(name || "").trim();
  if (!s) return "?";
  return Array.from(s.replace(/^[\s@]+/, ""))[0] || "?";
}
function memHue(pid) {
  let h = 0;
  for (const ch of String(pid || "")) h = (h * 31 + ch.codePointAt(0)) % 360;
  return h;
}
function memEl(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}
function memAvatar(m, size) {
  const wrap = memEl("span", "mem-ico " + (size || "sm"));
  const putInitial = () => {
    wrap.textContent = memInitial(m.name);
    wrap.classList.add("fallback");
    wrap.style.background = `hsl(${memHue(m.pid)} 58% 38%)`;
  };
  if (m.iconUrl) {
    const img = document.createElement("img");
    img.src = m.iconUrl;
    img.alt = "";
    img.loading = "lazy";
    img.referrerPolicy = "no-referrer";
    img.addEventListener("error", () => { img.remove(); putInitial(); });
    wrap.appendChild(img);
  } else putInitial();
  return wrap;
}
function memFmtDate(ms) {
  if (!ms) return "—";
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "—";
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function memDays(ms) {
  if (!ms) return "—";
  const days = Math.floor(Math.max(0, Date.now() - ms) / 86400000);
  return days === 0 ? "今日" : `${days + 1}日目`;
}
function memShortPid(pid) {
  const s = String(pid || "");
  return s.length > 14 ? s.slice(0, 8) + "…" + s.slice(-4) : s;
}

// 前回のスナップショット（localStorage）と今の一覧を突き合わせる
function memComputeDiff(prevSnap, members) {
  const prev = prevSnap && Array.isArray(prevSnap.members) ? prevSnap.members : null;
  if (!prev) return null;
  const before = new Map(prev.map((m) => [String(m.pid), m]));
  const after = new Map(members.map((m) => [String(m.pid), m]));
  const added = members.filter((m) => !before.has(m.pid)).map((m) => ({ pid: m.pid, name: m.name }));
  const removed = prev.filter((m) => !after.has(String(m.pid))).map((m) => ({ pid: String(m.pid), name: m.name || "(名前なし)" }));
  const changed = [];
  for (const m of members) {
    const b = before.get(m.pid);
    if (!b) continue;
    const fields = [];
    if ((b.name || "") !== (m.name || "")) fields.push({ key: "名前", from: b.name || "", to: m.name || "" });
    if (Number(b.role) !== Number(m.role)) fields.push({ key: "権限", from: memRoleLabel(Number(b.role)), to: memRoleLabel(Number(m.role)) });
    if ((b.iconUrl || "") !== (m.iconUrl || "")) fields.push({ key: "アイコン", from: b.iconUrl ? "あり" : "なし", to: m.iconUrl ? "あり" : "なし" });
    if (fields.length) changed.push({ pid: m.pid, name: m.name, fields });
  }
  return { at: prevSnap.at || 0, added, removed, changed, beforeCount: prev.length };
}

function memFilteredMembers() {
  if (!memLast) return [];
  const q = ($("memSearch") && $("memSearch").value.trim().toLowerCase()) || "";
  const fil = $("memRoleFilter") ? $("memRoleFilter").value : "all";
  const sort = $("memSort") ? $("memSort").value : "role";
  const list = memLast.members.filter((m) => {
    if (fil === "me" && !m.me) return false;
    if (fil === "icon" && !m.iconUrl) return false;
    if (fil === "dated" && !m.joinedAt) return false;
    if (/^\d+$/.test(fil) && Number(m.role) !== Number(fil)) return false;
    if (q && !(m.name || "").toLowerCase().includes(q) && !String(m.pid).toLowerCase().includes(q)) return false;
    return true;
  });
  const byRole = (a, b) => (a.role - b.role) || ((b.joinedAt || 0) - (a.joinedAt || 0)) || a.name.localeCompare(b.name, "ja");
  if (sort === "new") list.sort((a, b) => ((b.joinedAt || 0) - (a.joinedAt || 0)) || byRole(a, b));
  else if (sort === "old") list.sort((a, b) => ((a.joinedAt || 9e15) - (b.joinedAt || 9e15)) || byRole(a, b));
  else if (sort === "name") list.sort((a, b) => a.name.localeCompare(b.name, "ja"));
  else if (sort === "pid") list.sort((a, b) => String(a.pid).localeCompare(String(b.pid)));
  else list.sort(byRole);
  return list;
}

function memDiffBadgeFor(m) {
  const d = memLast && memLast.diff;
  const badge = memEl("span", "mem-badge");
  if (!d) { badge.textContent = "—"; badge.classList.add("none"); return badge; }
  if (d.added.some((x) => x.pid === m.pid)) { badge.textContent = "新規"; badge.classList.add("added"); return badge; }
  const ch = d.changed.find((x) => x.pid === m.pid);
  if (ch) {
    badge.textContent = ch.fields.map((f) => (f.key === "名前" ? "改名" : f.key === "権限" ? "権限" : "画像")).join("・");
    badge.classList.add("changed");
    badge.title = ch.fields.map((f) => `${f.key}: ${f.from} → ${f.to}`).join("\n");
    return badge;
  }
  badge.textContent = "—";
  badge.classList.add("none");
  return badge;
}

function renderMemberSummary() {
  const sum = $("memSummary");
  if (!sum) return;
  if (!memLast) { fillKpiGrid(sum, []); return; }
  const ms = memLast.members;
  const cnt = (role) => ms.filter((m) => Number(m.role) === role).length;
  const d = memLast.diff;
  fillKpiGrid(sum, [
    ["メンバー数", ms.length, "", "この部屋のメンバー数"],
    ["管理者", cnt(1), "warn"],
    ["副管理者", cnt(2), "accent2"],
    ["メンバー", cnt(10)],
    ["アイコンあり", ms.filter((m) => m.iconUrl).length],
    ["参加日あり", ms.filter((m) => m.joinedAt).length],
    ["新規", d ? d.added.length : "—", d && d.added.length ? "warn" : "", "前回の読み込みから増えた人"],
    ["退出", d ? d.removed.length : "—", d && d.removed.length ? "warn" : "", "前回の読み込みからいなくなった人"],
    ["変更", d ? d.changed.length : "—", d && d.changed.length ? "warn" : "", "名前・権限・アイコンの変化"],
  ]);
}

function renderMemberDiff() {
  const box = $("memDiffBox");
  if (!box) return;
  box.replaceChildren();
  if (!memLast) return;
  const on = $("memDiffChk") ? $("memDiffChk").checked : true;
  if (!on) return;
  const d = memLast.diff;
  if (!d) {
    box.appendChild(memEl("p", "mem-diff-line", "前回の記録はありません（次に読み込んだときから差分が出ます）"));
    return;
  }
  const head = memEl("div", "mem-diff-head");
  head.appendChild(memEl("span", "mem-diff-title", `前回（${memFmtDate(d.at)}・${d.beforeCount}人）との比較`));
  head.appendChild(memEl("span", "mem-badge added", `新規 ${d.added.length}`));
  head.appendChild(memEl("span", "mem-badge removed", `退出 ${d.removed.length}`));
  head.appendChild(memEl("span", "mem-badge changed", `変更 ${d.changed.length}`));
  box.appendChild(head);
  if (!d.added.length && !d.removed.length && !d.changed.length) {
    box.appendChild(memEl("p", "mem-diff-line", "前回から変化はありません"));
    return;
  }
  const list = memEl("ul", "mem-diff-list");
  for (const a of d.added) list.appendChild(memEl("li", "diff-added", `＋ 参加: ${a.name}`));
  for (const r of d.removed) list.appendChild(memEl("li", "diff-removed", `− 退出: ${r.name}`));
  for (const c of d.changed) list.appendChild(memEl("li", "diff-changed", `〜 ${c.name}: ${c.fields.map((f) => `${f.key} ${f.from} → ${f.to}`).join(" / ")}`));
  box.appendChild(list);
}

function renderMemberTable() {
  const box = $("memTable");
  if (!box) return;
  if (!memLast) { box.replaceChildren(); return; }
  const list = memFilteredMembers();
  if (!list.length) {
    box.replaceChildren(memEl("p", "msg", "条件に合うメンバーがいません"));
    return;
  }
  const rows = list.map((m) => {
    const nameBtn = memEl("button", "mem-name-btn");
    nameBtn.type = "button";
    nameBtn.appendChild(memEl("span", "mem-name-txt", m.name));
    if (m.me) nameBtn.appendChild(memEl("span", "mem-me-tag", "自分"));
    nameBtn.title = "押すと詳細を開きます";
    nameBtn.addEventListener("click", () => { memOpenDetail(m.pid).catch((err) => setMsg($("memMsg"), err.message, "err")); });
    const pidCell = memEl("span", "mem-pid", memShortPid(m.pid));
    pidCell.title = m.pid;
    return [
      { node: memAvatar(m, "sm") },
      { node: nameBtn },
      { text: memRoleLabel(m.role), cls: "mem-role r" + m.role, title: "role = " + m.role },
      { node: pidCell },
      { text: memFmtDate(m.joinedAt), cls: m.joinedAt ? "" : "zero", title: m.joinedAt ? new Date(m.joinedAt).toISOString() : "参加日時は取得できませんでした" },
      { text: memDays(m.joinedAt), cls: m.joinedAt ? "" : "zero" },
      { text: memStateLabel(m.state), cls: m.state === null || m.state === 2 ? "" : "warn" },
      { node: memDiffBadgeFor(m) },
    ];
  });
  box.replaceChildren(xlTable({
    columns: [
      { label: "アイコン" }, { label: "名前" }, { label: "権限" }, { label: "PID" },
      { label: "参加日" }, { label: "在籍" }, { label: "状態" }, { label: "前回比" },
    ],
    rows,
    wrapClass: "mem-xl",
  }));
}

function renderMemberLab() {
  renderMemberSummary();
  renderMemberDiff();
  renderMemberTable();
  refreshDevRoomTags();
}

function openMemberPanel() {
  refreshDevRoomTags();
  const mid = chatMidInput.value.trim();
  if (!isChatMid(mid)) {
    setMsg($("memMsg"), "左の「参加中のオープンチャット」から m... の部屋を選んでください", "err");
    renderMemberLab();
    return;
  }
  if (memLast && memLast.chatMid !== mid) {
    memLast = null;
    if ($("memDetail")) { $("memDetail").classList.add("hidden"); $("memDetail").replaceChildren(); }
  }
  if (!memLast) setMsg($("memMsg"), "「メンバーを読み込む」を押してください（読み込むだけ・送信しません）");
  renderMemberLab();
}

async function memLoad(silent) {
  const chatMid = metaRequireMid();
  const seq = ++memReqSeq;
  const btn = $("memLoadBtn");
  if (btn) btn.disabled = true;
  if (!silent) setMsg($("memMsg"), "メンバーを読み込んでいます…");
  try {
    const r = await api("/api/memberlab/members?chatMid=" + encodeURIComponent(chatMid));
    if (seq !== memReqSeq) return memLast;
    const prevSnap = memLoadSnap(chatMid);
    const members = Array.isArray(r.members) ? r.members : [];
    const diff = memComputeDiff(prevSnap, members);
    memLast = {
      chatMid, chatName: r.chatName || "", myPid: r.myPid || "", myRole: r.myRole ?? null,
      fetchedAt: r.fetchedAt || Date.now(), members, prevAt: prevSnap ? prevSnap.at || 0 : 0, diff,
    };
    memSaveSnap(chatMid, {
      at: memLast.fetchedAt,
      members: members.map((m) => ({ pid: m.pid, name: m.name, role: m.role, joinedAt: m.joinedAt || 0, iconUrl: m.iconUrl || "" })),
    });
    if ($("memDetail")) { $("memDetail").classList.add("hidden"); $("memDetail").replaceChildren(); }
    renderMemberLab();
    if (!silent) {
      setMsg($("memMsg"), `${members.length} 人のメンバーを読み込みました（画像あり ${members.filter((m) => m.iconUrl).length} 人・参加日あり ${members.filter((m) => m.joinedAt).length} 人）`, "ok");
    }
    return memLast;
  } catch (err) {
    if (!silent) setMsg($("memMsg"), err.message, "err");
    throw err;
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function memOpenDetail(pid) {
  const box = $("memDetail");
  if (!box || !memLast) return;
  const m = memLast.members.find((x) => x.pid === pid);
  if (!m) return;
  const chatMid = memLast.chatMid;
  box.classList.remove("hidden");
  box.replaceChildren();
  const head = memEl("div", "mem-detail-head");
  head.appendChild(memAvatar(m, "lg"));
  const tt = memEl("div", "mem-detail-title");
  tt.append(
    memEl("div", "mem-detail-name", m.name + (m.me ? "（自分）" : "")),
    memEl("div", "mem-detail-sub", `${memRoleLabel(m.role)} ・ ${memStateLabel(m.state)}`)
  );
  const close = memEl("button", "btn ghost small mem-detail-close", "閉じる");
  close.type = "button";
  close.addEventListener("click", () => { box.classList.add("hidden"); box.replaceChildren(); });
  head.append(tt, close);
  box.appendChild(head);

  const dl = memEl("dl", "mem-fields");
  const addField = (label, value, opts = {}) => {
    const row = memEl("div", "mem-field");
    row.appendChild(memEl("dt", "", label));
    const dd = memEl("dd");
    dd.appendChild(memEl("span", opts.cls || "", value));
    if (opts.copy) {
      const cp = memEl("button", "btn ghost small", "コピー");
      cp.type = "button";
      cp.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(String(value)); showToast(label + "をコピーしました"); }
        catch (e) { showToast("コピーに失敗しました: " + e.message, true); }
      });
      dd.appendChild(cp);
    }
    row.appendChild(dd);
    dl.appendChild(row);
  };
  addField("名前", m.name, { copy: true });
  addField("PID", m.pid, { cls: "mem-pid-full", copy: true });
  addField("権限", `${memRoleLabel(m.role)}（role = ${m.role}）`);
  addField("参加日", m.joinedAt ? `${memFmtDate(m.joinedAt)}（${memDays(m.joinedAt)}）` : "取得できませんでした");
  addField("状態", `${memStateLabel(m.state)}${m.state === null ? "" : `（state = ${m.state}）`}`);
  addField("アイコンURL", m.iconUrl || "なし", { cls: "mem-url", copy: !!m.iconUrl });
  if (m.iconRaw && m.iconRaw !== m.iconUrl) addField("アイコン元の値", m.iconRaw, { cls: "mem-url" });
  if (m.coverUrl) addField("カバー画像", m.coverUrl, { cls: "mem-url" });
  box.appendChild(dl);

  const rawBox = memEl("details", "mem-raw");
  rawBox.appendChild(memEl("summary", "", "生データ（squareMember の全項目）"));
  const body = memEl("div", "mem-raw-body", "読み込み中…");
  rawBox.appendChild(body);
  box.appendChild(rawBox);
  try {
    const r = await api("/api/memberlab/member?chatMid=" + encodeURIComponent(chatMid) + "&pid=" + encodeURIComponent(pid));
    body.replaceChildren();
    const bar = memEl("div", "mem-raw-bar");
    bar.appendChild(memEl("span", "xl-note", `取得 ${memFmtDate(Date.now())}`));
    const copyJson = memEl("button", "btn ghost small", "JSONコピー");
    copyJson.type = "button";
    copyJson.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(JSON.stringify(r.raw, null, 2)); showToast("JSONをコピーしました"); }
      catch (err) { showToast("コピーに失敗しました: " + err.message, true); }
    });
    bar.appendChild(copyJson);
    body.appendChild(bar);
    body.appendChild(memEl("pre", "mem-json", JSON.stringify(r.raw, null, 2)));
    body.appendChild(memEl("p", "xl-note", "項目: " + Object.keys(r.raw || {}).join(" / ")));
  } catch (err) {
    body.textContent = "生データを取得できませんでした: " + err.message;
  }
}

async function memCopyTsv() {
  if (!memLast) throw new Error("先に「メンバーを読み込む」を押してください");
  const list = memFilteredMembers();
  if (!list.length) throw new Error("コピーするメンバーがいません");
  const lines = [["名前", "権限", "PID", "参加日", "在籍", "状態", "アイコンURL"].join("\t")];
  for (const m of list) {
    lines.push([
      m.name, memRoleLabel(m.role), m.pid,
      m.joinedAt ? memFmtDate(m.joinedAt) : "", memDays(m.joinedAt),
      memStateLabel(m.state), m.iconUrl || "",
    ].join("\t"));
  }
  await navigator.clipboard.writeText(lines.join("\n"));
}

$("memLoadBtn").addEventListener("click", () => { memLoad(false).catch(() => {}); });
for (const id of ["memRoleFilter", "memSort", "memSearch", "memDiffChk"]) {
  const elx = $(id);
  if (elx) elx.addEventListener("input", () => renderMemberLab());
}
$("memCopyBtn").addEventListener("click", async () => {
  try {
    await memCopyTsv();
    setMsg($("memMsg"), "表をTSVでコピーしました（Excelに貼れます）", "ok");
    showToast("表をTSVでコピーしました");
  } catch (err) {
    setMsg($("memMsg"), err.message, "err");
  }
});
$("memCliBtn").addEventListener("click", () => openPanel("btcli"));

// ---------- Byakuya Tool CLI (Linux terminal) ----------
const CLI_HISTORY_KEY = "lt_btcli_history";
const CLI_MAX_LINES = 400;
const cliBootAt = Date.now();
const CLI_BUILTINS = ["help", "man", "ls", "rooms", "members", "member", "cd", "use", "pwd", "tree", "grep", "scan", "send", "meta", "cat", "status", "echo", "history", "clear", "whoami", "id", "hostname", "uname", "date", "uptime", "ps", "which", "sudo", "exit", "logout", "ads"];
const CLI_HELP = [
  ["help | man <cmd>", "コマンド一覧 / 個別の使い方"],
  ["ls [検索語] [-l]", "部屋一覧（-l で詳細表示・番号つき）"],
  ["cd <番号|mid|名前> | .. | ~", "部屋を切り替える（use と同じ）"],
  ["pwd", "現在のパスを表示"],
  ["tree", "部屋をツリー表示"],
  ["grep <語>", "部屋名とスキャン済みの発言を検索"],
  ["status", "選択中の部屋・プラン・スキャン状態"],
  ["scan [件数]", "contentMetadata を読み込んで解析（既定 50・最大 200）"],
  ["meta scan [件数]", "scan と同じ"],
  ["meta keys", "出てきたキーの集計"],
  ["meta ls [件数]", "発言一覧（新しい順・番号 1 が最新）"],
  ["meta cat <番号>", "発言のメタデータを展開（cat <番号> も可）"],
  ["meta load <番号>", "発言の本文とメタデータを送信欄へ読み込む"],
  ["meta send [本文] [--data JSON|KEY=値 ...]", "メタデータ付きで送信（無引数は送信欄の内容）"],
  ["meta tpl all|zero|direct|clear", "テンプレを送信欄へ適用（direct = 権限なし全員直@）"],
  ["meta tpl save <名> | use <名> | ls | del <名>", "テンプレの保存・呼び出し・一覧・削除"],
  ["meta stat", "キーごとの出現数・送信者・CT・長さ・最頻値"],
  ["meta grep <語>", "キー名・値・本文の部分一致検索"],
  ["meta diff <番号>", "発言のメタデータと送信欄をキー単位で比較"],
  ["meta watch [秒] | stop", "新着メタデータを定期確認（既定 5 秒）"],
  ["meta probe [boundary|mention]", "プローブ送信・境界値・MENTION パターン一括テスト"],
  ["meta unknown", "MENTION 以外のキー一覧"],
  ["members [検索語]", "メンバー一覧（名前・権限・参加日・PID・アイコン有無）"],
  ["member <番号|名前|pid>", "メンバー1人の詳細（アイコンURL・生データ）"],
  ["ads [on|off <番号>]", "広告の一覧と ON/OFF 切替（表示回数・クリック数つき）"],
  ["send <本文> ...", "meta send と同じ"],
  ["echo <文>", "$PWD $HOME $USER $ROOM $HOSTNAME を展開"],
  ["history | !!", "コマンド履歴 / 直前のコマンドを再実行"],
  ["clear (Ctrl+L)", "画面を消す（Ctrl+C で入力破棄・Ctrl+U で行消去）"],
  ["whoami id hostname uname date uptime ps which sudo exit", "おなじみの Linux コマンド"],
];
let cliHistory = [];
let cliHistPos = 0;
let cliBannerShown = false;
let cliRunning = false;
let cliLastRooms = null;
var cliCwd = null;
try {
  const h = JSON.parse(localStorage.getItem(CLI_HISTORY_KEY) || "[]");
  if (Array.isArray(h)) cliHistory = h.filter((x) => typeof x === "string").slice(-100);
} catch {}
cliHistPos = cliHistory.length;

function cliScroll() {
  const out = $("cliOut");
  if (out) out.scrollTop = out.scrollHeight;
}

function cliTrim() {
  const out = $("cliOut");
  while (out && out.children.length > CLI_MAX_LINES) out.removeChild(out.firstChild);
}

function cliAppendParts(parts, cls) {
  const out = $("cliOut");
  const div = document.createElement("div");
  div.className = "cli-line" + (cls ? " " + cls : "");
  for (const p of parts) {
    if (typeof p === "string") { div.appendChild(document.createTextNode(p)); continue; }
    const s = document.createElement("span");
    s.className = p.cls || "";
    s.textContent = p.t;
    div.appendChild(s);
  }
  out.appendChild(div);
  cliTrim();
  cliScroll();
  return div;
}

function cliAppend(text, cls) {
  return cliAppendParts([String(text)], cls);
}

function cliRoomName(mid) {
  const c = chats.find((x) => x.mid === mid);
  if (c && c.name) return c.name;
  const t = targetName.textContent;
  if (mid === chatMidInput.value.trim() && t && t !== "未選択" && t !== "（手入力の ID）") return t;
  return "(名前なし)";
}

function cliSlug(name) {
  return String(name || "").trim().replace(/\s+/g, "_").slice(0, 24) || "room";
}

function cliPath() {
  return cliCwd ? "~/oc/" + cliSlug(cliRoomName(cliCwd)) : "~";
}

function cliAbsPath() {
  return cliCwd ? "/home/byakuya/oc/" + cliSlug(cliRoomName(cliCwd)) : "/home/byakuya";
}

function renderCliPrompt() {
  const p = cliPath();
  const pathEl = $("cliPs1Path");
  if (pathEl) pathEl.textContent = p;
  const titleEl = $("cliTitlePath");
  if (titleEl) titleEl.textContent = cliCwd ? cliSlug(cliRoomName(cliCwd)) : "~";
}

function cliEchoCmd(raw) {
  const out = $("cliOut");
  const div = document.createElement("div");
  div.className = "cli-line cli-cmd";
  const ps = document.createElement("span");
  ps.className = "cli-ps1 cli-ps1-inline";
  const u = document.createElement("span");
  u.className = "ps-user";
  u.textContent = "byakuya@linetool";
  const c = document.createElement("span");
  c.className = "ps-colon";
  c.textContent = ":";
  const pa = document.createElement("span");
  pa.className = "ps-path";
  pa.textContent = cliPath();
  const s = document.createElement("span");
  s.className = "ps-sig";
  s.textContent = "$";
  ps.append(u, c, pa, s, document.createTextNode(" "));
  div.append(ps, document.createTextNode(raw));
  out.appendChild(div);
  cliTrim();
  cliScroll();
}

function cliHelp() {
  cliAppend("Byakuya Tool CLI — bash builtins", "cli-key");
  for (const [cmd, desc] of CLI_HELP) {
    cliAppendParts([
      { t: cmd, cls: "cli-key" },
      "  " + " ".repeat(Math.max(4, 44 - cmd.length)) + desc,
    ]);
  }
  cliAppend("Linux 風コマンドも可: ls -l / cd .. / cat 1 / grep 語 / tree / pwd / history / !!", "cli-dim");
}

function cliShift(s) {
  const m = String(s).match(/^\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\S+)(?:\s+|$)/);
  if (!m) return ["", ""];
  let tok = m[1];
  if (tok.length >= 2 && ((tok.startsWith('"') && tok.endsWith('"')) || (tok.startsWith("'") && tok.endsWith("'")))) tok = tok.slice(1, -1);
  return [tok, s.slice(m[0].length)];
}

function cliLsCmd(rest) {
  const tokens = String(rest || "").split(/\s+/).filter(Boolean);
  const flags = tokens.filter((t) => t.startsWith("-")).join("");
  const query = tokens.filter((t) => !t.startsWith("-")).join(" ").trim();
  const longFmt = flags.includes("l");
  const all = Array.isArray(chats) ? chats : [];
  if (!all.length) return cliAppend("ls: 部屋一覧がまだ読み込まれていません（左の一覧の「更新」を押してください）", "cli-err");
  const q = query.replace(/^~\//, "").replace(/^oc\/?/, "").toLowerCase();
  const list = all.filter((c) => !q || (c.name || "").toLowerCase().includes(q) || c.mid.toLowerCase().includes(q));
  if (!list.length) return cliAppend("ls: '" + query + "' に一致する部屋はありません", "cli-err");
  cliLastRooms = list;
  const cur = chatMidInput.value.trim();
  const show = list.slice(0, 60);
  if (longFmt) {
    cliAppend("total " + show.length, "cli-dim");
    show.forEach((c, i) => {
      const size = String(Math.max(4, (Number.isFinite(c.count) ? c.count : 0) * 4)).padStart(6, " ");
      cliAppendParts([
        { t: "drwxr-xr-x", cls: "cli-perm" },
        " 2 byakuya oc " + size + " Dec 30 18:00 ",
        { t: String(i + 1).padStart(2, " ") + " " + (c.name || "(名前なし)"), cls: c.mid === cur ? "cli-cur" : "cli-dir" },
      ]);
    });
  } else {
    const names = show.map((c, i) => ({
      name: String(i + 1).padStart(2, " ") + " " + (c.name || "(名前なし)").replace(/\s+/g, " ").slice(0, 22) + "/",
      cur: c.mid === cur,
    }));
    const width = names.reduce((w, n) => Math.max(w, n.name.length), 0) + 2;
    const cols = Math.max(1, Math.min(3, Math.floor(72 / width)));
    for (let i = 0; i < names.length; i += cols) {
      const row = names.slice(i, i + cols);
      const parts = [];
      row.forEach((n, j) => {
        parts.push({ t: n.name, cls: n.cur ? "cli-cur" : "cli-dir" });
        if (j < row.length - 1) parts.push(" ".repeat(Math.max(1, width - n.name.length)));
      });
      cliAppendParts(parts);
    }
    if (list.length > show.length) cliAppend("…ほか " + (list.length - show.length) + " 件（検索語で絞ってください）", "cli-dim");
    cliAppend("cd <番号|mid|名前の一部> で移動 / ls -l で詳細", "cli-dim");
  }
  renderCliPrompt();
}

function cliUse(arg) {
  const a = String(arg || "").trim();
  if (!a || a === "~" || a === "/" || a === ".." || a === "../") {
    cliCwd = null;
    renderCliPrompt();
    if (a) cliAppend(cliPath() + " に戻りました（部屋の選択はそのまま）", "cli-dim");
    return;
  }
  let chat = null;
  if (/^\d+$/.test(a)) {
    const pool = cliLastRooms && cliLastRooms.length ? cliLastRooms : chats;
    chat = pool[Number(a) - 1] || null;
    if (!chat) throw new Error("cd: その番号の部屋はありません（ls で一覧を確認）");
  } else if (isChatMid(a)) {
    chat = chats.find((c) => c.mid === a) || { mid: a, name: "（手入力の ID）" };
  } else {
    const q = a.toLowerCase();
    const hits = chats.filter((c) => (c.name || "").toLowerCase().includes(q));
    if (!hits.length) throw new Error("cd: " + a + ": その部屋はありません");
    if (hits.length > 1) {
      cliAppend("cd: 候補が " + hits.length + " 件あります（番号か mid で指定）:", "cli-dim");
      for (const c of hits.slice(0, 10)) cliAppend("  " + (c.name || "(名前なし)") + "  " + c.mid, "cli-dim");
      return;
    }
    chat = hits[0];
  }
  cliCwd = chat.mid;
  selectChat(chat);
  refreshDevRoomTags();
  renderCliPrompt();
  cliAppend("→ " + cliPath() + "  (" + (chat.name || "(名前なし)") + " · " + chat.mid + ")", "cli-ok");
}

function cliTreeCmd() {
  const all = Array.isArray(chats) ? chats : [];
  cliAppend(".", "cli-dir");
  if (!all.length) return cliAppend("└── oc/ (部屋一覧が未読み込み)", "cli-dim");
  cliAppend("└── oc/", "cli-dir");
  const cur = chatMidInput.value.trim();
  const show = all.slice(0, 30);
  show.forEach((c, i) => {
    const last = i === show.length - 1;
    const meta = (Number.isFinite(c.count) ? c.count + "人" : "") + " " + c.mid;
    cliAppendParts([
      "    " + (last ? "└── " : "├── "),
      { t: c.name || "(名前なし)", cls: c.mid === cur ? "cli-cur" : "cli-dir" },
      { t: "  " + meta, cls: "cli-dim" },
    ]);
  });
  if (all.length > show.length) cliAppend("    …ほか " + (all.length - show.length) + " 件", "cli-dim");
}

function cliGrepCmd(pat) {
  const q = String(pat || "").trim();
  if (!q) throw new Error("grep: 検索語を指定してください（例: grep 雑談）");
  const low = q.toLowerCase();
  let hits = 0;
  const cur = chatMidInput.value.trim();
  for (const c of (Array.isArray(chats) ? chats : [])) {
    const name = c.name || "(名前なし)";
    if (name.toLowerCase().includes(low) || c.mid.toLowerCase().includes(low)) {
      cliAppendParts([
        { t: "./oc/" + cliSlug(name), cls: c.mid === cur ? "cli-cur" : "cli-dir" },
        { t: "  " + c.mid, cls: "cli-dim" },
      ]);
      hits++;
    }
  }
  if (metaLast) {
    const items = metaFilteredItems();
    items.forEach((m, i) => {
      const hay = ((m.text || "") + " " + m.metadata.map((kv) => kv.key + "=" + kv.raw).join(" ")).toLowerCase();
      if (!hay.includes(low)) return;
      cliAppendParts([
        { t: "meta#" + (i + 1), cls: "cli-key" },
        ": " + (m.text || "(本文なし)").replace(/\s+/g, " ").slice(0, 70),
      ]);
      hits++;
    });
  }
  if (!hits) cliAppend("grep: " + q + " に一致するものはありません", "cli-dim");
}

function cliEchoText(rest) {
  const mid = chatMidInput.value.trim();
  const vars = { PWD: cliAbsPath(), HOME: "/home/byakuya", USER: "byakuya", HOSTNAME: "linetool", ROOM: mid, SHELL: "/bin/bash", "?": "0" };
  const out = String(rest || "").replace(/\$(\w+|\?)/g, (m, k) => (Object.prototype.hasOwnProperty.call(vars, k) ? vars[k] : m));
  cliAppend(out);
}

function cliManCmd(arg) {
  const a = String(arg || "").trim().toLowerCase();
  if (!a) return cliHelp();
  const hit = CLI_HELP.find(([cmd]) => cmd.toLowerCase().split(/[\s|/]+/).includes(a));
  if (!hit) return cliAppend("man: " + a + " のマニュアルはありません（help で一覧）", "cli-err");
  cliAppend(hit[0] + " — NAME", "cli-key");
  cliAppend("    " + hit[0]);
  cliAppend("    " + hit[1]);
}

function cliWhoami() { cliAppend("byakuya"); }

function cliIdCmd() { cliAppend("uid=1000(byakuya) gid=1000(oc) groups=1000(oc)"); }

function cliUnameCmd(rest) {
  const flags = String(rest || "").trim();
  if (flags.includes("a")) return cliAppend("Linux linetool 6.8.0-byakuya #1 SMP PREEMPT_DYNAMIC x86_64 GNU/Linux");
  cliAppend("Linux");
}

function cliDateCmd() { cliAppend(new Date().toUTCString()); }

function cliUptimeCmd() {
  const min = Math.max(0, Math.floor((Date.now() - cliBootAt) / 60000));
  cliAppend(" " + new Date().toTimeString().slice(0, 8) + " up " + min + " min,  1 user,  load average: 0.00, 0.00, 0.00");
}

function cliPsCmd() {
  cliAppend("  PID TTY          TIME CMD", "cli-dim");
  cliAppend(" 1001 pts/0    00:00:00 bash");
  cliAppend(" 1042 pts/0    00:00:00 node server.mjs");
  cliAppend(" 2087 pts/0    00:00:00 byakuya-cli");
}

function cliWhichCmd(rest) {
  const name = String(rest || "").trim().split(/\s+/)[0];
  if (!name) throw new Error("which: 使い方: which <コマンド>");
  if (CLI_BUILTINS.includes(name)) return cliAppend("/usr/local/bin/" + name, "cli-ok");
  return cliAppend("which: no " + name + " in (/usr/local/bin:/usr/bin:/bin)", "cli-dim");
}

function cliHistoryCmd() {
  if (!cliHistory.length) return cliAppend("履歴はまだありません", "cli-dim");
  cliHistory.forEach((h, i) => cliAppendParts([
    { t: String(i + 1).padStart(4, " "), cls: "cli-dim" },
    "  " + h,
  ]));
}

function cliRooms(query) {
  return cliLsCmd(query || "");
}

async function cliMetaScanCmd(arg) {
  const lim = parseInt(arg, 10);
  const n = Number.isFinite(lim) ? lim : (parseInt($("metaLimit").value, 10) || 50);
  cliAppend("スキャン中…（" + Math.min(Math.max(Math.round(n), 1), 200) + " 件）", "cli-dim");
  const r = await metaScan(n);
  const withMeta = r.messages.filter((m) => m.metadata.length).length;
  cliAppend("scanned=" + r.scanned + " returned=" + r.returned + " withMeta=" + withMeta + " myPid=" + (r.myPid || "(不明)"), "cli-ok");
  const keys = Object.entries(r.keys || {}).map(([k, c]) => k + "×" + c).join(", ");
  cliAppend("keys: " + (keys || "(なし)"), "cli-key");
  if (r.messages.length) cliAppend("meta ls で一覧 / meta cat <番号>（cat <番号> でも可）/ meta load <番号> で送信欄へ", "cli-dim");
}

function cliMetaKeysCmd() {
  if (!metaLast) throw new Error("まだ解析していません。先に meta scan を実行してください");
  const parts = Object.entries(metaLast.keys || {}).sort((a, b) => b[1] - a[1]);
  if (!parts.length) return cliAppend("メタデータ付きの発言はありませんでした", "cli-dim");
  for (const [k, n] of parts) cliAppendParts([{ t: k, cls: "cli-key" }, "  ×" + n]);
}

function cliMetaLsCmd(n) {
  if (!metaLast) throw new Error("まだ解析していません。先に meta scan を実行してください");
  const items = metaFilteredItems();
  if (!items.length) return cliAppend("条件に合う発言がありません", "cli-dim");
  const max = Number.isFinite(n) && n > 0 ? n : 20;
  items.slice(0, max).forEach((m, i) => {
    const keys = m.metadata.map((kv) => kv.key).join(",");
    const who = m.mine ? "自分" : (m.from || "?");
    const body = (m.text || "(本文なし)").replace(/\s+/g, " ").slice(0, 70);
    cliAppend("#" + (i + 1) + " [" + metaTime(m.createdTime) + "] " + who + " CT=" + m.contentType + (keys ? " {" + keys + "}" : "") + " " + body);
  });
  if (items.length > max) cliAppend("…全 " + items.length + " 件中 " + max + " 件を表示（meta ls 50 で多く表示）", "cli-dim");
}

function cliMetaCatCmd(n) {
  if (!metaLast) throw new Error("まだ解析していません。先に meta scan を実行してください");
  const items = metaFilteredItems();
  const m = items[n - 1];
  if (!m) throw new Error("その番号の発言はありません（1〜" + items.length + "）");
  cliAppend("#" + n + " " + metaTime(m.createdTime) + " " + (m.mine ? "自分" : (m.from || "?")) + " CT=" + m.contentType, "cli-key");
  cliAppend("本文: " + (m.text || "(本文なし)"), "cli-ok");
  if (m.threadMid) cliAppend("threadMid: " + m.threadMid, "cli-dim");
  if (!m.metadata.length) return cliAppend("contentMetadata なし", "cli-dim");
  for (const kv of m.metadata) {
    cliAppend(kv.key + " [" + kv.kind + "] len=" + kv.raw.length, "cli-key");
    cliAppend(kv.raw.length > 2000 ? kv.raw.slice(0, 2000) + "…" : kv.raw, "cli-pre");
    if (kv.parsed !== null && kv.parsed !== undefined && kv.kind !== "text") {
      const pretty = typeof kv.parsed === "string" ? kv.parsed : JSON.stringify(kv.parsed, null, 2);
      if (pretty !== kv.raw) cliAppend(pretty, "cli-pre");
    }
    if (kv.key === "MENTION") {
      let mention = kv.parsed;
      if (!mention || typeof mention !== "object") { try { mention = JSON.parse(kv.raw); } catch { mention = null; } }
      if (mention && Array.isArray(mention.MENTIONEES)) {
        for (const me of mention.MENTIONEES) {
          const S = Number(me?.S), E = Number(me?.E);
          const label = Number.isInteger(S) && Number.isInteger(E) && S >= 0 && E >= S ? "「" + m.text.slice(S, E) + "」" : "(範囲不明)";
          const who = me?.M !== undefined && me?.M !== null && me.M !== "" ? "M=" + me.M : "M=なし（全員）";
          cliAppend("  @ " + label + " S=" + (me?.S ?? "") + " E=" + (me?.E ?? "") + " " + who + " A=" + (me?.A ?? "0"), "cli-ok");
        }
        if (!mention.MENTIONEES.length) cliAppend("  MENTIONEES は空です", "cli-dim");
      }
    }
  }
  cliAppend("meta load " + n + " でこの内容を送信欄へ読み込めます", "cli-dim");
}

function cliPrintMetaEcho(sentMeta, r) {
  if (!r.echo) {
    cliAppend("echo: 保存後の内容は拾えませんでした", "cli-dim");
    return;
  }
  const d = r.diff || metaDiffObjects(sentMeta, r.echo.metadata);
  cliAppend("echo: contentMetadata " + r.echo.metadata.length + " キー（生存 " + d.survived.length + " / 消えた " + d.dropped.length + " / 追加 " + d.added.length + " / 変更 " + d.changed.length + "）", "cli-dim");
  if (d.dropped.length) cliAppend("  消えた: " + d.dropped.join(", "), "cli-err");
  if (d.added.length) cliAppend("  足された: " + d.added.join(", "), "cli-key");
  for (const c of d.changed) cliAppend("  値が変わった: " + c.key + " " + metaClip(c.before, 80) + " → " + metaClip(c.after, 80), "cli-key");
  for (const kv of r.echo.metadata) cliAppend("  " + kv.key + " [" + kv.kind + "] " + metaClip(kv.raw, 200), "cli-pre");
}

async function cliMetaSend(rest) {
  if (!rest.trim()) {
    const chatMid = metaRequireMid();
    const ed = metaCollectEditor();
    cliAppend("送信欄の内容で送信中…", "cli-dim");
    const r = await metaSend(chatMid, ed.text, ed.metadata);
    cliAppend("送信しました: " + (ed.text || "(本文なし)"), "cli-ok");
    cliPrintMetaEcho(ed.metadata, r);
    return;
  }
  let text = rest;
  let dataRaw = "";
  const m = rest.match(/\s--(?:data|meta|m)\s+/);
  if (m) {
    text = rest.slice(0, m.index);
    dataRaw = rest.slice(m.index + m[0].length).trim();
  }
  text = text.trim();
  if (text.length >= 2 && ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'")))) text = text.slice(1, -1);
  let metadata = {};
  if (dataRaw) {
    let parsed = null;
    try { parsed = JSON.parse(dataRaw); } catch { parsed = null; }
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      metadata = parsed;
    } else {
      let s = dataRaw;
      while (s.trim()) {
        const [tok, next] = cliShift(s);
        if (!tok) break;
        s = next;
        const eq = tok.indexOf("=");
        if (eq <= 0) throw new Error("--data は JSON か KEY=値 の形にしてください: " + tok);
        const k = tok.slice(0, eq);
        const v = tok.slice(eq + 1);
        try {
          const p = JSON.parse(v);
          metadata[k] = typeof p === "string" ? p : JSON.stringify(p);
        } catch {
          metadata[k] = v;
        }
      }
    }
  }
  if (!text && !Object.keys(metadata).length) throw new Error("本文か --data を指定してください");
  const chatMid = metaRequireMid();
  cliAppend("送信中…", "cli-dim");
  const r = await metaSend(chatMid, text, metadata);
  cliAppend("送信しました: " + (text || "(本文なし)") + (Object.keys(metadata).length ? "  meta=" + Object.keys(metadata).join(",") : ""), "cli-ok");
  cliPrintMetaEcho(metadata, r);
}

function cliMetaStatsText(messages) {
  const stats = metaComputeStats(messages);
  const keys = Object.values(stats.keys).sort((a, b) => b.count - a.count);
  if (!keys.length) { cliAppend("メタデータ付きの発言はありません", "cli-dim"); return stats; }
  cliAppend("KEY".padEnd(18) + "COUNT  SENDERS        CT        LEN        TOP", "cli-dim");
  for (const st of keys) {
    const top = st.top.map((t) => "×" + t.count + " " + metaClip(t.value, 36)).join(" / ");
    cliAppendParts([
      { t: String(st.key).slice(0, 17).padEnd(18), cls: "cli-key" },
      { t: String(st.count).padEnd(7), cls: "cli-ok" },
      String(st.senders.slice(0, 2).join(",") + (st.senders.length > 2 ? "…" : "")).padEnd(15).slice(0, 15) + " ",
      st.contentTypes.join(",").padEnd(9).slice(0, 9) + " ",
      (st.minLen === st.maxLen ? String(st.minLen) : st.minLen + "-" + st.maxLen).padEnd(10) + " ",
      top,
    ]);
  }
  const mt = stats.mention;
  if (mt.entries) {
    cliAppend("MENTION: entries=" + mt.entries + " @All=" + mt.allFlag + " (" + mt.allRate + "%) invisible=" + mt.invisible + " dupPid=" + mt.dupPid + " outOfRange=" + mt.outOfRange + " S>E=" + mt.sGtE + " splitSurrogate=" + mt.splitSurrogate + " uniquePids=" + mt.uniquePids, "cli-dim");
  }
  if (stats.unknown.length) cliAppend("未知名キー: " + stats.unknown.map((u) => u.key + "×" + u.count).join(", "), "cli-dim");
  return stats;
}

function cliMetaStatCmd() {
  if (!metaLast) throw new Error("まだ解析していません。先に meta scan を実行してください");
  const items = metaFilteredItems().slice().reverse();
  cliMetaStatsText(items);
}

function cliMetaGrepCmd(pat) {
  if (!metaLast) throw new Error("まだ解析していません。先に meta scan を実行してください");
  const q = String(pat || "").trim().toLowerCase();
  if (!q) throw new Error("meta grep: 検索語を指定してください（例: meta grep POLL）");
  const items = metaFilteredItems();
  let hits = 0;
  items.forEach((m, i) => {
    const matchedMeta = [];
    for (const kv of m.metadata) {
      let p = "";
      if (kv.parsed !== null && kv.parsed !== undefined) p = typeof kv.parsed === "string" ? kv.parsed : JSON.stringify(kv.parsed);
      const hay = (kv.key + " " + kv.raw + " " + p).toLowerCase();
      if (hay.includes(q)) matchedMeta.push(kv.key + "[" + kv.kind + "]=" + metaClip(kv.raw, 60));
    }
    const textHit = (m.text || "").toLowerCase().includes(q);
    if (!matchedMeta.length && !textHit) return;
    hits++;
    cliAppendParts([
      { t: "#" + (i + 1), cls: "cli-key" },
      " " + (m.mine ? "自分" : (m.from || "?")) + " CT=" + m.contentType + " " + (textHit ? "[本文] " : "") + metaClip((m.text || "(本文なし)").replace(/\s+/g, " "), 50),
    ]);
    for (const line of matchedMeta) cliAppend("    " + line, "cli-pre");
  });
  if (!hits) cliAppend("meta grep: " + q + " に一致する発言はありません", "cli-dim");
  else cliAppend(hits + " 件ヒット（" + items.length + " 件中）", "cli-dim");
}

function cliMetaDiffCmd(arg) {
  let before = null, afterMeta = null, label = "";
  if (arg && String(arg).trim()) {
    const n = parseInt(arg, 10);
    if (!Number.isFinite(n) || n < 1) throw new Error("使い方: meta diff <番号>（番号は meta ls のもの）");
    if (!metaLast) throw new Error("まだ解析していません。先に meta scan を実行してください");
    const items = metaFilteredItems();
    const m = items[n - 1];
    if (!m) throw new Error("その番号の発言はありません（1〜" + items.length + "）");
    const raw = $("metaSendJson").value.trim();
    let editorObj = {};
    if (raw) { try { editorObj = JSON.parse(raw); } catch { throw new Error("送信欄のメタデータ JSON が読めません"); } }
    before = editorObj;
    afterMeta = m.metadata;
    label = "送信欄 vs #" + n;
  } else {
    if (!metaLastDiff) throw new Error("比較できる echo がありません。先に send するか、meta diff <番号> で発言と比べてください");
    cliAppend("最後の echo 差分:", "cli-dim");
    const d = metaLastDiff;
    if (d.survived.length) cliAppend("  そのまま: " + d.survived.join(", "), "cli-ok");
    if (d.dropped.length) cliAppend("  消えた: " + d.dropped.join(", "), "cli-err");
    if (d.added.length) cliAppend("  足された: " + d.added.join(", "), "cli-key");
    for (const c of d.changed) cliAppend("  値が変わった: " + c.key + " " + metaClip(c.before, 80) + " → " + metaClip(c.after, 80), "cli-key");
    return;
  }
  const diff = metaDiffObjects(before, afterMeta);
  cliAppend(label + ": 送信欄 " + diff.beforeCount + " キー vs 発言 " + diff.afterCount + " キー", "cli-dim");
  if (diff.survived.length) cliAppend("  そのまま: " + diff.survived.join(", "), "cli-ok");
  if (diff.dropped.length) cliAppend("  発言に無い（消えた）: " + diff.dropped.join(", "), "cli-err");
  if (diff.added.length) cliAppend("  発言だけにある（足された）: " + diff.added.join(", "), "cli-key");
  for (const c of diff.changed) cliAppend("  値が変わった: " + c.key + " " + metaClip(c.before, 80) + " → " + metaClip(c.after, 80), "cli-key");
  if (!diff.dropped.length && !diff.added.length && !diff.changed.length) cliAppend("  キーも値も完全一致", "cli-ok");
}

function cliMetaWatchStop(silent) {
  if (cliWatchTimer) {
    clearInterval(cliWatchTimer);
    cliWatchTimer = null;
    if (!silent) cliAppend("meta watch を停止しました", "cli-dim");
  } else if (!silent) {
    cliAppend("meta watch は動いていません", "cli-dim");
  }
}

function cliMetaWatchCmd(arg) {
  const a = String(arg || "").trim().toLowerCase();
  if (a === "stop" || a === "off") return cliMetaWatchStop(false);
  if (!metaLast) throw new Error("まだ解析していません。先に meta scan を実行してください");
  const sec = Math.min(60, Math.max(1, parseInt(a, 10) || 5));
  cliMetaWatchStop(true);
  let busy = false;
  cliAppend("meta watch: " + sec + " 秒ごとに新着を確認します（停止: meta watch stop）", "cli-dim");
  cliWatchTimer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const beforeIds = new Set((metaLast && metaLast.messages ? metaLast.messages : []).map((m) => m.id));
      const r = await metaScan(parseInt($("metaLimit").value, 10) || 50);
      const fresh = (r.messages || []).filter((m) => !beforeIds.has(m.id));
      const stamp = new Date().toTimeString().slice(0, 8);
      if (!fresh.length) {
        cliAppend("[" + stamp + "] 新着なし (scanned=" + r.scanned + " total=" + r.messages.length + ")", "cli-dim");
        return;
      }
      for (const m of fresh.slice(-10)) {
        const keys = m.metadata.map((kv) => kv.key + "[" + kv.kind + "]").join(", ");
        cliAppend("[" + stamp + "] " + (m.mine ? "自分" : (m.from || "?")) + " CT=" + m.contentType + (keys ? " {" + keys + "}" : "") + " " + (m.text || "(本文なし)").replace(/\s+/g, " ").slice(0, 60), "cli-ok");
        for (const kv of m.metadata) cliAppend("    " + kv.key + " = " + metaClip(kv.raw, 120), "cli-pre");
      }
      if (fresh.length > 10) cliAppend("…ほか " + (fresh.length - 10) + " 件", "cli-dim");
    } catch (err) {
      cliAppend("[watch] " + (err && err.message ? err.message : err), "cli-err");
    } finally {
      busy = false;
    }
  }, sec * 1000);
}

async function cliMetaProbeCmd(arg) {
  const kind = String(arg || "").trim().toLowerCase();
  const k = !kind || kind === "keys" || kind === "default" ? "probe" : (kind === "boundary" || kind === "edge" ? "boundary" : (kind === "mention" || kind === "mpatt" ? "mention" : ""));
  if (!k) throw new Error("使い方: meta probe [boundary|mention]");
  const spec = metaBuildProbeBatch(k);
  cliAppend(spec.label + " を " + spec.batch.length + " 件送信中…", "cli-dim");
  const r = await metaRunProbeBatch(k);
  for (const item of r.results) {
    if (item.error) { cliAppend("[拒否] " + item.label + ": " + item.error, "cli-err"); continue; }
    const d = item.diff || metaDiffObjects(item.metadata, item.echo ? item.echo.metadata : null);
    const bits = [];
    if (!item.echo) bits.push("echoなし");
    else {
      bits.push("生存=" + d.survived.length, "消えた=" + d.dropped.length, "追加=" + d.added.length, "変更=" + d.changed.length);
    }
    cliAppendParts([{ t: "[OK] " + item.label + ": ", cls: "cli-ok" }, bits.join(" ")]);
    if (d.dropped.length) cliAppend("    消えた: " + d.dropped.join(", "), "cli-err");
    if (d.added.length) cliAppend("    足された: " + d.added.join(", "), "cli-key");
    for (const c of d.changed || []) cliAppend("    変更: " + c.key + " " + metaClip(c.before, 70) + " → " + metaClip(c.after, 70), "cli-key");
  }
}

function cliMetaTplCmd(rest) {
  const t = String(rest || "").trim();
  const [sub, ...more] = t.split(/\s+/);
  const s = (sub || "").toLowerCase();
  const name = more.join(" ").trim();
  if (s === "all" || s === "@all") { $("metaTplAllBtn").click(); cliAppend("テンプレを送信欄へ適用: all", "cli-ok"); return; }
  if (s === "zero" || s === "invisible" || s === "不可視") { $("metaTplZeroBtn").click(); cliAppend("テンプレを送信欄へ適用: zero", "cli-ok"); return; }
  if (s === "direct" || s === "all-direct" || s === "alldirect" || s === "allfree" || s === "全員直@" || s === "直@") {
    return metaApplyDirectAll().then((r) => {
      if (r.mode === "ghost") cliAppend("メンバー一覧を取れなかったので $$ALL ゴーストを入れました（権限不要）", "cli-ok");
      else cliAppend("全員直@（A=1 不使用）: " + r.mentioned + " 人" + (r.skipped ? "（500字上限で " + r.skipped + " 人省略）" : "") + " → 送信欄へ反映", "cli-ok");
    });
  }
  if (s === "clear" || s === "") { $("metaTplClearBtn").click(); cliAppend("テンプレを送信欄へ適用: clear", "cli-ok"); return; }
  if (s === "save") {
    const n = metaTplSave(name || $("metaTplName").value);
    cliAppend("テンプレを保存しました: " + n, "cli-ok");
    return;
  }
  if (s === "use" || s === "load" || s === "apply") {
    const n = metaTplApply(name);
    cliAppend("テンプレを読み込みました: " + n, "cli-ok");
    return;
  }
  if (s === "del" || s === "rm" || s === "delete") {
    const n = metaTplDelete(name);
    cliAppend("テンプレを削除しました: " + n, "cli-ok");
    return;
  }
  if (s === "ls" || s === "list") {
    const all = metaTplAll();
    const names = Object.keys(all).sort();
    if (!names.length) return cliAppend("保存したテンプレはまだありません（meta tpl save <名前>）", "cli-dim");
    for (const n of names) {
      const t0 = all[n];
      cliAppendParts([{ t: n, cls: "cli-key" }, "  本文: " + metaClip(t0.text || "(なし)", 40) + "  JSON: " + metaClip((t0.json || "").replace(/\s+/g, " "), 60)]);
    }
    return;
  }
  if (s === "show" || s === "cat") {
    const all = metaTplAll();
    if (!Object.prototype.hasOwnProperty.call(all, name)) throw new Error("その名前のテンプレはありません: " + name);
    cliAppend("本文: " + (all[name].text || "(なし)"), "cli-ok");
    cliAppend(all[name].json || "(メタデータなし)", "cli-pre");
    return;
  }
  throw new Error("使い方: meta tpl all|zero|direct|clear|save <名>|use <名>|ls|del <名>");
}

async function cliEnsureMembers() {
  const chatMid = metaRequireMid();
  if (!memLast || memLast.chatMid !== chatMid) await memLoad(true);
  return memLast;
}

function cliMembersSorted() {
  return (memLast ? memLast.members.slice() : []).sort((a, b) => (a.role - b.role) || ((b.joinedAt || 0) - (a.joinedAt || 0)) || a.name.localeCompare(b.name, "ja"));
}

async function cliMembersCmd(arg) {
  await cliEnsureMembers();
  const base = cliMembersSorted();
  const q = String(arg || "").trim().toLowerCase();
  const list = base.filter((m) => !q || (m.name || "").toLowerCase().includes(q) || String(m.pid).toLowerCase().includes(q) || memRoleLabel(m.role).includes(q));
  if (!list.length) return cliAppend("該当するメンバーがいません", "cli-dim");
  cliAppend(`メンバー ${list.length} / ${base.length} 人  （番号·権限·名前·参加日·PID）`, "cli-dim");
  list.forEach((m, i) => {
    cliAppendParts([
      { t: String(i + 1).padStart(3) + " ", cls: "cli-dim" },
      { t: (m.iconUrl ? "🖼" : "▫") + " ", cls: "" },
      { t: memRoleLabel(m.role), cls: m.role === 1 ? "cli-ok" : (m.role === 2 ? "cli-key" : "cli-dim") },
      { t: "  " + (m.name || "(名前なし)") + (m.me ? " (自分)" : ""), cls: "cli-ok" },
      { t: "  " + (m.joinedAt ? memFmtDate(m.joinedAt) + " (" + memDays(m.joinedAt) + ")" : "参加日不明"), cls: "cli-dim" },
      { t: "  " + m.pid, cls: "cli-dim" },
    ]);
  });
  cliAppend("member <番号|名前|pid> で詳細（アイコンURL・生データ）", "cli-dim");
}

async function cliMemberCmd(arg) {
  await cliEnsureMembers();
  const base = cliMembersSorted();
  const a = String(arg || "").trim();
  if (!a) throw new Error("使い方: member <番号|名前|pid>");
  const n = parseInt(a, 10);
  let m = Number.isFinite(n) && String(n) === a ? base[n - 1] : null;
  if (!m) m = base.find((x) => x.pid === a) || base.find((x) => x.name === a) || null;
  if (!m) m = base.find((x) => (x.name || "").toLowerCase().includes(a.toLowerCase())) || null;
  if (!m) throw new Error("そのメンバーはいません（members で番号を確認）");
  cliAppend("名前    : " + m.name + (m.me ? " (自分)" : ""), "cli-ok");
  cliAppend("権限    : " + memRoleLabel(m.role) + " (role=" + m.role + ")");
  cliAppend("PID     : " + m.pid);
  cliAppend("参加日  : " + (m.joinedAt ? memFmtDate(m.joinedAt) + " (" + memDays(m.joinedAt) + ")" : "取得できませんでした"), "cli-dim");
  cliAppend("状態    : " + memStateLabel(m.state) + (m.state === null ? "" : " (state=" + m.state + ")"), "cli-dim");
  cliAppend("アイコン: " + (m.iconUrl || "なし"), m.iconUrl ? "cli-key" : "cli-dim");
  try {
    const r = await api("/api/memberlab/member?chatMid=" + encodeURIComponent(memLast.chatMid) + "&pid=" + encodeURIComponent(m.pid));
    cliAppend("生データ項目: " + Object.keys(r.raw || {}).join(", "), "cli-dim");
    cliAppend(JSON.stringify(r.raw, null, 2), "cli-pre");
  } catch (err) {
    cliAppend("生データは取得できませんでした: " + err.message, "cli-err");
  }
}

function cliAdsCmd(sub, rest) {
  const s = String(sub || "").toLowerCase();
  const all = adEveryAd();
  const off = adOffSet();
  if (s === "on" || s === "off") {
    const key = String(rest || "").trim();
    if (!key) throw new Error("使い方: ads " + s + " <番号|id>（ads で一覧）");
    const hit = all.find((a, i) => a.id === key || String(i + 1) === key);
    if (!hit) throw new Error("ads " + s + ": その広告はありません（ads で一覧）");
    if (s === "off") off.add(hit.id); else off.delete(hit.id);
    adWriteJson(localStorage, AD_OFF_KEY, [...off]);
    adRenderAll();
    return cliAppend("ad " + hit.id + ": " + (s === "off" ? "OFF" : "ON"), s === "off" ? "cli-err" : "cli-ok");
  }
  const stats = adStatsMap();
  if (!all.length) return cliAppend("広告はありません（ads.json か広告枠Room で追加できます）", "cli-dim");
  cliAppend("広告一覧（ads on|off <番号> で切替）", "cli-dim");
  all.forEach((a, i) => {
    const st = stats[a.id] || {};
    const on = a.active && !off.has(a.id);
    cliAppend(
      "  " + String(i + 1).padStart(2) + " [" + (on ? "ON " : "OFF") + "] " + a.id + "  " + a.title +
      "  (" + adSlotsText(a.slots) + ")  imp=" + Number(st.imp || 0) + " click=" + Number(st.click || 0),
      on ? "cli-ok" : "cli-dim"
    );
  });
}

async function cliExec(line) {
  const raw = line.trim();
  if (!raw) return;
  const [cmdRaw, rest] = cliShift(raw);
  const cmd = cmdRaw.toLowerCase();
  if (cmd === "help" || cmd === "?" || cmd === "--help" || cmd === "-h") return cliHelp();
  if (cmd === "man") return cliManCmd(rest);
  if (cmd === "clear" || cmd === "cls") { $("cliOut").replaceChildren(); return; }
  if (cmd === "pwd") return cliAppend(cliAbsPath());
  if (cmd === "ls" || cmd === "rooms" || cmd === "ll" || cmd === "dir") {
    return cliLsCmd(cmd === "ll" ? ("-l " + rest) : rest);
  }
  if (cmd === "cd" || cmd === "use") return cliUse(rest);
  if (cmd === "tree") return cliTreeCmd();
  if (cmd === "grep") return cliGrepCmd(rest);
  if (cmd === "echo") return cliEchoText(rest);
  if (cmd === "history") return cliHistoryCmd();
  if (cmd === "whoami") return cliWhoami();
  if (cmd === "id") return cliIdCmd();
  if (cmd === "hostname") return cliAppend("linetool");
  if (cmd === "uname") return cliUnameCmd(rest);
  if (cmd === "date") return cliDateCmd();
  if (cmd === "uptime") return cliUptimeCmd();
  if (cmd === "ps" || cmd === "top") return cliPsCmd();
  if (cmd === "which") return cliWhichCmd(rest);
  if (cmd === "sudo") return cliAppend("byakuya is not in the sudoers file.  This incident will be reported.", "cli-err");
  if (cmd === "exit" || cmd === "logout") {
    cliAppend("logout");
    if (typeof goBackFromPanel === "function") goBackFromPanel();
    return;
  }
  if (cmd === "status") {
    const mid = chatMidInput.value.trim();
    const hit = chats.find((c) => c.mid === mid);
    cliAppend("部屋      : " + (isChatMid(mid) ? (hit ? hit.name : "(手入力)") + "  " + mid : "未選択"), "cli-ok");
    cliAppend("パス      : " + cliAbsPath(), "cli-dim");
    cliAppend("ログイン  : " + ((statusText && statusText.textContent) || "—"), "cli-dim");
    cliAppend("プラン    : " + ((PLANS[plan.kind] && PLANS[plan.kind][2]) || plan.kind), "cli-dim");
    cliAppend("メタ解析  : " + (metaLast ? "scanned=" + metaLast.scanned + " returned=" + metaLast.returned + " keys=" + Object.keys(metaLast.keys || {}).length : "未スキャン"), "cli-dim");
    return;
  }
  if (cmd === "members" || cmd === "users") return cliMembersCmd(rest);
  if (cmd === "member") return cliMemberCmd(rest);
  if (cmd === "ads") {
    const [sub2, rest3] = cliShift(rest);
    return cliAdsCmd(sub2, rest3);
  }
  if (cmd === "scan") { const [arg] = cliShift(rest); return cliMetaScanCmd(arg); }
  if (cmd === "send") return cliMetaSend(rest);
  if (cmd === "cat") {
    const [arg] = cliShift(rest);
    const n = parseInt(arg, 10);
    if (!Number.isFinite(n) || n < 1) throw new Error("cat: 使い方: cat <番号>（meta cat <番号> の短縮・番号は meta ls のもの）");
    return cliMetaCatCmd(n);
  }
  if (cmd === "meta") {
    const [sub, rest2] = cliShift(rest);
    const s = sub.toLowerCase();
    if (s === "scan") { const [arg] = cliShift(rest2); return cliMetaScanCmd(arg); }
    if (s === "keys") return cliMetaKeysCmd();
    if (s === "ls") { const [arg] = cliShift(rest2); return cliMetaLsCmd(parseInt(arg, 10)); }
    if (s === "cat" || s === "show") {
      const [arg] = cliShift(rest2);
      const n = parseInt(arg, 10);
      if (!Number.isFinite(n) || n < 1) throw new Error("使い方: meta cat <番号>（1 = 最新）");
      return cliMetaCatCmd(n);
    }
    if (s === "load" || s === "use") {
      const [arg] = cliShift(rest2);
      const n = parseInt(arg, 10);
      if (!metaLast) throw new Error("まだ解析していません。先に meta scan を実行してください");
      const items = metaFilteredItems();
      const m = items[n - 1];
      if (!m) throw new Error("その番号の発言はありません（1〜" + items.length + "）");
      metaLoadToEditor(m);
      cliAppend("送信欄へ読み込みました: #" + n + " " + (m.text || "(本文なし)").slice(0, 60), "cli-ok");
      return;
    }
    if (s === "send") return cliMetaSend(rest2);
    if (s === "tpl") return cliMetaTplCmd(rest2);
    if (s === "stat" || s === "stats") return cliMetaStatCmd();
    if (s === "grep") return cliMetaGrepCmd(rest2);
    if (s === "diff") return cliMetaDiffCmd(rest2);
    if (s === "watch") return cliMetaWatchCmd(rest2);
    if (s === "probe" || s === "test") return cliMetaProbeCmd(rest2);
    if (s === "unknown" || s === "unknowns") {
      if (!metaLast) throw new Error("まだ解析していません。先に meta scan を実行してください");
      const stats = metaComputeStats(metaFilteredItems().slice().reverse());
      if (!stats.unknown.length) return cliAppend("MENTION 以外のキーはありません", "cli-dim");
      for (const u of stats.unknown) {
        cliAppendParts([{ t: u.key, cls: "cli-key" }, "  ×" + u.count]);
        for (const smp of u.samples) cliAppend("    " + metaClip(smp, 140), "cli-pre");
      }
      return;
    }
    if (s === "snap" || s === "snapshot") {
      const mid = chatMidInput.value.trim();
      const sn = isChatMid(mid) ? loadMetaSnap(mid) : null;
      if (!sn) return cliAppend("この部屋のスナップショットはまだありません", "cli-dim");
      cliAppend("at=" + new Date(sn.at).toUTCString() + " messages=" + (sn.messages ? sn.messages.length : 0) + " syncToken=" + (sn.syncToken ? "あり" : "なし"), "cli-ok");
      cliAppend("keys: " + Object.entries(sn.keys || {}).map(([k, v]) => k + "×" + v).join(", "), "cli-key");
      return;
    }
    throw new Error("meta のサブコマンドが違います: " + (sub || "(なし)") + "（help で一覧）");
  }
  throw new Error("bash: " + cmdRaw + ": コマンドが見つかりません（help で一覧）");
}

async function cliSubmitLine(line) {
  let raw = String(line || "").trim();
  if (!raw || cliRunning) return;
  if (raw.startsWith("!")) {
    const last = cliHistory[cliHistory.length - 1];
    if ((raw === "!!" || raw === "!") && last) raw = last;
    else if (/^!-?\d+$/.test(raw)) {
      const m = raw.match(/^!(-?\d+)$/);
      const idx = Number(m[1]);
      const pick = idx < 0 ? cliHistory[cliHistory.length + idx] : cliHistory[idx - 1];
      if (pick) raw = pick;
    }
  }
  cliEchoCmd(raw);
  cliHistory = [...cliHistory.filter((x) => x !== raw), raw].slice(-100);
  cliHistPos = cliHistory.length;
  try { localStorage.setItem(CLI_HISTORY_KEY, JSON.stringify(cliHistory)); } catch {}
  cliRunning = true;
  const btn = $("cliRunBtn");
  if (btn) btn.disabled = true;
  try {
    await cliExec(raw);
  } catch (err) {
    cliAppend(String(err && err.message ? err.message : err), "cli-err");
  } finally {
    cliRunning = false;
    if (btn) btn.disabled = false;
  }
}

function openCliPanel() {
  refreshDevRoomTags();
  if (!cliBannerShown) {
    cliBannerShown = true;
    cliAppend("Byakuya Tool CLI — Linux linetool 6.8.0-byakuya x86_64", "cli-os");
    cliAppend("Last login: " + new Date().toUTCString() + " on pts/0", "cli-dim");
    cliAppend("help でコマンド一覧。例: ls → cd 1 → meta scan 50 → meta ls → cat 1", "cli-dim");
    cliAppend("");
  }
  renderCliPrompt();
  setTimeout(() => { const el = $("cliInput"); if (el) el.focus(); }, 0);
}

$("cliForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (cliRunning) return;
  const input = $("cliInput");
  const line = input.value;
  input.value = "";
  await cliSubmitLine(line);
});
$("cliHelpBtn").addEventListener("click", () => {
  if (!cliRunning) cliHelp();
  $("cliInput").focus();
});
$("cliClearBtn").addEventListener("click", () => {
  $("cliOut").replaceChildren();
  $("cliInput").focus();
});
$("cliOut").addEventListener("click", () => {
  const sel = typeof window.getSelection === "function" ? String(window.getSelection() || "") : "";
  if (!sel.trim()) $("cliInput").focus();
});
$("cliInput").addEventListener("keydown", (e) => {
  const input = $("cliInput");
  if (e.ctrlKey && (e.key === "l" || e.key === "L")) {
    e.preventDefault();
    $("cliOut").replaceChildren();
    return;
  }
  if (e.ctrlKey && (e.key === "c" || e.key === "C")) {
    e.preventDefault();
    cliAppend((input.value || "") + "^C", "cli-dim");
    input.value = "";
    return;
  }
  if (e.ctrlKey && (e.key === "u" || e.key === "U")) {
    e.preventDefault();
    input.value = "";
    return;
  }
  if (e.key === "ArrowUp") {
    if (!cliHistory.length) return;
    e.preventDefault();
    cliHistPos = Math.max(0, cliHistPos - 1);
    input.value = cliHistory[cliHistPos] || "";
  } else if (e.key === "ArrowDown") {
    if (!cliHistory.length) return;
    e.preventDefault();
    cliHistPos = Math.min(cliHistory.length, cliHistPos + 1);
    input.value = cliHistory[cliHistPos] || "";
  } else if (e.key === "Tab") {
    const full = input.value;
    const m = full.match(/^(cd|use)\s+(.*)$/i);
    if (m) {
      e.preventDefault();
      const part = m[2].trim().toLowerCase();
      const pool = cliLastRooms && cliLastRooms.length ? cliLastRooms : chats;
      const hits = pool.filter((c) => (c.name || "").toLowerCase().startsWith(part) || c.mid.toLowerCase().startsWith(part));
      if (hits.length === 1) input.value = m[1] + " " + (hits[0].name || hits[0].mid) + " ";
      else if (hits.length > 1) cliAppend("  " + hits.slice(0, 8).map((c) => c.name || c.mid).join("  "), "cli-dim");
      return;
    }
    const v = full.trim().toLowerCase();
    if (!v) return;
    const cand = ["help", "status", "ls", "ls -l", "cd ", "use ", "pwd", "tree", "grep ", "scan", "send ", "clear", "history", "man ", "cat ", "echo ", "whoami", "id", "hostname", "uname -a", "date", "uptime", "ps", "which ", "sudo ", "exit", "meta scan", "meta keys", "meta ls", "meta cat", "meta load", "meta send", "meta tpl all", "meta tpl zero", "meta tpl direct", "meta tpl clear", "meta tpl save ", "meta tpl use ", "meta tpl ls", "meta tpl del ", "meta stat", "meta grep ", "meta diff ", "meta watch ", "meta watch stop", "meta probe", "meta probe boundary", "meta probe mention", "meta unknown", "meta snap", "members ", "member ", "ads", "ads on ", "ads off "].filter((c) => c.startsWith(v));
    if (cand.length === 1) {
      e.preventDefault();
      input.value = cand[0].endsWith(" ") ? cand[0] : cand[0] + " ";
    } else if (cand.length > 1) {
      e.preventDefault();
      let pre = cand[0];
      for (const c of cand) while (!c.startsWith(pre)) pre = pre.slice(0, -1);
      input.value = pre;
    }
  }
});

// ---------- ノート検索 ----------
let noteCursor = "";
let noteRoomMid = "";
const noteSearchMsgEl = $("noteSearchMsg") || $("noteMsg");

function fillNoteRooms() {
  const keep = $("noteRoom").value;
  $("noteRoom").replaceChildren();
  for (const c of chats) {
    const opt = document.createElement("option");
    opt.value = c.mid;
    opt.textContent = c.name || "（名前なし）";
    $("noteRoom").appendChild(opt);
  }
  if (keep && chats.some((c) => c.mid === keep)) $("noteRoom").value = keep;
}

async function loadNotes(more) {
  const mid = $("noteRoom").value;
  if (!mid) return setMsg(noteSearchMsgEl, "先に参加中のチャットを読み込んでください", "err");
  if (!more || mid !== noteRoomMid) {
    noteCursor = "";
    noteRoomMid = mid;
    $("noteList").replaceChildren();
  }
  $("noteRoomId").textContent = mid;
  setMsg(noteSearchMsgEl, "読み込んでいます…");
  api(`/api/notes/count?mid=${encodeURIComponent(mid)}`)
    .then((c) => { $("noteTotal").textContent = `この部屋のノート：全 ${c.count} 件`; })
    .catch(() => { $("noteTotal").textContent = "この部屋のノート：件数を取れませんでした"; });
  try {
    const r = await api(`/api/notes-list?chatMid=${encodeURIComponent(mid)}&cursor=${encodeURIComponent(noteCursor)}`);
    for (const n of r.notes) {
      const card = document.createElement("div");
      card.className = "find-item";
      const head = document.createElement("div");
      head.className = "note-head";
      const idLabel = document.createElement("span");
      idLabel.className = "note-label";
      idLabel.textContent = "投稿 ID";
      const idCode = document.createElement("code");
      idCode.className = "note-code";
      idCode.textContent = n.postId;
      const copyBtn = document.createElement("button");
      copyBtn.className = "btn ghost small";
      copyBtn.type = "button";
      copyBtn.textContent = "コピー";
      copyBtn.addEventListener("click", () => copyText(n.postId, "投稿 ID をコピーしました"));
      head.append(idLabel, idCode, copyBtn);
      const body = document.createElement("p");
      body.className = "find-desc";
      body.textContent = n.text || "（内容なし）";
      card.append(head, body);
      if (n.createdTime) {
        const t = document.createElement("span");
        t.className = "find-meta";
        t.textContent = n.createdTime;
        card.append(t);
      }
      $("noteList").appendChild(card);
    }
    noteCursor = r.next || "";
    $("noteMoreBtn").classList.toggle("hidden", !noteCursor);
    const total = $("noteList").children.length;
    setMsg(noteSearchMsgEl, total ? `${total} 件表示しています` : "ノートはありません", total ? "ok" : "");
  } catch (err) {
    setMsg(noteSearchMsgEl, err.message, "err");
  }
}

async function copyText(text, doneMsg) {
  try {
    await navigator.clipboard.writeText(text);
    setMsg(noteSearchMsgEl, doneMsg, "ok");
  } catch {
    setMsg(noteSearchMsgEl, "コピーできませんでした。文字を選んでコピーしてください", "err");
  }
}
$("noteCopyRoomBtn").addEventListener("click", () => {
  const id = $("noteRoomId").textContent;
  if (!id || id === "—") return setMsg(noteSearchMsgEl, "先にチャットを読み込んでください", "err");
  copyText(id, "部屋 ID をコピーしました");
});
$("noteFilter").addEventListener("input", (e) => {
  const q = e.target.value.trim().toLowerCase();
  let shown = 0;
  for (const card of $("noteList").children) {
    const match = !q || card.textContent.toLowerCase().includes(q);
    card.classList.toggle("hidden", !match);
    if (match) shown++;
  }
  setMsg(noteSearchMsgEl, q ? `${shown} 件が一致（読み込んだ分だけ）` : "", "");
});
$("noteLoadBtn").addEventListener("click", () => loadNotes(false));
$("noteMoreBtn").addEventListener("click", () => loadNotes(true));

// ---------- 左メニュー ----------
const SUPPORT_URL = "https://lin.ee/snl4iWi";
function openNav() {
  $("navDrawer").classList.add("open");
  $("navBackdrop").classList.add("open");
  $("navDrawer").setAttribute("aria-hidden", "false");
  $("navOpen").setAttribute("aria-expanded", "true");
}
function closeNav() {
  $("navDrawer").classList.remove("open");
  $("navBackdrop").classList.remove("open");
  $("navDrawer").setAttribute("aria-hidden", "true");
  $("navOpen").setAttribute("aria-expanded", "false");
}
$("navOpen").addEventListener("click", openNav);
$("navClose").addEventListener("click", closeNav);
$("navBackdrop").addEventListener("click", closeNav);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeNav(); });

document.querySelectorAll("[data-go]").forEach((btn) => {
  btn.addEventListener("click", () => {
    closeNav();
    const name = btn.dataset.go;
    if (!document.querySelector(`.panel[data-panel="${name}"]`)) return;
    openPanel(name);
  });
});
$("navLogout").addEventListener("click", () => { closeNav(); $("logoutBtn").click(); });

if (SUPPORT_URL) {
  const link = $("supportLink");
  link.href = SUPPORT_URL;
  link.hidden = false;
  $("supportNote").hidden = true;
}

$("featureSearch").addEventListener("input", (e) => {
  const q = e.target.value.trim().toLowerCase();
  let shown = 0;
  document.querySelectorAll("#dash .tile").forEach((tile) => {
    const match = !q || tile.textContent.toLowerCase().includes(q);
    tile.classList.toggle("hidden", !match);
    if (match) shown++;
  });
  $("noFeature").classList.toggle("hidden", shown > 0);
});
$("roomSearch").addEventListener("input", (e) => {
  const q = e.target.value.trim().toLowerCase();
  let shown = 0;
  document.querySelectorAll("#roomTiles .tile").forEach((tile) => {
    const match = !q || tile.textContent.toLowerCase().includes(q);
    tile.classList.toggle("hidden", !match);
    if (match) shown++;
  });
  $("noRoom").classList.toggle("hidden", shown > 0);
});

// ---------- Random Mention Attack ----------
const MENTION_MAX_PER_MSG = 20;
const MENTION_MIN_INTERVAL = 0.5;
const MENTION_MAX_INTERVAL = 60;
const mentionCache = new Map();
let mentionStopRequested = false;

function requireMentionTarget() {
  const mid = chatMidInput.value.trim();
  const name = targetName.textContent.trim();
  if (!mid || !isChatMid(mid) || name === "未選択") {
    setMsg($("mentionAttackMsg"), "先に左の「参加中のオープンチャット」から m... の部屋を選んでください", "err");
    $("targetBar").classList.remove("hidden");
    return "";
  }
  return mid;
}

async function ensureMentionMembers(mid, force = false) {
  if (!force && mentionCache.has(mid)) {
    const cached = mentionCache.get(mid);
    $("mentionPoolInfo").textContent = `対象プール: ${cached.length} 人（${targetName.textContent}）`;
    return cached;
  }
  $("mentionPoolInfo").textContent = "メンバーを取得中…";
  const d = await api(`/api/chat-detail?mid=${encodeURIComponent(mid)}`);
  const list = Array.isArray(d.members) ? d.members : [];
  mentionCache.set(mid, list);
  $("mentionPoolInfo").textContent = `対象プール: ${list.length} 人（${d.name || mid}）`;
  return list;
}

function buildMentionChunks(pool, chunkSize) {
  const copy = [...pool];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  const chunks = [];
  for (let i = 0; i < copy.length; i += chunkSize) {
    chunks.push(copy.slice(i, i + chunkSize));
  }
  return chunks;
}

const mentionTextEl = $("mentionText");
const mentionCounterEl = $("mentionCounter");
const URL_RE = /https?:\/\/|\bline\.me\/|\bwww\.\S+\.\S/i;
function hasUrl(text) {
  return URL_RE.test(String(text || ""));
}
function updateMentionUrlWarn() {
  const warn = $("mentionUrlWarn");
  if (warn && mentionTextEl) warn.classList.toggle("hidden", !hasUrl(mentionTextEl.value));
}
if (mentionTextEl && mentionCounterEl) {
  mentionTextEl.addEventListener("input", () => {
    mentionCounterEl.textContent = `${mentionTextEl.value.length} / 400`;
    updateMentionUrlWarn();
  });
}

$("mentionReloadMembersBtn").addEventListener("click", async () => {
  const mid = requireMentionTarget();
  if (!mid) return;
  try {
    await ensureMentionMembers(mid, true);
    setMsg($("mentionAttackMsg"), "メンバー一覧を更新しました", "ok");
  } catch (err) {
    setMsg($("mentionAttackMsg"), err.message, "err");
  }
});

$("mentionStopBtn").addEventListener("click", () => {
  mentionStopRequested = true;
  setMsg($("mentionAttackMsg"), "停止しています…");
});

$("mentionAttackForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const chatMid = requireMentionTarget();
  if (!chatMid) return;
  const text = mentionTextEl ? mentionTextEl.value.trim() : "";

  if (hasUrl(text) && !confirm("本文に URL が含まれています。\nリンクを大量メンションで送ると、LINE のスパム判定でアカウントが制限される恐れがあります（リンクはノート投稿を推奨）。\n\nそれでも送信しますか？")) {
    return;
  }

  let pickCount = parseInt($("mentionPickCount").value, 10);
  if (!Number.isFinite(pickCount) || pickCount < 1) pickCount = 1;
  if (pickCount > MENTION_MAX_PER_MSG) pickCount = MENTION_MAX_PER_MSG;
  $("mentionPickCount").value = pickCount;

  let interval = parseFloat($("mentionBurstInterval").value);
  if (!Number.isFinite(interval)) interval = MIN_INTERVAL;
  if (interval < MENTION_MIN_INTERVAL) interval = MENTION_MIN_INTERVAL;
  if (interval > MENTION_MAX_INTERVAL) interval = MENTION_MAX_INTERVAL;
  interval = Math.round(interval * 10) / 10;
  $("mentionBurstInterval").value = interval;

  const chatName = targetName.textContent;
  const useSignature = $("mentionSignature").checked;
  const coverAll = $("mentionCoverAll")?.checked ?? true;
  const ghostAll = $("mentionGhostAll")?.checked ?? false;

  mentionStopRequested = false;
  $("mentionAttackBtn").disabled = true;
  setMsg($("mentionAttackMsg"), "");

  let pool = [];
  if (!ghostAll) {
    try {
      pool = await ensureMentionMembers(chatMid, false);
    } catch (err) {
      setMsg($("mentionAttackMsg"), err.message, "err");
      $("mentionAttackBtn").disabled = false;
      return;
    }
    if (!pool.length) {
      setMsg($("mentionAttackMsg"), "メンションできるメンバーが見つかりませんでした", "err");
      $("mentionAttackBtn").disabled = false;
      return;
    }
  }

  let queue = ghostAll ? [] : buildMentionChunks(pool, pickCount);
  const neededRounds = queue.length;

  let count = parseInt($("mentionBurstCount").value, 10);
  if (!Number.isFinite(count) || count < 1) count = 1;
  if (coverAll && !ghostAll) {
    count = Math.min(MAX_COUNT, neededRounds);
    $("mentionBurstCount").value = count;
  } else if (count > MAX_COUNT) {
    count = MAX_COUNT;
    $("mentionBurstCount").value = count;
  }

  $("mentionStopBtn").classList.toggle("hidden", count === 1);

  let sent = 0;
  let covered = 0;
  localSends++;
  for (let i = 0; i < count; i++) {
    if (mentionStopRequested) break;
    let targets = [];
    if (ghostAll) {
      setMsg(
        $("mentionAttackMsg"),
        `送信中… ${i + 1} / ${count}（間隔 ${interval}s・$$ALL ゴーストメンション）`
      );
    } else {
      if (!queue.length) {
        queue = buildMentionChunks(pool, pickCount);
        covered = 0;
      }
      targets = queue.shift();
      covered += targets.length;
      setMsg(
        $("mentionAttackMsg"),
        `送信中… ${i + 1} / ${count}（間隔 ${interval}s・今回 ${targets.length} 人 / 全員 ${pool.length} 人中 ${Math.min(covered, pool.length)} 人目）`
      );
    }
    try {
      const r = await api("/api/mention-attack", { chatMid, text, targets, signature: useSignature, ghostAll });
      const names = ghostAll ? "$$ALL (ゴースト)" : targets.map((t) => `@${t.name}`).join(" ");
      addLog(`メンション: ${chatName}`, `${text ? `${text} ` : ""}${names}${r.fallbackPlainText ? " (プレーン)" : ""}`, true);
      sent++;
    } catch (err) {
      addLog(`メンション: ${chatName}`, `${text ? `${text} ` : ""}${ghostAll ? "$$ALL (ゴースト)" : "(メンションのみ)"}`, false, err.message);
      setMsg($("mentionAttackMsg"), err.message, "err");
      showToast(err.message, true);
      break;
    }
    if (i < count - 1 && !mentionStopRequested) await sleep(interval * 1000);
  }
  localSends--;

  if (sent > 0) {
    const doneMsg = mentionStopRequested
      ? `停止しました（${sent} 回送信）`
      : ghostAll
        ? `${sent} 回送信しました（$$ALL ゴーストメンション）`
        : `${sent} 回送信しました（${Math.min(covered, pool.length)} / ${pool.length} 人に到達）`;
    setMsg($("mentionAttackMsg"), doneMsg, "ok");
    showToast(doneMsg);
    if (mentionTextEl) mentionTextEl.value = "";
    if (mentionCounterEl) mentionCounterEl.textContent = "0 / 400";
    updateMentionUrlWarn();
  }

  $("mentionAttackBtn").disabled = false;
  $("mentionStopBtn").classList.add("hidden");
  mentionStopRequested = false;
});

// ---------- ノート投稿 ----------
const noteForm = $("noteForm");
const noteBtn = $("noteBtn");
const noteMsg = $("noteMsg");

async function submitNote(e) {
  e.preventDefault();
  const chatMid = chatMidInput.value.trim();
  const text = $("noteText").value.trim();
  if (!chatMid) {
    setMsg(noteMsg, "先に「送信先」でチャットを選んでください", "err");
    return;
  }
  if (!text) return;
  let count = parseInt($("noteCount").value, 10);
  if (!Number.isFinite(count) || count < 1) count = 1;
  if (count > MAX_COUNT) count = MAX_COUNT;
  let interval = parseFloat($("noteInterval").value);
  if (!Number.isFinite(interval)) interval = NOTE_DEFAULT_INTERVAL;
  if (interval < NOTE_MIN_INTERVAL) interval = NOTE_MIN_INTERVAL;
  interval = Math.round(interval * 10) / 10;
  $("noteCount").value = count;
  $("noteInterval").value = interval;
  const chatName = targetName.textContent;
  const useSignature = $("noteSignature").checked;
  if (count > 1 && !confirm(`「${chatName}」にノートを ${count} 回、${interval} 秒間隔で投稿します。よろしいですか？`)) return;
  noteBtn.disabled = true;
  let posted = 0;
  localSends++;
  for (let i = 0; i < count; i++) {
    setMsg(noteMsg, `投稿中… ${i + 1} / ${count}`);
    try {
      await api("/api/note", { chatMid, text, signature: useSignature });
      addLog(`ノート: ${chatName}`, text, true);
      posted++;
    } catch (err) {
      addLog(`ノート: ${chatName}`, text, false, err.message);
      setMsg(noteMsg, err.message, "err");
      showToast(err.message, true);
      break;
    }
    if (i < count - 1) await sleep(interval * 1000);
  }
  localSends--;
  if (posted > 0) {
    setMsg(noteMsg, `${posted} 件のノートを投稿しました`, "ok");
    showToast(`ノートを ${posted} 件投稿しました`);
  }
  noteBtn.disabled = false;
}
noteForm.addEventListener("submit", submitNote);

// ---------- ノート全件削除 ----------
const deleteNotesBtn = $("deleteNotesBtn");
const deleteMsg = $("deleteMsg");

deleteNotesBtn.addEventListener("click", async () => {
  const chatMid = chatMidInput.value.trim();
  if (!chatMid) {
    setMsg(deleteMsg, "先に「送信先」でチャットを選んでください", "err");
    return;
  }
  const chatName = targetName.textContent;
  deleteNotesBtn.disabled = true;
  setMsg(deleteMsg, "件数を確認しています…");
  try {
    const { count } = await api(`/api/notes/count?mid=${encodeURIComponent(chatMid)}`);
    if (count === 0) {
      setMsg(deleteMsg, "削除するノートはありません");
      return;
    }
    const typed = prompt(
      `「${chatName}」の全員のノート ${count} 件を削除します。
` +
      `他の人のノートも消え、取り消しはできません。

` +
      `実行するには「削除」と入力してください。`
    );
    if (typed !== "削除") {
      setMsg(deleteMsg, "キャンセルしました");
      return;
    }
    setMsg(deleteMsg, `削除中… （${count} 件）`);
    const r = await api("/api/notes/delete-all", { chatMid, expectedCount: count });
    const summary = `削除 ${r.deleted} 件 / 失敗 ${r.failed} 件（全 ${r.total} 件）`;
    if (r.rateLimited) {
      setMsg(deleteMsg, `${summary}。レート制限のため途中で止まりました`, "err");
    } else {
      setMsg(deleteMsg, summary, r.failed ? "err" : "ok");
    }
    showToast(summary, r.failed > 0);
  } catch (err) {
    setMsg(deleteMsg, err.message, "err");
    showToast(err.message, true);
  } finally {
    deleteNotesBtn.disabled = false;
  }
});

$("clearLogBtn").addEventListener("click", () => {
  sendLog.innerHTML = "";
  logEmpty.classList.remove("hidden");
});

// ---------- 送信ログ ハッカー風表示トグル ----------
const LOG_HACKER_KEY = "lt_log_hacker";
const logCard = sendLog.closest(".card.log");
function setLogHacker(on) {
  if (logCard) logCard.classList.toggle("hacker", on);
  const b = $("logHackerBtn");
  if (b) {
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
    b.textContent = on ? "通常表示" : "CLI表示";
  }
  try { localStorage.setItem(LOG_HACKER_KEY, on ? "1" : "0"); } catch {}
}
$("logHackerBtn")?.addEventListener("click", () => {
  setLogHacker(!(logCard && logCard.classList.contains("hacker")));
});
try { if (localStorage.getItem(LOG_HACKER_KEY) === "1") setLogHacker(true); } catch {}

// ---------- ログアウト ----------
logoutBtn.addEventListener("click", async () => {
  const guarding = await api("/api/pass").then((p) => p.guarding, () => 0);
  if (guarding && !confirm(`${guarding}部屋を保護中です。ログアウトすると保護が止まり、付けた権限も消えます。\n続けたいときは、ログアウトせずにページを閉じてください。\n\nログアウトしますか？`)) return;
  await pollAdminJob(); // 操作ログに未記録の分を残す
  await api("/api/logout", {}).catch(() => {});
  localStorage.removeItem(DEVICE_KEY);
  sendCard.classList.add("hidden");
  logoutBtn.classList.add("hidden");
  $("meBox").classList.add("hidden");
  pincodeBox.classList.add("hidden");
  resetTokenView();
  chats = [];
  selectedMid = "";
  mentionCache.clear();
  resetAdminTool();
  $("planWrap").hidden = true;
  showPlan("local");
  clearTimeout(gdTimer);
  gdCards.clear();
  $("gdRooms").replaceChildren(); // 次にログインする人に、前の人の保護記録を見せない
  $("gdMain").hidden = true;
  $("gdLocked").hidden = false;
  setMsg(loginMsg, "");
  loginBtn.disabled = false;
  setStatus("idle", "未ログイン");
  showCard(loginCard);
  showToast("ログアウトしました");
});

function enterApp() {
  termsCard.classList.add("hidden");
  loginCard.classList.add("hidden");
  setStatus("ok", "ログイン中");
  showCard(sendCard);
}
async function openReportFromLink(mid) {
  if (!isChatMid(mid)) return;
  try { await loadChats(); } catch {}
  if (!chats.some((c) => c.mid === mid)) {
    openPanel("report");
    setMsg($("rpMsg"), "このオープンチャットが見つかりません（参加していない可能性があります）", "err");
    return;
  }
  rpPendingMid = mid;
  openPanel("report");
}
(async () => {
  const params = new URLSearchParams(location.search);
  const urlKey = params.get("k");
  const reportMid = params.get("report");
  if (urlKey || reportMid) {
    params.delete("k");
    params.delete("report");
    const qs = params.toString();
    history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "") + location.hash);
  }
  try {
    const s = await api("/api/status");
    if (s.loggedIn) { enterApp(); if (reportMid) openReportFromLink(reportMid); return; }
    showPlan("local"); // 前回のパスの表示とテーマが残っていたら戻す
  } catch {}
  const key = urlKey || localStorage.getItem(DEVICE_KEY);
  if (!key) {
    if (reportMid) showToast("通報リンクを使うにはログインしてください", true);
    return;
  }
  try {
    await api("/api/access/consume", { handle: key });
    enterApp();
    if (reportMid) openReportFromLink(reportMid);
  } catch (err) {
    if (urlKey) showToast("リンクが無効か期限切れです", true);
    else localStorage.removeItem(DEVICE_KEY);
    if (reportMid) showToast("通報リンクを使うにはログインしてください", true);
  }
})();

// ---------- ネットワーク Ping 表示 ----------
(() => {
  const badge = document.getElementById("pingBadge");
  const val = document.getElementById("pingValue");
  if (!badge || !val) return;
  let timer = null;
  async function measure() {
    const t0 = performance.now();
    try {
      const res = await fetch("/api/ping", { cache: "no-store" });
      if (!res.ok) throw new Error();
      await res.text();
      const ms = Math.round(performance.now() - t0);
      val.textContent = ms + " ms";
      badge.classList.remove("good", "ok", "bad");
      badge.classList.add(ms < 150 ? "good" : ms < 400 ? "ok" : "bad");
      badge.title = `サーバーへの応答速度（Ping）: ${ms} ms`;
    } catch {
      val.textContent = "接続なし";
      badge.classList.remove("good", "ok");
      badge.classList.add("bad");
      badge.title = "サーバーに接続できません";
    }
  }
  measure();
  timer = setInterval(() => { if (!document.hidden) measure(); }, 5000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) measure(); });
})();

(()=>{
if(window.__byakuyaAutoDevice)return;window.__byakuyaAutoDevice=true;
const detect=()=>{
  const mqWidth=window.matchMedia("(max-width: 768px)").matches;
  const mqCoarse=window.matchMedia("(pointer: coarse)").matches;
  const uaMobile=Boolean(navigator.userAgentData&&navigator.userAgentData.mobile)||/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent||"");
  const isMobile=mqWidth||(mqCoarse&&uaMobile)||(window.innerWidth<=640&&mqCoarse);
  const root=document.documentElement;
  root.dataset.device=isMobile?"mobile":"desktop";
  root.classList.toggle("device-mobile",isMobile);
  root.classList.toggle("device-desktop",!isMobile);
  root.classList.toggle("touch-device",mqCoarse||navigator.maxTouchPoints>0);
  const nav=document.querySelector(".mobile-nav");
  const appEl=document.querySelector("#app-view, #appSection, #mainApp");
  const locked=!appEl||appEl.hidden||root.classList.contains("auth-pending");
  if(nav)nav.style.display=(isMobile&&!locked)?"grid":"none";
};
detect();
addEventListener("resize",detect,{passive:true});
addEventListener("orientationchange",detect,{passive:true});
addEventListener("pageshow",detect);
addEventListener("DOMContentLoaded",detect);
new MutationObserver(detect).observe(document.documentElement,{attributes:true,attributeFilter:["class"]});
})();

// --- byakuyaMobileResetV2:start ---
(() => {
  const syncDevice = () => {
    const ua = navigator.userAgent || "";
    const isIOS = /iPhone|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1 && innerWidth <= 820);
    const isMobile = isIOS || /Android|Mobile/i.test(ua) || matchMedia("(max-width: 768px)").matches;
    const vv = window.visualViewport;
    const root = document.documentElement;
    root.style.setProperty("--vvh", (vv ? vv.height : innerHeight) + "px");
    root.classList.toggle("device-mobile", isMobile);
    root.classList.toggle("device-desktop", !isMobile);
    const nav = document.querySelector(".mobile-nav");
    const app = document.querySelector("#app-view, #appSection, #mainApp");
    const locked = !app || app.hidden || root.classList.contains("auth-pending");
    if (nav) nav.style.display = (isMobile && !locked) ? "grid" : "none";
  };
  syncDevice();
  addEventListener("resize", syncDevice, { passive: true });
  addEventListener("pageshow", syncDevice);
  visualViewport?.addEventListener("resize", syncDevice, { passive: true });
})();
// --- byakuyaMobileResetV2:end ---

// --- 同意ページの AA アートを画面幅に合わせて縮小（モバイルで右側が見切れないように） ---
(function () {
  const pre = document.getElementById("aaArt");
  if (!pre) return;
  function fitAaArt() {
    // いったん等倍に戻してから自然な幅を測る
    pre.style.transform = "none";
    pre.style.marginBottom = "";
    if (!window.matchMedia("(max-width: 600px)").matches) return;
    const avail = pre.parentElement ? pre.parentElement.clientWidth : 0;
    const content = pre.scrollWidth;
    if (avail > 0 && content > avail + 1) {
      const scale = avail / content;
      pre.style.transform = `scale(${scale})`;
      const gap = pre.offsetHeight * (1 - scale);
      pre.style.marginBottom = `${14 - gap}px`;
    }
  }
  fitAaArt();
  addEventListener("load", fitAaArt);
  addEventListener("resize", fitAaArt, { passive: true });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitAaArt);
})();

// --- カラーテーマ切替（ヘッダーの 🎨 テーマ） ---
(function () {
  const btn = document.getElementById("themeBtn");
  const menu = document.getElementById("themeMenu");
  if (!btn || !menu) return;
  const opts = [...menu.querySelectorAll(".theme-opt")];
  const THEME_KEY = "lt_theme";
  const PASS_THEME_KEY = "lt_theme_pass"; // 限定テーマの選択は分けて保存し、パスが終わったら THEME_KEY に戻す
  const PASS_ON_KEY = "lt_pass_on"; // 再読み込みの直後に、いったん無料テーマが映るのを防ぐ目印
  const isPassTheme = (name) => opts.some((o) => o.dataset.theme === name && "pass" in o.dataset);

  function current() {
    return document.documentElement.getAttribute("data-theme") || "green";
  }
  function applyTheme(name) {
    try {
      if (isPassTheme(name)) localStorage.setItem(PASS_THEME_KEY, name);
      else {
        localStorage.setItem(THEME_KEY, name || "green");
        localStorage.removeItem(PASS_THEME_KEY);
      }
    } catch {}
    show(name);
    markChecked();
  }
  function markChecked() {
    const cur = current();
    opts.forEach((o) => o.setAttribute("aria-checked", String(o.dataset.theme === cur)));
  }
  function openMenu(open) {
    menu.classList.toggle("hidden", !open);
    btn.setAttribute("aria-expanded", String(open));
  }

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    openMenu(menu.classList.contains("hidden"));
  });

  // 期間パス限定テーマ。パスがない人は10秒の試着だけできる。
  // 見た目だけの特典なので画面側で切り替える（保護ボットの期限は必ずサーバー側で確認すること）。
  let passOn = false;
  const TRIAL_SEC = 10;
  const isLocked = (name) => !passOn && isPassTheme(name);
  const trialBar = document.getElementById("trialBar");
  let trialTimer = 0;
  let trialBase = "";

  function show(name) {
    if (name && name !== "green") document.documentElement.setAttribute("data-theme", name);
    else document.documentElement.removeAttribute("data-theme");
  }
  function endTrial(message) {
    if (!trialTimer) return;
    clearInterval(trialTimer);
    trialTimer = 0;
    trialBar.hidden = true;
    show(trialBase);
    if (message) showToast(message);
  }
  function startTrial(opt) {
    if (trialTimer) endTrial();
    trialBase = current();
    const endAt = Date.now() + TRIAL_SEC * 1000;
    const left = document.getElementById("trialLeft");
    document.getElementById("trialName").textContent = opt.childNodes[1].textContent.trim();
    left.textContent = TRIAL_SEC;
    trialBar.hidden = false;
    show(opt.dataset.theme); // 保存はしない。再読み込みしても元のテーマに戻る
    trialTimer = setInterval(() => {
      const rest = Math.ceil((endAt - Date.now()) / 1000);
      if (rest <= 0) endTrial("試着が終わりました。期間パスを持っていると、ずっと使えます");
      else left.textContent = rest;
    }, 200);
  }
  document.getElementById("trialStop").addEventListener("click", () => endTrial());

  opts.forEach((o) => o.addEventListener("click", () => {
    if (isLocked(o.dataset.theme)) {
      openMenu(false);
      startTrial(o);
      return;
    }
    endTrial();
    applyTheme(o.dataset.theme);
    openMenu(false);
    if (typeof showToast === "function") showToast(`テーマを変更しました`);
  }));
  document.addEventListener("click", (e) => {
    if (!menu.classList.contains("hidden") && !menu.contains(e.target) && e.target !== btn) openMenu(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") openMenu(false);
  });

  setThemePass = (on) => {
    endTrial();
    passOn = on;
    menu.classList.toggle("unlocked", on);
    document.getElementById("themeGroup").textContent = on ? "期間パス限定テーマ" : "期間パス限定（10秒試せます）";
    let free = "green";
    let picked = "";
    try {
      if (on) sessionStorage.setItem(PASS_ON_KEY, "1");
      else sessionStorage.removeItem(PASS_ON_KEY);
      free = localStorage.getItem(THEME_KEY) || "green";
      picked = localStorage.getItem(PASS_THEME_KEY) || "";
    } catch {}
    if (isPassTheme(free)) free = "green";
    show(on && isPassTheme(picked) ? picked : free);
    markChecked();
  };

  // 起動時の状態を反映（data-theme は head のスクリプトで適用済み）。パスの有無はログインの確認後に決まる
  markChecked();
})();

// --- ヘッダーの折りたたみメニュー（☰ メニュー） ---
(function () {
  const toggle = document.getElementById("hmToggle");
  const panel = document.getElementById("hmPanel");
  if (!toggle || !panel) return;

  function open(o) {
    panel.classList.toggle("hidden", !o);
    toggle.setAttribute("aria-expanded", String(o));
    if (!o) {
      const tm = document.getElementById("themeMenu");
      const tb = document.getElementById("themeBtn");
      if (tm) tm.classList.add("hidden");
      if (tb) tb.setAttribute("aria-expanded", "false");
    }
  }

  toggle.addEventListener("click", (e) => {
    e.stopPropagation();
    open(panel.classList.contains("hidden"));
  });
  document.addEventListener("click", (e) => {
    if (!panel.classList.contains("hidden") && !panel.contains(e.target) && e.target !== toggle) open(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") open(false);
  });

  // 項目を選んだら閉じる（テーマ色の選択・Shop・お知らせ）
  ["shopOpen", "noticeOpen"].forEach((id) => {
    const b = document.getElementById(id);
    if (b) b.addEventListener("click", () => open(false));
  });
  panel.querySelectorAll(".theme-opt").forEach((o) => o.addEventListener("click", () => open(false)));
})();

// --- フッター：X 仮リンクのガード＋PayPay ID コピー ---
(function () {
  const x = document.getElementById("footerX");
  if (x) {
    x.addEventListener("click", (e) => {
      if (x.getAttribute("href") === "#") {
        e.preventDefault();
        if (typeof showToast === "function") showToast("X のアカウントは準備中です");
      }
    });
  }

  const copyBtn = document.getElementById("payIdCopy");
  const payId = document.getElementById("payId");
  if (copyBtn && payId) {
    copyBtn.addEventListener("click", async () => {
      const id = payId.textContent.trim();
      let ok = false;
      try {
        await navigator.clipboard.writeText(id);
        ok = true;
      } catch {
        try {
          const r = document.createRange();
          r.selectNodeContents(payId);
          const sel = getSelection();
          sel.removeAllRanges();
          sel.addRange(r);
          ok = document.execCommand("copy");
          sel.removeAllRanges();
        } catch {}
      }
      if (typeof showToast === "function") showToast(ok ? "PayPay ID をコピーしました" : "コピーできませんでした", !ok);
    });
  }
})();

// ---------- コマンドパレット（Ctrl+K でツール検索・切替） ----------
(function () {
  const overlay = $("cmdPalette");
  const input = $("cmdpInput");
  const list = $("cmdpList");
  const empty = $("cmdpEmpty");
  if (!overlay || !input || !list) return;

  const items = Array.from(document.querySelectorAll(".tiles .tile"))
    .map((tile) => ({
      panel: tile.dataset.panel,
      ico: (tile.querySelector(".tile-ico")?.textContent || "").trim(),
      name: (tile.querySelector(".tile-name")?.textContent || "").trim(),
      sub: (tile.querySelector(".tile-sub")?.textContent || "").trim(),
    }))
    .filter((it) => it.panel);

  let filtered = items.slice();
  let active = 0;

  const appReady = () => sendCard && !sendCard.classList.contains("hidden");

  function paintActive() {
    const lis = list.children;
    for (let i = 0; i < lis.length; i++) {
      const on = i === active;
      lis[i].classList.toggle("active", on);
      lis[i].setAttribute("aria-selected", on ? "true" : "false");
    }
    if (lis[active]) lis[active].scrollIntoView({ block: "nearest" });
  }

  function render() {
    list.replaceChildren();
    filtered.forEach((it, i) => {
      const li = document.createElement("li");
      li.className = "cmdp-item";
      li.setAttribute("role", "option");
      li.dataset.panel = it.panel;
      const ico = document.createElement("span");
      ico.className = "cmdp-item-ico";
      ico.textContent = it.ico;
      const txt = document.createElement("span");
      txt.className = "cmdp-item-txt";
      const nm = document.createElement("span");
      nm.className = "cmdp-item-name";
      nm.textContent = it.name;
      const sb = document.createElement("span");
      sb.className = "cmdp-item-sub";
      sb.textContent = it.sub;
      txt.append(nm, sb);
      li.append(ico, txt);
      li.addEventListener("mousemove", () => { if (active !== i) { active = i; paintActive(); } });
      li.addEventListener("click", () => choose(i));
      list.appendChild(li);
    });
    empty.hidden = filtered.length > 0;
    paintActive();
  }

  function doFilter() {
    const q = input.value.trim().toLowerCase();
    filtered = q
      ? items.filter((it) => (it.name + " " + it.sub).toLowerCase().includes(q))
      : items.slice();
    active = 0;
    render();
  }

  function openPalette() {
    if (!appReady()) return;
    overlay.hidden = false;
    input.value = "";
    filtered = items.slice();
    active = 0;
    render();
    requestAnimationFrame(() => input.focus());
  }

  function closePalette() {
    overlay.hidden = true;
  }

  function choose(i) {
    const it = filtered[i];
    if (!it) return;
    closePalette();
    openPanel(it.panel);
  }

  input.addEventListener("input", doFilter);
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (filtered.length) { active = (active + 1) % filtered.length; paintActive(); }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (filtered.length) { active = (active - 1 + filtered.length) % filtered.length; paintActive(); }
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(active);
    } else if (e.key === "Escape") {
      e.preventDefault();
      closePalette();
    }
  });
  overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) closePalette(); });

  document.addEventListener("keydown", (e) => {
    // Ctrl/Cmd+K でパレットを開閉
    if ((e.ctrlKey || e.metaKey) && (e.key === "k" || e.key === "K")) {
      if (!appReady()) return;
      e.preventDefault();
      if (overlay.hidden) openPalette(); else closePalette();
      return;
    }
    // Esc：パネルを開いていればダッシュボードへ戻る
    if (e.key === "Escape") {
      if (!overlay.hidden) return;        // パレットは自前で処理
      if (!appReady()) return;
      if (!document.querySelector(".panel.on")) return;
      const noticeOpen2 = $("noticeOverlay") && $("noticeOverlay").style.display === "flex";
      const shopOpen2 = $("shopOverlay") && $("shopOverlay").style.display === "flex";
      if (noticeOpen2 || shopOpen2) return;
      if (document.querySelector("dialog[open]")) return;
      goBackFromPanel();
    }
  });

  // ログイン画面：パスワードで Enter → ログインボタンへフォーカス（長押しで確定）
  const pw = $("password");
  if (pw) {
    pw.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); loginBtn.focus(); }
    });
  }
})();

// ---------- 背景：左右の余白の電子回路 ----------
// IC チップの足から、45度で曲がる配線をぶつからないように自動で引き、その上に信号を流す。
// 基板（動かない）と信号（動く）を別の canvas に分け、毎回描き直すのは信号だけにしている。
// 余白がない画面・スマホ・「動きを減らす」設定・タブが裏にある間は動かさない。
(function () {
  const holder = document.querySelector(".bg-blobs");
  const main = document.querySelector("main.wrap");
  if (!holder || !main) return;
  const G = 20;            // 配線の間隔（px）
  const TOP = 84;          // ヘッダーの下から描く
  const MIN_WIDTH = 120;   // これより狭い余白には描かない
  const FRAME_MS = 1000 / 30;
  const DIRS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const wide = matchMedia("(min-width: 1100px)");
  const rand = (a, b) => a + Math.floor(Math.random() * (b - a + 1));

  let boards = [];
  let layout = "";
  let colors = ["57, 255, 136", "0, 229, 255"];
  let raf = 0;
  let last = 0;
  let lastCheck = 0;

  function makeCanvas(x, w, h) {
    const c = document.createElement("canvas");
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    c.className = "circuit-bg";
    c.width = w * dpr;
    c.height = h * dpr;
    c.style.cssText = `left:${x}px;top:${TOP}px;width:${w}px;height:${h}px`;
    holder.appendChild(c);
    const ctx = c.getContext("2d");
    ctx.scale(dpr, dpr);
    ctx.lineCap = ctx.lineJoin = "round";
    return { c, ctx };
  }

  // チップを縦に並べ、足と空いた場所から配線を引く
  function buildBoard(x, w, h) {
    const nx = Math.floor(w / G);
    const ny = Math.floor(h / G);
    const used = new Set();
    const diagonals = new Set(); // 斜めの配線どうしが X 字に交わるのを防ぐ
    const key = (i, j) => j * 1000 + i;
    const free = (i, j) => i >= 0 && j >= 0 && i < nx && j < ny && !used.has(key(i, j));
    const chips = [];
    const traces = [];

    const slots = Math.max(1, Math.round(ny / 15));
    const slotH = Math.floor(ny / slots);
    for (let s = 0; s < slots; s++) {
      const cw = Math.max(1, Math.min(rand(4, 6), nx - 5));
      const ch = Math.min(rand(3, 6), slotH - 5);
      if (ch < 2) continue;
      const ci = rand(2, Math.max(2, nx - cw - 3));
      const cj = s * slotH + rand(2, Math.max(2, slotH - ch - 3));
      for (let j = cj; j <= cj + ch; j++) for (let i = ci; i <= ci + cw; i++) used.add(key(i, j));
      chips.push({ ci, cj, cw, ch, flash: 0 });
    }

    function route(i, j, dir, chip) {
      if (!free(i, j)) return;
      const pts = [[i, j]];
      const taken = [key(i, j)];
      const cuts = [];
      used.add(taken[0]);
      let d = dir;
      let run = 0;
      const len = rand(7, 26);
      while (pts.length < len) {
        const [ci, cj] = pts[pts.length - 1];
        const turn = Math.random() < 0.5 ? 1 : 7;
        // 斜めは短め、まっすぐは長めにすると基板らしい形になる
        const wantTurn = d % 2 ? run >= 2 && Math.random() < 0.45 : run >= 3 && Math.random() < 0.22;
        const options = wantTurn ? [(d + turn) % 8, d, (d + 8 - turn) % 8] : [d, (d + turn) % 8, (d + 8 - turn) % 8];
        const next = options.find((o) => {
          const [dx, dy] = DIRS[o];
          return free(ci + dx, cj + dy) && !(dx && dy && diagonals.has(`${2 * ci + dx},${2 * cj + dy}`));
        });
        if (next === undefined) break;
        const [dx, dy] = DIRS[next];
        if (dx && dy) { const cut = `${2 * ci + dx},${2 * cj + dy}`; diagonals.add(cut); cuts.push(cut); }
        run = next === d ? run + 1 : 1;
        d = next;
        pts.push([ci + dx, cj + dy]);
        taken.push(key(ci + dx, cj + dy));
        used.add(taken[taken.length - 1]);
      }
      if (pts.length < 4) { // 短すぎる配線は引かなかったことにする
        taken.forEach((k) => used.delete(k));
        cuts.forEach((k) => diagonals.delete(k));
        return;
      }
      const px = pts.map(([a, b]) => [a * G + G / 2, b * G + G / 2]);
      const dist = [0];
      for (let k = 1; k < px.length; k++) dist.push(dist[k - 1] + Math.hypot(px[k][0] - px[k - 1][0], px[k][1] - px[k - 1][1]));
      // 長い配線の一部に、まっすぐな所を選んで小さな部品（抵抗）を載せる
      let part = null;
      if (px.length > 9 && Math.random() < 0.45) {
        const k = rand(3, px.length - 4);
        const [ax, ay] = px[k - 1];
        const [bx, by] = px[k + 1];
        if (ax === bx || ay === by) part = { x: px[k][0], y: px[k][1], upright: ax === bx };
      }
      traces.push({ px, dist, total: dist[dist.length - 1], chip, part, flash: 0 });
    }

    for (const c of chips) {
      const pins = [];
      for (let j = c.cj; j <= c.cj + c.ch; j++) { pins.push([c.ci - 1, j, 4], [c.ci + c.cw + 1, j, 0]); }
      for (let i = c.ci; i <= c.ci + c.cw; i++) { pins.push([i, c.cj - 1, 6], [i, c.cj + c.ch + 1, 2]); }
      pins.forEach(([i, j, d]) => route(i, j, d, c));
    }
    for (let k = 0; k < nx * 3; k++) route(rand(0, nx - 1), rand(0, ny - 1), rand(0, 3) * 2, null);

    return { base: makeCanvas(x, w, h), top: makeCanvas(x, w, h), w, h, chips, traces, signals: [], wait: 0, painted: "" };
  }

  function line(ctx, pts) {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
  }
  function ring(ctx, [x, y], r) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  const chipBox = (c) => [c.ci * G + 2, c.cj * G + 2, (c.cw + 1) * G - 4, (c.ch + 1) * G - 4];

  // 動かない部分。テーマの色が変わったときだけ描き直す
  function paintBase(b) {
    const { ctx } = b.base;
    const [c1, c2] = colors;
    ctx.clearRect(0, 0, b.w, b.h);
    for (const t of b.traces) {
      ctx.strokeStyle = `rgba(${c1}, 0.26)`;
      ctx.lineWidth = 2;
      line(ctx, t.px);
      ctx.strokeStyle = `rgba(${c1}, 0.55)`;
      ring(ctx, t.px[t.px.length - 1], 4);
      if (!t.chip) ring(ctx, t.px[0], 4);
      if (t.part) {
        const { x, y, upright } = t.part;
        const [pw, ph] = upright ? [10, 18] : [18, 10];
        ctx.clearRect(x - pw / 2, y - ph / 2, pw, ph);
        ctx.strokeStyle = `rgba(${c2}, 0.55)`;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x - pw / 2, y - ph / 2, pw, ph);
      }
    }
    for (const c of b.chips) {
      const [x, y, w, h] = chipBox(c);
      ctx.strokeStyle = `rgba(${c1}, 0.5)`; // 足
      ctx.lineWidth = 4;
      ctx.lineCap = "butt";
      for (let j = c.cj; j <= c.cj + c.ch; j++) {
        const py = j * G + G / 2;
        line(ctx, [[x - 8, py], [x, py]]);
        line(ctx, [[x + w, py], [x + w + 8, py]]);
      }
      for (let i = c.ci; i <= c.ci + c.cw; i++) {
        const qx = i * G + G / 2;
        line(ctx, [[qx, y - 8], [qx, y]]);
        line(ctx, [[qx, y + h], [qx, y + h + 8]]);
      }
      ctx.lineCap = "round";
      ctx.fillStyle = `rgba(${c1}, 0.08)`;
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = `rgba(${c1}, 0.6)`;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x, y, w, h);
      ring(ctx, [x + 9, y + 9], 3); // 1番ピンの印
      if (w >= 84) {
        ctx.fillStyle = `rgba(${c1}, 0.6)`;
        ctx.font = "700 12px ui-monospace, Consolas, monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("BYAKUYA", x + w / 2, y + h / 2);
      }
    }
    b.painted = colors.join("|");
  }

  // 配線の from〜to（px）の部分だけを取り出す
  function slice(t, from, to) {
    const at = (s) => {
      let k = 1;
      while (k < t.dist.length - 1 && t.dist[k] < s) k++;
      const r = (s - t.dist[k - 1]) / (t.dist[k] - t.dist[k - 1]);
      const [ax, ay] = t.px[k - 1];
      const [bx, by] = t.px[k];
      return [ax + (bx - ax) * r, ay + (by - ay) * r];
    };
    const inside = t.px.filter((_, k) => t.dist[k] > from && t.dist[k] < to);
    return [at(from), ...inside, at(to)];
  }

  function step(b, dt) {
    const { ctx } = b.top;
    const [c1, c2] = colors;
    ctx.clearRect(0, 0, b.w, b.h);
    b.wait -= dt;
    if (b.wait <= 0 && b.traces.length && b.signals.length < Math.ceil(b.traces.length / 4)) {
      const t = b.traces[rand(0, b.traces.length - 1)];
      if (!b.signals.some((s) => s.t === t)) b.signals.push({ t, pos: 0, back: Math.random() < 0.4, speed: rand(110, 210) });
      b.wait = rand(80, 320);
    }
    b.signals = b.signals.filter((s) => {
      s.pos += (s.speed * dt) / 1000;
      if (s.pos >= s.t.total) { // 端に着いたら、チップかパッドを光らせる
        if (s.back && s.t.chip) s.t.chip.flash = 1;
        else s.t.flash = 1;
        s.t.flashAt = s.back ? s.t.px[0] : s.t.px[s.t.px.length - 1];
        return false;
      }
      const tail = Math.max(0, s.pos - 46);
      const [from, to] = s.back ? [s.t.total - s.pos, s.t.total - tail] : [tail, s.pos];
      const pts = slice(s.t, from, to);
      // ぼかし（shadowBlur）は重いので、太い半透明の線を重ねて光らせる
      for (const [width, a] of [[8, 0.16], [4, 0.35], [2, 1]]) {
        ctx.strokeStyle = `rgba(${c1}, ${a})`;
        ctx.lineWidth = width;
        line(ctx, pts);
      }
      const [hx, hy] = s.back ? pts[0] : pts[pts.length - 1];
      ctx.fillStyle = `rgb(${c2})`;
      ctx.beginPath();
      ctx.arc(hx, hy, 3, 0, Math.PI * 2);
      ctx.fill();
      return true;
    });
    for (const t of b.traces) {
      if (t.flash <= 0) continue;
      ctx.strokeStyle = `rgba(${c2}, ${t.flash})`;
      ctx.lineWidth = 2;
      ring(ctx, t.flashAt, 4 + (1 - t.flash) * 9);
      t.flash -= dt / 600;
    }
    for (const c of b.chips) {
      if (c.flash <= 0) continue;
      const [x, y, w, h] = chipBox(c);
      ctx.fillStyle = `rgba(${c1}, ${c.flash * 0.16})`;
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = `rgba(${c1}, ${c.flash * 0.9})`;
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, w, h);
      c.flash -= dt / 800;
    }
  }

  // 画面の中身が使っていない左右の幅を測り、変わったら基板を作り直す
  function measure() {
    const w = document.documentElement.clientWidth;
    const h = window.innerHeight - TOP;
    let left = w;
    let right = 0;
    for (const el of main.children) {
      const r = el.getBoundingClientRect();
      if (!r.width) continue;
      left = Math.min(left, r.left);
      right = Math.max(right, r.right);
    }
    const sides = [[0, Math.floor(left - 14)], [Math.ceil(right + 14), Math.floor(w - right - 14)]];
    const key = [w, h, ...sides.flat()].join();
    if (key === layout) return;
    layout = key;
    holder.querySelectorAll(".circuit-bg").forEach((c) => c.remove());
    boards = sides.filter(([, sw]) => sw >= MIN_WIDTH && h >= 240).map(([x, sw]) => buildBoard(x, sw, h));
  }

  function check() {
    const cs = getComputedStyle(document.documentElement);
    colors = ["--neon-rgb", "--neon2-rgb"].map((k, i) => cs.getPropertyValue(k).trim() || colors[i]);
    measure();
    const now = colors.join("|");
    boards.forEach((b) => { if (b.painted !== now) paintBase(b); });
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = now - last;
    if (dt < FRAME_MS - 2) return;
    last = now;
    if (now - lastCheck > 400) { lastCheck = now; check(); }
    boards.forEach((b) => step(b, Math.min(dt, 100)));
  }

  function update() {
    const show = wide.matches && !calm.matches;
    if (!show) { holder.querySelectorAll(".circuit-bg").forEach((c) => c.remove()); boards = []; layout = ""; }
    const run = show && !document.hidden;
    if (run && !raf) { last = performance.now(); lastCheck = 0; raf = requestAnimationFrame(frame); }
    if (!run && raf) { cancelAnimationFrame(raf); raf = 0; }
  }
  wide.addEventListener("change", update);
  calm.addEventListener("change", update);
  document.addEventListener("visibilitychange", update);
  update();
})();

// ---------- Bot のキャラクター（ログイン前の画面） ----------
// 目がカーソルを追う。パスワードやトークンの欄を使っている間と、文字を表示している間は壁を向く。
(() => {
  const mascot = $("mascot");
  if (!mascot) return;
  const eyes = mascot.querySelector(".mc-eyes");
  const pupils = mascot.querySelector(".mc-pupils");
  const head = mascot.querySelector(".mc-head");
  const front = mascot.querySelector(".mc-front");
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const pos = { x: 0, y: 0 };
  let goal = { x: 0, y: 0 };
  let raf = 0;

  function draw() {
    raf = 0;
    const k = calm.matches ? 1 : 0.18;
    pos.x += (goal.x - pos.x) * k;
    pos.y += (goal.y - pos.y) * k;
    eyes.style.transform = `translate(${pos.x * 6}px, ${pos.y * 5}px)`;
    pupils.style.transform = `translate(${pos.x * 4}px, ${pos.y * 6}px)`;
    head.style.transform = `translate(${pos.x * 3}px, ${pos.y * 2}px) rotate(${pos.x * 4}deg)`;
    if (Math.abs(goal.x - pos.x) + Math.abs(goal.y - pos.y) > 0.004) raf = requestAnimationFrame(draw);
  }
  function lookAt(x, y) {
    if (!mascot.offsetParent) return; // ログイン後は表示していない
    const r = front.getBoundingClientRect();
    const dx = x - (r.left + r.width / 2);
    const dy = y - (r.top + r.height * 0.4);
    const far = Math.hypot(dx, dy) || 1;
    const pull = Math.min(1, far / 160);
    goal = { x: (dx / far) * pull, y: (dy / far) * pull };
    raf ||= requestAnimationFrame(draw);
  }
  addEventListener("pointermove", (e) => lookAt(e.clientX, e.clientY), { passive: true });
  addEventListener("pointerdown", (e) => lookAt(e.clientX, e.clientY), { passive: true });
  document.documentElement.addEventListener("pointerleave", () => {
    goal = { x: 0, y: 0 };
    raf ||= requestAnimationFrame(draw);
  });

  const secrets = [...document.querySelectorAll("#loginCard .pw-wrap")];
  function updateTurn() {
    // ログインの入力を始めたら、終わるまで見ない。欄から離れても、パスワードやトークンが入っている間は壁を向く
    const typing = !!document.activeElement?.closest("#loginForm, #tokenForm");
    const filled = secrets.some((w) => w.offsetParent && w.querySelector("input").value);
    const shown = (id) => !!$(id).offsetParent;
    const waiting = shown("loginCard") && (loginBtn.disabled || shown("qrForm") || shown("pincodeBox")); // ログイン処理中・QR・認証番号
    const turned = typing || filled || waiting;
    const next = !waiting ? "" : shown("pincodeBox") ? "pin" : loginBtn.disabled ? "wait" : "qr";
    if (next !== stage) {
      const failed = stage && !next && shown("loginCard") && loginMsg.classList.contains("err");
      stage = next;
      if (failed && !turned) {
        setTimeout(() => speak("fail", false)); // 正面に向き直ってから
      } else if (turned && mascot.classList.contains("turned")) {
        hush();
        wallTalk();
      }
    }
    if (turned === mascot.classList.contains("turned")) return;
    mascot.classList.remove("sleep");
    mascot.classList.toggle("turned", turned);
    hush();
    setMood("");
    if (turned) wallTalk();
  }
  // ログインの進み具合に合わせた案内。壁を向いたまま話す
  let stage = "";
  const GUIDE = {
    wait: "ログイン中だよ！\nちょっと待ってね",
    pin: "LINEのアプリで\n認証コード打ってねー！",
    qr: "LINEのアプリで\nQRを読み取ってね！",
  };
  function wallTalk() {
    put(say, GUIDE[stage] ?? "見てないよ！");
    mascot.classList.toggle("guide", !!GUIDE[stage]);
  }

  // タップや撫でると、しゃべる
  // 配列は、順番に話す続きもの。吹き出しに収まるよう、1つ14文字まで
  const LINES = {
    tap: [
      "なになに？", "呼んだ？", "ぼく、ハクたん！", "ハクたんだよ〜", "えへへ", "今日もよろしくね", "くすぐったい！", "充電ばっちり！",
      "ピピッ、元気だよ", "にゃんでしょう？", "はーい！", "そこは耳だよ〜", "お手つだいする？", "いい天気かな？", "わっ、びっくりした",
      ["にゃ…", "じゃない、ピピッ"],
      ["ねえねえ", "撫でてくれたら", "いい声で鳴くよ"],
      ["ぼくね", "半分ネコで", "半分ロボットなの"],
      ["好きな食べもの？", "電気と…", "おさかな！"],
      ["しっぽ見たい？", "うしろ向いたとき", "見えるよ〜"],
      ["パスワードはね", "ぜったい見ないよ", "約束！"],
      ["再読み込みは", "ぼくに聞いてね", "消えると困るもん"],
      ["ひみつだけど…", "ぼく、寝てる時", "ゴロゴロ言うの"],
      ["水はにがて", "だって", "ロボットだもん"],
      ["今日のうらない！", "ピピピ…", "大吉です！"],
      ["今日のうらない！", "ピピピ…", "撫でると大吉！"],
      ["なぞなぞだよ", "白くてかわいいの", "なーんだ？", "正解はハクたん！"],
      ["つかれてない？", "ちょっと休んで", "お水のもうね"],
    ],
    many: [
      "つつきすぎ〜！", "目がまわる〜", "ちょ、ストップ！", "にゃにゃにゃ！？", "連打きんし〜！", "ボタンじゃないよ！", "ひゃ〜！", "あわわわわ",
      ["もう！", "撫でるほうが", "好きなのに〜"],
      ["エラー！エラー！", "…なんちゃって"],
    ],
    pet: [
      "もっと撫でて〜", "ごろごろ…", "ハクたん、しあわせ〜", "そこそこ！", "えへへ、好き", "ふにゃ〜", "とける〜", "きもちいい…", "耳のうしろも！", "ずっとこうしてて",
      ["ごろごろ…", "あっ、これは", "モーターの音だよ"],
      ["撫でるの", "じょうずだね"],
      ["しあわせで", "充電 120% に", "なっちゃった"],
    ],
    idle: [
      "ハクたん、ひま〜", "カーソルどこ〜？", "だれかいる？", "ピピッ…異常なし", "おなかすいた…", "ふんふふ〜ん♪", "おさんぽ中かな？", "しっぽの手入れ中", "きょうも平和だ", "むむむ…",
      ["いち、に、さん…", "回路をかぞえてた"],
      ["あ、ちょうちょ", "…カーソルだった"],
      ["ただいま見回り中", "異常なし！"],
      ["おさかな…", "食べたいな…"],
      ["しりとりしよ", "ねこ", "…こたつ", "ひとりでできた"],
    ],
    miss: [
      "撫でてほしいな…", "ハクたん撫でて？", "かまって〜", "あたま、空いてるよ", "ちらっ", "ちらちらっ",
      ["ねえねえ", "いそがしい？", "…待ってるね"],
      ["撫でていいよ？", "いまなら無料！"],
    ],
    angry: ["もうっ！", "ぷんぷん！", "おこったぞ！", "シャーッ！", "やりすぎっ！", "しっぽ踏まれた気分！", "ピピーッ！警告！", "がるるる…"],
    sulk: ["ふんっ", "ぷいっ", "しらないっ", "もう話さないもん", "……", "つーん"],
    forgive: [["…もう", "しょうがないなあ", "ゆるしてあげる"], ["やさしくしてね？", "約束だよ"], "仲直りしよっか", ["ちょっとだけ", "さみしかった"], "もう怒ってないよ"],
    shy: ["て、照れるよ〜", "そんなに撫でたら…", "はわわわ…", "は、はずかしい…", "ほっぺ熱い…", ["す、好きとかじゃ", "ないんだからね"]],
    fail: [["あれれ…", "できなかったみたい", "もう一回やってみて"], ["うーん、だめだった", "入力、合ってるかな？"]],
    dev: [ // 開発者アイコンに触ったとき
      "ぼくを作った人だよ！", "作者さんだ〜！", "ご主人〜！", "この人、すごいんだよ",
      ["この人がね", "ぼくを作ったの！"],
      ["Byakuya さん", "いつもありがと！"],
      ["ハクたんって名前", "付けてくれたんだ", "お気に入り！"],
      ["X もやってるよ", "となりのボタン！"],
      ["ひみつだけど…", "大好きなんだ", "ないしょだよ？"],
      ["作者さ〜ん！", "撫でて〜！"],
      ["応援してくれると", "ぼくもうれしい！"],
    ],
    worry: [ // 仲良くなると話す、開発者の心配
      ["byakuya氏", "ちゃんと寝てるかな"],
      ["作者さん", "ごはん食べたかな…"],
      ["バイトの前なのに", "また開発してた…"],
      ["むりしてないかな", "ちょっと心配…"],
      ["作者さんもね", "撫でてあげたいな"],
      ["夜中にぼくの", "修正してるんだよ…"],
    ],
    comfort: [["ぐすっ…ありがとう", "やさしいね"], ["なでなでで", "元気でた！"], ["いっしょに", "応援してくれる？"]],
    yawn: ["ふぁ〜…", "ねむい…", "ふにゃぁ…", "おふとん…", ["ふぁ〜…", "寝てないよ？"]],
    dance: ["♪〜♪〜", "おどっちゃお♪", "ノリノリ♪", "ピッピッピッ♪", "しっぽフリフリ♪"],
    wake: ["はっ！起きてるよ！", "ね、寝てないよ！？", "おかえり！", "むにゃ…あっ！", "待ってたよ〜！", ["いい夢みてた…", "おさかなの夢"]],
    wall: ["見てないってば！", "今は見ないよ〜", "入力おわった？", "壁とお話し中…", "れんが、かぞえ中", "しっぽで返事するね", "ゆっくりでいいよ", ["見てないよ", "ほんとだよ"]],
  };
  // もっと仲良くなると打ち明ける話。[セリフ, 何番目から泣くか]。1つ目がいちばん最初の話
  const STORIES = [
    [["実はね…", "byakuya氏は", "このツールを", "頑張って開発してるんだ！", "寝る時間や", "バイトの前なのに…", "どうして…", "うわぁぁん！"], 6],
    [["ねえ、聞いて…", "byakuya氏ね", "また夜ふかし", "してたんだ…", "ちゃんと寝てほしいよ", "ぐすん…"], 4],
    [["ぼくが直るたびに", "作者さんの寝る時間", "へってるのかな…", "ごめんね…", "うぅ…"], 3],
    [["バイトでつかれて", "帰ってきたのに", "またぼくを", "直してくれたの…", "うれしいけど", "心配だよぉ…"], 4],
  ];
  function greeting() {
    const h = new Date().getHours();
    if (h < 4) return ["もうおそいよ〜", "ちゃんと寝てね"];
    if (h < 11) return "おはよう！";
    if (h < 17) return "こんにちは！";
    return h < 22 ? "こんばんは！" : ["夜だね〜", "むりしないでね"];
  }
  const say = mascot.querySelector(".mc-say");
  const touch = mascot.querySelector(".mc-float");
  const body = mascot.querySelector(".mc-body");
  function pickLine(list) {
    const fresh = list.filter((t) => !recent.includes(t));
    const line = fresh[Math.floor(Math.random() * fresh.length)];
    recent.push(line);
    if (recent.length > 4) recent.shift();
    return line;
  }
  let greeted = false;
  const recent = []; // 最近のセリフ。しばらく繰り返さない
  // 気分。[表情を続ける時間, 声]。怒りとすねは、放っておくと仲直りする
  const MOODS = { angry: 6000, sulk: 7000, shy: 3000, sad: 4000, cry: 60000, surprise: 1300, dizzy: 2400 };
  const MOOD_OF = { angry: "angry", sulk: "sulk", shy: "shy", miss: "sad", fail: "sad", worry: "sad", wake: "surprise", many: "dizzy" };
  let mood = "";
  let moodTimer = 0;
  function setMood(name) {
    clearTimeout(moodTimer);
    if (mood) mascot.classList.remove(`mood-${mood}`);
    mood = name;
    if (!mood) return;
    mascot.classList.add(`mood-${mood}`);
    moodTimer = setTimeout(() => {
      const upset = mood === "angry" || mood === "sulk";
      setMood("");
      if (!upset) return;
      heat = 0;
      speak("forgive", true);
    }, MOODS[mood]);
  }
  // 仲良し度。やさしくかまうほど増えて、次に来たときも残る。怒らせている間は増えない
  const BOND_KEY = "lt_mascot_bond";
  const BOND_WORRY = 8; // 開発者の心配を話し始める
  const BOND_STORY = 20; // 泣きながら打ち明ける。そのあとは25回ごと
  let bond = 0;
  try { bond = Math.max(0, Math.floor(Number(localStorage.getItem(BOND_KEY)))) || 0; } catch {}
  let confiding = false; // 打ち明け話の途中
  let comforted = false;
  function closer(quiet) { // 特別な話をしたら true。quiet は、ほかのセリフの途中でない
    bond++;
    try { localStorage.setItem(BOND_KEY, String(bond)); } catch {}
    if (bond >= BOND_STORY && (bond - BOND_STORY) % 25 === 0) {
      confide();
      return true;
    }
    if (!quiet || bond < BOND_WORRY || Math.random() > 0.25) return false;
    touchedAt = Date.now();
    speak("worry", false);
    cry("worry");
    return true;
  }
  function confide() {
    const [line, tears] = bond === BOND_STORY ? STORIES[0] : STORIES[Math.floor(Math.random() * STORIES.length)];
    touchedAt = Date.now();
    hush();
    confiding = true;
    comforted = false;
    setMood("sad");
    mascot.classList.add("talk");
    tell(say, line, () => {
      const thanks = comforted;
      hush();
      setMood("");
      if (thanks) speak("comfort", true);
    }, (n) => {
      if (n >= tears && mood !== "cry") {
        setMood("cry");
        cry("cry");
      }
    });
  }
  // かまわれすぎ度。触ると増えて、時間で下がる
  let heat = 0;
  let heatAt = 0;
  let upsetHits = 0;
  function warm() {
    const now = Date.now();
    heat = Math.max(0, heat - (now - heatAt) / 2500) + 1;
    heatAt = now;
  }
  // 怒っている間に触られたとき。続けると、すねて背中を向ける
  function grump() {
    if (mood !== "angry" && mood !== "sulk") upsetHits = 0;
    upsetHits++;
    const kind = mood === "sulk" || upsetHits > 4 ? "sulk" : "angry";
    touchedAt = Date.now();
    speak(kind, false);
    cry(kind);
    if (kind === "angry" && !calm.matches) body.animate([-5, 5, -5, 5, 0].map((x) => ({ transform: `translateX(${x}px)` })), { duration: 320 });
  }
  const isUpset = () => mood === "angry" || mood === "sulk" || heat >= 10;
  // ふきだし。続きがあるときは「>」を出し、押すと待たずに次へ進む
  function put(el, text, next = null) {
    el.textContent = text;
    el.classList.toggle("more", !!next);
    el.onclick = next && ((e) => { e.stopPropagation(); next(); });
  }
  function tell(el, line, done, onPart) {
    const parts = [line].flat();
    let n = 0;
    (function next() {
      clearTimeout(el.talkTimer);
      const text = parts.shift();
      onPart?.(n++);
      const more = parts.length > 0;
      put(el, text, more ? next : null);
      el.talkTimer = setTimeout(more ? next : done, more ? 1900 : 2400);
    })();
  }
  function hush() {
    confiding = false;
    clearTimeout(say.talkTimer);
    put(say, say.textContent);
    mascot.classList.remove("talk", "happy", "yawn", "dance", "guide");
  }
  // 鳴き声。音声ファイルは使わず、その場で合成する。触ったときだけ鳴らす
  const SOUND_KEY = "lt_mascot_sound";
  const soundBtn = $("mcSound");
  let soundOn = true;
  try { soundOn = localStorage.getItem(SOUND_KEY) !== "off"; } catch {}
  let audio = null;
  let master = null;
  function unlockAudio() { // ブラウザは、画面を一度押すまで音を出させない
    if (!soundOn || !mascot.offsetParent) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audio) {
      audio = new Ctx();
      master = audio.createGain();
      master.gain.value = 0.16;
      master.connect(audio.destination);
    }
    if (audio.state !== "running") audio.resume().catch(() => {});
  }
  for (const type of ["pointerup", "keydown"]) addEventListener(type, unlockAudio, { capture: true, passive: true });

  // 「ニャ」：高さと、口の開き（フィルター）を動かす。steps は [秒, 高さHz, 口の開きHz]
  function mew(steps, volume = 1, delay = 0) {
    const t = audio.currentTime + 0.01 + delay;
    const end = steps.at(-1)[0];
    const tune = 0.94 + Math.random() * 0.12; // 毎回少しだけ違う声
    const mouth = audio.createBiquadFilter();
    mouth.type = "bandpass";
    mouth.Q.value = 1.4;
    const amp = audio.createGain();
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(volume, t + 0.03);
    amp.gain.setValueAtTime(volume, t + end * 0.55);
    amp.gain.linearRampToValueAtTime(0, t + end);
    mouth.connect(amp).connect(master);
    for (const [type, ratio, level] of [["sawtooth", 1, 0.7], ["square", 2, 0.25]]) { // 2つ目がロボットっぽさ
      const osc = audio.createOscillator();
      const g = audio.createGain();
      osc.type = type;
      g.gain.value = level;
      steps.forEach(([at, hz, open], i) => {
        const go = i ? "linearRampToValueAtTime" : "setValueAtTime";
        osc.frequency[go](hz * ratio * tune, t + at);
        if (ratio === 1) mouth.frequency[go](open, t + at);
      });
      osc.connect(g).connect(mouth);
      osc.start(t);
      osc.stop(t + end + 0.02);
    }
  }
  function purr() { // ゴロゴロ：低い音を細かく震わせる
    const t = audio.currentTime + 0.01;
    const osc = audio.createOscillator();
    const low = audio.createBiquadFilter();
    const shake = audio.createGain();
    const lfo = audio.createOscillator();
    const depth = audio.createGain();
    const amp = audio.createGain();
    osc.type = "sawtooth";
    osc.frequency.value = 118;
    low.type = "lowpass";
    low.frequency.value = 620;
    shake.gain.value = 0.5;
    lfo.frequency.value = 23;
    depth.gain.value = 0.5;
    lfo.connect(depth).connect(shake.gain);
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(0.8, t + 0.12);
    amp.gain.setValueAtTime(0.8, t + 0.65);
    amp.gain.linearRampToValueAtTime(0, t + 0.88);
    osc.connect(low).connect(shake).connect(amp).connect(master);
    for (const o of [osc, lfo]) { o.start(t); o.stop(t + 0.9); }
  }
  let noise = null;
  function hiss(length, hz, volume, delay = 0) { // 息の音（シャーッ・フンッ）
    if (!noise) {
      noise = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const t = audio.currentTime + 0.01 + delay;
    const src = audio.createBufferSource();
    const band = audio.createBiquadFilter();
    const amp = audio.createGain();
    src.buffer = noise;
    band.type = "bandpass";
    band.frequency.value = hz;
    band.Q.value = 0.8;
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(volume, t + 0.05);
    amp.gain.linearRampToValueAtTime(0, t + length);
    src.connect(band).connect(amp).connect(master);
    src.start(t);
    src.stop(t + length);
  }
  const VOICES = {
    worry: [() => mew([[0, 640, 900], [0.14, 720, 1300], [0.45, 460, 700]], 0.55)], // ミャァ…
    cry: [() => { mew([[0, 620, 900], [0.22, 820, 1700], [0.75, 400, 600]], 0.8); mew([[0, 700, 1000], [0.08, 760, 1300], [0.16, 560, 800]], 0.5, 0.95); mew([[0, 660, 900], [0.25, 780, 1600], [0.85, 360, 600]], 0.7, 1.25); }], // ミャァァン、ヒック、ミャァァ…
    angry: [
      () => hiss(0.55, 4200, 0.8), // シャーッ
      () => { mew([[0, 480, 900], [0.08, 620, 1700], [0.3, 330, 700]], 1.1); hiss(0.25, 3600, 0.4, 0.05); }, // ギニャッ
    ],
    sulk: [() => hiss(0.18, 1500, 0.6)], // フンッ
    shy: [() => mew([[0, 900, 1300], [0.1, 1120, 2100], [0.2, 1000, 1500], [0.36, 1180, 2000]], 0.6)], // ミュウ
    tap: [
      () => mew([[0, 620, 900], [0.09, 1050, 2300], [0.3, 700, 1100]]), // ニャッ
      () => mew([[0, 700, 1000], [0.12, 880, 2000], [0.34, 1240, 2600]]), // ニャ？
      () => { mew([[0, 1500, 2600], [0.06, 1900, 3000]], 0.45); mew([[0, 680, 900], [0.1, 1100, 2300], [0.28, 760, 1200]], 1, 0.09); }, // ピニャッ
    ],
    many: [() => { mew([[0, 1000, 2000], [0.12, 780, 1200]]); mew([[0, 1100, 2200], [0.12, 820, 1200]], 1, 0.15); mew([[0, 900, 2000], [0.35, 520, 800]], 1, 0.3); }], // ニャニャニャ〜
    pet: [() => { mew([[0, 560, 800], [0.16, 840, 1900], [0.42, 640, 900]], 0.6); purr(); }], // ミャ〜＋ゴロゴロ
    wall: [() => mew([[0, 420, 500], [0.1, 560, 800], [0.24, 430, 500]], 0.7)], // 壁ごしの小さい声
  };
  function cry(kind) {
    if (!soundOn || audio?.state !== "running") return;
    const list = VOICES[kind];
    list[Math.floor(Math.random() * list.length)]();
  }
  function showSound() {
    soundBtn.textContent = soundOn ? "🔊" : "🔇";
    soundBtn.setAttribute("aria-pressed", String(soundOn));
    if (master) master.gain.value = soundOn ? 0.16 : 0;
  }
  soundBtn.addEventListener("mousedown", (e) => e.preventDefault());
  soundBtn.addEventListener("click", () => {
    soundOn = !soundOn;
    try { localStorage.setItem(SOUND_KEY, soundOn ? "on" : "off"); } catch {}
    showSound();
    unlockAudio();
    if (soundOn) setTimeout(() => cry("tap"), 120);
  });
  showSound();

  let touchedAt = Date.now();
  function speak(kind, happy) {
    confiding = false;
    if (["tap", "many", "pet"].includes(kind)) {
      touchedAt = Date.now();
      cry(mascot.classList.contains("turned") ? "wall" : kind);
    }
    mascot.classList.remove("yawn", "dance");
    const turned = mascot.classList.contains("turned");
    setMood(turned ? "" : MOOD_OF[kind] ?? "");
    let line = pickLine(LINES[turned ? "wall" : kind]);
    if (kind === "tap" && !turned && !greeted) { // 最初のタップは、時間に合わせたあいさつ
      line = greeting();
      greeted = true;
    }
    mascot.classList.remove("guide");
    mascot.classList.add("talk");
    mascot.classList.toggle("happy", happy && !turned);
    tell(say, line, () => {
      hush();
      if (mascot.classList.contains("turned")) wallTalk();
    });
  }
  function hearts() {
    if (calm.matches) return;
    for (let i = 0; i < 3; i++) {
      const h = document.createElement("span");
      h.className = "mc-love";
      h.textContent = "♥";
      h.style.left = `${25 + Math.random() * 50}%`;
      h.style.animationDelay = `${i * 0.16}s`;
      body.append(h);
      setTimeout(() => h.remove(), 1700);
    }
  }

  let taps = [];
  let petAt = 0;
  touch.addEventListener("mousedown", (e) => e.preventDefault()); // 触っても、入力中の欄から外れないように
  touch.addEventListener("click", () => {
    const now = Date.now();
    if (now - petAt < 500) return; // 撫でた終わりはタップに数えない
    if (confiding) { // 打ち明け話の途中は、さえぎらずに次へ進む
      say.onclick?.(new Event("click"));
      return;
    }
    if (!mascot.classList.contains("turned")) {
      warm();
      if (isUpset()) {
        grump();
        return;
      }
    }
    taps = [...taps.filter((t) => now - t < 2500), now];
    if (mascot.classList.contains("turned") || taps.length >= 5 || !closer(greeted)) speak(taps.length >= 5 ? "many" : "tap", false);
    if (!calm.matches) body.animate([{ transform: "none" }, { transform: "scale(1.08, 0.9)" }, { transform: "translateY(-14px) scale(0.96, 1.05)" }, { transform: "none" }], { duration: 380, easing: "ease-out" });
  });

  let strokedAt = 0;
  function pet() {
    const now = petAt = Date.now();
    if (mascot.classList.contains("turned")) {
      speak("pet", false);
      return;
    }
    if (now - strokedAt < 700) return; // 速く動かしても、数えるのは一定の間隔
    strokedAt = now;
    if (confiding) { // 泣いているときに撫でると、なぐさめになる
      comforted = true;
      hearts();
      return;
    }
    warm();
    if (isUpset()) {
      grump();
      return;
    }
    if (closer(!mascot.classList.contains("talk"))) return;
    const kind = heat >= 5 ? "shy" : "pet"; // 撫で続けると照れる
    if (kind === "shy" ? mood !== "shy" : !mascot.classList.contains("happy")) {
      speak(kind, kind === "pet"); // 撫で続けている間は、同じ表情のまま
      if (kind === "shy") cry("shy");
    } else if (soundOn && audio?.state === "running") purr();
    hearts();
  }

  // スマホ：長押しで撫でる。指を置いている間は続く
  let hold = null;
  function release() {
    if (!hold) return;
    clearTimeout(hold.timer);
    clearInterval(hold.timer);
    if (hold.petting) petAt = Date.now(); // 指を離したときのタップに数えない
    hold = null;
  }
  touch.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse") return;
    release();
    const mine = (hold = { x: e.clientX, y: e.clientY, petting: false, timer: 0 });
    mine.timer = setTimeout(() => {
      mine.petting = true;
      pet();
      mine.timer = setInterval(pet, 900);
    }, 450);
  });
  touch.addEventListener("pointermove", (e) => { // 撫で始める前に動いたら、スクロールとみなす
    if (hold && !hold.petting && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 12) release();
  }, { passive: true });
  for (const type of ["pointerup", "pointercancel"]) addEventListener(type, release);
  touch.addEventListener("contextmenu", (e) => e.preventDefault()); // 長押しのメニューを出さない

  // PC：カーソルを往復させたら「撫でた」。横切っただけでは反応しない
  let stroke = { x: null, dir: 0, turns: 0, at: 0 };
  touch.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    const now = Date.now();
    if (now - stroke.at > 600) stroke = { x: e.clientX, dir: 0, turns: 0, at: now };
    stroke.at = now;
    const dx = e.clientX - stroke.x;
    if (Math.abs(dx) < 10) return;
    const dir = Math.sign(dx);
    if (stroke.dir && dir !== stroke.dir) stroke.turns++;
    stroke.dir = dir;
    stroke.x = e.clientX;
    if (stroke.turns < 2) return;
    stroke.turns = 0;
    pet();
  }, { passive: true });
  document.addEventListener("focusin", (e) => {
    updateTurn();
    if (!e.target.matches("input, select, textarea")) return;
    const r = e.target.getBoundingClientRect(); // キーボードで移ったときも、その欄を見る
    lookAt(r.left + r.width / 2, r.top + r.height / 2);
  });
  document.addEventListener("focusout", () => setTimeout(updateTurn));
  $("loginCard").addEventListener("input", updateTurn);
  $("loginCard").addEventListener("click", () => setTimeout(updateTurn));

  // 開発者アイコン：触ると特別なセリフ。ハクたんが見えない所にいるときは、小さいハクたんがアイコンから顔を出す
  const devBtn = $("devAvatar");
  const devTalk = $("devTalk");
  let devAt = 0;
  function peek() {
    const bot = front.cloneNode(true);
    bot.querySelectorAll("[style]").forEach((el) => el.removeAttribute("style"));
    devTalk.querySelector(".dev-bot").replaceChildren(bot);
    devTalk.hidden = false;
    tell(devTalk.querySelector(".dev-say"), pickLine(LINES.dev), () => { devTalk.hidden = true; });
  }
  function aboutDev() {
    devAt = Date.now();
    const r = front.getBoundingClientRect();
    const inView = mascot.offsetParent && r.top > -30 && r.bottom < innerHeight + 30;
    if (!inView || mascot.classList.contains("turned")) { // 壁を向いている間は、ログインの案内をさえぎらない
      peek();
      return;
    }
    devTalk.hidden = true;
    mascot.classList.remove("sleep");
    speak("dev", true);
    hearts();
  }
  devBtn.addEventListener("pointerenter", (e) => {
    if (e.pointerType === "mouse" && Date.now() - devAt > 2500) aboutDev();
  });
  devBtn.addEventListener("click", () => {
    if (Date.now() - devAt < 400) return; // カーソルを乗せた直後のクリックで、二重に話さない
    aboutDev();
    cry("pet");
  });

  // 放っておかれたときの行動。8秒で何かし始め、45秒で居眠りする
  const IDLE_MS = 8000;
  const SLEEP_MS = 45000;
  const MISS_MS = 40000;
  let activeAt = Date.now();
  let nextAt = 0;
  function look(x, y) {
    goal = { x, y };
    raf ||= requestAnimationFrame(draw);
  }
  const ACTIONS = [
    () => { // きょろきょろ
      [[-1, 0], [1, 0], [-0.7, -0.6], [0, 0]].forEach(([x, y], i) => setTimeout(() => {
        if (Date.now() - activeAt > IDLE_MS && !mascot.classList.contains("sleep")) look(x, y);
      }, i * 650));
    },
    () => { speak("yawn", false); mascot.classList.add("yawn"); },
    () => { speak("dance", true); mascot.classList.add("dance"); },
    () => speak("idle", false),
    () => speak("miss", false),
  ];
  let lastAction = -1;
  function act() {
    let i;
    do i = Math.floor(Math.random() * ACTIONS.length); while (i === lastAction);
    lastAction = i;
    ACTIONS[i]();
  }
  setInterval(() => {
    updateTurn(); // 自動入力など、イベントが届かない変化も拾う
    const now = Date.now();
    if (document.hidden || !mascot.offsetParent || document.querySelector("dialog[open]")) return;
    if (mood === "angry" || mood === "sulk") return;
    if (["turned", "sleep", "talk"].some((c) => mascot.classList.contains(c))) return;
    const idle = now - activeAt;
    if (idle > SLEEP_MS) {
      hush();
      setMood("");
      look(0, 0.3);
      put(say, "Zzz…");
      mascot.classList.add("sleep");
    } else if (now < nextAt) {
      return;
    } else if (idle > IDLE_MS) {
      act();
      nextAt = now + 6000 + Math.random() * 4000;
    } else if (now - touchedAt > MISS_MS && !document.activeElement.matches("input, select, textarea")) { // 使っているのに、しばらく触ってもらえない
      speak("miss", false);
      nextAt = now + MISS_MS;
    }
  }, 1000);
  function awake() {
    activeAt = Date.now();
    if (!mascot.classList.contains("sleep")) return;
    mascot.classList.remove("sleep");
    speak("wake", false);
    if (!calm.matches) body.animate([{ transform: "none" }, { transform: "translateY(-18px)" }, { transform: "none" }], { duration: 320, easing: "ease-out" });
  }
  for (const type of ["pointermove", "pointerdown", "keydown", "scroll"]) addEventListener(type, awake, { passive: true });
})();

// ---------- 再読み込みの前に、ロボットが止める ----------
// F5・Ctrl+R はロボットの確認を出す。ブラウザの更新ボタンや「閉じる」では独自の画面を出せないため、
// 失うものがあるときだけ、ブラウザ標準の確認を出す。
(() => {
  const dialog = $("reloadWarn");
  if (!dialog) return;
  let allowed = false;

  document.addEventListener("input", (e) => {
    if (!e.target.matches("textarea")) return;
    if (e.target.value.trim()) drafts.add(e.target);
    else drafts.delete(e.target);
  });
  function atRisk() {
    if (localSends > 0) return "send";
    for (const el of drafts) if (!el.value.trim() || !el.isConnected) drafts.delete(el); // 送信後に空になった欄など
    if (drafts.size) return "draft";
    if ([...document.querySelectorAll("#loginCard input")].some((el) => el.offsetParent && el.value)) return "login";
    return "";
  }

  const WORDS = {
    send: ["待って！まだ送ってる途中だよ！", "いま再読み込みすると、残りは送られません。"],
    draft: ["待って！書きかけが消えちゃうよ！", "入力した文章は保存されていません。"],
    login: ["待って！入力が消えちゃうよ！", "ログイン欄に入れた内容は、入れ直しになります。"],
    "": ["再読み込みするの？", "消えるものはないので、しても大丈夫です。"],
  };
  function ask() {
    const risk = atRisk();
    const [title, detail] = WORDS[risk];
    $("rwTitle").textContent = title;
    $("rwText").textContent = detail + (loginCard.classList.contains("hidden") && termsCard.classList.contains("hidden") ? "ログインと保護Bot は、そのまま続きます。" : "");
    const bot = document.querySelector("#mascot .mc-front")?.cloneNode(true);
    if (bot) {
      bot.querySelectorAll("[style]").forEach((el) => el.removeAttribute("style"));
      if (risk) bot.querySelector(".mc-mouth").setAttribute("d", "M74 96q6-8 12 0"); // 困った口
      $("rwBot").replaceChildren(bot);
    }
    dialog.classList.toggle("danger", !!risk);
    dialog.showModal();
    $("rwStay").focus();
  }
  $("rwStay").addEventListener("click", () => dialog.close());
  $("rwGo").addEventListener("click", () => {
    allowed = true;
    location.reload();
  });
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });

  addEventListener("keydown", (e) => {
    const reload = e.key === "F5" || ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "r");
    if (!reload) return;
    if (dialog.open && !e.repeat) { // もう一度押したら、そのまま再読み込みする
      allowed = true;
      return;
    }
    e.preventDefault();
    if (!dialog.open) ask();
  }, true);

  addEventListener("beforeunload", (e) => {
    if (allowed || !atRisk()) return;
    e.preventDefault();
    e.returnValue = ""; // 古いブラウザ向け
  });
})();

// ---------- ログインの枠のアニメーション（PC だけ） ----------
// 使い始めると、後ろに板が重なって厚みが出る。入力のじゃまになるので、文字を打つ面は動かさない
(() => {
  const fx = $("loginFx");
  const pc = matchMedia("(hover: hover) and (pointer: fine) and (min-width: 961px) and (prefers-reduced-motion: no-preference)");
  let flatTimer = 0;
  function raise() {
    const up = pc.matches && (loginBtn.disabled || loginCard.contains(document.activeElement));
    if (up === loginCard.classList.contains("up")) return;
    clearTimeout(flatTimer);
    if (up) {
      loginCard.classList.add("solid");
      loginCard.offsetWidth; // 板を出してから、ずらす
      loginCard.classList.add("up");
    } else {
      loginCard.classList.remove("up");
      flatTimer = setTimeout(() => loginCard.classList.remove("solid"), 520);
    }
  }
  loginCard.addEventListener("pointerdown", (e) => {
    if (!pc.matches || e.pointerType !== "mouse" || e.button !== 0) return;
    if (loginCard.classList.contains("up")) return; // 波は使い始めの1回だけ
    const r = loginCard.getBoundingClientRect();
    const wave = document.createElement("span");
    wave.className = "lc-wave";
    wave.style.left = `${e.clientX - r.left}px`;
    wave.style.top = `${e.clientY - r.top}px`;
    fx.append(wave);
    setTimeout(() => wave.remove(), 900);
  });
  loginCard.addEventListener("focusin", raise);
  loginCard.addEventListener("focusout", () => setTimeout(raise, 150)); // 欄を移る間に上下させない
  new MutationObserver(raise).observe(loginBtn, { attributes: true, attributeFilter: ["disabled"] });
  pc.addEventListener("change", raise);
})();
