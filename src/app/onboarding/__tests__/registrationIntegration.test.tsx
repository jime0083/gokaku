import AsyncStorage from '@react-native-async-storage/async-storage';
import { cleanup, fireEvent, screen, waitFor } from 'expo-router/testing-library';

import StudySync from '../../../../modules/study-sync/src/StudySyncModule';
import { getCurrentUid } from '@/config/firebase';
import { signInWithApple } from '@/features/account/appleSignIn';
import { createEnsureUserDocumentDeps } from '@/features/account/ensureUserDocumentDeps';
import { signInWithGoogle } from '@/features/account/googleSignIn';
import {
  loadSubscriptionSession, subscribeSubscriptionAuth,
} from '@/features/billing/subscriptionRepository';
import { ensureDeviceToken } from '@/features/deviceToken/ensureDeviceToken';
import { createGoalFirestoreDeps } from '@/features/goals/goalFirestoreDeps';
import { fetchHomeData } from '@/features/home/homeDataRepository';
import { loadOnboardingDraft } from '@/features/onboarding/storage';
import {
  createAuthUidSwitcher, registerAuthListener, renderApp, type AuthUidListeners, type RenderAppResult,
} from '@/test-utils/renderApp';
import { xLinkApi } from '@/features/xLink/xLinkApi';

/**
 * 3-E2E-6a(problem P-194・P-188・P-189・P-192): 画面テストの共通の土台(src/test-utils/renderApp.ts)を
 * 使った、初回起動 → オンボーディング(受験・資格) → ペース確認 →「OK、登録する」→
 * 課金画面(locked)/ホーム・X連携画面(allowed)のつなぎの確認。
 *
 * register.test.tsx は saveOnboardingDraft で入力を作ってペース確認の画面から始めるが、
 * このファイルは初回起動画面(index.tsx)の自動遷移(9-0b: 未ログインの人は、端末の確認が終わり
 * 最低1秒経ったら自動で次へ進む。「はじめる」ボタンは無くなった)から実際の入力(タップ・入力)で
 * オンボーディングの画面を1つずつ進め、行き先(pathname)・入力値・概算の値を確かめる。
 * 課金状態が allowed のときに home・x-link まで進むことの確認は、P-188 の修正
 * (3-5c-3a。課金画面にいて利用できると分かったら mode に関わらず進める)を、
 * 初回起動からの一続きの操作で確かめるものでもある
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
jest.mock('../../../../modules/study-sync/src/StudySyncModule');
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
// signInWithApple・signInWithGoogle だけを置き換え、エラークラスは本物のまま使う
// (register.test.tsx と同じ理由)
jest.mock('@/features/account/appleSignIn', () => ({
  ...jest.requireActual('@/features/account/appleSignIn'),
  signInWithApple: jest.fn(),
}));
jest.mock('@/features/account/googleSignIn', () => ({
  ...jest.requireActual('@/features/account/googleSignIn'),
  signInWithGoogle: jest.fn(),
}));
jest.mock('@/features/account/ensureUserDocumentDeps', () => ({ createEnsureUserDocumentDeps: jest.fn() }));
jest.mock('@/features/goals/goalFirestoreDeps', () => ({ createGoalFirestoreDeps: jest.fn() }));
jest.mock('@/features/deviceToken/ensureDeviceToken', () => ({ ensureDeviceToken: jest.fn() }));

const UID = 'integration-user-a';

/**
 * register.test.tsx の fakeGoalFirestoreDeps と同じ最小限の Firestore フェイク
 * (users/goals の get/set・原子的トランザクション)
 */
function fakeGoalFirestoreDeps() {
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

/** /home 画面が最小限必要とするデータ(register.test.tsx の home フィクスチャと同じ形) */
const homeGoal = {
  type: 'exam' as const,
  university: '合格大学',
  targetDeviation: 60.0,
  currentDeviation: 50.0,
  subjectCount: 3,
  targetHours: 1800,
  examDate: '2099-01-01',
  minDailyMinutes: 10,
  goalDailyMinutes: 10,
  startDate: '2099-01-01',
  status: 'active' as const,
  createdAt: 1,
  estimatedHours: null,
};
const home = {
  goalId: 'existing-goal', goal: homeGoal, goalName: { type: 'exam' as const },
  dailyResults: [], sessions: [], notice: null, restScheduleInvalid: false, showMediaRelinkNotice: false,
};

const authListeners: AuthUidListeners = new Set();
const switchAuthUid = createAuthUidSwitcher(authListeners, (uid) => {
  jest.mocked(getCurrentUid).mockReturnValue(uid);
});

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
  jest.mocked(subscribeSubscriptionAuth).mockImplementation(registerAuthListener(authListeners));
  jest.mocked(loadSubscriptionSession).mockResolvedValue({
    uid: UID, registered: true, xLinked: false, access: 'locked' as const,
  });
  jest.mocked(signInWithApple).mockImplementation(async () => {
    switchAuthUid(UID);
    return { uid: UID, email: null };
  });
  jest.mocked(signInWithGoogle).mockImplementation(async () => {
    switchAuthUid(UID);
    return { uid: UID, email: null };
  });
  jest.mocked(fetchHomeData).mockResolvedValue({ status: 'ok', data: home });
  jest.mocked(xLinkApi.getPending).mockResolvedValue({ pending: null });
});

