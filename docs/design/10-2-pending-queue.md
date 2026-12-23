# 10-2a 調査・設計: 送れなかった計測の操作の溜め場所の一本化

【調査・検証】タスク。コードは変更していない(読み取りのみ)。Emulator・シミュレータ・xcodebuild は使っていない。

関連: requirements.md 3-2(78〜100行、「送れなかった操作は App Group に溜め」「送れなかった操作の溜め場所は、当面アプリ(JS)とロック画面(Swift)で別々のままにする(一本化は Phase 10)」)、12章(641行、Phase 10 の項目)。progress.txt 10-2・10-2a。problem.txt P-215(ロック画面で止めた計測は、送信が終わるまでホームの積み上げに入らない。本タスクの直接の動機)。

## 0. 読んだコード(根拠)

- JS側: `src/features/timer/studyEventQueue.ts`(列そのもの。AsyncStorage)、`studyEventSender.ts`(送信・再送・列への出し入れ)、`lockscreenSync.ts`(アプリ⇔ロック画面の計測中状態の橋渡し)、`storage.ts`
- Swift側: `targets/_shared/StudySyncCore.swift`(`StudySyncQueue`・`StudySyncAPI`・`StudySyncActiveSession`・`StudySyncSharedState` 等)、`StudySyncAccountGate.swift`(App Group を跨ぐファイルロック)、`StudySyncAccountOperations.swift`(ログアウト・削除時の drain/cleanup)、`StudySyncConstants.swift`(キー・上限値)、`targets/_shared/StudyLiveActivityIntent.swift`(ロック画面コントロール・ライブアクティビティの Start/StopIntent)、`modules/study-sync/ios/StudySyncModule.swift`(JSブリッジ)、`modules/study-sync/ios/StudySyncAppDelegateSubscriber.swift`(起動時フラッシュ)
- サーバー: `functions/src/studySession/recordStudyEvent.ts`(Callable。JS→Firestore)、`functions/src/nativeSync.ts`(HTTPS。Swift→Firestore)、どちらも共通処理 `functions/src/studySession/recordStudySessionEvent.ts` を呼ぶ
- つながり: `src/features/goals/goalReplacementFlow.ts`(6-3a 目標そのものの変更)、`src/features/account/accountActionService.ts`(6-4 ログアウト・アカウント削除)、`src/features/home/homeDataRepository.ts`(8-6f-3。ホームの積み上げへの反映)
- テスト: `src/features/timer/__tests__/studyEventQueue.test.ts`・`studyEventSender.test.ts`、`native-tests/gokaku-shared-tests/Tests/GokakuSharedCoreTests/StudySyncQueueTests.swift`、`functions/src/__tests__/nativeSync.test.ts`・`recordStudyEvent.test.ts`

## 1. 今の作りのまとめ

### 1.1 JS側(アプリ内タイマー): `studyEventQueue.ts` + `studyEventSender.ts`

- **データの形**: `PendingStudyEvent = { uid?, sessionId, action: 'start'|'stop'|'confirm', clientTimeMs, idempotencyKey, checkEnabled? }`(`start` だけ `checkEnabled` 必須)。`goalId` は列には持たず、送信の直前に `fetchActiveGoalId()` で「今の目標」を読んで付ける
- **書く場所**: `AsyncStorage` のキー `timer:studyEventQueue:v1`(JSON配列、1個のキーに全件)
- **読む場所**: 同じキー。`loadStudyEventQueue`(送信層専用)・`loadPendingStopSessionIds`(ホームのデータ読み込みが読み取り専用で使う。8-6f-3)
- **送る経路**: JSから Cloud Functions の Callable `recordStudyEvent`(`functions/src/studySession/recordStudyEvent.ts`)へ送り、共通処理 `recordStudySessionEvent` が Firestore `users/{uid}/sessions` に保存する。`source: 'app'` 固定
- **送る順番**: 列の先頭から「本人(`expectedUid`)の操作」を1件ずつ探して送り、送れたら消して次へ進む古い順の逐次処理(`drainStudyEventQueue` の `for(;;)` ループ)。他UID・uidなし(legacy)の項目は読み飛ばして残す(problem P-180)
- **重なり・二重送信の防ぎ方**:
  - 単一JSプロセス内: `runExclusive`(Promiseチェーンによる簡易ロック)で読み→変更→書きを直列化。`flushing` フラグで同時に2系統のflushが走らない
  - サーバー側: `idempotencyKey` で `recordStudySessionEvent` が同じ操作の二重記録を防ぐ(送信は成功したが応答が届く前にアプリが落ちた、等で同じキーが再送されても安全)
