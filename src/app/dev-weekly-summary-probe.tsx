import { StyleSheet, View } from 'react-native';

import { WeeklySummaryPopup } from '@/features/home/WeeklySummaryPopup';
import type { WeeklySummaryOk } from '@shared/index';

/**
 * 9-2b 完了条件(2): iPhone SE で「先週のまとめ」ポップアップの見た目を確かめるための画面。
 * 実際の表示(ホームに登録・課金済みで到達し、先週分のデータがある状態)を dev-state(Maestro・
 * Firebase Emulator)で作るのは、課金・X連携・1週間分の判定データの作り込みが必要で重く、
 * dev-license-probe・dev-lockscreen-spike と同じ理由で、表示だけを単独で確かめられるように
 * この dev-* 画面を置く。タブ・ナビゲーションには含めない。本番ビルドでは空の画面にする
 */
const SAMPLE_SUMMARY: WeeklySummaryOk = {
  status: 'ok',
  weekStart: '2026-12-08',
  weekEnd: '2026-12-14',
  totalMinutes: 920,
  total: { hours: 15, minutes: 20 },
  metMinDays: 5,
  metMinDenominator: 7,
  metGoalDays: 3,
  metGoalDenominator: 7,
  comparison: { status: 'increased', diffMinutes: 90, diff: { hours: 1, minutes: 30 } },
  excludedSessions: [],
};

export default function DevWeeklySummaryProbeScreen() {
  if (!__DEV__) {
    return <View style={styles.container} />;
  }
  return <WeeklySummaryPopup summary={SAMPLE_SUMMARY} onClose={() => {}} />;
}

const styles = StyleSheet.create({
  container: { flex: 1 },
});
