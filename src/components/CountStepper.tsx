import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors } from '@/theme/colors';
import { radius } from '@/theme/radius';
import { spacing } from '@/theme/spacing';
import { typography } from '@/theme/typography';

type CountStepperProps = {
  value: number;
  onDecrement: () => void;
  onIncrement: () => void;
  decrementDisabled: boolean;
  incrementDisabled: boolean;
  decrementTestID?: string;
  incrementTestID?: string;
  valueTestID?: string;
};

/** 丸いボタンの直径(左右の「−」「＋」を同じ大きさの真円にする。9-3j・problem P-239) */
const CIRCLE_SIZE = 44;

/**
 * 受験科目数などの増減入力の共通部品(9-3j・problem P-239)。
 * GoalEditPopup(目標数値の変更)と onboarding/deviation(オンボーディング)の両方で使う。
 * 左端に丸い「−」、右端に丸い「＋」(同じ大きさの真円)、その間に枠で囲んだ数を置き、
 * 全体の幅はほかの欄(TextField・GoalEditPopup の時間の行)と同じ(width を指定せず、
 * 親の stretch で広がる)にする。範囲・増減の動きは呼び出し側が持つ(ここでは見た目のみ)
 */
export function CountStepper({
  value,
  onDecrement,
  onIncrement,
  decrementDisabled,
  incrementDisabled,
  decrementTestID,
  incrementTestID,
  valueTestID,
}: CountStepperProps) {
  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: decrementDisabled }}
        disabled={decrementDisabled}
        testID={decrementTestID}
        onPress={onDecrement}
        style={[styles.circle, decrementDisabled ? styles.circleDisabled : null]}
      >
        <Text style={[styles.circleText, decrementDisabled ? styles.circleTextDisabled : null]}>−</Text>
      </Pressable>
      <View style={styles.valueBox}>
        <Text testID={valueTestID} style={styles.valueText}>
          {value}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: incrementDisabled }}
        disabled={incrementDisabled}
        testID={incrementTestID}
        onPress={onIncrement}
        style={[styles.circle, incrementDisabled ? styles.circleDisabled : null]}
      >
        <Text style={[styles.circleText, incrementDisabled ? styles.circleTextDisabled : null]}>＋</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  circle: {
    width: CIRCLE_SIZE,
    height: CIRCLE_SIZE,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  circleDisabled: {
    borderColor: colors.border,
  },
  circleText: {
    fontSize: typography.body.fontSize + 4,
    fontWeight: 'bold',
    color: colors.primary,
  },
  circleTextDisabled: {
    color: colors.textSecondary,
  },
  valueBox: {
    flex: 1,
    marginHorizontal: spacing.sm,
    height: CIRCLE_SIZE,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  valueText: {
    fontSize: typography.body.fontSize,
    color: colors.text,
  },
});
