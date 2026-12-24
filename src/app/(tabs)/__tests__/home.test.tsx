import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';

import StudySync from '../../../../modules/study-sync/src/StudySyncModule';
import * as firebaseConfig from '@/config/firebase';
import { loadGoalReplacement } from '@/features/onboarding/replacementStorage';

import type { DateKey, HomeDailyResult, JudgementSession } from '@shared/index';
import { act, cleanup, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';

import type { HomeData, HomeDataResult } from '@/features/home/homeDataRepository';
import type { GoalDisplayName } from '@/features/goals/goalDisplayName';
import * as StoreReview from 'expo-store-review';
import * as WebBrowser from 'expo-web-browser';
import type { OpenSession } from '@/features/xLink/authBrowser';
import { xLinkApi, type XLinkPending } from '@/features/xLink/xLinkApi';
import { loadRelinkIntent } from '@/features/xLink/relinkIntentStorage';
import { xNoticeApi } from '@/features/home/xNoticeApi';
import { loadWeeklySummaryNotice } from '@/features/home/weeklySummaryNoticeStorage';
import * as AccountActionBoundaryModule from '@/features/account/AccountActionBoundary';
import { loadStartTooOldNotice, writeStartTooOldNotice } from '@/features/timer/startTooOldNotice';
import { startLocalSession } from '@/features/timer/storage';
import { colors } from '@/theme/colors';
import { spacing } from '@/theme/spacing';
import { typography } from '@/theme/typography';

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

/**
 * ホーム画面(6-1。requirements 4-6)の画面テスト。
 * データの読み込み層(homeDataRepository)はモックにし、計算(shared/homeSummary.ts)は実物を使う
 * (CLAUDE.md: router のモックで「呼ばれたこと」だけを確かめるテストにしない。計算の正しさは
 * shared/__tests__/homeSummary.test.ts で確認済みのため、ここでは画面への反映を確認する)
 */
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
jest.mock('@/features/goals/activeGoalRepository', () => ({
  fetchActiveGoalDailyTargets: mockFetchDailyTargets,
  fetchActiveGoalId: mockFetchActiveGoalId,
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

beforeEach(() => {
  jest.mocked(firebaseConfig.getCurrentUid).mockReset().mockReturnValue('owner');
  jest.mocked(StudySync.isAccountOperationBlocked).mockReturnValue(false);
});

afterEach(() => {
  jest.restoreAllMocks();
});

function triggerAppStateChange(state: string): void {
  const listener = AppState.addEventListener as jest.Mock;
  // React Nativeのモックはremove後もmock.callsを保持する。実際に有効な購読だけに配る。
  listener.mock.calls.forEach(([event, handler], index) => {
    const subscription = listener.mock.results[index]?.value as { remove: jest.Mock } | undefined;
    if (event === 'change' && subscription?.remove.mock.calls.length === 0) {
      (handler as (state: string) => void)(state);
    }
  });
}

const GOAL_ID = 'goal-1';

/** ProgressBar の塗り(-fill)の幅を取り出す(src/components/__tests__/ProgressBar.test.tsx と同じ方法) */
function fillWidth(testID: string): unknown {
  const fill = screen.getByTestId(`${testID}-fill`);
  const style = Array.isArray(fill.props.style) ? Object.assign({}, ...fill.props.style) : fill.props.style;
  return style.width;
}

/** style(配列の可能性あり)を1つのオブジェクトにまとめる */
function flattenStyle(style: unknown): Record<string, unknown> {
  return (Array.isArray(style) ? Object.assign({}, ...style) : style) as Record<string, unknown>;
}

function okResult(overrides: {
  targetHours: number;
  startDate?: string;
  examDate?: string;
  dailyResults?: HomeDailyResult[];
  sessions?: JudgementSession[];
  notice?: HomeData['notice'];
  goalName?: GoalDisplayName;
  showMediaRelinkNotice?: boolean;
}): HomeDataResult {
  return {
    status: 'ok',
    data: {
      goalId: GOAL_ID,
      goal: {
        startDate: (overrides.startDate ?? '2026-10-01') as DateKey,
        examDate: (overrides.examDate ?? '2026-10-20') as DateKey,
        targetHours: overrides.targetHours,
      },
      goalName: overrides.goalName ?? { type: 'exam' },
      dailyResults: overrides.dailyResults ?? [],
      sessions: overrides.sessions ?? [],
      notice: overrides.notice ?? null,
      // 9-3h: restSchedule のない目標(今までどおり)
      restScheduleInvalid: false,
      // 10-3g: 既定は出さない(今までのテストに影響しない)
      showMediaRelinkNotice: overrides.showMediaRelinkNotice ?? false,
    },
  };
}

function dailyResult(
  date: string,
  studiedMinutes: number,
  metMin: boolean,
  metGoal: boolean,
): HomeDailyResult {
  return { date: date as DateKey, goalId: GOAL_ID, studiedMinutes, metMin, metGoal };
}

let homeRoute: ReturnType<typeof renderRouter> | undefined;

/** renderRouter の初期レンダリングを await act で包む(CLAUDE.md の決まり) */
async function renderHomeRouter(): Promise<void> {
  await act(async () => {
    homeRoute = renderRouter('src/app', { initialUrl: '/home' });
  });
}

describe('ホーム画面(6-1。requirements 4-6)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-10-10T10:00:00+09:00'));
  });

  afterEach(async () => {
    await cleanup();
    await AsyncStorage.clear();
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('0件(記録なし): 達成率0.0%、残り必要時間は目標そのまま、達成日数は0日/経過0日', async () => {
    mockFetchHomeData.mockResolvedValue(okResult({ targetHours: 10 }));
    await renderHomeRouter();

    await waitFor(() => expect(screen.getByTestId('home-percent-text').props.children).toBe('0.0%'));
    expect(screen.getByTestId('home-accumulated-text').props.children).toBe('0時間0分');
    expect(screen.getByTestId('home-days-until-exam-text')).toHaveTextContent('受験まであと10日');
    expect(screen.getByTestId('home-remaining-minutes-text').props.children).toBe(
      '残り必要時間 10時間0分',
    );
    expect(screen.getByTestId('home-met-min-days-text').props.children).toBe('0日 / 経過0日');
    expect(screen.getByTestId('home-met-goal-days-text').props.children).toBe('0日 / 経過0日');
    expect(screen.queryByTestId('home-notice-banner')).toBeNull();
  });

  it('資格名・日数の数字だけ今の150%、「まであと」「日」は今のまま(requirements 4-6「文字の大きさ」2026-12-15 決定。8-17・9-0g)', async () => {
    mockFetchHomeData.mockResolvedValue(okResult({
      targetHours: 10, goalName: { type: 'cert', name: '宅地建物取引士' },
    }));
    await renderHomeRouter();
    await waitFor(() => screen.getByTestId('home-percent-text'));

    // 「○○」と「まであと○日」は別の Text(横並びで折り返す View の flex item)に分かれる(9-0g)。
    const wrap = screen.getByTestId('home-days-until-exam-text');
    const [nameNode, suffixNode] = wrap.props.children as [
      { props: { children: unknown; style: unknown } },
      { props: { children: unknown[]; style: unknown } },
    ];

    expect(nameNode.props.children).toBe('宅地建物取引士');
    expect(flattenStyle(nameNode.props.style).fontSize).toBe(typography.heading.fontSize * 1.5);
    // 実機で太字が引き継がれなかった問題(P-223)の修正確認。fontWeight・color を直接指定している
    expect(flattenStyle(nameNode.props.style).fontWeight).toBe('bold');
    expect(flattenStyle(nameNode.props.style).color).toBe(colors.text);

    // 「まであと○日」のまとまり自体(入れ子の Text)は今の大きさ・太さのまま。
    expect(flattenStyle(suffixNode.props.style).fontSize).toBe(typography.heading.fontSize);
    const [middleText, dayNode, suffixText] = suffixNode.props.children as [
      string,
      { props: { children: unknown; style: unknown } },
      string,
    ];
    expect(middleText).toBe('まであと');
    expect(dayNode.props.children).toBe(10);
    expect(flattenStyle(dayNode.props.style).fontSize).toBe(typography.heading.fontSize * 1.5);
    expect(flattenStyle(dayNode.props.style).fontWeight).toBe('bold');
    expect(flattenStyle(dayNode.props.style).color).toBe(colors.text);
    expect(suffixText).toBe('日');
  });

  it('試験日以降の「お疲れさまでした」は大きさを変えない(requirements 4-6。8-17)', async () => {
    mockFetchHomeData.mockResolvedValue(
      okResult({ targetHours: 10, examDate: '2026-10-05' }),
    );
    await renderHomeRouter();
    await waitFor(() => screen.getByTestId('home-percent-text'));

    const countdown = screen.getByTestId('home-days-until-exam-text');
    expect(countdown.props.children).toBe('お疲れさまでした');
    expect(flattenStyle(countdown.props.style).fontSize).toBe(typography.heading.fontSize);
  });

  it('「○○まであと○日」のまとまりの上に20の空白を足す(requirements 4-6。8-17)', async () => {
    mockFetchHomeData.mockResolvedValue(okResult({ targetHours: 10 }));
    await renderHomeRouter();
    await waitFor(() => screen.getByTestId('home-percent-text'));

    const countdownArea = screen.getByTestId('home-days-until-exam-text').parent;
    expect(flattenStyle(countdownArea?.props.style).marginTop).toBe(spacing.sm + 20);
  });

  it('編集ボタンはない。下部タブはホーム・タイマー・設定の順で並ぶ(2026-12-09 決定。3-15)', async () => {
    mockFetchHomeData.mockResolvedValue(okResult({ targetHours: 10 }));
    await renderHomeRouter();
    await waitFor(() => screen.getByTestId('home-percent-text'));
    expect(screen.queryByTestId('home-edit-button')).toBeNull();
    expect(screen.queryByText('編集')).toBeNull();
    // 選んでいるホームの文字は隠す(requirements 4-6「下部タブの見た目と動き」2026-12-15 決定。8-16b)
    expect(screen.queryByText('ホーム')).toBeNull();
    expect(screen.getByText('タイマー')).toBeTruthy();
    expect(screen.getByText('設定')).toBeTruthy();
  });

  it('途中: 判定済みの日から達成率・達成日数を計算する', async () => {
    mockFetchHomeData.mockResolvedValue(
      okResult({
        targetHours: 10, // 600分
        dailyResults: [
          dailyResult('2026-10-05', 120, true, false),
          dailyResult('2026-10-06', 30, false, false),
        ],
      }),
    );
    await renderHomeRouter();

    await waitFor(() => expect(screen.getByTestId('home-percent-text').props.children).toBe('25.0%'));
    expect(screen.getByTestId('home-accumulated-text').props.children).toBe('2時間30分');
    expect(screen.getByTestId('home-remaining-minutes-text').props.children).toBe(
      '残り必要時間 7時間30分',
    );
    expect(screen.getByTestId('home-met-min-days-text').props.children).toBe('1日 / 経過2日');
    expect(screen.getByTestId('home-met-goal-days-text').props.children).toBe('0日 / 経過2日');
  });

  it('100%超: 達成率は実数で表示し、進捗スライダーは満タンになる', async () => {
    mockFetchHomeData.mockResolvedValue(
      okResult({
        targetHours: 1, // 60分
        dailyResults: [dailyResult('2026-10-05', 90, true, true)],
      }),
    );
    await renderHomeRouter();

    await waitFor(() => expect(screen.getByTestId('home-percent-text').props.children).toBe('150.0%'));
    expect(fillWidth('home-progress-bar')).toBe('100%');
  });

  it('残り必要時間が0未満: 「達成済み」と表示する', async () => {
    mockFetchHomeData.mockResolvedValue(
      okResult({
        targetHours: 1, // 60分
        dailyResults: [dailyResult('2026-10-05', 90, true, true)],
      }),
    );
    await renderHomeRouter();

    await waitFor(() =>
      expect(screen.getByTestId('home-remaining-minutes-text').props.children).toBe('達成済み'),
    );
  });

  it('3桁の区切り: 積み上げ時間・残り必要時間の時間に3桁ごとのカンマが入る(problem P-017)', async () => {
    mockFetchHomeData.mockResolvedValue(
      okResult({
        targetHours: 2000, // 120,000分
        dailyResults: [dailyResult('2026-10-05', 75000, true, true)],
      }),
    );
    await renderHomeRouter();

    await waitFor(() =>
      expect(screen.getByTestId('home-accumulated-text').props.children).toBe('1,250時間0分'),
    );
    expect(screen.getByTestId('home-remaining-minutes-text').props.children).toBe(
      '残り必要時間 750時間0分',
    );
  });

  it('お知らせがあるとき: 一番上に表示する', async () => {
    mockFetchHomeData.mockResolvedValue(
      okResult({ targetHours: 10, notice: {
        schemaVersion: 1, id: 'a'.repeat(64), date: '2026-10-09', linkRevision: 1,
        kind: 'relink_required', readAt: null, message: 'X連携が切れています',
      } }),
    );
    await renderHomeRouter();

    await waitFor(() => screen.getByTestId('home-notice-banner'));
    expect(screen.getByTestId('home-notice-text').props.children).toBe('X連携が切れています');
  });

  it('お知らせがないとき: 表示しない', async () => {
    mockFetchHomeData.mockResolvedValue(okResult({ targetHours: 10, notice: null }));
    await renderHomeRouter();

    await waitFor(() => screen.getByTestId('home-percent-text'));
    expect(screen.queryByTestId('home-notice-banner')).toBeNull();
  });

  it('有効な目標がない場合は「目標未設定」と表示する(開発用のフォールバック)', async () => {
    mockFetchHomeData.mockResolvedValue({ status: 'no_goal' } satisfies HomeDataResult);
    await renderHomeRouter();

    await waitFor(() => screen.getByTestId('home-goal-not-set-text'));
  });

  it('通信エラー時は requirements 4-8 の文言と再試行ボタンを表示し、押すと読み直す', async () => {
    mockFetchHomeData.mockResolvedValueOnce({ status: 'error' } satisfies HomeDataResult);
    await renderHomeRouter();

    await waitFor(() => screen.getByTestId('home-error-text'));
    expect(screen.getByTestId('home-error-text').props.children).toBe(
      '通信できませんでした。電波の良い場所で再度お試しください',
    );

    mockFetchHomeData.mockResolvedValueOnce(okResult({ targetHours: 10 }));
    await fireEvent.press(screen.getByTestId('home-retry-button'));

    await waitFor(() => screen.getByTestId('home-percent-text'));
    expect(mockFetchHomeData).toHaveBeenCalledTimes(2);
  });

  it('試験日が今日: 完了表示と次の目標ボタンを表示し、他の数値を保持する', async () => {
    mockFetchHomeData.mockResolvedValue(
      okResult({
        targetHours: 10,
        examDate: '2026-10-10', // システム時刻(2026-10-10)と同日
        dailyResults: [dailyResult('2026-10-05', 120, true, false)],
      }),
    );
    await renderHomeRouter();

    await waitFor(() => expect(screen.getByTestId('home-percent-text').props.children).toBe('20.0%'));
    expect(screen.getByTestId('home-days-until-exam-text')).toHaveTextContent('お疲れさまでした');
    expect(screen.getByTestId('home-next-goal-button')).toHaveTextContent('次の目標を設定');
    expect(screen.getByTestId('home-met-min-days-text')).toHaveTextContent('1日 / 経過1日');
    expect(screen.getByTestId('home-met-goal-days-text')).toHaveTextContent('0日 / 経過1日');
    expect(fillWidth('home-progress-bar')).toBe('20%');
    expect(screen.getByTestId('home-accumulated-text').props.children).toBe('2時間0分');
    expect(screen.getByTestId('home-remaining-minutes-text').props.children).toBe(
      '残り必要時間 8時間0分',
    );
    expect(screen.getByTestId('home-met-min-days-text').props.children).toBe('1日 / 経過1日');
  });

  it('試験日を過ぎた: 完了表示と次の目標ボタンを表示し、他の数値を保持する', async () => {
    mockFetchHomeData.mockResolvedValue(
      okResult({
        targetHours: 10,
        examDate: '2026-10-05', // システム時刻(2026-10-10)より前
        dailyResults: [dailyResult('2026-10-05', 120, true, false)],
      }),
    );
    await renderHomeRouter();

    await waitFor(() => expect(screen.getByTestId('home-percent-text').props.children).toBe('20.0%'));
    expect(screen.getByTestId('home-days-until-exam-text')).toHaveTextContent('お疲れさまでした');
    expect(screen.getByTestId('home-next-goal-button')).toHaveTextContent('次の目標を設定');
    expect(screen.getByTestId('home-met-min-days-text')).toHaveTextContent('1日 / 経過1日');
    expect(screen.getByTestId('home-met-goal-days-text')).toHaveTextContent('0日 / 経過1日');
    expect(fillWidth('home-progress-bar')).toBe('20%');
    expect(screen.getByTestId('home-accumulated-text').props.children).toBe('2時間0分');
    expect(screen.getByTestId('home-remaining-minutes-text').props.children).toBe(
      '残り必要時間 8時間0分',
    );
  });

  it('試験日の前日(境界): 「あと1日」と表示する', async () => {
    mockFetchHomeData.mockResolvedValue(
      okResult({
        targetHours: 10,
        examDate: '2026-10-11', // システム時刻(2026-10-10)の翌日
      }),
    );
    await renderHomeRouter();

    await waitFor(() =>
      expect(screen.getByTestId('home-days-until-exam-text')).toHaveTextContent('受験まであと1日'),
    );
    expect(screen.queryByText('お疲れさまでした')).toBeNull();
    expect(screen.queryByTestId('home-next-goal-button')).toBeNull();
  });

  it('Home→Timer→Home: 計測後のサーバー記録を再取得して表示する(P-040)', async () => {
    const startAt = Date.now();
    mockFetchHomeData.mockResolvedValue(okResult({ targetHours: 10 }));
    await renderHomeRouter();
    await waitFor(() => screen.getByTestId('home-percent-text'));
    const home = screen.getByTestId('home-screen');

    await fireEvent.press(screen.getByText('タイマー'));
    await waitFor(() => screen.getByTestId('timer-toggle-button'));
    await fireEvent.press(screen.getByTestId('timer-toggle-button'));
    await waitFor(() => screen.getByTestId('timer-status-text'));
    await act(async () => { jest.advanceTimersByTime(60_000); });
    await fireEvent.press(screen.getByTestId('timer-toggle-button'));
    await waitFor(() => expect(screen.queryByTestId('timer-status-text')).toBeNull());
    mockFetchHomeData.mockResolvedValue(okResult({ targetHours: 10, sessions: [{
      id: 'recorded', goalId: GOAL_ID, startAt, stopAt: Date.now(),
      checkEnabled: false, confirmations: [],
    }] }));
    await fireEvent.press(screen.getByText('ホーム'));
    await waitFor(() => expect(screen.getByTestId('home-accumulated-text').props.children).toBe('0時間1分'));
    expect(screen.getByTestId('home-screen')).toBe(home);
    expect(screen.getByTestId('home-percent-text').props.children).toBe('0.1%');
    expect(screen.getByTestId('home-remaining-minutes-text').props.children).toBe('残り必要時間 9時間59分');
    expect(mockFetchHomeData).toHaveBeenCalledTimes(2);
  });

  it('取得済みの計測中セッションは時間経過で再計算し、毎秒の通信をしない(P-040)', async () => {
    mockFetchHomeData.mockResolvedValue(okResult({ targetHours: 10, sessions: [{
      id: 'running', goalId: GOAL_ID, startAt: Date.now(), stopAt: null,
      checkEnabled: false, confirmations: [],
    }] }));
    await renderHomeRouter();
    await waitFor(() => screen.getByTestId('home-percent-text'));
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect(screen.getByTestId('home-accumulated-text').props.children).toBe('0時間1分');
    expect(screen.getByTestId('home-remaining-minutes-text').props.children).toBe('残り必要時間 9時間59分');
    expect(mockFetchHomeData).toHaveBeenCalledTimes(1);
  });

  it('前面復帰で日付とサーバーの確定結果を更新する(P-040)', async () => {
    mockFetchHomeData.mockResolvedValue(okResult({ targetHours: 10 }));
    await renderHomeRouter();
    await waitFor(() => screen.getByTestId('home-percent-text'));
    await act(async () => { triggerAppStateChange('background'); });
    mockFetchHomeData.mockResolvedValue(okResult({ targetHours: 10,
      dailyResults: [dailyResult('2026-10-10', 120, true, false)],
    }));
    jest.setSystemTime(new Date('2026-10-11T00:01:00+09:00'));
    await act(async () => { triggerAppStateChange('active'); });
    await waitFor(() => expect(screen.getByTestId('home-accumulated-text').props.children).toBe('2時間0分'));
    expect(screen.getByTestId('home-days-until-exam-text')).toHaveTextContent('受験まであと9日');
    expect(screen.getByTestId('home-met-min-days-text').props.children).toBe('1日 / 経過1日');
    expect(mockFetchHomeData).toHaveBeenCalledTimes(2);
  });

  it('日本時間0:00で再取得し、dailyResultsをセッションより優先する(P-040)', async () => {
    jest.setSystemTime(new Date('2026-10-10T23:59:59+09:00'));
    const data = { targetHours: 10, sessions: [{ id: 'running', goalId: GOAL_ID,
      startAt: new Date('2026-10-10T23:00:00+09:00').getTime(), stopAt: null,
      checkEnabled: false, confirmations: [],
    }] };
    mockFetchHomeData.mockResolvedValue(okResult(data));
    await renderHomeRouter();
    await waitFor(() => screen.getByTestId('home-percent-text'));
    mockFetchHomeData.mockResolvedValue(okResult({ ...data,
      dailyResults: [dailyResult('2026-10-10', 90, true, true)],
    }));
    await act(async () => { jest.advanceTimersByTime(1_000); });
    await waitFor(() => expect(screen.getByTestId('home-days-until-exam-text')).toHaveTextContent('受験まであと9日'));
    expect(screen.getByTestId('home-accumulated-text').props.children).toBe('1時間30分');
    expect(screen.getByTestId('home-met-goal-days-text').props.children).toBe('1日 / 経過1日');
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect(screen.getByTestId('home-accumulated-text').props.children).toBe('1時間31分');
    expect(mockFetchHomeData).toHaveBeenCalledTimes(2);
  });


  it('非表示・バックグラウンドでは日付が変わってもHomeの通信をしない(P-040)', async () => {
    jest.setSystemTime(new Date('2026-10-10T23:59:59+09:00'));
    mockFetchHomeData.mockResolvedValue(okResult({ targetHours: 10 }));
    await renderHomeRouter();
    await waitFor(() => screen.getByTestId('home-percent-text'));
    await fireEvent.press(screen.getByText('タイマー'));
    await act(async () => { jest.advanceTimersByTime(1_000); });
    expect(mockFetchHomeData).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText('ホーム'));
    await waitFor(() => expect(mockFetchHomeData).toHaveBeenCalledTimes(2));
    await act(async () => { triggerAppStateChange('background'); });
    jest.setSystemTime(new Date('2026-10-12T00:00:00+09:00'));
    await act(async () => { jest.advanceTimersByTime(1_000); });
    expect(mockFetchHomeData).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('home-days-until-exam-text', { includeHiddenElements: true }))
      .toHaveTextContent('受験まであと9日');
    await act(async () => { triggerAppStateChange('active'); });
    await waitFor(() => expect(mockFetchHomeData).toHaveBeenCalledTimes(3));
    expect(screen.getByTestId('home-days-until-exam-text')).toHaveTextContent('受験まであと8日');
  });

  it('前面復帰後の取得結果を、復帰前の遅い取得で上書きしない(P-040)', async () => {
    let resolveOld!: (result: HomeDataResult) => void;
    mockFetchHomeData.mockImplementationOnce(() => new Promise<HomeDataResult>((resolve) => {
      resolveOld = resolve;
    }));
    await renderHomeRouter();
    await waitFor(() => expect(mockFetchHomeData).toHaveBeenCalledTimes(1));
    await act(async () => { triggerAppStateChange('background'); });
    mockFetchHomeData.mockResolvedValue(okResult({ targetHours: 10,
      dailyResults: [dailyResult('2026-10-09', 120, true, false)],
    }));
    await act(async () => { triggerAppStateChange('active'); });
    await waitFor(() => expect(screen.getByTestId('home-accumulated-text').props.children).toBe('2時間0分'));
    await act(async () => { resolveOld(okResult({ targetHours: 10 })); });
    expect(screen.getByTestId('home-accumulated-text').props.children).toBe('2時間0分');
    expect(mockFetchHomeData).toHaveBeenCalledTimes(2);
  });

});

