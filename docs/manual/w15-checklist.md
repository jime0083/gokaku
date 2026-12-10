# Work 15 シミュレータでのアプリ全体の通し確認 チェック表と手順(下書き)

作成: 2026-12-02 / 更新: 2026-12-07(3-10: 初回起動画面からログインの導線を外したため、3-1・3-4・5-F の初回起動画面の項目を更新(problem P-202))。残る確認点は「C. ユーザーに確認すること」の3つ
根拠は「ファイル:行」で示す(詳しくは末尾の「A. 調べて確定したこと」)。

---

## 0. はじめに(この確認で分かること・分からないこと)

- 開発ビルドを Xcode の Run で起動し、Mac の上の Firebase Emulator(demo-gokaku)につなぐ。本番の Firebase・本番の X・本番の課金は使わない(A-1)
- Emulator につないだ状態では、次の3つが最後まで進まない(コードから分かったこと。A-3・A-5・A-7)
  1. 課金: 購入シートでの購入・復元はできるが、サーバーの購入の確認が通らない。課金画面に「購入の確認ができませんでした。通信状況を確認して「購入の復元」をお試しください」が出て、先へ進まない
  2. X 連携: 「X連携」の画面を開くと「通信できませんでした。電波の良い場所で再度お試しください」と「再試行」が出る。本物の X の認可画面には進まない(X への通信は起きない)
  3. アカウント削除: Apple の本人確認の後の「Apple 認証の失効」が Auth Emulator に無いため、削除が完了しない見込み
