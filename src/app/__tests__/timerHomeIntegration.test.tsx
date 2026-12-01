import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, cleanup, fireEvent, screen, waitFor } from 'expo-router/testing-library';

import StudySync from '../../../modules/study-sync/src/StudySyncModule';
import { getCurrentUid } from '@/config/firebase';
import { createEnsureUserDocumentDeps } from '@/features/account/ensureUserDocumentDeps';
import {
  loadSubscriptionSession, subscribeSubscriptionAuth,
} from '@/features/billing/subscriptionRepository';
import { ensureDeviceToken } from '@/features/deviceToken/ensureDeviceToken';
import { createGoalFirestoreDeps } from '@/features/goals/goalFirestoreDeps';
import { fetchActiveGoalDailyTargets } from '@/features/goals/activeGoalRepository';
import { fetchHomeData, type HomeData, type HomeDataResult } from '@/features/home/homeDataRepository';
import { enqueueAndSendStudyEvent } from '@/features/timer/studyEventSender';
import {
  createAuthUidSwitcher, registerAuthListener, renderApp, type AuthUidListeners,
} from '@/test-utils/renderApp';

/**
 * 3-E2E-6b(problem P-194): src/test-utils/renderApp.ts の共通の土台(3-E2E-6a)を使い、
 * ログイン済み・契約が有効の起動 → ホーム → タイマーの開始・停止 → ホームの今日の勉強時間、を
 * 行き先(pathname)と値(計測中の表示・今日の勉強時間)で確かめる。
 *
 * registrationIntegration.test.tsx は「未ログイン → オンボーディング → 登録」を確認するが、
 * このファイルは「既にログイン済みの状態でアプリが起動した」場合(機種変更後の再起動・
 * 通常の再起動)を確認する。起動時の判定(SubscriptionBoundary)・ログイン状態の通知
 * (subscribeSubscriptionAuth)は renderApp.ts の共通の作り物(registerAuthListener)を使い、
 * 「何もしない作り物」には置き換えない(2026-11-29 決定)。
 *
 * サーバーへの送信(studyEventSender)・端末とサーバーの橋渡し(StudySync・checkEnabledRepository・
 * lockscreenSync)は、home.test.tsx・timer.test.tsx と同じ範囲でモックにする。
 * タイマーの開始・停止そのもの(端末内保存・経過時間の計算)は実物(useTimerSession・storage.ts)を使う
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
jest.mock('@/features/account/ensureUserDocumentDeps', () => ({ createEnsureUserDocumentDeps: jest.fn() }));
jest.mock('@/features/goals/goalFirestoreDeps', () => ({ createGoalFirestoreDeps: jest.fn() }));
jest.mock('@/features/deviceToken/ensureDeviceToken', () => ({ ensureDeviceToken: jest.fn() }));
// タイマーの開始・停止が呼ぶ、端末とサーバーの橋渡し(home.test.tsx・timer.test.tsx と同じ範囲)
const mockFetchCheckEnabled = jest.fn();
jest.mock('@/features/timer/checkEnabledRepository', () => ({
  fetchCheckEnabled: mockFetchCheckEnabled,
}));
jest.mock('@/features/timer/lockscreenSync', () => ({
  notifyNativeMeasurementStart: jest.fn(async () => undefined),
  notifyNativeMeasurementStop: jest.fn(async () => undefined),
  addNativeConfirmation: jest.fn(async () => undefined),
  rememberCheckEnabledSetting: jest.fn(async () => undefined),
  reconcileWithLockscreen: jest.fn(async (sessions: unknown) => ({ sessions, changed: false })),
}));

const UID = 'timer-home-integration-user';
const GOAL_ID = 'existing-goal';

const homeGoal = {
  type: 'exam' as const,
  university: '合格大学',
  targetDeviation: 60.0,
  currentDeviation: 50.0,
  subjectCount: 3,
  targetHours: 10,
  examDate: '2099-01-01',
  minDailyMinutes: 60,
  goalDailyMinutes: 120,
  startDate: '2026-11-01',
  status: 'active' as const,
  createdAt: 1,
  estimatedHours: null,
};

function homeResult(sessions: HomeData['sessions'] = []): HomeDataResult {
  return {
    status: 'ok',
    data: {
      goalId: GOAL_ID, goal: homeGoal, goalDocument: homeGoal, dailyResults: [], sessions, notice: null,
    },
  };
}

const authListeners: AuthUidListeners = new Set();
const switchAuthUid = createAuthUidSwitcher(authListeners, (uid) => {
  jest.mocked(getCurrentUid).mockReturnValue(uid);
});

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-11-30T10:00:00+09:00'));
  jest.clearAllMocks();
  authListeners.clear();
  jest.mocked(StudySync.isAccountOperationBlocked).mockReturnValue(false);
  jest.mocked(StudySync.getActiveSession).mockReturnValue(null);
  // 「ログイン済みの起動」: index.tsx が描画される最初から、すでに Firebase Auth の
  // 現在のユーザーが決まっている状態を表す(appleSignIn 等の切り替えは経由しない)
  switchAuthUid(UID);
  jest.mocked(createEnsureUserDocumentDeps).mockReturnValue({
    callEnsureUserAccount: jest.fn(async () => ({ status: 'created' as const })),
  });
  jest.mocked(createGoalFirestoreDeps).mockReturnValue({} as never);
  jest.mocked(ensureDeviceToken).mockResolvedValue(undefined);
  jest.mocked(subscribeSubscriptionAuth).mockImplementation(registerAuthListener(authListeners));
  jest.mocked(loadSubscriptionSession).mockResolvedValue({
    uid: UID, registered: true, xLinked: true, access: 'allowed' as const,
  });
  jest.mocked(fetchHomeData).mockResolvedValue(homeResult());
  jest.mocked(fetchActiveGoalDailyTargets).mockResolvedValue({ minDailyMinutes: 60, goalDailyMinutes: 120 });
  mockFetchCheckEnabled.mockResolvedValue(false);
});

afterEach(async () => {
  await cleanup();
  await AsyncStorage.clear();
  jest.useRealTimers();
});

describe('3-E2E-6b: ログイン済みの起動 → ホーム → タイマーの開始・停止 → ホームの今日の勉強時間', () => {
  it('起動直後にホームへ進み、タイマーの開始・停止が今日の勉強時間としてホームに反映される', async () => {
    const { result } = await renderApp('/');

    await waitFor(() => expect(result.getPathname()).toBe('/home'));
    await waitFor(() => screen.getByTestId('home-screen'));
    expect(screen.getByTestId('home-accumulated-text').props.children).toBe('0時間0分');

    await fireEvent.press(screen.getByText('タイマー'));
    await waitFor(() => screen.getByTestId('timer-toggle-button'));
    expect(screen.getByTestId('timer-today-total-text').props.children).toBe('今日の勉強時間 0時間0分');
    expect(screen.queryByTestId('timer-status-text')).toBeNull();

    const startAt = Date.now();
    await fireEvent.press(screen.getByTestId('timer-toggle-button'));
    await waitFor(() => screen.getByTestId('timer-status-text'));
    expect(screen.getByTestId('timer-status-text').props.children).toBe('勉強中');

    // 開始の直後に、送信層(enqueueAndSendStudyEvent)が正しい内容で呼ばれたことを確かめる
    // (3-E2E-6b レビュー指摘: ここを確かめないと、止めた計測が本当に送信に渡ったか分からない)
    await waitFor(() => expect(jest.mocked(enqueueAndSendStudyEvent)).toHaveBeenCalledTimes(1));
    const [startCall] = jest.mocked(enqueueAndSendStudyEvent).mock.calls[0];
    expect(startCall).toMatchObject({ action: 'start', clientTimeMs: startAt, uid: UID });
    expect(typeof startCall.sessionId).toBe('string');
    expect(startCall.sessionId.length).toBeGreaterThan(0);

    await act(async () => { jest.advanceTimersByTime(60_000); });
    await waitFor(() =>
      expect(screen.getByTestId('timer-elapsed-text').props.children).toBe('00:01:00'));
    expect(screen.getByTestId('timer-today-total-text').props.children).toBe('今日の勉強時間 0時間1分');

    const stopAt = Date.now();
    await fireEvent.press(screen.getByTestId('timer-toggle-button'));
    await waitFor(() => expect(screen.queryByTestId('timer-status-text')).toBeNull());
    expect(screen.getByTestId('timer-elapsed-text').props.children).toBe('00:00:00');
    expect(screen.getByTestId('timer-today-total-text').props.children).toBe('今日の勉強時間 0時間1分');

    // 停止の直後に、開始と同じ sessionId で送信層が呼ばれたことを確かめる
    await waitFor(() => expect(jest.mocked(enqueueAndSendStudyEvent)).toHaveBeenCalledTimes(2));
    const [stopCall] = jest.mocked(enqueueAndSendStudyEvent).mock.calls[1];
    expect(stopCall).toMatchObject({
      action: 'stop', clientTimeMs: stopAt, uid: UID, sessionId: startCall.sessionId,
    });

    // 送信層はモックのため(requirements の仕様どおり)、「サーバーに記録された」結果を
    // 次のホーム取得の応答として作る(home.test.tsx の P-040 と同じ考え方)。手で別の値を書かず、
    // 実際に送信された sessionId・開始・停止の時刻から作ることで、送信内容とホームの反映をつなぐ
    jest.mocked(fetchHomeData).mockResolvedValue(homeResult([{
      id: 'recorded',
      goalId: GOAL_ID,
      startAt: startCall.clientTimeMs,
      stopAt: stopCall.clientTimeMs,
      checkEnabled: false,
      confirmations: [],
    }]));

    await fireEvent.press(screen.getByText('ホーム'));
    await waitFor(() =>
      expect(screen.getByTestId('home-accumulated-text').props.children).toBe('0時間1分'));
    expect(screen.getByTestId('home-screen')).toBeTruthy();
  });
});
