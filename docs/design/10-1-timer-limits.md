# 10-1a 調査・設計: 確認 OFF のときの計測の上限(16時間)と、開始時刻の受け付け範囲(24時間)

【調査・検証】タスク。コードは変更していない(読み取りのみ)。Emulator・シミュレータ・xcodebuild は使っていない。

関連: requirements.md 3-2(46〜126行)、12章(637〜641行、problem P-027)。progress.txt 10-1・10-1a。problem.txt P-027。
2026-12-23 ユーザー決定: 1回の計測の上限は16時間(確認 OFF でも16時間で自動停止)。開始時刻が今より24時間以上前の記録は受け付けない。細かい動きは本タスクで決める。

## 0. 読んだコード(根拠)

- 共有ロジック: `shared/studyCheck.ts`(`resolveSessionEnd`・`findPendingCheckAt`・`nextUnansweredCheckAt`・`aggregateEffectiveDailyStudyMinutes` 等。確認 ON の自動停止の「手本」)、`shared/dailyJudgement.ts`(0:00判定。`snapshotSession`・`judgeDailyResult`)、`shared/homeSummary.ts`・`shared/weeklySummary.ts`(いずれも `resolveSessionEnd`/`aggregateEffectiveDailyStudyMinutes` を呼ぶ)
- アプリ(JS): `src/features/timer/useTimerSession.ts`(開始・停止・確認・無応答自動停止の実装本体)、`storage.ts`、`studyCheckNotifications.ts`、`autoStopNotice.ts`、`lockscreenSync.ts`(アプリ⇔ロック画面の橋渡し)、`studyEventSender.ts`・`studyEventQueue.ts`(送信・再送・永続失敗の扱い)
- サーバー: `functions/src/studySession/recordStudySessionEvent.ts`(時刻の補正・保存の共通処理)、`recordStudyEvent.ts`(Callable 入口)、`functions/src/nativeSync.ts`(ロック画面からのHTTPS入口)、`functions/src/dailyJudgement/judgeUserDay.ts`・`runDailyJudgements.ts`(毎日0:00の判定)
- ロック画面・ライブアクティビティ(Swift): `targets/_shared/StudySyncCore.swift`(`StudySyncAPI`・`StudySyncQueue`・`StudySyncSharedState`・`StudySyncCheckNotification`)、`targets/_shared/StudyLiveActivityIntent.swift`(`StartStudyIntent`・`StopStudyIntent`)、`targets/widget/StudyControlWidget.swift`
- mokuhyo.txt(24〜25行): 1日の最低/努力目標勉強時間の入力範囲は「10分〜16時間」。今回の16時間の上限は、この目標の入力上限と**たまたま同じ値**(別の目的の値。詳しくは5章)

## 1. 今の作りのまとめ

### 1.1 確認 OFF のとき、計測はどこで何時間でも続くか

- `shared/studyCheck.ts` の `resolveSessionEnd`(93〜125行)は、`checkEnabled` が `false` の場合、即座に `fallback`(停止済みなら `{endAt: stopAt, endReason: 'manual'}`、計測中なら `{endAt: now, endReason: 'running'}`)を返す(103〜105行)。上限の判定ロジック自体が存在しない
- この関数は `aggregateEffectiveDailyStudyMinutes` 経由で、JS(`useTimerSession.ts` の表示・自動停止判定)・サーバー(`dailyJudgement.ts`・`homeSummary.ts`・`weeklySummary.ts`)の**すべての勉強時間計算から呼ばれる唯一の計算の場所**であり、確認 OFF のときはどこからも上限が適用されない
- サーバー側(`functions/src/dailyJudgement/judgeUserDay.ts` 137行)は「OFFの計測は無制限に跨日できるため、開始時刻の窓やlimitを設けない」と明記し、`sessions` コレクションを `goalId` だけで絞り込み、時間の範囲での絞り込みを行わない(クエリ自体が無制限)
- 結果として、`stopAt` を書き込む操作(stop イベント)が届かない限り、何日経っても「計測中」として扱われ続け、各日の0:00判定でその日の最大(24時間)近くを積み増せる(P-027の実害)

### 1.2 開始時刻を検査しているのはどこか

- `functions/src/studySession/recordStudySessionEvent.ts`(126〜138行)が、`start`/`stop`/`confirm` のどの操作でも共通で行う時刻の補正:
  1. `clientTimeMs > serverReceivedAtMs`(未来)→ `serverReceivedAtMs` に**置き換える**
  2. その日(JST)の `dailyResults` が既に存在する(0:00判定が確定済み)→ `serverReceivedAtMs` に**置き換える**
