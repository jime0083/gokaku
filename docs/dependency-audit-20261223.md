# 9-4a 依存の監査と更新候補の一覧(2026-12-23)

調査のみ実施。依存・package.json・package-lock.json・node_modules は一切変更していない(`npm audit`・`npm ls`・`npm view` の読み取りのみ)。Firebase Emulator・シミュレータ・xcodebuild は使っていない。

監査の生JSONは scratchpad(本調査セッション固有の一時領域、恒久保存場所ではない):
`/private/tmp/claude-501/-Users-jime0083-gokaku/3b76fc50-a876-4cc9-b8a0-83feca72d0aa/scratchpad/9-4a/`
- `root-audit-devincl.json` / `root-audit-devexcl.json`
- `functions-audit-devincl.json` / `functions-audit-devexcl.json`
- `evidence-notes.md`(npm ls / npm view の生出力。経路・親の要求範囲の根拠)

実行コマンド: `npm audit --json`、`npm audit --omit=dev --json`、`npm --prefix functions audit --json`、`npm --prefix functions audit --omit=dev --json`(いずれも現在の node_modules・lock に対する読み取りのみ)。Node v24.9.0 / npm 11.6.0 で実行(過去のP-161検証はNode22/npm11.6.0を使っていたが、今回は監査のみで依存解決・インストールを行わないため実行Nodeの版の影響は小さいと考えるが、P-161と全く同一環境ではない点は明記する)。

## (1) 監査結果とP-161からの変化

| 対象 | 影響package数 | critical/high/moderate/low |
|---|---:|---|
| root・dev込み | 67 | 2 / 32 / 33 / 0 |
| root・dev除外 | 36 | 2 / 20 / 14 / 0 |
| functions・dev込み | 11 | 2 / 0 / 9 / 0 |
| functions・dev除外 | 11 | 2 / 0 / 9 / 0 |

過去の記録との比較(カウント方式がnpmのバージョン・集計方法で変わっている可能性があり、厳密な単純比較はできない点に注意):

| 時点 | root dev除外 | functions dev除外 | 備考 |
|---|---|---|---|
| 2026-11-01(P-161発見時) | 54件(high16/moderate33/low5) | 9件(high1/moderate8/low0) | docs/dependency-audit-20261101.md |
| 2026-11-04(C14完了直後、dev込み) | 86件(high20/moderate60/low6) | — | problem.txt P-166系の記録 |
| 2026-11-17(追加監査) | 27件(high14/moderate13) | 8件(high0) | problem.txt P-161 追記 |
| 2026-12-23(今回) | **36件**(critical2/high20/moderate14) | **11件**(critical2/moderate9) | 本調査 |

2026-11-17時点から今回までの間、こちらの依存・lockは一切変更していない(P-161-C以降の依存変更タスクは完了済みで止まっている)。にもかかわらず件数が増えているのは、**同じインストール済みバージョンに対して新しいCVE/advisoryがnpmの監査データベースに追加公開された**ためである(依存の追加・更新が原因ではない)。特に目立つ変化:

- **新規: critical 2件が root・functions の両方に出現**(2026-11-17時点の記録にはcriticalの記載がない)
  - `cross-spawn`(Windows限定のコマンドインジェクション, GHSA-ghv9-86vm-4v8m)
  - `websocket-driver`(メッセージ破損・DoS, GHSA-v36f-rjg3-3v46)
- **再出現: `node-forge`**(2026-11-02のP-161-C6/C7で1.4.2へ更新し監査からは一旦外れていたが、1.4.2以下に対する新しいmoderate/low advisory(TLSクラッシュ系・ReDoS系)が追加され、再び対象になっている)
- **継続: `fast-xml-parser`**(2026-11-17の追記どおり functions に残存)
- **継続(解決せず保留): `fast-uri`**(P-167のまま。3.1.9は公式GHSA-333x-w4r6-6crpの再現例で回帰未達のため保留継続)
- **継続(解決せず保留): `re2`**(ネイティブ、firebase-tools配下。Node22.22.2以上とnode-gyp 13系が必要というprogress.txt 1926の記録のまま)
- **解消を確認: `ip-address`・`zod`(firebase-tools配下4.6.6)・root `body-parser`・MCP配下`body-parser`・`undici`**(C9〜C14で反映した対象は現在の監査に出てこない。反映が維持されていることを確認した)
- **新規扱い: root `zod`(3.25.76系、high)**。firebase-tools配下のzodは4.6.6で解決済みだが、`eslint-config-expo`・`@expo/cli`が内部で使うzod 3.25.76が今回のGHSA-mrhx-c7xc-m3w5(メモリ枯渇)の対象範囲`<4.6.6`に含まれる形で新たに出ている。**このadvisoryが実際にzod 3.x系の挙動にも当てはまるかは未確認**(npm auditのrange表記をそのまま記載しているが、一次advisory文面までは今回確認していない)。