- **失敗時の扱い**: `isPermanentFailure`で判定。`invalid-argument` と `resource-exhausted`(reason: `confirmation-limit-exceeded`)は送り直しても変わらないため列から外す(`dropped`)。それ以外(認証切れ・通信エラー・`rate-limited` 等)は列に残す(`kept`)
- **フラッシュのきっかけ**: アプリ起動時・他アプリから戻ったとき(AppState active)・次の操作時(`enqueueAndSendStudyEvent` が積んだ直後に自分で呼ぶ)。`useTimerSession.ts` が配線
- **関連する決まり**: `loadPendingStopSessionIds` はホーム(`homeDataRepository.ts`)が「まだサーバーに届いていない停止」を積み上げ時間に足すために読む(P-214の修正、8-6f-3)。このおかげでJS側の未送信停止はホームにすぐ反映される(Swift側は反映されない=P-215)

### 1.2 Swift側(ロック画面): `StudySyncQueue`(`targets/_shared/StudySyncCore.swift`)

- **データの形**: `StudySyncQueueItem = { event: StudySyncEvent, waitingForToken: Bool }`。`StudySyncEvent = { uid, sessionId, goalId, action, clientTimeMs, idempotencyKey, checkEnabled? }`。JS側と違い **`goalId` を操作の時点でイベントに埋め込む**(`StudySyncSharedState.currentGoalId()` を読んで作る。アプリが `setCurrentGoalId`/`setCurrentGoalIdForAccount` で書いた値)
- **書く場所**: App Group の `UserDefaults`/`CFPreferences`(`group.com.jime0083.gokakuwatch`、キー `studySync.pendingEvents.v1`)。配列全体を1個のキーに保存(`CFPropertyList` の `[Data]`、各要素はJSONエンコードした1件)。上限200件(超えたら古いものから捨てる)
- **読む場所**: 同じキー。`peekAll`/`peekAllSynchronizedUnlocked`(空にしない読み出し)・`replaceAll`(1回で丸ごと書き戻し)・`count`/`waitingForTokenCount`(件数だけ)
- **送る経路**: Swiftから直接 HTTPS(`URLSession`)で Cloud Functions の `nativeSync`(`functions/src/nativeSync.ts`)へ POST。Authorization ヘッダーに Keychain のデバイストークンを付ける。`nativeSync` も同じ共通処理 `recordStudySessionEvent` を呼ぶ(`source: 'lockscreen'` 固定)
- **送る順番**: `flushUnlocked` が溜まっている項目を古い順に見て、`shouldSend` に合うものだけ送る。送信を試みて「送り直す」か「トークンを待つ」になった時点でそれ以降は試みず残す(後続も同じ原因で失敗する見込みのため)。「捨てる」になった項目だけは残さず、後続は引き続き試みる。計算し終えた新しい列を最後に1回だけ `replaceAll` で書き戻す(途中経過を書かない。実機での書き戻し前のプロセス終了対策。5-3c-6)
- **重なり・二重送信の防ぎ方**:
  - プロセスを跨ぐロック: `StudySyncAccountGate`(App Group 内の lockfile を `flock` で排他)。メインアプリ・ウィジェット拡張・Intent 拡張はそれぞれ別プロセスだが、全ての App Group 読み書き(`withNormalOperation`/`withAccountOperation`)がこのロックを通る
  - サーバー側: JSと同じ `idempotencyKey` によるべき等性