describe('8-14 画面の上部「○○まであと○日」(requirements 4-6、2026-12-15 決定)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-10-10T10:00:00+09:00'));
  });

  afterEach(async () => {
    await cleanup();
    await AsyncStorage.clear();
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('受験ルートは大学名を出さず「受験まであと○日」と表示する', async () => {
    mockFetchHomeData.mockResolvedValue(okResult({ targetHours: 10, goalName: { type: 'exam' } }));
    await renderHomeRouter();
    await waitFor(() =>
      expect(screen.getByTestId('home-days-until-exam-text')).toHaveTextContent('受験まであと10日'));
  });

  it('一覧の資格は資格名で「○○まであと○日」と表示する', async () => {
    mockFetchHomeData.mockResolvedValue(okResult({
      targetHours: 10, goalName: { type: 'cert', name: '宅地建物取引士' },
    }));
    await renderHomeRouter();
    await waitFor(() =>
      expect(screen.getByTestId('home-days-until-exam-text')).toHaveTextContent('宅地建物取引士まであと10日'));
  });

  it('「その他」で入力した資格名で「○○まであと○日」と表示する', async () => {
    mockFetchHomeData.mockResolvedValue(okResult({
      targetHours: 10, goalName: { type: 'cert', name: '独自の資格' },
    }));
    await renderHomeRouter();
    await waitFor(() =>
      expect(screen.getByTestId('home-days-until-exam-text')).toHaveTextContent('独自の資格まであと10日'));
  });

  it('長い資格名は省略せず折り返して全部表示する(numberOfLinesを付けない)', async () => {
    const longName = '非常に長い資格名の例ですこれは画面の幅を超える長さの資格名です';
    mockFetchHomeData.mockResolvedValue(okResult({
      targetHours: 10, goalName: { type: 'cert', name: longName },
    }));
    await renderHomeRouter();
    await waitFor(() =>
      expect(screen.getByTestId('home-days-until-exam-text')).toHaveTextContent(`${longName}まであと10日`));

    // 名前そのものが1行に収まらないほど長いときは、名前の中で折り返してよい(省略しない。9-0g)。
    const wrap = screen.getByTestId('home-days-until-exam-text');
    const [nameNode, suffixNode] = wrap.props.children as [
      { props: { numberOfLines?: number } },
      { props: { numberOfLines?: number } },
    ];
    expect(nameNode.props.numberOfLines).toBeUndefined();
    expect(suffixNode.props.numberOfLines).toBeUndefined();
  });

  it('「○○」と「まであと○日」は横並びで折り返す View の flex item(「まであと○日」は縮めない。requirements 11, 9-0g)', async () => {
    mockFetchHomeData.mockResolvedValue(okResult({
      targetHours: 10, goalName: { type: 'cert', name: '宅地建物取引士' },
    }));
    await renderHomeRouter();
    await waitFor(() => screen.getByTestId('home-percent-text'));

    const wrap = screen.getByTestId('home-days-until-exam-text');
    expect(flattenStyle(wrap.props.style).flexDirection).toBe('row');
    expect(flattenStyle(wrap.props.style).flexWrap).toBe('wrap');

    const [nameNode, suffixNode] = wrap.props.children as [
      { props: { style: unknown } },
      { props: { style: unknown } },
    ];
    // 名前側は収まらないときに自身の中で折り返せるよう flexShrink:1。
    expect(flattenStyle(nameNode.props.style).flexShrink).toBe(1);
    // 「まであと○日」側は縮めず、収まらないときはまとめて2行目へ送る(flexShrink:0)。
    expect(flattenStyle(suffixNode.props.style).flexShrink).toBe(0);
  });

  it('試験日以降は資格名・受験によらず同じ場所に「お疲れさまでした」と表示する', async () => {
    mockFetchHomeData.mockResolvedValue(okResult({
      targetHours: 10, examDate: '2026-10-05', goalName: { type: 'cert', name: '宅地建物取引士' },
    }));
    await renderHomeRouter();
    await waitFor(() =>
      expect(screen.getByTestId('home-days-until-exam-text')).toHaveTextContent('お疲れさまでした'));
    expect(screen.getByTestId('home-next-goal-button')).toHaveTextContent('次の目標を設定');
  });
});