- **この2つだけ**で、「開始時刻が今より大きく過去」であること自体を理由に拒否する検査は存在しない。過去の時刻は(1)(2)のどちらにも該当しなければそのまま `startAt` として受理される
- クライアント側(`useTimerSession.ts` の `start()`、443〜472行)は常に `Date.now()` を `clientTimeMs` として送る実装になっており、正規のアプリの使い方では過去時刻を送ることはない。P-027 が指摘する「端末の時刻を過去にずらす」不正は、端末のシステム時計そのものを変更して `Date.now()` の値自体を過去にする手口であり、アプリのコードの検査では防げない(サーバー側で防ぐ必要がある)

## 2. 16時間の自動停止の案

### 案1(推奨): `resolveSessionEnd`(shared)に上限を組み込み、確認ONの無応答自動停止と同じ「仮想の終了」方式にする

- **どこで止めるか**: `shared/studyCheck.ts` の `resolveSessionEnd` に、`checkEnabled` の値に関わらず効く新しい判定を追加する。`SessionEndReason` に `'time_limit'` を増やし、`now`(または `stopAt`)が `startAt + 16時間` を過ぎていれば、既存の `check_timeout` と同じ優先順位(停止済みなら手動停止より優先、計測中ならその時刻まで)で `{endAt: startAt + 16h, endReason: 'time_limit'}` を返す
  - この関数は `aggregateEffectiveDailyStudyMinutes` 経由で `dailyJudgement.ts`・`homeSummary.ts`・`weeklySummary.ts`・`useTimerSession.ts` のすべてから呼ばれているため、**1か所の修正でサーバー(0:00判定・ホーム表示)とアプリ(タイマー画面の表示)の両方に自動的に効く**。P-027 が問題にしていた「毎日0:00判定で際限なく積み増せる」挙動も、このままで解消する(5章で計算根拠を示す)
  - 実際に Firestore の `sessions.stopAt` を確定させる(保存・サーバーへの `stop` イベント送信)のは、既存の「無応答による自動停止」(`useTimerSession.ts` 389〜429行の `autoStoppingRef` を使った effect)と**全く同じ構造**を 16時間でも行う: `storedActive`・`tick` が変わるたびに `resolveSessionEnd` を見て `endReason === 'time_limit'` なら、`stopLocalSession` で端末に保存し、`enqueueAndSendStudyEvent` で `stop` を送る
  - **アプリを開いていない・ロック画面だけで動いている場合**: 上と同じ理由で、実データの確定(`sessions.stopAt` の書き込み)は次にアプリが開かれる(前面に戻る)までは行われない。これは確認ONの無応答自動停止で**今も起きている制約と同じ**であり、requirements 3-2 の「想定外の食い違いが起きたときは、端末の記録を変えずにそのままにする」という既定の方針とも整合する。ライブアクティビティ自体はOSの制約で最長8時間しか表示が続かない(16h > 8h なので、16h到達前にライブアクティビティの表示はすでに消えている)。ロック画面コントロール(`StudyControlWidget.swift`)は常に「開始」ボタンだけを表示する作りで計測中状態を描画していないため、この部分への影響もない
- **止めた時刻の扱い**: `startAt + 16時間`(固定)。「気づいた時刻」ではなく確認ONの `check_timeout` と同じ考え方(理論上の打ち切り時刻)。気づいた時刻(アプリを開いた瞬間)を使うと、アプリをいつ開くかで勉強時間の値がぶれてしまい、サーバー(0:00判定)とアプリ(画面表示)の計算結果が食い違う可能性がある
- **通知を出すか**: 2通りの設計が考えられる(要ユーザー決定。4章参照)
  - (a) 既存の `autoStopNotice.ts` と同じ仕組みで、次にタイマー画面を開いたときに「16時間を超えたため○時○分で計測を停止しました」といった一度きりのお知らせを出す(気づく契機はアプリを開いたときのみ)
  - (b) 加えて、計測開始時に16時間後のローカル通知を1件予約しておく(確認ONの「勉強中?」通知(`studyCheckNotifications.ts`・`StudySyncCheckNotification.scheduleFirstCheck`)と同じ `UNTimeIntervalNotificationTrigger` の仕組みを、確認 ON/OFF に関わらず使う)。ユーザーが通知をタップしてアプリを開けば、その場で(a)の確定処理が走る。通知がある方が「ずっと気づかない」リスクは下がるが、既存の「勉強中?」通知とは別の予約枠(通知識別子)が要り、確認ONと同時に動くケースの表示順(どちらが先に出るか)も設計が要る
