<div align="center">

<img width="100%" alt="ByakuyaTool-Bot" src="https://github.com/user-attachments/assets/093774b2-71d1-488b-9161-0b0bdc327015" />

# ✦ ByakuyaTool-Bot ✦

自分の LINE アカウントからオープンチャットへメッセージを送信・管理するための<br>
**外部アプリケーション操作ツール**

<br>

<p>
  <img src="https://img.shields.io/badge/Node.js-LTS-0D1117?style=flat-square&logo=nodedotjs&logoColor=6EE7B7&labelColor=161B22" alt="Node.js">
  <img src="https://img.shields.io/badge/JavaScript-ES%20Modules-0D1117?style=flat-square&logo=javascript&logoColor=F7DF1E&labelColor=161B22" alt="JavaScript">
  <img src="https://img.shields.io/badge/Server-Node%20HTTP-0D1117?style=flat-square&logo=nodedotjs&logoColor=FFFFFF&labelColor=161B22" alt="Node HTTP">
  <img src="https://img.shields.io/badge/LINE-OpenChat-0D1117?style=flat-square&logo=line&logoColor=06C755&labelColor=161B22" alt="LINE OpenChat">
  <img src="https://img.shields.io/badge/Shortener-is.gd-0D1117?style=flat-square&logo=nodedotjs&logoColor=60A5FA&labelColor=161B22" alt="is.gd">
  <img src="https://img.shields.io/badge/Status-Unofficial-0D1117?style=flat-square&labelColor=161B22" alt="Unofficial">
</p>

<br>

<img width="128" alt="Byakuya" src="https://github.com/user-attachments/assets/95f157e1-1508-4133-a066-1378291c697a" />

<sub><strong>DEVELOPER</strong></sub><br>
**Byakuya**

</div>

<br>

> [!CAUTION]
> このツールは **自分の端末とアカウントだけで使う前提** です。<br>
> LINE のトークンなど認証情報を扱うため、外部にリンクやトークンを公開しないでください。

<div align="center">

**🔗 Tool Link**

ブラウザからすぐ開く場合は、下のボタンからアクセスしてください。

<p>
  <img src="./img/deco-left.gif" width="40" alt="arrow" align="middle" />
  &nbsp;
  <a href="https://linetool.onrender.com">
    <img src="https://img.shields.io/badge/ByakuyaTool--Bot-Open_App-111827?style=flat-square&logo=line&logoColor=06C755&labelColor=06C755&color=111827" alt="Open ByakuyaTool-Bot" align="middle" />
  </a>
</p>

<sub>※ 自分用の環境・アカウント以外ではログインしないでください。</sub>

</div>

---

## 📖 Usage

1. **LINEアカウント設定**
本ツールは **自分の端末とアカウントだけで使う前提** の非公式ツールです。
LINE の認証トークンやメールアドレスを扱うため、**共有 PC や第三者がアクセスできる環境では使用しないでください。**


