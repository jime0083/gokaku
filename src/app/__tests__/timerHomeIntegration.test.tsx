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
import { loadPendingStopSessionIds } from '@/features/timer/studyEventQueue';
import {
  createAuthUidSwitcher, registerAuthListener, renderApp, type AuthUidListeners,
} from '@/test-utils/renderApp';

/**
 * 3-E2E-6b(problem P-194)。8-6f-4(problem P-216)で、作り物でつないでいた homeDataRepository・
 * studyEventSender を実物に戻した。
 *
 * registrationIntegration.test.tsx は「未ログイン → オンボーディング → 登録」を確認するが、
 * このファイルは「既にログイン済みの状態でアプリが起動した」場合(機種変更後の再起動・
 * 通常の再起動)を確認する。起動時の判定(SubscriptionBoundary)・ログイン状態の通知
 * (subscribeSubscriptionAuth)は renderApp.ts の共通の作り物(registerAuthListener)を使い、
 * 「何もしない作り物」には置き換えない(2026-11-29 決定)。
 *
 * 作り物にするのは次の2点だけ(CLAUDE.md「画面テストは本物のつなぎ方」、problem P-216)。
 * - Firestore の SDK(@react-native-firebase/firestore・/app)
 * - サーバーへの送信の口(@react-native-firebase/functions。recordStudyEvent を呼ぶところ)
 * これにより、実物の studyEventQueue・storage・homeDataRepository・studyEventSender
 * (enqueueAndSendStudyEvent・flushStudyEventQueue)・ホーム・タイマーの画面を通して確かめる
 * (8-6f-3 で入れた mergePendingLocalSessions・loadPendingStopSessionIds・loadLocalSessions の
 * 足し算も、実物のまま通る)。
 *
 * activeGoalRepository は fetchActiveGoalId(studyEventSender が goalId を得るために呼ぶ)だけ実物にし、
 * fetchActiveGoalDailyTargets(タイマー画面の進捗バー用。この確認の対象外)はこれまでどおり作り物にする。
 * StudySync・checkEnabledRepository・lockscreenSync は、home.test.tsx・timer.test.tsx と同じ範囲で
 * モックにする(端末とサーバーの橋渡しのうち、この確認に関係しない部分)。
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
// fetchActiveGoalId は実物(studyEventSender が goalId を得るために呼ぶ。@react-native-firebase/firestore 経由で
// 下の mockFsGetDoc が答える)。fetchActiveGoalDailyTargets だけ作り物にする(この確認の対象外)
jest.mock('@/features/goals/activeGoalRepository', () => ({
  ...jest.requireActual<typeof import('@/features/goals/activeGoalRepository')>('@/features/goals/activeGoalRepository'),
  fetchActiveGoalDailyTargets: jest.fn(),
}));
jest.mock('@/features/goals/replaceGoalRepository', () => ({ replaceGoal: jest.fn() }));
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

// Firestore の SDK(jest.setup.ts の既定モックは getDocs・collection・where を持たないため、
// homeDataRepository.test.ts と同じ形でこのファイルだけ上書きする)
const mockFsDoc = jest.fn((_db: unknown, ...path: string[]) => path.join('/'));
const mockFsGetDoc = jest.fn();
const mockFsGetDocs = jest.fn();
jest.mock('@react-native-firebase/firestore', () => ({
  getFirestore: jest.fn(() => ({})),
  doc: mockFsDoc,
  getDoc: mockFsGetDoc,
  collection: jest.fn((_db: unknown, ...path: string[]) => path.join('/')),
  where: jest.fn(),
  query: jest.fn((ref: unknown) => ref),
  getDocs: mockFsGetDocs,
}));

// サーバーへの送信の口(recordStudyEvent を呼ぶところ)。呼ばれた内容に応じて、下の serverSessionDocs
// (「サーバーに記録された」ことを表す作り物の保存先)を更新する
const mockRecordStudyEventCallable = jest.fn();
jest.mock('@react-native-firebase/functions', () => ({
  getFunctions: jest.fn(() => ({})),
  httpsCallable: jest.fn(() => mockRecordStudyEventCallable),
}));

const UID = 'timer-home-integration-user';
const GOAL_ID = 'existing-goal';

type ServerSessionDoc = { id: string; data: Record<string, unknown> };

let userDoc: Record<string, unknown>;
let goalDoc: Record<string, unknown>;
let serverSessionDocs: ServerSessionDoc[];

/** recordStudyEvent が成功した体で、サーバー側の sessions/{sessionId} を作り物の保存先に反映する */
function applyRecordedEvent(payload: Record<string, unknown>): void {
  const sessionId = payload.sessionId as string;
  if (payload.action === 'start') {
    serverSessionDocs = [
      ...serverSessionDocs.filter((doc) => doc.id !== sessionId),
      {
        id: sessionId,
        data: {
          goalId: payload.goalId,
          startAt: payload.clientTimeMs,
          stopAt: null,
          checkEnabled: payload.checkEnabled === true,
          confirmations: [],
        },
      },
    ];
  } else if (payload.action === 'stop') {
    serverSessionDocs = serverSessionDocs.map((doc) =>
      doc.id === sessionId ? { ...doc, data: { ...doc.data, stopAt: payload.clientTimeMs } } : doc);
  }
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
  jest.mocked(fetchActiveGoalDailyTargets).mockResolvedValue({ minDailyMinutes: 60, goalDailyMinutes: 120 });
  mockFetchCheckEnabled.mockResolvedValue(false);

  userDoc = { activeGoalId: GOAL_ID };
  goalDoc = { type: 'exam', startDate: '2026-11-01', examDate: '2099-01-01', targetHours: 10 };
  serverSessionDocs = [];
  mockFsGetDoc.mockImplementation(async (ref: string) => {
    if (ref === `users/${UID}`) return { exists: () => true, data: () => userDoc };
    if (ref === `users/${UID}/goals/${GOAL_ID}`) return { exists: () => true, data: () => goalDoc };
    return { exists: () => false, data: () => undefined };
  });
  mockFsGetDocs.mockImplementation(async (ref: string) => ({
    docs: ref === `users/${UID}/sessions`
      ? serverSessionDocs.map(({ id, data }) => ({ id, data: () => data }))
      : [],
  }));
  // 既定: 送信はすぐ成功する(サーバー側の保存先にすぐ反映する)
  mockRecordStudyEventCallable.mockImplementation(async (payload: Record<string, unknown>) => {
    applyRecordedEvent(payload);
    return { data: undefined };
  });
});

