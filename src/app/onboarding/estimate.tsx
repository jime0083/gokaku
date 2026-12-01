import { calculateExamEstimatedHours, formatWithThousandsSeparator } from '@shared/index';
import { useRouter } from 'expo-router';
import { StyleSheet, Text } from 'react-native';

import { Card } from '@/components/Card';
import { StepScreen } from '@/components/StepScreen';
import { useOnboardingDraft } from '@/features/onboarding/OnboardingDraftContext';
import { resolveOnboardingBackRoute } from '@/features/onboarding/navigation';
import type { OnboardingDraft } from '@/features/onboarding/types';
import { colors } from '@/theme/colors';
import { spacing } from '@/theme/spacing';
import { typography } from '@/theme/typography';

/** 入力中の偏差値・科目数から概算を求める(計算は shared の calculateExamEstimatedHours) */
function estimateFromDraft(draft: OnboardingDraft) {
  return calculateExamEstimatedHours({
    currentDeviation: Number(draft.currentDeviationText),
    targetDeviation: Number(draft.targetDeviationText),
    subjectCount: draft.subjectCount,
  });
}

/**
 * オンボーディング 4歩目(受験ルート): 必要勉強時間の概算の提示(requirements 4-2, mokuhyo.txt 2)。
 * 目標偏差値 ≤ 現在の偏差値の場合は「現在の偏差値で目標に届いています」を表示し、概算は出さない。
 *
 * 目標勉強時間の自動入れ直し(戻って偏差値・科目数を変えた場合、書き換えていなければ新しい上限に
 * 置き換える。requirements 4-2 の 5)は、この画面の表示とは関係なく、偏差値・科目数を更新する
 * 瞬間(deviation.tsx の updateDraft 呼び出し)に OnboardingDraftContext.updateDraft の中で
 * 一か所にまとめて行う(resolveAutoFillPatchForUpdate。problem P-195: 概算の画面の
 * useFocusEffect に乗せていると、この画面を一度も開かず・フォーカスせずにアプリを終了した場合に
 * 反映されないため)。この画面では概算の表示だけを行う
 */
export default function EstimateScreen() {
  const router = useRouter();
  const { draft } = useOnboardingDraft();

  const result = estimateFromDraft(draft);

  const handleNext = () => {
    router.push('/onboarding/target');
  };

  return (
    <StepScreen
      title="必要勉強時間の概算"
      onBack={() => router.replace(resolveOnboardingBackRoute('/onboarding/estimate', draft))}
      onNext={handleNext}
      backTestID="estimate-back-button"
      nextTestID="estimate-next-button"
    >
      <Card style={styles.card}>
        {result.status === 'not_needed' ? (
          <Text testID="estimate-not-needed-text" style={styles.resultText}>
            現在の偏差値で目標に届いています
          </Text>
        ) : (
          <Text testID="estimate-range-text" style={styles.resultText}>
            約{formatWithThousandsSeparator(result.lowerHours)}〜{formatWithThousandsSeparator(result.upperHours)}時間
          </Text>
        )}
        <Text testID="estimate-disclaimer-text" style={styles.disclaimer}>
          あくまで目安です
        </Text>
      </Card>
    </StepScreen>
  );
}

const styles = StyleSheet.create({
  card: {
    marginTop: spacing.lg,
  },
  resultText: {
    fontSize: typography.heading.fontSize + 2,
    fontWeight: 'bold',
    color: colors.primary,
  },
  disclaimer: {
    marginTop: spacing.sm,
    fontSize: typography.caption.fontSize,
    color: colors.textSecondary,
  },
});
