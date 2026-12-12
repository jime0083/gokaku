# TestFlight 用ビルドの手順書(タスク8-8)

作成日: 2026-12-12
対象: 本番の設定(本番の Firebase・Emulator につながない Release)でアプリを作り、
App Store Connect にアップロードして、TestFlight の内部テストでユーザー本人の iPhone に入れるまで。

**アーカイブ・アップロード・App Store Connect の画面操作は行っていない(ユーザーが行う)。
このドキュメントの作成にあたっては、シミュレータ向けの Release ビルド(署名不要)と、
コード・ローカルの Xcode プロジェクト出力の確認だけを行った。**

---

## 0. 前提(開始前に確認したこと)

- 8-2(本番設定とデプロイ)完了。本番の Cloud Functions 14個・Firestore ルール・シークレットがデプロイ済み
- manual-work.txt W6(App Store Connect のアプリ登録・Sign in with Apple 有効化・サブスクリプション・
  In-App Purchase キー・Server Notifications URL)完了
- manual-work.txt W13(Firebase への iOS アプリ登録・本番の `GoogleService-Info.plist` の配置)・
  W16(Google ログイン有効化・plist の再ダウンロード)完了。リポジトリ直下に本番の
  `GoogleService-Info.plist` が存在し、`.gitignore` で除外されていることを確認済み(中身は読んでいない)
- manual-work.txt W12(実機での確認)は**まだ未着手**。つまり、このアプリで実機への署名・配布
  (Apple Developer アカウントでの実際の Archive・Export・インストール)を行うのは**今回が初めて**。
  App Group・Sign in with Apple・Push Notifications の Capability が実際に Apple のサーバー上で
  この App ID に登録されるかどうかも、今回の作業で初めて確かめることになる(下記「4. 署名・Capabilities」参照)
- manual-work.txt W18(利用規約・プライバシーポリシー・問い合わせページの GitHub Pages 公開)は
  **未着手のまま進めてよい**(TestFlight の内部テストの配布自体には利用規約URL等の提出は不要。
  8-4・W10 の本提出までに完了していればよい)

---

## 1. バージョン・ビルド番号の決め方

- `app.json` の `expo.version` は `1.0.0`(マーケティングバージョン。App Store Connect の
  バージョン表示に使われる)。初回リリースなので変更不要
- `app.json` の `expo.ios.buildNumber` は `"1"`(8-8a で明示的に追加済み。2026-12-12
  ユーザー決定)。生成される `ios/gokaku/Info.plist` の `CFBundleVersion` はこの値になる
  (確認済み: `ios/gokaku/Info.plist` の `CFBundleVersion` = `1`)。ウィジェット拡張
  (`StudyWidget`)の `CURRENT_PROJECT_VERSION` も `@bacons/apple-targets` が同じ
  `config.ios.buildNumber` を読んで設定するため、`ios/gokaku.xcodeproj/project.pbxproj` の
  全 Build Configuration(アプリ・ウィジェットの Debug/Release 各2つ、計4箇所)で
  `CURRENT_PROJECT_VERSION = 1` に揃っていることを確認済み(App Store はアプリ本体と
  拡張のビルド番号の一致を求めるため)
- App Store Connect・TestFlight は、**同じバージョン文字列でアップロードするビルドごとに
  `CFBundleVersion` を単調増加させる**必要がある(Apple の既知の仕様)。初回アップロードは
  `1` のままで問題ないが、**2回目以降にビルドを作り直してアップロードする場合は、必ず
  `app.json` の `expo.ios.buildNumber` を前回より大きい値(例: `"2"`)に変更してから、
  この手順書の「3. ビルドの手順」を最初からやり直すこと**(requirements.md 8 の決定どおり、
  アップロードのたびに Claude が1つ上げてコミットする)

---

## 2. Release が本番の設定を使う仕組み

本番のビルドは、次の **2つの独立した切り替え**が両方とも効いて初めて「本番の Firebase・
Emulator につながない」状態になる。どちらか片方だけでは不十分なので注意すること。

