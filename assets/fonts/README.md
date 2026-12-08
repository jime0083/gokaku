# assets/fonts/GoogleSans-Medium-latin.ttf

Google のボタン(`src/components/GoogleSignInButton.tsx`)の文字「Google」に使う書体(3-11g。
requirements.md 4-1 の 2026-12-08 決定、3-11f の調査結果に基づく)。

## 入手元

- Google Fonts のダウンロード API で取得: `https://fonts.google.com/download/list?family=Google%20Sans`
  (2026-12-08 取得)。`fileRefs` に実ファイルの URL があり、static ウェイトの
  `static/GoogleSans-Medium.ttf`(gstatic.com)を実際にダウンロードした。元ファイルは
  2,113,896 byte(関連ファミリの Arabic/Cyrillic/Devanagari/Hebrew など計 27 subset の字形を含むため大きい。
  日本語の字形は元から含まれていない)。
- 公式のブランドガイドライン(https://developers.google.com/identity/branding-guidelines、2026-12-08 取得)
  の「Font」の章で「The button font is Google Sans Medium. To install, first download the
  Google Sans font...」と、Google Fonts からの入手そのものを案内している。
- ライセンス: SIL Open Font License, Version 1.1。同梱の `OFL.txt` は
  GitHub の google/fonts リポジトリ(https://raw.githubusercontent.com/google/fonts/main/ofl/googlesans/OFL.txt)
  の内容と完全一致(1行目の `Copyright 2025 The Google Sans Project Authors
  (https://github.com/googlefonts/googlesans)` と空行を含む)。Reserved Font Name の明示的な宣言行はない。
  OFL 1.1 はフォント単体を商品として売ることを禁止するのみで、アプリに同梱して配布すること・
  字形を削った改変(サブセット化)は禁止していない(3-11f で確認)。
  (2026-12-09 追記: 3-11g で置いた `OFL.txt` は著作権の表示の1行と空行が欠落し、末尾に余分な空行が
  1つあった。problem P-207 として記録し、3-11h で google/fonts の原本と完全一致する内容に差し替えた)

## 絞り方(サブセット化)

元の `GoogleSans-Medium.ttf`(2.1MB)は、ボタンの英字「Google」の表示に対して不要な文字(日本語以外の
多言語の字形)を多く含むため、アプリに同梱するファイルはラテン文字(ASCII の表示可能文字)だけに絞った。

- 絞る範囲: `U+0020`–`U+007E`(半角スペース・数字・記号・大文字小文字の英字。Unicode の Basic Latin の
  表示可能な範囲全体)。ボタンの文字は「Google」(大文字 G、小文字 o・o・g・l・e)のみで足りるが、
  今後ボタンの文言や他の英数字表示にこの書体を使う可能性を考え、表示可能な ASCII 全体を目安にして絞った。
  日本語(「でログイン」)は元から字形がなく、iOS の標準の書体へ自動でフォールバックする。
- 使ったコマンド(fontTools の `pyftsubset`。Python 仮想環境に `fonttools` をインストールして実行):

  ```sh
  pyftsubset GoogleSans-Medium.ttf \
    --unicodes="U+0020-007E" \
    --name-IDs='*' \
    --layout-features='*' \
    --output-file=GoogleSans-Medium-latin.ttf
  ```

- 結果: 51,808 byte(≈51KB)。`name` テーブルの family 名(nameID 1/4/16)は `Google Sans Medium` の
  まま変わらず、`fontFamily: 'Google Sans Medium'` として React Native から参照できる。

## ファイル一覧

| ファイル | 内容 |
|----------|------|
| `GoogleSans-Medium-latin.ttf` | 上記のとおり U+0020–007E に絞った Google Sans Medium(アプリに同梱) |
| `OFL.txt` | SIL Open Font License, Version 1.1 の全文と著作権の表示(google/fonts の原本と完全一致。3-11h で設定画面の「ライセンス」から全文を表示する) |
