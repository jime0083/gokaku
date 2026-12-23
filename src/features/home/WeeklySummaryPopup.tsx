import { useState } from 'react';
import { LayoutChangeEvent, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import LottieView from 'lottie-react-native';

import type { HoursMinutes, WeeklySummaryOk } from '@shared/index';
import { formatWithThousandsSeparator } from '@shared/index';

import { PrimaryButton } from '@/components/PrimaryButton';
import { fitAnimationSize } from '@/features/onboarding/animationLayout';
import {
  pickWeeklySummaryAnimation,
  type WeeklySummaryAnimation,
} from '@/features/home/weeklySummaryAnimations';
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

/** アニメーションの幅: ポップアップの中の幅(settingsPopupStyles の backdrop の padding・
 * content の paddingHorizontal を引いた幅)の約60%(requirements 11「見た目の修正」9-2d) */
const ANIMATION_WIDTH_RATIO = 0.6;
/** backdrop の padding(spacing.md、上下左右とも同じ値) */
const BACKDROP_PADDING = spacing.md * 2;
/** content の paddingHorizontal(spacing.md、左右とも同じ値) */
const CONTENT_HORIZONTAL_PADDING = spacing.md * 2;
/** popup の maxHeight('95%'。settingsPopupStyles.popup) */
const POPUP_MAX_HEIGHT_RATIO = 0.95;

function computeDesiredWeeklySummaryAnimationSize(
  natural: { width: number; height: number },
  innerWidth: number,
): { width: number; height: number } {
  const width = innerWidth * ANIMATION_WIDTH_RATIO;
  const height = (width * natural.height) / natural.width;
  return { width, height };
}

/**
 * 「先週のまとめ」ポップアップ(9-2b。requirements 11「9-2 の詳しい仕様」)。
 * ホームの上に重ねて表示し(Modal は使わない)、「閉じる」で消す。あとから見返す場所はなく、
 * グラフも出さない(2026-12-22 決定)。白基調・ブルーのデザイン(SettingsPopup と共通のスタイル)。
 *
 * 見た目の修正(9-2d。requirements 11「見た目の修正」2026-12-23 決定): 見出しは「先週の頑張り」。
 * 見出しのすぐ下に dog・bear・birds のどれか1つをランダムに選んだ Lottie を置く(表示している間は
 * 選び直さない。pickAnimation 引数でテストから差し替えられる)。大きさは iPhone SE 等の小さい画面で
 * 収まらないときに縮める必要があるため、見出し(title)と本文(content)の実際の高さを onLayout で
 * 測り、ポップアップの最大高さ(maxHeight 95%)からその分を引いた残りに収まるよう
 * fitAnimationSize(既存の animationLayout の純粋関数)で縦横比を保ったまま縮める。
 * 「先週の合計」の文字は今の150%、「最低勉強時間達成」「努力目標達成」は横並びの1つのまとまり
 * (9-3d で全休みの週に行ごと出し分けられるようにするため)。
 *
 * 9-3h: 分母(metMinDenominator)が0(先週の期間の日がすべて休み)のときは、この行を出さず、
 * 合計(と先々週との比較)だけを出す(requirements 11「9-3 の詳しい仕様」623行)。
 */
export function WeeklySummaryPopup({ summary, onClose, pickAnimation = pickWeeklySummaryAnimation }: {
  summary: WeeklySummaryOk;
  onClose: () => void;
  pickAnimation?: () => WeeklySummaryAnimation;
}) {
  const [animation] = useState(pickAnimation);
  const [titleHeight, setTitleHeight] = useState<number | null>(null);
  const [contentHeight, setContentHeight] = useState<number | null>(null);
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const innerWidth = screenWidth - BACKDROP_PADDING - CONTENT_HORIZONTAL_PADDING;
  const desiredSize = computeDesiredWeeklySummaryAnimationSize(animation.natural, innerWidth);
  const maxPopupHeight = screenHeight * POPUP_MAX_HEIGHT_RATIO - BACKDROP_PADDING;
  const availableForAnimation = titleHeight !== null && contentHeight !== null
    ? maxPopupHeight - titleHeight - contentHeight
    : null;
  const animationSize = fitAnimationSize(desiredSize, availableForAnimation);

  const handleTitleLayout = (event: LayoutChangeEvent) => {
    setTitleHeight(event.nativeEvent.layout.height);
  };
  const handleContentLayout = (event: LayoutChangeEvent) => {
    setContentHeight(event.nativeEvent.layout.height);
  };

  const comparison = comparisonText(summary);
  return (
    <View testID="weekly-summary-popup" style={settingsPopupStyles.backdrop}>
      <View style={settingsPopupStyles.popup} accessibilityViewIsModal>
        <Text style={settingsPopupStyles.title} onLayout={handleTitleLayout}>先週の頑張り</Text>
        <View style={styles.animationArea}>
          <LottieView
            testID="weekly-summary-animation"
            source={animation.source}
            autoPlay
            loop
            style={animationSize}
          />
        </View>
        <View style={settingsPopupStyles.content} onLayout={handleContentLayout}>
          <View style={styles.row}>
            <Text style={styles.label}>先週の合計</Text>
            <Text testID="weekly-summary-total" style={styles.totalValue}>
              {formatHoursMinutesDisplay(summary.total)}
            </Text>
          </View>
          {summary.metMinDenominator > 0 ? (
            <View testID="weekly-summary-achievements" style={styles.achievementsRow}>
              <View style={styles.achievementItem}>
                <Text style={styles.label}>最低勉強時間達成</Text>
                <Text testID="weekly-summary-met-min-days" style={styles.value}>
                  {`${summary.metMinDays}日/${summary.metMinDenominator}日`}
                </Text>
              </View>
              <View style={styles.achievementItem}>
                <Text style={styles.label}>努力目標達成</Text>
                <Text testID="weekly-summary-met-goal-days" style={styles.value}>
                  {`${summary.metGoalDays}日/${summary.metGoalDenominator}日`}
                </Text>
              </View>
            </View>
          ) : null}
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
  animationArea: { alignItems: 'center' },
  row: { gap: spacing.xs },
  achievementsRow: { flexDirection: 'row', gap: spacing.md },
  achievementItem: { flex: 1, gap: spacing.xs },
  label: { fontSize: 14, color: colors.textSecondary },
  value: { fontSize: 18, fontWeight: 'bold', color: colors.text },
  totalValue: { fontSize: 27, fontWeight: 'bold', color: colors.text },
  comparison: { fontSize: 16, color: colors.text },
});