### 2-1. Firebase の接続先(`GoogleService-Info.plist`): 環境変数 `APP_ENV` で切り替え

- `app.json` の `expo.ios.googleServicesFile` は `./config/GoogleService-Info.emulator.plist`
  (Emulator 用のダミー。`projectId` が `demo-` で始まる。コミット済み)
- `app.config.js`(動的設定。`app.json` の内容に上書きをかける。Expo 公式の
  「Dynamic configuration with app.config.js」の仕組み)が、環境変数 `APP_ENV=production` の
  ときだけ `googleServicesFile` をリポジトリ直下の本番の `GoogleService-Info.plist`
  (gitignore 済み)に差し替える。本番の plist が無い状態で `APP_ENV=production` を指定すると
  `app.config.js` が明確なエラーで止まる(3-5b-3 で確認済み)
- この切り替えは **`npx expo prebuild`(または `npx expo run:ios`)を実行する時点の環境変数**で
  決まる。`ios/` ディレクトリは `.gitignore` 済みの生成物なので、`APP_ENV=production` を付けて
  prebuild をやり直すたびに、`ios/gokaku/GoogleService-Info.plist` の中身(＝どの Firebase
  プロジェクトにつながるか)が決まる
- `src/app/_layout.tsx` の `assertProductionFirebaseConfigured()`(problem P-185。3-5b-4)が、
  Release ビルド(`__DEV__` が `false`)なのに Firebase の `projectId` が `demo-` で始まる場合
  (＝ `APP_ENV=production` の付け忘れ)、起動直後に例外を投げてアプリを止める安全装置になっている
  (今回の確認でも動作を再確認した。下記「8. 今回確認した Release ビルドの結果」参照)

### 2-2. ネイティブ同期(`NATIVE_SYNC_BASE_URL`)の接続先: Xcode の Build Configuration で切り替え

- `plugins/withNativeSyncBaseURL.js` は、メインアプリ(`gokaku`)・ウィジェット拡張
  (`StudyWidget`)の両ターゲットの **Xcode の Build Configuration(`Debug`/`Release`)**ごとに、
  `NATIVE_SYNC_BASE_URL` という build setting を書き分ける(`Debug` → ローカルの
  Emulator、`Release` → 本番の `https://asia-northeast1-syuchyuchyu.cloudfunctions.net/nativeSync`)
- **こちらは `APP_ENV` ではなく、Xcode でビルドするときの Configuration(Debug/Release)で
  決まる**。`ios/gokaku.xcodeproj/xcshareddata/xcschemes/gokaku.xcscheme` の
  `ArchiveAction` は `buildConfiguration = "Release"` に固定されている(確認済み。Xcode の
  「Product > Archive」は常にこの `Release` 設定でビルドする)ので、Archive 経由であれば
  `APP_ENV` を意識しなくても自動的に本番の URL になる
- まとめると: **「本番の Firebase」は `APP_ENV=production` を付けて事前に prebuild すること、
  「本番の nativeSync」は Xcode で Archive(＝常に Release)すること、の両方が必要**。
  `APP_ENV=production` を付けずに prebuild しただけで Xcode から Archive すると、
  Firebase は Emulator 用のまま・nativeSync だけ本番になり、起動直後に 2-1 の安全装置が
  働いてアプリが落ちる(これ自体は「Emulator につながったまま配布される」事故を防ぐための
  意図した動作)

---

## 3. ビルドの手順(ユーザーが Xcode で行う)

実行は `/Users/jime0083/gokaku` で行う。

### 3-1. 事前確認

1. `git status` で作業ツリーに未コミットの変更がないことを確認する
2. リポジトリ直下に本番の `GoogleService-Info.plist` があることを確認する(`ls GoogleService-Info.plist`。
   中身は確認しなくてよい)
3. 上記「1. バージョン・ビルド番号の決め方」を確認し、2回目以降のビルドの場合は
   `ios.buildNumber` を更新する