- **ライブアクティビティの表示**: 特別な変更は不要(OS起因で8時間後に消える既存の動きのまま)。ただし、アプリが開かれて `time_limit` が確定した場合は、確認ONの自動停止と同じく `notifyNativeMeasurementStop` を呼び、ロック画面の計測中状態(App Group)・ライブアクティビティを明示的に終了させる

### 案2: サーバーの定期処理(Cloud Scheduler)で、開始から16時間を過ぎてまだ `stopAt` が無いセッションを一括で確定させる

- **どこで止めるか**: サーバー(新しい Cloud Function。例: 15分おきの Cloud Scheduler が `collectionGroup('sessions')` を `stopAt == null` で検索し、`startAt + 16h` を過ぎたものに `stopAt` を直接書き込む)
- **アプリを開いていない場合**: サーバー側で確定データ(Firestore)は閉じられるが、端末側(App Group の計測中状態・ライブアクティビティ)は別のストアのため変化しない。次にアプリが開かれたとき、「端末はまだ計測中と思っているが、サーバーはもう `stopAt` を書いている」という**新しい食い違いパターン**が生まれ、既存の `reconcileWithLockscreen`(「端末にあって App Group が空」「両方にあり sessionId が違う」等の分岐)に当てはまらない状態を扱う処理が追加で必要になる
- **止めた時刻**: `startAt + 16h`(固定)
- **通知**: サーバー発のプッシュ通知(APNs)は未導入のため、ユーザーへ気づかせる仕組みを別途作るなら新規導入が要る(大きい追加スコープ)
- **ライブアクティビティ**: サーバー側からは操作できない(ActivityKitのリモート更新にはAPNs連携の新規導入が要る)
- 新しい Cloud Function 1つの追加・全ユーザーを跨ぐクエリの性能検証が要り、「タスクの大きさ」の基準(Cloud Functions は1つまで、仕組みの比較検討を含まない)に照らしてもこのタスクだけで重い

### 案3: 案1に加えて、Swift(ロック画面・ライブアクティビティ)側にも同じ16h判定を実装し、アプリを開かなくても確定させようとする

- ライブアクティビティの経過時間表示はシステムが自動更新するだけで、Swiftコードが定期的に動く機会がない。16h後に発火するローカル通知を起点に、通知の配信そのものでサーバーへ `stop` を送るには Notification Service Extension 等の**新しいネイティブターゲット**が要り、「ネイティブ部品の追加は1つまで」の基準に抵触する重いタスクになる。かつ、OSの実行機会の保証がない(確実性が低い)
- 確認ONの自動停止も同じ制約(アプリを開くまでは確定しない)を受け入れている今の設計と比べ、追加の複雑さに見合う確実性の向上が見込めないため推奨しない

### 推奨: 案1

- 理由1: 既存の「確認ONの無応答自動停止」という、まさに「手本」と呼べる仕組みと**完全に同じ設計方針**(仮想の終了時刻を共有ロジックで計算し、実データの確定は次にアプリが動いたときに行う)を踏襲できるため、新しい一貫性の崩れがない
- 理由2: 修正箇所が `shared/studyCheck.ts` という**1か所**で、サーバー(0:00判定・ホーム・週間集計)とアプリ(タイマー画面)の計算に**自動的に**反映される(「計算ロジックは共有1か所に置く」という CLAUDE.md の決まりとも合致する)
- 理由3: 新しい Cloud Function・新しいネイティブターゲットを増やさずに済み、「タスクの大きさ」の基準に収まる実装タスクに分割しやすい
- 弱点(認識のうえで受け入れる): アプリを長期間開かない場合、Firestore の `sessions.stopAt` 自体は確定しないまま残る(次にアプリが開かれるまで)。ただし **0:00判定・ホーム表示の計算結果は資料1か所の修正で即座に正しくなる**(P-027の実害である「際限のない積み増し」は解消する)。「記録が実際にいつ閉じられるか」と「集計結果が正しいか」は分けて考えてよい、という整理

## 3. 24時間より前の開始を受け付けない案

### 検査する場所

