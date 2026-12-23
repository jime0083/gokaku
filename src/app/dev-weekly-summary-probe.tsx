import { useState } from 'react';
import { Button, StyleSheet, View } from 'react-native';
import * as StoreReview from 'expo-store-review';

import { WeeklySummaryPopup } from '@/features/home/WeeklySummaryPopup';
import type { WeeklySummaryOk } from '@shared/index';

/**
 * 9-2b 完了条件(2): iPhone SE で「先週のまとめ」ポップアップの見た目を確かめるための画面。
 * 実際の表示(ホームに登録・課金済みで到達し、先週分のデータがある状態)を dev-state(Maestro・
 * Firebase Emulator)で作るのは、課金・X連携・1週間分の判定データの作り込みが必要で重く、
 * dev-license-probe・dev-lockscreen-spike と同じ理由で、表示だけを単独で確かめられるように
 * この dev-* 画面を置く。タブ・ナビゲーションには含めない。本番ビルドでは空の画面にする
 *
 * 1.0.2 提出前の確認(2026-12-23): 「閉じる」を押すとポップアップが消え、home.tsx の
 * closeWeeklySummary・scheduleReviewRequest と同じく1秒後に StoreReview.requestReview を呼ぶ。
 * 本物は「初めて見せたときだけ」呼ぶが、この画面は __DEV__ 専用で何度でも見返せるよう、
 * 「もう一度出す」ボタンで繰り返し確かめられるようにする(毎回 requestReview を呼ぶ)
 */
const REVIEW_REQUEST_DELAY_MS = 1_000;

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
  const [visible, setVisible] = useState(true);

  if (!__DEV__) {
    return <View style={styles.container} />;
  }

  const handleClose = () => {
    setVisible(false);
    setTimeout(() => {
      void (async () => {
        try {
          const available = await StoreReview.isAvailableAsync();
          if (!available) return;
          await StoreReview.requestReview();
        } catch {
          // 確認用の画面なので失敗しても無視する(本物と同じく握りつぶす)
        }
      })();
    }, REVIEW_REQUEST_DELAY_MS);
  };

  if (!visible) {
    return (
      <View style={styles.container}>
        <Button title="もう一度出す" onPress={() => setVisible(true)} />
      </View>
    );
  }

  return <WeeklySummaryPopup summary={SAMPLE_SUMMARY} onClose={handleClose} />;
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center' },
});
