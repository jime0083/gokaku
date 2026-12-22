import { signInWithEmailAndPassword } from '@react-native-firebase/auth';
import { act, cleanup, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { Text } from 'react-native';

import { FIREBASE_EMULATOR_CONFIG, getFirebaseEmulatorConfig } from '@/config/firebase-emulator';

import DevE2ELoginScreen from '../dev-e2e-login';

// 8-6f-1(requirements 9「E2E のログイン」)。getFirebaseEmulatorConfig だけを差し替え、
// それ以外(@react-native-firebase/*)は jest.setup.ts の既定モックをそのまま使う
jest.mock('@/config/firebase-emulator', () => ({
  ...jest.requireActual('@/config/firebase-emulator'),
  getFirebaseEmulatorConfig: jest.fn(),
}));

function OnboardingIndexScreen() {
  return <Text testID="onboarding-index-screen">onboarding</Text>;
}

const ROUTER_CONTEXT = {
  'onboarding/index': OnboardingIndexScreen,
  'dev-e2e-login': DevE2ELoginScreen,
};

describe('DevE2ELoginScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(async () => {
    await cleanup();
  });

  it('Emulatorに接続していない(本番相当)ときは何もしない(サインインを試みない)', async () => {
    jest.mocked(getFirebaseEmulatorConfig).mockReturnValue(null);

    await act(async () => {
      renderRouter(ROUTER_CONTEXT, { initialUrl: '/dev-e2e-login' });
    });

    await waitFor(() => {
      expect(screen.getByText('開発ビルドでのみ使えます')).toBeTruthy();
    });
    expect(signInWithEmailAndPassword).not.toHaveBeenCalled();
  });

  it('Emulatorに接続しているときは固定の試験用ユーザーでサインインし、成功後にオンボーディングの入口へ進む', async () => {
    jest.mocked(getFirebaseEmulatorConfig).mockReturnValue(FIREBASE_EMULATOR_CONFIG);
    jest.mocked(signInWithEmailAndPassword).mockResolvedValue({
      user: { uid: 'dev-e2e-login-uid' },
    } as never);

    let result!: ReturnType<typeof renderRouter>;
    await act(async () => {
      result = renderRouter(ROUTER_CONTEXT, { initialUrl: '/dev-e2e-login' });
    });

    await waitFor(() => {
      expect(signInWithEmailAndPassword).toHaveBeenCalledWith(
        expect.anything(),
        'dev-e2e-login@example.com',
        'dev-e2e-login-password',
      );
    });
    await waitFor(() => {
      expect(result.getPathname()).toBe('/onboarding');
      expect(screen.getByTestId('onboarding-index-screen')).toBeTruthy();
    });
  });

  it('サインインが失敗したらエラーを表示し、indexへ移さない', async () => {
    jest.mocked(getFirebaseEmulatorConfig).mockReturnValue(FIREBASE_EMULATOR_CONFIG);
    jest.mocked(signInWithEmailAndPassword).mockRejectedValue(new Error('auth/wrong-password'));

    let result!: ReturnType<typeof renderRouter>;
    await act(async () => {
      result = renderRouter(ROUTER_CONTEXT, { initialUrl: '/dev-e2e-login' });
    });

    await waitFor(() => {
      expect(screen.getByTestId('dev-e2e-login-status')).toHaveTextContent(/サインイン失敗/);
    });
    expect(result.getPathname()).toBe('/dev-e2e-login');
  });
});