- サーバー(`functions/src/studySession/recordStudySessionEvent.ts`)の `action === 'start'` のときだけ、既存の時刻補正(126〜138行)の後に追加する: `!('startAt' in existing)`(=このイベントの `clientTimeMs` が実際に `startAt` として書き込まれる場合)かつ `serverReceivedAtMs - correctedTimeMs > 24時間` なら、書き込まずに新しいエラー理由(例: `'start-too-old'`)で例外を投げる
  - `existing.startAt` が既にある場合(先に別の操作でセッションが作られていた稀なケース)は、この `start` イベントはそもそも何も書き込まない no-op のため、ここで拒否する必要はない(書いても書かなくても結果が変わらない操作まで拒否すると、無害な再送を不必要に失敗させる)
- 入口(`recordStudyEvent.ts`・`nativeSync.ts`)での対応:
  - `recordStudyEvent.ts`(Callable): 新しい理由を `HttpsError('invalid-argument', ..., {reason: 'start-too-old'})` として返す。クライアント(`studyEventSender.ts` の `isPermanentFailure`)は既に `code === 'invalid-argument'` を恒久的失敗として扱っているため、**クライアント側のコード変更は不要**(自動的に列から外れ、再送しない)
  - `nativeSync.ts`: 新しい理由を400(例: `{error: 'start_too_old'}`)として返す。Swift(`StudySyncCore.swift` の `classifyFailureResponse`)は400を本文の中身を見ずに一律 `discard` として扱うため、**Swift側のコード変更も不要**
- 端末のKeychain・App Group 側の「計測中」状態は、サーバーが拒否しても自動的には消えない。これは既存の「想定外の食い違いは端末の記録を変えずにそのままにする」方針と同じ扱いになる

### 懸念: 正規の「送信が遅れた」ケースとの衝突(要ユーザー決定)

- `start` イベントは `clientTimeMs`(実際に開始ボタンを押した時刻)を固定で持ったまま、送信に失敗すれば `studyEventQueue.ts`/`StudySyncQueue` に**そのままの `clientTimeMs` で**残り、次の機会に同じ値で再送される(`idempotencyKey` も変わらない)
- 端末が開始直後からオフラインのまま24時間以上経ってから再接続した場合(機内モード・海外で通信できない等)、これは不正な時計の巻き戻しではなく**正規の開始**だが、サーバーが「24時間より前の開始は受け付けない」を機械的に適用すると同じように拒否される。サーバー側には「本当にずっと再送を試みていたのか」「時計を操作したのか」を区別する手がかりがない
- 16時間の自動停止(2章)と組み合わせると、本来の計測は最長16時間で打ち切られる設計になるため、この衝突が起きるのは「開始した直後から24時間以上オフラインが続いた」という限られたケースだが、ゼロではない

## 4. 古い版との食い違い・日付をまたぐ場合・0:00判定への影響・テストの方法