- **失敗時の扱い**: `StudySyncPostResult`(`success`/`retry`/`discard`/`waitingForToken`)。401は「トークンを待つ」印を付けて残し、`setAuthContext` で新しいトークンを保存した直後だけ送り直す(`flushWaitingForToken`)。400/413/429(confirmation_limit_exceeded)は捨てる。429(rate_limited・理由不明)/500/その他/通信エラーは送り直す
- **フラッシュのきっかけ**: アプリ起動時(`StudySyncAppDelegateSubscriber.didFinishLaunchingWithOptions` が fire-and-forget で呼ぶ)。それ以外は **アプリの通常動作からは呼ばれていない**(`flushQueue`/`getPendingQueueCount` を呼ぶのは `src/app/dev-lockscreen-spike.tsx` という開発用の確認画面だけ)。実際に送信を試みるのは `StartStudyIntent`/`StopStudyIntent`(`StudyLiveActivityIntent.swift`)が操作ごとに `StudySyncAPI.sendUnlocked` を呼ぶときと、起動時フラッシュのときだけ

### 1.3 二つの経路のサーバーへの合流点

JS(Callable `recordStudyEvent`)・Swift(HTTPS `nativeSync`)のどちらも、**最終的には同じ共通処理 `recordStudySessionEvent`(`functions/src/studySession/recordStudySessionEvent.ts`)を呼び、同じ `users/{uid}/sessions` に保存する**。保存先・時刻補正・二重記録防止・`confirmations` 上限はすでに1か所にまとまっている。今回一本化すべきなのは**サーバーへ届く前の、端末上の「溜め場所」**(AsyncStorageのキュー ⇔ App GroupのUserDefaultsキュー)の部分で、サーバー側の共有ロジックには手を入れる必要がない

### 1.4 既存のつながり・既知のギャップ

- **6-3a(目標そのものの変更。`goalReplacementFlow.ts`)**: 「記録を混在させないため、旧目標の**JS送信待ち**を同期できてから切り替える」(requirements.md 431行)。実装(`submitGoalReplacement`)も `flushStudyEventQueue` → `loadStudyEventQueue` が空であることだけを確認しており、**Swift側の `StudySyncQueue` の残件は確認していない**。計測中かどうかは両方確認している(`native().getActiveSession()` も見る)が、送信待ちの残件チェックはJSのみ。これは仕様どおり(requirements.md の記述が「JS送信待ち」と明記)であり不具合ではないが、Swift側に溜まっている操作の `goalId` は切り替え前の目標IDのまま送信される(5章で確かめた事実を参照。この動きは2026-12-23 ユーザー決定により変更せず受け入れる)
- **8-6f-3(ホームの積み上げ)**: `homeDataRepository.ts` が JS の `loadPendingStopSessionIds` を見て、まだサーバーに届いていない「停止」を積み上げ時間に加える。Swift側の未送信の停止はこの一覧に入らないため、ロック画面で止めた直後に圏外などで送信が遅れると、ホームを開いても積み上げに反映されない(**P-215。本タスクの動機**)
- **6-4(ログアウト・アカウント削除)**: JS・Swift それぞれ独立に「残件ゼロ」を確認してから消去に進む(`accountActionService.ts` の `flushPendingRecords` がJSの列を、`StudySyncAccountOperations.drain`/`inspect` がSwiftの列を、それぞれ担当。オーケストレーションは `createAccountActionFlow` が両方呼ぶ)。こちらは両方チェックされている

## 2. 一本化の案

いずれの案も、サーバー側(`recordStudySessionEvent` 共通処理・Firestore保存)は変更しない。変わるのは「端末上でどこに溜め、どちらの経路で送るか」だけ。

### 案A: Swift の App Group に寄せる(JSの `studyEventQueue.ts` を廃止し、JSもApp Group経由で溜める)

