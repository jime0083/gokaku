import AsyncStorage from '@react-native-async-storage/async-storage';
import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';

import { OnboardingDraftProvider } from '@/features/onboarding/OnboardingDraftContext';
import RestDaysScreen from '@/app/onboarding/rest-days';

const mockPush = jest.fn();
const mockReplace = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn(), replace: mockReplace }),
}));

async function renderScreen() {
  const result = await render(
    <OnboardingDraftProvider>
      <RestDaysScreen />
    </OnboardingDraftProvider>,
  );
  await waitFor(() => screen.getByTestId('rest-days-weekday-0'));
  return result;
}

describe('RestDaysScreen(オンボーディング。休みの曜日を選ぶ画面。requirements 11「9-3 の詳しい仕様」・9-3f)', () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockReplace.mockClear();
  });

  afterEach(async () => {
    await AsyncStorage.clear();
  });

  it('見出し・説明文を表示し、初めは7つとも未選択', async () => {
    await renderScreen();
    expect(screen.getByText('休みの曜日を選んでください')).toBeOnTheScreen();
    expect(screen.getByTestId('rest-days-description-text')).toHaveTextContent(
      '休みの曜日は判定・Xへの投稿をしません。休みなしのまま次へ進めます。',
    );
    for (const day of [0, 1, 2, 3, 4, 5, 6]) {
      expect(screen.getByTestId(`rest-days-weekday-${day}`).props.accessibilityState).toEqual({ selected: false });
    }
  });

  it('何も選ばなくても「次へ」が押せる(入力エラーがない)', async () => {
    await renderScreen();
    expect(screen.getByTestId('rest-days-next-button')).not.toBeDisabled();
  });

  it('曜日を押すと選択(青)になり、もう一度押すと戻る', async () => {
    await renderScreen();
    await fireEvent.press(screen.getByTestId('rest-days-weekday-1'));
    expect(screen.getByTestId('rest-days-weekday-1').props.accessibilityState).toEqual({ selected: true });
    await fireEvent.press(screen.getByTestId('rest-days-weekday-1'));
    expect(screen.getByTestId('rest-days-weekday-1').props.accessibilityState).toEqual({ selected: false });
  });

  it('7曜日すべて選んでも「次へ」が押せる', async () => {
    await renderScreen();
    for (const day of [0, 1, 2, 3, 4, 5, 6]) {
      await fireEvent.press(screen.getByTestId(`rest-days-weekday-${day}`));
    }
    expect(screen.getByTestId('rest-days-next-button')).not.toBeDisabled();
  });

  it('「次へ」でペース確認画面へ進む', async () => {
    await renderScreen();
    await fireEvent.press(screen.getByTestId('rest-days-next-button'));
    expect(mockPush).toHaveBeenCalledWith('/onboarding/pace');
  });
});