afterEach(async () => {
  await cleanup();
  await AsyncStorage.clear();
  jest.useRealTimers();
});

describe('3-E2E-6b: ログイン済みの起動 → ホーム → タイマーの開始・停止 → ホームの今日の勉強時間', () => {
  it('止めてすぐホームのタブへ切り替えても積み上げに反映され、送信完了後も二重に数えない(8-6f-3・8-6f-4・problem P-214・P-216)', async () => {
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

    // 開始の送信が、実物の studyEventSender → studyEventQueue → サーバーへの送信の口まで届いたことを確かめる
    await waitFor(() => expect(mockRecordStudyEventCallable).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'start', clientTimeMs: startAt, goalId: GOAL_ID }),
    ));

    await act(async () => { jest.advanceTimersByTime(60_000); });
    await waitFor(() =>
      expect(screen.getByTestId('timer-elapsed-text').props.children).toBe('00:01:00'));
    expect(screen.getByTestId('timer-today-total-text').props.children).toBe('今日の勉強時間 0時間1分');

    // 「停止」の送信がサーバーに届く前に(圏外・送信中)、すぐホームのタブへ切り替える状況を作る
    let releaseStopSend: () => void = () => {};
    const stopSendGate = new Promise<void>((resolve) => { releaseStopSend = resolve; });
    mockRecordStudyEventCallable.mockImplementation(async (payload: Record<string, unknown>) => {
      await stopSendGate;
      applyRecordedEvent(payload);
      return { data: undefined };
    });

    const stopAt = Date.now();
    await fireEvent.press(screen.getByTestId('timer-toggle-button'));
    await waitFor(() => expect(screen.queryByTestId('timer-status-text')).toBeNull());
    expect(screen.getByTestId('timer-elapsed-text').props.children).toBe('00:00:00');
    expect(screen.getByTestId('timer-today-total-text').props.children).toBe('今日の勉強時間 0時間1分');
    await waitFor(() => expect(mockRecordStudyEventCallable).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'stop', clientTimeMs: stopAt }),
    ));

    // 送信が止まっている間にさらに時間が進む(サーバーはまだ stopAt=null のまま「計測中」を返す)。
    // 8-6f-3 の足し算(mergePendingLocalSessions)がなければ、サーバーの「計測中」の分がこの時点の
    // 今(advance 後)まで数えられてしまい、積み上げが本当の1分より増えてしまう
    await act(async () => { jest.advanceTimersByTime(3 * 60_000); });

    await fireEvent.press(screen.getByText('ホーム'));
    await waitFor(() =>
      expect(screen.getByTestId('home-accumulated-text').props.children).toBe('0時間1分'));
    expect(screen.getByTestId('home-screen')).toBeTruthy();

    // 送信が完了する(サーバーが停止時刻を確定する)
    releaseStopSend();
    await waitFor(async () => {
      const pending = await loadPendingStopSessionIds(UID);
      expect(pending.size).toBe(0);
    });

    // 送信完了後にもう一度ホームを開いても、同じ1分のまま(端末の記録とサーバーの記録を二重に数えない)
    await fireEvent.press(screen.getByText('タイマー'));
    await fireEvent.press(screen.getByText('ホーム'));
    await waitFor(() =>
      expect(screen.getByTestId('home-accumulated-text').props.children).toBe('0時間1分'));
  });

  it('アプリを開かずロック画面(Swift)だけで開始・停止した未送信の計測もホームの積み上げに入り、' +
    '送られた後は二重にならない(10-2b・10-2c・problem P-215)', async () => {
    // アプリを一切開かないままロック画面の操作だけで完結した計測(サーバー・JSの送信待ちどちらにも無い)を、
    // Swift の送信待ち(StudySyncQueue。10-2b の getPendingStudyEvents)に見立てる
    const lockStopAt = Date.now();
    const lockStartAt = lockStopAt - 5 * 60_000; // 5分
    jest.mocked(StudySync.getPendingStudyEvents).mockReturnValue([
      {
        sessionId: 'lockscreen-only-session', goalId: GOAL_ID, action: 'start',
        clientTimeMs: lockStartAt, idempotencyKey: 'lock-start-key', checkEnabled: true,
      },
      {
        sessionId: 'lockscreen-only-session', goalId: GOAL_ID, action: 'stop',
        clientTimeMs: lockStopAt, idempotencyKey: 'lock-stop-key',
      },
    ]);

    const { result } = await renderApp('/');
    await waitFor(() => expect(result.getPathname()).toBe('/home'));
    await waitFor(() => screen.getByTestId('home-screen'));
    await waitFor(() =>
      expect(screen.getByTestId('home-accumulated-text').props.children).toBe('0時間5分'));

    // 送信が完了した状況(Swift の送信待ちは空になり、サーバーの sessions に記録が残る)を作る
    jest.mocked(StudySync.getPendingStudyEvents).mockReturnValue([]);
    serverSessionDocs = [
      {
        id: 'lockscreen-only-session',
        data: { goalId: GOAL_ID, startAt: lockStartAt, stopAt: lockStopAt, checkEnabled: true, confirmations: [] },
      },
    ];

    // もう一度ホームを開いても、同じ5分のまま(届いた後は二重に足さない)
    await fireEvent.press(screen.getByText('タイマー'));
    await fireEvent.press(screen.getByText('ホーム'));
    await waitFor(() =>
      expect(screen.getByTestId('home-accumulated-text').props.children).toBe('0時間5分'));
  });

  it('目標を切り替えた後にSwift側へ残っていた古いgoalId宛ての未送信操作は、今の目標の積み上げに' +
    '混ざらない(10-2c差し戻し)', async () => {
    const NEW_GOAL_ID = 'goal-after-switch';
    userDoc = { activeGoalId: NEW_GOAL_ID };
    const newGoalDoc = { type: 'exam', startDate: '2026-11-01', examDate: '2099-01-01', targetHours: 10 };
    mockFsGetDoc.mockImplementation(async (ref: string) => {
      if (ref === `users/${UID}`) return { exists: () => true, data: () => userDoc };
      if (ref === `users/${UID}/goals/${NEW_GOAL_ID}`) return { exists: () => true, data: () => newGoalDoc };
      return { exists: () => false, data: () => undefined };
    });

    // 切り替え前(旧目標 GOAL_ID)にロック画面だけで開始・停止した、まだ届いていない計測
    const lockStopAt = Date.now();
    const lockStartAt = lockStopAt - 5 * 60_000; // 5分
    jest.mocked(StudySync.getPendingStudyEvents).mockReturnValue([
      {
        sessionId: 'old-goal-lock-session', goalId: GOAL_ID, action: 'start',
        clientTimeMs: lockStartAt, idempotencyKey: 'old-goal-lock-start-key', checkEnabled: true,
      },
      {
        sessionId: 'old-goal-lock-session', goalId: GOAL_ID, action: 'stop',
        clientTimeMs: lockStopAt, idempotencyKey: 'old-goal-lock-stop-key',
      },
    ]);

    const { result } = await renderApp('/');
    await waitFor(() => expect(result.getPathname()).toBe('/home'));
    await waitFor(() => screen.getByTestId('home-screen'));
    // 旧目標(GOAL_ID)宛ての未送信計測は、今の目標(NEW_GOAL_ID)の積み上げに混ざらない
    expect(screen.getByTestId('home-accumulated-text').props.children).toBe('0時間0分');
  });
});
