/**
 * Phase 1-4 技術検証: ライブアクティビティ・ロック画面コントロール用の WidgetKit 拡張ターゲット。
 * @bacons/apple-targets が `npx expo prebuild` 時にこの設定から Xcode ターゲットを生成する
 * (ios/ は生成物なので、ここ(targets/widget)にある設定・Swift コードだけが正)
 *
 * @type {import('@bacons/apple-targets/app.plugin').ConfigFunction}
 */
module.exports = (config) => ({
  type: 'widget',
  name: 'StudyWidget',
  // 本体アプリ(17.0)と同じ最低 iOS バージョン。iOS 18 専用の機能(ControlWidget)は
  // Swift 側で @available(iOS 18.0, *) / if #available で分岐する
  deploymentTarget: '17.0',
  // UserNotifications: 5-3c-4。ロック画面コントロールで開始したときに「勉強中？」の通知を予約・
  // 取り消す(StudySyncCheckNotification。targets/_shared/StudySyncCore.swift)ために追加
  frameworks: ['SwiftUI', 'WidgetKit', 'ActivityKit', 'AppIntents', 'UserNotifications'],
  // 8-18 差し戻し1回目: app.json の ios.icon(1024x1024)をそのまま渡すと、ロック画面の
  // ライブアクティビティ(拡張プロセス側のメモリ制限)で描画されず単色のグレーの角丸四角に
  // なることをシミュレータで確認した(縮めた画像に差し替えたところ直った)。表示サイズ(40pt)に
  // 合わせて縮めた ./app-icon-widget.png(120x120。app-icon-v3.png から sips -Z 120 で生成した
  // ものをそのままコミットしたソースファイル。prebuild のたびに作り直す生成物ではない)を使う。
  // Assets.xcassets に appIcon という名前の imageset として生成され、Swift からは Image("appIcon") で使う
  images: {
    appIcon: './app-icon-widget.png',
  },
  entitlements: {
    'com.apple.security.application-groups':
      config.ios.entitlements['com.apple.security.application-groups'],
    'keychain-access-groups': config.ios.entitlements['keychain-access-groups'],
  },
});
