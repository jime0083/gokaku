import { fireEvent, render, screen } from '@testing-library/react-native';
import { processColor } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { IconTileButton } from '@/components/IconTileButton';
import { colors } from '@/theme/colors';

/**
 * size を実際に使う(Svg の width・height に渡す)ダミーアイコン。9-0j の差し戻し対応:
 * IconTileButton が Icon に渡す size(ICON_SIZE=60。requirements 11「設定画面の修正」6)を
 * 確かめられるようにする(元は size を受け取るだけで使っていなかった)
 */
function DummyIcon({ size, color }: { size: number; color: string }) {
  return (
    <Svg testID="dummy-icon" width={size} height={size}>
      <Path testID="dummy-icon-path" d="M0,0" fill={color} />
    </Svg>
  );
}

describe('IconTileButton(9-0f 設定タブの2×2のボタン。requirements 11)', () => {
  it('押せて onPress が呼ばれる。アイコンに色・大きさ(150%の60)が渡る(9-0j)', async () => {
    const onPress = jest.fn();
    await render(<IconTileButton title="目標数値の変更" Icon={DummyIcon} onPress={onPress} testID="tile" />);
    expect(screen.getByText('目標数値の変更')).toBeTruthy();
    // react-native-svg は fill を自前の色形式({type, payload})に変換する(processColor とは別)
    expect(screen.getByTestId('dummy-icon-path').props.fill).toEqual({ type: 0, payload: processColor(colors.primary) });
    // 9-0j(requirements 11「設定画面の修正」6): アイコンの大きさを 40 の150%(60)にする
    expect(screen.getByTestId('dummy-icon').props.width).toBe(60);
    expect(screen.getByTestId('dummy-icon').props.height).toBe(60);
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
