# 本番へのデプロイ手順書(タスク8-2)

作成日: 2026-12-12
対象: 本番の Firebase プロジェクト gokakuwatch(プロジェクト ID: `syuchyuchyu`)への、
Firestore ルール・インデックス・Cloud Functions・シークレットのデプロイ。

**この手順書はまだ実行していない。本番への書き込み・デプロイ・シークレットの登録は、
この手順書をユーザーが確認し、承認したあとに別途行う。**

このドキュメント作成にあたっては、本番の Firebase・Google Cloud・X・App Store には
一切接続していない(読み取りも含めて)。コードと、ローカルの `firebase` CLI の
`--help` 出力(プロジェクトを指定しない、ネットワークに接続しない範囲)だけを確認した。

---

## 0. 前提(開始前に確認したこと)

- manual-work.txt W6 手順1〜3 完了。手順4(Server Notifications V2 の URL)はこの手順書の中で設定する
- manual-work.txt W7 完了(手順6 の X API クレジット追加済み)
- manual-work.txt W13・W16・W17 完了(本番の Firebase で Google・Apple だけ有効)
- **manual-work.txt W18(利用規約・プライバシーポリシー・問い合わせページを GitHub Pages に置く)はまだ未着手。
  この手順書の対象(Firestore ルール・インデックス・Functions・シークレット・Scheduler)には関係しないため、
  W18 の完了を待たずにこの手順書どおりに進めてよい。X 開発者ポータルの Website URL の差し替えは
  W18 完了後に別途行う(この手順書には含めない)**
- problem.txt の **P-002**(Cloud Functions の engines は Node 22、ローカルは Node 24)はまだ「調査中」。
  本番の Cloud Functions ランタイムは `functions/package.json` の `engines.node = 22` の指定で Node 22 に
  なる(Cloud Functions for Firebase は `engines` の値でランタイムを決める)見込みだが、これは
  デプロイより前に確定させておくべき事項として problem.txt に残っている。**実際にデプロイを実行する前に、
  P-002 の状態を確認し、本番のランタイムが意図通り Node 22 になることを確かめておくこと**(この手順書の
  範囲外。別途 problem.txt の対応で解消する)

---

## 1. 本番で必要なシークレット・パラメータの一覧

`functions/src/**/config.ts` を全て確認した結果。`defineSecret` は Secret Manager に登録する値、
`defineInt` は秘密ではない値(`.env.<project-id>` ファイルに書く)、それ以外はコードが
`process.env` を直接読む値(同じく `.env.<project-id>` ファイルに書く。Firebase の
params システム(`defineSecret`/`defineString`等)には登録されない)。

