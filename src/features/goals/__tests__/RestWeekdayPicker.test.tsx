import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import type { Weekday } from '@shared/index';

import { RestWeekdayPicker } from '@/features/goals/RestWeekdayPicker';

/** 操作のたびに onChange の結果を反映する、実際の使われ方(draft.restWeekdays)に近い wrapper */
function Stateful({ initial = [] as readonly Weekday[], testIDPrefix }: { initial?: readonly Weekday[]; testIDPrefix?: string }) {
  const [value, setValue] = useState<readonly Weekday[]>(initial);
  return <RestWeekdayPicker value={value} onChange={setValue} testIDPrefix={testIDPrefix} />;
}

describe('RestWeekdayPicker(9-3f。休みの曜日を選ぶ7つの丸いボタン。9-3g でも使う共通部品)', () => {
  it('月〜日の7つのボタンが、月から日の順に並ぶ(押せる大きさ)', async () => {
    await render(<RestWeekdayPicker value={[]} onChange={jest.fn()} />);
    const labels = ['月', '火', '水', '木', '金', '土', '日'];
    const order = [1, 2, 3, 4, 5, 6, 0];
    order.forEach((day, index) => {
      expect(screen.getByTestId(`rest-weekday-${day}`)).toHaveTextContent(labels[index]);
    });
  });

  it('初めは選択なし(すべて未選択の見た目)', async () => {
    await render(<RestWeekdayPicker value={[]} onChange={jest.fn()} />);
    for (const day of [0, 1, 2, 3, 4, 5, 6]) {
      expect(screen.getByTestId(`rest-weekday-${day}`).props.accessibilityState).toEqual({ selected: false });
    }
  });

  it('押すと onChange に昇順(0=日〜6=土)で追加した値が渡る', async () => {
    const onChange = jest.fn();
    await render(<RestWeekdayPicker value={[1]} onChange={onChange} />);
    await fireEvent.press(screen.getByTestId('rest-weekday-3'));
    expect(onChange).toHaveBeenCalledWith([1, 3]);
  });

  it('選択済みをもう一度押すと外れる(戻る)', async () => {
    const onChange = jest.fn();
    await render(<RestWeekdayPicker value={[1, 3]} onChange={onChange} />);
    await fireEvent.press(screen.getByTestId('rest-weekday-1'));
    expect(onChange).toHaveBeenCalledWith([3]);
  });

  it('状態を持つ側と組み合わせると、押すたびに選択(青)と見た目が切り替わる', async () => {
    await render(<Stateful />);
    expect(screen.getByTestId('rest-weekday-0').props.accessibilityState).toEqual({ selected: false });
    await fireEvent.press(screen.getByTestId('rest-weekday-0'));
    expect(screen.getByTestId('rest-weekday-0').props.accessibilityState).toEqual({ selected: true });
    await fireEvent.press(screen.getByTestId('rest-weekday-0'));
    expect(screen.getByTestId('rest-weekday-0').props.accessibilityState).toEqual({ selected: false });
  });

  it('testIDPrefix を指定すると、その接頭辞で testID が作られる(9-3g の目標数値の変更で使う想定)', async () => {
    await render(<RestWeekdayPicker value={[2]} onChange={jest.fn()} testIDPrefix="edit-rest-weekday" />);
    expect(screen.getByTestId('edit-rest-weekday-2').props.accessibilityState).toEqual({ selected: true });
  });

  it('7曜日すべて選べる', async () => {
    const onChange = jest.fn();
    await render(<RestWeekdayPicker value={[0, 1, 2, 3, 4, 5]} onChange={onChange} />);
    await fireEvent.press(screen.getByTestId('rest-weekday-6'));
    expect(onChange).toHaveBeenCalledWith([0, 1, 2, 3, 4, 5, 6]);
  });
});
