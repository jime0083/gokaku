# App Store Connect 入力項目チェックリスト(下書き・タスク8-4)

作成日: 2026-12-11
対象: App Store Connect の「App情報」「App のプライバシー」に入力する項目の案。
公開前にユーザーが確認してOKを出す。公開作業自体はmanual-work W10。

下書き作成時点では、プライバシーポリシー本文(legal-pages/gokaku/privacy-policy.html、8-1a)は
別の担当が作成中で参照していなかった。下の「App のプライバシー」の回答案は、
requirements.md のデータモデル(5章)とアプリ・Functionsのコード(下記「確認した根拠」)を
自分で読んで作ったもので、legal-pages/の内容とは独立に確かめたもの。
2026-12-11のレビューで、コミット済みの privacy-policy.html との照合を行った(下記「未確認・
判断が必要な点」4)。

## URL
- サポートURL: https://jime0083.github.io/okiroya-support/gokaku/contact.html
- プライバシーポリシーURL: https://jime0083.github.io/okiroya-support/gokaku/privacy-policy.html
- (注)これらのページはまだ公開されていない(8-1aで作成中、manual-work の手順でユーザーが
  GitHub Pagesに配置する)。App Store Connectへの入力・提出は、ページが実際に開けるように
  なってから行うこと

## カテゴリ(案)
- プライマリ: 教育(Education) — 受験・資格試験の勉強時間を記録・管理する用途が中心のため
- セカンダリ(任意): 仕事効率化(Productivity) — タイマーで時間を計測し目標を管理する側面
- 最終判断はユーザー(どちらを主カテゴリにするかで検索結果への出方が変わるため)

## 年齢制限の質問への回答案
Apple の年齢制限の質問(Age Rating)の項目と、現時点のコード・仕様から判断した回答案。
質問文そのものはApp Store Connectの入力画面で確認すること(本セッションではWebページを
直接確認できていないため、質問の正確な現在の文言・選択肢は「未確認」。下の回答案は
項目の内容から判断した推測)。

| 項目(推測される質問内容) | 回答案 | 根拠 |
|------|------|------|
| 暴力的な表現(漫画的/リアル) | なし | アプリに該当する要素がない |
| 性的表現・ヌード | なし | 同上 |
| 粗暴な言葉・ユーモア | なし | 投稿文(3-3)は固定文言で、ユーザーの自由な文章はXに送らない |
| 飲酒・たばこ・薬物 | なし | 同上 |
| 成人向け・刺激的なテーマ | なし | 同上 |
| ホラー・恐怖表現 | なし | 同上 |
| ギャンブル(模擬) | なし | 同上 |
| コンテスト | なし | 同上 |
| 医療・治療に関する情報 | なし | 同上 |
| 制限のないWebアクセス(Unrestricted Web Access) | いいえ | アプリ内のリンクはSafari(利用規約・プライバシーポリシー・お問い合わせ、requirements 4-7)とXログインの認証ブラウザ(ASWebAuthenticationSession、特定ドメインのみ)に限られ、自由なブラウジング機能はない |
| ユーザー生成コンテンツ(UGC)を含むか | いいえ(アプリ内で他ユーザーに公開する機能はない) | 目標の大学名・資格名の自由入力(50文字以内)は本人のFirestoreにのみ保存され、他ユーザーには見えない。Xへの投稿文は固定テンプレート+数字(N・M)で、ユーザーの自由な文章ではない(requirements 3-3) |

想定される結果: 4+(年齢制限の対象となる要素がない)。最終的な等級はApp Store Connectの
質問に回答した結果で決まるため、この表は参考情報。

## App のプライバシー(データの収集)回答案

確認した根拠(コード):
- src/features/account/googleSignIn.ts: Googleログインは `{ uid, email }` のみを返す(氏名・写真は保存しない)
- requirements.md 5(データモデル): `users/{uid}` に email は保存しない(Firebase Authのみが保持)。
  `users/{uid}/goals/{goalId}` に university・certOtherName(自由入力)を保存
- functions/src/xAuth/candidateStore.ts・profileTransport.ts(2026-12-11 レビューで再確認): 長期的に
  `users/{uid}` に保存するのは `xUsername` のみ(requirements 5のテーブルにも xUsername のみ記載)。
  `profileImageUrl` は profileTransport.ts が X API(`GET /2/users/me?user.fields=profile_image_url`)
  から取得し、candidateStore.ts の `attachProfile` が連携確定前の間だけ `xTokens/{uid}.pendingLink.profile`
  にサーバー側で書き込む(連携確認画面でアイコンを表示するため)。`confirm`(連携確定)または
  `discard`(取消)の時点で `pendingLink` ごと削除され、`users/{uid}` にも長期保持する `confirmedLink`
  にも引き継がれない。つまり「表示するだけで一切保存しない」のではなく、「確定前の短い間だけ
  サーバー(Firestore)に一時保存し、確定・取消で消える」が正確な動き
- requirements.md 6: X API の権限は `tweet.read tweet.write users.read offline.access`。
  「ユーザーのメールアドレスは求めない」と明記
- requirements.md 3-4: サブスクリプションの状態(status・productId・expiresAt・originalTransactionId)は
  サーバーの `users/{uid}.subscription` に保存。カード情報自体はAppleが処理し、このアプリは扱わない
