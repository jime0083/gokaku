# 実機テスト用に本番の設定のアプリを Xcode でユーザーの iPhone に入れる手順(タスク8-8)

作成日: 2026-12-12
対象: 本番の設定(本番の Firebase・本番の Cloud Functions につながる、`APP_ENV=production` の
prebuild + Xcode の Release 構成)のアプリを、Xcode の **Run**(Archive ではない。TestFlight は
審査に出すときだけ使う。requirements.md「実機テストは Xcode でビルドしてユーザーの iPhone に直接入れて
行う。TestFlight は審査に出すときだけ」2026-12-12 決定)でユーザーの iPhone に直接インストールするまで。

**このドキュメント作成のために `npx expo prebuild`・`xcodebuild`・`npx expo run:ios` 等の
ビルド・prebuild コマンドは実行していない。すでにリポジトリにある `ios/`(直近の開発ビルド用の
prebuild 結果)・`app.json`・`app.config.js`・`plugins/`・`src/config/firebase.ts` 等の
コードを読んで手順を確かめた。**

---

## 0. 前提

- 8-8a 完了(`app.json` の `expo.ios.buildNumber`・`ITSAppUsesNonExemptEncryption` 設定)
- docs/deploy/testflight.md が review PASS 済み(切り替えの仕組みの説明はそちらが詳しい。
  この手順書では Run に特有の点だけを扱う。Archive・TestFlight・輸出コンプライアンスの話は
  testflight.md を参照)
- manual-work.txt W12(実機での確認)はこの手順書のあとに行う(この手順書は W12 の前提)
- Apple Developer Program 登録済み(manual-work.txt W3 完了)。Xcode にユーザーの Apple ID が
  サインインしていること(Xcode > Settings > Accounts。確認方法は「3. 署名」で後述)

---

## 1. 準備

1. **iPhone の開発者モードを有効にする**: 設定 > プライバシーとセキュリティ > デベロッパモード を
   ON にする(ON にすると再起動を求められる。iOS 16 以降の仕組み。このアプリは iOS 17 以上対応なので
   必ず表示される見込み)。デベロッパモードが OFF のままだと、Xcode から送ったビルドを初回起動できない
   (Apple の既知の動作)
2. iPhone を Mac に **USB ケーブルで接続する**(同じ Wi-Fi 上の無線デバッグも Xcode は対応しているが、
   初回の接続はケーブルで行うことを推奨。無線での具体的な設定手順はこのドキュメントでは未確認)
3. iPhone の画面に「このコンピュータを信頼しますか?」が出たら「信頼」を選び、iPhone のパスコードを入れる
4. Mac の Xcode を開き、**Xcode > Settings(Preferences) > Accounts** にユーザーの Apple ID が
   登録されていることを確認する(登録されていなければ「+」から Apple ID でサインインする)

---

## 2. 本番の設定で Xcode プロジェクトを作り直す

リポジトリのルート(`/Users/jime0083/gokaku`)で実行する。

```sh
APP_ENV=production npx expo prebuild --platform ios --clean
```

- `APP_ENV=production` を付けることで、`app.config.js` がリポジトリ直下の本番の
  `GoogleService-Info.plist`(manual-work.txt W13・gitignore 済み)を使うように差し替える
  (詳しい仕組みは testflight.md の「2-1. Firebase の接続先」を参照)
- `--clean` を付けることで、既存の `ios/`(開発ビルド用の prebuild 結果)を確実に消してから
  作り直す(CLAUDE.md problem P-204 の決まり)
- このコマンドを実行したあと、作業中は `ios/` が本番の Firebase の設定になっていることに注意する
  (この状態で `npm run ios` 等の開発ビルドのコマンドを動かすと、Firebase は本番のまま・
  `NATIVE_SYNC_BASE_URL` は Xcode の Build Configuration 次第という混在状態になる。
  開発に戻る際は「8. 終わったら開発用に戻す」を必ず行う)

---

## 3. Xcode でスキームの Run が Release になっていることを確かめる

`Debug` のままだと本番の設定にならない。理由(コードで確認済み):

- `src/config/firebase.ts` の `assertProductionFirebaseConfigured()` は `__DEV__` が `true`
  (Debug ビルド)のときは何もせず早期 return する。`__DEV__` は React Native が Debug/Release の
  ビルド設定から自動的に決める値で、Debug のままだと Emulator 用の判定(`connectFirebaseEmulatorsIfNeeded`)
  や「本番の projectId でないと落とす」安全装置が効かない
- `plugins/withNativeSyncBaseURL.js` は、Xcode の **Build Configuration が `Debug` か `Release` か**で
  `NATIVE_SYNC_BASE_URL`(ロック画面・ライブアクティビティからの送信先)を書き分けている。`Debug` は
  `http://127.0.0.1:5101/...`(ローカルの Emulator。Mac の Metro を起動していても iPhone 実機からは
  届かない)、`Release` は本番の Cloud Functions の URL になる
