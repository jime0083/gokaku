import AsyncStorage from '@react-native-async-storage/async-storage';
import { addDays, toJstDateKey } from '@shared/index';
import { act, cleanup, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';

import StudySync from '../../../../modules/study-sync/src/StudySyncModule';
import { AccountLinkFailedError, linkPendingCredential, verifyAccountLinkSafety } from '@/features/account/accountLink';
import { getCurrentUid } from '@/config/firebase';
import {
  AppleSignInAccountExistsError,
  AppleSignInCancelledError,
  AppleSignInFailedError,
  AppleSignInNetworkError,
  signInWithApple,
} from '@/features/account/appleSignIn';
import { createEnsureUserDocumentDeps } from '@/features/account/ensureUserDocumentDeps';
import {
  GoogleSignInAccountExistsError,
  GoogleSignInCancelledError,
  GoogleSignInFailedError,
  GoogleSignInNetworkError,
  signInWithGoogle,
} from '@/features/account/googleSignIn';
import {
  loadSubscriptionSession, subscribeSubscriptionAuth,
} from '@/features/billing/subscriptionRepository';
import { ensureDeviceToken } from '@/features/deviceToken/ensureDeviceToken';
import { fetchActiveGoalId } from '@/features/goals/activeGoalRepository';
import { createGoalFirestoreDeps } from '@/features/goals/goalFirestoreDeps';
import { replaceGoal as replaceGoalCore } from '@/features/goals/replaceGoal';
import { replaceGoal } from '@/features/goals/replaceGoalRepository';
import { GoalRejectedByServerError } from '@/features/goals/saveGoal';
import { fetchHomeData } from '@/features/home/homeDataRepository';
import { saveOnboardingDraft, loadOnboardingDraft } from '@/features/onboarding/storage';
import { INITIAL_ONBOARDING_DRAFT } from '@/features/onboarding/types';
import { xLinkApi } from '@/features/xLink/xLinkApi';

/**
 * 3-5c-2(requirements 4-1・4-5): ペース確認画面「OK、登録する」からの新規登録の流れの画面テスト。
 * replacement.test.tsx と同じ理由で renderRouter('src/app', ...) でアプリ全体を起動し、
 * 実際の画面遷移(router のモックで「呼ばれたこと」だけを見ない)で確認する。
 *
 * Apple(signInWithApple)・users作成(ensureUserDocumentDeps)・保存の Firestore 依存
 * (goalFirestoreDeps)・デバイストークン(ensureDeviceToken)をモックし、registerGoalFlow.ts と
 * saveGoal.ts 自体は実物を使う(fakeFirestoreDeps に対して本当にトランザクションを実行させる)
 */
// SubscriptionBoundary.test.tsx の switchAuthUid と同じ理由(loadSubscriptionSession・
// subscribeSubscriptionAuth の実際の挙動を模す)。実装(mockImplementation)は beforeEach で
// 都度設定し直す(3-5c-3a review で判明: ここで実装を固定すると jest.clearAllMocks() では
// 消えず、あるテストの mockResolvedValue が後続のテストへ持ち越されてしまう)
jest.mock('@/features/billing/subscriptionRepository', () => ({
  loadSubscriptionSession: jest.fn(),
  subscribeSubscriptionAuth: jest.fn(),
}));
// SubscriptionBoundary が起動時(mode='startup')に呼ぶ未完了購入の復旧。
// 本物は expo-iap 等のネイティブ依存を読み込むため、この画面テストでは何もしない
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
// 3-5c-3a(P-188)の修正で /home・/x-link へ実際に進めるようになったため、両画面が
// 最小限に必要とする依存を SubscriptionBoundary.test.tsx と同じ形でモックする
jest.mock('@/features/xLink/xLinkApi', () => ({ xLinkApi: { getPending: jest.fn() } }));
jest.mock('@/features/xLink/openXAuthorization', () => ({ openXAuthorization: jest.fn() }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'MockIonicons' }));
jest.mock('@/features/xLink/relinkIntentStorage', () => ({
  loadRelinkIntent: jest.fn(async () => false),
  saveRelinkIntent: jest.fn(async () => {}),
  clearRelinkIntent: jest.fn(async () => {}),
}));

