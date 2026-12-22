const fs = require('fs');
const path = require('path');

const { withDangerousMod } = require('expo/config-plugins');

/**
 * Phase 4-1a 技術検証: Xcode の StoreKit 設定ファイル(.storekit)を
 * CNG(Continuous Native Generation。ios/ は .gitignore 済みで `npx expo prebuild` ごとに作り直される)でも
 * 消えない形でシミュレータ実行用のスキームに結び付ける config plugin。
 *
 * 出典: StoreKit 設定ファイルをスキームに結び付ける仕組み自体は Xcode の機能(Product > Scheme > Edit Scheme >
 * Run > Options > StoreKit Configuration)。.xcscheme の XML 要素名 `StoreKitConfigurationFileReference`
 * (LaunchAction の子。identifier 属性に .storekit ファイルへの相対パス)は、
 * CocoaPods の xcodeproj gem(XcodeProj)がこの機能に対応した際の変更で確認した
 * (https://github.com/tuist/XcodeProj/pull/573 、CHANGELOG: https://cocoapods.org/pods/xcodeproj/changelog#7141)。
 *
 * 動作(開発ビルド。APP_ENV が "production" でないとき):
 * 1. config/gokaku.storekit(このリポジトリの正)を prebuild のたびに ios/<projectName>.storekit へコピーする
 * 2. ios/<projectName>.xcodeproj/xcshareddata/xcschemes/<projectName>.xcscheme の LaunchAction に
 *    StoreKitConfigurationFileReference が無ければ追記する(相対パスは Node の path.relative で都度計算する)
 *    LaunchAction の buildConfiguration はこのプラグインでは変更しない(Expo の既定テンプレートの
 *    "Debug" のまま。9-T 「道具で止まらない」2)
 *
 * 9-T1(2026-12-22): APP_ENV=production の prebuild のときは、同じ LaunchAction を次のように設定する
 * (docs/deploy/device-test.md の「3. Xcode でスキームの Run を Release にする」「6. アプリ内課金(IAP)を
 * Sandbox で試すときの注意」で、これまでユーザーが prebuild のたびに手で直していた2点):
 * - buildConfiguration を "Release" にする(本番の Firebase・NATIVE_SYNC_BASE_URL に切り替わる条件)
 * - StoreKitConfigurationFileReference を外す(None。Sandbox 環境で購入できるようにする)
 * この2つは同じ LaunchAction 要素の中の属性・子要素で、どちらも「スキームファイルを読んで書き換える」
 * という同じ処理の一部なので、新しいプラグインには分けず、このファイルの中で分岐させる
 * (別プラグインにすると、LaunchAction の位置を探す正規表現をもう一つの実装で重複して持つことになり、
 * 2つのプラグインの実行順序にも依存してしまうため)。ArchiveAction は元から "Release" 固定で、
 * このプラグインはそこには触れない。
 */

/** .xcscheme の LaunchAction 開始タグ全体(属性を含む)。TestAction にも buildConfiguration 属性があるため、
 * 置換対象をこのタグの中だけに絞るために使う */
const LAUNCH_ACTION_OPEN_TAG_REGEX = /<LaunchAction\b[\s\S]*?>/;
/** LaunchAction の子要素として追記された StoreKitConfigurationFileReference 一式
 * (直前の改行・インデントを含めて取り除くことで、追記していない状態と同じ見た目に戻す) */
const STOREKIT_CONFIGURATION_FILE_REFERENCE_BLOCK_REGEX =
  /\n\s*<StoreKitConfigurationFileReference[\s\S]*?<\/StoreKitConfigurationFileReference>/;

function isProductionAppEnv() {
  return process.env.APP_ENV === 'production';
}

function setLaunchActionBuildConfiguration(schemeContents, buildConfigurationName) {
  const match = schemeContents.match(LAUNCH_ACTION_OPEN_TAG_REGEX);
  if (!match) {
    throw new Error('[withStoreKitConfig] LaunchAction が見つかりません');
  }
  const updatedOpenTag = match[0].replace(
    /buildConfiguration\s*=\s*"[^"]*"/,
    `buildConfiguration = "${buildConfigurationName}"`
  );
  return (
    schemeContents.slice(0, match.index) +
    updatedOpenTag +
    schemeContents.slice(match.index + match[0].length)
  );
}