| 変数名 | 種類 | 使う関数 | 値の内容 | 値の入手元 | 登録方法 | 入れる人 |
|---|---|---|---|---|---|---|
| `X_OAUTH_CLIENT_ID` | シークレット(`defineSecret`) | `xAuthorization`、`authAccountAction`、`scheduledStudyPosting` | X の OAuth 2.0 Client ID | manual-work.txt W7 に記載済みの値(秘密情報ではないが、コードはシークレットとして扱う) | `firebase functions:secrets:set` | ユーザー(値はチャットに出さない) |
| `X_OAUTH_CLIENT_SECRET` | シークレット(`defineSecret`) | 同上 | X の OAuth 2.0 Client Secret | ユーザーのパスワード管理ツールに保管済み(manual-work.txt W7) | `firebase functions:secrets:set` | ユーザー |
| `X_TOKEN_ENCRYPTION_KEY` | シークレット(`defineSecret`) | 同上 | X のアクセストークンを暗号化する32byteの鍵(base64。`^[A-Za-z0-9+/]{43}=$` 形式) | **本番用に新しく生成する**(開発・テスト用の鍵を使い回さない。生成方法は後述) | `firebase functions:secrets:set` | ユーザー(自分の端末で生成してそのまま登録する。値をファイルやチャットに残さない) |
| `APPLE_IAP_SIGNING_KEY` | シークレット(`defineSecret`) | `appleServerNotification`、`verifyApplePurchase` | App Store Connect の In-App Purchase キー(.p8)の内容 | `/Users/jime0083/keys/gokaku/SubscriptionKey_84J4BVAA9V.p8`(manual-work.txt W6 手順3) | `firebase functions:secrets:set ... --data-file=<.p8のパス>` | ユーザー |
| `APPLE_IAP_KEY_ID` | シークレット(`defineSecret`) | 同上 | 上の .p8 キーの Key ID | manual-work.txt W6 手順3 に記載済みの値 | `firebase functions:secrets:set` | ユーザー |
| `APPLE_IAP_ISSUER_ID` | シークレット(`defineSecret`) | 同上 | App Store Connect の Issuer ID | manual-work.txt W6 手順3 に記載済みの値 | `firebase functions:secrets:set` | ユーザー |
| `APPLE_IAP_APP_APPLE_ID` | パラメータ(`defineInt`、既定値0) | `verifyApplePurchase`・`appleServerNotification`(Production の署名検証にのみ必須) | App Store Connect のアプリ番号(Apple ID) | manual-work.txt W6 手順1 に記載済みの値(秘密情報ではない) | `functions/.env.syuchyuchyu` に平文で書く | Claude が案内し、ユーザーが値を確認して進める(秘密ではないので値自体は手順書内に書いてよいが、ここでは manual-work.txt を参照する形にする) |
| `X_OAUTH_REDIRECT_URI` | 環境変数(`process.env` を直接読む。params未登録) | `xAuthorization`(token 交換で実際に送る)、`authAccountAction`(退会時のベストエフォートの X トークン失効 `revokeXTokens` が `readAuthorizationConfig()` を呼ぶため、この値が読めないと失効処理だけが静かに失敗する。送信はしない)。**`scheduledStudyPosting` は使わない**(`refresh_token` の取得のみで、`redirect_uri` を送らない。`functions/src/xAuth/tokenTransport.ts` の `createBody` で確認済み) | X の OAuth コールバック URI(アプリの独自スキーム)。**値は `gokaku://x-auth/callback`**(manual-work.txt W7 で X 開発者ポータルに登録済みの値と完全一致させる必要がある) | manual-work.txt W7 | `functions/.env.syuchyuchyu` に平文で書く | Claude が値を案内し、ユーザーが承認する(秘密ではない) |
| `X_OAUTH_STATE_TTL_SECONDS` | 環境変数(同上) | `xAuthorization`(state の有効期限として実際に使う)、`authAccountAction`(同上。`readAuthorizationConfig()` がこの値も検証するため、未設定だと退会時の X トークン失効がベストエフォートで失敗する) | OAuth の `state` の有効期限(秒) | 600(10分。requirements の 2026-12-12 ユーザー決定) | `functions/.env.syuchyuchyu` に平文で書く | 決定済み(600) |

### X_TOKEN_ENCRYPTION_KEY の生成方法(本番用)

ユーザーの端末のターミナルで実行し、出力された値をそのまま次の章の `secrets:set` に渡す
(ファイルに保存しない。チャットに貼らない):

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

(確認済み: この式は `X_TOKEN_ENCRYPTION_KEY` が要求する形式 `^[A-Za-z0-9+/]{43}=$` の
44文字の値を生成する)

### 決定済みの点(参考)

- `X_OAUTH_STATE_TTL_SECONDS`: 600秒(10分)に決定済み(2026-12-12 ユーザー決定。requirements.md に記録済み)
  (X の認可画面を開いてから戻ってくるまでの余裕と、認可コードを横取りされるリスクのバランスを
  考えた一般的な値)。追加の承認は不要。上記 3-1 の `functions/.env.syuchyuchyu` にそのまま書く

---

## 2. `.firebaserc` と `--project` の扱い(本番を誤って既定にしないため)

`.firebaserc` には `"default": "demo-gokaku"` だけが設定されている。

```json
{
  "projects": { "default": "demo-gokaku" }
}
```

**この手順書のすべてのコマンドは `--project syuchyuchyu` を明示する。`.firebaserc` に
`syuchyuchyu` のエイリアスを追加したり、`firebase use syuchyuchyu` でデフォルトを
切り替えたりしない**(デフォルトを本番に切り替えると、その後にうっかり `firebase use` を
戻さずに `npm run emulators` 等を実行した場合に、本番を見てしまう操作が混ざるリスクがあるため)。

---

## 3. デプロイの順番とコマンド

実行は必ずユーザーが確認・承認したあとに行う。以下はすべて `/Users/jime0083/gokaku` で実行する。

