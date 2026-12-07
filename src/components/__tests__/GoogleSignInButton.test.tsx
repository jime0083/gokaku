import { fireEvent, render, screen } from '@testing-library/react-native';

import { GoogleSignInButton } from '@/components/GoogleSignInButton';

/**
 * 3-11c(requirements 4-1)。中央にそろえたロゴ・文字の配置そのものは画面テストで確かめられないため
 * (2026-12-07 ユーザー指示。見た目は Phase 末のスクショで確認する)、押せること・disabled の扱いだけを確かめる
 */
describe('GoogleSignInButton(3-11c)', () => {
  it('押すと onPress が呼ばれ、文言は「Googleでログイン」', async () => {
    const onPress = jest.fn();
    await render(<GoogleSignInButton onPress={onPress} testID="google-button" />);
    expect(screen.getByText('Googleでログイン')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('google-button'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('disabled のときは押しても onPress が呼ばれない', async () => {
    const onPress = jest.fn();
    await render(<GoogleSignInButton onPress={onPress} disabled testID="google-button" />);
    const button = screen.getByTestId('google-button');
    expect(button).toBeDisabled();
    await fireEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
  });
});