### 3-2. 本番の設定で Xcode プロジェクトを作り直す

```sh
APP_ENV=production npx expo prebuild --platform ios --clean
```

(`ios/` は `.gitignore` 済みの生成物。`--clean` オプション自体が既存の `ios/` を削除してから
作り直す(今回の確認でも `- Clearing ios` のログ出力で確認済み)。`--clean` を付けて作り直すことで、
`app.json`・プラグインの設定(App Group・Sign in with Apple・ウィジェット拡張・
`NATIVE_SYNC_BASE_URL` 等)を確実に反映する。CLAUDE.md problem P-204 の決まりどおり、
ネイティブの設定を変えた直後は必ずこの手順を踏む。今回は設定自体は変えていないが、
本番 plist への切り替えのために同じ手順を踏む)

確認(値は表示しない。本番プロジェクトに切り替わったことの確認だけ):

```sh
python3 -c "
import plistlib
d = plistlib.load(open('ios/gokaku/GoogleService-Info.plist','rb'))
print('starts_with_demo:', d.get('PROJECT_ID','').startswith('demo-'))
"
```

`starts_with_demo: False` になっていることを確認する(`True` のままなら `APP_ENV=production` が
効いていない。環境変数の指定を見直す)。

### 3-3. Xcode でアーカイブする

1. `ios/gokaku.xcworkspace` を Xcode で開く(`.xcodeproj` ではなく **`.xcworkspace`** を開くこと。
   CocoaPods を使っているため)
2. 左上のスキームが `gokaku`、実行先が **実機の iPhone**(シミュレータではアーカイブできない)に
   なっていることを確認する
3. Xcode の signing 設定(`gokaku` ターゲット・`StudyWidget` ターゲットそれぞれの
   「Signing & Capabilities」タブ)で、Team がユーザーの Apple Developer アカウント
   (Team ID `78G6667N9J`)になっており、「Automatically manage signing」が有効になっていることを確認する
   (下記「4. 署名・Capabilities」も参照)
4. メニューの **Product > Archive** を実行する(自動的に Release 構成でビルドされる。
   上記「2-2」参照)
5. ビルドが終わると **Organizer** ウィンドウが開く(開かない場合は Window > Organizer)
6. 作成されたアーカイブを選び、**Distribute App** → **App Store Connect** → **Upload** を選ぶ
   (署名はユーザーの Apple アカウント・自動署名のまま進める)
7. 輸出コンプライアンスの質問が表示されたら、下記「5. 輸出コンプライアンス」の回答案に従う
8. アップロードが完了すると、App Store Connect の「TestFlight」タブにビルドが現れる
   (処理に数分〜数十分かかる場合がある。未確認)

---

## 4. 署名・Capabilities(詰まりやすい点)

`gokaku` ターゲットの entitlements(`ios/gokaku/gokaku.entitlements`。今回の prebuild の
出力で確認済み):

```
aps-environment = development
com.apple.developer.applesignin = [Default]
com.apple.security.application-groups = [group.com.jime0083.gokakuwatch]
keychain-access-groups = [$(AppIdentifierPrefix)group.com.jime0083.gokakuwatch]
```

`StudyWidget` 拡張ターゲットの entitlements(`ios/.targets/StudyWidget/generated.entitlements`):

```
com.apple.security.application-groups = [group.com.jime0083.gokakuwatch]
keychain-access-groups = [$(AppIdentifierPrefix)group.com.jime0083.gokakuwatch]
```

このことから、Apple Developer の App ID(`com.jime0083.gokakuwatch`)には次の Capability が
必要になる:

- **Sign in with Apple**: manual-work.txt W6 で有効化済み(確認済み)
- **App Groups**(`group.com.jime0083.gokakuwatch`): manual-work.txt W2 で ID を決めたという
  記録はあるが、Apple Developer の画面で実際に Capability として有効化・紐付けを行った記録は
  見当たらない。「Automatically manage signing」が有効なら、Xcode が Archive 時に
  自動で App ID に追加してくれる見込みだが、**実際に自動追加されるか・追加に失敗して
  手動対応が必要になるかは未確認**