## はじめに
![スクリーンショット 2026-12-25 111630.png](https://qiita-image-store.s3.ap-northeast-1.amazonaws.com/0/4033497/eaa784ca-d155-4de0-ab6a-6c609aaf4d2d.png)

**ByakuyaTool-Bot** は、自分の LINE アカウントからオープンチャットへメッセージを送信・管理するための外部アプリケーション操作ツールです。

- **リポジトリ**: [byakuya-121/LINETool](https://github.com/byakuya-121/LINETool)
- **Web 版リンク**: https://linetool.onrender.com

この記事では、本ツールの前提環境と基本的な操作手順をまとめます。

---

## 前提・環境設定
以下は本ツールを使用する上で基本的なアカウントの連携の仕方を教えます。
※この前提の設定をしないとアカウントとの連携ができないので気をつけてください⚠️

## 1.LINEのアカウント連携の流れ
・1LINEのアプリを開きます➡設定⚙の項目を選択➡個人情報の欄にあるアカウントを選択➡図1みたいにアドレスとパスワードを入力。

<img width="200" height="230" alt="image" src="https://github.com/user-attachments/assets/a6a46518-0879-4a00-aad9-15fb24a22f22" />

アカウント作りたての物では、LINEのセキュリティー上時間を置かなければ連携できない仕様になっているので焦らないように


・2.その下にスクロールするとログイン・セキュリティーの項目にあるログイン認証とパスワードでログインをONにします。(図2を参照)
<img width="200" height="230" alt="image" src="https://github.com/user-attachments/assets/ed3f36c0-8762-4045-95c4-593a65712375" />


 以上の項目を完了した上で、本ツールのリンク 🔗 [ツール先](https://linetool.onrender.com)をクリックしてください。
 ![image.png](https://qiita-image-store.s3.ap-northeast-1.amazonaws.com/0/4033497/619a637a-3545-4e91-a046-5f6406043c53.png)
 そうすると利用規約の内容が出てくるのでスクロールして頂きチェックマークをつけて同意して進むボタンを押してください。
 
押すと下👇のようなログイン認証画面に切り替わります。


aoutTokenでアクセスする場合にはログイン認証画面の上に認証トークン項目をクリックすると簡単に切り替わって入れて頂くと簡単にアクセス出来ます！
・メールとパスワードは最初に自分が設定したメールアドレスとパスワードを入力項目に入れて長押しボタンを長押しで押してログインしてください。
![image.png](https://qiita-image-store.s3.ap-northeast-1.amazonaws.com/0/4033497/c73c6948-02f2-4674-a876-a98df4f7d855.png)

長押しで押したら認証コードが表示されると思います。
LINEのアプリを開いて頂くと本人確認の認証画面(図3を参照👇)

認証コードは114514です。それ以外の入力数字はアクセス出来ません。
その後入力し本人確認ボタンを押すと外部ToolのByakuyaTool-Botと連携出来ます。
# アクセス後のツール内部👇
![image.png](https://qiita-image-store.s3.ap-northeast-1.amazonaws.com/0/4033497/78a4b08f-2e37-4e60-b6d1-e4ff61b67b6b.png)
　　　　　　　　　　　　　　　　　　　　　　　　　アカウント連携の仕方は以上です。


 **その他ツール・記録の確認**
   - アカウント情報（表示名・ステータスメッセージ・画像）の変更や、招待リンク/QR の作成ができます。
   - `is.gd` での URL 短縮（履歴・カスタムコード対応）や、起動中に届いた発言の `records/` への自動保存も利用できます。

---

## ✨ Features

| | 機能 | 概要 |
| :-: | :--- | :--- |
| 🔐 | **Login** | メールアドレス + パスワード（PIN 認証）、または認証トークンでのログイン |
| 👤 | **Account** | 表示名・ステータスメッセージ・プロフィール画像の確認と変更 |
| 🔗 | **Invite / QR** | 自分の LINE ID から招待リンクを生成し、QR コードで表示 |
| 💬 | **OpenChat List** | 参加中のオープンチャット一覧を表示し、送信先を選択 |
| 📨 | **Message Sender** | 1〜500 文字のメッセージ送信（オプションで署名を付与） |
| 🌐 | **URL Shortener** | `is.gd` を利用した URL 短縮（履歴保存・カスタムコード対応） |
| 📝 | **Message Records** | 起動中に受信した発言を `records/` に自動保存 |

---

## 🧰 Requirements

- **Node.js**（LTS 推奨）
- **npm**
- **LINE アカウント**

---

## 🚀 Quick Start

```powershell
# 1. 依存関係をインストール
npm install

# 2. サーバーを起動
npm start
```

起動後、ブラウザで以下を開きます。

```text
[http://127.0.0.1:3000](http://127.0.0.1:3000)
```

> [!TIP]
> ローカルだけで使う場合は、ホストを `127.0.0.1` に固定してください。
>
> ```powershell
> $env:HOST="127.0.0.1"; npm start
> ```

---

## 🗂️ Project Structure

```text
LINETool/
├── img/                    # 画像素材
├── records/                # 発言の記録（自動作成・Git 管理外）
├── index.html              # 画面の HTML
├── index.js                # フロントエンドの動作
├── server.mjs              # ローカルサーバー（API / 静的ファイル配信）
├── style.css               # スタイル（スマートフォン表示対応）
└── shortener-history.json  # 短縮 URL の履歴（自動作成・Git 管理外）
```

---

## 🔒 Data Handling

| データ | 保存・管理方法 |
| :--- | :--- |
| 🔑 **認証情報** | 通常は**ファイルに保存しません**。ログイン後の LINE クライアントはサーバーのメモリ上のみに保持 |
| 🛡️ **保護Bot の自動再開** | 本人が「止まっても自動で再開」をオンにして部屋を保護している間だけ、ログイン情報を AES-256-GCM で暗号化して `GUARD_DIR` に保存（鍵は `GUARD_KEY`）。オフかログアウトで削除 |
| 🔗 **短縮 URL 履歴** | `shortener-history.json` に保存（最大 100 件 / `.gitignore` 対象） |
| 📝 **発言の記録** | `records/` に保存（`.gitignore` 対象） |

---

## ⚠️ Notice

- LINE の利用規約と、各オープンチャットのルールを守って使用してください。
- 連続送信や大量の通知を発生させる使い方は避けてください。
- 認証トークンは他人に見せないでください。
- 本ツールは非公式であり、LINE 社とは関係ありません。

<br>

<div align="center">

<sub>Made with 🖤 by <strong>Byakuya</strong></sub>

</div>