// signInWithApple・signInWithGoogle だけを置き換え、エラークラスは本物のまま使う(instanceof の一致を
// 保つため。index.tsx のテストと同じ理由)
jest.mock('@/features/account/appleSignIn', () => ({
  ...jest.requireActual('@/features/account/appleSignIn'),
  signInWithApple: jest.fn(),
}));
jest.mock('@/features/account/googleSignIn', () => ({
  ...jest.requireActual('@/features/account/googleSignIn'),
  signInWithGoogle: jest.fn(),
}));
// 本人確認の安全確認・つなぐ処理(ネイティブの @react-native-firebase/auth を直接呼ぶ)は、
// appleAccountAdapter.ts の reauthenticateAndRevoke と同じ理由で、その実際の動き自体は
// accountLink.test.ts(ユニットテスト)で確かめる。ここでは呼ばれ方(引数)だけを確かめる
jest.mock('@/features/account/accountLink', () => ({
  ...jest.requireActual('@/features/account/accountLink'),
  verifyAccountLinkSafety: jest.fn(),
  linkPendingCredential: jest.fn(),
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

/**
 * 3-5c-3a(P-188)の修正で到達できるようになった /home 画面が最小限必要とするデータ
 * (replacement.test.tsx の home フィクスチャと同じ形)
 */
const homeGoal = {
  type: 'exam' as const,
  university: '合格大学',
  targetDeviation: 60.0,
  currentDeviation: 50.0,
  subjectCount: 3,
  targetHours: 100,
  examDate: addDays(todayKey, 30),
  minDailyMinutes: 60,
  goalDailyMinutes: 120,
  startDate: todayKey,
  status: 'active' as const,
  createdAt: 1,
  estimatedHours: null,
};
const home = {
  goalId: 'existing-goal', goal: homeGoal, goalName: { type: 'exam' as const },
  dailyResults: [], sessions: [], notice: null, restScheduleInvalid: false, showMediaRelinkNotice: false,
};

/**
 * saveGoal.test.ts の createFakeDeps と同じ最小限の Firestore フェイク(users/goals の get/set・原子的トランザクション)。
 * getGoalDocRef・update は 3-5c-3 で、既存の目標の入れ替え(replaceGoal。features/goals/replaceGoal.ts)を
 * 同じ users/goals ストアに対して本物のまま実行するために追加した(入れ替え後の履歴(status: replaced)を
 * 実際の replaceGoal のロジックで確認するため。replaceGoalRepository はモックのまま、このフェイクを
 * 使って実コアを呼び出す)
 */
function fakeGoalFirestoreDeps(options: { rejectWith?: unknown } = {}) {
  const users: Record<string, Record<string, unknown>> = {};
  const goals: Record<string, Record<string, unknown>> = {};
  let nextGoalId = 1;
  type Ref = { kind: 'user' | 'goal'; uid: string; id: string };
  return {
    users,
    goals,
    getUserDocRef: (uid: string): Ref => ({ kind: 'user' as const, uid, id: uid }),
    getGoalDocRef: (uid: string, id: string): Ref => ({ kind: 'goal' as const, uid, id }),
    createGoalDocRef: (uid: string) => {
      const id = `goal-${nextGoalId}`; nextGoalId += 1;
      return { ref: { kind: 'goal' as const, uid, id } as Ref, id };
    },
    runTransaction: async <T,>(
      updateFunction: (tx: {
        get: (ref: Ref) => Promise<{ exists: () => boolean; data: () => Record<string, unknown> | undefined }>;
        set: (ref: Ref, data: Record<string, unknown>, opts?: { merge?: boolean }) => void;
        update: (ref: Ref, data: Record<string, unknown>) => void;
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
        update: (ref, data) => {
          const store = ref.kind === 'user' ? users : goals;
          staged.push({ store, key: ref.id, data: { ...(store[ref.id] ?? {}), ...data } });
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

// SubscriptionBoundary.test.tsx の switchAuthUid と同じ仕組み(3-5c-3a review・P-188)。
// 本物の signInWithApple は Firebase Auth の現在のユーザーを変え、それが
// onAuthStateChanged(subscribeSubscriptionAuth)で SubscriptionBoundary に伝わる。
// ここではその2段を1つの関数で模す
const authListeners = new Set<(uid: string | null) => void>();
function switchAuthUid(uid: string | null) {
  jest.mocked(getCurrentUid).mockReturnValue(uid);
  for (const listener of authListeners) listener(uid);
}

beforeEach(() => {
  jest.clearAllMocks();
  authListeners.clear();
  jest.mocked(StudySync.isAccountOperationBlocked).mockReturnValue(false);
  jest.mocked(StudySync.getActiveSession).mockReturnValue(null);
  jest.mocked(getCurrentUid).mockReturnValue(null);
  jest.mocked(createEnsureUserDocumentDeps).mockReturnValue({
    callEnsureUserAccount: jest.fn(async () => ({ status: 'created' as const })),
  });
  jest.mocked(createGoalFirestoreDeps).mockReturnValue(fakeGoalFirestoreDeps() as never);
  jest.mocked(ensureDeviceToken).mockResolvedValue(undefined);
  jest.mocked(subscribeSubscriptionAuth).mockImplementation((listener) => {
    authListeners.add(listener);
    return () => { authListeners.delete(listener); };
  });
  // jest.clearAllMocks() は mockResolvedValue で固定した戻り値までは消さないため、
  // ここで都度既定値を設定し直す(3-5c-3a review で判明。あるテストの上書きが
  // 後続のテストへ持ち越されないようにする)。
  // registered: false が既定値: この画面テストの既定は deps.users[UID] に既存の目標がない
  // 新規ユーザーで、保存(saveGoal)の前の実際の状態は registered: false(activeGoalId なし。
  // subscriptionRepository.ts)。登録済みの目標がある(衝突する)テストは、実際の状態どおり
  // registeredSession() で registered: true にする(problem P-189。以前はこの既定値で衝突を避けていた)
  jest.mocked(loadSubscriptionSession).mockResolvedValue({
    uid: UID, registered: false, xLinked: false, access: 'locked' as const,
  });
  jest.mocked(signInWithApple).mockImplementation(async () => {
    switchAuthUid(UID);
    return { uid: UID, email: null };
  });
  jest.mocked(signInWithGoogle).mockImplementation(async () => {
    switchAuthUid(UID);
    return { uid: UID, email: null };
  });
  jest.mocked(verifyAccountLinkSafety).mockResolvedValue(undefined);
  jest.mocked(linkPendingCredential).mockResolvedValue(undefined);
  // /home・/x-link へ実際に進めるようになったため(3-5c-3a・P-188)、両画面が
  // 最小限必要とするデータの既定値を用意する
  jest.mocked(fetchHomeData).mockResolvedValue({ status: 'ok', data: home });
  jest.mocked(xLinkApi.getPending).mockResolvedValue({ pending: null });
});

afterEach(async () => { await cleanup(); await AsyncStorage.clear(); });

/**
 * 登録済みの目標がある(users/{uid}.activeGoalId がある)アカウントの実際の契約の状態
 * (subscriptionRepository.ts の registered は activeGoalId の有無。problem P-189)
 */
function registeredSession(access: 'allowed' | 'locked', xLinked = false) {
  jest.mocked(loadSubscriptionSession).mockResolvedValue({
    uid: UID, registered: true, xLinked, access,
  });
}

/**
 * requirements 4-1「ログインの方法」(2026-12-07。problem P-203)。未ログインで「OK、登録する」を
 * 押すと「ログインして登録する」が重なって表示される(3-11c)。選んだ方法のボタンを押して登録を
 * 進める。すでにログイン中(保存の失敗の後のやり直し等)は重ねた表示が出ないため、その場合は
 * 何もしない(register() が直接呼ばれる)
 */
async function pressRegisterButton(method: 'google' | 'apple' = 'apple') {
  await fireEvent.press(screen.getByTestId('pace-register-button'));
  if (screen.queryByTestId('pace-login-picker')) {
    await fireEvent.press(
      screen.getByTestId(method === 'google' ? 'pace-login-google-button' : 'pace-login-apple-button'),
    );
  }
}

async function openPaceWithDraft() {
  await saveOnboardingDraft(draft);
  await open('/onboarding/pace');
  await waitFor(() => screen.getByTestId('pace-register-button'));
}

it('新規登録: Apple → users作成 → 保存 → デバイストークン → 一時保存の削除 → 課金画面', async () => {
  await openPaceWithDraft();

  await pressRegisterButton('apple');

  await waitFor(() => expect(result?.getPathname()).toBe('/paywall'));
  expect(signInWithApple).toHaveBeenCalledTimes(1);
  expect(signInWithGoogle).not.toHaveBeenCalled();
  expect(createEnsureUserDocumentDeps().callEnsureUserAccount).toBeDefined();
  expect(ensureDeviceToken).toHaveBeenCalledTimes(1);
  expect((await loadOnboardingDraft()).university).toBe('');
});

/**
 * 9-3f(requirements 11「9-3 の詳しい仕様」): daily-time → rest-days → pace と実際に進み、
 * 休みの曜日の選択が pace(D の減少)と登録(goals ドキュメントの restSchedule)まで届くことを確認する。
 * 他のテストと同じ fakeGoalFirestoreDeps を使い、実際に書き込まれた goal の restSchedule を見る
 */
it('休みの曜日を選んでから登録すると、goal に restSchedule(開始日から)が書かれる(9-3f)', async () => {
  await saveOnboardingDraft(draft);
  const deps = fakeGoalFirestoreDeps();
  jest.mocked(createGoalFirestoreDeps).mockReturnValue(deps as never);

  await open('/onboarding/daily-time');
  await waitFor(() => screen.getByTestId('min-daily-time-row'));
  await fireEvent.press(screen.getByTestId('daily-time-next-button'));

  await waitFor(() => screen.getByTestId('rest-days-weekday-1'));
  // まだ何も選ばなくても次へ進める画面だが、ここでは月曜(1)を休みに選ぶ
  await fireEvent.press(screen.getByTestId('rest-days-weekday-1'));
  await fireEvent.press(screen.getByTestId('rest-days-next-button'));

  await waitFor(() => screen.getByTestId('pace-register-button'));
  await pressRegisterButton('apple');

  await waitFor(() => expect(result?.getPathname()).toBe('/paywall'));
  const [goalId] = Object.keys(deps.goals);
  expect(deps.goals[goalId]?.restSchedule).toEqual([{ from: todayKey, weekdays: [1] }]);
});

it('新規登録: Google → users作成 → 保存 → デバイストークン → 一時保存の削除 → 課金画面', async () => {
  await openPaceWithDraft();

  await pressRegisterButton('google');

  await waitFor(() => expect(result?.getPathname()).toBe('/paywall'));
  expect(signInWithGoogle).toHaveBeenCalledTimes(1);
  expect(signInWithApple).not.toHaveBeenCalled();
  expect(createEnsureUserDocumentDeps().callEnsureUserAccount).toBeDefined();
  expect(ensureDeviceToken).toHaveBeenCalledTimes(1);
  expect((await loadOnboardingDraft()).university).toBe('');
});

/**
 * requirements 4-1(2026-12-07。problem P-203): 「OK、登録する」を押すと「ログインして登録する」が
 * 重なり、「Googleでログイン」「Appleでサインイン」「やめる」が見える。「やめる」は何もせず
 * ペース確認に戻る(3-11c)
 */
it('「OK、登録する」を押すと「ログインして登録する」が重なり、「やめる」で何もせず元に戻る', async () => {
  await openPaceWithDraft();

  await fireEvent.press(screen.getByTestId('pace-register-button'));

  await waitFor(() => screen.getByTestId('pace-login-picker'));
  expect(screen.getByTestId('pace-login-google-button')).toBeTruthy();
  expect(screen.getByTestId('pace-login-apple-button')).toBeTruthy();
  expect(screen.getByTestId('pace-login-cancel-button')).toBeTruthy();

  await fireEvent.press(screen.getByTestId('pace-login-cancel-button'));

  expect(screen.queryByTestId('pace-login-picker')).toBeNull();
  expect(screen.getByTestId('pace-question-text')).toBeTruthy();
  expect(signInWithApple).not.toHaveBeenCalled();
  expect(signInWithGoogle).not.toHaveBeenCalled();
  expect(result?.getPathname()).toBe('/onboarding/pace');
});

it('処理中はボタンを押せない(戻る・登録ボタンとも disabled)', async () => {
  await openPaceWithDraft();
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  jest.mocked(signInWithApple).mockImplementation(async () => {
    await pending;
    jest.mocked(getCurrentUid).mockReturnValue(UID);
    return { uid: UID, email: null };
  });

  await fireEvent.press(screen.getByTestId('pace-register-button'));
  await waitFor(() => screen.getByTestId('pace-login-apple-button'));

  let firstPress!: Promise<void>;
  await act(async () => {
    firstPress = fireEvent.press(screen.getByTestId('pace-login-apple-button'));
  });
  try {
    await waitFor(() => expect(screen.getByTestId('pace-register-button')).toBeDisabled());
    expect(screen.getByTestId('pace-fix-button')).toBeDisabled();
    expect(screen.queryByTestId('pace-login-picker')).toBeNull();
    await fireEvent.press(screen.getByTestId('pace-register-button'));
    expect(signInWithApple).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => { release(); await firstPress; });
  }
});

it('Apple のキャンセルは何も表示しない', async () => {
  await openPaceWithDraft();
  jest.mocked(signInWithApple).mockRejectedValue(new AppleSignInCancelledError());

  await pressRegisterButton('apple');

  expect(screen.queryByTestId('pace-replacement-error')).toBeNull();
  expect(screen.getByTestId('pace-question-text')).toBeTruthy();
});

it('Google のキャンセルは何も表示しない', async () => {
  await openPaceWithDraft();
  jest.mocked(signInWithGoogle).mockRejectedValue(new GoogleSignInCancelledError());

  await pressRegisterButton('google');

  expect(screen.queryByTestId('pace-replacement-error')).toBeNull();
  expect(screen.getByTestId('pace-question-text')).toBeTruthy();
});

it('Apple の失敗は「ログインできませんでした。時間をおいてもう一度お試しください」', async () => {
  await openPaceWithDraft();
  jest.mocked(signInWithApple).mockRejectedValue(new AppleSignInFailedError(new Error('native failure')));

  await pressRegisterButton('apple');

  await waitFor(() => expect(screen.getByTestId('pace-replacement-error')).toHaveTextContent(
    'ログインできませんでした。時間をおいてもう一度お試しください',
  ));
});

it('Google の失敗は「ログインできませんでした。時間をおいてもう一度お試しください」', async () => {
  await openPaceWithDraft();
  jest.mocked(signInWithGoogle).mockRejectedValue(new GoogleSignInFailedError(new Error('native failure')));

  await pressRegisterButton('google');

  await waitFor(() => expect(screen.getByTestId('pace-replacement-error')).toHaveTextContent(
    'ログインできませんでした。時間をおいてもう一度お試しください',
  ));
});

it('Apple の通信不可は「通信できませんでした。電波の良い場所で再度お試しください」', async () => {
  await openPaceWithDraft();
  jest.mocked(signInWithApple).mockRejectedValue(new AppleSignInNetworkError(new Error('offline')));

  await pressRegisterButton('apple');

  await waitFor(() => expect(screen.getByTestId('pace-replacement-error')).toHaveTextContent(
    '通信できませんでした。電波の良い場所で再度お試しください',
  ));
});

it('Google の通信不可は「通信できませんでした。電波の良い場所で再度お試しください」', async () => {
  await openPaceWithDraft();
  jest.mocked(signInWithGoogle).mockRejectedValue(new GoogleSignInNetworkError(new Error('offline')));

  await pressRegisterButton('google');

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

  await pressRegisterButton();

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

  await pressRegisterButton();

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

  await pressRegisterButton();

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

  await pressRegisterButton();

  await waitFor(() => expect(screen.getByTestId('pace-replacement-error')).toHaveTextContent(
    '登録できませんでした。端末の日付と時刻が正しいか確認してください',
  ));
  expect((await loadOnboardingDraft()).university).toBe('合格大学');
});

/**
 * 3-5c-3(requirements 4-5): 登録済みの目標があったときの確認。
 * replaceGoalRepository.replaceGoal のモック実装を、同じ users/goals ストア(deps)に対する
 * 本物の replaceGoalCore(features/goals/replaceGoal.ts)呼び出しに差し替え、
 * 「履歴に残る(旧 goal が status: replaced になる)」ことまで実際のコアロジックで確認する
 */
function wireReplaceGoalToCore(deps: ReturnType<typeof fakeGoalFirestoreDeps>) {
  jest.mocked(replaceGoal).mockImplementation(async (expectedUid, expectedGoalId, draftArg, nowArg) => {
    const result = await replaceGoalCore(
      {
        getCurrentUid,
        getUserDocRef: deps.getUserDocRef,
        getGoalDocRef: deps.getGoalDocRef,
        createGoalDocRef: deps.createGoalDocRef,
        runTransaction: deps.runTransaction,
      },
      { expectedUid, expectedGoalId, draft: draftArg, now: nowArg },
    );
    // assertGoal(goalReplacementFlow.ts)が後続で比較する現在値を、実際に書き込んだ新 goalId に進める
    // (replacement.test.tsx の既存パターンと同じ理由)
    jest.mocked(fetchActiveGoalId).mockResolvedValue(result.goalId);
    return result;
  });
}

it('保存の失敗(既に登録済みの目標がある)は確認を表示し、新規の保存をしない(契約切れ=locked でも課金画面より先に出す)', async () => {
  registeredSession('locked');
  await openPaceWithDraft();
  const deps = fakeGoalFirestoreDeps();
  deps.users[UID] = { activeGoalId: 'existing-goal' };
  deps.goals['existing-goal'] = { status: 'active' };
  jest.mocked(createGoalFirestoreDeps).mockReturnValue(deps as never);

  await pressRegisterButton();

  await waitFor(() => screen.getByTestId('pace-conflict-dialog'));
  expect(screen.getByText('この Apple アカウントは登録済みです')).toBeTruthy();
  expect(screen.getByTestId('pace-conflict-message')).toHaveTextContent(
    '今回入力した目標に入れ替えますか？入れ替えると、今の目標の積み上げ時間は引き継がれません(これまでの記録は履歴に残ります)。',
  );
  expect(screen.getByTestId('pace-conflict-replace')).toBeTruthy();
  expect(screen.getByTestId('pace-conflict-keep')).toBeTruthy();
  // 新規の保存はしない(既存の users/goals のまま)
  expect(deps.users[UID]).toEqual({ activeGoalId: 'existing-goal' });
  expect(Object.keys(deps.goals)).toEqual(['existing-goal']);
  expect(ensureDeviceToken).not.toHaveBeenCalled();
  expect((await loadOnboardingDraft()).university).toBe('合格大学');
  // 確認の表示中も課金画面へ移されない(problem P-189)
  expect(result?.getPathname()).toBe('/onboarding/pace');
  expect(loadSubscriptionSession).toHaveBeenCalledWith(UID, expect.any(Number));
});

it('「入れ替える」で目標が入れ替わり、前の目標(existing-goal)が履歴に残る(status: replaced)。契約切れ(locked)なら入れ替えの後に課金画面へ', async () => {
  registeredSession('locked');
  await openPaceWithDraft();
  const deps = fakeGoalFirestoreDeps();
  deps.users[UID] = { activeGoalId: 'existing-goal' };
  deps.goals['existing-goal'] = { status: 'active', university: '旧大学' };
  jest.mocked(createGoalFirestoreDeps).mockReturnValue(deps as never);
  jest.mocked(fetchActiveGoalId).mockResolvedValue('existing-goal');
  wireReplaceGoalToCore(deps);

  await pressRegisterButton();
  await waitFor(() => screen.getByTestId('pace-conflict-dialog'));
  await fireEvent.press(screen.getByTestId('pace-conflict-replace'));

  await waitFor(() => expect(result?.getPathname()).toBe('/paywall'));
  expect(replaceGoal).toHaveBeenCalledWith(UID, 'existing-goal', draft, expect.any(Number));
  expect(deps.goals['existing-goal']).toMatchObject({ status: 'replaced', university: '旧大学' });
  const newGoalIds = Object.keys(deps.goals).filter((id) => id !== 'existing-goal');
  expect(newGoalIds).toHaveLength(1);
  expect(deps.goals[newGoalIds[0]]).toMatchObject({ status: 'active', university: '合格大学' });
  expect(deps.users[UID]).toMatchObject({ activeGoalId: newGoalIds[0] });
  expect(ensureDeviceToken).toHaveBeenCalledTimes(1);
  expect((await loadOnboardingDraft()).university).toBe('');
});

/**
 * 3-5c-3a(P-188)の修正確認: 「入れ替える」も router.replace('/paywall') の後は
 * 既存の起動時の判定(SubscriptionBoundary)に行き先を委ねるため、契約が有効(allowed)なら
 * 課金画面に留まらずホームへ進む(上のテストは locked で /paywall に留まる組)
 */
it('「入れ替える」で契約が有効(allowed)なら課金画面に留まらずホームへ進む', async () => {
  registeredSession('allowed', true);
  await openPaceWithDraft();
  const deps = fakeGoalFirestoreDeps();
  deps.users[UID] = { activeGoalId: 'existing-goal' };
  deps.goals['existing-goal'] = { status: 'active', university: '旧大学' };
  jest.mocked(createGoalFirestoreDeps).mockReturnValue(deps as never);
  jest.mocked(fetchActiveGoalId).mockResolvedValue('existing-goal');
  wireReplaceGoalToCore(deps);

  await pressRegisterButton();
  await waitFor(() => screen.getByTestId('pace-conflict-dialog'));
  await fireEvent.press(screen.getByTestId('pace-conflict-replace'));

  await waitFor(() => expect(result?.getPathname()).toBe('/home'));
  expect(deps.goals['existing-goal']).toMatchObject({ status: 'replaced' });
});

it('入れ替えの失敗(通信できない・端末の日付・そのほか)は3種の文言、入力は消えず再試行できる(契約切れ=locked でも課金画面へ移されない)', async () => {
  registeredSession('locked');
  await openPaceWithDraft();
  const deps = fakeGoalFirestoreDeps();
  deps.users[UID] = { activeGoalId: 'existing-goal' };
  deps.goals['existing-goal'] = { status: 'active' };
  jest.mocked(createGoalFirestoreDeps).mockReturnValue(deps as never);
  jest.mocked(fetchActiveGoalId).mockResolvedValue('existing-goal');

  await pressRegisterButton();
  await waitFor(() => screen.getByTestId('pace-conflict-dialog'));

  jest.mocked(replaceGoal).mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'firestore/unavailable' }));
  await fireEvent.press(screen.getByTestId('pace-conflict-replace'));
  await waitFor(() => expect(screen.getByTestId('pace-conflict-error')).toHaveTextContent(
    '通信できませんでした。電波の良い場所で再度お試しください',
  ));

  // GoalRejectedByServerError への変換は replaceGoal のコア(features/goals/replaceGoal.ts)が行うため、
  // コードそのもの(firestore/permission-denied)ではなく変換後のエラーを直接使う
  jest.mocked(replaceGoal).mockRejectedValueOnce(new GoalRejectedByServerError(new Error('permission-denied')));
  await fireEvent.press(screen.getByTestId('pace-conflict-replace'));
  await waitFor(() => expect(screen.getByTestId('pace-conflict-error')).toHaveTextContent(
    '登録できませんでした。端末の日付と時刻が正しいか確認してください',
  ));

  jest.mocked(replaceGoal).mockRejectedValueOnce(new Error('unexpected'));
  await fireEvent.press(screen.getByTestId('pace-conflict-replace'));
  await waitFor(() => expect(screen.getByTestId('pace-conflict-error')).toHaveTextContent(
    '登録できませんでした。時間をおいてもう一度お試しください',
  ));

  // 失敗後も確認は表示され続け、入力(一時保存)は消えないまま再試行できる
  expect(screen.getByTestId('pace-conflict-dialog')).toBeTruthy();
  expect(result?.getPathname()).toBe('/onboarding/pace');
  expect((await loadOnboardingDraft()).university).toBe('合格大学');

  wireReplaceGoalToCore(deps);
  await fireEvent.press(screen.getByTestId('pace-conflict-replace'));
  await waitFor(() => expect(result?.getPathname()).toBe('/paywall'));
  expect(deps.goals['existing-goal']).toMatchObject({ status: 'replaced' });
});

it('処理中は「入れ替える」「今の目標のまま続ける」とも押せない', async () => {
  registeredSession('locked');
  await openPaceWithDraft();
  const deps = fakeGoalFirestoreDeps();
  deps.users[UID] = { activeGoalId: 'existing-goal' };
  deps.goals['existing-goal'] = { status: 'active' };
  jest.mocked(createGoalFirestoreDeps).mockReturnValue(deps as never);
  jest.mocked(fetchActiveGoalId).mockResolvedValue('existing-goal');

  await pressRegisterButton();
  await waitFor(() => screen.getByTestId('pace-conflict-dialog'));

  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  jest.mocked(replaceGoal).mockImplementationOnce(async () => { await pending; throw new Error('unexpected'); });

  let firstPress!: Promise<void>;
  await act(async () => {
    firstPress = fireEvent.press(screen.getByTestId('pace-conflict-replace'));
  });
  try {
    await waitFor(() => expect(screen.getByTestId('pace-conflict-replace')).toBeDisabled());
    expect(screen.getByTestId('pace-conflict-keep')).toBeDisabled();
    await fireEvent.press(screen.getByTestId('pace-conflict-keep'));
    expect(ensureDeviceToken).not.toHaveBeenCalled();
  } finally {
    await act(async () => { release(); await firstPress; });
  }
});

it('「今の目標のまま続ける」で一時保存が消え、デバイストークンを発行して課金画面へ進む(契約切れ=locked)', async () => {
  registeredSession('locked');
  await openPaceWithDraft();
  const deps = fakeGoalFirestoreDeps();
  deps.users[UID] = { activeGoalId: 'existing-goal' };
  deps.goals['existing-goal'] = { status: 'active' };
  jest.mocked(createGoalFirestoreDeps).mockReturnValue(deps as never);

  await pressRegisterButton();
  await waitFor(() => screen.getByTestId('pace-conflict-dialog'));
  await fireEvent.press(screen.getByTestId('pace-conflict-keep'));

  await waitFor(() => expect(result?.getPathname()).toBe('/paywall'));
  expect(replaceGoal).not.toHaveBeenCalled();
  // 既存の目標はそのまま(入れ替えない)
  expect(deps.users[UID]).toEqual({ activeGoalId: 'existing-goal' });
  expect(deps.goals['existing-goal']).toEqual({ status: 'active' });
  expect(ensureDeviceToken).toHaveBeenCalledTimes(1);
  expect((await loadOnboardingDraft()).university).toBe('');
});

/**
 * 3-5c-3a(P-188)の修正確認: 「今の目標のまま続ける」は明示的な行き先判定をせず
 * router.replace('/paywall') だけを呼び、実際の行き先は既存の起動時の判定
 * (SubscriptionBoundary)に委ねる。契約が有効(allowed)なら課金画面に留まらず、
 * X連携済みかどうかでホーム/X連携画面に進む(上のテストは locked で /paywall に留まる組)
 */
it.each([
  { xLinked: true, destination: '/home' },
  { xLinked: false, destination: '/x-link' },
])('「今の目標のまま続ける」で契約が有効(allowed)なら xLinked=$xLinked で $destination へ進む', async ({ xLinked, destination }) => {
  registeredSession('allowed', xLinked);
  await openPaceWithDraft();
  const deps = fakeGoalFirestoreDeps();
  deps.users[UID] = { activeGoalId: 'existing-goal' };
  deps.goals['existing-goal'] = { status: 'active' };
  jest.mocked(createGoalFirestoreDeps).mockReturnValue(deps as never);

  await pressRegisterButton();
  await waitFor(() => screen.getByTestId('pace-conflict-dialog'));
  await fireEvent.press(screen.getByTestId('pace-conflict-keep'));

  await waitFor(() => expect(result?.getPathname()).toBe(destination));
  expect((await loadOnboardingDraft()).university).toBe('');
});

it('保存の失敗の後にもう一度押すと Apple を飛ばして保存からやり直し、入力は残る', async () => {
  await openPaceWithDraft();
  jest.mocked(createGoalFirestoreDeps).mockReturnValueOnce(fakeGoalFirestoreDeps({
    rejectWith: Object.assign(new Error('rejected'), { code: 'firestore/permission-denied' }),
  }) as never);

  await pressRegisterButton();
  await waitFor(() => expect(screen.getByTestId('pace-replacement-error')).toHaveTextContent(
    '登録できませんでした。端末の日付と時刻が正しいか確認してください',
  ));
  expect(signInWithApple).toHaveBeenCalledTimes(1);

  jest.mocked(createGoalFirestoreDeps).mockReturnValue(fakeGoalFirestoreDeps() as never);
  await pressRegisterButton();

  await waitFor(() => expect(result?.getPathname()).toBe('/paywall'));
  // 2回目は Apple を呼ばない(すでにログイン中)
  expect(signInWithApple).toHaveBeenCalledTimes(1);
  expect((await loadOnboardingDraft()).university).toBe('');
});

/**
 * 3-5c-3b(problem P-189・requirements 4-5): 契約が切れている登録済みの人にも、課金画面より先に
 * 登録済みの確認を出す。「OK、登録する」を押してからペース確認を離れるまでは、ログインの通知で
 * SubscriptionBoundary が判定しても /paywall へ移さない。離れたら今までどおり /paywall へ移す
 */
describe('3-5c-3b 「OK、登録する」の処理中は契約切れでも課金画面へ移さない(problem P-189)', () => {
  function existingGoalDeps() {
    const deps = fakeGoalFirestoreDeps();
    deps.users[UID] = { activeGoalId: 'existing-goal' };
    deps.goals['existing-goal'] = { status: 'active' };
    return deps;
  }

  it('登録済みかつ契約切れ(locked)の人がログインしても、処理中は課金画面へ移されず、登録済みの確認が出る', async () => {
    registeredSession('locked');
    await openPaceWithDraft();
    jest.mocked(createGoalFirestoreDeps).mockReturnValue(existingGoalDeps() as never);
    // users 作成で止め、ログインの通知による契約の判定が終わった時点の画面を確かめる
    let releaseUser!: () => void;
    const userPending = new Promise<void>((resolve) => { releaseUser = resolve; });
    jest.mocked(createEnsureUserDocumentDeps).mockReturnValue({
      callEnsureUserAccount: jest.fn(async () => {
        await userPending;
        return { status: 'existing' as const };
      }),
    });

    await fireEvent.press(screen.getByTestId('pace-register-button'));
    await waitFor(() => screen.getByTestId('pace-login-apple-button'));

    let press!: Promise<void>;
    await act(async () => {
      press = fireEvent.press(screen.getByTestId('pace-login-apple-button'));
    });
    try {
      await waitFor(() => expect(loadSubscriptionSession).toHaveBeenCalledWith(UID, expect.any(Number)));
      await waitFor(() => expect(screen.queryByTestId('subscription-guard')).toBeNull());
      expect(result?.getPathname()).toBe('/onboarding/pace');
    } finally {
      await act(async () => { releaseUser(); await press; });
    }

    await waitFor(() => screen.getByTestId('pace-conflict-dialog'));
    expect(result?.getPathname()).toBe('/onboarding/pace');
  });

  it('保存の失敗の後も課金画面へ移されずにペース確認でやり直せ、登録済みの確認が出る(契約切れ=locked)', async () => {
    registeredSession('locked');
    await openPaceWithDraft();
    jest.mocked(createGoalFirestoreDeps)
      .mockReturnValueOnce(fakeGoalFirestoreDeps({
        rejectWith: Object.assign(new Error('offline'), { code: 'firestore/unavailable' }),
      }) as never)
      .mockReturnValue(existingGoalDeps() as never);

    await pressRegisterButton();
    await waitFor(() => expect(screen.getByTestId('pace-replacement-error')).toHaveTextContent(
      '通信できませんでした。電波の良い場所で再度お試しください',
    ));
    await waitFor(() => expect(screen.queryByTestId('subscription-guard')).toBeNull());
    expect(loadSubscriptionSession).toHaveBeenCalledWith(UID, expect.any(Number));
    expect(result?.getPathname()).toBe('/onboarding/pace');

    await fireEvent.press(screen.getByTestId('pace-replacement-retry'));
    await waitFor(() => screen.getByTestId('pace-conflict-dialog'));
    expect(result?.getPathname()).toBe('/onboarding/pace');
    expect(signInWithApple).toHaveBeenCalledTimes(1);
  });

  it('保存の失敗の後に「修正する」でペース確認を離れると、契約切れ(locked)の強制に戻り課金画面へ移る', async () => {
    registeredSession('locked');
    await openPaceWithDraft();
    jest.mocked(createGoalFirestoreDeps).mockReturnValue(fakeGoalFirestoreDeps({
      rejectWith: Object.assign(new Error('offline'), { code: 'firestore/unavailable' }),
    }) as never);

    await pressRegisterButton();
    await waitFor(() => screen.getByTestId('pace-replacement-error'));
    await waitFor(() => expect(screen.queryByTestId('subscription-guard')).toBeNull());
    expect(result?.getPathname()).toBe('/onboarding/pace');

    await fireEvent.press(screen.getByTestId('pace-fix-button'));

    await waitFor(() => expect(result?.getPathname()).toBe('/paywall'));
    await waitFor(() => expect(screen.queryByTestId('subscription-guard')).toBeNull());
    expect(result?.getPathname()).toBe('/paywall');
  });

  it('「OK、登録する」を押していないペース確認では、登録済みかつ契約切れ(locked)なら今までどおり課金画面へ移る', async () => {
    registeredSession('locked');
    jest.mocked(getCurrentUid).mockReturnValue(UID);
    await saveOnboardingDraft(draft);
    await open('/onboarding/pace');

    await waitFor(() => expect(result?.getPathname()).toBe('/paywall'));
    await waitFor(() => expect(screen.queryByTestId('subscription-guard')).toBeNull());
    expect(signInWithApple).not.toHaveBeenCalled();
  });
});

/**
 * 3-11d(requirements 4-1「同じ人が Google と Apple の両方でログインした場合」。2026-12-07。
 * problem P-203)。Emulator はこの区別(account-exists-with-different-credential)を再現しないため
 * (requirements 4-1 に明記)、signInWithGoogle・signInWithApple がこのエラーを返す作り物で確かめる。
 * 本人確認の安全確認・つなぐ処理自体(メール・uid の一致・provider-already-linked の扱い)は
 * accountLink.test.ts で確かめ、ここでは呼ばれ方(引数)と画面の表示・行き先だけを確かめる
 */
describe('同じ人が Google と Apple の両方でログインした場合(requirements 4-1。problem P-203。3-11d)', () => {
  const EMAIL = 'shared@example.com';
  const GOOGLE_CREDENTIAL = { providerId: 'google.com' } as never;
  const APPLE_CREDENTIAL = { providerId: 'apple.com' } as never;

  it('Google → 案内(Apple の本人確認を求める) → Apple の本人確認 → つなぐ → 課金画面', async () => {
    await openPaceWithDraft();
    jest.mocked(signInWithGoogle).mockRejectedValueOnce(
      new GoogleSignInAccountExistsError(EMAIL, GOOGLE_CREDENTIAL),
    );
    jest.mocked(signInWithApple).mockImplementation(async () => {
      switchAuthUid(UID);
      return { uid: UID, email: EMAIL };
    });

    await pressRegisterButton('google');

    await waitFor(() => screen.getByTestId('pace-link-confirm-dialog'));
    expect(screen.getByText('このメールアドレスは Apple のログインで登録されています')).toBeTruthy();
    expect(screen.getByTestId('pace-link-confirm-message')).toHaveTextContent(
      '本人確認のため Apple でサインインしてください。サインインすると、今後は Google でもログインできるようになります',
    );

    await fireEvent.press(screen.getByTestId('pace-link-confirm-apple-button'));

    await waitFor(() => expect(result?.getPathname()).toBe('/paywall'));
    expect(signInWithApple).toHaveBeenCalledTimes(1);
    expect(verifyAccountLinkSafety).toHaveBeenCalledWith(
      { attemptedMethod: 'google', confirmMethod: 'apple', email: EMAIL, credential: GOOGLE_CREDENTIAL },
      { uid: UID, email: EMAIL },
    );
    expect(linkPendingCredential).toHaveBeenCalledWith(GOOGLE_CREDENTIAL);
  });

  it('逆向き(Apple → 案内(Google の本人確認を求める) → Google の本人確認)も同じ流れで課金画面へ進む', async () => {
    await openPaceWithDraft();
    jest.mocked(signInWithApple).mockRejectedValueOnce(
      new AppleSignInAccountExistsError(EMAIL, APPLE_CREDENTIAL),
    );
    jest.mocked(signInWithGoogle).mockImplementation(async () => {
      switchAuthUid(UID);
      return { uid: UID, email: EMAIL };
    });

    await pressRegisterButton('apple');

    await waitFor(() => screen.getByTestId('pace-link-confirm-dialog'));
    expect(screen.getByText('このメールアドレスは Google のログインで登録されています')).toBeTruthy();
    expect(screen.getByTestId('pace-link-confirm-message')).toHaveTextContent(
      '本人確認のため Google でサインインしてください。サインインすると、今後は Apple でもログインできるようになります',
    );

    await fireEvent.press(screen.getByTestId('pace-link-confirm-google-button'));

    await waitFor(() => expect(result?.getPathname()).toBe('/paywall'));
    expect(signInWithGoogle).toHaveBeenCalledTimes(1);
    expect(linkPendingCredential).toHaveBeenCalledWith(APPLE_CREDENTIAL);
  });

  it('「やめる」で何もせずペース確認に戻る', async () => {
    await openPaceWithDraft();
    jest.mocked(signInWithGoogle).mockRejectedValueOnce(
      new GoogleSignInAccountExistsError(EMAIL, GOOGLE_CREDENTIAL),
    );

    await pressRegisterButton('google');
    await waitFor(() => screen.getByTestId('pace-link-confirm-dialog'));

    await fireEvent.press(screen.getByTestId('pace-link-confirm-cancel'));

    expect(screen.queryByTestId('pace-link-confirm-dialog')).toBeNull();
    expect(screen.getByTestId('pace-question-text')).toBeTruthy();
    expect(signInWithApple).not.toHaveBeenCalled();
    expect(result?.getPathname()).toBe('/onboarding/pace');
  });

  it('本人確認のログインのキャンセルは何も表示せず、案内は開いたままになる', async () => {
    await openPaceWithDraft();
    jest.mocked(signInWithGoogle).mockRejectedValueOnce(
      new GoogleSignInAccountExistsError(EMAIL, GOOGLE_CREDENTIAL),
    );
    jest.mocked(signInWithApple).mockRejectedValueOnce(new AppleSignInCancelledError());

    await pressRegisterButton('google');
    await waitFor(() => screen.getByTestId('pace-link-confirm-dialog'));
    await fireEvent.press(screen.getByTestId('pace-link-confirm-apple-button'));

    expect(screen.queryByTestId('pace-link-confirm-error')).toBeNull();
    expect(screen.getByTestId('pace-link-confirm-dialog')).toBeTruthy();
  });

  it('つなぐのに失敗したら「ログインできませんでした。時間をおいてもう一度お試しください」(課金画面には進まない)', async () => {
    await openPaceWithDraft();
    jest.mocked(signInWithGoogle).mockRejectedValueOnce(
      new GoogleSignInAccountExistsError(EMAIL, GOOGLE_CREDENTIAL),
    );
    jest.mocked(signInWithApple).mockImplementation(async () => {
      switchAuthUid(UID);
      return { uid: UID, email: EMAIL };
    });
    jest.mocked(linkPendingCredential).mockRejectedValueOnce(new AccountLinkFailedError());

    await pressRegisterButton('google');
    await waitFor(() => screen.getByTestId('pace-link-confirm-dialog'));
    await fireEvent.press(screen.getByTestId('pace-link-confirm-apple-button'));

    await waitFor(() => expect(screen.getByTestId('pace-link-confirm-error')).toHaveTextContent(
      'ログインできませんでした。時間をおいてもう一度お試しください',
    ));
    expect(result?.getPathname()).toBe('/onboarding/pace');
  });

  it('本人確認のログインが別の人(別のメール・uid)だった場合は、つなげず失敗の文言を表示する(課金画面には進まない)', async () => {
    await openPaceWithDraft();
    jest.mocked(signInWithGoogle).mockRejectedValueOnce(
      new GoogleSignInAccountExistsError(EMAIL, GOOGLE_CREDENTIAL),
    );
    // getCurrentUid(switchAuthUid)は切り替えない: この uid・メールで本人確認が通った「ふり」をせず、
    // 安全確認(verifyAccountLinkSafety)自体が弾く場合の画面側の扱いだけを確かめる
    // (本物のメール・uid の一致確認は accountLink.test.ts(verifyAccountLinkSafety の実装)で確かめる)
    jest.mocked(signInWithApple).mockResolvedValueOnce(
      { uid: 'someone-else-uid', email: 'someone-else@example.com' },
    );
    jest.mocked(verifyAccountLinkSafety).mockRejectedValueOnce(new AccountLinkFailedError());

    await pressRegisterButton('google');
    await waitFor(() => screen.getByTestId('pace-link-confirm-dialog'));
    await fireEvent.press(screen.getByTestId('pace-link-confirm-apple-button'));

    await waitFor(() => expect(screen.getByTestId('pace-link-confirm-error')).toHaveTextContent(
      'ログインできませんでした。時間をおいてもう一度お試しください',
    ));
    expect(linkPendingCredential).not.toHaveBeenCalled();
    expect(result?.getPathname()).toBe('/onboarding/pace');
  });
});
