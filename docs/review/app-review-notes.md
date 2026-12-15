# 審査用メモ(App Review Information > Notes)下書き・タスク8-4

作成日: 2026-12-11
対象: App Store Connect の「App Review Information」の「Notes」欄に貼る英語の文。
日本語訳をあわせて記載する(審査担当者は英語を読むため、Notesには英語版だけを貼る)。

参照した仕様: requirements.md 2(ユーザー種別)、3-2(勉強時間の記録・ロック画面)、
3-3(達成判定とX投稿)、3-4(課金)、4-1(ログイン)、4-5(登録〜X連携)、4-7(アカウント削除)。

出典の確認状況について(2026-12-11 レビュー時点で更新): 下書き作成時点では本セッションに
Webページを取得する手段がなく、Apple公式のReview Guidelinesのページを直接確認できていなかった。
その後、メインエージェントが2026-12-11に公式ページ(https://developer.apple.com/app-store/review/guidelines/)
を取得して 2.1(a)・3.1.2(a)・3.1.2(c)・4.8 の内容を確認したため、下記「Apple App Review Guidelines
との対応」表はその内容を反映して更新した。5.1.1(v) は requirements.md 4-7(2026-10-14確認済み)の
出典をそのまま使用。3.1.2(c)のSchedule 2本文自体は未取得。

---

## Notes に貼る英文(下書き)

```
GOKAKU WATCH (合格ウォッチ) - App Review Notes

OVERVIEW
This app lets a student set a study-time goal (university entrance exam or
certification exam), track study time with an in-app timer, and automatically
posts to the user's own linked X (Twitter) account on any day the user's
minimum daily study-time goal was not met. The automatic post is the core
concept of the app (public accountability), so the X account link is a
required step during onboarding and cannot be skipped.

1) SIGN-IN / NO DEMO ACCOUNT
   The app only offers federated sign-in: "Sign in with Google" and
   "Sign in with Apple". There is no app-specific username/password, so we
   are not able to provide a demo account/password. Please sign in with
   your own Google account or Apple ID. No separate test account is needed
   for this step.

2) SUBSCRIPTION (REQUIRED, TESTABLE IN SANDBOX)
   After completing the goal-setup screens, the app requires an active
   auto-renewable subscription before any further feature can be used
   (no free trial). Two plans are offered in one subscription group:
   - Monthly: JPY 300 / month (com.jime0083.gokakuwatch.premium.monthly)
   - Yearly: JPY 3,000 / year (com.jime0083.gokakuwatch.premium.yearly)
   Please use a Sandbox Apple ID (configured on the test device, or entered
   when prompted by StoreKit) to complete a purchase. "Restore Purchases" is
   also available on this screen.

3) X (TWITTER) ACCOUNT LINK - REQUIRED STEP AND WHY
   Immediately after subscribing, the app opens an OAuth 2.0 (PKCE) sign-in
   to X using the system browser (ASWebAuthenticationSession). This step has
   no "skip" or "back" button by design, because the whole product concept
   is "your followers can see whether you studied enough" - without a linked
   X account the core feature does not exist. Please sign in with your own
   X account to continue. After linking, the app shows the connected
   account (icon and @username) and asks the user to allow or deny the
   auto-post permission; both choices lead to the Home screen.
   Regarding guideline 3.1.2(a): choosing "deny" here does not reduce any
   paid feature. The timer, the home-screen progress tracking, and the
   daily judgement all stay fully usable either way. The automatic post
   itself requires no action from the user or the subscriber - it is
   performed by our server, not something the user has to do in exchange
   for what they paid for. It is the product's core accountability
   mechanic (a feature the subscriber is choosing to use), not a task
   required to keep using the subscription.
   Note: A dedicated test X account for this review is provided in the
   App Review Information (Sign-In Information) fields. Please use it at
   the "Link X account" step.

4) WHAT GETS POSTED, AND WHEN
   At 00:00 Japan time (JST), the server judges the previous day. If the
   user's study time was below the configured daily minimum AND auto-post
   is allowed AND the X account is linked AND the subscription is active,
   the app posts the following text to X (no link/URL is included):

   本日の最低目標学習時間を達成できませんでした
   また明日から頑張ります
   勉強時間をフォロワーがチェック！
   勉強をサボれなくするアプリ
   #合格タイマー
   #今月{N}回目
   #累計{M}回目

   English translation of the template:
   "I did not reach today's minimum study-time goal.
   I'll do my best again starting tomorrow.
   Followers check your study time!
   An app that keeps you from slacking off.
   #GokakuTimer
   #ThisMonth {N} times
   #Total {M} times"

   {N} and {M} are counts of days the minimum goal was missed (this month /
   since the current goal started). This post happens automatically on the
   server at the daily 00:00 JST batch job; there is no manual "post now"
   button in the app, so a reviewer will not see a live post unless they
   wait for the scheduled time with a day that did not meet the goal. This
   is expected behavior, not a bug.

5) ACCOUNT DELETION (Guideline 5.1.1(v))
   Go to the "Settings" tab (bottom navigation) > "アカウント削除"
   (Account Deletion). The app asks the user to re-authenticate (Google or
   Apple sign-in) before deleting, then deletes the Firebase Authentication
   account and all associated Firestore data, and revokes the linked X
   token. This does not cancel the Apple subscription automatically; the
   confirmation screen says so and links to Apple's subscription management.

6) LOCK SCREEN CONTROL (iOS 18+)
   On iOS 18 or later, the user can add a "合格ウォッチ" (Gokaku Watch)
   control to the Lock Screen or Control Center (Settings > Control Center,
   or long-press the Lock Screen > Customize > Add a Control) to start the
   study timer without opening the app. While a session is running, a Live
   Activity shows "勉強中" (Studying), elapsed time, and a stop button on
   the Lock Screen. This requires an iOS 18+ device/simulator; on iOS 17 the
   app works without this control.

7) OFFLINE BEHAVIOR
   The in-app timer keeps recording start/stop even without network access;
   the app syncs pending records to the server once connectivity returns.

If anything above needs clarification, or a dedicated test X account would
help, please let us know.
```

---

## 日本語訳(社内確認用。Notesには貼らない)

```
合格ウォッチ - 審査用メモ

概要
このアプリは、受験(志望大学)または資格試験の目標勉強時間を設定し、アプリ内タイマーで
勉強時間を記録し、1日の最低勉強時間に届かなかった日に、連携した本人のXアカウントへ
自動で投稿します。この自動投稿(周囲の目による継続の後押し)がアプリの核心的な機能のため、
オンボーディング中のX連携はスキップできない必須ステップです。

1) ログイン・デモ用アカウントがない理由
   このアプリはGoogleログインとApple IDログイン(Sign in with Apple)のみを提供し、
   アプリ独自のユーザー名・パスワードはありません。そのためデモ用アカウント・パスワードは
   用意できません。審査担当者ご自身のGoogleアカウントまたはApple IDでログインしてください。
   この手順に別のテスト用アカウントは不要です。

2) サブスクリプション(必須・Sandboxでテスト可能)
   目標設定の画面を終えると、以降のすべての機能を使うには有効な自動更新サブスクリプションが
   必要です(無料トライアルなし)。1つのサブスクリプショングループに2つのプランがあります:
   - 月額: 300円/月(com.jime0083.gokakuwatch.premium.monthly)
   - 年額: 3,000円/年(com.jime0083.gokakuwatch.premium.yearly)
   テスト用デバイスに設定したSandbox Apple ID(または購入時にStoreKitから求められるもの)で
   購入を完了してください。この画面には「購入の復元」もあります。

3) Xアカウント連携 - 必須ステップとその理由
   サブスクリプション購入直後、システムの認証ブラウザ(ASWebAuthenticationSession)で
   XへのOAuth 2.0(PKCE)ログインを開きます。このアプリの核心的な仕組みが「フォロワーが
   勉強時間をチェックできる」ことであり、X連携なしでは中心機能そのものが成立しないため、
   この画面には意図的に「スキップ」「戻る」ボタンを置いていません。続けるには審査担当者
   ご自身のXアカウントでログインしてください。連携後、連携したアカウント(アイコン・
   @ユーザー名)を表示し、自動投稿を許可するかどうかを確認します。どちらを選んでもホーム
   画面に進みます。
   ガイドライン3.1.2(a)について: ここで「許可しない」を選んでも、有料機能は何も減りません。
   タイマー・ホーム画面の進捗表示・毎日の判定は、どちらを選んでも変わらず使えます。自動投稿
   自体も利用者が何か作業をして行うものではなく、サーバーが自動的に行うものです。つまり
   投稿は「支払った分を受け取るために利用者がしなければならない作業」ではなく、利用者が
   使うかどうかを選べるこのアプリの核心的な仕組みです。
   注記(2026-12-11 更新): 審査用の X のテストアカウントは用意済み(ユーザー報告)。ID・パスワードは App Review Information の Sign-In Information 欄に W10 でユーザーが入力し、このリポジトリには書かない。以下の旧記述は参考: 今回、審査専用のXテストアカウントは用意していません。審査をスムーズにするために
   専用のテストアカウントがあったほうがよければ、ご連絡いただければ用意します。

4) 投稿される内容とタイミング
   日本時間(JST)の毎日0:00に、サーバーが前日分を判定します。その日の勉強時間が設定した
   最低勉強時間に届かず、かつ自動投稿が許可されており、かつXが連携済みで、かつ
   サブスクリプションが有効な場合に、以下の文章をXに投稿します(URLは含みません):

   本日の最低目標学習時間を達成できませんでした
   また明日から頑張ります
   勉強時間をフォロワーがチェック！
   勉強をサボれなくするアプリ
   #合格タイマー
   #今月{N}回目
   #累計{M}回目

   {N}・{M}はそれぞれ「今月、最低勉強時間に届かなかった日数」「今の目標を始めてから
   最低勉強時間に届かなかった日数」です。この投稿はサーバー側の毎日0:00の定期処理で
   自動的に行われ、アプリ内に「今すぐ投稿」のような手動ボタンはありません。そのため、
   審査担当者が実際に目標未達成の日を経験し、日本時間0:00を待たない限り、投稿が
   行われる様子をその場で見ることはできません。これは不具合ではなく仕様どおりの動作です。

5) アカウント削除(ガイドライン5.1.1(v))
   下部タブの「設定」>「アカウント削除」から行います。削除前に本人確認(Googleまたは
   Appleの再ログイン)を求め、確認後にFirebase Authenticationのアカウントと関連する
   Firestoreのデータをすべて削除し、連携しているXのトークンも失効させます。これはApple
   側の自動更新サブスクリプションの解約を自動では行わないため、確認画面にその説明と
   Appleのサブスクリプション管理画面を開くボタンを置いています。

6) ロック画面コントロール(iOS18以降)
   iOS18以降では、設定アプリのコントロールセンターの編集、またはロック画面を長押しして
   「カスタマイズ」から、「合格ウォッチ」のコントロールをロック画面・コントロールセンターに
   追加できます。追加すると、アプリを開かずに計測を開始できます。計測中はロック画面に
   ライブアクティビティで「勉強中」の表示・経過時間・停止ボタンを表示します。この機能には
   iOS18以降の端末・シミュレータが必要です。iOS17ではこのコントロールなしでアプリは動作します。

7) オフラインの動作
   アプリ内タイマーは通信がなくても開始・停止を記録し、通信が復帰した時点でサーバーに
   未送信の記録を送ります。

上記について確認が必要な点、または審査専用のXテストアカウントが役立つ場合は、
お知らせください。
```

---

## Apple App Review Guidelines との対応(出典の確認状況)

| 項目 | 関連ガイドライン | URL | 確認状況 |
|------|-----------------|-----|---------|
| ログイン必須のアプリはデモ用アカウントか全機能デモモードを用意する | 2.1(a) Information Needed | https://developer.apple.com/app-store/review/guidelines/#information-needed | 2026-12-11、メインエージェントが公式ページで確認済み。本アプリはGoogle/AppleログインとX連携が必須でデモ用アカウント・デモモードはない。審査担当者自身のアカウントでのログインを前提とする(上記1・3)。審査用の X のテストアカウントは用意済み(2026-12-11 ユーザー報告)。資格情報は W10 で App Review Information に入力する |
| 支払った人は追加の作業(SNS投稿等)なしに支払った分の機能を受け取れる | 3.1.2(a) Apps offering auto-renewable subscriptions | https://developer.apple.com/app-store/review/guidelines/#subscriptions | 2026-12-11、メインエージェントが公式ページで確認済み。自動投稿はサーバーが自動で行い、利用者は何も作業しない。投稿許可を「許可しない」にしても有料機能(タイマー・ホーム・判定)はすべて使える(requirements 4-5の5)。Notesの3)にこの説明を追記済み(上記参照) |
| 購入前に得られるものを明示し、Apple Developer Program License AgreementのSchedule 2(更新・価格・解約)の内容を伝える | 3.1.2(c) Apps offering auto-renewable subscriptions | https://developer.apple.com/app-store/review/guidelines/#subscriptions | 2026-12-11、メインエージェントが公式ページで確認済み。課金画面(requirements 4-5の2)に価格・自動更新の説明文を表示し、Notesの2)にも価格・プランを明示。Schedule 2の正式な条文自体(ライセンス契約の文面)はこのタスクでは取得していない(未確認のまま) |
| Googleログインを主に使うなら名前とメールだけの同等ログインも出す(メール非公開可・広告追跡なし) | 4.8 Sign in with Apple | https://developer.apple.com/app-store/review/guidelines/#sign-in-with-apple | 2026-12-11、メインエージェントが公式ページで確認済み。Sign in with AppleはrequestedScopesにEMAILのみを指定し氏名は要求しない(src/features/account/appleSignIn.ts)。Appleの「メールを非公開」機能で中継アドレスにできる(privacy-policy.html (1))。Firebase Analytics・Crashlytics・広告SDKは組み込んでおらず広告用追跡もしない。これによりSign in with Appleが4.8の要件を満たすと判断できる |
| アカウント削除をアプリ内に用意する | 5.1.1(v) Account Deletion | https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion | requirements.md 4-7(2026-10-14確認済み)の出典をそのまま使用。本タスクで再取得はしていない |

## 未解決の懸念点・ユーザーに決めてほしい点

1. **(解決 2026-12-11: ユーザーが X のテストアカウントを用意済み。W10 で入力)審査専用のXテストアカウントを用意するか**: 今の仕様では、審査担当者は自分自身の
   Xアカウントでログインして連携する必要がある(デモ用アカウントがない)。これはApple審査で
   よくある形(SNS連携アプリの多くが審査担当者自身のアカウントでのログインを前提にしている)
   だが、確実にスムーズにしたい場合は、審査用に専用のXアカウント(ユーザー名・パスワード)を
   用意してNotesに記載する方法もある。用意するかどうかはユーザー判断
2. **投稿内容を審査担当者がその場で確認できない**: 自動投稿は日本時間0:00の定期処理のみで
   発生し、アプリ内に手動投稿ボタンはない。Notesで仕様どおりの動作であることを説明したが、
   それでも審査で質問が来る可能性がある
3. **3.1.2(a)は実質的に満たしていると考えられるが、審査担当者が誤解する可能性は残る**: 課金の
   直後にX連携(スキップ不可)が続く画面構成のため、「投稿のために連携を強制されている」と
   見える可能性がある。Notesの3)に「許可しない」を選んでも有料機能は減らないことを明記したが、
   それでも質問が来た場合にすぐ説明できるよう、ユーザー自身もこの論点を把握しておくことを推奨する
4. 上記ガイドライン表のうち 2.1(a)・3.1.2(a)・3.1.2(c)・4.8 は、2026-12-11にメインエージェントが
   Apple公式ページ(https://developer.apple.com/app-store/review/guidelines/)で確認した内容を反映した。
   3.1.2(c)のSchedule 2の正式な条文(Apple Developer Program License Agreement本文)自体は
   本タスクでは取得していないため、その文面だけは未確認のまま残る