- **概要**: JSの「開始・停止・確認」操作も、`StudySyncModule`(Expo Module)経由で App Group の `StudySyncQueue` に積む。送信そのものも Swift 側(`StudySyncAPI`。HTTPS直叩き、デバイストークン認証)に一本化する。JSは `enqueueAndSendStudyEvent` の代わりに `StudySync.enqueueAndFlush(...)` のようなブリッジ関数を呼ぶだけになり、`recordStudyEvent`(Callable)経路は使わなくなる(JS由来の `source: 'app'` も `nativeSync` が担うか、`source` の送り方を見直す必要がある)
- **移し替え**: 既存のAsyncStorageの列にある未送信分は、初回起動時にJSが読み出して `StudySync` へ渡し切ってから `studyEventQueue.ts` を空にする、という移行コードが要る(片方向の一度きりの移行)
- **古い版との食い違い**: 旧バージョン(AsyncStorage+Callable)のまま残っている端末では、新バージョンへの更新後に未送信分の移行コードが走る前提。移行コード自体にバグがあると、更新直後に送信待ちが消える・重複するおそれがある
- **壊れるおそれ**:
  - JSから見える操作は少なくとも1回Swiftブリッジを経由する必要があり、アプリ起動直後にネイティブモジュールの初期化が間に合わない・例外を投げるケースの扱いを新たに作り込む必要がある(今は `lockscreenSync.ts` が「Swift呼び出し失敗は無視してJSの計測は止めない」という前提で作られているが、一本化後は送信そのものがSwift頼みになるため、その前提と矛盾する)
  - JS Callable(`recordStudyEvent`)は Firebase Auth の IDトークンで認証しており、アプリの認証状態を素直に使える。Swiftのデバイストークン認証に一本化すると、JS発の操作もトークンの発行・失効・作り直し(30日、7日前更新等。requirements 3-2)のタイミングに依存するようになり、今はCallable経由では意識していなかった失敗パターン(401・トークン未発行)がJSの通常操作にも及ぶ
  - `source`(`app`/`lockscreen`)の区別・`checkEnabled` の受け渡し等、既存のテスト(`recordStudyEvent.test.ts`)が前提にしている境界が変わる
- **テストの方法**: Swift側は既存の `StudySyncQueueTests.swift`・`native-tests` を拡張。JS側は `studyEventSender.ts` 相当のロジックがほぼ無くなるため、Jestのテストは「ブリッジ呼び出しが正しい引数で行われたか」程度になり、実質的な再送ロジックの検証はSwiftのXCTestに寄る。Emulatorでの `nativeSync` の結合テストはそのまま使える

### 案B: JS(AsyncStorage)に寄せる(Swiftの `StudySyncQueue` を廃止し、ロック画面の操作もJSに引き渡す)

- **概要**: ロック画面(`StartStudyIntent`/`StopStudyIntent`)は、操作をその場で `nativeSync` へ送らず、App Groupの別キー(溜め場所専用ではなく「アプリが次に開かれたときに処理する1件の受け渡し」用)に置くだけにする。実際の送信・再送はアプリが起動したとき(フォアグラウンド復帰時)にJSが App Group を読み、`studyEventQueue.ts` に合流させてから今まで通り `recordStudyEvent`(Callable)で送る
- **移し替え**: Swiftの既存キュー(`StudySyncQueue`)に残っている未送信分を、アプリ更新後の初回起動時にJSが読み出して `studyEventQueue.ts` に合流させる一度きりの移行処理が要る
- **古い版との食い違い**: 旧バージョンの端末はロック画面からの操作を直接送り続けるため、新旧混在の間はサーバーに `source: 'lockscreen'` の記録がそのまま来るケースと、JS経由で `source: 'app'`(または新しい値)として来るケースが混在する。強制アップデートを作らない方針(requirements.md 625行、休みの曜日の件と同じ考え方を踏襲するなら)だと、この混在は長く残る
- **壊れるおそれ**:
  - requirements.md 3-2 は「ロック画面・通知アクションでの開始・停止・確認応答は、**アプリを開かなくてもサーバーに記録される**こと(0:00 の判定に反映するため)」と明記している。アプリが開かれるまで送信しない設計は、**この要件に反する**(アプリを長時間開かない場合、0:00の判定にロック画面の操作が反映されない)。案Bはこの仕様を変えない限り採用できない
  - ライブアクティビティの停止ボタン・ロック画面コントロールはシステムが提供する短命な実行環境(Intent)で動くため、そこから長時間の再試行はできない。「その場で送る」をやめると、既存の `waitingForToken`(401への対応)等の仕組みも作り直しになる
- **テストの方法**: JS側は既存の `studyEventQueue.test.ts`・`studyEventSender.test.ts` を拡張。Swift側は「App Groupに置くだけ」になるので関連テストは縮小する
- **推奨しない理由(先に書く)**: 上記の通り requirements.md の明文の要件(アプリを開かなくてもサーバーに記録される)と矛盾するため、仕様変更をユーザーに確認しない限り選べない

