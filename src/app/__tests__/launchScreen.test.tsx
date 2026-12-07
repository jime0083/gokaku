import { cleanup, screen, waitFor } from 'expo-router/testing-library';

import StudySync from '../../../modules/study-sync/src/StudySyncModule';
import { getCurrentUid } from '@/config/firebase';
import {
  loadSubscriptionSession, subscribeSubscriptionAuth,
} from '@/features/billing/subscriptionRepository';
import { renderApp } from '@/test-utils/renderApp';

/**
 * 初回起動画面(src/app/index.tsx)の画面テスト(3-10。problem P-202。requirements 4-1 の
 * 2026-12-07 決定)。registrationIntegration.test.tsx と同じく、本物の RootLayout
 * (AccountActionBoundary・SubscriptionBoundary)を通して描画する(CLAUDE.md「テストの分担」
 * 2026-11-29 決定: 起動時の判定・ログイン状態の通知を何もしない作り物に置き換えない)。
 * jest.mock の一覧は registrationIntegration.test.tsx と同じ(expo-router が src/app/ 配下の
 * 全ファイルを読み込むため、ほかの画面が必要とする依存もここで満たす必要がある)
 */
jest.mock('@/features/billing/subscriptionRepository', () => ({
  loadSubscriptionSession: jest.fn(),
  subscribeSubscriptionAuth: jest.fn(),
}));
jest.mock('@/features/billing/recoverPendingPurchases', () => ({
  recoverStartupPurchases: jest.fn(async () => {}),
}));
jest.mock('@/features/account/accountActionService', () => ({
  accountActionService: {
    inspectPending: jest.fn(async () => ({
      checkpoint: null, nativeBlock: null, retryOnly: false,
    })),
    perform: jest.fn(),
    resume: jest.fn(),
  },
}), { virtual: true });
jest.mock('../../../modules/study-sync/src/StudySyncModule');
jest.mock('@/config/firebase', () => ({
  getCurrentUid: jest.fn(),
  connectFirebaseEmulatorsIfNeeded: jest.fn(),
  assertProductionFirebaseConfigured: jest.fn(),
}));
jest.mock('@/features/deviceToken/useDeviceTokenSync', () => ({ useDeviceTokenSync: jest.fn() }));
jest.mock('@/features/goals/activeGoalRepository', () => ({
  fetchActiveGoalId: jest.fn(async () => null), fetchActiveGoalDailyTargets: jest.fn(),
}));
jest.mock('@/features/goals/replaceGoalRepository', () => ({ replaceGoal: jest.fn() }));
jest.mock('@/features/home/homeDataRepository', () => ({ fetchHomeData: jest.fn() }));
jest.mock('@/features/timer/studyEventSender', () => ({
  flushStudyEventQueue: jest.fn(), enqueueAndSendStudyEvent: jest.fn(),
}));
jest.mock('@/features/xLink/xLinkApi', () => ({ xLinkApi: { getPending: jest.fn() } }));
jest.mock('@/features/xLink/openXAuthorization', () => ({ openXAuthorization: jest.fn() }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'MockIonicons' }));
jest.mock('@/features/xLink/relinkIntentStorage', () => ({
  loadRelinkIntent: jest.fn(async () => false),
  saveRelinkIntent: jest.fn(async () => {}),
  clearRelinkIntent: jest.fn(async () => {}),
}));
jest.mock('@/features/account/appleSignIn', () => ({
  ...jest.requireActual('@/features/account/appleSignIn'),
  signInWithApple: jest.fn(),
}));
jest.mock('@/features/account/ensureUserDocumentDeps', () => ({ createEnsureUserDocumentDeps: jest.fn() }));
jest.mock('@/features/goals/goalFirestoreDeps', () => ({ createGoalFirestoreDeps: jest.fn() }));
jest.mock('@/features/deviceToken/ensureDeviceToken', () => ({ ensureDeviceToken: jest.fn() }));

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(StudySync.isAccountOperationBlocked).mockReturnValue(false);
  jest.mocked(StudySync.getActiveSession).mockReturnValue(null);
  jest.mocked(getCurrentUid).mockReturnValue(null);
  jest.mocked(subscribeSubscriptionAuth).mockImplementation(() => () => {});
  jest.mocked(loadSubscriptionSession).mockResolvedValue({
    uid: null as unknown as string, registered: false, xLinked: false, access: 'locked' as const,
  });
});

afterEach(async () => { await cleanup(); });

describe('初回起動画面(3-10。problem P-202)', () => {
  it('アプリの説明と「はじめる」だけが出て、Apple のログインの部品はない', async () => {
    const { result } = await renderApp('/');

    await waitFor(() => screen.getByTestId('onboarding-start-button'));
    expect(screen.getByText('合格ウォッチ')).toBeTruthy();
    expect(screen.getByText(
      '勉強時間をフォロワーがチェックし、勉強をサボれなくするアプリ',
    )).toBeTruthy();
    expect(screen.queryByTestId('apple-signin-button')).toBeNull();
    expect(screen.queryByText(/アカウントをお持ちの方/)).toBeNull();
    expect(result.getPathname()).toBe('/');
  });
});
