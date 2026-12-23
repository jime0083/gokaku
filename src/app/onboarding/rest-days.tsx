import { useRouter } from 'expo-router';
import { StyleSheet, Text } from 'react-native';

import { StepScreen } from '@/components/StepScreen';
import { RestWeekdayPicker } from '@/features/goals/RestWeekdayPicker';
import { useOnboardingDraft } from '@/features/onboarding/OnboardingDraftContext';
import { resolveOnboardingBackRoute } from '@/features/onboarding/navigation';
import { colors } from '@/theme/colors';
import { spacing } from '@/theme/spacing';
import { typography } from '@/theme/typography';

/** requirements 11「9-3 の詳しい仕様」の文言そのまま */
const DESCRIPTION = '休みの曜日は判定・Xへの投稿をしません。休みなしのまま次へ進めます。';

/**
 * オンボーディング 7歩目(受験・資格ルート共通): 休みの曜日を選ぶ画面(requirements 11「9-3 の詳しい仕様」)。
 * 1日の時間(daily-time)の次、ペース確認(pace)の前に入る(9-3f)。目標そのものの変更(置き換え)でも
 * 同じ画面を通り、休みなし([])から選び直す(9-3e・requirements 627)。
 * 0〜7個のどれを選んでも入力エラーはない(次へは常に押せる)
 */
export default function RestDaysScreen() {
  const router = useRouter();
  const { draft, updateDraft } = useOnboardingDraft();

  return (
    <StepScreen
      title="休みの曜日を選んでください"
      onBack={() => router.replace(resolveOnboardingBackRoute('/onboarding/rest-days', draft))}
      onNext={() => router.push('/onboarding/pace')}
      backTestID="rest-days-back-button"
      nextTestID="rest-days-next-button"
    >
      <RestWeekdayPicker
        value={draft.restWeekdays}
        onChange={(next) => updateDraft({ restWeekdays: next })}
        testIDPrefix="rest-days-weekday"
      />
      <Text testID="rest-days-description-text" style={styles.description}>
        {DESCRIPTION}
      </Text>
    </StepScreen>
  );
}

const styles = StyleSheet.create({
  description: {
    marginTop: spacing.md,
    fontSize: typography.caption.fontSize,
    color: colors.textSecondary,
  },
});
