import LottieView from 'lottie-react-native';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';

import { PrimaryButton } from '@/components/PrimaryButton';
import { StepScreen } from '@/components/StepScreen';
import { useFittedAnimationSize } from '@/features/onboarding/animationLayout';
import { useOnboardingDraft } from '@/features/onboarding/OnboardingDraftContext';
import { REPLACEMENT_COMMUNICATION_ERROR } from '@/features/goals/goalReplacementFlow';
import { spacing } from '@/theme/spacing';

const relaxAnimation = require('../../../assets/lottie/relax.json');
/** アニメーションの縦横比(9-0h: 画面幅の80%・assets/lottie/relax.json の w・h から求める) */
const RELAX_NATURAL_SIZE = { width: relaxAnimation.w, height: relaxAnimation.h };

/**
 * オンボーディング 1歩目: 受験 / 資格勉強の選択(requirements 4-2・4-3)。
 * 3-2a: 資格ボタンを有効化し、資格の選択画面(cert-select)へ進めるようにする(3-1 の暫定を解除)。
 * この画面には「次へ」ボタンがないため StepScreen の showNext=false を使う。
 * 9-0c: 初めての登録では「戻る」を出さない(戻り先の初回起動画面がもう無いため)。
 * 設定の「目標そのものを変更」から入ったとき(replacement あり)だけ「戻る」を残し、
 * 押すと変更をやめてホームへ戻る(今までの動き)
 */
export default function RouteSelectScreen() {
  const router = useRouter();
  const { updateDraft, replacement, cancelReplacement } = useOnboardingDraft();
  const [error, setError] = useState<string | null>(null);
  const { width: screenWidth } = useWindowDimensions();
  const { size: animationSize, onScrollViewportHeightChange, onScrollContentHeightChange } =
    useFittedAnimationSize(RELAX_NATURAL_SIZE, screenWidth);
  const goBack = async () => {
    try {
      await cancelReplacement();
      router.replace('/(tabs)/home');
    } catch { setError(REPLACEMENT_COMMUNICATION_ERROR); }
  };

  const handleSelectExam = () => {
    updateDraft({ type: 'exam' });
    router.push('/onboarding/university');
  };

  const handleSelectCert = () => {
    updateDraft({ type: 'cert' });
    router.push('/onboarding/cert-select');
  };

  return (
    <StepScreen
      title="目標の種類を選んでください"
      onBack={replacement ? goBack : undefined}
      error={error}
      errorTestID="route-select-replacement-error"
      showNext={false}
      backTestID="route-select-back-button"
      onScrollViewportHeightChange={onScrollViewportHeightChange}
      onScrollContentHeightChange={onScrollContentHeightChange}
      headerAnimation={
        <LottieView
          testID="route-select-relax-animation"
          source={relaxAnimation}
          autoPlay
          loop
          style={animationSize}
        />
      }
    >
      <View style={styles.optionArea}>
        <PrimaryButton title="受験" onPress={handleSelectExam} testID="route-select-exam-button" />
        <View style={styles.spacer} />
        <PrimaryButton
          title="資格"
          onPress={handleSelectCert}
          variant="secondary"
          testID="route-select-cert-button"
        />
      </View>
    </StepScreen>
  );
}

const styles = StyleSheet.create({
  optionArea: {
    marginTop: spacing.xl,
  },
  spacer: {
    height: spacing.md,
  },
});