- **古い版との食い違い**: 16時間の上限・24時間の開始拒否は、サーバー(`recordStudySessionEvent.ts`)と共有ロジック(`shared/studyCheck.ts`)の変更のため、アプリを更新していない古い端末からの操作もサーバー側の新しい判定を受ける(クライアントのバージョンに関わらず一律)。古い版のクライアントは「拒否された」ことの文言を正しく解釈できない可能性があるが、既存の `invalid-argument`/400 の扱い(恒久的失敗として列から外す)はすでにあるので、動作自体は壊れない(表示文言の更新は新しい版のみ)
- **日付をまたぐ場合**: 16時間は `startAt` からの経過時間(暦日ではなく時間数)で判定するため、日付をまたいでも計算方法は変わらない。たとえば23:00開始なら15:00(翌日)で打ち切られる。0:00分割(requirements 3-1)は既存のまま、`aggregateEffectiveDailyStudyMinutes` が `startAt`〜`startAt+16h` の区間を日ごとに分けて加算する
- **毎日0:00の判定への影響**: `functions/src/dailyJudgement/judgeUserDay.ts` の `snapshotSession`(`shared/dailyJudgement.ts` 150〜170行付近)は生の `stopAt`(null か否か)を見て「計測中」として渡すだけで、実際の加算は `judgeDailyResult` 内部で改めて `resolveSessionEnd`/`aggregateEffectiveDailyStudyMinutes` を呼ぶため、案1の変更はこの経路にも自動的に反映される(5章で数値例を示す)。`judgeUserDay.ts` 137行のコメント「OFFの計測は無制限に跨日できるため、開始時刻の窓やlimitを設けない」は、クエリ自体(`sessions` を時間で絞り込まないこと)は今のままでも問題ないが、コメントの前提(無制限)は古くなるため実装時に書き換えが要る
- **テストの方法**:
  - Jest(`shared/__tests__/studyCheck.test.ts`): 既存の `describe('resolveSessionEnd: 確認OFF')` の「確認なし・上限なし(応答がなくても停止しない)」というテスト(217行)は、案1を実装すると**仕様が変わる**ため書き換えが要る(16時間未満では今まで通り上限なし、16時間を超えると `time_limit` になることを確認するテストに変更・追加)。`aggregateEffectiveDailyStudyMinutes` 側のテストにも、複数日にまたがる16時間超のケースを追加する
  - `shared/dailyJudgement.ts`・`homeSummary.ts`・`weeklySummary.ts` の既存テストにも、16時間超の計測中セッション(OFF)が複数日の判定・ホーム表示に過大に積み上がらないことを確認するケースを追加する
  - `functions/src/__tests__/recordStudyEvent.test.ts`・`nativeSync.test.ts`: 24時間より前の `clientTimeMs` の `start` を拒否すること(新しいエラー理由・HTTPステータス)、既に `startAt` がある場合は拒否しないことをEmulatorで確認する
  - `src/features/timer/__tests__/useTimerSession.test.ts`: 16時間経過後に `isRunning` が `false` になり、`stopLocalSession`・`enqueueAndSendStudyEvent('stop')`・`notifyNativeMeasurementStop` が呼ばれることを確認する(既存の `check_timeout` のテストと同じパターン)
  - Swiftの変更は無い想定(3章参照)だが、念のため `native-tests` の `classifyFailureResponse` の既存テストに400系の網羅がすでにあるかを実装時に確認する

## 5. mokuhyo.txt の「16時間」との関係(確認事項)

- mokuhyo.txt(24〜25行)の「1日の最低/努力目標勉強時間: 10分〜16時間」は、**目標の入力項目の上限**(ユーザーが設定できる1日の目標時間の最大値)であり、今回の「1回の計測の自動停止までの時間」とは別の数値・別の目的である。たまたま同じ16時間という値になっている
- この一致は偶然ではなく都合がよい: 1日の努力目標勉強時間の最大値が16時間であるため、どんなに大きな目標を設定したユーザーでも、1回の連続した計測(確認OFF)だけで1日の目標を達成しようとした場合に、16時間の上限によって目標達成前に打ち切られることはない(ちょうど16時間必要なら16時間ぴったりまで計測できる)
- 今回の変更は目標の入力範囲・計算式(mokuhyo.txtの対象)を変えるものではないため、mokuhyo.txtの更新は不要と判断する(確認事項として記録)

## 6. ユーザーに決めてもらう点

1. **16時間の上限は、確認 ON のときにも適用するか**: 今の仕様では、確認ONで120分ごとの通知にずっと応答し続ければ理論上何時間でも計測を続けられる(`confirmations` の保存上限は500件で約41.7日分)。案1の `resolveSessionEnd` を「`checkEnabled` に関わらず16時間で打ち切る」ように実装すると、確認ONでも16時間を超えると自動停止することになる。一方「確認OFFのときだけ」に絞ることもできる(その場合、確認ONで応答し続ける限りは今まで通り無制限)
2. **16時間で止まったことをどう知らせるか**(2章の(a)(b)):
   - (a) 次にアプリ(タイマー画面)を開いたときに一度だけお知らせを表示するだけでよいか
   - (b) それに加えて、開始時点で16時間後のローカル通知を予約し、ユーザーが気づきやすくするか。する場合、確認ONの「勉強中?」通知と同時に鳴る可能性がある(例: 確認ONで15時間59分経過時点でちょうど「勉強中?」の通知が出ていて、その10分の応答期限より先に16時間の通知も鳴る、等)ときの見え方・文言をどうするか
3. **24時間より前の開始を拒否する検査は、どんな場合に適用するか**(3章の懸念):
   - 「このイベントで実際に `startAt` が書き込まれる場合だけ検査する」(本設計の既定)でよいか
   - 端末がオフラインのまま24時間以上経ってから再送される正規の開始イベントも、同じように拒否して構わないか(ゼロにはできないが低頻度、という整理で受け入れるか)