- つまり **Debug のまま Run すると、Metro が必要な開発ビルドのまま起動し、ロック画面側の機能が
  ローカル Emulator 宛てのまま実機では動かない**。本番の設定で動かすには、Build Configuration を
  `Release` にする必要がある

**9-T1(2026-12-22)で自動化済み**: 「2. 本番の設定で Xcode プロジェクトを作り直す」の
`APP_ENV=production npx expo prebuild --platform ios --clean` を行うと、`plugins/withStoreKitConfig.js`
(config plugin)が `ios/gokaku.xcodeproj/xcshareddata/xcschemes/gokaku.xcscheme` の `LaunchAction`
(Run に対応)の `buildConfiguration` を自動的に `Release` にする(あわせて6章の StoreKit Configuration も
自動で `None` になる)。手で Edit Scheme を直す必要はない。**確認だけ**しておく:

1. `ios/gokaku.xcworkspace` を Xcode で開く(`.xcodeproj` ではなく **`.xcworkspace`**。
   CocoaPods を使っているため)
2. メニュー **Product > Scheme > Edit Scheme...**(または左上のスキーム名をクリックして
   「Edit Scheme...」)を開く
3. 左側の一覧で **Run** を選び、**Info** タブの **Build Configuration** が `Release` に
   なっていることを確認する(なっていなければ、`APP_ENV=production` を付け忘れて
   `npx expo prebuild` した可能性が高い。「2. 本番の設定で Xcode プロジェクトを作り直す」をやり直す)
4. 「Close」で閉じる

**`ios/` を自分で prebuild せず、すでにある `ios/gokaku.xcworkspace` をそのまま Xcode で開くだけの場合
(このドキュメントの冒頭の注記のとおり)は、直前に `ios/` を作ったときの `APP_ENV` 次第で
`Release`/`Debug` のどちらにもなり得る点に注意する**。上記の手順3で実際の値を必ず確認し、
`Debug` のままだった場合は「2. 本番の設定で Xcode プロジェクトを作り直す」から
`APP_ENV=production` を付けてやり直すこと。

**注意(2026-12-16 実機で発生。9-T1 で自動化)**: `npx expo prebuild --clean` で ios/ を作り直すと、
この設定(Release)と6章の StoreKit Configuration(None)は `APP_ENV` の値に応じて
config plugin が設定し直す。`APP_ENV=production` を付け忘れて prebuild すると、この章の設定は
開発用(Debug・StoreKit 設定ファイルあり)のままになる。戻し忘れて Debug のまま入れると、
起動時に開発用の画面(「Development Build」「Local Network Access Disabled」)が出る

---

## 4. 署名・Capabilities(詰まりやすい点)

`gokaku` ターゲット・`StudyWidget` 拡張ターゲットのそれぞれで:

1. プロジェクトナビゲータで `gokaku` プロジェクトを選び、対象のターゲットを選ぶ
2. **Signing & Capabilities** タブを開く
3. **Team** にユーザーの Apple Developer アカウント(Team ID `78G6667N9J`。testflight.md で
   確認済みの値)を選ぶ
4. **Automatically manage signing** にチェックが入っていることを確認する(入っていれば
   Xcode が実機向けの開発用証明書・プロビジョニングプロファイルを自動的に作成・更新する)

このアプリの entitlements(testflight.md の「4. 署名・Capabilities」で確認済み。`gokaku.entitlements`・
`StudyWidget` の `generated.entitlements`)には、App Group(`group.com.jime0083.gokakuwatch`)・
Sign in with Apple・Push Notifications(`aps-environment`。**実際にはリモート通知を使っていないが、
`expo-notifications` の config plugin が自動で entitlements に加える**。testflight.md で確認済み)
が入っている。Archive と同様に、Run でも Apple Developer の App ID(`com.jime0083.gokakuwatch`)に
これらの Capability が有効になっている必要がある見込み。

- **Sign in with Apple**: manual-work.txt W6 で有効化済み(確認済み)
- **App Groups**・**Push Notifications**: Apple Developer の画面で実際に有効化された記録は
  testflight.md の調査でも見当たらず、**Automatically manage signing で Xcode が自動的に
  App ID に追加してくれるか、追加に失敗して「Signing for "gokaku" requires a development team
  with ... capability」のようなエラーが出るかは未確認**。エラーが出た場合は
  developer.apple.com の Certificates, Identifiers & Profiles → Identifiers →
  `com.jime0083.gokakuwatch` を開き、該当の Capability にチェックを入れて保存してから、
  Xcode で signing をやり直す(Team を一度外して選び直す、または「Try Again」ボタン)
