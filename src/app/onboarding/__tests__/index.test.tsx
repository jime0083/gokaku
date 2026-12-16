import AsyncStorage from '@react-native-async-storage/async-storage';
import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';

import { OnboardingDraftProvider } from '@/features/onboarding/OnboardingDraftContext';
import RouteSelectScreen from '@/app/onboarding/index';

const mockPush = jest.fn();
const mockReplace = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn(), replace: mockReplace }),
}));

async function renderScreen() {
  return render(
    <OnboardingDraftProvider>
      <RouteSelectScreen />
    </OnboardingDraftProvider>,
  );
}

describe('RouteSelectScreen(オンボーディング 1歩目)', () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockReplace.mockClear();
  });

  afterEach(async () => {
    await AsyncStorage.clear();
  });

  it('資格を選ぶと資格の選択画面へ進む(3-2a: 3-1 の暫定を解除)', async () => {
    await renderScreen();
    await waitFor(() => screen.getByTestId('route-select-cert-button'));
    await fireEvent.press(screen.getByTestId('route-select-cert-button'));
    expect(mockPush).toHaveBeenCalledWith('/onboarding/cert-select');
  });

  it('受験を選ぶと大学入力画面へ進む', async () => {
    await renderScreen();
    await waitFor(() => screen.getByTestId('route-select-exam-button'));
    await fireEvent.press(screen.getByTestId('route-select-exam-button'));
    expect(mockPush).toHaveBeenCalledWith('/onboarding/university');
  });

  it('初めての登録(設定の「目標そのものを変更」からではない)では「戻る」を出さない' +
    '(9-0c requirements 11「オンボーディングの修正」2。戻り先の初回起動画面がもう無いため)', async () => {
    await renderScreen();
    await waitFor(() => screen.getByTestId('route-select-exam-button'));
    expect(screen.queryByTestId('route-select-back-button')).toBeNull();
  });

  it('見出し「目標の種類を選んでください」の上に Relax のアニメーションを表示する(9-0c)', async () => {
    const tree = await renderScreen();
    await waitFor(() => screen.getByTestId('route-select-relax-animation'));
    const json = JSON.stringify(tree.toJSON());
    const animationIndex = json.indexOf('route-select-relax-animation');
    const titleIndex = json.indexOf('目標の種類を選んでください');
    expect(animationIndex).toBeGreaterThan(-1);
    expect(titleIndex).toBeGreaterThan(-1);
    expect(animationIndex).toBeLessThan(titleIndex);
  });
});