### 3-0. 事前の安全確認(デプロイ前チェックリスト)

1. `npm run typecheck` / `npm run lint` / `npm test` / `npm run test:functions` / `npm run test:rules` が
   すべて成功していること(直近のタスクのレビューで既に確認済みのはずだが、デプロイ直前にも再確認する)
2. problem.txt の P-002(Node バージョンの不一致)の状態を確認する(上記「0. 前提」参照)
3. `git status` でコミットされていない変更がないことを確認する(本番にデプロイする内容がリポジトリの
   コミットと一致していることを確かめるため)

### 3-1. シークレットの登録(Secret Manager)

各コマンドは実行すると値の入力を求められる(プロンプトか `--data-file`)。**値はユーザーが自分の端末で
入力する。Claude の画面・チャットには値を表示しない。**

```sh
firebase functions:secrets:set X_OAUTH_CLIENT_ID --project syuchyuchyu
firebase functions:secrets:set X_OAUTH_CLIENT_SECRET --project syuchyuchyu
firebase functions:secrets:set X_TOKEN_ENCRYPTION_KEY --project syuchyuchyu
firebase functions:secrets:set APPLE_IAP_SIGNING_KEY --project syuchyuchyu --data-file=/Users/jime0083/keys/gokaku/SubscriptionKey_84J4BVAA9V.p8
firebase functions:secrets:set APPLE_IAP_KEY_ID --project syuchyuchyu
firebase functions:secrets:set APPLE_IAP_ISSUER_ID --project syuchyuchyu
```

(`--data-file` は `firebase functions:secrets:set --help` で確認済みのオプション。.p8 ファイルの
中身を読み込んで登録するため、ターミナルに値を貼り付けなくて済む)

非シークレットの値(`APPLE_IAP_APP_APPLE_ID`・`X_OAUTH_REDIRECT_URI`・`X_OAUTH_STATE_TTL_SECONDS`)は
`functions/.env.syuchyuchyu` ファイルに書く(ファイル名はプロジェクト ID と一致させる。
`functions/.env.local` と同じ仕組みで、ルートの `.gitignore` の `functions/.env*` で除外済みなので
コミットされない)。例(値は実際のものに置き換える):

```
APPLE_IAP_APP_APPLE_ID=<manual-work.txt W6 のApple ID>
X_OAUTH_REDIRECT_URI=gokaku://x-auth/callback
X_OAUTH_STATE_TTL_SECONDS=600
```

**登録済みシークレットの確認(値は表示しない。メタデータだけ)**:

```sh
firebase functions:secrets:get X_OAUTH_CLIENT_ID --project syuchyuchyu
firebase functions:secrets:get X_OAUTH_CLIENT_SECRET --project syuchyuchyu
firebase functions:secrets:get X_TOKEN_ENCRYPTION_KEY --project syuchyuchyu
firebase functions:secrets:get APPLE_IAP_SIGNING_KEY --project syuchyuchyu
firebase functions:secrets:get APPLE_IAP_KEY_ID --project syuchyuchyu
firebase functions:secrets:get APPLE_IAP_ISSUER_ID --project syuchyuchyu
```

### 3-2. Firestore のルール・インデックス

```sh
firebase deploy --only firestore --project syuchyuchyu
```

(`firebase deploy --help` で確認済み: `firestore` ターゲットは `firestore.rules` と
`firestore.indexes.json` の両方をデプロイする。`hosting` 等、他のターゲットは含めない)

※ `firestore.indexes.json` の `rateLimits.expireAt` の TTL 設定もこのデプロイで反映される。
※ 旧アプリの `tasks` コレクション用インデックスが本番に残っていた場合、このデプロイではそれを
  自動削除しない(Firebase CLI はローカルの `firestore.indexes.json` にないリモートのインデックスを
  削除せず、警告だけ出す仕様。manual-work.txt W4 で旧データは既に全削除済みのため、インデックスが
  残っていても実害はない見込みだが、デプロイ時の CLI の出力で警告が出たら内容を確認する)

### 3-3. Cloud Functions(Scheduler を含む)

```sh
firebase deploy --only functions --project syuchyuchyu
```

