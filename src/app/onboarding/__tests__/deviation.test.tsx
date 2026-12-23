import AsyncStorage from '@react-native-async-storage/async-storage';
import { DEVIATION_RANGE, SUBJECT_COUNT_RANGE } from '@shared/index';
import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import { Keyboard } from 'react-native';

import { OnboardingDraftProvider } from '@/features/onboarding/OnboardingDraftContext';
import DeviationScreen from '@/app/onboarding/deviation';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn() }),
}));

async function renderScreen() {
  const result = await render(
    <OnboardingDraftProvider>
      <DeviationScreen />
    </OnboardingDraftProvider>,
  );
  await waitFor(() => screen.getByTestId('target-deviation-input'));
  return result;
}

describe('DeviationScreen(オンボーディング 3歩目)', () => {
  beforeEach(() => {
    mockPush.mockClear();
  });

  afterEach(async () => {
    await AsyncStorage.clear();
  });

  it('受験科目数の初期値は3で、+-ボタンで範囲内に収まり、端では押せなくなる(9-3j・problem P-239)', async () => {
    await renderScreen();
    expect(screen.getByTestId('subject-count-value').props.children).toBe(SUBJECT_COUNT_RANGE.default);
    expect(screen.getByTestId('subject-count-decrement-button')).toBeEnabled();
    expect(screen.getByTestId('subject-count-increment-button')).toBeEnabled();

    for (let i = 0; i < SUBJECT_COUNT_RANGE.max + 2; i += 1) {
      await fireEvent.press(screen.getByTestId('subject-count-increment-button'));
    }
    expect(screen.getByTestId('subject-count-value').props.children).toBe(SUBJECT_COUNT_RANGE.max);
    expect(screen.getByTestId('subject-count-increment-button')).toBeDisabled();
    expect(screen.getByTestId('subject-count-decrement-button')).toBeEnabled();

    for (let i = 0; i < SUBJECT_COUNT_RANGE.max + 2; i += 1) {
      await fireEvent.press(screen.getByTestId('subject-count-decrement-button'));
    }
    expect(screen.getByTestId('subject-count-value').props.children).toBe(SUBJECT_COUNT_RANGE.min);
    expect(screen.getByTestId('subject-count-decrement-button')).toBeDisabled();
    expect(screen.getByTestId('subject-count-increment-button')).toBeEnabled();
  });

  it('範囲外の偏差値はエラーを表示し、次へが押せない(不正な入力)', async () => {
    await renderScreen();
    await fireEvent.changeText(
      screen.getByTestId('target-deviation-input'),
      String(DEVIATION_RANGE.max + 1),
    );
    expect(screen.getByTestId('target-deviation-error')).toBeOnTheScreen();
    expect(screen.getByTestId('deviation-next-button')).toBeDisabled();
  });

  it('有効な入力で次へが押せて、目標入力画面へ進む(9-0e: 概算のページを削除)', async () => {
    await renderScreen();
    await fireEvent.changeText(screen.getByTestId('target-deviation-input'), '60.0');
    await fireEvent.changeText(screen.getByTestId('current-deviation-input'), '50.0');
    expect(screen.getByTestId('deviation-next-button')).not.toBeDisabled();
    await fireEvent.press(screen.getByTestId('deviation-next-button'));
    expect(mockPush).toHaveBeenCalledWith('/onboarding/target');
  });

  it('目標偏差値・現在の偏差値それぞれに「完了」が出て、押すとキーボードを閉じる(problem P-201)', async () => {
    const dismissSpy = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
    await renderScreen();

    await fireEvent.press(screen.getByTestId('target-deviation-done-button'));
    expect(dismissSpy).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('current-deviation-done-button'));
    expect(dismissSpy).toHaveBeenCalledTimes(2);

    dismissSpy.mockRestore();
  });
});
