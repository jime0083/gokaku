import { fireEvent, render, screen } from '@testing-library/react-native';

import { CountStepper } from '@/components/CountStepper';

describe('CountStepper(9-3j デザインの土台。problem P-239)', () => {
  it('値を表示し、−/＋が押せて onDecrement/onIncrement が呼ばれる', async () => {
    const onDecrement = jest.fn();
    const onIncrement = jest.fn();
    await render(
      <CountStepper
        value={3}
        onDecrement={onDecrement}
        onIncrement={onIncrement}
        decrementDisabled={false}
        incrementDisabled={false}
        decrementTestID="count-decrement"
        incrementTestID="count-increment"
        valueTestID="count-value"
      />,
    );
    expect(screen.getByTestId('count-value').props.children).toBe(3);
    await fireEvent.press(screen.getByTestId('count-decrement'));
    expect(onDecrement).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('count-increment'));
    expect(onIncrement).toHaveBeenCalledTimes(1);
  });

  it('decrementDisabled のときは−が押せない(onDecrement が呼ばれない)', async () => {
    const onDecrement = jest.fn();
    const onIncrement = jest.fn();
    await render(
      <CountStepper
        value={1}
        onDecrement={onDecrement}
        onIncrement={onIncrement}
        decrementDisabled
        incrementDisabled={false}
        decrementTestID="count-decrement"
        incrementTestID="count-increment"
        valueTestID="count-value"
      />,
    );
    const decrementButton = screen.getByTestId('count-decrement');
    expect(decrementButton).toBeDisabled();
    await fireEvent.press(decrementButton);
    expect(onDecrement).not.toHaveBeenCalled();
    expect(screen.getByTestId('count-increment')).toBeEnabled();
  });

  it('incrementDisabled のときは＋が押せない(onIncrement が呼ばれない)', async () => {
    const onDecrement = jest.fn();
    const onIncrement = jest.fn();
    await render(
      <CountStepper
        value={8}
        onDecrement={onDecrement}
        onIncrement={onIncrement}
        decrementDisabled={false}
        incrementDisabled
        decrementTestID="count-decrement"
        incrementTestID="count-increment"
        valueTestID="count-value"
      />,
    );
    const incrementButton = screen.getByTestId('count-increment');
    expect(incrementButton).toBeDisabled();
    await fireEvent.press(incrementButton);
    expect(onIncrement).not.toHaveBeenCalled();
    expect(screen.getByTestId('count-decrement')).toBeEnabled();
  });
});
