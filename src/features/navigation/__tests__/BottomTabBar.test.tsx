import AsyncStorage from '@react-native-async-storage/async-storage';
import { cleanup, fireEvent, screen, waitFor, within } from 'expo-router/testing-library';

import StudySync from '../../../../modules/study-sync/src/StudySyncModule';
import * as firebaseConfig from '@/config/firebase';
import type { ActiveGoalForEditing } from '@/features/goals/activeGoalRepository';
import type { HomeData, HomeDataResult } from '@/features/home/homeDataRepository';
import { renderApp } from '@/test-utils/renderApp';

import type { DateKey } from '@shared/index';

/**
 * 下部タブの自作のバー(BottomTabBar。8-16b。requirements 4-6「下部タブの見た目と動き
 * (2026-12-15 ユーザー決定)」)の画面テスト。renderRouter で実際の画面(ホーム・タイマー・設定)を
 * 使い、本物の行き先(getPathname)で押したタブへ移ることと、選んだタブの文字が隠れ、
 * ほかのタブの文字は見えることを確かめる(CLAUDE.md: router のモックで「呼ばれたこと」だけを
 * 確かめるテストにしない)。計測中のタイマーの印(timer-tab-indicator)は、選んでいても
 * 選んでいなくても出ることも確かめる(requirements 4-6)。
 *
 * データの読み込み層(homeDataRepository・activeGoalRepository 等)はモックにし、各画面自体の
 * 計算・表示の正しさは home.test.tsx・timer.test.tsx・settings.test.tsx で確認済みのため、
 * ここではタブバー自身の見た目・動きに絞って確認する
 */
jest.mock('@/features/billing/subscriptionRepository', () => ({
  loadSubscriptionSession: jest.fn(async (uid: string) => ({
    uid, registered: true, xLinked: true, access: 'allowed' as const,
  })),
  subscribeSubscriptionAuth: jest.fn(() => jest.fn()),
}));
jest.mock('@/config/firebase', () => ({
  ...jest.requireActual<typeof import('@/config/firebase')>('@/config/firebase'),
  getCurrentUid: jest.fn(),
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
jest.mock('@/features/deviceToken/useDeviceTokenSync', () => ({
  useDeviceTokenSync: jest.fn(),
}));
jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn() }));
jest.mock('@/features/home/xNoticeApi', () => ({ xNoticeApi: { ack: jest.fn() } }));
jest.mock('@/features/xLink/xLinkApi', () => ({
  xLinkApi: { getPending: jest.fn(async () => ({ pending: null })), begin: jest.fn(), complete: jest.fn(),
    confirm: jest.fn(), discard: jest.fn() },
}));
const mockFetchHomeData = jest.fn();
jest.mock('@/features/home/homeDataRepository', () => ({
  fetchHomeData: mockFetchHomeData,
}));
const mockFetchDailyTargets = jest.fn(async () => ({ minDailyMinutes: 60, goalDailyMinutes: 120 }));
const mockFetchActiveGoalId = jest.fn();
const mockFetchActiveGoalForEditing = jest.fn<Promise<ActiveGoalForEditing | null>, []>();
jest.mock('@/features/goals/activeGoalRepository', () => ({
  fetchActiveGoalDailyTargets: mockFetchDailyTargets,
  fetchActiveGoalId: mockFetchActiveGoalId,
  fetchActiveGoalForEditing: mockFetchActiveGoalForEditing,
}));
const mockFetchCheckEnabled = jest.fn(async () => false);
jest.mock('@/features/timer/checkEnabledRepository', () => ({
  fetchCheckEnabled: mockFetchCheckEnabled,
}));
jest.mock('@/features/timer/studyEventSender', () => ({
  enqueueAndSendStudyEvent: jest.fn(async () => undefined),
  flushStudyEventQueue: jest.fn(async () => undefined),
}));
jest.mock('@/features/timer/lockscreenSync', () => ({
  notifyNativeMeasurementStart: jest.fn(async () => undefined),
  notifyNativeMeasurementStop: jest.fn(async () => undefined),
  addNativeConfirmation: jest.fn(async () => undefined),
  rememberCheckEnabledSetting: jest.fn(async () => undefined),
  reconcileWithLockscreen: jest.fn(async (sessions: unknown) => ({ sessions, changed: false })),
}));

const GOAL_ID = 'goal-1';
const TEST_UID = 'bottom-tab-bar-user';

