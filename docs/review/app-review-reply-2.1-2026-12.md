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

---

## Notes 欄に入れる英文(4000文字以内に1本にまとめたもの。2026-12-22 追加。1.0.1 から)

App Store Connect の「App Review に関する情報」のメモ(Notes)の欄は4000文字まで。今までの英文(app-review-notes.md)と上の 2〜7 を足すと超えるため、両方の内容を1本にまとめた。**この欄の中身を全部消して、下の英文だけを貼る。** 約3,500文字。1.0.1 で変わった設定画面(「設定」の中にアカウント削除)と通知(9-1)も反映した。X のテストアカウントの ID・パスワードは今までどおりサインイン情報の欄にだけ書く。

```
GOKAKU TIMER (合格タイマー) - App Review Notes

1) PURPOSE / AUDIENCE
A study-time tracker for people in Japan preparing for a university entrance exam or a certification exam. The user sets a goal (total hours, exam date, daily minimum and target time) and records study time with an in-app timer. To fight procrastination, if the daily minimum is not met, the server posts a short fixed message to the user's own linked X account at 00:00 JST (public accountability). The post is a fixed template (no free text, no URL). Users cannot see other users' content in the app.

2) SIGN-IN
Only "Sign in with Apple" and "Sign in with Google" (no app-specific password). Please use your own Apple ID or Google account.

3) HOW TO USE
Launch the app -> choose "受験" (entrance exam) or "資格" (certification) -> enter the goal and daily times -> "OK、登録する" (Register) -> sign in -> purchase the subscription -> link an X account -> Home. Timer tab: start/stop study. Settings tab: goal numbers, change goal, settings (notification/post switches, re-link X, manage subscription, log out, delete account), contact/terms.

4) SUBSCRIPTION (SANDBOX)
An active auto-renewable subscription is required after goal setup (no free trial). One group "合格タイマー プレミアム":
- Monthly JPY 300 (com.jime0083.gokakuwatch.premium.monthly)
- Yearly JPY 3,000 (com.jime0083.gokakuwatch.premium.yearly)
Please use a Sandbox account. "購入を復元する" restores purchases. No other purchasable content.

5) X ACCOUNT LINK
After subscribing, the app opens X OAuth 2.0 (PKCE) in ASWebAuthenticationSession. This step cannot be skipped because public accountability is the core concept. A test X account is provided in Sign-In Information. After linking, the user allows or denies auto-posting; both lead to Home. Denying does not remove any paid feature (timer, progress and daily judgement keep working), so this is not a condition for using what was purchased (3.1.2(a)).

6) WHAT IS POSTED
At 00:00 JST the server judges the previous day. Only if study time was below the minimum AND posting is allowed AND X is linked AND the subscription is active, it posts:
"本日の最低目標学習時間を達成できませんでした / また明日から頑張ります / 勉強時間をフォロワーがチェック！ / 勉強をサボれなくするアプリ / #合格タイマー / #今月{N}回目 / #累計{M}回目"
(English: "I did not reach today's minimum study goal. I'll do my best again tomorrow. ... #GokakuTimer #ThisMonth N times #Total M times"). There is no manual post button, so a live post appears only after the scheduled time.

7) ACCOUNT DELETION (5.1.1(v))
Settings tab > "設定" > "アカウント削除". After re-authentication, the account and all data are deleted and the X token is revoked. The Apple subscription is not cancelled automatically; the screen says so and links to Apple's subscription management.

8) NOTIFICATIONS (local only)
"Are you studying?" check while the timer runs; a streak message every 5 consecutive days of meeting the minimum; a reminder in the evening if the minimum is not yet met (can be turned off in Settings).

9) LOCK SCREEN (iOS 18+)
A "合格タイマー" control can start the timer from the Lock Screen/Control Center; a Live Activity shows elapsed time with a stop button.

10) EXTERNAL SERVICES
Firebase Authentication, Cloud Firestore, Cloud Functions + Cloud Scheduler, Apple StoreKit 2 / App Store Server API / Server Notifications V2, X API. No AI services or third-party data providers.

11) REGION / REGULATION
Distributed in Japan only; Japanese UI; same features for all users. Not a regulated industry; no protected third-party material. Study-hour estimates are rough guidelines.
```