afterEach(async () => { await cleanup(); await AsyncStorage.clear(); });

/**
 * 「OK、登録する」の後に本物の subscriptionRepository が返す契約の状態(requirements 4-1・4-5。
 * problem P-188)。registerGoal は ensureUserAccount・saveGoal を実行して
 * users/{uid}.activeGoalId を作るため、登録の直後は実際には registered: true になる
 * (register.test.tsx の registeredSession と同じ考え方。problem P-189 の調査コメント参照)
 */
function sessionAfterRegistration(access: 'allowed' | 'locked', xLinked = false) {
  jest.mocked(loadSubscriptionSession).mockResolvedValue({
    uid: UID, registered: true, xLinked, access,
  });
}

/**
 * 初回起動画面(ローディング画面)が自動で進み、オンボーディングの選択画面に着くのを待つ
 * (9-0b: 未ログインの人は、端末の確認が終わり最低1秒経ったら自動で進む。「はじめる」ボタンは
 * 無くなった。最低表示時間の分、既定の待ち時間より長めに待つ)。
 * renderApp() の戻り値は `{ result }` に包まれているため、分解して受け取る
 * (renderApp.ts のコメント参照。Result 自体を return すると getPathname 等が失われる)
 */
async function startOnboarding(): Promise<{ result: RenderAppResult }> {
  const { result } = await renderApp('/');
  await waitFor(() => screen.getByTestId('route-select-exam-button'), { timeout: 2500 });
  return { result };
}

/**
 * 目標時間・試験日の画面から、daily-time の既定値のまま確定してペース確認まで進む。
 * expectedEstimateText を渡すと、1日の時間の画面に移った必要勉強時間の概算の要素
 * (9-0e: 削除した estimate.tsx・cert-estimate.tsx の表示をここに移した)の表示も確かめる
 */
async function confirmDailyTimeAndReachPace(expectedEstimateText?: string): Promise<void> {
  await fireEvent.press(screen.getByTestId('exam-date-select-button'));
  await fireEvent.press(screen.getByTestId('target-next-button'));

  await waitFor(() => screen.getByTestId('min-daily-time-row'));
  if (expectedEstimateText !== undefined) {
    expect(screen.getByTestId('daily-time-estimate-range-text')).toHaveTextContent(expectedEstimateText);
  }
  await fireEvent.press(screen.getByTestId('min-daily-time-row'));
  await fireEvent.press(screen.getByTestId('daily-time-sheet-done-button'));
  await fireEvent.press(screen.getByTestId('goal-daily-time-row'));
  await fireEvent.press(screen.getByTestId('daily-time-sheet-done-button'));
  await fireEvent.press(screen.getByTestId('daily-time-next-button'));

  // 9-3f: daily-time の次は休みの曜日の画面(rest-days)。ここでは選ばずに次へ進む(既定: 休みなし)
  await waitFor(() => screen.getByTestId('rest-days-next-button'));
  await fireEvent.press(screen.getByTestId('rest-days-next-button'));

  await waitFor(() => screen.getByTestId('pace-register-button'));
}

/**
 * requirements 4-1「ログインの方法」(2026-12-07。problem P-203)。未ログインで「OK、登録する」を
 * 押すと「ログインして登録する」が重なって表示される(3-11c)。選んだ方法のボタンを押して登録を進める
 */
async function pressRegisterButton(method: 'google' | 'apple' = 'apple') {
  await fireEvent.press(screen.getByTestId('pace-register-button'));
  await waitFor(() => screen.getByTestId('pace-login-picker'));
  await fireEvent.press(
    screen.getByTestId(method === 'google' ? 'pace-login-google-button' : 'pace-login-apple-button'),
  );
}