- **決定(2026-12-02)**: 課金画面より先を確かめるため、Emulator の管理画面(Emulator UI、http://127.0.0.1:4100)で、テストユーザーに「契約中」と「X 連携済み」の状態を書き込んでから、ホーム以降を確かめる(手順は「4. 状態の書き込み」)。書き込むのは開発用の Emulator だけで、本番には影響しない。Emulator を止めると書き込んだ内容も消える(1-2)
- **決定(2026-12-02)**: 購入の確定・X 連携の完了・アカウント削除の完了は、W15 ではなくリリース前の実機確認(W12。TestFlight のビルド)で確かめる。W15 では途中まで(画面・文言・止まる場所)を確かめる
- 0:00 の判定・X への投稿は Emulator で手で動かす仕組みがないため、この確認から外す(A-6)

### 全体の流れ
```
1. 起動の手順
   ↓
3. チェック表 第1部(書き込みの前): 初回起動 → オンボーディング → 「OK、登録する」 → 登録済みの確認 → 課金画面
   ↓
4-2. 書き込み①「契約中」
   ↓
5. チェック表 第2部(書き込みの後): X 連携画面(途中まで)
   ↓
4-3. 書き込み②「X 連携済み」→ アプリを起動し直す
   ↓
5. チェック表 第2部(続き): ホーム → タイマー → 目標の変更 → ログアウト → アカウント削除(途中まで)
```

### 書き込みの後にしてはいけないこと(大事)
- **書き込んだテストユーザー(同じ Apple アカウント)で、オンボーディングの「OK、登録する」をもう一度押さない**
  - 理由: 「OK、登録する」はサーバーの「判定の履歴の初期化」を呼び、今の契約・X 連携の状態が履歴の記録と同じかを確かめる。Emulator UI で書いた状態は履歴に記録されないため食い違い、「登録できませんでした。時間をおいてもう一度お試しください」で止まる。これは書き込みのせいで、アプリの不具合ではない(A-10)
  - このため「登録済みの Apple アカウントでもう一度登録する」確認(4-6〜4-8)は、**書き込みの前**に行う(第1部に入れてある)
- 「目標そのものを変更」(9-10〜9-12)・目標の数値の変更・設定の保存・ログアウト・ログインし直しは、書き込みの後でも問題ない(A-10)

## 進み具合(2026-12-09 更新)

- 印: SE / Pro Max の欄に ○ = 確認済み(期待どおり)、× = 期待と違う、空欄 = 未確認、- = その機種では行わない
- 機種: 確認はすべて iPhone SE (3rd generation)。iPhone 16 Pro Max の確認は行わない(2026-12-10 ユーザー判断)。W15 は 2026-12-10 に完了
- 済み: 第1部 1-1〜4-9、第2部 5-11・6-1・6-3〜6-5・7-1〜7-4・8-1〜8-12・9-1〜9-14・10-1〜10-5・10-7
- 行わない(2026-12-10 ユーザー判断): 6-2・10-6 のやり直し
- 実機に回した: 課金画面 5-1〜5-9(2026-12-10 ユーザー決定。W12 で確かめる。表の「実機」)
- 期待と違った(SE): 10-6(P-212。3-16 で直す。直した後のやり直しは行わない)
- ※編集は下部タブの「設定」に移した(2026-12-09。3-15)。9-1 の「ホームの『編集』」は「設定タブを開く」と読み替え、一覧に「キャンセル」はない
- ※ログインは Google に変えた(2026-12-07 決定)。表の「Apple」は「Google」に読み替える(4-4 のキャンセル、4-6 の同じアカウント、4-1 の UID の探し方は Provider が Google の行)

---

## 1. 起動の手順(1つに決めたもの)

前提: sokumeishi は auth 9099・firestore 8080・hosting 5002・Metro 8081 を使う。gokaku は下の番号なので、sokumeishi が動いたままでよい(problem P-190)。
gokaku が使う番号: Emulator 9199(auth)・8180(firestore)・9250(firestore の WebSocket)・5101(functions)・4100(UI)・4410(Hub)・4510(ログ)、Metro 8181。

### 1-0. 最初に1回だけ
1. Xcode の「Window > Devices and Simulators」に「iPhone SE (3rd generation)」iOS 18.6 と「iPhone 16 Pro Max」iOS 18.6 があることを確かめる(.maestro/devices.json と同じ機種)
2. 各シミュレータの「設定」アプリで Apple アカウントにサインインする(Sign in with Apple に必要。A-4)
   - どの Apple アカウントを使うかは C-1

### 1-1. ポートが空いていることを確かめる(ターミナル A)
```
cd /Users/jime0083/gokaku
for p in 8181 9199 8180 9250 5101 4100 4410 4510; do lsof -nP -iTCP:$p -sTCP:LISTEN; done
```
何も表示されなければ空いている。表示されたら、そのプロセスを止めずに Claude に伝える。

### 1-2. Emulator を起動する(ターミナル A。開いたままにする)
```
npm --prefix functions run build && npx firebase emulators:start --only auth,firestore,functions --project demo-gokaku
```
- 「All emulators ready」が出たら準備完了。Emulator UI は http://127.0.0.1:4100
- データは読み込まず、止めると消える(--import を付けない。scripts/e2e-env.js:263-271 と同じ起動)。**2機種の確認は、同じ Emulator を起動したまま続けて行う**。途中で Emulator を止めたら、登録と「4. 状態の書き込み」をやり直す

### 1-3. Metro を起動する(ターミナル B。開いたままにする)
```
cd /Users/jime0083/gokaku
npx expo start --port 8181
```
(npm start と同じ。package.json の start)

### 1-4. シミュレータのアプリを消して、ログインの残りを消す(ターミナル C)
機種ごとに UDID を調べる:
```
xcrun simctl list devices available | grep -E "iPhone SE \(3rd generation\)|iPhone 16 Pro Max"
```
確かめる機種を起動したうえで(Simulator アプリで開く)、
```
xcrun simctl uninstall <UDID> com.jime0083.gokakuwatch
xcrun simctl keychain <UDID> reset
```
(npm run e2e と同じやり方。アプリを消してもキーチェーンに Firebase のログインが残るため。scripts/e2e.js:154-163)
- ※キーチェーンを消すとシミュレータの Apple アカウントのサインインも外れるかは未確認。外れたら 1-0 の 2 をやり直す

### 1-5. Xcode の Run でアプリを入れて起動する
1. `open /Users/jime0083/gokaku/ios/gokaku.xcworkspace`
2. 上部のスキームが「gokaku」、行き先が確かめる機種(例: iPhone SE (3rd generation))であることを確かめる
3. Product > Run(⌘R)。StoreKit 設定ファイル(config/gokaku.storekit)は Xcode の Run のときだけ効く(problem P-022)
4. アプリが開発用の起動画面(Expo の開発サーバーの一覧)で止まったら、ターミナル C で Metro につなぐ:
```
xcrun simctl openurl <UDID> "gokaku://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8181&disableAutoLaunch=1"
```
   - 「"gokaku"で開きますか?」が出たら「開く」
   - disableAutoLaunch=1 は、開発メニューが自動で開いて画面をふさぐのを止める(problem P-191)
   - 初回起動画面(「合格ウォッチ」「はじめる」)が出れば準備完了

### 1-6. アプリを起動し直す(チェック表で「起動し直す」と書いたところ)
1. シミュレータで上にスワイプしてアプリの一覧を出し、合格ウォッチを上にスワイプして終了する
2. ターミナル C で 1-5 の 4 の URL を開く(`xcrun simctl openurl <UDID> "gokaku://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8181&disableAutoLaunch=1"`)

### 1-7. 終わったときの止め方(名前での一括終了はしない)
1. Xcode で Product > Stop(⌘.)
2. ターミナル B(Metro)で Ctrl+C
3. ターミナル A(Emulator)で Ctrl+C(片付けが終わるまで待つ。npm run e2e も Emulator には同じ SIGINT を送る。scripts/e2e.js:367-368)。書き込んだ状態もここで消える
4. 残っていないか確かめる:
```
for p in 8181 9199 8180 9250 5101 4100 4410 4510; do lsof -nP -iTCP:$p -sTCP:LISTEN; done
```
5. 残っていたら、PID のコマンドが gokaku のものか確かめてから、その PID だけを止める:
```
ps -o pid=,command= -p <PID>      # /Users/jime0083/gokaku を含むか確かめる
kill <PID>
```
   - pkill・killall は使わない(CLAUDE.md・problem P-008)

### 1-8. 開発用の「勉強中？」の間隔を短くする(タイマーの確認のときだけ)
- 開発ビルドだけにある仕組み(5-3e-2)。間隔120分・応答期限10分(2026-12-09 に60分から変更。3-14)を、2分・1分に切り替える(src/features/timer/studyCheckDevOverride.ts:18-21,86-98)
- 手順:
  1. 1-5 の URL で Metro につないだ状態で、ターミナル C で `xcrun simctl openurl <UDID> "gokaku:///dev-lockscreen-spike"`(CLAUDE.md の dev-* 画面の開き方)
  2. 「5-3e-2 「勉強中？」確認の間隔(開発ビルド専用)」の「短い間隔(2分・応答期限1分)にする」を押し、「今の設定を表示」で「短い間隔=true, 間隔=120秒, 応答期限=60秒」を確かめる(src/app/dev-lockscreen-spike.tsx:259-276,307-310)
  3. **この画面のほかのボタン(特に「デバイストークンを発行」)は押さない**。Emulator 専用の別ユーザーでログインし直してしまう(dev-lockscreen-spike.tsx:89-112)
  4. アプリのタブ画面へ戻る(戻れない場合は 1-6 で起動し直す)
  5. 確認が終わったら同じ画面で「本番の間隔(120分・応答期限10分)に戻す」を押す(設定は App Group に残るため)
- 開いたときに起動時の判定で別の画面へ移されるかは未確認(_layout.tsx に dev-lockscreen-spike の画面はある。src/app/_layout.tsx:30)。開けなければ Claude に伝える

---

## 2. 課金(StoreKit 設定ファイル)の確かめ方

- Xcode の Run で起動したときだけ、config/gokaku.storekit の商品(月額300円・年額3,000円)が出る(problem P-022、plugins/withStoreKitConfig.js:35-79)
- 購入シートは Xcode のテスト用で、お金はかからない
- 取引の一覧: Xcode の Debug > StoreKit > Manage Transactions...(取引の削除ができる)。メニューの名前は Xcode の版で違うことがある(未確認)
- Emulator では、購入・復元のあとサーバーの確認が通らない(A-3)。W15 で確かめるのは「商品の表示」「購入シート」「キャンセル」「処理中の表示」「確認失敗の文言」まで
- 購入・復元に成功して次の画面へ進むこと、取り消し(返金)がアプリに反映されることは **W12 で確かめる**(TestFlight の Sandbox の購入。w12-additions.md)

---

## 3. チェック表 第1部(書き込みの前: 課金画面まで)

記入のしかた: 「結果」に SE / Pro Max それぞれ ○(期待どおり)・×(違う)・-(未実施)。気になった点(動かない・分かりにくい・崩れている)は自由に書く。
文言は requirements.md のとおり(画面の文言と違えば、それも気になった点に書く)。
2機種のどちらで何を通すかは C-2。

### 3-1. 初回起動
※ 2026-12-07 決定(problem P-202。requirements.md:216)で、初回起動画面からログインの導線を外した。機種変更などで登録済みの人も「はじめる」からオンボーディングを進め、「OK、登録する」のログインで登録済みと分かったときの確認(4-6〜4-8)を使う
| No | 操作 | 期待する結果 | SE | Pro Max | 気になった点 |
|----|------|-------------|----|---------|-------------|
| 1-1 | 1-5 まで進めてアプリを開く | 初回起動画面。アプリの説明と「はじめる」ボタンだけが出る。Apple のログインの部品はない(requirements.md:216) | ○ | | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |
| 1-2 | (SE)画面全体を見る | ボタン・文字が切れず、スクロールなしで収まる | ○ | - | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |

### 3-2. オンボーディング: 受験
| No | 操作 | 期待する結果 | SE | Pro Max | 気になった点 |
|----|------|-------------|----|---------|-------------|
| 2-1 | 「はじめる」 | 受験 / 資格の選択画面(requirements.md:4-2 の 1)。※画面の文言は「受験」「資格」、要件は「受験 / 資格勉強」(C-3) | ○ | | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |
| 2-2 | 「受験」→ 目標大学を空のまま次へ / 51文字入れる | 先へ進めない・エラーが出る(必須・50文字以内) | ○ | | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |
| 2-3 | 大学名を入れて次へ | 偏差値・科目数の画面。科目数の初期値は3、＋－で1〜8 | ○ | | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |
| 2-4 | 目標偏差値・現在の偏差値に 25.0〜80.0 の外の値、小数2桁を入れる | 先へ進めない・エラー(各 25.0〜80.0、0.1刻み) | ○ | | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |
| 2-5 | 目標 ≤ 現在で次へ | 「現在の偏差値で目標に届いています」、概算は出ない | ○ | | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |
| 2-6 | 目標 > 現在で次へ | 「約○〜○時間」と「あくまで目安です」 | ○ | | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |
| 2-7 | 次へ | 目標勉強時間の初期値が概算の上限(20,000超なら20,000)。試験日のカレンダーは明日が選ばれた状態、今日以前は選べない。選んだ日が「試験日: 2027年2月25日(あと140日)」の形で大きく出る | ○ | | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |
| 2-8 | 「戻る」で偏差値・科目数を変えて、また進む | 目標勉強時間を書き換えていなければ新しい上限に変わる。書き換えていればその値のまま(requirements.md 4-2 の 5) | ○ | | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |
| 2-9 | 目標勉強時間に 0・20001 を入れる | 先へ進めない・エラー(1〜20,000時間) | ○ | | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |
| 2-10 | 1日の時間の画面。「最低」「努力目標」をタップ | 初めは「未設定」。下からドラムロール(時間0〜16・分0/10/20/30/40/50)と「完了」。動かさずに「完了」でも確定。0時間0分・16時間10分以上は選べない。努力目標 ≥ 最低 | ○ | | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |
| 2-11 | (SE)ドラムロール・カレンダー・キーボードを出す | 「次へ」「完了」が隠れない。隠れても閉じる・スクロールで押せる | ○ | - | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |
| 2-12 | 各画面で「戻る」 | 1つ前のステップに戻り、入れた値が残っている | ○ | | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |
| 2-13 | 途中でアプリを終了して起動し直す(1-6) | 同じ画面から続けられ、入れた値が残っている | ○ | | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |

### 3-3. オンボーディング: 資格(一覧・「その他」)
| No | 操作 | 期待する結果 | SE | Pro Max | 気になった点 |
|----|------|-------------|----|---------|-------------|
| 3-1 | 「資格」 | 上に「資格名で絞り込む」、下に26資格の一覧(目安時間の上限が少ない順)、一番下に「その他(一覧にない資格)」 | ○ | | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |
| 3-2 | 絞り込みに資格名の一部を入れる | 一部一致で絞り込まれる | ○ | | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |
| 3-3 | 当てはまらない文字を入れる | 「見つかりません。『その他』から入力してください」。「その他」は出たまま | ○ | | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |
| 3-4 | 一覧の資格をタップ | 「次へ」なしで概算画面へ。出典の名前と更新日が文字で出る(リンクなし)。「約○〜○時間」か「約○時間」と「あくまで目安です」 | ○ | | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |
| 3-5 | 次へ | 目標勉強時間の初期値が概算の上限 | ○ | | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |
| 3-6 | 戻って別の資格を選び直す | 目標勉強時間を書き換えていなければ新しい上限に変わる | ○ | | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |
| 3-7 | 「その他」をタップ → 資格名を空・51文字で次へ | 先へ進めない(50文字以内) | ○ | | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |
| 3-8 | 資格名を入れて「次へ」 | 概算を飛ばして目標時間・試験日の画面。目標勉強時間は空欄 | ○ | | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |
| 3-9 | 「その他」の目標時間画面で「戻る」 | 資格の選択画面へ(概算画面には戻らない) | ○ | | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |
| 3-10 | (SE)一覧のスクロール・キーボード | 一番下の「その他」までスクロールで届く。キーボードで隠れない | ○ | - | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |

### 3-4. ペース確認・「OK、登録する」・登録済みの確認
※ 4-6〜4-8 は「4. 状態の書き込み」より前に行う(書き込みの後に同じ Apple アカウントで「OK、登録する」を押すと止まるため。0 の「書き込みの後にしてはいけないこと」)
| No | 操作 | 期待する結果 | SE | Pro Max | 気になった点 |
|----|------|-------------|----|---------|-------------|
| 4-1 | ペース確認の画面を見る | 最低勉強時間ペース・努力目標勉強時間ペースそれぞれ「時間 × D = 合計(目標の何%か)」。「このペースで大丈夫ですか？」と「修正する」「OK、登録する」(requirements.md 4-4) | ○ | | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |
| 4-2 | 最低ペースで目標に届かない値で来る | 警告と「目標達成には1日○時間○分必要です」(10分単位に切り上げ)。警告が出ていても「OK、登録する」を押せる | ○ | | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |
| 4-3 | 「修正する」 | 1日の時間の画面に戻る | ○ | | 2026-12-07 までに確認済み(ユーザー報告「3-4 の 4-3 まで終了」) |
| 4-4 | 「OK、登録する」→ Apple の画面でキャンセル | 何も表示されず、ペース確認のまま | ○ | | 2026-12-10(Google) |
| 4-5 | 「OK、登録する」→ ログイン | 処理中はボタンを押せない(「登録中...」)。保存できたら課金画面へ(requirements.md:275-276) | ○ | | 2026-12-09。Google でログイン。P-208(登録できない)を見つけ、修正後に課金画面へ進んだ |
| 4-6 | (もう1台で同じ Apple アカウントを使い、オンボーディングして)「OK、登録する」 | 画面の上に「この Apple アカウントは登録済みです」「今回入力した目標に入れ替えますか？…」と「入れ替える」「今の目標のまま続ける」(requirements.md:277) | ○ | | 2026-12-10(Google) |
| 4-7 | 4-6 で「今の目標のまま続ける」 | 今回の入力が消え、課金画面へ(まだ契約がないため) | ○ | | 2026-12-10(Google) |
| 4-8 | 4-6 をもう一度行い「入れ替える」 | 新しい目標になり、積み上げは0から。契約がないので課金画面へ | ○ | | 2026-12-10(Google) |
| 4-9 | (SE)ペース確認・重なる確認を見る | 数字が切れない。ボタンがスクロールで押せる | ○ | - | 2026-12-10(Google) |

### 3-5. 課金画面(Xcode の Run で起動したときだけ。W15 では途中まで)
| No | 操作 | 期待する結果 | SE | Pro Max | 気になった点 |
|----|------|-------------|----|---------|-------------|
| 5-1 | 課金画面を見る | 「合格ウォッチ プレミアム」、できること3行、月額・年額のカード(初めはどちらも選ばれていない。年額に色付きの枠と「16%お得」)、購入ボタン(プランを選ぶまで押せない)、「購入を復元する」、自動更新の説明、利用規約・プライバシーポリシー。戻るはない(requirements.md 4-5 の 2) | 実機 | | 2026-12-10 ユーザー決定: 実機の確認(W12)で確かめる |
| 5-2 | 価格を見る | 月額300円・年額3,000円の円建て(StoreKit 設定ファイルの値)。※米ドルで出たら StoreKit 設定ファイルが効いていない(P-022) | 実機 | | 2026-12-10 ユーザー決定: 実機の確認(W12)で確かめる |
| 5-3 | 月額を選ぶ →「購入する」→ 購入シートでキャンセル | 何も表示されず課金画面のまま | 実機 | | 2026-12-10 ユーザー決定: 実機の確認(W12)で確かめる |
| 5-4 | 「購入する」→ 購入シートで購入 | 処理中は全ボタンを押せず「処理中...」。その後、課金画面のまま「購入の確認ができませんでした。通信状況を確認して「購入の復元」をお試しください」(Emulator ではサーバーの確認が通らないため。A-3)。**購入に成功してホーム/X 連携へ進むことは W12 で確かめる** | 実機 | | 2026-12-10 ユーザー決定: 実機の確認(W12)で確かめる |
| 5-5 | 「購入を復元する」(5-4 の後) | 処理中の表示の後、5-4 と同じ文言で課金画面のまま(A-3)。**復元の成功は W12** | 実機 | | 2026-12-10 ユーザー決定: 実機の確認(W12)で確かめる |
| 5-6 | Xcode の Manage Transactions で取引をすべて消してから「購入を復元する」 | 「復元できる購入が見つかりませんでした」(requirements.md 4-5 の 2) ※消し方は Xcode の版で違うことがある | 実機 | | 2026-12-10 ユーザー決定: 実機の確認(W12)で確かめる |
| 5-7 | 利用規約・プライバシーポリシーを押す | Safari で暫定のページが開く(requirements.md 4-5 の 2) | 実機 | | 2026-12-10 ユーザー決定: 実機の確認(W12)で確かめる |
| 5-8 | アプリを終了して起動し直す(1-6) | 課金画面から始まる | 実機 | | 2026-12-10 ユーザー決定: 実機の確認(W12)で確かめる |
| 5-9 | (SE)全体 | スクロールで下のリンクまで届く。カード・ボタンが切れない | 実機 | - | 2026-12-10 ユーザー決定: 実機の確認(W12)で確かめる |
- 取り消し(返金)は W15 では操作しない。アプリへの反映(Apple からの通知で課金切れになる)は W12 で確かめる

---

## 4. 状態の書き込み(Emulator UI。1つに決めた手順)

前提: 第1部を終え、テストユーザーが課金画面にいる(登録済み・契約なし)。Emulator は 1-2 から起動したまま。
書くのは Emulator(demo-gokaku)の中のテストデータだけで、本番には触れない。Emulator UI からの書き込みは管理者として行われ、Firestore のルールは通らない(A-10)。

### 4-1. テストユーザーの UID を見つける
1. Mac のブラウザで http://127.0.0.1:4100 を開く
2. 上のタブの「Authentication」を開く
3. ユーザーの一覧(列: Identifier・Provider・Created・Signed In・User UID)から、Provider が Apple のアイコンの行を探す。複数あるときは「Signed In」が一番新しい行
4. その行の「User UID」の値を控える(以下 `<UID>`)
5. 上のタブの「Firestore」→「Data」で `users` コレクションを開き、`<UID>` のドキュメントがあり、その中に `activeGoalId`(文字列)があることを確かめる。無ければ別のユーザーの UID なので 3 に戻る(activeGoalId があることが「登録済み」の判定。src/features/billing/subscriptionRepository.ts:107)

### 4-2. 書き込み①「契約中」
登録の時点で `users/<UID>` には `subscription: null` がある(A-10)。これを次の形に書き換える:

| 場所 | フィールド | 型 | 値 |
|------|-----------|----|----|
| users/`<UID>` | subscription | map | (下の2項目だけ) |
| 〃 subscription の中 | status | string | `active` |
| 〃 subscription の中 | expiresAt | number | `4102444800000` |

- expiresAt は「契約が切れる日時」のミリ秒の数値(Timestamp 型ではない)。4102444800000 は 2100-01-01 00:00(UTC)で、確認中に切れないように遠い先にしてある
- 手順:
  1. Firestore の `users/<UID>` を開き、`subscription` の行にマウスを乗せ、鉛筆のアイコン(Edit field)を押す
  2. Type を `map` に変える
  3. map の中に項目を2つ足す: `status`(Type: string、値 `active`)、`expiresAt`(Type: number、値 `4102444800000`)
  4. Save を押す
  5. 表示が `subscription: {status: "active", expiresAt: 4102444800000}` になったことを確かめる(ほかの項目(productId など)は足さない。アプリの判定は status と expiresAt だけを見る)
- 書いたら、シミュレータでホーム画面に一度戻ってからアプリに戻る(⇧⌘H のあとアプリのアイコンを押す)。課金画面にいるとき、アプリに戻ったところで契約を確かめ直し、X 連携画面へ移る(src/features/billing/SubscriptionBoundary.tsx:230-233,290-299)
- → 第2部の 5-11 から続ける

### 4-3. 書き込み②「X 連携済み」
第2部の X 連携画面の確認(6-1〜6-4)が終わってから行う。登録の時点で `users/<UID>` には `xLinked: false` がある(A-10)。

| 場所 | フィールド | 型 | 値 |
|------|-----------|----|----|
| users/`<UID>` | xLinked | boolean | `true` |

- 手順:
  1. Firestore の `users/<UID>` の `xLinked` の行で、鉛筆のアイコン(Edit field)を押す
  2. 値を `true` にする(Type は boolean のまま)
  3. Save を押し、表示が `xLinked: true` になったことを確かめる
- 書いたら、**1-6 でアプリを起動し直す**(X 連携画面にいるときは、アプリに戻るだけではホームへ移らない。起動したときに判定し直してホームへ移る。SubscriptionBoundary.tsx:220-234)
- xUsername・xTokens などは書かない(アプリはどれも読まない。投稿の仕組みは W15 では動かない。A-10)

### 4-4. 同じ Apple アカウントのもう1台
- 書き込みはアカウント(UID)ごとなので、同じ Apple アカウントでログインしているもう1台も同じ状態になる。もう1台は 1-6 で起動し直せばホームへ進む
- 別の Apple アカウントを使う台は、その UID で 4-1〜4-3 を行う

---

## 5. チェック表 第2部(書き込みの後: X 連携画面・ホーム・タイマー・目標の変更・ログアウト)

### 5-A. 課金画面から X 連携画面へ(書き込み①の後)
| No | 操作 | 期待する結果 | SE | Pro Max | 気になった点 |
|----|------|-------------|----|---------|-------------|
| 5-11 | 4-2 を書いた後、ホーム画面に戻ってアプリに戻る | 課金画面から X 連携画面へ移る(requirements.md 3-4 の起動・復帰時の画面遷移) | ○ | | 2026-12-09 |

### 5-B. X 連携(W15 では途中まで。書き込み①の後・②の前)
| No | 操作 | 期待する結果 | SE | Pro Max | 気になった点 |
|----|------|-------------|----|---------|-------------|
| 6-1 | X 連携画面を見る | 戻る・スキップはない(requirements.md:303)。Emulator では開いた直後に「通信できませんでした。電波の良い場所で再度お試しください」と「再試行」が出る見込み(A-5) | ○ | | 2026-12-09 |
| 6-2 | 「再試行」 | 同じ表示に戻る。本物の X の認可画面・ブラウザは開かない | | | 2026-12-10 ユーザー判断: このテストは不要(行わない) |
| 6-3 | Emulator のターミナル A のログを見る | xAuthorization が「X authorization is not configured」で断られている。X(api.x.com など)への通信の記録がない(本番の X に投稿しないことの確認) | ○ | | 2026-12-09。ログは「No value found for secret parameter X_OAUTH_CLIENT_ID」等(Emulator に X の鍵がないため断る)。X への通信なし |
| 6-4 | (SE)画面全体 | 文字・ボタンが切れない | ○ | - | 2026-12-09 |
| 6-5 | 4-3 を書いた後、1-6 で起動し直す | ホームへ | ○ | | 2026-12-09 |
- **W12 で確かめるもの**: 認可画面、確認画面(アイコン・@ユーザー名、「このアカウントで連携」「別のアカウントにする」)、投稿許可の「最低勉強時間に届かなかった日に、翌0:00にXへ自動投稿します。許可しますか？」(「許可する」「許可しない」)、連携の完了、設定からの再連携

### 5-C. ホーム
| No | 操作 | 期待する結果 | SE | Pro Max | 気になった点 |
|----|------|-------------|----|---------|-------------|
| 7-1 | ホームを見る | 上から: 大きな達成率(%。小数1桁で切り捨て)と緑の進捗スライダー、その下に積み上げ時間(○時間○分)/「あと○日」と「残り必要時間」のカード/最低・努力目標の達成日数(「○日 / 経過○日」)のカード/右上に「編集」(requirements.md 4-6) | ○ | | 2026-12-09(スクショで確認) |
| 7-2 | (SE)ホーム全体 | スクロールなしで収まる(requirements.md:336) | ○ | - | 2026-12-09 |
| 7-3 | 達成日数を見る | 0:00 の判定が動かないため「0日 / 経過0日」のまま(A-6) | ○ | | 2026-12-09 |
| 7-4 | 下部タブを見る | ホーム=家、タイマー=ストップウォッチのアイコン+文字。選んだタブはブルー | ○ | | 2026-12-09 |

### 5-D. タイマー
| No | 操作 | 期待する結果 | SE | Pro Max | 気になった点 |
|----|------|-------------|----|---------|-------------|
| 8-1 | タイマータブを開く | 中央に 00:00:00、丸い「開始」ボタン、「今日の勉強時間 ○時間○分」、最低・努力目標の進み具合のバー(requirements.md:342-343) | ○ | | 2026-12-09 |
| 8-2 | 初めて「開始」 | iOS の通知の許可ダイアログが出る(requirements.md 3-2) | ○ | | 2026-12-09。※ダイアログのアプリ名が「gokaku」(P-210) |
| 8-3 | 許可して開始 | 経過時間が進み、「勉強中」と表示。ボタンが「停止」に変わる。タイマーのタブに小さな印 | ○ | | 2026-12-09 |
| 8-4 | 数分後「停止」 | 経過時間が 00:00:00 に戻り、今日の勉強時間に足される。ホームの積み上げ時間も増える | ○ | | 2026-12-09。1分で停止し積み上げが増えた |
| 8-5 | 計測中にアプリを閉じて数分後に開く | 計測が続いている(閉じていた時間も含む) | ○ | | 2026-12-09 |
| 8-6 | 1-8 で短い間隔にして開始し、2分待つ(タイマー画面・ホームのどちらでも) | 画面の上に「勉強中？」とボタン「勉強中」が重なって出る | ○ | | 2026-12-09(短い間隔で確認) |
| 8-7 | 8-6 で「勉強中」を押す | 確認が消えて計測が続く。次は開始から4分で出る | ○ | | 2026-12-09(短い間隔で確認) |
| 8-8 | 確認に1分応答しない | 確認を出した時刻で自動停止。次にタイマー画面を開いたとき上部に一度だけ「「勉強中？」に応答がなかったため、○時○分で計測を停止しました」と「閉じる」。閉じたら二度と出ない | ○ | | 2026-12-09(短い間隔で確認) |
| 8-9 | 短い間隔で開始し、すぐホーム画面(シミュレータ)に戻って2分待つ | 通知「勉強中？」(アクション「勉強中」)が届く。「勉強中」で計測が続く | ○ | | 2026-12-09(短い間隔で確認) |
| 8-10 | 通知を許可しない状態(設定アプリで通知をオフ)でタイマー画面を開く | 「通知がオフのため、アプリを閉じていると計測開始から120分で計測が止まります。設定アプリで通知を許可してください」 | ○ | | 2026-12-09。確認時のビルドは「60分」。3-14 で「120分」に変更済み |
| 8-11 | (SE)タイマー全体・確認の重なり | 切れずに収まる | ○ | - | 2026-12-09 |
| 8-12 | 確認が終わったら 1-8 の 5 で本番の間隔に戻す | 「今の設定を表示」で 間隔=7200秒・応答期限=600秒 | ○ | | 2026-12-09。本番の間隔(今のビルドは3600秒)に戻した。3-14 で120分(7200秒)に変更済み |
- ライブアクティビティ・ロック画面からの操作は Work 12(実機)で確かめるので、ここでは見るだけ

### 5-E. 目標の変更
| No | 操作 | 期待する結果 | SE | Pro Max | 気になった点 |
|----|------|-------------|----|---------|-------------|
| 9-1 | ホームの「編集」 | 「目標の数値」「設定とリンク」「目標そのものを変更」「ログアウト」「アカウント削除」「キャンセル」(requirements.md 4-7) | ○ | | 2026-12-09(設定タブ) |
| 9-2 | 「目標の数値」 | 今の値が入った「目標の数値を変更」。目標勉強時間・試験日・1日の最低/努力目標・偏差値と科目数(受験のみ) | ○ | | 2026-12-09 |
| 9-3 | 範囲外の値にする | 保存できない | ○ | | 2026-12-09 |
| 9-4 | 値を変えて「キャンセル」 | 変更が捨てられる | ○ | | 2026-12-09 |
| 9-5 | 値を変えて「保存」 | 閉じてホームの達成率・残り日数などが計算し直される。積み上げ時間は引き継ぐ。偏差値・科目数を変えても目標勉強時間は変わらない | ○ | | 2026-12-09 |
| 9-5a | 9-2 を開き直し、目標勉強時間→目標偏差値→現在の偏差値→目標勉強時間 の順に欄を順にタップして数字キーボードを出す | 回ってきたどの欄でもキーボードの上に「完了」が出る。押すとキーボードが閉じる(3-9b・problem P-201) | ○ | | 2026-12-09 |
| 9-6 | 「設定とリンク」 | 「勉強中？」確認(初期ON)・X投稿(初期OFF)・「Xアカウントを変更」・「サブスクリプションの管理」・利用規約・プライバシーポリシー・押せない「お問い合わせ（準備中）」・保存・キャンセル(requirements.md 4-7) | ○ | | 2026-12-09 |
| 9-7 | 「勉強中？」確認を OFF にして保存 → 次の計測 | 次に開始した計測から確認が出ない | ○ | | 2026-12-09 |
| 9-8 | 「Xアカウントを変更」 | X 連携画面が開き、6-1 と同じく「通信できませんでした。…」と「再試行」が出る見込み(途中まで。再連携の完了は W12) | ○ | | 2026-12-10。「再試行」に加え再連携用の「ホームへ戻る」も出る(requirements 332行目のとおり) |
| 9-9 | 「サブスクリプションの管理」 | Apple の管理画面が開く(シミュレータでどう出るかは未確認) | ○ | | 2026-12-10。Apple の管理画面(シート)が開き「接続できません」「再試行」「キャンセル」。シミュレータに App Store のアカウントがないため(P-209 と同じ)。中身は W12 で確かめる |
| 9-10 | 計測中に「目標そのものを変更」 | 先にタイマーの停止を案内され、始められない | ○ | | 2026-12-10。「計測中です。先にタイマーを停止してください」 |
| 9-11 | 停止してから「目標そのものを変更」 | 「積み上げ時間は0からになります」の確認 →「変更する」で空欄から目標入力 | ○ | | 2026-12-10 |
| 9-12 | 最初の入力画面で「戻る」 | 変更が捨てられ、ホームへ。目標は前のまま | ○ | | 2026-12-10 |
| 9-13 | 最後まで入力してペース確認で「目標の変更を反映」 | 新しい目標でホーム。積み上げは0から。再購入・再連携は求められない | ○ | | 2026-12-10 |
| 9-14 | (SE)各ポップアップ | スクロールで保存・キャンセルまで届く。ドラムロール・カレンダーで隠れない | ○ | - | 2026-12-10 |
- X投稿を ON にして保存しても、W15 では投稿は起きない(0:00 の判定・投稿の仕組みが Emulator で動かない。A-6)

### 5-F. ログアウト・アカウント削除(削除は途中まで)
| No | 操作 | 期待する結果 | SE | Pro Max | 気になった点 |
|----|------|-------------|----|---------|-------------|
| 10-1 | 計測中に「ログアウト」 | 「計測中です。先にタイマーを停止してから再試行してください」 | ○ | | 2026-12-10 |
| 10-2 | 停止して「ログアウト」 | 「ログアウトしますか？」「ログアウトしても、クラウドの目標・履歴は保持されます。端末の記録・入力・トークン・送信待ちは消去されます。」 | ○ | | 2026-12-10 |
| 10-3 | 「ログアウト」を押す | 初回起動画面へ | ○ | | 2026-12-10 |
| 10-4 | 初回起動画面の「はじめる」からオンボーディングを進め(値は何でもよい)、同じ Apple アカウントで「OK、登録する」→「今の目標のまま続ける」 | 登録済みの確認が出て、「今の目標のまま続ける」で前の目標が残っていて、ホームへ(契約中・X 連携済みのまま。Emulator を止めていない場合) | ○ | | 2026-12-10(同じ Google アカウント) |
| 10-5 | 「アカウント削除」 | 「アカウントを削除しますか？」「アカウントと関連する全データ・Xのトークンを削除します。」「アカウント削除だけではAppleの定期課金は停止しません」と「サブスクリプションの管理」 | ○ | | 2026-12-10 |
| 10-6 | 「アカウントを削除」→ Apple の本人確認 | Emulator では Apple 認証の失効が無いため完了しない見込み。「処理が完了していません。再試行して完了してください。」などが出る(A-7)。出た文言と、止まった画面を書く。**削除の完了は W12 で確かめる** | × | | 2026-12-10。文言は予想どおりだが、原因はサーバーが Google の本人確認を断る不具合(P-212。本番でも起きる)。3-16 で直したあともう一度確かめる / 2026-12-10 ユーザー判断: このテストは不要(行わない) |
| 10-7 | (SE)確認の重なり | 文字・ボタンが切れない | ○ | - | 2026-12-10 |
- 10-5〜10-7 は各機種の最後に行う(削除が途中で止まった後の状態は確認の対象外。止まった後は 1-4 でアプリを消してよい)

---

## W12 に回すもの(W15 では途中まで)

| 項目 | W15 で確かめる範囲 | W12 で確かめること |
|------|------------------|-------------------|
| 購入 | 課金画面・購入シート・キャンセル・処理中・確認失敗の文言(5-1〜5-6) | Sandbox の購入が確定し、X 連携画面へ進む。復元。取り消しで課金切れになる |
| X 連携 | X 連携画面の表示・「通信できませんでした」で止まること・X へ通信しないこと(6-1〜6-4、9-8) | 本物の X の認可画面 → 確認画面 → 投稿許可 → 連携の完了(投稿はしない)。設定からの再連携 |
| アカウント削除 | 確認の文言・Apple の本人確認の後に止まる場所と文言(10-5〜10-7) | 削除の完了と、その後の状態 |

手順の骨組みは w12-additions.md。

---

## B. 未確認のこと

1. シミュレータで Sign in with Apple を最後まで通せるか(Apple アカウントのサインイン・このビルドの署名で動くか)。このプロジェクトでの実施記録が見当たらない。通らなければ、オンボーディングの登録より先は確かめられない
2. 1-4 のキーチェーンの消去で、シミュレータの Apple アカウントのサインインが外れるか
3. dev-lockscreen-spike を開いたとき、起動時の判定で別の画面に移されないか
4. 5-4・5-5 の購入の確認の失敗で、サーバーが internal になるか unavailable になるか(アプリの表示はどちらでも同じ)
5. Xcode の Manage Transactions のメニュー名・操作(Xcode の版による)
6. Functions Emulator が X・課金の鍵を Secret Manager(demo-gokaku)に読みに行ったときのログの出方
7. アカウント削除の 10-6 が、実際にどの文言で止まるか(コード上は Apple の失効で失敗する見込み)
8. 「サブスクリプションの管理」がシミュレータでどう開くか
9. Emulator UI(v1.15.0)の画面の細部(鉛筆のアイコンの位置、map の中に項目を足すボタンの見た目)。手順はこの版の画面のコード(Edit field・Type の選択・Save)から書いた。画面で実際に操作した記録はない

## C. ユーザーの決定(2026-12-02)

1. シミュレータでサインインする Apple アカウント: 普段の Apple アカウントを2台とも使う
2. 2機種の分け方: 上の案のとおり(SE で受験ルートを登録して課金画面まで → 16 Pro Max で同じ Apple アカウントで資格ルート → 登録済みの確認 → 書き込み → 2台ともホーム以降。「その他」は片方で途中まで)
3. 文言: 画面の「受験」「資格」のまま(requirements の書き方を画面に合わせた)

---

## A. 調べて確定したこと(根拠)

### A-1. 開発ビルドは Emulator(demo-gokaku)につながる
- 開発ビルド(__DEV__=true)だけ Emulator の接続先を使う: src/config/firebase-emulator.ts:18-31(127.0.0.1、auth 9199・firestore 8180・functions 5101)
- アプリに入る Firebase 設定は config/GoogleService-Info.emulator.plist(PROJECT_ID=demo-gokaku): app.json:17。APP_ENV=production のときだけ本番の plist に差し替え: app.config.js:26-47
- ロック画面などからの送信先も Debug は Emulator: plugins/withNativeSyncBaseURL.js:36,62-63
- Emulator のポート: firebase.json:18-27(auth 9199・functions 5101・firestore 8180/ws 9250・hosting 5150・ui 4100・hub 4410・logging 4510)。.firebaserc の default は demo-gokaku
- Metro は 8181: package.json の scripts(start・ios)、scripts/e2e.js:48
- sokumeishi は auth 9099・firestore 8080・hosting 5002(/Users/jime0083/sokumeishi/firebase.json)と Metro 8081 で、gokaku と重ならない(problem.txt:2641-2649 P-190)

### A-2. Metro と接続 URL
- Debug 構成の .app は JS を埋め込まない(ios/gokaku.xcodeproj/project.pbxproj:410「Bundle React Native code and images」で Debug は SKIP_BUNDLING=1)。Metro を別に起動しておく必要がある。Xcode のビルドが Metro を自動起動する段(Start Packager)はない(同ファイルに該当の段なし)
- ios/ に RCT_METRO_PORT の指定はない(grep で0件)。dev-client に 8181 を教えるには URL を開く: `gokaku://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8181&disableAutoLaunch=1`(scripts/e2e.js:413-415。scheme は app.json:7)
- disableAutoLaunch=1 で開発メニューの自動表示を止める(problem.txt:2651- P-191、scripts/e2e.js:409-412)
- Emulator の起動は E2E と同じく `--only auth,firestore,functions --project demo-gokaku`(scripts/e2e-env.js:26,264-271)。事前に functions のビルドが要る(scripts/e2e-env.js:259-261、package.json の emulators)
- 止めるときは自分が起動したものを PID で(CLAUDE.md・problem P-008。scripts/e2e-env.js:8,212-230 は Emulator に SIGINT、Metro に SIGTERM)

### A-3. Xcode の Run と StoreKit 設定ファイル
- prebuild のたびに config/gokaku.storekit を ios/gokaku.storekit にコピーし、スキーム gokaku の LaunchAction に StoreKitConfigurationFileReference を入れる: plugins/withStoreKitConfig.js:35-79。今の ios/gokaku.xcodeproj/xcshareddata/xcschemes/gokaku.xcscheme:63-65 に入っている
- スキームの StoreKit 設定は Xcode の Run のときだけ効く。npx expo run:ios・simctl では効かず Apple の Sandbox に問い合わせる: problem.txt:780-805 P-022
- Xcode の Run は既定で Debug 構成 → Emulator につながる(A-1)
- 購入・復元の後、アプリは必ずサーバーの verifyApplePurchase で確認し、active のときだけ完了処理をして次の画面へ進む: src/app/paywall.tsx:125-149
- サーバーは Apple の App Store Server API に transactionId を問い合わせる(本番→Sandbox): functions/src/applePurchase/verifyApplePurchase.ts:100-120、appleClients.ts:25-33。鍵(APPLE_IAP_SIGNING_KEY ほか)はシークレット: functions/src/applePurchase/config.ts:9-15。functions/ に .secret.local はなく、functions/.env.local のキーは APPLE_IAP_APP_APPLE_ID だけ
- 結論: Xcode の StoreKit 設定ファイルで作った取引は Apple のサーバーに存在しない(ローカルの取引)。加えて Emulator には鍵がない。このため Emulator につないだ状態では、サーバーの確認は通らず、課金画面のまま失敗の文言が出る見込み
  - 鍵が無いときに AppStoreServerAPIClient の作成で例外になるか、問い合わせで例外になるかは未確認。前者なら internal、後者なら verification-unavailable(verifyApplePurchase.ts:104,:271,:284-287)。アプリは reason の無いエラーも verification-unavailable に丸める(src/features/billing/verifyPurchase.ts:57-63)ので、表示はどちらでも「購入の確認ができませんでした。通信状況を確認して「購入の復元」をお試しください」(src/app/paywall.tsx:50-51,65-67)
- 取り消し(返金): Xcode のローカル取引ではサーバーへの通知(App Store Server Notifications)が届かないため、アプリ側の課金切れには反映されない見込み(未確認)。W12 で確かめる

### A-4. Sign in with Apple と Auth Emulator
- 「OK、登録する」は Sign in with Apple → 目標の保存(requirements.md:275)。nonce 付きで Firebase Auth にログイン(progress.txt 3-5b-1、src/features/account/appleSignIn.ts:87 で Emulator 接続)
- Auth Emulator は IdP の id_token を署名検証せずにデコードするだけ(node_modules/firebase-tools/lib/emulator/auth/operations.js:1895-1918 の parseClaims は jsonwebtoken.decode。sub があればよい)。本物の Apple の ID トークンも通る見込み(コード上)
- シミュレータで Apple の認証画面が出て ID トークンを受け取れるには、シミュレータの「設定」で Apple アカウントにサインインしている必要がある(Apple の仕様。このプロジェクトでの実施記録は problem/progress に見当たらない → 未確認)
- 開発用の画面(dev-lockscreen-spike・dev-firebase-probe)はメール/パスワードの Emulator 専用ユーザーでログインする(src/app/dev-lockscreen-spike.tsx:89-112)。Work 15 では押さない(別アカウントでログインし直し、3-7 の「他アカウントの記録を消す」が動くため)

### A-5. X 連携(Emulator)
- xAuthorization の pending・begin・complete・confirm・discard はすべて最初に readAuthorizationConfig を呼ぶ(functions/src/xAuth/authorizationCallable.ts:98-140,156-200)。設定(X_OAUTH_CLIENT_ID・SECRET・暗号鍵はシークレット、X_OAUTH_REDIRECT_URI・X_OAUTH_STATE_TTL_SECONDS は実行時の環境変数: functions/src/xAuth/config.ts:3-31)が無いと failed-precondition(:163-164,:197-198)
- functions/.env.local に X の設定はなく .secret.local もない → Emulator では設定が無い。P-090 の修正で、未設定でも Emulator は起動時に入力を求めず、呼び出し時に failed-precondition(problem.txt:1539-1546)
- Functions Emulator は .secret.local に無いシークレットを Secret Manager から demo-gokaku として読もうとする(node_modules/firebase-tools/lib/emulator/functionsEmulator.js:1045-1085)。本番の syuchyuchyu には問い合わせない。読めなくても X_OAUTH_REDIRECT_URI が無いので必ず設定エラーになる
- アプリの X 連携画面は、開いた時点の getPending が失敗すると「通信できませんでした。電波の良い場所で再度お試しください」と「再試行」を出す(src/app/x-link.tsx:19,66-76,177-180)。本物の X の認可画面には進まない。X への通信(token_exchange・profile_read・revoke)は設定の読み込みの後なので、起こらない(authorizationCallable.ts:98-140)
- オンボーディングの X 連携画面には戻る・スキップがない(requirements.md:303)。登録済み・契約中で X 未連携なら起動時に X 連携画面へ行く(SubscriptionBoundary.tsx:165,224-233)。→ ホーム以降へは 4-3 の書き込みで進む

### A-6. 0:00 の判定・X への投稿
- dailyStudyJudgement は onSchedule(functions/src/dailyJudgement/dailyJudgementSchedule.ts:144-147)。E2E と同じ起動(--only auth,firestore,functions)では Pub/Sub・Scheduler がなく、時刻になっても動かない
- 手で動かす仕組み(スクリプト・開発用の画面)はリポジトリにない(grep で runDailyJudgements を呼ぶのは functions 内部とテストだけ)
- 投稿の Scheduler(scheduledStudyPosting)も同じく動かない。X のトークン(xTokens)を読むのはこの投稿の処理だけ(functions/src/xPosting/postingSchedule.ts:83 の createActiveTokenStore)
- → チェック表から外す。ホームの達成日数は「0日 / 経過0日」のまま(判定済みの日だけ数える。requirements.md:325)

### A-7. アカウント削除(Emulator)
- 削除の流れは、サーバーへの削除の要求の前に Apple の本人確認と Apple 認証の失効を行う(src/features/account/accountActionFlow.ts:290-301)
- 失効は Firebase Auth の revokeToken(src/features/account/appleAccountAdapter.ts:60)。Auth Emulator には revokeToken の実装がなく(node_modules/firebase-tools/lib/emulator/auth/apiSpec.js:1939 に定義はあるが operations.js に実装なし)、実装のない操作は「is not implemented in the Auth Emulator」で失敗する(node_modules/firebase-tools/lib/emulator/auth/server.js:356-368)
- 失敗は apple-account-action-failed にまとめられる(appleAccountAdapter.ts:8,61-64)。→ Emulator では削除が完了しない見込み(実機での動きは未確認)
- X のトークンの X 側の失効は、設定が無ければ何もせずに進む(functions/src/account/revokeXTokens.ts:26-47)。本物の X には通信しない

### A-8. Emulator UI
- --only auth,firestore,functions でも UI(4100)は起動する(node_modules/firebase-tools/lib/emulator/controller.js:106-113。firebase.json:23 で enabled)
- Authentication の一覧の列は Identifier・Provider・Created・Signed In・User UID(Emulator UI v1.15.0 の UsersTable。~/.cache/firebase/emulators/ui-v1.15.0 の source map 内 src/components/Auth/UsersCard/table/UsersTable.tsx)
- Firestore のフィールドの編集は「Edit field」(鉛筆)→ Type の選択 → Save。保存は Firestore の Web SDK の updateDoc で、そのフィールドだけを書き換える(同 source map 内 src/components/Firestore/DocumentPreview/FieldPreview.tsx・api.tsx の updateField、DocumentEditor/index.tsx の Type 選択)
- Emulator UI は mockUserToken 'owner'(管理者)で Firestore Emulator につなぐ(同 FirestoreEmulatedApiProvider.tsx)ため、Firestore のルールは通らない
- number の入力は parseFloat で数値にして保存する(同 DocumentEditor/NumberEditor.tsx)。Web SDK は安全な整数を整数として保存する

### A-9. ios/ の状態
- ios/ は gitignore(prebuild で作る)。最後に作られたのは 2026-11-26 18:18(ios/gokaku.xcodeproj の更新時刻)。その後の package.json の変更は scripts の --port だけ(コミット d44c084)で、ネイティブの設定は変わっていない。スキームに StoreKit 設定が入っている(gokaku.xcscheme:63-65)

### A-10. 書き込み(4.)の形の根拠
- アプリは起動・復帰のたびに users/{uid} をサーバーから読み(src/features/billing/subscriptionRepository.ts:24-32,81)、次の3つで行き先を決める(同:104-110)
  - 登録済み: `activeGoalId` が空でない文字列(:107)
  - X 連携済み: `xLinked === true`(:108)。boolean の true だけ(文字列の "true" は不可)
  - 契約: `subscription` を normalizeSubscription で検査(:109)
- 契約の判定(src/features/billing/subscriptionAccess.ts)
  - subscription は map で、`status` が "active" か "expired"、`expiresAt` が number かつ安全な整数(Number.isSafeInteger)でなければ「契約なし」(:28-42)。ほかの項目は見ない
  - 利用できるのは `status === 'active'` かつ `expiresAt > 今のミリ秒` のとき(:69-73)
  - expiresAt はミリ秒の数値。サーバーも同じ形で保存する(subscriptionAccess.ts:3「サーバー保存のミリ秒数値」、functions/src/applePurchase/verifyApplePurchase.ts:184-198 で revocationDate/expiresDate のミリ秒をそのまま expiresAt に入れる)。Timestamp 型にすると number の検査で「契約なし」になる
  - サーバーが書く形は {status, productId, expiresAt, originalTransactionId, environment}(verifyApplePurchase.ts:198、requirements.md:396)。アプリの判定に要るのは status と expiresAt だけなので、書き込みはこの2つにした
- 端末のキャッシュ(src/features/billing/subscriptionCache.ts:31-56)は、サーバーから読めないときだけ使う(subscriptionRepository.ts:87-97)。サーバーから読めた値を検査した結果をそのまま保存し直す(:104-117)ので、書き込みの形はキャッシュの検査にも引っかからない
- 行き先の切り替え(src/features/billing/SubscriptionBoundary.tsx)
  - アプリに戻ったとき(AppState が active に戻ったとき)に判定し直す(:290-299)
  - 課金画面にいて利用できると分かったら X 連携画面(未連携)かホームへ移す(:230-233)→ 4-2 の後はアプリに戻るだけでよい
  - X 連携画面にいるときは、アプリに戻っても移さない。起動時(パス '/')の判定でだけ X 連携済みならホームへ移す(:220-229)→ 4-3 の後は起動し直す
- 登録の時点のフィールド: users/{uid} はサーバーの ensureUserAccount が createdAt だけで作る(functions/src/account/ensureUserAccount.ts:67)。「OK、登録する」で呼ぶ判定の履歴の初期化が、無い項目に xPostEnabled=false・xLinked=false・subscription=null を入れ、judgementRevisions(goal/settings/xLink/subscription=1)と履歴の1件目を作る(functions/src/dailyJudgement/initializeHistory.ts:33,155-160,195-199、requirements.md:421)→ 書き込みの時点で subscription と xLinked は既にある
- Firestore のルール: Emulator UI からの書き込みは管理者として行われルールを通らない(A-8)。書き込みの後のアプリからの更新(設定の保存・目標の数値の変更・目標の置き換え)は、変えた項目だけが検査される(firestore.rules:436-452 の isValidUsersUpdate は diff の affectedKeys で分岐)。subscription・xLinked はアプリが変えないので、検査に引っかからない。設定の履歴は xPostEnabled だけ(firestore.rules:394-416)、目標の置き換えは goal の counter だけ(src/features/goals/replaceGoal.ts:33-59)を見る
- サーバーの判定に引っかかる所(1か所。0 の「書き込みの後にしてはいけないこと」の根拠)
  - 「OK、登録する」は目標の保存の前に必ず判定の履歴の初期化(initializeJudgementHistory)を呼ぶ(src/features/goals/saveGoal.ts:171-174、src/features/goals/goalFirestoreDeps.ts:35-55、registerGoalFlow.ts:137-140)
  - 初期化済みのときは、各履歴の最新の記録の after が今の値と同じかを確かめ、違えばエラーにする(functions/src/dailyJudgement/initializeHistory.ts:163-185、:175 の sameSnapshot(entry.after, current[stream]))。Emulator UI で書いた subscription・xLinked は履歴に記録されないので食い違う
  - エラーは failed-precondition(functions/src/dailyJudgement/initializeHistoryCallable.ts:60-61)、アプリの表示は「登録できませんでした。時間をおいてもう一度お試しください」(registerGoalFlow.ts:60,148-151)
  - 目標の置き換え(「目標そのものを変更」)・設定の保存・数値の変更はこの初期化を呼ばない(初期化を呼ぶのは saveGoal だけ。grep で確認)
- 書き込まないもの: xUsername はアプリが読まない(grep で src に0件)。xTokens を読むのは投稿の Scheduler だけで W15 では動かない(A-6)。0:00 の判定も動かないため、履歴との食い違いは判定には影響しない。Emulator を止めると書き込みごと消える
- 履歴まで合わせて書く方法(judgementRevisions.subscription・xLink を 2 にし、judgementHistory/{subscription,xLink}/entries/2 を作る)もあるが、書く所が6か所に増えて間違えやすいため採らない。「OK、登録する」を書き込みの前に済ませる順番で避ける