describe('ホーム画面(6-3b。試験日以降)', () => {
  const uid = 'home-next-goal-user';

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-10-10T00:00:00+09:00'));
    jest.mocked(firebaseConfig.getCurrentUid).mockReturnValue(uid);
    mockFetchActiveGoalId.mockResolvedValue(GOAL_ID);
    jest.mocked(StudySync.getActiveSession).mockReturnValue(null);
    mockFetchHomeData.mockResolvedValue(okResult({
      targetHours: 10,
      examDate: '2026-10-10',
      dailyResults: [dailyResult('2026-10-05', 120, true, false)],
    }));
  });

  afterEach(async () => {
    await cleanup();
    await AsyncStorage.clear();
    jest.mocked(StudySync.getActiveSession).mockReturnValue(null);
    jest.restoreAllMocks();
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('表示中にJST前日23:59:59から当日0:00へ切り替わる', async () => {
    jest.setSystemTime(new Date('2026-10-09T14:59:59Z'));
    await renderHomeRouter();
    await waitFor(() =>
      expect(screen.getByTestId('home-days-until-exam-text')).toHaveTextContent('受験まであと1日'),
    );
    expect(screen.queryByTestId('home-next-goal-button')).toBeNull();

    await act(async () => { jest.advanceTimersByTime(1000); });

    await waitFor(() =>
      expect(screen.getByTestId('home-days-until-exam-text')).toHaveTextContent('お疲れさまでした'),
    );
    expect(screen.getByTestId('home-next-goal-button')).toBeEnabled();
    expect(screen.getByTestId('home-percent-text')).toHaveTextContent('20.0%');
    expect(fillWidth('home-progress-bar')).toBe('20%');
    expect(screen.getByTestId('home-accumulated-text')).toHaveTextContent('2時間0分');
    expect(screen.getByTestId('home-remaining-minutes-text')).toHaveTextContent('残り必要時間 8時間0分');
    expect(screen.getByTestId('home-met-min-days-text')).toHaveTextContent('1日 / 経過1日');
    expect(screen.getByTestId('home-met-goal-days-text')).toHaveTextContent('0日 / 経過1日');
  });

  it('次の目標→既存確認→空欄入力へ進み、明示的な戻るでホームへ戻る', async () => {
    await renderHomeRouter();
    await waitFor(() => screen.getByTestId('home-next-goal-button'));
    await fireEvent.press(screen.getByTestId('home-next-goal-button'));
    await waitFor(() => screen.getByText('積み上げ時間は0からになります'));
    expect(await loadGoalReplacement(uid)).toBeNull();

    await fireEvent.press(screen.getByTestId('home-replace-cancel'));
    expect(screen.queryByTestId('home-replace-dialog')).toBeNull();

    await fireEvent.press(screen.getByTestId('home-next-goal-button'));
    await waitFor(() => screen.getByTestId('home-replace-confirm'));
    await fireEvent.press(screen.getByTestId('home-replace-confirm'));
    await waitFor(() => screen.getByTestId('route-select-exam-button'));
    await fireEvent.press(screen.getByTestId('route-select-exam-button'));
    await waitFor(() => screen.getByTestId('university-input'));
    expect(screen.getByTestId('university-input').props.value).toBe('');

    await fireEvent.press(screen.getByTestId('university-back-button'));
    await waitFor(() => screen.getByTestId('route-select-back-button'));
    await fireEvent.press(screen.getByTestId('route-select-back-button'));
    await waitFor(() => screen.getByTestId('home-next-goal-button'));
    expect(await loadGoalReplacement(uid)).toBeNull();
  });

  it('計測中は次の目標を開始せず、ホーム上に停止案内を表示する', async () => {
    await startLocalSession(Date.now(), 'next-goal-active-session', false, uid);
    await renderHomeRouter();
    await waitFor(() => screen.getByTestId('home-next-goal-button'));
    await fireEvent.press(screen.getByTestId('home-next-goal-button'));

    await waitFor(() =>
      expect(screen.getByTestId('home-next-goal-error'))
        .toHaveTextContent('計測中です。先にタイマーを停止してください'),
    );
    expect(screen.queryByTestId('home-replace-dialog')).toBeNull();
    expect(await loadGoalReplacement(uid)).toBeNull();
  });

  it('legacy・他UIDの計測中は本人の計測中ではないため、次の目標への入れ替えを止めない(problem P-181)', async () => {
    await startLocalSession(Date.now(), 'legacy-active-session', false); // uid 省略 = legacy
    await startLocalSession(Date.now(), 'other-uid-active-session', false, 'other-home-user');
    await renderHomeRouter();
    await waitFor(() => screen.getByTestId('home-next-goal-button'));
    await fireEvent.press(screen.getByTestId('home-next-goal-button'));

    await waitFor(() => screen.getByText('積み上げ時間は0からになります'));
    expect(screen.queryByTestId('home-next-goal-error')).toBeNull();
  });

  it('確認後にUIDが変わった場合は入力へ進まず保存しない', async () => {
    await renderHomeRouter();
    await waitFor(() => screen.getByTestId('home-next-goal-button'));
    await fireEvent.press(screen.getByTestId('home-next-goal-button'));
    await waitFor(() => screen.getByTestId('home-replace-confirm'));
    jest.mocked(firebaseConfig.getCurrentUid).mockReturnValue('other-home-user');

    await fireEvent.press(screen.getByTestId('home-replace-confirm'));

    await waitFor(() =>
      expect(screen.getByTestId('home-replace-error'))
        .toHaveTextContent('通信できませんでした。電波の良い場所で再度お試しください'),
    );
    expect(screen.queryByTestId('route-select-exam-button')).toBeNull();
    expect(await loadGoalReplacement(uid)).toBeNull();
    expect(await loadGoalReplacement('other-home-user')).toBeNull();
  });
});

