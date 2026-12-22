import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, cleanup, screen, waitFor } from 'expo-router/testing-library';

import StudySync from '../../../modules/study-sync/src/StudySyncModule';
import { getCurrentUid } from '@/config/firebase';
import {
  loadSubscriptionSession, subscribeSubscriptionAuth,
} from '@/features/billing/subscriptionRepository';
import { saveOnboardingDraft } from '@/features/onboarding/storage';
import { INITIAL_ONBOARDING_DRAFT } from '@/features/onboarding/types';
import { renderApp } from '@/test-utils/renderApp';

import { accountActionService } from '@/features/account/accountActionService';

/**
 * 初回起動画面(src/app/index.tsx)の画面テスト(9-0b。requirements 11「オンボーディングの修正」1。
 * 2026-12-17 ユーザー決定(案A))。3-10・problem P-202 で作った土台(registrationIntegration.test.tsx と
 * 同じ本物の RootLayout を通す描画)をそのまま使う(CLAUDE.md「テストの分担」2026-11-29 決定:
 * 起動時の判定・ログイン状態の通知を何もしない作り物に置き換えない)。
 *
 * 「はじめる」ボタンは無くなり、未ログインの人だけ端末の確認が終わり最低1秒経ったら自動で
 * 次の画面(端末に一時保存された入力の再開先)へ進む。ログイン中の人はこの画面からは何も自動で
 * 進めない(行き先・タイミングは SubscriptionBoundary のまま。SubscriptionBoundary.test.tsx・
 * AccountActionBoundary.test.tsx の既存のテストで確認する)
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

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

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

afterEach(async () => {
  await cleanup();
  await AsyncStorage.clear();
  jest.useRealTimers();
});

describe('初回起動画面(9-0b。requirements 11「オンボーディングの修正」1)', () => {
  it('アイコン・タイトル・サブタイトル・ローディングアニメーションが出て、「はじめる」は無い', async () => {
    await renderApp('/');

    await waitFor(() => screen.getByTestId('launch-screen'));
    expect(screen.getByTestId('launch-app-icon')).toBeTruthy();
    expect(screen.getByText('合格タイマー')).toBeTruthy();
    expect(screen.getByText(
      '勉強時間をフォロワーがチェックし、勉強をサボれなくするアプリ',
    )).toBeTruthy();
    expect(screen.getByTestId('launch-loading-animation')).toBeTruthy();
    expect(screen.queryByTestId('onboarding-start-button')).toBeNull();
    expect(screen.queryByText('はじめる')).toBeNull();
  });

  it('未ログイン: 1秒経つ前は進まず、端末の確認が終わり1秒経つと自動で進む', async () => {
    jest.useFakeTimers();
    const { result } = await renderApp('/');
    await waitFor(() => screen.getByTestId('launch-screen'));

    // 端末の確認(goalReplacement・relinkIntent の読み込み)はすぐ終わるが、
    // 最低表示時間(1秒)の前は進まない
    await act(async () => { jest.advanceTimersByTime(900); });
    expect(result.getPathname()).toBe('/');

    // 1秒経てば自動で進む(端末に一時保存が無いため、最初のステップ=受験/資格の選択画面)
    await waitFor(() => expect(result.getPathname()).toBe('/onboarding'), { timeout: 2000 });
  });

  it('端末の確認が1秒より遅いときは、確認が終わるまで進まない', async () => {
    jest.useFakeTimers();
    const pendingInspection = deferred<Awaited<ReturnType<typeof accountActionService.inspectPending>>>();
    jest.mocked(accountActionService.inspectPending).mockReturnValueOnce(pendingInspection.promise);
    const { result } = await renderApp('/');
    await waitFor(() => screen.getByTestId('launch-screen', { includeHiddenElements: true }));

    // 1秒(最低表示時間)を過ぎても、端末の確認(ここでは AccountActionBoundary 側の確認)が
    // 終わっていなければ進まない
    await act(async () => { jest.advanceTimersByTime(1500); });
    expect(result.getPathname()).toBe('/');

    await act(async () => {
      pendingInspection.resolve({ checkpoint: null, nativeBlock: null, retryOnly: false });
    });
    await waitFor(() => expect(result.getPathname()).toBe('/onboarding'), { timeout: 2000 });
  });

  it('端末に一時保存された入力があれば、1秒後にその再開先へ自動で進む', async () => {
    await saveOnboardingDraft({
      ...INITIAL_ONBOARDING_DRAFT,
      type: 'exam',
      university: '合格大学',
    });
    jest.useFakeTimers();
    const { result } = await renderApp('/');
    await waitFor(() => screen.getByTestId('launch-screen'));

    await act(async () => { jest.advanceTimersByTime(1000); });
    // 大学は入力済み・偏差値は未入力のため、偏差値の画面へ再開する(requirements 4-1)
    await waitFor(() => expect(result.getPathname()).toBe('/onboarding/deviation'), { timeout: 2000 });
  });

  it('ログイン中だが未登録(registered: false): 端末・登録状況の確認が終わり1秒経つと、' +
    '未ログインの人と同じく再開先へ自動で進む(problem P-226。旧い「はじめる」と同じ行き先)', async () => {
    jest.mocked(getCurrentUid).mockReturnValue('launch-screen-user-a');
    jest.mocked(loadSubscriptionSession).mockResolvedValue({
      uid: 'launch-screen-user-a', registered: false, xLinked: false, access: 'locked' as const,
    });
    jest.useFakeTimers();
    const { result } = await renderApp('/');
    await waitFor(() => screen.getByTestId('launch-screen'));

    // 1秒(最低表示時間)の前は進まない
    await act(async () => { jest.advanceTimersByTime(900); });
    expect(result.getPathname()).toBe('/');

    // 1秒経ち、端末・登録状況の確認が終われば、端末に一時保存が無いため
    // 最初のステップ(受験/資格の選択画面)へ自動で進む
    await waitFor(() => expect(result.getPathname()).toBe('/onboarding'), { timeout: 2000 });
  });

  it('ログイン中・登録済み(registered: true): この画面からは自動で進めず、行き先・' +
    'タイミングは SubscriptionBoundary が決める(案A)', async () => {
    jest.mocked(getCurrentUid).mockReturnValue('launch-screen-user-a');
    jest.mocked(loadSubscriptionSession).mockResolvedValue({
      uid: 'launch-screen-user-a', registered: true, xLinked: false, access: 'locked' as const,
    });
    jest.useFakeTimers();
    const { result } = await renderApp('/');

    // registrationStatus が 'registered' のため、この画面(index.tsx)の最低表示時間(1秒)の
    // 自動遷移は使わない。行き先は SubscriptionBoundary が access: 'locked' から決めた
    // /paywall へ、今までどおりのタイミングで進む(1秒を待たない)
    await waitFor(() => expect(result.getPathname()).toBe('/paywall'));

    // 1秒経っても、index.tsx 発の '/onboarding' へ二重に進むことはない
    await act(async () => { jest.advanceTimersByTime(1500); });
    expect(result.getPathname()).toBe('/paywall');
  });

  it('ログイン中・登録状況がまだ分からない間は、1秒・3秒経っても自動で進まない(problem P-226。' +
    '登録済みの人を誤ってオンボーディングへ送らないため)', async () => {
    jest.mocked(getCurrentUid).mockReturnValue('launch-screen-user-a');
    const pendingSession = deferred<Awaited<ReturnType<typeof loadSubscriptionSession>>>();
    jest.mocked(loadSubscriptionSession).mockReturnValue(pendingSession.promise);
    jest.useFakeTimers();
    const { result } = await renderApp('/');
    await waitFor(() => screen.getByTestId('launch-screen', { includeHiddenElements: true }));

    await act(async () => { jest.advanceTimersByTime(3000); });
    // loadSubscriptionSession が終わっていない(registrationStatus が 'unknown')ため、
    // 未登録とみなして進めることも、登録済みとみなして何もしないこともできず、どこへも進まない
    expect(result.getPathname()).toBe('/');

    await act(async () => {
      pendingSession.resolve({
        uid: 'launch-screen-user-a', registered: false, xLinked: false, access: 'locked' as const,
      });
    });
    // 登録状況が分かった(未登録)後は、最低表示時間をとっくに過ぎているため自動で進む
    await waitFor(() => expect(result.getPathname()).toBe('/onboarding'), { timeout: 2000 });
  });
});
