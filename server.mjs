import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import qrcode from "qrcode";
import {
  Client,
  loginWithQR,
  loginWithAuthToken,
} from "@evex-dev/linejs";

function buildMessageWithGifLink(text, linkUrl, gifUrl) {
  return [text?.trim(), linkUrl?.trim(), gifUrl?.trim()].filter(Boolean).join("\n");
}

function extractUniqueUrls(text) {
  const matches = text.match(/https?:\/\/[^\s<>()]+/gi) ?? [];
  const cleaned = matches.map((url) => url.replace(/[.,!?;:'"\]}、。）」』]+$/g, ""));
  return [...new Set(cleaned)];
}

function printPreview(chatMid, message) {
  const urls = extractUniqueUrls(message);
  console.log("\n--- 送信プレビュー ---");
  console.log(`送信先 MID : ${chatMid}`);
  console.log(`文字数     : ${message.length}`);
  console.log("組み立てテキスト:");
  console.log(message);
  console.log("検出URL一覧:");
  if (urls.length === 0) console.log("  (URLなし)");
  else urls.forEach((url, i) => console.log(`  ${i + 1}. ${url}`));
  console.log("----------------------");
}

function createInitOptions() {
  return {
    fetch: globalThis.fetch.bind(globalThis),
    device: process.env.LINE_DEVICE?.trim() || "DESKTOPWIN",
  };
}

async function loginClient() {
  const token = process.env.LINE_AUTH_TOKEN?.trim();
  const init = createInitOptions();

  if (token) {
    console.log("LINE_AUTH_TOKEN でログイン中...");
    return await loginWithAuthToken(token, init);
  }

  console.log("QRコードログインを開始します...");
  return await loginWithQR(
    {
      onQr: async (url) => {
        console.log("\nLINE アプリで以下のQRコードを読み取ってください:");
        console.log(await qrcode.toString(url, { type: "terminal", small: true }));
      },
      onQR: async (url) => {
        console.log("\nLINE アプリで以下のQRコードを読み取ってください:");
        console.log(await qrcode.toString(url, { type: "terminal", small: true }));
      },
    },
    init
  );
}

async function sendToOpenChat(client, targetChatMid, text) {
  if (typeof client.sendCompactMessage === "function") {
    return await client.sendCompactMessage(targetChatMid, text);
  }
  throw new Error("sendCompactMessage が見つかりませんでした。");
}

async function confirmBeforeSend(rl, chatMid, initialMessage) {
  let message = initialMessage;
  while (true) {
    printPreview(chatMid, message);
    const answer = (await rl.question("送信しますか？ [y=送信 / n=キャンセル / e=テキスト編集]: ")).trim().toLowerCase();
    if (answer === "" || answer === "y" || answer === "yes") return { approved: true, message };
    if (answer === "n" || answer === "no") return { approved: false, message };
    if (answer === "e" || answer === "edit") {
      const edited = (await rl.question("修正後テキスト (空Enterで維持): ")).trim();
      if (edited) message = edited;
      continue;
    }
    console.log("y / n / e のいずれかを入力してください。");
  }
}

async function runInteractiveSender(client) {
  const rl = readline.createInterface({ input, output });
  try {
    const chatMid = (await rl.question("送信先チャットMID (例: c...): ")).trim();
    while (true) {
      const text = (await rl.question("本文 (exit で終了): ")).trim();
      if (!text) continue;
      if (text.toLowerCase() === "exit") break;
      const linkUrl = (await rl.question("リンクURL (任意・Enterでスキップ): ")).trim();
      const gifUrl = (await rl.question("GIF URL (任意・Enterでスキップ): ")).trim();
      const composed = buildMessageWithGifLink(text, linkUrl, gifUrl);
      const { approved, message } = await confirmBeforeSend(rl, chatMid, composed);
      if (!approved) {
        console.log("送信をキャンセルしました。");
        continue;
      }
      await sendToOpenChat(client, chatMid, message);
      console.log("送信しました。");
    }
  } finally {
    rl.close();
  }
}

async function main() {
  const client = await loginClient();
  if (!(client instanceof Client)) {
    console.log("ログイン戻り値の型:", typeof client, client?.constructor?.name);
  }
  if (!process.stdin.isTTY) {
    console.log("非対話環境のため待機モードで起動します（Render等）。");
    return;
  }
  await runInteractiveSender(client);
}

main().catch((err) => {
  console.error("起動・送信エラー:", err);
  process.exitCode = 1;
});