describe('7-3c home notice display and operations', () => {
  const ack = jest.mocked(xNoticeApi.ack);
  const api = jest.mocked(xLinkApi);
  const browser = WebBrowser.openAuthSessionAsync as jest.MockedFunction<OpenSession>;
  const messages = {
    post_failed: 'Xへの投稿に失敗しました',
    unknown_post: '投稿結果を確認できませんでした',
    relink_required: 'X連携が切れています',
  } as const;
  const communicationError = '通信できませんでした。電波の良い場所で再度お試しください';
  const redirect = 'gokaku://x-auth/callback';
  const authorizationUrl = 'https://x.com/i/oauth2/authorize?' +
    new URLSearchParams({ state: 'notice-state', redirect_uri: redirect }).toString();
  const candidate: XLinkPending = {
    candidateId: 'notice-candidate',
    profile: { id: 'notice-x-user', username: 'notice_student', profileImageUrl: null },
    expiresAt: 2000000000000,
  };
  let serverNotice: HomeData['notice'];

  function makeNotice(kind: keyof typeof messages = 'post_failed', id = 'a'.repeat(64)): NonNullable<HomeData['notice']> {
    return {
      schemaVersion: 1, id, date: '2026-10-09', linkRevision: 1,
      kind, readAt: null, message: messages[kind],
    };
  }

  function pending<T>() {
    let resolve!: (value: T) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
    return { promise, resolve, reject };
  }

  async function press(id: string) {
    await fireEvent.press(screen.getByTestId(id));
  }

  async function openNotice(kind: keyof typeof messages = 'post_failed') {
    serverNotice = makeNotice(kind);
    await renderHomeRouter();
    await waitFor(() => expect(screen.getByTestId('home-notice-text')).toHaveTextContent(messages[kind]));
  }

  async function enterRelink() {
    await openNotice('relink_required');
    await press('home-notice-relink');
    await waitFor(() => expect(homeRoute?.getPathname()).toBe('/x-link'));
    expect(homeRoute?.getSearchParams()).toEqual({ mode: 'relink' });
    await waitFor(() => expect(screen.getByTestId('x-link-start')).toBeEnabled());
    expect(await loadRelinkIntent('owner')).toBe(true);
    expect(ack).not.toHaveBeenCalled();
  }

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-10-10T10:00:00+09:00'));
    serverNotice = makeNotice();
    mockFetchHomeData.mockReset().mockImplementation(async () =>
      okResult({ targetHours: 10, notice: serverNotice }));
    ack.mockReset().mockResolvedValue({ status: 'acknowledged' });
    api.getPending.mockReset().mockResolvedValue({ pending: null });
    api.begin.mockReset().mockResolvedValue({ authorizationUrl });
    api.complete.mockReset().mockResolvedValue({ candidateId: candidate.candidateId });
    api.confirm.mockReset().mockImplementation(async () => {
      // The server confirmation transaction acknowledges the old relink notice.
      serverNotice = null;
      return { ok: true };
    });
    api.discard.mockReset().mockResolvedValue({ ok: true });
    browser.mockReset().mockResolvedValue({
      type: 'success', url: redirect + '?state=notice-state&code=notice-code',
    });
  });

  afterEach(async () => {
    await cleanup();
    await AsyncStorage.clear();
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it.each(['post_failed', 'unknown_post', 'relink_required'] as const)(
    'shows the date and approved %s message, with relink only for a broken link', async (kind) => {
      await openNotice(kind);
      expect(screen.getByText('2026-10-09')).toBeOnTheScreen();
      expect(screen.getAllByTestId('home-notice-banner')).toHaveLength(1);
      expect(screen.getByTestId('home-notice-close')).toHaveTextContent('閉じる');
      if (kind === 'relink_required') {
        expect(screen.getByTestId('home-notice-relink')).toHaveTextContent('Xと再連携');
      } else {
        expect(screen.queryByTestId('home-notice-relink')).toBeNull();
      }
      expect(screen.getByTestId('home-percent-text')).toHaveTextContent('0.0%');
    },
  );

  it.each(['acknowledged', 'unchanged'] as const)(
    'keeps the banner until %s succeeds and prevents duplicate close requests', async (status) => {
      const response = pending<{ status: 'acknowledged' | 'unchanged' }>();
      ack.mockReturnValueOnce(response.promise);
      await openNotice();
      await press('home-notice-close');
      expect(screen.getByTestId('home-notice-close')).toBeDisabled();
      expect(screen.getByTestId('home-notice-banner')).toBeOnTheScreen();
      await press('home-notice-close');
      expect(ack.mock.calls).toEqual([['a'.repeat(64)]]);
      await act(async () => { response.resolve({ status }); });
      await waitFor(() => expect(screen.queryByTestId('home-notice-banner')).toBeNull());
      expect(screen.getByTestId('home-percent-text')).toHaveTextContent('0.0%');
    },
  );

  it('retains the same notice after failure, redacts the error, and retries the same acknowledgement', async () => {
    ack.mockRejectedValueOnce(new Error('private-sdk-detail'));
    await openNotice();
    await press('home-notice-close');
    await waitFor(() => expect(screen.getByTestId('home-notice-error')).toHaveTextContent(communicationError));
    expect(screen.getByTestId('home-notice-banner')).toBeOnTheScreen();
    expect(screen.queryByText('private-sdk-detail')).toBeNull();
    expect(screen.getByTestId('home-notice-retry')).toHaveTextContent('再試行');
    await press('home-notice-retry');
    await waitFor(() => expect(screen.queryByTestId('home-notice-banner')).toBeNull());
    expect(ack.mock.calls).toEqual([['a'.repeat(64)], ['a'.repeat(64)]]);
  });

  it('an old close response cannot erase a newer notice fetched on foreground return', async () => {
    const response = pending<{ status: 'acknowledged' }>();
    ack.mockReturnValueOnce(response.promise);
    await openNotice();
    await press('home-notice-close');
    await act(async () => { triggerAppStateChange('background'); });
    serverNotice = { ...makeNotice('unknown_post', 'b'.repeat(64)), date: '2026-10-10' };
    await act(async () => { triggerAppStateChange('active'); });
    await waitFor(() => expect(screen.getByTestId('home-notice-text')).toHaveTextContent(messages.unknown_post));
    await act(async () => { response.resolve({ status: 'acknowledged' }); });
    expect(screen.getByTestId('home-notice-text')).toHaveTextContent(messages.unknown_post);
    expect(screen.getByText('2026-10-10')).toBeOnTheScreen();
    await press('home-notice-close');
    await waitFor(() => expect(screen.queryByTestId('home-notice-banner')).toBeNull());
    expect(ack.mock.calls).toEqual([['a'.repeat(64)], ['b'.repeat(64)]]);
  });

  it('a close completion from an earlier focus cannot dismiss the same notice after returning', async () => {
    const response = pending<{ status: 'acknowledged' }>();
    ack.mockReturnValueOnce(response.promise);
    await openNotice('relink_required');
    await press('home-notice-close');
    await fireEvent.press(screen.getByText('タイマー'));
    await waitFor(() => screen.getByTestId('timer-toggle-button'));
    await fireEvent.press(screen.getByText('ホーム'));
    await waitFor(() => screen.getByTestId('home-notice-banner'));
    await act(async () => { response.resolve({ status: 'acknowledged' }); });
    expect(screen.getByTestId('home-notice-banner')).toBeOnTheScreen();
    expect(screen.queryByTestId('home-notice-error')).toBeNull();
    expect(screen.getByTestId('home-notice-close')).toBeEnabled();
  });

  it('does not acknowledge or navigate an old owner notice after UID changes', async () => {
    await openNotice('relink_required');
    jest.mocked(firebaseConfig.getCurrentUid).mockReturnValue('other-owner');
    await press('home-notice-close');
    await press('home-notice-relink');
    expect(ack).not.toHaveBeenCalled();
    expect(api.getPending).not.toHaveBeenCalled();
    expect(await loadRelinkIntent('other-owner')).toBe(false);
    expect(homeRoute?.getPathname()).toBe('/home');
  });

  it('ignores an acknowledgement completed after UID changes', async () => {
    const response = pending<{ status: 'acknowledged' }>();
    ack.mockReturnValueOnce(response.promise);
    await openNotice();
    await press('home-notice-close');
    jest.mocked(firebaseConfig.getCurrentUid).mockReturnValue('other-owner');
    await act(async () => { response.resolve({ status: 'acknowledged' }); });
    expect(screen.getByTestId('home-notice-banner')).toBeOnTheScreen();
    expect(ack).toHaveBeenCalledTimes(1);
  });

  it('does not display home data fetched under an identity that changed during loading', async () => {
    const response = pending<HomeDataResult>();
    mockFetchHomeData.mockReturnValueOnce(response.promise);
    await renderHomeRouter();
    await waitFor(() => expect(mockFetchHomeData).toHaveBeenCalledTimes(1));
    jest.mocked(firebaseConfig.getCurrentUid).mockReturnValue('other-owner');
    await act(async () => {
      response.resolve(okResult({ targetHours: 10, notice: makeNotice() }));
    });
    expect(screen.queryByTestId('home-notice-banner')).toBeNull();
  });

  it('checks the account action gate before close or relink and again after acknowledgement', async () => {
    let ready = true;
    jest.spyOn(AccountActionBoundaryModule, 'useAccountActions').mockReturnValue({
      ready: true, isReady: () => ready, request: jest.fn(),
    });
    const response = pending<{ status: 'acknowledged' }>();
    ack.mockReturnValueOnce(response.promise);
    await openNotice('relink_required');
    ready = false;
    await press('home-notice-close');
    await press('home-notice-relink');
    expect(ack).not.toHaveBeenCalled();
    expect(homeRoute?.getPathname()).toBe('/home');
    ready = true;
    await press('home-notice-close');
    ready = false;
    await act(async () => { response.resolve({ status: 'acknowledged' }); });
    expect(screen.getByTestId('home-notice-banner')).toBeOnTheScreen();
  });

  it.each(['cancel', 'failure'] as const)(
    'Home to the real XLink screen and %s back to Home retains the banner without acknowledging', async (outcome) => {
      if (outcome === 'cancel') browser.mockResolvedValueOnce({ type: 'cancel' });
      else api.begin.mockRejectedValueOnce(new Error('private-authorization-detail'));
      await enterRelink();
      await press('x-link-start');
      if (outcome === 'cancel') {
        await waitFor(() => expect(screen.getByTestId('x-link-start')).toBeEnabled());
        expect(browser).toHaveBeenCalledWith(authorizationUrl, redirect, { preferEphemeralSession: true });
      } else {
        await waitFor(() => expect(screen.getByTestId('x-link-error')).toHaveTextContent(communicationError));
      }
      await press('x-link-home');
      await waitFor(() => expect(homeRoute?.getPathname()).toBe('/home'));
      await waitFor(() => expect(screen.getByTestId('home-notice-text')).toHaveTextContent(messages.relink_required));
      expect(ack).not.toHaveBeenCalled();
      expect(api.confirm).not.toHaveBeenCalled();
      expect(serverNotice?.id).toBe('a'.repeat(64));
      expect(await loadRelinkIntent('owner')).toBe(false);
    },
  );

  it('failed candidate confirmation keeps the notification when returning Home', async () => {
    api.getPending.mockResolvedValue({ pending: candidate });
    api.confirm.mockRejectedValueOnce(new Error('confirmation-failed'));
    await openNotice('relink_required');
    await press('home-notice-relink');
    await waitFor(() => expect(screen.getByTestId('x-link-use-account')).toBeEnabled());
    await press('x-link-use-account');
    await press('x-link-deny');
    await waitFor(() => expect(screen.getByTestId('x-link-error')).toHaveTextContent(communicationError));
    await press('x-link-home');
    await waitFor(() => expect(homeRoute?.getPathname()).toBe('/home'));
    await waitFor(() => expect(screen.getByTestId('home-notice-banner')).toBeOnTheScreen());
    expect(ack).not.toHaveBeenCalled();
    expect(serverNotice?.kind).toBe('relink_required');
  });

  it('successful real XLink flow returns Home and refreshes server acknowledgement without a client ack', async () => {
    api.getPending.mockResolvedValueOnce({ pending: null }).mockResolvedValue({ pending: candidate });
    await enterRelink();
    const readsBeforeReturn = mockFetchHomeData.mock.calls.length;
    await press('x-link-start');
    await waitFor(() => expect(screen.getByTestId('x-link-use-account')).toBeEnabled());
    await press('x-link-use-account');
    expect(api.confirm).not.toHaveBeenCalled();
    expect(serverNotice?.kind).toBe('relink_required');
    await press('x-link-deny');
    await waitFor(() => expect(homeRoute?.getPathname()).toBe('/home'));
    await waitFor(() => expect(mockFetchHomeData.mock.calls.length).toBeGreaterThan(readsBeforeReturn));
    await waitFor(() => expect(screen.queryByTestId('home-notice-banner')).toBeNull());
    expect(api.confirm.mock.calls).toEqual([[candidate.candidateId, false]]);
    expect(ack).not.toHaveBeenCalled();
    expect(await loadRelinkIntent('owner')).toBe(false);
    expect(screen.getByTestId('home-percent-text')).toHaveTextContent('0.0%');
  });
});

