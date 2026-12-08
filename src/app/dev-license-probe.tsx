import { StyleSheet, View } from 'react-native';

import { GoogleSansLicenseOverlay } from '@/features/settings/SettingsPopup';

/**
 * 3-11h 完了条件(3): 「ライセンス」の重ね表示(Google Sans の OFL 全文)が
 * iPhone SE で読める(スクロールできる)ことをスクショで確認するための画面。
 *
 * 「ライセンス」は設定とリンク(ログイン後の Home タブからしか開けない)の中にあり、
 * Google/Apple のログインは Maestro は元より自動操作できないため(.maestro/flows/onboarding_exam_route.yaml
 * の該当コメントのとおり)、表示だけを単独で確かめられるようにこの dev-* 画面を置く
 * (dev-design-tokens・dev-lockscreen-spike と同じパターン)。
 * タブ・ナビゲーションには含めない。本番ビルドでは空の画面にする
 */
export default function DevLicenseProbeScreen() {
  if (!__DEV__) {
    return <View style={styles.container} />;
  }
  return <GoogleSansLicenseOverlay onClose={() => {}} />;
}

const styles = StyleSheet.create({
  container: { flex: 1 },
});