- `firebase.json` の `predeploy`(`npm --prefix functions run build`)が自動で実行される
- `dailyStudyJudgement`(`onSchedule`。毎日0:00 Asia/Tokyo)と `scheduledStudyPosting`
  (`onSchedule`。毎分 Asia/Tokyo)は、この `functions` デプロイの中で Cloud Scheduler の
  ジョブも自動的に作成される(`onSchedule` は Functions のデプロイと Scheduler ジョブの作成が
  1つのコマンドで行われる仕組みのため、Scheduler 用の別コマンドは不要)
- 初回のデプロイ(このプロジェクトで Cloud Functions を使うのは今回が最初。manual-work.txt W4 の
  調査で「Cloud Functions API 未使用」と確認済み)のため、Cloud Build・Artifact Registry・
  Eventarc・Cloud Scheduler・Secret Manager 等の関連 API が自動で有効化される。初回は通常より
  デプロイに時間がかかる見込み(未確認。実行時の CLI の出力で確認する)
- **実際に起きたこと(2026-12-12、初回デプロイ)**: 14関数すべての作成(`Successful create operation`)が
  完了したあとに、`asia-northeast1` の Artifact Registry に「クリーンアップポリシーが未設定」の警告が出て、
  コマンド自体は `exit=1` で終わった(`Error: Functions successfully deployed but could not set up cleanup
  policy in location asia-northeast1. Pass the --force option to automatically set up a cleanup policy or
  run 'firebase functions:artifacts:setpolicy' to manually set up a cleanup policy.`)。
  **関数のデプロイ自体は成功している**(exit=1 は関数作成の失敗ではない)が、CLI の終了コードだけを見て
  失敗と判断しないこと。`firebase functions:list --project syuchyuchyu` で14関数が表示されることを
  必ず確認する。クリーンアップポリシー未設定のままだと古いコンテナ画像が溜まり続けて費用が増えるため、
  `firebase functions:artifacts:setpolicy --project syuchyuchyu`(または次回デプロイ時に `--force`)で
  ポリシーを設定する(2026-12-12 デプロイでは古い画像を1日で削除する設定をユーザー承認のうえ設定済み)

**デプロイされた関数の確認(読み取りのみ)**:

```sh
firebase functions:list --project syuchyuchyu
```

全14関数(`authAccountAction`・`checkAccountDeletionStatus`・`appleServerNotification`・
`verifyApplePurchase`・`dailyStudyJudgement`・`ensureUserAccount`・`initializeJudgementHistory`・
`issueDeviceToken`・`health`・`nativeSync`・`recordStudyEvent`・`xAuthorization`・`ackXNotice`・
`scheduledStudyPosting`)が、すべてリージョン `asia-northeast1` で表示されることを確認する。

### 3-4. Cloud Scheduler の確認(読み取りのみ)

Firebase CLI には Cloud Scheduler 専用の一覧コマンドがない。ローカルに `gcloud` CLI が
入っていないことを確認済み(`which gcloud` で未検出)。次のいずれかで確認する:

