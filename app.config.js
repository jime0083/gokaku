const fs = require('fs');
const path = require('path');

/**
 * 3-5b-3: 本番のビルドで本番の Firebase(本番の GoogleService-Info.plist)を使うための動的設定。
 *
 * app.json(静的な設定。開発ビルド=Emulator 用の値のまま)はそのまま使い、app.config.js は
 * 環境変数 APP_ENV=production のときだけ ios.googleServicesFile を本番の plist に差し替える。
 * app.json と app.config.js を併用し、app.config.js がエクスポートする関数の第一引数
 * (config)に app.json から読み込んだ設定が渡ってくる仕組みは Expo 公式の「Dynamic configuration
 * with app.config.js or app.config.ts」に記載の方法
 * (https://docs.expo.dev/workflow/configuration/#dynamic-configuration-with-appconfigjs-or-appconfigts)。
 *
 * APP_ENV はこのファイル(Node で動く expo config / expo prebuild / expo run:ios 実行時)でだけ読み、
 * EXPO_PUBLIC_ 接頭辞を付けていないため JS バンドルには入らない(値そのものも秘密情報ではない)
 * (https://docs.expo.dev/guides/environment-variables/)。
 *
 * このプロジェクトは EAS Build を使わずローカルの Xcode ビルド/Archive で本番を作るため、
 * 本番ビルドは `APP_ENV=production npx expo run:ios --configuration Release`
 * (または Xcode で Archive する前に `APP_ENV=production npx expo prebuild`)で行う。
 *
 * 本番の GoogleService-Info.plist(リポジトリ直下。.gitignore で除外済み。中身は秘密情報として
 * ログ・コミットしない)が無い状態で APP_ENV=production を指定した場合は、Emulator 用の設定に
 * 黙って落ちず、ここで明確なエラーにする。
 */
module.exports = ({ config }) => {
  if (process.env.APP_ENV !== 'production') {
    // 開発ビルド: app.json の Emulator 用の設定のまま変更しない
    return config;
  }

  const productionGoogleServicesFilePath = path.join(__dirname, 'GoogleService-Info.plist');
  if (!fs.existsSync(productionGoogleServicesFilePath)) {
    throw new Error(
      '[app.config.js] APP_ENV=production が指定されましたが、本番用の ' +
        `GoogleService-Info.plist(${productionGoogleServicesFilePath})が見つかりません。` +
        'manual-work.txt W13 の手順でリポジトリ直下に配置してください。',
    );
  }

  return {
    ...config,
    ios: {
      ...config.ios,
      googleServicesFile: './GoogleService-Info.plist',
    },
  };
};
