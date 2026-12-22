import { StyleSheet, Text, View } from 'react-native';

import type { HoursMinutes, WeeklySummaryOk } from '@shared/index';
import { formatWithThousandsSeparator } from '@shared/index';

import { PrimaryButton } from '@/components/PrimaryButton';
import { settingsPopupStyles } from '@/features/settings/SettingsPopup';
import { colors } from '@/theme/colors';
import { spacing } from '@/theme/spacing';

/** 分 → 「○時間○分」(時間は3桁区切り。requirements 4-6, mokuhyo.txt「5」。home.tsx と同じ表示) */
function formatHoursMinutesDisplay({ hours, minutes }: HoursMinutes): string {
  return `${formatWithThousandsSeparator(hours)}時間${minutes}分`;
}

/** 先々週との比較の文言。比較がないときは null(出さない。requirements 11「9-2 の詳しい仕様」) */
function comparisonText(summary: WeeklySummaryOk): string | null {
  const { comparison } = summary;
  switch (comparison.status) {
    case 'no_comparison':
      return null;
    case 'same':
      return '先々週と同じでした';
    case 'increased':
      return `先々週より${formatHoursMinutesDisplay(comparison.diff)}増えました`;
    case 'decreased':
      return `先々週より${formatHoursMinutesDisplay(comparison.diff)}減りました`;
  }
}

/**
 * 「先週のまとめ」ポップアップ(9-2b。requirements 11「9-2 の詳しい仕様」)。
 * ホームの上に重ねて表示し(Modal は使わない)、「閉じる」で消す。あとから見返す場所はなく、
 * グラフも出さない(2026-12-22 決定)。白基調・ブルーのデザイン(SettingsPopup と共通のスタイル)。
 */
export function WeeklySummaryPopup({ summary, onClose }: {
  summary: WeeklySummaryOk;
  onClose: () => void;
}) {
  const comparison = comparisonText(summary);
  return (
    <View testID="weekly-summary-popup" style={settingsPopupStyles.backdrop}>
      <View style={settingsPopupStyles.popup} accessibilityViewIsModal>
        <Text style={settingsPopupStyles.title}>先週のまとめ</Text>
        <View style={settingsPopupStyles.content}>
          <View style={styles.row}>
            <Text style={styles.label}>先週の合計</Text>
            <Text testID="weekly-summary-total" style={styles.value}>
              {formatHoursMinutesDisplay(summary.total)}
            </Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>最低勉強時間に届いた日数</Text>
            <Text testID="weekly-summary-met-min-days" style={styles.value}>
              {`${summary.metMinDays}日/${summary.metMinDenominator}日`}
            </Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>努力目標に届いた日数</Text>
            <Text testID="weekly-summary-met-goal-days" style={styles.value}>
              {`${summary.metGoalDays}日/${summary.metGoalDenominator}日`}
            </Text>
          </View>
          {comparison ? (
            <Text testID="weekly-summary-comparison" style={styles.comparison}>{comparison}</Text>
          ) : null}
          <PrimaryButton title="閉じる" testID="weekly-summary-close" onPress={onClose} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { gap: spacing.xs },
  label: { fontSize: 14, color: colors.textSecondary },
  value: { fontSize: 18, fontWeight: 'bold', color: colors.text },
  comparison: { fontSize: 16, color: colors.text },
});
