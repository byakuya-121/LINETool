<div align="center">

<img width="2000" height="257" alt="image" src="https://github.com/user-attachments/assets/093774b2-71d1-488b-9161-0b0bdc327015" />

# ✦ LINE Openchat Sender ✦
<p>
  <img src="https://img.shields.io/badge/Node.js-LTS-1F2937?style=flat-square&logo=nodedotjs&logoColor=6EE7B7&labelColor=111827" height="40" alt="Node.js">
  <img src="https://img.shields.io/badge/LINE-OpenChat-1F2937?style=flat-square&logo=line&logoColor=06C755&labelColor=111827" height="28" alt="LINE">
  <img src="https://img.shields.io/badge/Mode-Local%20Only-1F2937?style=flat-square&logoColor=FCD34D&labelColor=111827" height="28" alt="Local Only">
  <img src="https://img.shields.io/badge/Status-Unofficial-1F2937?style=flat-square&labelColor=111827" height="28" alt="Unofficial">
  <img src="https://img.shields.io/badge/JavaScript-ES%20Modules-1F2937?style=flat-square&logo=javascript&logoColor=F7DF1E&labelColor=111827" height="28" alt="JavaScript">
  <img src="https://img.shields.io/badge/Server-Node%20HTTP-1F2937?style=flat-square&logo=express&logoColor=FFFFFF&labelColor=111827" height="28" alt="Express">
  <img src="https://img.shields.io/badge/Feature-QR%20Code-1F2937?style=flat-square&logo=qrcode&logoColor=FFFFFF&labelColor=111827" height="28" alt="QR Code">
  <img src="https://img.shields.io/badge/Shortener-is.gd-1F2937?style=flat-square&logoColor=60A5FA&labelColor=111827" height="28" alt="is.gd">
</p>

****
自分の LINE アカウントから、オープンチャットへメッセージを送るための **外部アプリケーション操作ツール** です。


<img width="300" height="306" alt="image" src="https://github.com/user-attachments/assets/95f157e1-1508-4133-a066-1378291c697a" />

**開発者 : Byakuya**

</div>

> [!CAUTION]
> このツールは **自分の 端末とアカウントだけで使う前提** です。LINE のトークンなど認証情報を扱うため、外部にリンクやTokenを公開しないでください。
---
<img width="498" height="498" alt="image" src="https://github.com/user-attachments/assets/c1d334f8-bd7f-43bd-9f00-2e8288ecfc04" />

## ✨ 主な機能

| | 機能 | できること |
| :-: | --- | --- |
| 🔐 | **ログイン** | メールアドレス + パスワード、または認証トークン。パスワードの場合は画面に出る PIN を LINE アプリで入力 |
| 👤 | **アカウント編集** | 表示名・ステータスメッセージ・プロフィール画像の確認と変更 |
| 🔗 | **招待リンク / QR** | 自分の LINE ID から招待リンクを作成し、QR コードで表示 |
| 💬 | **オープンチャット一覧** | 参加中のオープンチャットを表示し、送信先を選択 |
| 📨 | **メッセージ送信** | 1〜500 文字。オプションで署名を付与 |
| 🔗 | **短縮 URL** | is.gd で URL を短縮。履歴保存・カスタムコード対応 |
| 📝 | **発言の記録** | 起動中に届いた発言を `records/` に保存 |

---

## 🧰 必要な環境

- **Node.js**（LTS 推奨）
- **npm**
- **LINE アカウント**

---

## 🚀 クイックスタート

**1. 依存関係をインストール**

```powershell
npm install
```

**2. 起動**

```powershell
npm start
```

**3. ブラウザで開く**

```
http://127.0.0.1:3000
```

> 💡 ローカルだけで使うなら、ホストを `127.0.0.1` に固定してください。
>
> ```powershell
> $env:HOST="127.0.0.1"; npm start
> ```

---

## 🗂️ ファイル構成

| ファイル | 役割 |
| --- | --- |
| `server.mjs` | ローカルサーバー（API と静的ファイルの配信） |
| `index.html` | 画面の HTML |
| `index.js` | 画面の動作（フロントエンド） |
| `style.css` | スタイル（スマートフォン表示を含む） |
| `img/` | 画像素材 |
| `records/` | 発言の記録（自動作成・Git 管理外） |
| `shortener-history.json` | 短縮 URL の履歴（自動作成・Git 管理外） |

---

## 🔒 保存されるデータ

| データ | 扱い |
| --- | --- |
| 🔑 認証情報 | **ファイルには保存しません**。ログイン後の LINE クライアントはサーバーのメモリ上にだけ保持 |
| 🔗 短縮 URL の履歴 | `shortener-history.json` に保存（最大 100 件） |
| 📝 発言の記録 | `records/` に保存 |

`records/` と `shortener-history.json` は `.gitignore` で Git の管理対象から外しています。

---

## ⚠️ 注意事項

- LINE の利用規約と、オープンチャットのルールを守って使ってください。
- 連続送信や大量の通知を発生させる使い方は避けてください。
- 認証トークンは他人に見せないでください。
- 本ツールは非公式です。LINE 社とは関係ありません。

---

<div align="center">

Made with 🖤 by **Byakuya**

</div>