- **StudyWidget 拡張**(Bundle ID `com.jime0083.gokakuwatch.widget`)も同じ Apple ID・Team で
  自動署名される見込み(Automatically manage signing が有効なら、`gokaku` を Run するときに
  拡張も合わせて自動的に署名される、Xcode の標準動作)

---

## 5. 実機を選んで Run する

1. Xcode の左上の実行先(スキームの右側)で、接続した iPhone を選ぶ(シミュレータではなく実機)
2. **Product > Run**(▶ ボタン)を実行する
3. ビルドが終わると iPhone にインストールされ、自動的に起動する

**初回のみ必要になることがある手順(未確認。Apple の一般的な仕組みに基づく推測ではなく、
開発用証明書で署名されたアプリを初めて実機にインストールする際の既知の挙動):**
iPhone 側で「信頼されていないデベロッパー」の警告が出てアプリが起動しない場合、
設定 > 一般 > VPNとデバイス管理 を開き、ユーザーの Apple ID(開発者証明書)の行を選んで
「信頼」する。この画面の正確な位置・文言は iOS のバージョンによって異なる場合があるため、
実際の画面は iPhone 上で確認すること。

---

## 6. アプリ内課金(IAP)を Sandbox で試すときの注意(重要)

**コードを確認して分かった、見落としやすい点**: このリポジトリの Xcode スキームには、
`config/gokaku.storekit`(4-1a で作った、Emulator 向けの StoreKit テスト用の設定ファイル)を
`plugins/withStoreKitConfig.js` によって Run の `StoreKitConfigurationFileReference` として
結び付ける仕組みがある(`ios/gokaku.xcodeproj/.../gokaku.xcscheme` の `LaunchAction` 内)。

Xcode の StoreKit テストの仕組みでは、スキームの Run にローカルの `.storekit` 設定ファイルが
結び付いている場合、**Xcode から Run したアプリは実際の App Store(Sandbox 環境)ではなく、
ローカルの StoreKit テスト環境を使う**(Apple の StoreKit テストの一般的な仕組み。
Xcode の Scheme Editor の Run > Options タブにある「StoreKit Configuration」の項目がこれに対応する)。
そのままでは、manual-work.txt W12 の「Sandbox の購入・復元・取り消しを本物の流れで確かめる」が
実際には行えず、ローカルのテスト環境での購入になってしまう。

**9-T1(2026-12-22)で自動化済み**: 「2. 本番の設定で Xcode プロジェクトを作り直す」の
`APP_ENV=production npx expo prebuild --platform ios --clean` を行うと、`plugins/withStoreKitConfig.js`
が `StoreKitConfigurationFileReference` を結び付けない(`None` 相当)。手で Options タブを直す必要はない。
**確認だけ**しておく:

1. **Product > Scheme > Edit Scheme...** を開く(「3.」の Edit Scheme と同じ画面)
2. 左側で **Run** を選び、**Options** タブを開く
3. **StoreKit Configuration** の項目が **`None`** になっていることを確認する(`gokaku.storekit`に
   なっていた場合は、`APP_ENV=production` を付け忘れて `npx expo prebuild` した可能性が高い。
   「2. 本番の設定で Xcode プロジェクトを作り直す」をやり直す)
4. この状態で Run すると、Apple の実際の Sandbox 環境(App Store Connect で登録した
   テスト用アカウント)で購入処理が行われる見込み(**実際に Sandbox 環境が使われることそのものは
   未確認**。Xcode の Scheme Editor の UI 説明に基づく理解)

**`ios/` を自分で prebuild せず、すでにある `ios/gokaku.xcworkspace` をそのまま Xcode で開くだけの場合は、
「3.」の注意と同様、直前に `ios/` を作ったときの `APP_ENV` 次第で `gokaku.storekit`/`None` のどちらにも
なり得る**。上記の手順3で実際の値を必ず確認し、`gokaku.storekit` のままだった場合は
「2. 本番の設定で Xcode プロジェクトを作り直す」から `APP_ENV=production` を付けてやり直すこと。

**Sandbox のテスト用アカウントについて**: Sandbox のテスターは App Store Connect の
「ユーザーとアクセス」→「Sandbox」→「テスター」で管理される、**アプリごとではなくチーム全体で
共有するアカウント**(Apple の仕組み)。ユーザーの App Store Connect には既に Sandbox の
テスターが2件登録済み(2026-12-11 にユーザーが画面で確認済み)なので、**このアプリのために
新規にテスターを作る必要はなく、既存のテスターのどちらかをそのまま使ってよい**。
実機で Sandbox の購入を試す前に、どちらのテスターを使うか(メールアドレス)をユーザー自身が
App Store Connect の画面で確認しておくこと。

