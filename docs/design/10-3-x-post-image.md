# 10-3a 調査: X の自動投稿に画像を付ける

【調査・検証】タスク。コード・設定・依存は変えていない(読み取りのみ)。X への投稿・X API の呼び出しはしていない。Firebase・本番・シミュレータには触れていない。秘密情報の中身は読んでいない。

- 調べた日: 2026-12-25(docs.x.com を直接読んだ。料金は「変わることがある」と公式に書かれているので、入れる前にもう一度確かめる)
- 関連: requirements.md 497行(X API)・12章(10-3)、progress.txt 10-3・10-3a、manual-work.txt W7・W10・W19・W20
- 対象の画像: `/Users/jime0083/Downloads/合格アプリ iPad用.png`(PNG・2740x2056・1,300,960 バイト(約1.24MB)・透過あり。ファイルの入手元の記録は `https://www.figma.com/`)

---

## 0. まとめ(先に結論)

| 項目 | 分かったこと | 確かさ |
|---|---|---|
| 画像のアップロードの料金 | 公式の料金表に、アップロード(`POST /2/media/upload`・initialize/append/finalize)の行が**ない**。載っているのは「Media Metadata $0.005」(説明文などを付ける別の API)だけ | **未確認**(無料とも有料とも書かれていない) |
| 画像付きの投稿の料金 | 「Post: Create $0.015」と「Post: Create (with URL) $0.200」のどちらに当たるか、公式の資料に**書かれていない**。「with URL」の定義もない | **未確認** |
| 料金を見る場所 | X の開発者コンソール(console.x.com)で、利用量と費用をリアルタイムで見られる。公式に「エンドポイントごとの費用」「アプリごとの利用量」が見られると書かれている | 見られることは確認。**画面のどこにあるか(メニュー名)は未確認** |
| 必要な許可(スコープ) | `media`(旧名 `media.write`。旧名のトークンも引き続き使える)。今のスコープ(`tweet.read tweet.write users.read offline.access`)には**入っていない** | 確認 |
| 今の利用者の連携のやり直し | 要る見込み。refresh token での取り直しでは、最初に許可された範囲を**超えられない**(OAuth 2.0 の決まり) | 決まりは確認。X が refresh でスコープを増やさないことを X の資料で直接書いた箇所は**未確認** |
| 画像の上限・形式 | 1枚 5MB まで。JPG・PNG・GIF・WEBP。1投稿に写真は20枚まで | 確認。今の画像(約1.24MB・PNG)は範囲内 |
| media_id の有効期限 | 86,400 秒(24時間) | 確認 |
| 毎回のアップロード | 要る見込み(24時間で切れる。投稿する本人のトークンでアップロードする) | 期限は確認。**他人の media_id を使い回せるかは未確認**(後述の `additional_owners`) |
| 投稿に付ける形 | `POST /2/tweets` の本文に `"media": { "media_ids": ["<id>"] }` | 確認。**今のコードはすでにこの形で送れる**(`postTransport.ts`) |

---

## 1. 公式の資料で分かったこと・未確認のこと(完了条件 (1))

### 1-1. 料金

出典: https://docs.x.com/x-api/getting-started/pricing (2026-12-25 確認)

書き込みの料金表(Write operations、"Charged per request.")からの引用:

> | **Post: Create** | $0.015 per request |
> | **Post: Create (with URL)** | $0.200 per request |
> | **Post: Create (summoned)** | $0.010 per request |
> | **Media Metadata** | $0.005 per request |