- **Push Notifications**(`aps-environment`): このアプリは **リモートプッシュ(APNs)を
  一切使っていない**(ローカル通知のみ。`targets/_shared/StudySyncCore.swift` の
  `UNUserNotificationCenter` 経由。コードを確認した限り `Activity.request` の呼び出しに
  `pushType` を指定している箇所はなく、`modules/study-sync/ios/StudySyncModule.swift` から
  `pushType: nil` 相当の呼び出しになっている)。それにも関わらず `aps-environment` が
  entitlements に入っているのは、**`expo-notifications`(ローカル通知の予約に使っている
  パッケージ)の config plugin が、インストールされているだけで自動的に Push Notifications の
  entitlement を追加する**ため(`node_modules/expo-notifications/plugin/build/withNotificationsIOS.js`
  で確認済み。`app.json` の `plugins` 配列に `expo-notifications` を明示していなくても、
  Expo の autolinking の仕組みで適用される)。
  **つまり実際には使っていない Capability だが、Apple Developer の App ID には
  「Push Notifications」も有効にしておく必要がある可能性が高い。** 既存の App ID で
  この Capability が有効になっているかは未確認。Archive 時に自動署名がこの Capability を
  要求してエラーになった場合は、developer.apple.com の
  Certificates, Identifiers & Profiles → Identifiers → `com.jime0083.gokakuwatch` を開き、
  「Push Notifications」にチェックを入れて保存してから、Xcode で signing をやり直す
  (Xcode の「Try Again」ボタン、または一度 Team を外して選び直す)
- アーカイブ時、`aps-environment` の値は Xcode が配布方法(App Store)に応じて
  自動的に `development` → `production` に書き換える(Apple の標準的な動作。
  このリポジトリの entitlements ファイルの値自体は変更不要)

**ウィジェット拡張の署名**: 「Automatically manage signing」が有効なら、`gokaku`
ターゲットをアーカイブするときに `StudyWidget` 拡張も合わせて自動的に署名・同梱される
(Xcode の標準動作)。`StudyWidget` 拡張の Bundle ID は `com.jime0083.gokakuwatch.widget`
(`@bacons/apple-targets` が自動生成した値。`ios/gokaku.xcodeproj/project.pbxproj` の
`PRODUCT_BUNDLE_IDENTIFIER` で確認済み)。この ID が Apple Developer の Identifiers に
登録されていない場合も、自動署名が有効なら Xcode が Archive 時に自動で登録を試みる見込み
(未確認)。エラーが出た場合は `StudyWidget` ターゲットの「Signing & Capabilities」タブで
Team が選べているか・Bundle Identifier の欄にエラーが出ていないかを確認する。

---

## 5. 輸出コンプライアンス(暗号化)の質問への回答案

コード・`requirements.md` を確認した結果、このアプリ(iOS アプリ本体のバイナリ)が使っている
暗号に関する処理は次の2つのみ:

1. 標準の HTTPS/TLS 通信(Firebase Auth・Firestore・Cloud Functions・App Store の StoreKit
   との通信。OS 標準の `URLSession`/`NSURLSession` 経由で、独自の暗号方式は実装していない)
2. SHA-256 のハッシュ計算(`expo-crypto` の `Crypto.digestStringAsync`。Sign in with Apple の
   nonce(`src/features/account/appleNonce.ts`)に使用。ハッシュは輸出規制上「暗号化
   (encryption)」には当たらない一般的な扱い)

**アプリ本体のバイナリに、データを暗号化・復号するための独自アルゴリズムの実装は無い**
(`targets/`・`modules/`・`src/` を検索した結果、`CryptoKit`/`CommonCrypto`/`AES` 等を
使った暗号化処理は見つからなかった)。