describe('受験ルート: 初回起動 → オンボーディング → ペース確認 →「OK、登録する」', () => {
  it('契約切れ(locked)は課金画面に留まる', async () => {
    sessionAfterRegistration('locked');
    const { result } = await startOnboarding();

    await fireEvent.press(screen.getByTestId('route-select-exam-button'));
    await waitFor(() => screen.getByTestId('university-input'));
    await fireEvent.changeText(screen.getByTestId('university-input'), '合格大学');
    await fireEvent.press(screen.getByTestId('university-next-button'));

    await waitFor(() => screen.getByTestId('target-deviation-input'));
    await fireEvent.changeText(screen.getByTestId('target-deviation-input'), '60.0');
    await fireEvent.changeText(screen.getByTestId('current-deviation-input'), '50.0');
    await fireEvent.press(screen.getByTestId('deviation-next-button'));

    // 9-0e: 概算のページを削除したため、偏差値の「次へ」ですぐ目標時間・試験日の画面へ進み、
    // 目標勉強時間の初期値(概算の上限)が即座に入っている
    await waitFor(() => screen.getByTestId('target-hours-input'));
    expect(screen.getByTestId('target-hours-input').props.value).toBe('1800');

    await confirmDailyTimeAndReachPace();
    expect(screen.getByTestId('pace-target-hours-text').props.children.join('')).toBe(
      '目標勉強時間: 1,800時間',
    );

    await pressRegisterButton('apple');

    await waitFor(() => expect(result.getPathname()).toBe('/paywall'));
    expect(signInWithApple).toHaveBeenCalledTimes(1);
    expect(ensureDeviceToken).toHaveBeenCalledTimes(1);
    expect((await loadOnboardingDraft()).university).toBe('');
  });

  it('契約が有効(allowed)かつX連携済みなら、課金画面に留まらずホームへ進む', async () => {
    sessionAfterRegistration('allowed', true);
    const { result } = await startOnboarding();

    await fireEvent.press(screen.getByTestId('route-select-exam-button'));
    await waitFor(() => screen.getByTestId('university-input'));
    await fireEvent.changeText(screen.getByTestId('university-input'), '合格大学');
    await fireEvent.press(screen.getByTestId('university-next-button'));

    await waitFor(() => screen.getByTestId('target-deviation-input'));
    await fireEvent.changeText(screen.getByTestId('target-deviation-input'), '60.0');
    await fireEvent.changeText(screen.getByTestId('current-deviation-input'), '50.0');
    await fireEvent.press(screen.getByTestId('deviation-next-button'));

    await waitFor(() => screen.getByTestId('target-hours-input'));
    expect(screen.getByTestId('target-hours-input').props.value).toBe('1800');

    await confirmDailyTimeAndReachPace('約1,080〜1,800時間');
    await pressRegisterButton('google');

    await waitFor(() => expect(result.getPathname()).toBe('/home'));
    expect(signInWithGoogle).toHaveBeenCalledTimes(1);
    expect(signInWithApple).not.toHaveBeenCalled();
    expect((await loadOnboardingDraft()).university).toBe('');
  });
});

describe('資格ルート(一覧から選ぶ): 初回起動 → オンボーディング → ペース確認 →「OK、登録する」', () => {
  it('契約が有効(allowed)かつX未連携なら、課金画面に留まらずX連携画面へ進む', async () => {
    sessionAfterRegistration('allowed', false);
    const { result } = await startOnboarding();

    await fireEvent.press(screen.getByTestId('route-select-cert-button'));
    await waitFor(() => screen.getByTestId('cert-search-input'));
    await fireEvent.press(screen.getByTestId('cert-row-it-passport'));

    // 9-0e: 概算のページを削除したため、資格を選ぶとすぐ目標時間・試験日の画面へ進み、
    // 目標勉強時間の初期値(概算の上限)が即座に入っている
    await waitFor(() => screen.getByTestId('target-hours-input'));
    expect(screen.getByTestId('target-hours-input').props.value).toBe('100');

    await confirmDailyTimeAndReachPace('約100時間');
    expect(screen.getByTestId('pace-target-hours-text').props.children.join('')).toBe(
      '目標勉強時間: 100時間',
    );

    await pressRegisterButton('apple');

    await waitFor(() => expect(result.getPathname()).toBe('/x-link'));
    expect(signInWithApple).toHaveBeenCalledTimes(1);
    expect((await loadOnboardingDraft()).university).toBe('');
  });
});