### 案C: どちらも今の送信経路は変えず、共通の「形」と「状態の読み方」だけ揃える(軽い一本化)

- **概要**: JSの `studyEventQueue.ts`・Swiftの `StudySyncQueue` は今まで通りそれぞれの経路(Callable/HTTPS)で送り続ける。その代わり、
  1. 両方の「残件数・残件の一覧」を**1つの関数・1つの画面から横断的に見られるようにする**(例: ホームの計算・6-3a・6-4の「残件ゼロ」判定が、JSの `loadStudyEventQueue` とSwiftの `getPendingQueueCount`/項目一覧を両方読んで合算するヘルパーを1か所に作る)
  2. ホーム(8-6f-3)の「まだサーバーに届いていない停止を積み上げに足す」処理を、Swift側の未送信分も含めるように広げる(P-215の解消)。6-3a の切り替え判定も同様にSwift側の残件を見るように広げる
  3. データの「形」(`sessionId`/`action`/`clientTimeMs`/`idempotencyKey`/`checkEnabled`)は元々ほぼ揃っているので、共通の型定義(例: `shared/` に `PendingStudyEventShape` のような最小の型を置き、JS・Functionsのテストコードから両方参照する)に寄せておく
- **移し替え**: 既存のキュー自体は動かさないため、**移行処理が不要**(どちらのストアも今の実装のまま読み続けられる)
- **古い版との食い違い**: 送信経路そのものを変えないため、新旧混在による食い違いは発生しない(読む側=アプリの新しいコードが、旧端末が作った古いキューの形を読めればよいだけ。今の2つの形はすでに安定している)
- **壊れるおそれ**: 「一本化」とは言えず、将来また2箇所に実装が増える余地が残る(名目上の統合に留まり、将来の変更で再び差分が生まれるリスク)。ただし変更範囲が狭く、既存のロック(JSの `runExclusive`・Swiftの `StudySyncAccountGate`)や idempotencyKey によるサーバー側のべき等性はそのまま使えるため、新しい二重送信の経路を作り込まずに済む
- **テストの方法**: 既存のJestテスト・Swiftの XCTest はほぼそのまま。新しく作る「横断ヘルパー」だけをJest(JS側はモックでSwiftブリッジの戻り値を差し替えられる)・Swift側のXCTestで個別に検証する。Emulatorでの結合テストは不要(サーバー側を変えないため)

## 推奨: 案C(軽い一本化)

理由:
1. requirements.md 3-2 は「ロック画面・通知アクションでの開始・停止・確認応答は、アプリを開かなくてもサーバーに記録される」ことを明記しており、この要件を満たすには**ロック画面からの送信はその場で(アプリを介さず)行う必要がある**。案Bはこの要件と矛盾し、案Aは「その場で送る」能力自体は維持できるが、JSの操作までSwiftのデバイストークン認証・App Group経由に付け替える移行・移し替えのリスクが大きく、「タスクの大きさ」の基準(新しいネイティブ依存・大きな画面変更を避ける)に照らしても重い
2. P-215(本タスクの直接の動機)が求めているのは「2つの溜め場所が **別々にあること自体** の解消」というより、「ホーム・6-3aなどアプリ側の判断が、Swift側の残件を見落とすこと」の解消。案Cはこの実害に直接効く範囲が明確で、サーバー側・送信経路の2つの実績あるコードパス(Callable/HTTPS、どちらも共通処理 `recordStudySessionEvent` で合流済み)を壊さない
3. 「将来また2箇所に実装が増える」リスクはあるが、共通の型・共通の横断ヘルパーを1か所に置くことで、少なくとも「読み方」は一本化できる。送信経路そのものの統合(案A)は、デバイストークン認証の扱い・移行の設計をもっと丁寧に検討してから、必要になった時点で別途判断すべき大きさのタスクだと考える

## 3. 決まったこと(2026-12-23 ユーザー決定)