function removeStoreKitConfigurationFileReference(schemeContents) {
  return schemeContents.replace(STOREKIT_CONFIGURATION_FILE_REFERENCE_BLOCK_REGEX, '');
}

function upsertStoreKitConfigurationFileReference(schemeContents, relativeIdentifier) {
  if (schemeContents.includes('StoreKitConfigurationFileReference')) {
    // 既に追記済み(同じ prebuild 内の再実行等)。identifier だけ最新のパスに揃える
    return schemeContents.replace(
      /<StoreKitConfigurationFileReference\s+identifier\s*=\s*"[^"]*">/,
      `<StoreKitConfigurationFileReference\n      identifier = "${relativeIdentifier}">`
    );
  }
  const launchActionCloseTag = '</LaunchAction>';
  const insertion =
    `      <StoreKitConfigurationFileReference\n` +
    `         identifier = "${relativeIdentifier}">\n` +
    `      </StoreKitConfigurationFileReference>\n` +
    `   ${launchActionCloseTag}`;
  if (!schemeContents.includes(`   ${launchActionCloseTag}`)) {
    throw new Error('[withStoreKitConfig] LaunchAction が見つかりません');
  }
  return schemeContents.replace(`   ${launchActionCloseTag}`, insertion);
}

/**
 * .xcscheme の中身(文字列)を、本番/開発それぞれの望ましい形に組み立てる純粋関数。
 * ファイル I/O を含まないため、Jest から直接テストできる(9-T1 完了条件(1))。
 *
 * - isProduction = true: LaunchAction の buildConfiguration を "Release" にし、
 *   StoreKitConfigurationFileReference があれば取り除く(None 相当)
 * - isProduction = false: 従来どおり StoreKitConfigurationFileReference を追記・更新する
 *   (buildConfiguration には触れない。今のまま)
 */
function applySchemeForBuildEnv(schemeContents, { isProduction, relativeIdentifier }) {
  if (isProduction) {
    return removeStoreKitConfigurationFileReference(
      setLaunchActionBuildConfiguration(schemeContents, 'Release')
    );
  }
  return upsertStoreKitConfigurationFileReference(schemeContents, relativeIdentifier);
}

const withStoreKitConfig = (config) => {
  return withDangerousMod(config, [
    'ios',
    (config) => {
      const projectRoot = config.modRequest.projectRoot;
      const platformProjectRoot = config.modRequest.platformProjectRoot;
      const projectName = config.modRequest.projectName;

      if (!projectName) {
        // prebuild の projectName が取れない場合は何もしない(通常は発生しない)
        return config;
      }

      const sourceStoreKitFile = path.join(projectRoot, 'config', 'gokaku.storekit');
      if (!fs.existsSync(sourceStoreKitFile)) {
        throw new Error(
          `[withStoreKitConfig] ${sourceStoreKitFile} が見つかりません(4-1a で作成した StoreKit 設定ファイル)`
        );
      }

      const destStoreKitFile = path.join(platformProjectRoot, `${projectName}.storekit`);
      fs.copyFileSync(sourceStoreKitFile, destStoreKitFile);

      const schemePath = path.join(
        platformProjectRoot,
        `${projectName}.xcodeproj`,
        'xcshareddata',
        'xcschemes',
        `${projectName}.xcscheme`
      );
      if (!fs.existsSync(schemePath)) {
        // スキーム名がプロジェクト名と異なる構成になった場合は、ここで気づけるようにエラーにする
        throw new Error(`[withStoreKitConfig] スキームファイルが見つかりません: ${schemePath}`);
      }

      const relativeIdentifier = path.relative(path.dirname(schemePath), destStoreKitFile);
      const schemeContents = fs.readFileSync(schemePath, 'utf8');
      const updatedSchemeContents = applySchemeForBuildEnv(schemeContents, {
        isProduction: isProductionAppEnv(),
        relativeIdentifier,
      });

      fs.writeFileSync(schemePath, updatedSchemeContents);

      return config;
    },
  ]);
};

module.exports = withStoreKitConfig;
// 9-T1: ファイル I/O を伴わない組み立て部分だけをテストから呼べるようにする
module.exports.applySchemeForBuildEnv = applySchemeForBuildEnv;