4. **拒否されたときにユーザーへ何を表示するか**: 計測中の表示のまま止まらない(サーバーには記録されない)状態になるため、次にアプリを開いたときに「開始時刻が古すぎるため記録できませんでした」のような案内を出すか、何も表示せず静かに記録しないだけにするか
5. **`judgeUserDay.ts` のコメント(「OFFの計測は無制限に跨日できるため、開始時刻の窓やlimitを設けない」)やクエリ自体を、実装のときに合わせて書き換える(コメント更新のみ。クエリの絞り込み自体は変えなくてよいという理解でよいか)**

## 7. 実装タスクの分け方案

いずれも「作る・大きく変える画面は2つまで」「Cloud Functionsは1つまで」「新規ネイティブ部品なし」の基準に収まる。Swift側のコード変更は見込んでいない(3章参照)。

- **10-1b: `shared/studyCheck.ts` に16時間の上限を追加する**
  - 内容: `SessionEndReason` に `'time_limit'` を追加。`STUDY_TIME_LIMIT_MS`(16時間。`MS_PER_MINUTE` を使って定義)という定数を追加し、`resolveSessionEnd` で `checkEnabled` の値に関わらず判定する(6章の決定1に従う)。`toEffectiveSession`・`aggregateEffectiveDailyStudyMs`・`aggregateEffectiveDailyStudyMinutes` は `endReason` を直接分岐していないため変更不要
  - 完了条件: 既存の「確認OFF・上限なし」テストを書き換え、16時間境界(ちょうど16時間・16時間1ミリ秒・複数日にまたがる場合)のテストを追加。`npm test`(対象: `shared`)・`test:tz`・typecheck・lint
- **10-1c: `useTimerSession.ts` に16時間の自動停止の検知・保存・送信を追加する**
  - 内容: 10-1bの `'time_limit'` を、既存の `check_timeout` の判定(115・397・407・436行)に並べて扱う(`end.endReason === 'check_timeout'` を「自動停止の理由か」を判定する1つの関数にまとめるなどして重複を避ける)。確認ONの自動停止と同じ `autoStoppingRef` のeffectを流用し、`time_limit` でも `stopLocalSession`・`notifyNativeMeasurementStop`・`enqueueAndSendStudyEvent('stop')` を呼ぶ。6章の決定2(a)のお知らせ(`autoStopNotice.ts` と同様の仕組みで文言を変える、または共通化する)を実装する
  - 完了条件: `useTimerSession.test.ts` に16時間経過での自動停止・お知らせ表示のケースを追加。renderRouterでの画面確認(タイマー画面でお知らせが出る・閉じると消える)。`npm test`(対象: `src/features/timer`)・typecheck・lint
- **10-1d(6章の決定2が(b)の場合のみ): 16時間後のローカル通知の予約**
  - 内容: `studyCheckNotifications.ts`・Swift `StudySyncCheckNotification` に、確認ON/OFFに関わらず開始時点で16時間後に1件通知を予約する仕組みを追加する(既存の「勉強中?」通知とは別の識別子)。Swiftの変更を含むため、`npm run test:swift` も対象に加える
  - 完了条件: 通知が開始時点で正しく予約される(Jest・XCTestそれぞれ)。確認ONの通知と同時に出るケースの表示を決定どおりに実装。typecheck・lint
- **10-1e: サーバー(`recordStudySessionEvent.ts`)に24時間より前の開始の拒否を追加する**
  - 内容: 3章の検査を実装し、`recordStudyEvent.ts`・`nativeSync.ts` にエラー応答の分岐を追加する(Swift側は400の既存のdiscard処理のみで変更不要、念のためテストで確認する)
  - 完了条件: `recordStudyEvent.test.ts`・`nativeSync.test.ts`(Emulator)に24時間境界(ちょうど24時間・24時間1ミリ秒前、既に`startAt`がある場合は拒否しない)のケースを追加。`npm run test:functions`・typecheck・lint
- **10-1f: Phase末のE2E・シミュレータでの確認**(他のPhase 10タスクと合わせて1回でよい)
  - 内容: 開発ビルドで時間を短縮できる仕組み(`studyCheckDevOverride.ts`と同様の考え方。16時間・24時間を短い値に差し替えて確認できるようにする)を使い、実機/シミュレータで16時間自動停止・24時間拒否の見え方を確認する

依存関係: 10-1b → 10-1c(10-1cは10-1bの型・定数を使う)。10-1d は10-1cの後(お知らせの文言と通知の文言を揃えるため)。10-1e は10-1b/cと独立に進められる(サーバー側のみ)。