なお、X のアクセストークンを AES-256-GCM で暗号化している処理(`functions/src/xAuth/crypto.ts`)は
**Cloud Functions(サーバー側)のコードであり、App Store に提出する iOS アプリのバイナリには
含まれない**。輸出コンプライアンスの質問は提出するアプリのバイナリが対象なので、この処理は
対象外と判断した。

これらから、Apple の輸出コンプライアンスの質問に対する回答案:

- 「アプリは暗号化を使用していますか?」→ **使用している**(HTTPS/TLS を使うため)
- 「Export Administration Regulations(EAR)の Category 5, Part 2 の除外規定に該当しますか?」
  (認証・デジタル署名のためだけ、または OS 標準提供の暗号機能のみを使っている場合に該当する
  除外規定)→ **該当する**(独自の暗号アルゴリズムを実装しておらず、HTTPS/TLS と OS 標準の
  ハッシュ関数のみを使っているため)
- 結果として、フランス向けの追加書類等は不要という扱いになる見込み(Apple の一般的な
  説明に基づく判断。**この質問文・選択肢の正確な文言は App Store Connect / Xcode の
  実際の画面を見ていないため未確認**)

**8-8a で対応済み(2026-12-12 ユーザー決定)**: `app.json` の `expo.ios.infoPlist` に
`"ITSAppUsesNonExemptEncryption": false` を追加した。このアプリの暗号の使い方(上記)であれば
`false`(除外規定に該当する=追加の届出は不要)を設定して問題ないと判断している。生成される
`ios/gokaku/Info.plist` に `ITSAppUsesNonExemptEncryption` = `false` が入ることを確認済み。
これにより Xcode が Archive・Upload のたびにこの質問を表示しなくなる見込み(Info.plist に
あらかじめ回答が書き込まれる形になるため。**実際に Archive・Upload してこの質問が出なくなる
ことそのものは未確認**。質問が出た場合は上記の回答案のとおり答える)。

---

## 6. TestFlight の内部テストでユーザーの iPhone に入れる手順

**この章の画面の文言・正確な手順は、実際に App Store Connect の TestFlight 画面を
操作していないため未確認。Apple が公開している TestFlight の一般的な仕組みに基づく手順。**