- package.json・app.json を確認: Firebase Analytics・Crashlytics・広告SDK・トラッキング用のSDKは
  含まれていない(@react-native-firebase は app/auth/firestore/functionsのみ)。`NSUserTrackingUsageDescription`
  もapp.jsonに設定していない → トラッキングなし

回答案(Apple の「App のプライバシー」のデータ種類に合わせた分類):

| データの種類 | 収集するか | 利用者に紐づく(Linked to the user) | 用途 | 備考 |
|------|------|------|------|------|
| 連絡先情報 > メールアドレス | 収集する | はい | App の機能(本人確認・ログイン) | Google/Appleログインで取得。Firebase Authのみに保持、Firestoreには保存しない |
| 識別子 > ユーザーID | 収集する | はい | App の機能 | Firebase AuthのUID、XのユーザーID・ユーザー名(xUsername) |
| その他のデータ > その他のユーザーコンテンツ | 収集する | はい | App の機能 | 目標の数値・大学名/資格名の自由入力・勉強時間の記録(sessions)。本人のみが見られ、他ユーザーには公開しない |
| 購入 > 購入履歴 | 収集する | はい | App の機能 | サブスクリプションの状態(status・productId・expiresAt・originalTransactionId)をサーバーで保持。カード情報自体は扱わない |
| 連絡先情報 > 名前・電話番号・住所など | 収集しない | — | — | 取得していない |
| 位置情報 | 収集しない | — | — | 取得していない |
| 健康・フィットネス | 収集しない | — | — | 取得していない |
| 連絡先(アドレス帳) | 収集しない | — | — | 取得していない |
| 写真・動画 | 収集しない | — | — | X のプロフィール画像そのもの(画素データ)は取得していない。取得するのは画像のURL(文字列)のみで、画像ファイル自体はこのアプリのサーバーを経由しない。URLの扱いは下記「未確認」参照 |
| 閲覧履歴・検索履歴 | 収集しない | — | — | 取得していない |
| 使用状況データ(広告・分析目的) | 収集しない | — | — | Firebase Analytics等の分析SDKは組み込んでいない |
| 診断情報(クラッシュ・パフォーマンス) | 収集しない | — | — | Crashlytics等は組み込んでいない |
| トラッキングに使うか | 使わない | — | — | 他社アプリ・サイトをまたいだ追跡(IDFA等)は行っていない |

## 未確認・判断が必要な点

1. **デバイストークン(deviceTokens)の扱い**: ロック画面からの操作に使う、サーバーが発行する
   ランダムなトークンのハッシュ(requirements.md 5)。実機の識別子(IDFA/IDFV)ではなく、
   ログイン中のアカウントに1つ発行される技術的な値なので、上の表では「識別子 > ユーザーID」に
   含めて別項目を立てていない。Appleの「デバイスID」の定義に当たるかどうかは、
   App Store Connectの入力画面の説明文を見て最終判断することを推奨(本セッションでは
   公式の定義文を直接確認できていないため)
2. **購入履歴の開示が必須かどうか**: Appleは「StoreKitのAPIが自動的に提供する範囲の情報しか
   扱わない場合は購入履歴の開示が不要」という扱いをする場合があると認識しているが、
   このアプリはサーバー側で契約状態(status・expiresAt等)を保存して独自に管理しているため、
   本チェックリストでは安全側に倒して「収集する」とした。この判断の前提(Appleの正確な線引き)は
   本セッションでは確認できていない(未確認)
3. 年齢制限・App のプライバシーの質問文そのものは、入力時にApp Store Connectの画面を見て
   実際の選択肢と照合すること。本ファイルの表は質問内容の推測に基づく回答案
4. legal-pages/gokaku/privacy-policy.html(8-1a。コミット済み)との照合結果(2026-12-11 レビューで実施):
   同ページの 3-(3) は「連携したXアカウントのユーザーID・ユーザー名・プロフィール画像のURLを
   取得します」と記載している。上の表・根拠はこれと矛盾しない(privacy-policy.htmlも長期保存を
   主張しておらず、「取得」という表現のみ)。それ以外の項目(メール・目標・勉強記録・購入履歴・
   デバイストークン)もprivacy-policy.htmlの1〜5の記載と食い違いは見つからなかった
5. **(決定 2026-12-11 ユーザー: 申告しない。確定前の一時的な保存で、確定・取り消しで消えるため)profileImageUrl(Xのプロフィール画像URL)をAppのプライバシー表で独立した行として
   「収集する」に含めるか**: 上の根拠で確認したとおり、profileImageUrlはX連携の確定前の間だけ
   `xTokens/{uid}.pendingLink.profile` にサーバー側で一時保存され、確定・取消で消える。
   購入履歴の項目(上記2)と同じ考え方(Appleの正確な線引きが本セッションで確認できていないため
   安全側に倒す)を適用するなら、短期間でも識別子に紐づけてサーバーに書き込んでいる以上、
   このURLも表に「収集する」行を追加すべき可能性がある。一方で画像ファイル自体(画素データ)は
   扱っておらずURL文字列のみであること、確定・取消で確実に削除されることを理由に「収集しない」
   (または注記付きの除外)で構わないという判断もありうる。どちらにするかはユーザー判断
