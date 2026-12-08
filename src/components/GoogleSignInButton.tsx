import { Image, Pressable, StyleSheet, Text } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';

import { radius } from '@/theme/radius';

/**
 * 「Googleでログイン」ボタン(3-11c。requirements 4-1)。
 *
 * @react-native-google-signin/google-signin の GoogleSigninButton(ネイティブの GIDSignInButton)は、
 * ロゴ・文字の位置を左端から固定の距離(kIconWidth + kTextPadding)で描くため、ボタンの幅を広げても
 * ロゴ・文字の組が中央に来ない(ios/Pods/GoogleSignIn/GoogleSignIn/Sources/GIDSignInButton.m の
 * drawButtonText で確認)。ユーザー指示(2026-12-07)でロゴ・文字を中央にそろえるため、Google の
 * 公式のブランドガイドライン(https://developers.google.com/identity/branding-guidelines.md.txt。
 * 2026-12-07 に実際に取得して確認)に沿って自前で組む。
 *
 * ガイドラインで確認した点:
 * - ボタンの構成(Standard タブ)に「Logo alignment: Left / Center」の選択肢が公式にあり、
 *   ロゴ・文字をひとまとまりにして中央に置く形は Google 自身が提供するオプションであり許可されている
 * - 色(Light テーマ): Fill #FFFFFF, Stroke #747775(1px, inside), Font #1F1F1F
 * - ロゴは標準色の "G"(変更不可)で、アスペクト比を保つ(18×18 の正方形)。白地に乗せる
 * - 文言は「Sign in with Google」等の意味が伝わる言い回しを現地語に翻訳してよい
 *   (このアプリでは requirements 4-1 の「Googleでログイン」)
 * - パディング(iOS): ロゴの前に16・ロゴの後に12・文字の後に16(ガイドラインの iOS 仕様の数値)
 * - フォントは Google Sans Medium(3-11g。requirements 4-1 の 2026-12-08 決定)。Google Fonts から入手した
 *   ファイルをラテン文字(U+0020–007E)だけに絞って assets/fonts/GoogleSans-Medium-latin.ttf に同梱し、
 *   expo-font の設定プラグイン(app.json)で iOS に入れている(入手元・絞り方は assets/fonts/README.md)。
 *   このファイルに日本語の字形はないため、「でログイン」の部分は iOS の標準フォールバックで
 *   システムの日本語書体(ヒラギノ角ゴ系)に自動で切り替わる(1つの Text に1つの fontFamily を指定するだけでよい)
 *
 * ロゴ画像(assets/google-logo.png・@2x・@3x)は、上記ガイドラインが配布するものと同じ画像を
 * @react-native-google-signin/google-signin が同梱する GoogleSignIn.framework の正規の "G" アセット
 * (ios/Pods/GoogleSignIn/GoogleSignIn/Sources/Resources/google.png 等)からそのまま複製したもの
 */

const GOOGLE_LOGO_SIZE = 18;
const BUTTON_HEIGHT = 48;

type GoogleSignInButtonProps = {
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
};

export function GoogleSignInButton({ onPress, disabled = false, testID, style }: GoogleSignInButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Googleでログイン"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={[styles.button, disabled ? styles.buttonDisabled : null, style]}
    >
      <Image source={require('../../assets/google-logo.png')} style={styles.logo} resizeMode="contain" />
      <Text style={styles.text}>Googleでログイン</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    height: BUTTON_HEIGHT,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: '#747775',
    backgroundColor: '#FFFFFF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 16,
    paddingRight: 16,
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  logo: {
    width: GOOGLE_LOGO_SIZE,
    height: GOOGLE_LOGO_SIZE,
    marginRight: 12,
  },
  text: {
    fontSize: 14,
    fontFamily: 'Google Sans Medium',
    color: '#1F1F1F',
  },
});