1. App Store Connect(https://appstoreconnect.apple.com)を開き、合格ウォッチ
   (Apple ID 6835747664)のアプリページ → 「TestFlight」タブを開く
2. アップロードしたビルド(上記「3. ビルドの手順」)の処理が完了するまで待つ
   (輸出コンプライアンスの回答が未設定の場合、ここで入力を求められることがある。未確認)
3. 「内部テスト(Internal Testing)」のグループを作る(無ければ)。内部テストは
   App Store Connect のチームメンバー(最大100人、既にロールを持つユーザー)が対象で、
   外部テストと異なり Apple の Beta App Review は不要という扱いが一般的(Apple の
   公開ドキュメントに基づく理解。この申請固有の挙動としては未確認)
4. 内部テストグループにユーザー自身(Apple アカウント)を追加する。既に
   App Store Connect のユーザーとして登録されていれば、グループに加えるだけでよい見込み
   (未確認)
5. ビルドをその内部テストグループに割り当てる(「Builds」の欄からビルドを選んで追加)
6. ユーザーの iPhone に TestFlight アプリ(App Store から別途インストール)を入れ、
   招待メール、または App Store Connect から送られる招待リンクを開いて合格ウォッチを
   インストールする
7. インストール後、manual-work.txt W12 の手順(画面ロック中の操作・Sign in with Apple での
   本番 uid の確認等)に進む

---

## 7. ログインはしないこと(安全ルール)

このドキュメント作成のための確認作業では、本番の Firebase への書き込み・ログインは
一切行っていない。シミュレータでアプリを起動し、初回起動画面(「はじめる」ボタンがある画面)が
表示されることと、開発用の `dev-*` 画面に届かないことだけを確認した(詳細は次の
「8. 今回確認した Release ビルドの結果」を参照)。

---

## 8. 今回確認した Release ビルドの結果(確認済み)

このタスクの範囲で、本番の `GoogleService-Info.plist` を使った **シミュレータ向けの
Release ビルド**(署名不要の `CODE_SIGN_IDENTITY=-` によるアドホック署名。実機への配布・
App Store への提出とは別の確認)を行い、次を確認した:

1. **ビルドが通ること**: `APP_ENV=production npx expo prebuild --platform ios --clean` の後、
   `xcodebuild -workspace ios/gokaku.xcworkspace -scheme gokaku -configuration Release
   -sdk iphonesimulator ...` が `** BUILD SUCCEEDED **`(exit code 0、所要約4分11秒)
2. **Emulator につながらないこと**: 本番の `GoogleService-Info.plist`(`projectId` が `demo-`
   で始まらない)を埋め込んだこの Release ビルドをシミュレータにインストールして起動したところ、
   `assertProductionFirebaseConfigured()`(problem P-185 の安全装置)がクラッシュを起こさず
   起動時のチェックを通過し、初回起動画面(「合格ウォッチ」「はじめる」ボタン)が正常に表示された
   (スクリーンショットで確認)。ログイン・書き込みは行っていない
3. **開発用の画面(`dev-*`)に届かないこと**: 8-0 で使った方法(Maestro で
   `gokaku:///dev-*` の8ルートすべてを開こうとし、初回起動画面に戻ることを assert する
   フロー)を使い、`dev-account-spike`・`dev-firebase-probe`・`dev-iap-probe`・
   `dev-license-probe`・`dev-maestro-text-probe`・`dev-design-tokens`・
   `dev-lockscreen-spike`・`dev-e2e-login` の8ルート全てで、開発用の画面の文言が
   一切表示されず、初回起動画面のまま(`onboarding-start-button` が表示された状態)で
   あることを確認した(全8件 exit code 0)
4. 確認に使ったシミュレータは `.maestro/devices.json` と同じ機種
   (`iPhone SE (3rd generation)` / iOS 18.6)だが、既存の固定の名前付きシミュレータとは
   別に、この確認専用に新しく作成したシミュレータを使い、確認後に `shutdown`・`delete` で
   削除済み(既存の `iPhone SE (3rd generation)` 等の既存シミュレータには触れていない)
5. 確認後、`ios/` ディレクトリは `npx expo prebuild --platform ios --clean`(`APP_ENV` を
   指定しない通常の開発ビルド用の設定)で元の状態(Emulator 用の `GoogleService-Info.plist`)に
   戻した

**この確認は実機への署名・配布(Archive・Export・TestFlight へのアップロード)を含まない。
実機での Capability・署名の実際の挙動(上記「4. 署名・Capabilities」)は未確認のまま。**

---

## 9. 見つかった懸念点・タスク案(自分では変更していない)

1. ~~**`app.json` に `ios.buildNumber` が無い**~~: 8-8a で `"buildNumber": "1"` を追加済み
   (上記「1. バージョン・ビルド番号の決め方」参照)。解決済み
2. ~~**輸出コンプライアンスの `ITSAppUsesNonExemptEncryption`**~~: 8-8a で
   `app.json` の `expo.ios.infoPlist` に `"ITSAppUsesNonExemptEncryption": false` を
   追加済み(上記「5. 輸出コンプライアンス」参照)。解決済み
3. **Push Notifications Capability**: 上記「4. 署名・Capabilities」のとおり、実際には
   使っていない Push Notifications の Capability が `expo-notifications` 経由で
   entitlements に入っている。Apple Developer の App ID でこの Capability が有効に
   なっているかは未確認。初回の Archive でエラーになった場合に備え、事前に
   developer.apple.com の Identifiers 画面で `com.jime0083.gokakuwatch` の
   Capability 一覧を確認しておくことを推奨(読み取りのみの確認なので、この手順書の
   範囲内で行ってよい)
