import type { ReactElement } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors } from '@/theme/colors';
import { radius } from '@/theme/radius';
import { spacing } from '@/theme/spacing';
import { typography } from '@/theme/typography';

export type TileIconComponent = (props: { size: number; color: string }) => ReactElement;

type IconTileButtonProps = {
  title: string;
  Icon: TileIconComponent;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
};

/** 9-0j(requirements 11「設定画面の修正」6): アイコンの大きさを 40 の150%にする */
const ICON_SIZE = 60;

/**
 * 設定タブの2×2のボタン(9-0f。requirements 11「設定画面の修正」)。
 * 灰色の背景・青い枠線(アプリのブルー)・中にアイコン・その下に文字。
 * 9-0j(2026-12-22 ユーザー決定の最終形。requirements 11「設定画面の修正」6): 各ボタンは
 * 「アイコンと文字のまとまりを、ボタンの中で上下中央に置く」形にする(justifyContent: 'center')。
 * これにより、アイコンの上の空白と文字の下の空白が常に同じ大きさになる(上下対称)。
 * 文字がすべて1行に収まるときは、4つのまとまりの高さが揃うためアイコンの位置も4つで揃う。
 * 文字が2行になるボタンがあっても、そのまとまりはボタンの中で上下中央のまま(アイコンの位置が
 * 「設定」より上になってよい。上下の空白を同じにすることを優先する、とユーザーが決定済み)。
 * アイコンと文字の間隔(gap)・文字の大きさ(typography.body)は4つとも同じ。
 *
 * aspectRatio(正方形)+ flexBasis(%) を持つ外側の View に直接 justifyContent: 'center' を
 * 付けると、Yoga のレイアウト計算で上下の空白が同じにならない(実機測定で確認: 外側に直接
 * 付けた場合、アイコンの上の空白とまとまりの下の空白が大きくずれた)。そのため、正方形の外枠
 * (styles.tile。アイコン・文字に関わるスタイルを持たない)と、その中で実際にアイコン・文字を
 * 上下中央に置く内側の View(styles.content。flex: 1 で外枠の高さいっぱいに広がってから
 * 中央寄せする)を分ける
 */
export function IconTileButton({ title, Icon, onPress, disabled = false, testID }: IconTileButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={[styles.tile, disabled ? styles.tileDisabled : null]}
    >
      <View style={styles.content} testID={testID ? `${testID}-content` : undefined}>
        <Icon size={ICON_SIZE} color={disabled ? colors.primaryDisabled : colors.primary} />
        <Text style={[styles.text, disabled ? styles.textDisabled : null]}>{title}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tile: {
    flexBasis: '48%',
    aspectRatio: 1,
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: colors.primary,
    borderRadius: radius.md,
  },
  content: {
    flex: 1,
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
  },
  tileDisabled: {
    borderColor: colors.border,
  },
  text: {
    fontSize: typography.body.fontSize,
    fontWeight: 'bold',
    color: colors.text,
    textAlign: 'center',
  },
  textDisabled: {
    color: colors.textSecondary,
  },
});
