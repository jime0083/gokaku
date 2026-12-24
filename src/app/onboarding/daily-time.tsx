import { Picker } from '@react-native-picker/picker';
import {
  calculateExamEstimatedHours,
  formatWithThousandsSeparator,
  getCertificationEstimate,
} from '@shared/index';
import { useRouter } from 'expo-router';
import LottieView from 'lottie-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { Card } from '@/components/Card';
import { ErrorText } from '@/components/ErrorText';
import { PrimaryButton } from '@/components/PrimaryButton';
import { StepScreen } from '@/components/StepScreen';
import { useFittedAnimationSize } from '@/features/onboarding/animationLayout';
import { useOnboardingDraft } from '@/features/onboarding/OnboardingDraftContext';
import { resolveOnboardingBackRoute } from '@/features/onboarding/navigation';
import { OTHER_CERTIFICATION_ID, type OnboardingDraft } from '@/features/onboarding/types';
import { validateDailyMinutes, validateGoalNotLessThanMin } from '@/features/onboarding/validation';
import { colors } from '@/theme/colors';
import { radius } from '@/theme/radius';
import { spacing } from '@/theme/spacing';
import { typography } from '@/theme/typography';

const workFromHomeAnimation = require('../../../assets/lottie/work-from-home.json');
/** アニメーションの縦横比(9-0h: 画面幅の80%・assets/lottie/work-from-home.json の w・h から求める) */
const WORK_FROM_HOME_NATURAL_SIZE = { width: workFromHomeAnimation.w, height: workFromHomeAnimation.h };

/** 時間の選択肢(0〜16) */
const HOUR_OPTIONS = Array.from({ length: 17 }, (_, i) => i);

/** 分の選択肢。hour=16 のときは 0 のみ、hour=0 のときは 0(=0時間0分)を除く(mokuhyo.txt 1) */
function minuteOptionsForHour(hour: number): number[] {
  if (hour === 16) return [0];
  if (hour === 0) return [10, 20, 30, 40, 50];
  return [0, 10, 20, 30, 40, 50];
}

/** 行を開いた時点でまだ値が確定していない場合の、ドラムロールの初期表示(最小の有効値 = 0時間10分) */
const DEFAULT_DISPLAY = { hour: 0, minute: 10 };

function splitMinutes(totalMinutes: number | null): { hour: number; minute: number } {
  if (totalMinutes === null) return DEFAULT_DISPLAY;
  return { hour: Math.floor(totalMinutes / 60), minute: totalMinutes % 60 };
}

/** 新しい hour に対して minute が選べない組み合わせになっていたら、選べる値に合わせる */
function clampMinuteForHour(hour: number, minute: number): number {
  const options = minuteOptionsForHour(hour);
  return options.includes(minute) ? minute : options[0];
}