- (`gcloud` を別途用意する場合)`gcloud scheduler jobs list --project=syuchyuchyu --location=asia-northeast1`
- Google Cloud Console(https://console.cloud.google.com/cloudscheduler?project=syuchyuchyu)を開き、
  `dailyStudyJudgement`・`scheduledStudyPosting` に対応するジョブが `asia-northeast1` にあり、
  スケジュール(`0 0 * * *` / `* * * * *`、タイムゾーン `Asia/Tokyo`)が表示されることを確認する
  (画面の文言は未確認。表示されている設定値を読むだけの操作)

---

## 4. X の OAuth 設定・App Store Server Notifications V2 の URL

### X 開発者ポータル側

**このデプロイに伴って X 開発者ポータル側で変更すべき設定はない。**
コールバック URI(`gokaku://x-auth/callback`)はアプリの独自スキームであり、Cloud Functions の
URL ではない(X の認可画面からアプリに戻ってくる先。manual-work.txt W7 で既に設定済み)。
この値をサーバー側の `X_OAUTH_REDIRECT_URI` に設定するだけで良い(上記 3-1)。

Website URL(現在は暫定で `https://jime0083.github.io/okiroya-support/` のまま)は、
manual-work.txt W18 完了後に別途差し替える。この手順書の対象には含めない。

### App Store Server Notifications V2 の URL

`appleServerNotification` は `onRequest`(HTTP)で定義されている。2nd gen の Cloud Functions の
URL の正確な形式は、このデプロイより前には確証を持って断定できない(**未確認**)。
progress.txt(8-6f-1 の申し送り)に記載された想定の形は次の通り:

```
https://asia-northeast1-syuchyuchyu.cloudfunctions.net/appleServerNotification
```

**実行の手順**:
1. 上記 3-3 の `firebase deploy --only functions --project syuchyuchyu` を実行する
2. そのコマンドの出力(または `firebase functions:list --project syuchyuchyu` の出力)に
   表示される `appleServerNotification` の実際の URL を確認する
3. その URL を、App Store Connect の「App Store Server Notifications」の Production URL に設定する
   (manual-work.txt W6 手順4)。Sandbox URL も同じ値を使う(アプリは `appleServerNotification`
   内で `signedPayload` の中身から Production/Sandbox を判定するため、エンドポイントは1つで良い。
   `functions/src/applePurchase/appleServerNotification.ts` の実装を確認済み)
4. App Store Connect 側の「保存」操作自体はユーザーが行う

### appleServerNotification・nativeSync・health が外部から呼べることの確認(デプロイ後。未確認事項)

`appleServerNotification`・`nativeSync`・`health` はいずれも `onRequest` の options に
`invoker` の指定がなく、コードを読んだ限り既定(Firebase CLI のデプロイ時の既定動作で
匿名呼び出しを許可する)に依存している。Apple からの Server Notifications や、ロック画面の
ライブアクティビティからの `nativeSync` の呼び出しは認証なしで届くため、この既定の動作が
必要。**ただし、最近の Google Cloud の組織設定によっては「認証なしの呼び出し」を既定で
許可しない場合があり、この本番プロジェクトでその設定がどうなっているかは未確認。**
デプロイ後、`appleServerNotification` の URL に対して Apple からの TEST 通知が実際に届くか
(App Store Connect の「Server Notifications」のテスト送信機能。読み取り専用ではなく外部への
送信を伴うため、これは manual-work.txt W6 手順4 の中で確認する)で確かめる。

---

## 5. デプロイ後の確認(完了条件。読み取りのみ)

- [ ] `firebase functions:list --project syuchyuchyu` で14関数すべてが `asia-northeast1` に
      表示される
- [ ] Google Cloud Console の Cloud Scheduler(またはローカルに `gcloud` を用意した場合は
      `gcloud scheduler jobs list --project=syuchyuchyu --location=asia-northeast1`)で
      `dailyStudyJudgement`・`scheduledStudyPosting` のジョブが確認できる
- [ ] Firebase コンソール(https://console.firebase.google.com/project/syuchyuchyu/firestore/rules)の
      Firestore の「ルール」タブで、デプロイした内容・時刻が表示される
- [ ] `firebase firestore:indexes --project syuchyuchyu` でローカルの `firestore.indexes.json` と
      同じ内容(`entries` の2つの複合インデックス、`rateLimits.expireAt` の TTL、`dailyResults.postStatus`
      のフィールドオーバーライド)が表示される
- [ ] `firebase functions:secrets:get <KEY> --project syuchyuchyu` で、6つのシークレットそれぞれに
      少なくとも1つの有効なバージョンがあることを確認する(値は表示しない)

書き込み・削除・課金・X投稿は行わない。読み取りだけで上記が確認できれば、この手順書の
デプロイ部分は完了とする。

---

## 6. 切り戻し(ロールバック)の方法

- **Cloud Functions**: Firebase CLI にはバージョンを戻す専用コマンドがない。直前のコミットに
  `git revert` してから `firebase deploy --only functions --project syuchyuchyu` を再実行する
  (このときも作業ツリーを戻す `git checkout --`・`git reset` 等は使わず、新しいコミットを
  積んで戻す)
- **特定の関数だけ止める**: `firebase functions:delete <関数名> --project syuchyuchyu --region asia-northeast1`
  (`onSchedule` の関数を削除すると、対応する Cloud Scheduler のジョブも削除される見込み。未確認)
- **Firestore ルール**: Firebase コンソールの Firestore の「ルール」タブには変更履歴があり、
  過去のルールセットを選んで再公開できる(未確認。コンソールの画面文言は確かめていない)。
  確実な方法は、直前のコミットに `git revert` してから手順 3-2 を再実行すること
- **Firestore インデックス**: 同様に `git revert` して手順 3-2 を再実行する。CLI には
  「1つ前の状態に戻す」専用コマンドはない
- **シークレットの値を直した場合**: `firebase functions:secrets:set <KEY> --project syuchyuchyu`
  で新しいバージョンを登録しても、既にデプロイされている関数は再デプロイするまで新しい値を
  読み込まない(Firebase の仕様。関数は実行中ではなくデプロイ時にシークレットのバージョンを
  解決するため)。値を直したら、その値を使う関数を `firebase deploy --only functions --project syuchyuchyu`
  で再デプロイする必要がある

### やってはいけないこと

- `.firebaserc` の `default` を `syuchyuchyu` に書き換えること(2章参照)
- `--only` を付けずに `firebase deploy --project syuchyuchyu` を実行すること(`hosting` 等、
  この手順書の対象外のものまでデプロイしてしまう)
- `firebase functions:secrets:access`(値そのものを表示するコマンド)を本番のシークレットに
  対して実行すること(値がターミナル・ログに残るリスクがあるため、確認には
  `functions:secrets:get`(メタデータのみ)を使う)
- シークレットの値・.p8 の中身・Client Secret をファイル・チャット・コミットに残すこと

---

## 7. 費用に関わる注意

- このプロジェクトは Blaze プランで、月3,000円の予算アラートが設定済み(manual-work.txt W4)。
  以下はいずれもこの予算の範囲で収まる想定だが、デプロイ後は実際の使用量を 8-3(費用の見える化の
  ログ)とこの予算アラートで監視すること
- `scheduledStudyPosting` は毎分実行される(`* * * * *`)ため、1日あたり約1,440回・1か月あたり
  約43,000回の Cloud Functions の呼び出しが発生する。Cloud Functions(2nd gen は Cloud Run 経由)の
  無料枠(月200万回呼び出し等)の範囲内に収まる見込みだが、実行時間・Firestore の読み取り回数も
  合わせて費用に関わるため、デプロイ後しばらくは実際の請求・予算アラートを確認すること
- `dailyStudyJudgement` は毎日1回(0:00 Asia/Tokyo)のみ
- 初回デプロイ時に有効化される Cloud Build・Artifact Registry 等にも、ビルド時間・保存容量に応じた
  費用がわずかに発生する場合がある(無料枠内に収まる見込みだが未確認)
- X API の費用は、投稿(`scheduledStudyPosting` からの実際のポスト数)に応じて従量課金される
  (manual-work.txt W7 手順6 で $20 のクレジットを追加済み)。自動チャージは使わない方針のため、
  クレジットが尽きると投稿が失敗するようになる想定(その場合のアプリ側の挙動(リトライ・諦め方)は
  既存の実装どおりで、この手順書の対象外)

---

## 8. 参考: 確証のある情報と未確認の情報の区分

**確証あり(コード・ローカル CLI の `--help` で確認済み)**:
- 必要なシークレット・パラメータの一覧とその使用箇所(1章)
- `firebase deploy --only firestore` / `--only functions` の対象、`--data-file`・`secrets:get`・
  `secrets:set`・`functions:list`・`firestore:indexes` のコマンドの存在と役割
- `onSchedule` のスケジュール設定(`dailyStudyJudgement`: 毎日0:00 Asia/Tokyo、`scheduledStudyPosting`:
  毎分 Asia/Tokyo)
- X の OAuth コールバックがアプリの独自スキームであり、Cloud Functions の URL ではないこと

**未確認(推測で断定していない)**:
- `appleServerNotification` の本番 URL の正確な形式(cloudfunctions.net 形式か、Cloud Run の
  a.run.app 形式か)。デプロイ後の CLI の出力で確認する
- `onRequest` の匿名呼び出しの既定動作が、この Google Cloud プロジェクトの組織設定でも
  そのまま有効かどうか
- Firebase コンソールの Firestore「ルール」タブに、過去のルールセットを選んで再公開する
  機能が実際にあるか(確実な切り戻し手段は `git revert` + 再デプロイとする)
- Cloud Functions 初回デプロイにかかる時間
- `functions:delete` で `onSchedule` の関数を削除した際に Cloud Scheduler のジョブも
  削除されるかどうか