describe('10-3g X投稿用の画像の再連携の案内(requirements 12, docs/design/10-3-x-post-image.md 3-2)', () => {
  const MEDIA_MESSAGE = 'Xへの投稿に画像を付けるため、Xの連携をやり直してください';

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-10-10T10:00:00+09:00'));
  });

  afterEach(async () => {
    await cleanup();
    await AsyncStorage.clear();
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('画像の案内だけが出る(連携切れのお知らせは出ない)', async () => {
    mockFetchHomeData.mockResolvedValue(okResult({ targetHours: 10, showMediaRelinkNotice: true }));
    await renderHomeRouter();

    await waitFor(() =>
      expect(screen.getByTestId('home-media-relink-notice-text')).toHaveTextContent(MEDIA_MESSAGE));
    expect(screen.getByTestId('home-media-relink-button')).toHaveTextContent('連携し直す');
    expect(screen.queryByTestId('home-notice-banner')).toBeNull();
  });

  it('連携が切れているとき(未読のX連携切れのお知らせ)は、連携切れのお知らせだけが出る', async () => {
    mockFetchHomeData.mockResolvedValue(okResult({
      targetHours: 10,
      notice: {
        schemaVersion: 1, id: 'a'.repeat(64), date: '2026-10-09', linkRevision: 1,
        kind: 'relink_required', readAt: null, message: 'X連携が切れています',
      },
      // homeDataRepository が「未読のrelink_requiredがある間は、こちらは出さない」と計算した値(3-1の4)
      showMediaRelinkNotice: false,
    }));
    await renderHomeRouter();

    await waitFor(() => screen.getByTestId('home-notice-banner'));
    expect(screen.getByTestId('home-notice-text')).toHaveTextContent('X連携が切れています');
    expect(screen.queryByTestId('home-media-relink-notice')).toBeNull();
  });

  it('media の許可がそろった(showMediaRelinkNotice=false)後は出ない', async () => {
    mockFetchHomeData.mockResolvedValue(okResult({ targetHours: 10, showMediaRelinkNotice: false }));
    await renderHomeRouter();

    await waitFor(() => screen.getByTestId('home-percent-text'));
    expect(screen.queryByTestId('home-media-relink-notice')).toBeNull();
  });

  it('「連携し直す」を押すと、設定の X 再連携と同じ流れ(x-link/mode=relink)へ進む', async () => {
    mockFetchHomeData.mockResolvedValue(okResult({ targetHours: 10, showMediaRelinkNotice: true }));
    await renderHomeRouter();
    await waitFor(() => screen.getByTestId('home-media-relink-button'));

    await fireEvent.press(screen.getByTestId('home-media-relink-button'));

    await waitFor(() => expect(homeRoute?.getPathname()).toBe('/x-link'));
    expect(homeRoute?.getSearchParams()).toEqual({ mode: 'relink' });
  });
});