1. **一本化の進め方**: 案C(軽い一本化。推奨どおり)で進める
2. **6-3a の切り替え判定の仕様は変えない**: requirements.md 431行「旧目標のJS送信待ちを同期できてから切り替える」はそのまま維持する。6-3a は今のまま(JSの送信待ちだけを見る)とし、Swift側の残件を見るように広げる 10-2d は行わない
3. **ホームの積み上げ表示の範囲**: P-215(ロック画面で止めた計測が届くまでホームに反映されない)は 10-2b・10-2c で直す。それ以外のUI・機能には、P-215を直す以外の変更を加えない
4. **次の事実(5章参照)を受け入れる**: 6-3aで目標そのものを切り替えたあとにSwift側の溜め場所に残っていた古い `goalId` 宛ての操作が届くと、`recordStudySessionEvent`(107〜111行)は `status` を見ずに `goalSnap.exists` だけで判定するため拒否されず、旧目標(`status: 'replaced'`)の `sessions` に記録され、新しい目標の集計には入らない。この動きは今と同じまま変更せず受け入れる(10-2bのホーム用ヘルパー・10-2cのホーム表示の変更は、この記録先自体を変えるものではない)
5. 案A(Swiftへ送信経路を統合)・案B(JSへ統合)は採用しない

## 4. 実装タスクの分け方案(案C。10-2dは行わないことが決定済み)

- **10-2b**: 共通の型・横断ヘルパーの土台。`loadStudyEventQueue`(JS)と `StudySyncModule.getPendingQueueCount`/項目一覧(Swift)の両方を読んで「本人の残件数・古い順の一覧」を返す関数を1つ作る(新規ファイル1つ、既存の読み出し関数の呼び出しのみでSwift/JSどちらの実装も変更しない)。Jestでモックを差し替えて確認。画面変更なし
- **10-2c**: ホーム(8-6f-3 の `homeDataRepository.ts`)が 10-2b のヘルパーを使うように差し替え、Swift側の未送信停止もホームの積み上げに反映する(P-215の解消)。画面は既存のホーム1つ。renderRouter等の画面テストと、Swiftブリッジのモックを使ったJestで確認。P-215を直す以外のUI・機能の変更は加えない
- (任意・優先度低)**10-2e**: データの形の共通型定義を `shared/` に置き、JS・Functionsのテストコードから参照するよう整理する(挙動を変えないリファクタリング相当のため、最後でよい)

いずれも新規ネイティブ依存・新規画面はなし。6-3a(`goalReplacementFlow.ts`)は変更対象に含めない

## 5. 確かめた事実・未確認事項

- **確かめた事実(差し戻しを受けて再確認)**: Swift側 `StudySyncQueue` に残っている項目の `goalId` は操作時点の「今の目標」で固定されている。6-3a 実行後にその項目が届いた場合、サーバー側 `functions/src/studySession/recordStudySessionEvent.ts` の107〜111行は次のとおり:
  ```
  107:  // goalId が本人の実在する目標かを確認する(他人の goalId・架空の goalId を拒否。requirements 5)
  108:  const goalSnap = await db.doc(`users/${uid}/goals/${input.goalId}`).get();
  109:  if (!goalSnap.exists) {
  110:    throw new RecordStudySessionEventError('goal-not-found', '指定された目標が見つかりません');
  111:  }
  ```
  見ているのは `goalSnap.exists` だけで、`status` フィールドは見ていない。一方、6-3aの切り替え処理(`src/features/goals/replaceGoal.ts` 126行 `tx.update(oldRef, { status: 'replaced' })`)は旧目標の文書を削除せず `status: 'replaced'` に変えるだけで、requirements.md 431行も「旧目標・過去のサーバー記録は削除しない」と明記している。このため、**切り替え後にSwift側の溜め場所から届いた古い `goalId` 宛ての操作は拒否されず、旧目標(`status: 'replaced'`)の `users/{uid}/sessions` に記録される。新しい目標(`activeGoalId` が指す目標)の集計には入らない**。2026-12-23 のユーザー決定により、この動きは今のまま変更せず受け入れる(3章・4章参照)
- 案Cの「ホームの積み上げにSwift側の残件を足す」(10-2b・10-2c)を実装する際の、ロック画面操作(`sessionId`はSwiftが発行)とJS側の端末内記録(`sessionId`はJSが発行)の突き合わせ方法の詳細(`lockscreenSync.ts` の `reconcileWithLockscreen` に似た突き合わせが必要になりそうだが、具体の設計は実装タスクの中で詰める想定とし、本調査では詳細化していない)は未確認のまま
