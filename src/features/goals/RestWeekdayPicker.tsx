import type { Weekday } from '@shared/index';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors } from '@/theme/colors';
import { spacing } from '@/theme/spacing';
import { typography } from '@/theme/typography';

/** 月〜日の表示順(値の並びは 0=日〜6=土。requirements 11「9-3 の詳しい仕様」) */
const DISPLAY_ORDER: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 0];

const WEEKDAY_LABELS: Record<Weekday, string> = {
  0: '日', 1: '月', 2: '火', 3: '水', 4: '木', 5: '金', 6: '土',
};

/** 丸の直径(iPhone SE(375幅)の1行に7つ収まる大きさ。押せる大きさを保つ) */
const CIRCLE_SIZE = 40;

type RestWeekdayPickerProps = {
  /** 休みの曜日(0=日〜6=土・重なりなし・昇順) */
  value: readonly Weekday[];
  /** 休みの曜日を変更する(昇順に整えて渡す) */
  onChange: (next: readonly Weekday[]) => void;
  /** testID の接頭辞(既定 'rest-weekday'。9-3g の目標数値の変更の画面でも使うため変えられるようにする) */
  testIDPrefix?: string;
};

/**
 * 休みの曜日を選ぶ、月〜日の7つの丸いボタン(requirements 11「9-3 の詳しい仕様」。
 * オンボーディングの新しい画面(9-3f)・目標数値の変更(9-3g)で共通して使う部品)。
 * 押すと青くなり休み、もう一度押すと戻る。アニメーションなし
 */
export function RestWeekdayPicker({ value, onChange, testIDPrefix = 'rest-weekday' }: RestWeekdayPickerProps) {
  const toggle = (day: Weekday) => {
    if (value.includes(day)) {
      onChange(value.filter((item) => item !== day));
      return;
    }
    onChange([...value, day].sort((a, b) => a - b));
  };

  return (
    <View style={styles.row}>
      {DISPLAY_ORDER.map((day) => {
        const selected = value.includes(day);
        return (
          <Pressable
            key={day}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            testID={`${testIDPrefix}-${day}`}
            onPress={() => toggle(day)}
            style={[styles.circle, selected ? styles.circleSelected : null]}
          >
            <Text style={[styles.label, selected ? styles.labelSelected : null]}>
              {WEEKDAY_LABELS[day]}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: spacing.md,
  },
  circle: {
    width: CIRCLE_SIZE,
    height: CIRCLE_SIZE,
    borderRadius: CIRCLE_SIZE / 2,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  circleSelected: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  label: {
    fontSize: typography.label.fontSize,
    color: colors.text,
  },
  labelSelected: {
    color: colors.onPrimary,
    fontWeight: 'bold',
  },
});