describe('9-2b 先週のまとめポップアップ(requirements 11「9-2 の詳しい仕様」)', () => {
  // 2026-10-12(月)〜10-18(日)が「今週」。先週は 2026-10-05(月)〜10-11(日)。
  const WEEK_GOAL = { targetHours: 10, startDate: '2026-10-05', examDate: '2026-10-20' };

  afterEach(async () => {
    await cleanup();
    await AsyncStorage.clear();
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('その週に初めて開くと出て、「閉じる」で消え、同じ週の2回目は出ない', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-10-14T10:00:00+09:00'));
    mockFetchHomeData.mockResolvedValue(okResult(WEEK_GOAL));
    await renderHomeRouter();

    await waitFor(() => screen.getByTestId('weekly-summary-popup'));
    expect(screen.getByTestId('weekly-summary-total')).toHaveTextContent('0時間0分');
    expect(screen.getByTestId('weekly-summary-met-min-days')).toHaveTextContent('0日/7日');
    expect(screen.getByTestId('weekly-summary-met-goal-days')).toHaveTextContent('0日/7日');
    // 先々週(09-28〜10-04)は開始日(10-05)より前なので期間の日が1日もなく、比較は出さない
    expect(screen.queryByTestId('weekly-summary-comparison')).toBeNull();
    expect(screen.getByTestId('home-percent-text')).toBeTruthy(); // ホーム本体の下に重ねて出る

    await fireEvent.press(screen.getByTestId('weekly-summary-close'));
    await waitFor(() => expect(screen.queryByTestId('weekly-summary-popup')).toBeNull());
    expect(await loadWeeklySummaryNotice('owner')).toEqual({
      version: 1, uid: 'owner', lastShownWeekStart: '2026-10-05',
    });

    // 前面に戻っても(同じ週のため)もう出ない
    await act(async () => { triggerAppStateChange('background'); });
    await act(async () => { triggerAppStateChange('active'); });
    await waitFor(() => expect(mockFetchHomeData).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('weekly-summary-popup')).toBeNull();
  });

  it('次の週になるとまた出る', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-10-14T10:00:00+09:00'));
    mockFetchHomeData.mockResolvedValue(okResult(WEEK_GOAL));
    await renderHomeRouter();
    await waitFor(() => screen.getByTestId('weekly-summary-popup'));
    await fireEvent.press(screen.getByTestId('weekly-summary-close'));
    await waitFor(() => expect(screen.queryByTestId('weekly-summary-popup')).toBeNull());

    // 翌週の月曜(先週は10-12〜10-18。期間内)
    jest.setSystemTime(new Date('2026-10-19T10:00:00+09:00'));
    await act(async () => { jest.advanceTimersByTime(1_000); });
    await waitFor(() => screen.getByTestId('weekly-summary-popup'));
    expect(screen.getByTestId('weekly-summary-met-min-days')).toHaveTextContent('0日/7日');
    expect(await loadWeeklySummaryNotice('owner')).toMatchObject({ lastShownWeekStart: '2026-10-05' });
  });

  it('先週に目標の期間の日が1日もなければ出さない', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-10-14T10:00:00+09:00'));
    mockFetchHomeData.mockResolvedValue(okResult({
      ...WEEK_GOAL, startDate: '2026-09-01', examDate: '2026-10-01', // 試験日前日(09-30)が先週より前
    }));
    await renderHomeRouter();
    await waitFor(() => screen.getByTestId('home-percent-text'));
    expect(screen.queryByTestId('weekly-summary-popup')).toBeNull();
  });

  it('月曜1:00(日本時間)より前で、先週の最後の日が未判定なら出さない', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-10-12T00:30:00+09:00'));
    mockFetchHomeData.mockResolvedValue(okResult(WEEK_GOAL));
    await renderHomeRouter();
    await waitFor(() => screen.getByTestId('home-percent-text'));
    expect(screen.queryByTestId('weekly-summary-popup')).toBeNull();
    expect(await loadWeeklySummaryNotice('owner')).toBeNull();
  });

  it('登録前・課金切れ(ホームが表示されない)では出ない', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-10-14T10:00:00+09:00'));
    mockFetchHomeData.mockResolvedValue({ status: 'no_goal' } satisfies HomeDataResult);
    await renderHomeRouter();
    await waitFor(() => screen.getByTestId('home-goal-not-set-text'));
    expect(screen.queryByTestId('weekly-summary-popup')).toBeNull();
  });
});

