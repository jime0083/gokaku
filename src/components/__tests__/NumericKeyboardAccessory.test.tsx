import { fireEvent, render, screen } from '@testing-library/react-native';
import { Keyboard } from 'react-native';

import { NumericKeyboardAccessory } from '@/components/NumericKeyboardAccessory';

describe('NumericKeyboardAccessory(3-9・problem P-201)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('「完了」ボタンを表示し、押すとキーボードを閉じる', async () => {
    const dismissSpy = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
    await render(
      <NumericKeyboardAccessory
        nativeID="example-input-accessory"
        doneButtonTestID="example-done-button"
      />,
    );

    expect(screen.getByTestId('example-done-button')).toHaveTextContent('完了');

    await fireEvent.press(screen.getByTestId('example-done-button'));
    expect(dismissSpy).toHaveBeenCalledTimes(1);
  });
});
