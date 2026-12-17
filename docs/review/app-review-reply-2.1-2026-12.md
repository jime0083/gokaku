# App Review への返信(Guideline 2.1 - Information Needed。2026-12 受信)

Apple の依頼: 下の 1〜7 を App Store Connect の返信(App Review のメッセージ)で送り、同じ内容を
「App Review に関する情報」の Notes 欄にも追記する。アプリのコードの修正は不要。

- 1 は画面録画(ユーザーが実機で撮る)。手順は下の「画面録画の撮り方」。
- 2〜7 は下の英文をそのまま使う(返信と Notes の両方)。Notes 欄には今の英文(app-review-notes.md)の後に足す。
- 審査用の X のテストアカウントの ID・パスワードは、今までどおり Sign-In Information 欄にだけ書く(ここには書かない)。

---

## 返信に貼る英文(2〜7)

```
Thank you for reviewing our app. Please find the requested information below.
A screen recording captured on a physical iPhone is attached (item 1).

1) SCREEN RECORDING
   Attached. It was captured on a physical iPhone running the latest iOS, and
   starts from launching the app. It shows: goal setup (onboarding), sign-in
   (Sign in with Apple), purchasing the subscription (Sandbox), linking an X
   account, using the study timer, the Settings screen, and account deletion.
   The app has no user-generated content shared with other users (see 2).

2) PURPOSE AND TARGET AUDIENCE
   Gokaku Timer (合格タイマー) is a study-time tracker for people in Japan who
   are preparing for a university entrance exam or a certification exam.
   The user sets a goal (total study hours and the exam date) and a minimum
   and a target study time per day, then records study time with the in-app
   timer. The problem it solves is procrastination: if the user does not reach
   the daily minimum, the app automatically posts a short fixed message to the
   user's own linked X account at 00:00 Japan time, so the user's followers can
   see it. This public accountability helps the user keep studying every day.
   The post is a fixed template written by us (no free text, no URL); users
   cannot see or interact with other users' content inside the app.

3) HOW TO SET UP AND ACCESS THE MAIN FEATURES
   - Launch the app and complete the goal setup (choose "受験" (entrance exam)
     or "資格" (certification), enter the goal and daily times), then tap
     "OK、登録する" (Register).
   - Sign in with Apple or Google. The app has no app-specific username and
     password; please use your own Apple ID or Google account.
   - Purchase the subscription on the "合格タイマー プレミアム" screen with a
     Sandbox account (monthly or yearly). "購入を復元する" restores purchases.
   - Link an X account. A test X account for review is provided in the
     Sign-In Information fields of App Review Information.
   - Home: progress toward the goal. Timer tab: start/stop the study timer.
     Settings tab: edit goal numbers, change the goal, notification/post
     settings, subscription management, log out, and delete the account
     ("アカウント削除").
   No sample files are needed.

4) EXTERNAL SERVICES USED
   - Firebase Authentication (Google sign-in and Sign in with Apple)
   - Cloud Firestore (user data: goals, study records)
   - Cloud Functions for Firebase and Google Cloud Scheduler (daily judgement
     at 00:00 JST and posting to X)
   - Apple StoreKit 2 and the App Store Server API / App Store Server
     Notifications V2 (subscription purchase and status)
   - X API (OAuth 2.0 with PKCE for account linking, and posting the daily
     message to the user's own account)
   - Local notifications on the device (the "are you studying?" check while
     the timer is running)
   We do not use any AI services or third-party data providers.

5) REGIONAL DIFFERENCES
   The app is distributed in Japan only, and its user interface is in
   Japanese. Its features and content are the same for all users; there are
   no region-specific features.

6) REGULATED INDUSTRY / PROTECTED THIRD-PARTY MATERIAL
   Not applicable. The app does not operate in a regulated industry and does
   not include protected third-party material. The study-time estimates shown
   during goal setup are rough general guidelines written by us.

7) IN-APP PURCHASES
   One auto-renewable subscription group ("合格タイマー プレミアム") with two
   plans, both unlocking all features of the app:
   - Monthly: JPY 300 / month (com.jime0083.gokakuwatch.premium.monthly)
   - Yearly: JPY 3,000 / year (com.jime0083.gokakuwatch.premium.yearly)
   There is no free trial and no other purchasable content.
```

---

## 画面録画の撮り方(1。ユーザーが行う)

Apple の条件: 実機・最新の iOS・アプリの起動から始める・普段の使い方を見せる。アカウントの登録・ログイン・
アカウント削除、有料の機能の利用を含める。

1. iPhone の iOS を最新にする(設定 > 一般 > ソフトウェアアップデート)
2. 審査に出したものと同じビルド(1.0.0 (1))を入れる。Xcode で入れたアプリは、提出後に直したところ
   (9-0・9-1 など)が入っているので使わない。App Store Connect の TestFlight で、自分を内部テスターにして
   ビルド 1.0.0 (1) を入れる(内部テストは Apple の審査なしで使える。TestFlight のアプリでの購入は
   Sandbox で行われ、お金はかからない)。今入っているアプリは先に削除する
3. 録画を始める(コントロールセンターの画面収録ボタン)。録画にはメールアドレスなどが写るので、
   審査用・テスト用のアカウントを使う
4. 録画する流れ:
   アプリを起動 → 「はじめる」 → 目標の種類・目標の入力 → 「OK、登録する」 → Apple でサインイン
   → 課金画面で月額か年額を「購入する」(Sandbox) → X 連携(審査用の X のテストアカウント)
   → 投稿の許可を選ぶ → ホーム → タイマーで開始・停止 → 設定タブを開く
   → 「アカウント削除」→ 本人確認 → 削除が終わって最初の画面に戻る
5. 録画を止め、写真アプリから動画を App Store Connect の返信に添付する
   (添付できる動画の大きさの上限は未確認。大きすぎる場合は編集で短くする)