iPhone 側でテスト用アカウントを使うには、設定アプリでサインインする。**正確な場所は iOS の
バージョンによって異なり未確認**(近年の iOS では「設定 > App Store > サンドボックスアカウント」、
それより前のバージョンでは「設定 > デベロッパ」配下にある場合がある、という情報があるが、
実機の実際の画面で確認すること)。普段使っている Apple ID でサインインしたまま購入すると、
実際の料金が発生する可能性があるため、必ずテスト用アカウントでサインインしてから購入操作を行うこと。

---

## 7. 実機テスト(W12)で注意すること

- manual-work.txt W12・docs/manual/w12-additions-draft.md のとおり、この実機テストは
  **本番の Firebase(syuchyuchyu)に実際に書き込む**。ログイン・タイマーの記録・購入・X 連携・
  アカウント削除のいずれも本番のデータとして残る
- **ログインに使うアカウント(Apple ID・Google アカウント)は、普段使っているものか、
  テスト専用のものかを、実施する前に必ずユーザーに確認すること**(w12-additions-draft.md
  「3. 使うアカウント」の方針どおり)
- **X へは実際に投稿しない**。requirements.md 3-3 の判定(「最低勉強時間未達成 かつ
  X投稿許可ON かつ X連携済み かつ 課金中」の場合のみ 0:00(日本時間)に投稿される)を踏まえ、
  テストの当日は次のいずれかにしておくこと
  - X 連携を行わない、または行っても設定の「X投稿」(`SettingsPopup.tsx` の `X投稿` トグル。
    X 連携時の確認画面で「許可しない」を選べば OFF のまま)を ON にしない
  - やむを得ず ON にした場合は、その日の 0:00(日本時間)より前に OFF に戻して保存する、
    またはその日のうちにその日の最低勉強時間を満たして「未達成」にならない状態にする
  - 詳しい確認項目は docs/manual/w12-additions-draft.md の「6. X 連携(投稿はしない)」を参照

---

## 8. 終わったら開発用に戻す

実機テストが終わったら、リポジトリのルートで(`APP_ENV` を指定せずに)実行する(戻し忘れると、
次に `npm run ios` 等で開発ビルドを動かしたときに本番の Firebase につながってしまう):

```sh
npx expo prebuild --platform ios --clean
```

(`app.json` の既定の Emulator 用 `GoogleService-Info.plist` に戻る。testflight.md の
「8. 今回確認した Release ビルドの結果」の手順5と同じ)

**9-T1(2026-12-22)で自動化済み**: この prebuild(`APP_ENV` なし)で `ios/` が作り直されると、
`plugins/withStoreKitConfig.js` が Run の **Build Configuration** を `Debug`、
**StoreKit Configuration** を `gokaku.storekit`(Emulator 向けの開発での動作確認に使う設定ファイル)の
状態で作る。Xcode で手動で Edit Scheme を直す必要はない(以前はここで Build Configuration・
StoreKit Configuration をそれぞれ手で戻す手順だったが、3章・6章と同じ理由で不要になった)。

---

## 9. 審査用スクリーンショットを撮るときの注意

manual-work.txt(147〜148行目)・progress.txt 8-4 のとおり、審査提出用のスクリーンショットは
この実機テストのときにユーザーが撮る。本番の Firebase に実際のログイン・データが載った状態の
画面を撮ることになるため、次に注意すること:

- 設定画面・アカウント情報など、**メールアドレス・ユーザー名・X のアカウント名など個人情報が
  写る箇所が無いか、撮影後に確認する**(ぼかし・再撮影が必要な場合はその場で対応する)
- テスト用アカウント(「7. 実機テスト(W12)で注意すること」で確認したもの)でログインした
  状態の画面を使うと、個人情報が写るリスクを減らせる

---

## 10. 見つかった未確認点・懸念点のまとめ(自分では変更していない)

1. **StoreKit Configuration が `None` でないと、Sandbox ではなくローカルの StoreKit
   テスト環境で購入処理が行われる**(「6.」。`APP_ENV=production` の prebuild なら
   `plugins/withStoreKitConfig.js`(9-T1)が自動で `None` にするが、`None` に変更した場合に
   実際に Sandbox が使われることそのものは未確認)
2. ~~Sandbox のテスト用アカウントが作成済みかどうか~~: 解決済み。App Store Connect に
   既存のテスターが2件登録済み(2026-12-11 ユーザー確認済み。Sandbox のテスターはアプリごとではなく
   チーム全体のものなので、このアプリ専用に新規作成する必要はない。「6.」参照)
3. App Group・Push Notifications の Capability が Apple Developer の App ID で
   実際に有効になっているかは未確認(testflight.md でも同様の指摘が残っている)
4. 「設定 > 一般 > VPNとデバイス管理」での開発者信頼の要否・画面の文言は iOS のバージョンにより
   異なる可能性があり未確認
5. iPhone でテスト用(Sandbox)アカウントにサインインする設定アプリ内の正確な場所は iOS の
   バージョンにより異なり未確認