function okHomeResult(targetHours: number): HomeDataResult {
  return {
    status: 'ok',
    data: {
      goalId: GOAL_ID,
      goal: {
        startDate: '2026-10-01' as DateKey,
        examDate: '2026-10-20' as DateKey,
        targetHours,
      },
      goalName: { type: 'exam' },
      dailyResults: [],
      sessions: [],
      notice: null,
      restScheduleInvalid: false,
      showMediaRelinkNotice: false,
    } as HomeData,
  };
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-10-10T10:00:00+09:00'));
  jest.mocked(firebaseConfig.getCurrentUid).mockReset().mockReturnValue(TEST_UID);
  jest.mocked(StudySync.isAccountOperationBlocked).mockReturnValue(false);
  jest.mocked(StudySync.getActiveSession).mockReturnValue(null);
  mockFetchHomeData.mockResolvedValue(okHomeResult(10));
  mockFetchActiveGoalForEditing.mockResolvedValue(null);
});

afterEach(async () => {
  await cleanup();
  await AsyncStorage.clear();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

/**
 * 選んでいるタブ自身の文字が隠れている(Text が描画されていない)ことを確かめる。
 * 9-0f で設定タブの画面自体に「設定」の文字のボタン(IconTileButton)が増え、画面のどこにも
 * 「設定」の文字がないことまでは確かめられなくなったため、role="tab" の要素の中に絞って確かめる
 * (accessibilityLabel は選択に関わらず常に付くため、その中の Text の有無で見た目を見る)
 */
function expectTabLabelHidden(label: string) {
  const tab = screen.getAllByRole('tab').find((candidate) => candidate.props.accessibilityLabel === label);
  expect(tab).toBeTruthy();
  expect(within(tab!).queryByText(label)).toBeNull();
}

describe('BottomTabBar(8-16b。requirements 4-6「下部タブの見た目と動き」)', () => {
  it('ホームで開くと、ホームの文字は隠れてタイマー・設定の文字は見える', async () => {
    const { result } = await renderApp('/home');
    await waitFor(() => screen.getByTestId('home-screen'));

    expect(result.getPathname()).toBe('/home');
    expect(screen.queryByText('ホーム')).toBeNull();
    expect(screen.getByText('タイマー')).toBeTruthy();
    expect(screen.getByText('設定')).toBeTruthy();
  });

  it('タイマーを押すと /timer へ移り、タイマーの文字が隠れてホーム・設定の文字が見える', async () => {
    const { result } = await renderApp('/home');
    await waitFor(() => screen.getByTestId('home-screen'));

    await fireEvent.press(screen.getByText('タイマー'));
    await waitFor(() => expect(result.getPathname()).toBe('/timer'));
    await waitFor(() => screen.getByTestId('timer-toggle-button'));

    expect(screen.queryByText('タイマー')).toBeNull();
    expect(screen.getByText('ホーム')).toBeTruthy();
    expect(screen.getByText('設定')).toBeTruthy();
  });

  it('設定を押すと /settings へ移り、設定の文字が隠れてホーム・タイマーの文字が見える', async () => {
    const { result } = await renderApp('/home');
    await waitFor(() => screen.getByTestId('home-screen'));

    await fireEvent.press(screen.getByText('設定'));
    await waitFor(() => expect(result.getPathname()).toBe('/settings'));
    await waitFor(() => screen.getByTestId('settings-screen'));

    // 9-0f: 設定タブの画面自体に「設定」の文字のボタン(IconTileButton)が増えたため、
    // queryByText('設定') では画面全体に「設定」の文字がないことまでは確かめられない。
    // タブバーの role="tab" の要素に絞って、選んでいる「設定」タブ自身の文字が隠れていることを確かめる
    expectTabLabelHidden('設定');
    expect(screen.getByText('ホーム')).toBeTruthy();
    expect(screen.getByText('タイマー')).toBeTruthy();
  });

  it('計測中のタイマーの印は、タイマーを選んでいても、ほかのタブを選んでいても出る', async () => {
    await renderApp('/timer');
    await waitFor(() => screen.getByTestId('timer-toggle-button'));
    expect(screen.queryAllByTestId('timer-tab-indicator')).toHaveLength(0);

    await fireEvent.press(screen.getByTestId('timer-toggle-button'));
    await waitFor(() => screen.getByTestId('timer-status-text'));
    // 選んでいる(タイマーが focused): アイコンはへこみに浮かぶ丸の中
    expect(screen.getAllByTestId('timer-tab-indicator').length).toBeGreaterThan(0);

    await fireEvent.press(screen.getByText('ホーム'));
    await waitFor(() => screen.getByTestId('home-screen'));
    // 選んでいない(タイマーの行にアイコン・印が出る)
    expect(screen.getAllByTestId('timer-tab-indicator').length).toBeGreaterThan(0);

    await fireEvent.press(screen.getByText('タイマー'));
    await waitFor(() => screen.getByTestId('timer-toggle-button'));
    await fireEvent.press(screen.getByTestId('timer-toggle-button'));
    await waitFor(() => expect(screen.queryByTestId('timer-status-text')).toBeNull());
    expect(screen.queryAllByTestId('timer-tab-indicator')).toHaveLength(0);
  });
});