- この表に、画像のアップロード(Media Upload)の行はない。読み取りの表にもない。
- 「with URL」が何を指すか(本文の URL だけか、画像の添付も含むか)の説明は、料金のページにも、投稿の API の説明(https://docs.x.com/x-api/posts/create-post)にもない。
- 料金のページの注記: "Prices are subject to change. Current rates are always available in the Developer Console and on the developer.x.com pricing page."(料金は変わることがある。今の料金は開発者コンソールで見られる)
- 料金のページの "How it works": "Different endpoints have different costs. View current rates in the Developer Console." / "Monitor usage and costs live in the Developer Console."
- X の資料内の検索(docs.x.com の検索機能で「media upload cost pricing」「Post Create with URL pricing」)でも、アップロードの料金・with URL の定義は出てこなかった。

→ **未確認 1**: 画像のアップロードに料金がかかるか。
→ **未確認 2**: 画像付きの投稿が $0.015 と $0.200 のどちらになるか。
  - 参考(推測であり根拠にしない): X では画像を付けた投稿の本文に画像へのリンク(t.co の短い URL)が付く扱いになることがあり、それが「with URL」と数えられる可能性を否定できない。だから実際に確かめる必要がある。

### 1-2. 料金をどこで見られるか

- https://docs.x.com/fundamentals/developer-portal : 開発者コンソールでできることとして "Monitor usage & costs — Track API usage in real-time. View costs per endpoint and manage your credit balance." と書かれている。
- https://docs.x.com/x-api/fundamentals/post-cap の "Monitoring usage"(開発者コンソールで見られる項目): "By endpoint — Breakdown by endpoint type" / "By app — Usage per developer app" / "Cost tracking — Real-time cost calculations" / "Credit balance — Remaining prepaid credits"
  - ただしこのページの表は「取得した投稿(読み取り)」の説明の流れで書かれていて、書き込み(投稿・アップロード)の費用が同じ内訳に出るかは書かれていない。
- API での確認: `GET /2/usage/tweets` は読み取った投稿の数だけ(https://docs.x.com/x-api/usage/introduction)。`GET /2/usage/credits` はクレジットの残高(USD)を返す(https://docs.x.com/x-api/usage/get-usage-credits)。どちらも API の呼び出しになるので、この手順では使わず、コンソールの画面で見る。

→ **未確認 3**: コンソールの画面で、費用の内訳がどのメニューにあるか(名前・場所)。書き込みの操作(投稿・アップロード)が内訳に1行ずつ出るか。

### 1-3. 必要な許可(スコープ)

- アップロードの API の定義(OpenAPI)で、OAuth 2.0 のユーザー代理に要るスコープは `media`:
  - `POST /2/media/upload`(https://docs.x.com/x-api/media/upload-media): `security: - OAuth2UserToken: - media`
  - `POST /2/media/upload/initialize`・`/{id}/append`・`/{id}/finalize`(https://docs.x.com/x-api/media/initialize-media-upload ほか): 同じく `media`
- スコープの一覧(https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code):
  > | media | Upload and access media (replaces deprecated alias `media.write`; existing `media.write` tokens continue to work). |
- 分割アップロードの手引き(https://docs.x.com/x-api/media/quickstart/media-upload-chunked)の古い書き方では `media.write` と書かれている。今の正式名は `media`、`media.write` は廃止予定の別名。**新しく作るなら `media` を求める**。
- 投稿の API(`POST /2/tweets`)に要るスコープは `tweet.read tweet.write users.read`(https://docs.x.com/x-api/posts/create-post の OpenAPI)。投稿の側は今のままでよい。

→ 今のスコープ(`tweet.read tweet.write users.read offline.access`。`functions/src/xAuth/authorizationFlow.ts` の `REQUIRED_SCOPE`)には `media` がないので、**今のトークンでは画像をアップロードできない**。

→ **未確認 4**: X の開発者コンソールのアプリの設定(権限「読み取りと書き込み」)のままで `media` を求められるか、設定の変更が要るか。

### 1-4. 今の利用者は連携のやり直しが要るか

- OAuth 2.0 の決まり(RFC 6749 6章 https://datatracker.ietf.org/doc/html/rfc6749#section-6): refresh token で取り直すときに求める範囲は "MUST NOT include any scope not originally granted by the resource owner"(最初に本人が許可していない範囲を含めてはならない)。
- X の資料(https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code)は refresh token の取り直しの方法だけを書いていて、スコープを増やせるとは書いていない。
- → 今連携している利用者に画像を付けるには、**本人に X の認可画面をもう一度通ってもらう(連携のやり直し)ことが要る見込み**。refresh token での取り直しだけでは `media` は増えない見込み。
- → **未確認 5**: X が実際に refresh でスコープを増やさないこと(X の資料で直接書かれた箇所は見つからなかった)。ただし決まりどおりなら増えないので、「増えない」前提で作るのが安全。

今のコードで気をつけること(入れる場合):
- `REQUIRED_SCOPE(S)` が6か所にある(`grep -rln "REQUIRED_SCOPE" --include="*.ts" functions src shared | grep -v __tests__` で確認。2026-12-25 差し戻しで訂正):
  1. `functions/src/xAuth/tokenTransport.ts`(トークンの取得・refresh の応答の検査)
  2. `functions/src/xAuth/tokenStore.ts`(連携の候補の保存)
  3. `functions/src/xAuth/candidateStore.ts`(連携の候補の読み出し・確定)
  4. `functions/src/xAuth/activeTokenStore.ts`(確定した連携のトークンの読み書き。`grantedScope()`(107行目)が必須のスコープがすべてそろっていることを強制し、`snapshot()`・`providerTokens()` から呼ばれる。`postingSchedule.ts` 83行目の `createActiveTokenStore` で**定期投稿の流れに入っている**)
  5. `functions/src/xAuth/authorizationFlow.ts`(認可の URL に付ける scope の文字列 `REQUIRED_SCOPE`)
  6. `functions/src/xAuth/authorizationLogging.ts`(記録用の scope 名の許可リスト)
- **`media` を「必須」に足すと、今の利用者の refresh が `insufficient_scope` で失敗し、全員が「X連携が切れています」になる**(`tokenTransport.ts` の `validateResponse` は refresh の応答でも必須スコープを確かめる。応答に scope がないときは保存済みの scope を使う)。`activeTokenStore.ts` の `grantedScope()` に足した場合も、保存済みのトークンを読む `snapshot()`・`providerTokens()` が失敗し、定期投稿が今の利用者のトークンを読めなくなる。だから `media` は「あれば画像を付ける、なければ画像なしで投稿する」任意の扱いにする。これは決まっている「アップロードに失敗したら画像なしで投稿する」と同じ流れに乗る。
- 保存済みのトークンには許可された範囲(`scope`)が一緒に保存されている(`xTokens` の `pendingLink.scope` ほか)。これを見れば、API を呼ばずに「この人は画像を付けられるか」を判定できる。

### 1-5. 画像の作り

出典: https://docs.x.com/x-api/media/introduction 、https://docs.x.com/x-api/media/quickstart/best-practices 、https://docs.x.com/x-api/media/quickstart/media-upload-chunked 、https://docs.x.com/x-api/media/upload-media 、https://docs.x.com/x-api/posts/create-post

- 大きさの上限と形式: "Image (`tweet_image`, `dm_image`) | 5 MB | JPG, PNG, GIF, WEBP"。媒体の種類(media_category)は投稿用の `tweet_image` を使う。
  - 今の画像は PNG・約1.24MB で範囲内。画素数(2740x2056)の上限は画像について書かれていない(GIF には 1280x1080 以下の推奨がある)。
- アップロードの方法は2つ:
  1. 1回で送る: `POST /2/media/upload`(本文に `media`(base64 または multipart の生のデータ)と `media_category`)。資料では「older simple upload (images only)」
  2. 分割して送る(資料の推奨): `POST /2/media/upload/initialize` → `POST /2/media/upload/{id}/append` → `POST /2/media/upload/{id}/finalize`(必要なら `GET /2/media/upload?command=STATUS&media_id=...`)
  - 注意: 古い `command=INIT` などを `POST /2/media/upload` に送る形は使わない(資料に明記)
  - **未確認 6**: 2つの方法で料金が違うか(分割だと3回の呼び出しになる)。下の手順では分割の方法で確かめるので、入れるときも同じ方法で作る。
- media_id の有効期限: initialize・finalize の応答に `"expires_after_secs": 86400`(24時間)。
- 毎回アップロードが要るか:
  - 24時間で切れるので、少なくとも毎日アップロードが要る。
  - アップロードは投稿する本人のトークンで行う前提。1回で送る方法の定義に `additional_owners`("Comma-separated list of user IDs who can use this media.")があるので、ほかの人が使える media にする仕組みはあるが、何人まで指定できるか・投稿で使えるかは書かれていない。→ **未確認 7**。使わずに「本人ごとに毎回アップロード」で作るのが確実。
  - アップロードに成功しても投稿で断られることがある(資料: "Upload and posting are separately enforced")。
- 投稿に付ける形:
  ```json
  { "text": "…", "media": { "media_ids": ["<media_id>"] } }
  ```
  `media_ids` は1〜20個。今の `functions/src/xPosting/postTransport.ts` はすでにこの形を作れる(`mediaIds` を渡すと `{ text, media: { media_ids } }`。上限4)。投稿の素材を作る `shared/missedStudyPost.ts` は今 `mediaIds: []` を固定で入れている。

---

## 2. 料金を確かめる手順(完了条件 (2))

### 2-1. 方針

- 本番のアプリ(gokakutimer)・本番の Functions・本番の Firebase には**一切触らない**。
- X の開発者コンソールに**確認専用のアプリを新しく作り**、そのアプリから、**審査用の X テストアカウント**(W10 で用意済み)で画像付きの投稿を1回だけ行う。
  - 確認専用のアプリにする理由: (1) 本番のアプリのコールバック URL・Client Secret を変えずに済む (2) コンソールの「アプリごとの利用量」で、毎日 0:00 の本番の投稿の費用と混ざらずに見られる (3) 終わったらアプリごと消せば、作った Client Secret とトークンがまとめて使えなくなる
- 道具は X 公式のコマンドラインの道具 **xurl**(https://github.com/xdevplatform/xurl)を使う。画像の分割アップロード(`xurl media upload`)と投稿ができる。
- アップロードと投稿を**分けて**行い、そのたびにコンソールの費用を見る(どちらにいくらかかったかを分けるため)。
- 作業はユーザーが自分の Mac とブラウザで行う。Claude は秘密情報を見ない・受け取らない。

### 2-2. 誰が・何を・どこで見るか

| 誰が | 何を | どこで |
|---|---|---|
| ユーザー | 確認専用のアプリを作る・消す、Client Secret をコピーする | console.x.com |
| ユーザー | xurl で認可・アップロード・投稿する | 自分の Mac のターミナルとブラウザ |
| ユーザー | 各手順の前後で、費用の内訳(アプリごと・エンドポイントごと)とクレジットの残高を見て、スクショを撮る | console.x.com の利用量・費用の画面(**画面の名前・場所は未確認**) |
| ユーザー | 投稿を消す | X のアプリ(審査用の X テストアカウントでログイン。API を使わないので料金はかからない見込み) |
| Claude | スクショの数字(残高・内訳の項目名と金額)だけを読んで、アップロードの料金と投稿の料金区分をまとめる | チャット(スクショには Client ID・Secret・トークンが写らないようにしてもらう) |

### 2-3. 手順(案)

前提: 手順の途中で X API の料金がかかる(下の「かかる見込みの費用」)。本番の 0:00 の投稿(リトライを含めて0:00〜0:20ごろ)と重ならない昼の時間に行う。

1. **前の状態を記録する**(ユーザー・console.x.com)
   - クレジットの残高と、利用量・費用の画面(エンドポイントごと・アプリごと)のスクショを撮る。
2. **確認専用のアプリを作る**(ユーザー・console.x.com)
   - 「New App」で作る(名前は例: gokakutimer-imagetest)。作成時に出る API Key などは使わないので保存しなくてよい。
   - アプリの User authentication settings(OAuth 2.0)を設定する: 権限=読み取りと書き込み、種類=ウェブアプリ・自動化アプリまたはボット(機密クライアント)、Callback URI=`http://localhost:8080/callback`、Website=今の本番と同じ URL。
   - アプリを Pay-per-use の package・Production の環境に置く(xurl の説明書に、これをしないと API が `client-forbidden` で断られることがあると書かれている)。
   - Client ID と Client Secret を表示する(チャットには貼らない)。
   - **未確認 8**: 新しいアプリを作れるか(数の制限)・本番と同じクレジットが使われるか・この設定の画面の文言。
3. **xurl を入れる**(ユーザー・ターミナル)
   - `brew install --cask xdevplatform/tap/xurl`
4. **確認専用のアプリを xurl に登録する**(ユーザー・ターミナル)
   - Client Secret をコピーした状態で: `xurl auth apps add imagetest --client-id <Client ID> --client-secret "$(pbpaste)"`
     (`$(pbpaste)` の形にすると、シェルの履歴には値が残らない。値は `~/.xurl/auth.yml` にだけ保存される)
   - 登録したらクリップボードを別の文字で上書きする。
5. **審査用の X テストアカウントで認可する**(ユーザー・ターミナルとブラウザ)
   - ブラウザで審査用の X テストアカウントにログインした状態で: `xurl auth oauth2 --app imagetest <審査用アカウントのユーザー名>`
   - 開いた X の認可画面で許可する。
   - 注意: xurl は `media` を含む広い範囲(DM の読み書きなども)をまとめて求める(xurl の `auth/auth.go` の `getOAuth2Scopes`)。テスト用のアカウントなので受け入れ、手順10で許可を取り消す。
   - 注意: 認可の途中で xurl が本人の情報を読む(`/2/users/me`。User: Read $0.010)可能性がある。→ 費用の内訳に出たら、それは今回の確認の対象外として分けて扱う。
6. **アップロードだけ行う**(ユーザー・ターミナル)
   - `xurl --app imagetest media upload --media-type image/png --category tweet_image "/Users/jime0083/Downloads/合格アプリ iPad用.png"`
   - 表示された media の id(数字)をメモする(秘密情報ではない)。
7. **アップロードの費用を見る**(ユーザー・console.x.com)
   - 数分おいて、手順1と同じ画面のスクショを撮る。アプリ imagetest の行・エンドポイントの内訳・残高の変化を見る。
8. **画像付きで投稿する**(ユーザー・ターミナル。手順6から24時間以内)
   - 本番と同じ文(URL なし)で投稿する: `xurl --app imagetest -X POST /2/tweets -d '{"text":"本日の最低目標学習時間を達成できませんでした\nまた明日から頑張ります\n勉強時間をフォロワーがチェック！\n勉強をサボれなくするアプリ\n#合格タイマー\n#今月1回目\n#累計1回目","media":{"media_ids":["<手順6の id>"]}}'`
   - 応答に投稿の id が出れば成功。
9. **投稿の費用を見る**(ユーザー・console.x.com)
   - 数分おいて、同じ画面のスクショを撮る。投稿が「Post: Create」($0.015)と「Post: Create (with URL)」($0.200)のどちらで数えられたかを見る。
   - **未確認 9**: コンソールがこの区分名で内訳を出すか。区分名が出ない場合は、残高の差(投稿の分)が $0.015 と $0.200 のどちらに近いかで判断する(本番の利用者の連携などで同じ時間に別の費用が出ることがあるので、アプリごとの内訳を優先する)。
10. **後片付け**(ユーザー)
    - X のアプリ(審査用アカウント)で、手順8の投稿を消す。
    - 審査用アカウントの X の設定の「連携しているアプリ」で、imagetest の許可を取り消す。
    - ターミナル: `xurl auth clear --all` と `xurl auth apps remove imagetest`。`~/.xurl/auth.yml` に何も残っていないことを確かめる(必要なら `~/.xurl` を消す)。xurl も要らなければ `brew uninstall --cask xurl`。
    - console.x.com で確認専用のアプリ imagetest を消す(Client Secret とトークンが使えなくなる)。
11. **結果を Claude に伝える**(ユーザー → Claude)
    - 手順1・7・9のスクショ(Client ID・Secret・トークンが写らないもの)。Claude が「アップロードの料金」「画像付き投稿の区分」をまとめ、requirements.md 497行の料金の行の更新案と、1日の費用の見込みを出す(2026-12-25 ユーザー決定で、この確認は 1.0.5 を本番に入れた後に行う)。

かかる見込みの費用(手順全体): 投稿1回 $0.015 か $0.200、アップロード(未確認。表にないので不明)、xurl の本人の情報の読み取り $0.010 程度。合わせて $0.25 前後の見込み(アップロードに料金がかかる場合はその分が増える)。

### 2-4. 秘密情報の扱い

- Client Secret は、ユーザーのクリップボードから `$(pbpaste)` でユーザーの Mac の `~/.xurl/auth.yml` にだけ入れる。チャット・リポジトリ・アプリ側・Functions のログには出さない。スクショにも写さない。
- トークンも `~/.xurl/auth.yml` にだけ入る(xurl が保存する)。手順10で消し、確認専用のアプリを消すことで、残っていても使えない状態にする。
- 本番のアプリ(gokakutimer)の Client Secret(`X_OAUTH_CLIENT_SECRET`)・本番の利用者のトークン(`xTokens`)には触れない。
- `xurl auth oauth2` のコマンドで秘密情報を引数に直接書かない(履歴に残るため)。

### 2-5. 手順の中の未確認の点(まとめ)

- 未確認 3: コンソールの費用の内訳のメニュー名・場所、書き込みの操作が1行ずつ出るか
- 未確認 8: 確認専用のアプリを作れるか・本番と同じクレジットを使うか・設定画面の文言
- 未確認 9: 内訳に「Post: Create」「Post: Create (with URL)」の区分名が出るか
- xurl のアップロードは分割の方法。1回で送る方法の料金は確かめない(入れるときも分割の方法で作る前提)
- 手順8の文の改行(`\n`)がそのまま投稿で改行になるか(JSON の書き方としては改行になる)。料金の確認には影響しない

---

## 3. 入れる場合の作業の見込み(完了条件 (3))

2026-12-25 ユーザー決定(requirements.md 12章 10-3): 画像付きの投稿を実装し、本番に入れたらすぐ効かせる(切り替えのスイッチは作らない。料金はその後に2章の手順で確かめる)。X 連携の許可に `media` を足す(新しい連携・再連携)。`media` の許可がない人は画像なしで投稿する。`media` の許可がない人には、ホームの上に「Xへの投稿に画像を付けるため、Xの連携をやり直してください」と「連携し直す」ボタンを、連携し直すまで毎回出す(閉じるボタンなし。ボタンは今の設定の X 再連携と同じ流れ)。1.0.5 に入れる。画像の権利は問題ない(4章)。

どれも sonnet で1回に収まる大きさに分ける。

### 3-1. 決まったこと(2026-12-25。requirements.md 12章 10-3 に記録済み)

着手前に決めることは残っていない。上の決定(すぐ効かせる・再連携の案内・1.0.5・画像の権利)に加えて、次の4つが決まった。

1. 画像の置き場所: Functions に同梱する。Cloud Storage は使わない(メインの決定)
2. 画像の形式: 今の PNG(約1.24MB。5MB 以内)のまま使う。JPEG にする・縮めることはしない(メインの決定)
3. 説明: X 連携の画面には説明を足さない。画像の添付と新しい許可(media)は、審査用のメモ(英文)にだけ書き足す(ユーザーの決定)
4. お知らせの出し分け: X 連携が切れている人には、今ある「X連携が切れています」だけを出し、画像のための再連携の案内は出さない。画像の案内は、連携はできていて画像の許可だけがない人に出す(ユーザーの決定)

### 3-2. 実装タスクの案

| 案 | 内容 | 主なファイル | セキュリティ確認 |
|---|---|---|---|
| 10-3b | requirements.md の更新(スコープの扱い・失敗時・ホームの再連携の案内・1.0.5。3-1 の決定を含む) | requirements.md・mokuhyo.txt(関係があれば) | - |
| 10-3c | 認可で `media` も求める。ただし**必須にはしない**(必須の検査をしている4か所 `tokenTransport.ts`・`tokenStore.ts`・`candidateStore.ts`・**`activeTokenStore.ts`**(`grantedScope()`)の `REQUIRED_SCOPES` は変えず(1-4節の6か所のうち、この4か所が必須の検査、残りの2か所が下の media を足す側)、認可の URL の scope(`authorizationFlow.ts` の `REQUIRED_SCOPE`)に `media` を足し、記録の許可リスト(`authorizationLogging.ts`)に `media` を足す)。今の利用者(media なし)の refresh・定期投稿のトークン読み出し(`activeTokenStore.ts`)が失敗しないことをテストで確かめる | `functions/src/xAuth/authorizationFlow.ts`・`authorizationLogging.ts` | 要 |
| 10-3d | 画像のアップロードの部品(分割: initialize/append/finalize。`media_type` は `image/png`、`media_category` は `tweet_image`。時間切れ・大きさの上限・応答の検査・秘密情報を出さない。`postTransport.ts` と同じ作り)。画像は今の PNG(`合格アプリ iPad用.png`)をそのまま Functions に同梱する(例: `functions/assets/` に英数字の名前で置く。Cloud Storage は使わない)。`firebase.json` の functions は `functions` フォルダごとデプロイされる(ignore は node_modules・テストなどだけ)ので同梱のファイルも載るが、`tsc` は PNG を `lib/` に写さないので、実行時の読み込みの道筋(`lib/functions/src/...` から見た位置)をテストで確かめる。読み込みに失敗したら画像なしで投稿する | `functions/src/xPosting/mediaTransport.ts`(新規)・同梱の画像・テスト | 要 |
| 10-3e | 投稿の流れにつなぐ: トークンを取ったあと、保存済みの scope に `media`(または `media.write`)があればアップロードし、成功したら media_id を付けて投稿。なし・失敗なら今の文だけで投稿。使用量の記録(`xUsage.ts`)にアップロードを足す。定期投稿のトークンは `activeTokenStore.ts` を通る(`postingSchedule.ts` 83行目)ので、ここで scope を見る・渡すときも、`activeTokenStore.ts` の必須の検査(`grantedScope()`)に `media` を足さない | `functions/src/xPosting/postingWorker.ts`・`postingSchedule.ts`・`xUsage.ts`(必要なら `functions/src/xAuth/activeTokenStore.ts` の読み出しの戻り値に scope を足す) | 要 |
| 10-3f | アプリが「media の許可がない」ことを知る口(2026-12-25 メイン決定): `users/{uid}` に、サーバーだけが書く項目 `xMediaGranted`(boolean)を足す。今ある `xLinked` と同じ扱い(サーバーが書き、アプリは読むだけ)。**値**: 保存した scope(空白区切り)に `media` または `media.write` があれば true、なければ false。**書く時点と場所(見込み)**: (1) 連携・再連携の確定: `functions/src/xAuth/candidateStore.ts` の確定の transaction(今 `xLinked: true` を書いている `userUpdatePatch`)で、`pending.scope` から決めて一緒に書く。(2) トークンの更新: `functions/src/xAuth/activeTokenStore.ts` の `saveRefresh` の transaction(`xTokens` に新しい `scope` を書くところ)で、`result.scope` から決めて `users/{uid}` にも書く(refresh でスコープは増えない見込みなので、普通は値が変わらない。変わらないときは書かない)。(3) 連携が切れたとき: 「X連携が切れています」(`relink_required`)のお知らせを書く `functions/src/xPosting/postingJobStore.ts` の transaction(`xNotice` を書くところ)で false にする。(4) 解除: アカウント削除は `users/{uid}` ごと消える(`functions/src/account/accountAction.ts`)ので、項目も消える。X 連携だけを解除する機能は今はない(連携先の変更は再連携=(1)で上書き)。**今の利用者**: 項目がない人は false と同じに扱う(今まで `media` を求めたことがないので、今の利用者は全員 media の許可がない)。書き足しの一括処理は行わない。**ルール**: `firestore.rules` の `users/{uid}` は create をアプリに許しておらず、update は `isValidUsersUpdate` のすべての枝が `changed.hasOnly([...])` の決まった項目の一覧(`activeGoalId`・`checkEnabled`・`xPostEnabled`・`achievementNoticeEnabled`・`judgementRevisions`)で判定しているので、`xMediaGranted` を変える書き込みは今のルールで拒否される(2026-12-25 確認。`xLinked` も同じ理由でアプリから書けない)。ルールは変えず、「アプリから `xMediaGranted` を書けない」ルールのテストを足す。**注意**: candidateStore の `userUpdatePatch` は `buildServerHistory`(`functions/src/dailyJudgement/serverHistory.ts`)を通るので、項目を足しても履歴の検査が通ることをテストで確かめる。**アプリ**: `src/features/billing/subscriptionRepository.ts` が `xLinked` を読むのと同じく、Firestore の `users/{uid}` を直接読む(10-3g で使う) | `functions/src/xAuth/candidateStore.ts`・`activeTokenStore.ts`・`functions/src/xPosting/postingJobStore.ts`・ルールのテスト | 要 |
| 10-3g | ホームのお知らせ: **出す条件**は「`xLinked` が true」かつ「`xMediaGranted` が true でない(項目なしを含む)」かつ「未読の『X連携が切れています』(`xNotice` の kind が `relink_required`・`readAt` が null)がない」。連携が切れている人には今の「X連携が切れています」だけを出し、画像の案内は出さない(3-1 の4)。条件に当たる人に、ホームの上に「Xへの投稿に画像を付けるため、Xの連携をやり直してください」と「連携し直す」ボタンを、連携し直すまで毎回出す(閉じるボタンなし)。ボタンは今の設定の X 再連携と同じ流れ。再連携が終わって media の許可がそろったら出さない。画面テスト(本物のつなぎ方。画像の案内だけが出る・連携切れのときは連携切れのお知らせだけが出る・再連携の後は出ない)・iPhone SE のスクショ | `src/app/(tabs)/home.tsx`・`src/features/home/`・X 再連携の画面への遷移 | 状況による |
| 10-3h | Emulator・モックでの通しの確認、審査用のメモ(英文。`docs/review/`)に画像の添付と新しい許可(media)の説明を書き足す(X 連携の画面には足さない)、1.0.5 としての提出、本番へのデプロイ(ユーザー承認)。デプロイ後、2章の手順で実際の料金を確かめる | `docs/review/` の審査用のメモ | - |

設計で気をつけること:
- 投稿の素材(`shared/missedStudyPost.ts` の `mediaIds: []`)は、トークンを取る前(仕事を作るとき)に保存される。media_id は本人のトークンでアップロードしないと取れないので、保存する素材には入れず、送る直前に取って渡す形にする(`postingJobState.ts` の保存の形を変えない方が安全)。
- 送る処理は、再試行が最大3回・5分おき(`postingJobState.ts`)。24時間の期限には十分収まる。再試行のたびにアップロードし直すか、1回目の media_id を使うかは 10-3e で決める(アップロードに料金がかかるなら使い回す方がよい)。
- 定期の処理は1分ごと・同時に1つ・最長30分(`postingSchedule.ts`)。1人あたりアップロードの時間が増えるので、未達成の人が多い日に30分に収まるかを見積もる。
- アップロードに失敗したとき(スコープ不足の 403 を含む)は、決まりどおり画像なしで投稿する。アップロードの失敗で投稿そのものを止めない。
- 1日の費用の見込み = 未達成で投稿する人数 × (投稿の単価 + アップロードの単価)。投稿が $0.200 の区分になると今の約13倍。requirements.md 534行の月3,000円の予算と比べる。

---

## 4. 画像の権利の確かめ方

画像は「女性の写真」と「アプリの画面」の合成。アプリの画面は自分たちで作ったものなので、確かめるのは**女性の写真**。

ユーザーが確かめること:

1. **写真の入手元を特定する**
   - このファイルは Figma から書き出したもの(ファイルの記録に `https://www.figma.com/`)。Figma のデザインの中で、その写真をどこから入れたかを確かめる(自分で撮った・人に撮ってもらった・素材サイト(Unsplash・Pexels・有料の素材サイトなど)・Figma のプラグイン・Figma Community のファイル・AI で作った、など)。
2. **入手元の利用規約(ライセンス)を読み、次をすべて満たすか確かめる**
   - 商用利用ができる(アプリの宣伝になる投稿)
   - SNS への投稿・広告や宣伝での利用ができる
   - **写っている人の同意(モデルリリース)がある**(人物が写る写真を宣伝に使うときに必要になることが多い)
   - **よくない印象の使い方の禁止に当たらない**か: 投稿の文は「最低目標を達成できませんでした」なので、写っている人がそうした人だと受け取られる使い方を禁止していないか(素材サイトの規約で "sensitive use" などとして禁止されていることがある)
   - 加工・合成をしてよい
   - クレジット(撮影者名など)の表記が要るか。要るなら投稿の文に入れられるか(文は決まっているので、要る素材は使いにくい)
   - **自分の X アカウントではなく、利用者それぞれの X アカウントから投稿される**使い方が許されるか(アプリの運営者がライセンスを持ち、他人のアカウントで公開される形)
3. **X の規約との関係を知っておく**
   - X の利用規約(https://x.com/en/tos)では、投稿した人は X に対して内容を使う広い権利(世界中・無償・再許諾つき)を与え、"You represent and warrant that you have, or have obtained, all rights, licenses, consents, permissions, power and/or authority necessary to grant the rights granted herein for any Content…"(必要な権利・同意をすべて持っていると保証する)とされている。素材のライセンスが、X にこの権利を与えることまで許しているかも確かめる点になる。
   - 投稿はアプリが利用者の代わりに行うので、利用者に権利の問題を負わせないよう、運営者として確実に使える素材だけを使う。
4. **はっきりしないとき**
   - 入手元が分からない・ライセンスに書かれていない場合は、その写真は使わない(自分で撮った写真・利用条件がはっきりした素材に差し替える)。素材サイトに問い合わせるか、専門家に相談する。

2026-12-25 ユーザー決定: 画像の権利は問題ない(requirements.md 12章 10-3)。この章は、ユーザーが確かめるときの観点として残す。

---

## 5. 未確認のことの一覧

| 番号 | 内容 | 確かめ方 |
|---|---|---|
| 1 | 画像のアップロードに料金がかかるか | 2章の手順 6・7 |
| 2 | 画像付きの投稿が $0.015 と $0.200 のどちらか | 2章の手順 8・9 |
| 3 | コンソールの費用の内訳の場所、書き込みが1行ずつ出るか | 2章の手順 1 でユーザーが画面を見る |
| 4 | アプリの権限の設定のままで `media` を求められるか | 2章の手順 2・5(確認専用のアプリで認可できれば分かる) |
| 5 | X が refresh でスコープを増やさないこと(X の資料での明記) | 決まり(RFC 6749)どおり増えない前提で作る。必要なら X に問い合わせる |
| 6 | 1回で送る方法と分割の方法で料金が違うか | 確かめない(分割の方法で作る前提) |
| 7 | `additional_owners` で media_id を他人と共有できるか・上限 | 使わない前提 |
| 8 | 確認専用のアプリを作れるか・同じクレジットか・設定画面の文言 | 2章の手順 2 |
| 9 | 内訳に料金の区分名が出るか | 2章の手順 9 |
| 10 | 写真を X の投稿に使ってよいか | 解決(2026-12-25 ユーザー決定: 問題ない) |

## 6. 出典(2026-12-25 確認)

- 料金: https://docs.x.com/x-api/getting-started/pricing
- 利用量と請求: https://docs.x.com/x-api/fundamentals/post-cap
- 開発者コンソール: https://docs.x.com/fundamentals/developer-portal
- 利用量の API: https://docs.x.com/x-api/usage/introduction 、https://docs.x.com/x-api/usage/get-usage-credits
- OAuth 2.0(スコープ・refresh token): https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code
- OAuth 2.0 の決まり(refresh でのスコープ): https://datatracker.ietf.org/doc/html/rfc6749#section-6
- 画像の上限・形式: https://docs.x.com/x-api/media/introduction 、https://docs.x.com/x-api/media/quickstart/best-practices
- 分割アップロード・期限・投稿の形: https://docs.x.com/x-api/media/quickstart/media-upload-chunked
- 1回で送るアップロード(スコープ・additional_owners): https://docs.x.com/x-api/media/upload-media
- 分割アップロードのスコープ: https://docs.x.com/x-api/media/initialize-media-upload 、https://docs.x.com/x-api/media/append-media-upload 、https://docs.x.com/x-api/media/finalize-media-upload
- 投稿の API: https://docs.x.com/x-api/posts/create-post
- xurl(X 公式のコマンドラインの道具): https://github.com/xdevplatform/xurl (README、`auth/auth.go` の `getOAuth2Scopes`)
- X の利用規約: https://x.com/en/tos
