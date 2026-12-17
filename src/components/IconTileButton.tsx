import type { ReactElement } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';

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

const ICON_SIZE = 40;

/**
 * 設定タブの2×2のボタン(9-0f。requirements 11「設定画面の修正」)。
 * 灰色の背景・青い枠線(アプリのブルー)・中にアイコン・その下に文字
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
      <Icon size={ICON_SIZE} color={disabled ? colors.primaryDisabled : colors.primary} />
      <Text style={[styles.text, disabled ? styles.textDisabled : null]}>{title}</Text>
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
