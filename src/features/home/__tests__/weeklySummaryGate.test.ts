/**
 * resolveWeeklySummaryToShow(9-2b)のユニットテスト。shared の計算・判定(9-2a・9-2b)自体は
 * shared/__tests__/weeklySummary.test.ts で確認済みのため、ここでは「計算→判定→端末の記録」の
 * つなぎ方(no_data・判定待ち・もう出した・別の週はまた出す)だけを確認する。
 */
import type { HomeDailyResult, HomeGoal, JudgementSession, RestSchedule } from '@shared/index';

const mockLoadWeeklySummaryNotice = jest.fn();
jest.mock('../weeklySummaryNoticeStorage', () => ({
  loadWeeklySummaryNotice: mockLoadWeeklySummaryNotice,
}));

// ensureDeviceToken.test.ts と同じ理由で require で読み込む(jest.mock の factory が
// 未初期化の mock 変数を参照してしまうのを避けるため)。
const { resolveWeeklySummaryToShow } =
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('../weeklySummaryGate') as typeof import('../weeklySummaryGate');

const jst = (iso: string): number => Date.parse(`${iso}+09:00`);
const GOAL_ID = 'goal-1';
// 2024-01-01(月)〜01-07(日)が先週になる水曜 10:00
const NOW = jst('2024-01-10T10:00:00');
const GOAL: HomeGoal = { startDate: '2023-12-01', examDate: '2024-02-01', targetHours: 10 };
const dailyResult = (date: string, studiedMinutes: number): HomeDailyResult => ({
  date, goalId: GOAL_ID, studiedMinutes, metMin: true, metGoal: false,
});

beforeEach(() => {
  mockLoadWeeklySummaryNotice.mockReset();
});

const input = (overrides: {
  goal?: HomeGoal; dailyResults?: HomeDailyResult[]; sessions?: JudgementSession[]; now?: number;
} = {}) => ({
  uid: 'owner-a', goalId: GOAL_ID, goal: overrides.goal ?? GOAL,
  dailyResults: overrides.dailyResults ?? [dailyResult('2024-01-07', 60)],
  sessions: overrides.sessions ?? [], now: overrides.now ?? NOW,
});

it('計算が ok かつ判定済みかつ未提示なら summary を返す', async () => {
  mockLoadWeeklySummaryNotice.mockResolvedValue(null);
  const summary = await resolveWeeklySummaryToShow(input());
  expect(summary).toMatchObject({ status: 'ok', weekStart: '2024-01-01', weekEnd: '2024-01-07' });
  expect(mockLoadWeeklySummaryNotice).toHaveBeenCalledWith('owner-a');
});

it('先週に目標の期間の日が1日もない(no_data)なら null', async () => {
  mockLoadWeeklySummaryNotice.mockResolvedValue(null);
  const summary = await resolveWeeklySummaryToShow(input({
    goal: { ...GOAL, startDate: '2024-01-08' }, // 開始日が今週(先週より後)
  }));
  expect(summary).toBeNull();
  expect(mockLoadWeeklySummaryNotice).not.toHaveBeenCalled();
});

it('月曜1:00(日本時間)より前で weekEnd が未判定なら null(端末の記録は見ない)', async () => {
  const summary = await resolveWeeklySummaryToShow(input({
    dailyResults: [], now: jst('2024-01-08T00:30:00'),
  }));
  expect(summary).toBeNull();
  expect(mockLoadWeeklySummaryNotice).not.toHaveBeenCalled();
});

it('その週をもう出していれば null、別の週ならまた出す', async () => {
  mockLoadWeeklySummaryNotice.mockResolvedValue({ version: 1, uid: 'owner-a', lastShownWeekStart: '2024-01-01' });
  expect(await resolveWeeklySummaryToShow(input())).toBeNull();

  mockLoadWeeklySummaryNotice.mockResolvedValue({ version: 1, uid: 'owner-a', lastShownWeekStart: '2023-12-25' });
  const summary = await resolveWeeklySummaryToShow(input());
  expect(summary).toMatchObject({ status: 'ok', weekStart: '2024-01-01' });
});

it('不正な入力で計算が例外になっても null(ホーム本体の表示を壊さない)', async () => {
  const summary = await resolveWeeklySummaryToShow(input({ now: NaN }));
  expect(summary).toBeNull();
  expect(mockLoadWeeklySummaryNotice).not.toHaveBeenCalled();
});

it('端末の記録の読み込みに失敗しても例外を外に投げず、未提示として扱う', async () => {
  mockLoadWeeklySummaryNotice.mockRejectedValue(new Error('storage-failed'));
  const summary = await resolveWeeklySummaryToShow(input());
  expect(summary).toMatchObject({ status: 'ok', weekStart: '2024-01-01' });
});

describe('restSchedule(9-3h)', () => {
  it('restScheduleInvalid が true なら、計算を試さず null(先週のまとめだけ止める)', async () => {
    const summary = await resolveWeeklySummaryToShow({ ...input(), restScheduleInvalid: true });
    expect(summary).toBeNull();
    expect(mockLoadWeeklySummaryNotice).not.toHaveBeenCalled();
  });

  it('goal.restSchedule があれば calculateWeeklySummary に渡り、休みの日が分母から除かれる', async () => {
    mockLoadWeeklySummaryNotice.mockResolvedValue(null);
    // 2024-01-01(月)〜01-07(日)が先週。土日(0, 6)を休みにすると分母は5日になる
    const restSchedule: RestSchedule = [{ from: '2020-01-01', weekdays: [0, 6] }];
    const summary = await resolveWeeklySummaryToShow(input({ goal: { ...GOAL, restSchedule } }));
    expect(summary).toMatchObject({ status: 'ok', metMinDenominator: 5, metGoalDenominator: 5 });
  });
});
