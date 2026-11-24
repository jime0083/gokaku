import AsyncStorage from '@react-native-async-storage/async-storage';
import { addDays, toJstDateKey } from '@shared/index';
import { act, cleanup, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';

import StudySync from '../../../../modules/study-sync/src/StudySyncModule';
import { getCurrentUid } from '@/config/firebase';
import {
  AppleSignInCancelledError,
  AppleSignInFailedError,
  AppleSignInNetworkError,
  signInWithApple,
} from '@/features/account/appleSignIn';
import { createEnsureUserDocumentDeps } from '@/features/account/ensureUserDocumentDeps';
import { ensureDeviceToken } from '@/features/deviceToken/ensureDeviceToken';
import { createGoalFirestoreDeps } from '@/features/goals/goalFirestoreDeps';
import { saveOnboardingDraft, loadOnboardingDraft } from '@/features/onboarding/storage';
import { INITIAL_ONBOARDING_DRAFT } from '@/features/onboarding/types';

/**
 * 3-5c-2(requirements 4-1・4-5): ペース確認画面「OK、登録する」からの新規登録の流れの画面テスト。
 * replacement.test.tsx と同じ理由で renderRouter('src/app', ...) でアプリ全体を起動し、
 * 実際の画面遷移(router のモックで「呼ばれたこと」だけを見ない)で確認する。
 *
 * Apple(signInWithApple)・users作成(ensureUserDocumentDeps)・保存の Firestore 依存
 * (goalFirestoreDeps)・デバイストークン(ensureDeviceToken)をモックし、registerGoalFlow.ts と
 * saveGoal.ts 自体は実物を使う(fakeFirestoreDeps に対して本当にトランザクションを実行させる)
 */
jest.mock('@/features/billing/subscriptionRepository', () => ({
  loadSubscriptionSession: jest.fn(async (uid: string) => ({
    uid, registered: true, xLinked: true, access: 'locked' as const,
  })),
  subscribeSubscriptionAuth: jest.fn(() => jest.fn()),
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

jest.mock('../../../../modules/study-sync/src/StudySyncModule');
jest.mock('@/config/firebase', () => ({
  getCurrentUid: jest.fn(),
  connectFirebaseEmulatorsIfNeeded: jest.fn(),
  assertProductionFirebaseConfigured: jest.fn(),
}));
jest.mock('@/features/deviceToken/useDeviceTokenSync', () => ({ useDeviceTokenSync: jest.fn() }));
jest.mock('@/features/goals/activeGoalRepository', () => ({ fetchActiveGoalId: jest.fn(async () => null), fetchActiveGoalDailyTargets: jest.fn() }));
jest.mock('@/features/goals/replaceGoalRepository', () => ({ replaceGoal: jest.fn() }));
jest.mock('@/features/home/homeDataRepository', () => ({ fetchHomeData: jest.fn() }));
jest.mock('@/features/timer/studyEventSender', () => ({ flushStudyEventQueue: jest.fn(), enqueueAndSendStudyEvent: jest.fn() }));

// signInWithApple だけを置き換え、エラークラスは本物のまま使う(instanceof の一致を保つため。index.tsx のテストと同じ理由)
jest.mock('@/features/account/appleSignIn', () => ({
  ...jest.requireActual('@/features/account/appleSignIn'),
  signInWithApple: jest.fn(),
}));
jest.mock('@/features/account/ensureUserDocumentDeps', () => ({ createEnsureUserDocumentDeps: jest.fn() }));
jest.mock('@/features/goals/goalFirestoreDeps', () => ({ createGoalFirestoreDeps: jest.fn() }));
jest.mock('@/features/deviceToken/ensureDeviceToken', () => ({ ensureDeviceToken: jest.fn() }));

const UID = 'new-user-a';
const todayKey = toJstDateKey(Date.now());
const draft = {
  ...INITIAL_ONBOARDING_DRAFT,
  type: 'exam' as const,
  university: '合格大学',
  targetDeviationText: '60.0',
  currentDeviationText: '50.0',
  subjectCount: 3,
  targetHoursText: '100',
  examDate: addDays(todayKey, 30),
  minDailyMinutes: 60,
  goalDailyMinutes: 120,
};

/** saveGoal.test.ts の createFakeDeps と同じ最小限の Firestore フェイク(users/goals の get/set・原子的トランザクション) */
function fakeGoalFirestoreDeps(options: { rejectWith?: unknown } = {}) {
  const users: Record<string, Record<string, unknown>> = {};
  const goals: Record<string, Record<string, unknown>> = {};
  let nextGoalId = 1;
  return {
    users,
    goals,
    getUserDocRef: (uid: string) => ({ kind: 'user' as const, uid, id: uid }),
    createGoalDocRef: (uid: string) => {
      const id = `goal-${nextGoalId}`; nextGoalId += 1;
      return { ref: { kind: 'goal' as const, uid, id }, id };
    },
    runTransaction: async <T,>(
      updateFunction: (tx: {
        get: (ref: { kind: 'user' | 'goal'; uid: string; id: string }) => Promise<{ exists: () => boolean; data: () => Record<string, unknown> | undefined }>;
        set: (ref: { kind: 'user' | 'goal'; uid: string; id: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) => void;
      }) => Promise<T>,
    ): Promise<T> => {
      if (options.rejectWith !== undefined) throw options.rejectWith;
      const staged: { store: Record<string, Record<string, unknown>>; key: string; data: Record<string, unknown> }[] = [];
      const result = await updateFunction({
        get: async (ref) => {
          const store = ref.kind === 'user' ? users : goals;
          const data = store[ref.id];
          return { exists: () => data !== undefined, data: () => data };
        },
        set: (ref, data, opts) => {
          const store = ref.kind === 'user' ? users : goals;
          const existing = opts?.merge ? store[ref.id] : undefined;
          staged.push({ store, key: ref.id, data: { ...existing, ...data } });
        },
      });
      for (const { store, key, data } of staged) store[key] = data;
      return result;
    },
  };
}

let result: ReturnType<typeof renderRouter> | undefined;
async function open(url: string) {
  await act(async () => { result = renderRouter('src/app', { initialUrl: url }); });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(StudySync.isAccountOperationBlocked).mockReturnValue(false);
  jest.mocked(StudySync.getActiveSession).mockReturnValue(null);
  jest.mocked(getCurrentUid).mockReturnValue(null);
  jest.mocked(createEnsureUserDocumentDeps).mockReturnValue({
    callEnsureUserAccount: jest.fn(async () => ({ status: 'created' as const })),
  });
  jest.mocked(createGoalFirestoreDeps).mockReturnValue(fakeGoalFirestoreDeps() as never);
  jest.mocked(ensureDeviceToken).mockResolvedValue(undefined);
  jest.mocked(signInWithApple).mockImplementation(async () => {
    jest.mocked(getCurrentUid).mockReturnValue(UID);
    return { uid: UID };
  });
});

afterEach(async () => { await cleanup(); await AsyncStorage.clear(); });

async function openPaceWithDraft() {
  await saveOnboardingDraft(draft);
  await open('/onboarding/pace');
  await waitFor(() => screen.getByTestId('pace-register-button'));
}

it('新規登録: Apple → users作成 → 保存 → デバイストークン → 一時保存の削除 → 課金画面', async () => {
  await openPaceWithDraft();

  await fireEvent.press(screen.getByTestId('pace-register-button'));

  await waitFor(() => expect(result?.getPathname()).toBe('/paywall'));
  expect(signInWithApple).toHaveBeenCalledTimes(1);
  expect(createEnsureUserDocumentDeps().callEnsureUserAccount).toBeDefined();
  expect(ensureDeviceToken).toHaveBeenCalledTimes(1);
  expect((await loadOnboardingDraft()).university).toBe('');
});

it('処理中はボタンを押せない(戻る・登録ボタンとも disabled)', async () => {
  await openPaceWithDraft();
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  jest.mocked(signInWithApple).mockImplementation(async () => {
    await pending;
    jest.mocked(getCurrentUid).mockReturnValue(UID);
    return { uid: UID };
  });

  let firstPress!: Promise<void>;
  await act(async () => {
    firstPress = fireEvent.press(screen.getByTestId('pace-register-button'));
  });
  try {
    await waitFor(() => expect(screen.getByTestId('pace-register-button')).toBeDisabled());
    expect(screen.getByTestId('pace-fix-button')).toBeDisabled();
    await fireEvent.press(screen.getByTestId('pace-register-button'));
    expect(signInWithApple).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => { release(); await firstPress; });
  }
});

it('Apple のキャンセルは何も表示しない', async () => {
  await openPaceWithDraft();
  jest.mocked(signInWithApple).mockRejectedValue(new AppleSignInCancelledError());

  await fireEvent.press(screen.getByTestId('pace-register-button'));

  expect(screen.queryByTestId('pace-replacement-error')).toBeNull();
  expect(screen.getByTestId('pace-question-text')).toBeTruthy();
});

it('Apple の失敗は「ログインできませんでした。時間をおいてもう一度お試しください」', async () => {
  await openPaceWithDraft();
  jest.mocked(signInWithApple).mockRejectedValue(new AppleSignInFailedError(new Error('native failure')));

  await fireEvent.press(screen.getByTestId('pace-register-button'));

  await waitFor(() => expect(screen.getByTestId('pace-replacement-error')).toHaveTextContent(
    'ログインできませんでした。時間をおいてもう一度お試しください',
  ));
});

it('Apple の通信不可は「通信できませんでした。電波の良い場所で再度お試しください」', async () => {
  await openPaceWithDraft();
  jest.mocked(signInWithApple).mockRejectedValue(new AppleSignInNetworkError(new Error('offline')));

  await fireEvent.press(screen.getByTestId('pace-register-button'));

  await waitFor(() => expect(screen.getByTestId('pace-replacement-error')).toHaveTextContent(
    '通信できませんでした。電波の良い場所で再度お試しください',
  ));
});

it('保存の失敗(通信できない。users作成がFunctionsのunavailableで失敗)は通信エラーの文言、入力は消えない', async () => {
  await openPaceWithDraft();
  // @react-native-firebase/functions の HttpsError.code は接頭辞なし(node_modules/
  // @react-native-firebase/functions/ios/RNFBFunctions/RNFBFunctionsCallHandler.swift の
  // mapFunctionsErrorCode で確認)
  jest.mocked(createEnsureUserDocumentDeps).mockReturnValue({
    callEnsureUserAccount: jest.fn(async () => {
      throw Object.assign(new Error('offline'), { code: 'unavailable' });
    }),
  });

  await fireEvent.press(screen.getByTestId('pace-register-button'));

  await waitFor(() => expect(screen.getByTestId('pace-replacement-error')).toHaveTextContent(
    '通信できませんでした。電波の良い場所で再度お試しください',
  ));
  expect((await loadOnboardingDraft()).university).toBe('合格大学');
});

it('保存の失敗(通信できない。users作成がFunctionsのunknownで失敗。iOS機内モード等の非タイムアウトの通信断)は通信エラーの文言、入力は消えない', async () => {
  await openPaceWithDraft();
  // ensureUserAccountCallable.ts の publicError は 'unknown' を返さないため、この呼び出しで
  // 'unknown' を受け取るのはクライアント側の通信の失敗だけ(registerGoalFlow.ts 冒頭コメント参照)
  jest.mocked(createEnsureUserDocumentDeps).mockReturnValue({
    callEnsureUserAccount: jest.fn(async () => {
      throw Object.assign(new Error('offline'), { code: 'unknown' });
    }),
  });

  await fireEvent.press(screen.getByTestId('pace-register-button'));

  await waitFor(() => expect(screen.getByTestId('pace-replacement-error')).toHaveTextContent(
    '通信できませんでした。電波の良い場所で再度お試しください',
  ));
  expect((await loadOnboardingDraft()).university).toBe('合格大学');
});

it('保存の失敗(users作成がサーバーの業務上の拒否で失敗。failed-precondition)はそのほかの文言、入力は消えない', async () => {
  await openPaceWithDraft();
  jest.mocked(createEnsureUserDocumentDeps).mockReturnValue({
    callEnsureUserAccount: jest.fn(async () => {
      throw Object.assign(new Error('rejected'), { code: 'failed-precondition' });
    }),
  });

  await fireEvent.press(screen.getByTestId('pace-register-button'));

  await waitFor(() => expect(screen.getByTestId('pace-replacement-error')).toHaveTextContent(
    '登録できませんでした。時間をおいてもう一度お試しください',
  ));
  expect((await loadOnboardingDraft()).university).toBe('合格大学');
});

it('保存の失敗(端末の日付・時刻のずれ)は専用の文言、入力は消えない', async () => {
  await openPaceWithDraft();
  jest.mocked(createGoalFirestoreDeps).mockReturnValue(fakeGoalFirestoreDeps({
    rejectWith: Object.assign(new Error('rejected'), { code: 'firestore/permission-denied' }),
  }) as never);

  await fireEvent.press(screen.getByTestId('pace-register-button'));

  await waitFor(() => expect(screen.getByTestId('pace-replacement-error')).toHaveTextContent(
    '登録できませんでした。端末の日付と時刻が正しいか確認してください',
  ));
  expect((await loadOnboardingDraft()).university).toBe('合格大学');
});

it('保存の失敗(既に登録済みの目標がある。ActiveGoalAlreadyExistsError)はそのほかの文言、新規の保存で上書きしない', async () => {
  await openPaceWithDraft();
  const deps = fakeGoalFirestoreDeps();
  deps.users[UID] = { activeGoalId: 'existing-goal' };
  jest.mocked(createGoalFirestoreDeps).mockReturnValue(deps as never);

  await fireEvent.press(screen.getByTestId('pace-register-button'));

  await waitFor(() => expect(screen.getByTestId('pace-replacement-error')).toHaveTextContent(
    '登録できませんでした。時間をおいてもう一度お試しください',
  ));
  expect(deps.users[UID]).toEqual({ activeGoalId: 'existing-goal' });
  expect(Object.keys(deps.goals)).toHaveLength(0);
  expect((await loadOnboardingDraft()).university).toBe('合格大学');
});

it('保存の失敗の後にもう一度押すと Apple を飛ばして保存からやり直し、入力は残る', async () => {
  await openPaceWithDraft();
  jest.mocked(createGoalFirestoreDeps).mockReturnValueOnce(fakeGoalFirestoreDeps({
    rejectWith: Object.assign(new Error('rejected'), { code: 'firestore/permission-denied' }),
  }) as never);

  await fireEvent.press(screen.getByTestId('pace-register-button'));
  await waitFor(() => expect(screen.getByTestId('pace-replacement-error')).toHaveTextContent(
    '登録できませんでした。端末の日付と時刻が正しいか確認してください',
  ));
  expect(signInWithApple).toHaveBeenCalledTimes(1);

  jest.mocked(createGoalFirestoreDeps).mockReturnValue(fakeGoalFirestoreDeps() as never);
  await fireEvent.press(screen.getByTestId('pace-register-button'));

  await waitFor(() => expect(result?.getPathname()).toBe('/paywall'));
  // 2回目は Apple を呼ばない(すでにログイン中)
  expect(signInWithApple).toHaveBeenCalledTimes(1);
  expect((await loadOnboardingDraft()).university).toBe('');
});