describe('9-2c 初めての「先週のまとめ」閉じたあとのレビューのお願い(requirements 11「9-2 の詳しい仕様」)', () => {
  // 2026-10-12(月)〜10-18(日)が「今週」。先週は 2026-10-05(月)〜10-11(日)。
  const WEEK_GOAL = { targetHours: 10, startDate: '2026-10-05', examDate: '2026-10-20' };
  // home.tsx の REVIEW_REQUEST_DELAY_MS(「閉じる」から少し間を置いて呼ぶまでの待ち時間)と同じ値。
  const REVIEW_REQUEST_DELAY_MS = 1_000;

  async function openAndCloseWeeklySummary(): Promise<void> {
    await waitFor(() => screen.getByTestId('weekly-summary-popup'));
    await fireEvent.press(screen.getByTestId('weekly-summary-close'));
    await waitFor(() => expect(screen.queryByTestId('weekly-summary-popup')).toBeNull());
  }

  afterEach(async () => {
    await cleanup();
    await AsyncStorage.clear();
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('初めて閉じたときは、少し間を置いてから1回だけ requestReview を呼ぶ', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-10-14T10:00:00+09:00'));
    mockFetchHomeData.mockResolvedValue(okResult(WEEK_GOAL));
    await renderHomeRouter();
    await openAndCloseWeeklySummary();

    // 閉じた直後(ボタン操作への応答として)は呼ばない
    expect(StoreReview.requestReview).not.toHaveBeenCalled();
    await act(async () => { await jest.advanceTimersByTimeAsync(REVIEW_REQUEST_DELAY_MS - 1); });
    expect(StoreReview.requestReview).not.toHaveBeenCalled();

    await act(async () => { await jest.advanceTimersByTimeAsync(1); });
    expect(StoreReview.isAvailableAsync).toHaveBeenCalledTimes(1);
    expect(StoreReview.requestReview).toHaveBeenCalledTimes(1);
  });

  it('同じアカウントの2回目(次の週)のまとめを閉じても呼ばない', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-10-14T10:00:00+09:00'));
    mockFetchHomeData.mockResolvedValue(okResult(WEEK_GOAL));
    await renderHomeRouter();
    await openAndCloseWeeklySummary();
    await act(async () => { await jest.advanceTimersByTimeAsync(REVIEW_REQUEST_DELAY_MS); });
    expect(StoreReview.requestReview).toHaveBeenCalledTimes(1);

    // 翌週の月曜(先週は10-12〜10-18。期間内)にもう一度出る
    jest.setSystemTime(new Date('2026-10-19T10:00:00+09:00'));
    await act(async () => { await jest.advanceTimersByTimeAsync(1_000); });
    await openAndCloseWeeklySummary();
    await act(async () => { await jest.advanceTimersByTimeAsync(REVIEW_REQUEST_DELAY_MS); });
    expect(StoreReview.requestReview).toHaveBeenCalledTimes(1);
  });

  it('別のアカウントでは、そのアカウントの初回で改めて1回呼ぶ', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-10-14T10:00:00+09:00'));
    mockFetchHomeData.mockResolvedValue(okResult(WEEK_GOAL));
    await renderHomeRouter();
    await openAndCloseWeeklySummary();
    await act(async () => { await jest.advanceTimersByTimeAsync(REVIEW_REQUEST_DELAY_MS); });
    expect(StoreReview.requestReview).toHaveBeenCalledTimes(1);

    await cleanup();
    jest.mocked(firebaseConfig.getCurrentUid).mockReturnValue('other-owner');
    await renderHomeRouter();
    await openAndCloseWeeklySummary();
    expect(await loadWeeklySummaryNotice('other-owner')).toEqual({
      version: 1, uid: 'other-owner', lastShownWeekStart: '2026-10-05',
    });
    await act(async () => { await jest.advanceTimersByTimeAsync(REVIEW_REQUEST_DELAY_MS); });
    expect(StoreReview.requestReview).toHaveBeenCalledTimes(2);
  });

  it('isAvailableAsync が false(TestFlight 等)のときは呼ばない', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-10-14T10:00:00+09:00'));
    jest.mocked(StoreReview.isAvailableAsync).mockResolvedValueOnce(false);
    mockFetchHomeData.mockResolvedValue(okResult(WEEK_GOAL));
    await renderHomeRouter();
    await openAndCloseWeeklySummary();

    await act(async () => { await jest.advanceTimersByTimeAsync(REVIEW_REQUEST_DELAY_MS); });
    expect(StoreReview.isAvailableAsync).toHaveBeenCalledTimes(1);
    expect(StoreReview.requestReview).not.toHaveBeenCalled();
  });

  it('待っている間に画面を離れる(バックグラウンドになる)と呼ばない', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-10-14T10:00:00+09:00'));
    mockFetchHomeData.mockResolvedValue(okResult(WEEK_GOAL));
    await renderHomeRouter();
    await openAndCloseWeeklySummary();

    await act(async () => { triggerAppStateChange('background'); });
    await act(async () => { await jest.advanceTimersByTimeAsync(REVIEW_REQUEST_DELAY_MS); });
    expect(StoreReview.isAvailableAsync).not.toHaveBeenCalled();
    expect(StoreReview.requestReview).not.toHaveBeenCalled();
  });
});

