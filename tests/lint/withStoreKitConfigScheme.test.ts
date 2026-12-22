/**
 * @jest-environment node
 */
/**
 * 9-T1: plugins/withStoreKitConfig.js の applySchemeForBuildEnv(ファイル I/O を含まない
 * 純粋関数)が、APP_ENV=production の prebuild のときと開発ビルドの prebuild のときとで、
 * .xcscheme の LaunchAction(Run)を正しく組み立てることを確かめる。
 *
 * - 本番: buildConfiguration が "Release" になり、StoreKitConfigurationFileReference が無い(None 相当)
 * - 開発: 今まで通り buildConfiguration には触れず、StoreKitConfigurationFileReference を追記・更新する
 */
import { resolve } from 'node:path';

const PLUGIN_PATH = resolve(__dirname, '../../plugins/withStoreKitConfig');

type ApplySchemeForBuildEnv = (
  schemeContents: string,
  options: { isProduction: boolean; relativeIdentifier: string },
) => string;

// eslint-disable-next-line @typescript-eslint/no-require-imports
const withStoreKitConfigModule = require(PLUGIN_PATH) as {
  applySchemeForBuildEnv: ApplySchemeForBuildEnv;
};
const { applySchemeForBuildEnv } = withStoreKitConfigModule;

/** `npx expo prebuild --platform ios --clean`(APP_ENV なし)直後、どの config plugin も
 * 触れていない状態の gokaku.xcscheme の LaunchAction 周辺(2026-12-22、scratchpad での実際の
 * prebuild 結果から転記。TestAction にも buildConfiguration="Debug" があるのを含めて再現する) */
const RAW_SCHEME_WITHOUT_STOREKIT_REFERENCE = `<?xml version="1.0" encoding="UTF-8"?>
<Scheme
   LastUpgradeVersion = "1130"
   version = "1.3">
   <TestAction
      buildConfiguration = "Debug"
      selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB"
      selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB"
      shouldUseLaunchSchemeArgsEnv = "YES">
   </TestAction>
   <LaunchAction
      buildConfiguration = "Debug"
      selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB"
      selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB"
      launchStyle = "0"
      useCustomWorkingDirectory = "NO"
      ignoresPersistentStateOnLaunch = "NO"
      debugDocumentVersioning = "YES"
      debugServiceExtension = "internal"
      allowLocationSimulation = "YES">
      <BuildableProductRunnable
         runnableDebuggingMode = "0">
      </BuildableProductRunnable>
   </LaunchAction>
   <ProfileAction
      buildConfiguration = "Release"
      shouldUseLaunchSchemeArgsEnv = "YES">
   </ProfileAction>
   <ArchiveAction
      buildConfiguration = "Release"
      revealArchiveInOrganizer = "YES">
   </ArchiveAction>
</Scheme>
`;

const RELATIVE_IDENTIFIER = '../../../gokaku.storekit';

describe('applySchemeForBuildEnv', () => {
  it('開発(isProduction=false): StoreKitConfigurationFileReference を追記し、buildConfiguration には触れない', () => {
    const result = applySchemeForBuildEnv(RAW_SCHEME_WITHOUT_STOREKIT_REFERENCE, {
      isProduction: false,
      relativeIdentifier: RELATIVE_IDENTIFIER,
    });

    // LaunchAction の buildConfiguration は Debug のまま(今のまま)
    const launchActionMatch = result.match(/<LaunchAction\b[\s\S]*?<\/LaunchAction>/);
    expect(launchActionMatch).not.toBeNull();
    const launchActionBlock = launchActionMatch![0];
    expect(launchActionBlock).toMatch(/<LaunchAction\b[\s\S]*?buildConfiguration = "Debug"/);

    // StoreKitConfigurationFileReference が追記されている
    expect(launchActionBlock).toContain('<StoreKitConfigurationFileReference');
    expect(launchActionBlock).toContain(`identifier = "${RELATIVE_IDENTIFIER}"`);

    // TestAction・ArchiveAction 側の buildConfiguration は変更されない
    expect(result).toMatch(/<TestAction\b[\s\S]*?buildConfiguration = "Debug"/);
    expect(result).toMatch(/<ArchiveAction\b[\s\S]*?buildConfiguration = "Release"/);
  });

  it('開発(isProduction=false)を2回適用しても StoreKitConfigurationFileReference が重複せず、identifier だけ最新になる', () => {
    const once = applySchemeForBuildEnv(RAW_SCHEME_WITHOUT_STOREKIT_REFERENCE, {
      isProduction: false,
      relativeIdentifier: RELATIVE_IDENTIFIER,
    });
    const twice = applySchemeForBuildEnv(once, {
      isProduction: false,
      relativeIdentifier: '../other/gokaku.storekit',
    });

    const occurrences = twice.match(/<StoreKitConfigurationFileReference/g) ?? [];
    expect(occurrences).toHaveLength(1);
    expect(twice).toContain('identifier = "../other/gokaku.storekit"');
    expect(twice).not.toContain(`identifier = "${RELATIVE_IDENTIFIER}"`);
  });

  it('本番(isProduction=true): buildConfiguration が Release になり、StoreKitConfigurationFileReference は追加されない', () => {
    const result = applySchemeForBuildEnv(RAW_SCHEME_WITHOUT_STOREKIT_REFERENCE, {
      isProduction: true,
      relativeIdentifier: RELATIVE_IDENTIFIER,
    });

    const launchActionMatch = result.match(/<LaunchAction\b[\s\S]*?<\/LaunchAction>/);
    expect(launchActionMatch).not.toBeNull();
    const launchActionBlock = launchActionMatch![0];
    expect(launchActionBlock).toMatch(/<LaunchAction\b[\s\S]*?buildConfiguration = "Release"/);
    expect(launchActionBlock).not.toContain('StoreKitConfigurationFileReference');
    expect(result).not.toContain('StoreKitConfigurationFileReference');

    // TestAction(別の要素)の buildConfiguration="Debug" は変更されない
    expect(result).toMatch(/<TestAction\b[\s\S]*?buildConfiguration = "Debug"/);
    // ArchiveAction は今のまま Release
    expect(result).toMatch(/<ArchiveAction\b[\s\S]*?buildConfiguration = "Release"/);

    // 開発プレビルドが残した StoreKitConfigurationFileReference が無い状態と、見た目(改行・インデント)が一致する
    expect(result).toBe(RAW_SCHEME_WITHOUT_STOREKIT_REFERENCE.replace(
      '<LaunchAction\n      buildConfiguration = "Debug"',
      '<LaunchAction\n      buildConfiguration = "Release"',
    ));
  });

  it('本番(isProduction=true): すでに StoreKitConfigurationFileReference が追記された状態からも取り除ける(--clean を使わない場合への備え)', () => {
    const withDevReference = applySchemeForBuildEnv(RAW_SCHEME_WITHOUT_STOREKIT_REFERENCE, {
      isProduction: false,
      relativeIdentifier: RELATIVE_IDENTIFIER,
    });

    const result = applySchemeForBuildEnv(withDevReference, {
      isProduction: true,
      relativeIdentifier: RELATIVE_IDENTIFIER,
    });

    expect(result).not.toContain('StoreKitConfigurationFileReference');
    expect(result).toMatch(/<LaunchAction\b[\s\S]*?buildConfiguration = "Release"/);
  });
});