function formatMinutes(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}時間${minutes}分`;
}

/**
 * 必要勉強時間の概算の表示内容(9-0e: 概算のページ(estimate.tsx・cert-estimate.tsx)を削除し、
 * この画面に移した。計算は削除前と同じ shared の関数(calculateExamEstimatedHours・
 * getCertificationEstimate)をそのまま使う。出典は出さない(mokuhyo.txt 2・requirements 11 の 4)
 */
type EstimateDisplay = { kind: 'reached' } | { kind: 'amount'; text: string };

/**
 * draft から概算の表示内容を決める。「その他」の資格・種類未選択・偏差値が未入力(数値化できない)の
 * 場合は要素を出さない(null)。受験は目標偏差値 ≤ 現在の偏差値なら「現在の偏差値で目標に届いています」
 */
function resolveEstimateDisplay(draft: OnboardingDraft): EstimateDisplay | null {
  if (draft.type === 'exam') {
    const currentDeviation = Number(draft.currentDeviationText);
    const targetDeviation = Number(draft.targetDeviationText);
    if (!Number.isFinite(currentDeviation) || !Number.isFinite(targetDeviation)) {
      return null;
    }
    let result;
    try {
      result = calculateExamEstimatedHours({
        currentDeviation,
        targetDeviation,
        subjectCount: draft.subjectCount,
      });
    } catch {
      return null;
    }
    if (result.status === 'not_needed') {
      return { kind: 'reached' };
    }
    return {
      kind: 'amount',
      text: `約${formatWithThousandsSeparator(result.lowerHours)}〜${formatWithThousandsSeparator(result.upperHours)}時間`,
    };
  }
  if (draft.type === 'cert' && draft.certId !== null && draft.certId !== OTHER_CERTIFICATION_ID) {
    let cert;
    try {
      cert = getCertificationEstimate(draft.certId);
    } catch {
      return null;
    }
    if (cert.lowerHours === null) {
      return { kind: 'amount', text: `約${formatWithThousandsSeparator(cert.upperHours)}時間` };
    }
    return {
      kind: 'amount',
      text: `約${formatWithThousandsSeparator(cert.lowerHours)}〜${formatWithThousandsSeparator(cert.upperHours)}時間`,
    };
  }
  return null;
}

/** 灰色の背景の必要勉強時間の要素(入力欄の上に置く。requirements 11「オンボーディングの修正」4) */
function EstimateCard({ display }: { display: EstimateDisplay }) {
  return (
    <Card style={styles.estimateCard}>
      {display.kind === 'reached' ? (
        <Text testID="daily-time-estimate-not-needed-text" style={styles.estimateAmount}>
          現在の偏差値で目標に届いています
        </Text>
      ) : (
        <Text testID="daily-time-estimate-range-text" style={styles.estimateAmount}>
          {display.text}
        </Text>
      )}
      <Text testID="daily-time-estimate-disclaimer-text" style={styles.estimateDisclaimer}>
        あくまで目安です
      </Text>
    </Card>
  );
}

type FieldKey = 'min' | 'goal';

type DailyTimeRowProps = {
  label: string;
  totalMinutes: number | null;
  onPress: () => void;
  rowTestID: string;
  valueTestID: string;
};

function DailyTimeRow({ label, totalMinutes, onPress, rowTestID, valueTestID }: DailyTimeRowProps) {
  return (
    <Pressable accessibilityRole="button" testID={rowTestID} onPress={onPress}>
      <Card style={styles.row}>
        <Text style={styles.rowLabel}>{label}</Text>
        <Text testID={valueTestID} style={styles.rowValue}>
          {totalMinutes === null ? '未設定' : formatMinutes(totalMinutes)}
        </Text>
      </Card>
    </Pressable>
  );
}

/**
 * オンボーディング 6歩目(受験ルート): 1日の最低・努力目標勉強時間の入力(requirements 4-1, 4-2)。
 * 3-4b-3 デザイン適用: StepScreen・Card に置き換え(動きは変えない)。
 * P-014 対応: ドラムロールは常時表示せず、行をタップしたときだけ画面下から表示する(「完了」で確定)。
 * RN の Modal は使わず、StepScreen と同じ画面内の View を重ねて表示する(CLAUDE.md の決まり)。
 * 「次へ」で休みの曜日を選ぶ画面(rest-days)へ進む(9-3f。その先にペース確認画面(3-3)がある)。
 * 9-0e: 見出しの上に work from home の Lottie アニメーションを置き、入力欄の上に必要勉強時間の
 * 概算の要素(灰色の背景)を置く(削除した estimate.tsx・cert-estimate.tsx の表示をここに移した)
 */
export default function DailyTimeScreen() {
  const router = useRouter();
  const { draft, updateDraft } = useOnboardingDraft();
  const [editing, setEditing] = useState<FieldKey | null>(null);
  const [pendingHour, setPendingHour] = useState(DEFAULT_DISPLAY.hour);
  const [pendingMinute, setPendingMinute] = useState(DEFAULT_DISPLAY.minute);
  const { width: screenWidth } = useWindowDimensions();
  const { size: animationSize, onScrollViewportHeightChange, onScrollContentHeightChange } =
    useFittedAnimationSize(WORK_FROM_HOME_NATURAL_SIZE, screenWidth);

  const estimateDisplay = resolveEstimateDisplay(draft);

  const minError = validateDailyMinutes(draft.minDailyMinutes, '1日の最低勉強時間');
  const goalError = validateDailyMinutes(draft.goalDailyMinutes, '1日の努力目標勉強時間');
  const goalVsMinError = validateGoalNotLessThanMin(draft.minDailyMinutes, draft.goalDailyMinutes);

  // 未操作(null)はエラー文言を出さずに「次へ」だけ押せなくする(他の画面と同じ考え方)
  const visibleMinError = draft.minDailyMinutes !== null ? minError : null;
  const visibleGoalError = draft.goalDailyMinutes !== null ? goalError : null;

  const canProceed = minError === null && goalError === null && goalVsMinError === null;

  const openEditor = (field: FieldKey) => {
    const current = field === 'min' ? draft.minDailyMinutes : draft.goalDailyMinutes;
    const { hour, minute } = splitMinutes(current);
    setPendingHour(hour);
    setPendingMinute(minute);
    setEditing(field);
  };

  const handlePendingHourChange = (nextHour: number) => {
    setPendingHour(nextHour);
    setPendingMinute((prevMinute) => clampMinuteForHour(nextHour, prevMinute));
  };

  const handleDone = () => {
    if (editing === null) return;
    const totalMinutes = pendingHour * 60 + pendingMinute;
    if (editing === 'min') {
      updateDraft({ minDailyMinutes: totalMinutes });
    } else {
      updateDraft({ goalDailyMinutes: totalMinutes });
    }
    setEditing(null);
  };

  const minuteOptions = minuteOptionsForHour(pendingHour);
  const hourPickerTestID = editing === 'min' ? 'min-hour-picker' : 'goal-hour-picker';
  const minutePickerTestID = editing === 'min' ? 'min-minute-picker' : 'goal-minute-picker';

  return (
    <View style={styles.root}>
      <StepScreen
        title="1日の最低目標時間と努力目標時間を入力してください"
        onBack={() => router.replace(resolveOnboardingBackRoute('/onboarding/daily-time', draft))}
        onNext={() => router.push('/onboarding/rest-days')}
        nextDisabled={!canProceed}
        backTestID="daily-time-back-button"
        nextTestID="daily-time-next-button"
        onScrollViewportHeightChange={onScrollViewportHeightChange}
        onScrollContentHeightChange={onScrollContentHeightChange}
        headerAnimation={
          <LottieView
            testID="daily-time-work-from-home-animation"
            source={workFromHomeAnimation}
            autoPlay
            loop
            style={animationSize}
          />
        }
      >
        {estimateDisplay ? <EstimateCard display={estimateDisplay} /> : null}
        <DailyTimeRow
          label="1日の最低勉強時間"
          totalMinutes={draft.minDailyMinutes}
          onPress={() => openEditor('min')}
          rowTestID="min-daily-time-row"
          valueTestID="min-daily-time-value"
        />
        <ErrorText message={visibleMinError} testID="min-daily-minutes-error" />

        <DailyTimeRow
          label="1日の努力目標勉強時間"
          totalMinutes={draft.goalDailyMinutes}
          onPress={() => openEditor('goal')}
          rowTestID="goal-daily-time-row"
          valueTestID="goal-daily-time-value"
        />
        <ErrorText message={visibleGoalError} testID="goal-daily-minutes-error" />
        <ErrorText message={goalVsMinError} testID="goal-vs-min-error" />
        <Text testID="daily-time-time-limit-notice" style={styles.timeLimitNotice}>
          1回の計測は最長16時間で自動で止まります
        </Text>
      </StepScreen>

      {editing !== null ? (
        // RN の Modal コンポーネントは iOS では別のネイティブウィンドウに描画され、
        // Maestro のアクセシビリティ階層の取得対象に含まれない(画面には映るが要素として見つからない)ため、
        // 同じ画面の中に重ねて表示する View で代用する(requirements 4-1, problem P-014)
        <View style={styles.backdrop}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>
              {editing === 'min' ? '1日の最低勉強時間' : '1日の努力目標勉強時間'}
            </Text>
            <View style={styles.pickerRow}>
              <Picker
                testID={hourPickerTestID}
                style={styles.picker}
                selectedValue={pendingHour}
                onValueChange={(value) => handlePendingHourChange(Number(value))}
              >
                {HOUR_OPTIONS.map((value) => (
                  <Picker.Item key={value} label={`${value}時間`} value={value} />
                ))}
              </Picker>
              <Picker
                testID={minutePickerTestID}
                style={styles.picker}
                selectedValue={pendingMinute}
                onValueChange={(value) => setPendingMinute(Number(value))}
              >
                {minuteOptions.map((value) => (
                  <Picker.Item key={value} label={`${value}分`} value={value} />
                ))}
              </Picker>
            </View>
            <View style={styles.sheetButtonArea}>
              <PrimaryButton title="完了" onPress={handleDone} testID="daily-time-sheet-done-button" />
            </View>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
  },
  estimateCard: {
    marginTop: spacing.lg,
  },
  estimateAmount: {
    fontSize: typography.heading.fontSize,
    fontWeight: 'bold',
    color: colors.primary,
  },
  estimateDisclaimer: {
    marginTop: spacing.sm,
    fontSize: typography.caption.fontSize,
    color: colors.textSecondary,
  },
  row: {
    marginTop: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  rowLabel: {
    fontSize: typography.label.fontSize + 1,
    color: colors.text,
  },
  rowValue: {
    fontSize: typography.body.fontSize,
    fontWeight: 'bold',
    color: colors.primary,
  },
  timeLimitNotice: {
    marginTop: spacing.md,
    fontSize: typography.caption.fontSize,
    color: colors.textSecondary,
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0, 0, 0, 0.3)',
  },
  sheet: {
    backgroundColor: colors.background,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xl,
  },
  sheetTitle: {
    fontSize: typography.body.fontSize,
    fontWeight: 'bold',
    color: colors.text,
    textAlign: 'center',
  },
  pickerRow: {
    flexDirection: 'row',
  },
  picker: {
    flex: 1,
  },
  sheetButtonArea: {
    marginTop: spacing.md,
  },
});
