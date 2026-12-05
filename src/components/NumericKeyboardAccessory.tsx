import { InputAccessoryView, Keyboard, Pressable, StyleSheet, Text } from 'react-native';

import { colors } from '@/theme/colors';
import { spacing } from '@/theme/spacing';
import { typography } from '@/theme/typography';

type NumericKeyboardAccessoryProps = {
  /**
   * TextField の inputAccessoryViewID と対にする ID。欄ごとに別の値を渡すこと。
   * 3-9a の検証: 同じ nativeID を複数の欄で共有すると、画面を離れずにフォーカス先だけを
   * 切り替えたとき(キーボードを閉じずに別の欄をタップする等)に2番目以降の欄で
   * 「完了」が表示されなくなる(RN コアの InputAccessoryView の既知の制約)
   */
  nativeID: string;
  /** 「完了」ボタンの testID。固定の文字列にし、日時・件数などの変わる部分や正規表現の特殊文字を含めない */
  doneButtonTestID: string;
};

/**
 * 数字のキーボード(decimal-pad・number-pad)の上に付ける「完了」ボタン(3-9・problem P-201)。
 * 押すと Keyboard.dismiss() でキーボードを閉じる。
 * 1つの nativeID につき1インスタンスを置く(欄の数だけ並べて置く。共有しない)
 */
export function NumericKeyboardAccessory({
  nativeID,
  doneButtonTestID,
}: NumericKeyboardAccessoryProps) {
  return (
    <InputAccessoryView nativeID={nativeID}>
      <Pressable
        accessibilityRole="button"
        testID={doneButtonTestID}
        onPress={() => Keyboard.dismiss()}
        style={styles.bar}
      >
        <Text style={styles.doneText}>完了</Text>
      </Pressable>
    </InputAccessoryView>
  );
}

const styles = StyleSheet.create({
  bar: {
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    alignItems: 'flex-end',
  },
  doneText: {
    color: colors.primary,
    fontSize: typography.body.fontSize,
    fontWeight: 'bold',
  },
});
