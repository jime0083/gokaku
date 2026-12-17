import { fireEvent, render, screen } from '@testing-library/react-native';
import { processColor } from 'react-native';
import { Path } from 'react-native-svg';

import { IconTileButton } from '@/components/IconTileButton';
import { colors } from '@/theme/colors';

function DummyIcon({ color }: { size: number; color: string }) {
  return <Path testID="dummy-icon" d="M0,0" fill={color} />;
}

describe('IconTileButton(9-0f 設定タブの2×2のボタン。requirements 11)', () => {
  it('押せて onPress が呼ばれる。アイコンに色が渡る', async () => {
    const onPress = jest.fn();
    await render(<IconTileButton title="目標数値の変更" Icon={DummyIcon} onPress={onPress} testID="tile" />);
    expect(screen.getByText('目標数値の変更')).toBeTruthy();
    // react-native-svg は fill を自前の色形式({type, payload})に変換する(processColor とは別)
    expect(screen.getByTestId('dummy-icon').props.fill).toEqual({ type: 0, payload: processColor(colors.primary) });
    await fireEvent.press(screen.getByTestId('tile'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('disabled のときは押しても onPress が呼ばれない', async () => {
    const onPress = jest.fn();
    await render(
      <IconTileButton title="目標そのものの変更" Icon={DummyIcon} onPress={onPress} disabled testID="tile" />,
    );
    const button = screen.getByTestId('tile');
    expect(button).toBeDisabled();
    await fireEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
  });
});