## (2) 残っている警告の表(系統ごと)

凡例: 「本番」= iOSアプリのMetro JSバンドル または Cloud Functionsの本番デプロイに実際に含まれる経路。「開発のみ」= ビルド・CLI・テスト・lint等、開発者のマシン/CI上でしか動かないコード経路。iOS側の「本番」判定は2026-11-01の8-5調査で実際に本番exportの1,537 sourcesを照合した結果(decode-uri-componentのみ含有)を踏襲し、それ以降に新規で出てきたpackageについては今回は実exportをやり直さず、**app.jsonのplugins設定・node_modules内のimport/require有無の静的確認**で推定した(実exportでの再確認はしていないため、該当行に「静的確認」と明記する)。Cloud Functions側は、Cloud Functions Gen2のデプロイは`node_modules`を本番devDependency除外install状態でそのままアップロードする方式のため、「functionsのprod依存ツリーに乗るか」で判定した(個々の脆弱コード経路が実行時に実際に呼ばれるかという「到達性」は別軸であり、わかる範囲で付記した)。

### root(iOSアプリ側)

| # | package(系統) | 本番/開発 | 経路 | 直せる版(親範囲内か) | major? |
|---|---|---|---|---|---|
| 1 | decode-uri-component(high) | **本番**(iOS Metroバンドルに含有。2026-11-01の実export照合済み、継続) | expo-router→query-string→decode-uri-component@0.2.2 | 0.5.1はESM。query-stringの要求は^0.2.2で範囲外。P-161-Bで0.5.1単純置換は146操作中104件TypeErrorと確認済み | 実質major相当(ESM化による破壊的変更) |
| 2 | query-string(high)・expo-router(high) | 本番(上と同じ経路) | 同上 | fixAvailableはexpo-router 58.1.2(Expo SDK major更新) | major |
| 3 | cross-spawn(**critical**) | 開発のみ(静的確認): eslint(dev)、@bacons/apple-targets→glob→foreground-child(config plugin、prebuild時のみ)、expo-notifications→@expo/image-utils→@expo/spawn-async(アセット処理CLI)、expo→@expo/cli→@react-native/dev-middleware(Metro開発サーバー)。いずれもNode CLI実行時のみで、Hermes上のアプリ本体コードからは呼ばれない | 上記4経路 | 8.0.0。foreground-child(^7.0.6)・execa相当(^7.0.3)の要求範囲外 | major。**なお本CVEはWindowsのcmd.exe/バッチファイル経由のコマンドインジェクションで、開発機がWindowsでなければ実害は小さい** |
| 4 | websocket-driver(**critical**)・firebase(high)・@firebase/firestore等(high)・@grpc/grpc-js(high) | 開発寄り、未確定(静的確認): @react-native-firebase/app@26.4.0が内部に`firebase@12.17.1`を直接依存として持つが、RNFBの実エントリ(dist/module配下)は`internal/web/*`以外からfirebaseをrequireしておらず、そのweb専用ファイルもどこからも参照されていない(importされていない)ことをgrepで確認した。iOS(native)向けのMetroバンドルに実際に含まれるかは**静的確認のみで、8-5のような実export照合はしていない** | @react-native-firebase/app(dependencies)→firebase@12.17.1→@firebase/database/firestore→@grpc/grpc-js 等 | firebaseのfixAvailableは13.5.1(major)。@react-native-firebase/appのfixAvailableは20.1.0への**ダウングレード**(現行より新しい26.4.0から戻す形で、実質的な修正案ではない) | major(どちらの方向にせよ) |
| 5 | @bacons/apple-targets(moderate)・@bacons/xcode・@expo/config-plugins・@expo/plist・@xmldom/xmldom・xcode・plist・simple-plist・glob・minimatch・semver(の一部)・uuid(@bacons/xcode配下) | **開発のみ**(確認済み): app.jsonのplugins配列に`@bacons/apple-targets`があり、config pluginとしてのみ使用。`expo prebuild`時のNode CLI実行で、Metroバンドルには入らない | @bacons/apple-targets(dependencies、config plugin)→各種 | @bacons/apple-targetsは5.0.0が最新かつ現在そのもの(fixAvailable:false=上流待ち)。@bacons/xcode・@expo/plist・@expo/config-plugins等は`fixAvailable:true`(親の要求内で更新可能) | 多くは非major(親の要求内)だが@bacons/apple-targets自体は上流待ち |
| 6 | css-select・css-what・domutils(react-native-svg配下) | **未確定、本番寄りの疑いは低い**(静的確認): react-native-svgの実行時エントリ(`src/index.ts`、Metroが解決するreact-native fieldが指す側)は`Svg`/`Path`のみexportし、css.js(SvgCss機能。css-select/css-treeを使用)をimportしていない。アプリ側コード(settingsIcons.tsx・BottomTabBar.tsx)も`Svg, { Path }`のみimport。css-select等が実際にMetroバンドルに載るかは**静的importの追跡のみで、実export確認はしていない** | react-native-svg(dependencies)→css-select→domutils/css-what | react-native-svgのfixAvailableは10.0.0への**major ダウングレード**(現行15.15.4から) | major |
| 7 | @typescript-eslint/*(moderate、5系統) | **開発のみ**(確認済み: ESLintプラグイン) | eslint-config-expo(devDependencies)→@typescript-eslint/parser・eslint-plugin等 | eslint-config-expoの要求は`^8.59.0`。現在8.71.1、最新8.77.0は範囲内 | 非major。lockのみの更新候補 |
| 8 | node-forge(moderate/low、5件のadvisory) | **開発のみ**(確認済み): expo→@expo/cli→@expo/code-signing-certificates(EAS Update用コード署名CLI)経由のみ | @expo/code-signing-certificates(nested)→node-forge | 要求は`^1.3.3`。現在1.4.2、最新1.4.5は範囲内 | 非major。P-161-C6/C7と同形のlock更新候補 |
| 9 | zod(high、3.25.76) | **開発のみ**(確認済み: ESLint/Expo CLI) | eslint-config-expo(devDependency)→zod@3.25.76、および expo(dependency、ただしCLIサブパッケージ)→@expo/cli@57.0.28→zod@3.25.76(**@expo/cliの直接dependencies**。`npm view @expo/cli@57.0.28 dependencies --json`で`"zod": "^3.25.76"`、`npm ls zod`、package-lock.jsonの`node_modules/expo/node_modules/@expo/cli`の記載の3点で確認) | eslint-config-expoは57.0.2が57.x系の唯一の公開版(57.x系の後続パッチなし)。**@expo/cliも同様にzod `^3.25.76`を直接要求しており、どちらも4.x(major)に上げない限り解消しない** | 両経路ともmajor(eslint-config-expo・@expo/cliともzod 4.x系への更新が必要) |
| 10 | expo(moderate)・@expo/fingerprint・@expo/cli(zod経由、high)・minimatch(一部)・jest-expo/jsdom/parse5/@types/jsdom/jest-environment-jsdom(high、4件) | **開発のみ**(確認済み: fingerprint=ネイティブ指紋算出CLI、jest-expo/jsdom系=Jestのテスト環境、expoのfixAvailableはビルド系の再帰的advisory伝播) | expo(dependencies、ただしCLIサブパッケージ経由)/jest-expo(devDependencies) | expoは52.0.49への**ダウングレード**(非現実的)。jest-expoは47.0.1への**ダウングレード**(非現実的)。いずれも「audit推奨の格下げは安全な修正案ではない」という2026-11-01の既存方針どおり | major相当(ダウングレード) |
| 11 | firebase-tools配下一式(moderate/high、archiver・archiver-utils・zip-stream・exegesis・gaxios・gcp-metadata・google-gax・@google-cloud/pubsub・get-uri・basic-ftp・proxy-agent・pac-proxy-agent・hono・@hono/node-server・@opentelemetry/core・tar・re2(ネイティブ)) | **開発のみ**(確認済み: すべてfirebase-tools(devDependencies)配下。`--omit=dev`でこれらは消える) | firebase-tools(devDependencies)→各種 | firebase-toolsの要求は`^15.32.1`。現在15.32.1、同じ15系の最新は15.40.0で範囲内。bumpで多くが解消される見込みだが、個々のpackageが実際に直るかは未検証 | 非major(root package.jsonの範囲内)。ただし`re2`(ネイティブ)はNode22.22.2以上+node-gyp 13系が別途必要という既存の記録(progress.txt 1926)が残っており、firebase-tools単体の更新では解決しない可能性がある |
| 12 | fast-uri(moderate/low) | 開発のみ(firebase-tools配下。C11/P-167で既出) | firebase-tools→(内部) | 3.1.9は候補だが公式GHSA-333x-w4r6-6crp再現例で回帰未達、保留継続(既存の判断を維持) | 非major(ただし回帰未達で保留) |
| 13 | ws・terser(moderate/high) | **開発のみ**(確認済み): いずれもMetroバンドラ・@expo/cli・react-native-communityのdev-middleware・jest-expo経由で、Node側のビルドツール/開発サーバー内部の依存。アプリのJSバンドルには含まれない(terserはMetroの圧縮ツールそのもので、処理対象であって出力に混入しない) | expo/react-native(dependencies、ただしCLI/Metro側)・jest-expo(dev) | ws・terserともfixAvailable:true(非major) | 非major |

### functions(Cloud Functions側)

functions側の11件は**すべて`--omit=dev`でも残る**。つまり現在の監査対象11件は全て、functions/package.jsonの本番dependencies(`firebase-admin`・`@apple/app-store-server-library`・`firebase-functions`)からの経路であり、**Cloud Functions本番デプロイのnode_modulesに含まれる**(「含有」の確認であり、「実行時に実際にその脆弱コードが呼ばれるか」という到達性はpackageごとに別途記載する)。

| # | package(系統) | 経路 | 到達性の手がかり | 直せる版(親範囲内か) | major? |
|---|---|---|---|---|---|
| 1 | cross-spawn(**critical**) | firebase-admin→@google-cloud/firestore→@google-cloud/firestore-api→google-gax→rimraf→glob→foreground-child | 本CVEはWindows限定(cmd.exe経由のバッチファイル実行)。Cloud Functions Gen2はLinuxコンテナで実行されるため、**このCVEの攻撃条件自体が成立しない**と考えられる(一次advisory本文の対象OS記述までは今回未確認) | 8.0.0。foreground-childの要求`^3.1.0`→cross-spawn`^7.0.6`で範囲外 | major |
| 2 | fast-xml-parser(moderate) | firebase-admin→@google-cloud/storage(dependencies `fast-xml-parser: ^5.3.4`)→fast-xml-parser@5.11.2 | 2026-11-17のP-161追記で「到達性は未確認」のまま | **@google-cloud/storageの要求^5.3.4の範囲内に最新5.12.1がある**。firebase-admin・@google-cloud/storage自体を上げなくても、fast-xml-parserの**lockだけ**5.12.1に上げれば範囲内 | 非major |
| 3 | gaxios(moderate、複数ネスト: 6.7.1/7.1.3/7.3.1) | firebase-admin→@google-cloud/firestore-api→google-gax→google-auth-library→gaxios 他 | 未確認 | 6系統は6.7.1が最新(変化なし=このネストでは解消版なし)、7系統は7.3.1が最新で既に導入済み(vulnerable range `7.1.3`単独のピンポイント指定のため、`gcp-metadata`配下の7.1.3だけが対象。7.3.1に上げれば範囲内) | 非major(該当ネストのみ) |
| 4 | gcp-metadata(moderate) | 上と同じ google-gax→google-auth-library→gcp-metadata@8.1.4 | 未確認 | 8.1.4が8系統最新(現状と同じ=このネストでは単独では解消しない。上位のgaxios更新との組合せが必要) | 非major |
| 5 | google-gax(moderate) | firebase-admin→@google-cloud/firestore→@google-cloud/firestore-api→google-gax@5.0.8 | via記載は「rimraf」=rimraf経由の伝播マーキング(google-gax自体の固有CVEではない可能性が高い) | **@google-cloud/firestore 9.3.1→9.4.1(firebase-adminの要求^9.1.0の範囲内)に上げると、google-gaxの要求が`^6.12.1`に変わり、現行5.0.8系から離脱する**。ネストの深い更新のため実際にglob/minimatch/rimraf/gaxios/gcp-metadataがどこまで解消するかは未検証 | 直接の変更は非major(functions/package.json上は)。ネスト先のgoogle-gax自体は5→6のmajor |
| 6 | glob(moderate) | firebase-admin→…→google-gax→rimraf@5.0.10→glob@10.5.0 | 未確認 | rimraf 5系統の要求は`^9.0.1`?(要確認)、実際にはglob 10.5.0が5.x系列では最新。解消には#5のgoogle-gax 6.x化が必要と見られる | 要検証 |
| 7 | minimatch(moderate) | 上記glob@10.5.0→minimatch@9.0.9(要求`^9.0.4`) | 未確認 | vulnerable range `7.0.0-11.0.7`。9.x系では解消版が無く、11.0.8以降が必要(major) | major |
| 8 | rimraf(moderate) | firebase-admin→…→google-gax@5.0.8(要求`^5.0.1`)→rimraf@5.0.10 | 未確認 | 5.x系統の最新は5.0.10(現状と同じ=このネストでは単独では解消しない) | 要検証(#5のgoogle-gax更新との組合せ) |
| 9 | uuid(moderate) | firebase-admin→@google-cloud/storage→gaxios@6.7.1(要求`^9.0.1`)→uuid@9.0.1 | 2026-11-01時点で「gaxios経由の無引数v4()利用のみ確認、v3/v5/v6+buf条件に該当しない」と既存確認あり。今回のadvisory(GHSA-w5hq-g745-h8pq、v3/v5/v6でbuf指定時のバッファ境界チェック欠落)も同条件なら引き続き非該当と考えられるが、**今回のadvisoryそのものへの個別再確認はしていない** | 9.0.1が要求範囲`^9.0.1`内では最新(解消には親側のgaxios更新が必要) | 要検証 |
| 10 | websocket-driver(**critical**) | firebase-admin→@firebase/database-compat→@firebase/database→faye-websocket(要求`>=0.5.1`、上限なし)→websocket-driver@0.7.5 | functions/src・アプリ側srcともRealtime Database(`admin.database`/`getDatabase`等)の使用箇所がgrep上見つからなかった。requirements・技術スタックもFirestore前提のため、RTDB経由のWebSocket実装コードパスが実際に呼ばれる可能性は低いと考えられる(確証ではない) | faye-websocketの要求`>=0.5.1`は上限なしのため**0.8.3は親範囲内**。lockだけの更新候補 | 非major |
| 11 | semver(moderate) | firebase-admin→@apple/app-store-server-library(dependencies)→jsonwebtoken@9.0.3(要求`^7.5.4`)→semver@7.8.5 | @apple/app-store-server-libraryはApp Store Server APIのJWT検証に実使用されている(functions/src由来、devDependencyのjsonwebtokenとは別の実体)。semver自体は主にrange比較ロジックで、このJWT検証処理内で実際に呼ばれるかは未確認 | jsonwebtokenの要求`^7.5.4`の範囲内に最新7.8.6があり、**lockだけの更新候補** | 非major |

## (3) 小タスクの案と優先順位

いずれも「調査で判明した候補」であり、反映可否は別途の隔離検証(親2〜3辺の確認・対象回帰・型lint・独立review/securityのPASS)を経てから判断する(P-161-C1〜C14と同じ進め方)。番号は優先順位。

1. **functions: fast-xml-parser 5.11.2→5.12.1 の隔離lock候補作成・検証**(moderate、@google-cloud/storageの要求^5.3.4内、非major、lockのみ)。本番Functionsに含まれる警告の中で最も単純・低リスクな候補。
2. **functions: semver(jsonwebtoken配下)7.8.5→7.8.6 の隔離lock候補作成・検証**(moderate、要求^7.5.4内、非major、lockのみ)。App Store Server API検証コードが実際に使う経路のため優先。
3. **functions: websocket-driver 0.7.5→0.8.3 の隔離互換性検証**(critical、faye-websocketの要求に上限なし、非major)。RTDB未使用という手がかりはあるが、critical表示のため優先度を上げて確認する。
4. **root: node-forge 1.4.2→1.4.5 の隔離lock候補作成・検証**(moderate/low、@expo/code-signing-certificatesの要求^1.3.3内、非major、開発専用)。P-161-C6/C7と同形。
5. **root: @typescript-eslint/parser・eslint-plugin等 8.71.1→8.77.0 の隔離lock候補作成・検証**(moderate、eslint-config-expoの要求^8.59.0内、非major、開発専用)。
6. **functions: @google-cloud/firestore 9.3.1→9.4.1 への隔離lock候補作成・検証**(firebase-adminの要求^9.1.0内。google-gaxが5.0.8→^6.12.1系列に変わり、glob/minimatch/rimraf/gaxios/gcp-metadataの一部〜全部が解消する可能性があるが、ネストが深くmajorのgoogle-gax変更を内包するため、対象の回帰確認を重点的に行う必要がある)。1件の作業で複数警告の解消が見込める反面、検証コストが高い。
7. **root: firebase-tools 15.32.1→15.40.0 の隔離互換性検証**(rootの要求^15.32.1内、非major、開発専用CLI)。archiver・gaxios・glob・get-uri・basic-ftp・proxy-agent・pac-proxy-agent・hono・@hono/node-server・@opentelemetry/core・tar等の多数の警告がまとめて解消する見込みがあるが、`re2`(ネイティブ、Node22.22.2+/node-gyp13系が別途必要)は単独では解消しない可能性が高い点に注意。deploy系CLIのため実動検証(`firebase deploy --dry-run`相当・emulators起動)を要する。
8. **functions: cross-spawn 7.0.6→8.0.0 の方針確認**(critical表示だがWindows限定CVE・Cloud FunctionsはLinux実行という手がかりがある)。foreground-child/google-gax系列の要求範囲外のためmajor。ユーザーに「Linux実行なら実害が小さい」という前提の是非を確認したうえで、受け入れとして記録するか、上位(#6のgoogle-gax更新)でまとめて解消を狙うかを決める。
9. **root: decode-uri-component / css-select系 / @react-native-firebase配下firebase系 / zod(eslint-config-expo・@expo/cli配下)の扱い確認**(いずれもmajor・ダウングレード・ESM化などリスクが高く、2026-11-01の既存方針「major/downgradeを自動適用しない」を維持する前提で、現状維持(受け入れ継続)の記録更新に留める)。zodはeslint-config-expo・@expo/cliともに直接`^3.25.76`要求で、どちらも4.x系(Expo SDK自体のmajor更新)でしか解消しない。react-native-svgのcss-select系は実Metro export照合をしていない点を明示し、必要なら別途「実export照合」調査タスクとして切り出す判断をユーザーに仰ぐ。
10. **firebase-tools配下のその他(archiver/hono/@opentelemetry/core/get-uri/basic-ftp/proxy-agent/pac-proxy-agent/tar等)**は#7のfirebase-tools更新で一括確認し、個別タスク化はしない。

## (4) 依存・lock・node_moduleを変えていないことの確認

本調査では `npm audit` / `npm audit --omit=dev` / `npm ls` / `npm view` のみを実行し、インストール・更新・`npm audit fix`等は一切行っていない。調査開始前後で `git status` / `git diff --stat` を確認し、差分なし(clean)であることを確認した。

## 限界・未確認事項

- 本番iOSバンドルへの含有判定のうち、2026-11-01に実exportで確認済みなのは decode-uri-component(含有)のみ。react-native-svgのcss-select系統・@react-native-firebase配下のfirebase(web専用コード)については、今回は静的なimport/require追跡のみで判定しており、実際の `expo export` による本番バンドル照合はしていない(未確認)。
- Cloud Functions側の「到達性」(脆弱コードが実際の実行パスで呼ばれるか)は、gaxios/gcp-metadata/google-gax/glob/minimatch/rimraf/uuidについて個別確認をしていない(未確認)。cross-spawnはWindows限定CVEという一般的な性質からLinux実行での低リスクを推測したが、一次advisory本文の対象OS記述までは確認していない。
- GHSA-mrhx-c7xc-m3w5(zod)がzod 3.x系にも該当するかどうかは、npm auditのrange表記(`<4.6.6`)をそのまま記載しており、一次advisory文面までは確認していない。