describe('10-1e 24時間以上前に始めた計測のお知らせ(ホーム。requirements 3-2, 12)', () => {
  const MESSAGE = '24時間以上前に始めた計測は記録できませんでした';

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-10-10T10:00:00+09:00'));
    mockFetchHomeData.mockResolvedValue(okResult({ targetHours: 10 }));
    jest.mocked(StudySync.getStartTooOldNoticeUid).mockReturnValue(null);
  });

  afterEach(async () => {
    await cleanup();
    await AsyncStorage.clear();
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('端末の印(studyEventSender 由来)があれば表示し、「閉じる」で消え以後出ない', async () => {
    await writeStartTooOldNotice('owner');
    await renderHomeRouter();

    await waitFor(() => expect(screen.getByTestId('home-start-too-old-notice-text')).toHaveTextContent(MESSAGE));

    await fireEvent.press(screen.getByTestId('home-start-too-old-notice-close-button'));
    await waitFor(() => expect(screen.queryByTestId('home-start-too-old-notice')).toBeNull());
    expect(await loadStartTooOldNotice()).toBeNull();

    // タイマー→ホームを往復しても出ない(閉じた印は端末から消えている)
    await fireEvent.press(screen.getByText('タイマー'));
    await waitFor(() => screen.getByTestId('timer-toggle-button'));
    await fireEvent.press(screen.getByText('ホーム'));
    await waitFor(() => screen.getByTestId('home-percent-text'));
    expect(screen.queryByTestId('home-start-too-old-notice')).toBeNull();
  });

  it('別アカウントの印は表示しない(アカウント切替時の漏えい防止)', async () => {
    await writeStartTooOldNotice('other-owner');
    await renderHomeRouter();

    await waitFor(() => screen.getByTestId('home-percent-text'));
    expect(screen.queryByTestId('home-start-too-old-notice')).toBeNull();
  });

  it('ロック画面(native)の印を取り込んで表示し、取り込んだら native 側の印を消す', async () => {
    jest.mocked(StudySync.getStartTooOldNoticeUid).mockReturnValue('owner');
    await renderHomeRouter();

    await waitFor(() => expect(screen.getByTestId('home-start-too-old-notice-text')).toHaveTextContent(MESSAGE));
    expect(StudySync.clearStartTooOldNotice).toHaveBeenCalledTimes(1);
    expect(await loadStartTooOldNotice()).toEqual({ uid: 'owner' });
  });

  it('native の印が別アカウントのものなら取り込まず表示しない', async () => {
    jest.mocked(StudySync.getStartTooOldNoticeUid).mockReturnValue('other-owner');
    await renderHomeRouter();

    await waitFor(() => screen.getByTestId('home-percent-text'));
    expect(screen.queryByTestId('home-start-too-old-notice')).toBeNull();
    expect(StudySync.clearStartTooOldNotice).not.toHaveBeenCalled();
    expect(await loadStartTooOldNotice()).toBeNull();
  });

  it('印が無ければ表示しない', async () => {
    await renderHomeRouter();
    await waitFor(() => screen.getByTestId('home-percent-text'));
    expect(screen.queryByTestId('home-start-too-old-notice')).toBeNull();
  });
});
