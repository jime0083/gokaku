import type { JudgementSession } from '../dailyJudgement';
import type { HomeDailyResult } from '../homeSummary';
import type { RestSchedule } from '../restDays';
import {
  calculateWeeklySummary,
  isWeeklySummaryJudgementReady,
  type WeeklyComparison,
  type WeeklySummaryGoal,
  type WeeklySummaryInput,
  type WeeklySummaryOk,
} from '../weeklySummary';

const jst = (iso: string): number => Date.parse(`${iso}+09:00`);
const MIN = 60 * 1000;

const GOAL_ID = 'goal-1';
// 2024-01-01 は月曜日(実際のカレンダー上の事実として固定して使う)
const GOAL: WeeklySummaryGoal = { startDate: '2023-12-01', examDate: '2024-02-01' };
/** 先週(2024-01-01 月〜01-07 日)の水曜 10:00 */
const NOW = jst('2024-01-10T10:00:00');

const result = (
  date: string,
  studiedMinutes: number,
  overrides: Partial<HomeDailyResult> = {},
): HomeDailyResult => ({
  date,
  goalId: GOAL_ID,
  studiedMinutes,
  metMin: studiedMinutes >= 60,
  metGoal: studiedMinutes >= 120,
  ...overrides,
});

const studied = (date: string, minutes: number, overrides: Partial<JudgementSession> = {}): JudgementSession => ({
  goalId: GOAL_ID,
  startAt: jst(`${date}T09:00:00`),
  stopAt: jst(`${date}T09:00:00`) + minutes * MIN,
  checkEnabled: false,
  confirmations: [],
  ...overrides,
});

const input = (overrides: Partial<WeeklySummaryInput> = {}): WeeklySummaryInput => ({
  goalId: GOAL_ID,
  goal: GOAL,
  dailyResults: [],
  sessions: [],
  now: NOW,
  ...overrides,
});

const comparisonOf = (input2: WeeklySummaryInput): WeeklyComparison => {
  const summary = calculateWeeklySummary(input2);
  if (summary.status !== 'ok') {
    throw new Error('先週に期間の日があるテストのはずなのに no_data になった');
  }
  return summary.comparison;
};

const lastWeekResults = (minutesByDay: readonly number[]): HomeDailyResult[] =>
  ['2024-01-01', '2024-01-02', '2024-01-03', '2024-01-04', '2024-01-05', '2024-01-06', '2024-01-07'].map(
    (date, i) => result(date, minutesByDay[i] ?? 0),
  );

describe('calculateWeeklySummary', () => {
  it('先週(月〜日)の合計・届いた日数を集計する', () => {
    const summary = calculateWeeklySummary(
      input({
        goal: { startDate: '2024-01-01', examDate: '2024-02-01' }, // 開始日 = 先週の月曜(先々週は期間外)
        dailyResults: lastWeekResults([30, 60, 120, 0, 90, 61, 200]),
      }),
    );
    expect(summary).toMatchObject({
      status: 'ok',
      weekStart: '2024-01-01',
      weekEnd: '2024-01-07',
      totalMinutes: 30 + 60 + 120 + 0 + 90 + 61 + 200,
      total: { hours: 9, minutes: 21 },
      metMinDays: 5, // 60,120,90,61,200 が60分以上
      metMinDenominator: 7,
      metGoalDays: 2, // 120,200 が120分以上
      metGoalDenominator: 7,
      comparison: { status: 'no_comparison' }, // 先々週は開始日より前なので期間の日がない
    });
  });

  it('開始日が先週の途中の場合、開始日からの日だけで数え、分母も開始日からの日数にする', () => {
    const summary = calculateWeeklySummary(
      input({
        goal: { startDate: '2024-01-04', examDate: '2024-02-01' }, // 先週の木曜に開始
        dailyResults: [
          result('2024-01-01', 500), // 開始日より前 → 数えない
          result('2024-01-04', 60),
          result('2024-01-05', 30),
          result('2024-01-06', 0),
          result('2024-01-07', 120),
        ],
      }),
    );
    expect(summary).toMatchObject({
      status: 'ok',
      totalMinutes: 60 + 30 + 0 + 120,
      metMinDays: 2, // 60,120
      metMinDenominator: 4, // 01-04〜01-07 の4日
      metGoalDays: 1, // 120
      metGoalDenominator: 4,
    });
  });

  it('先週に目標の期間の日が1日もなければ出さない', () => {
    // 開始日が今週(先週より後)
    expect(
      calculateWeeklySummary(input({ goal: { startDate: '2024-01-08', examDate: '2024-02-01' } })),
    ).toEqual({ status: 'no_data' });
    // 試験日の前日が先週より前(試験日はもう過ぎている)
    expect(
      calculateWeeklySummary(input({ goal: { startDate: '2023-11-01', examDate: '2024-01-01' } })),
    ).toEqual({ status: 'no_data' });
  });

  it('試験日をまたぐ週は、試験日の前日までしか数えない(分母も変わる)', () => {
    const summary = calculateWeeklySummary(
      input({
        goal: { startDate: '2023-12-01', examDate: '2024-01-04' }, // 前日(01-03)までが期間
        dailyResults: [result('2024-01-01', 60), result('2024-01-02', 60), result('2024-01-03', 60)],
      }),
    );
    expect(summary).toMatchObject({
      status: 'ok',
      totalMinutes: 180,
      metMinDays: 3,
      metMinDenominator: 3, // 01-04〜01-07 は期間外
    });
  });

  it('先々週にも目標の期間の日があるときだけ比較を出し、増えた/減った/同じを判定する', () => {
    const goal: WeeklySummaryGoal = { startDate: '2023-12-01', examDate: '2024-02-01' };
    const base = (lastWeekTotalFirstDay: number) =>
      input({
        goal,
        dailyResults: [
          result('2023-12-25', 100), // 先々週(12/25〜12/31)
          result('2024-01-01', lastWeekTotalFirstDay), // 先週
        ],
      });
    expect(comparisonOf(base(150))).toEqual({
      status: 'increased',
      diffMinutes: 50,
      diff: { hours: 0, minutes: 50 },
    });
    expect(comparisonOf(base(50))).toEqual({
      status: 'decreased',
      diffMinutes: 50,
      diff: { hours: 0, minutes: 50 },
    });
    expect(comparisonOf(base(100))).toEqual({ status: 'same' });
  });

  it('先々週に目標の期間の日が1日もなければ比較を出さない', () => {
    const summary = calculateWeeklySummary(
      input({
        goal: { startDate: '2024-01-01', examDate: '2024-02-01' }, // 先々週は開始日より前
        dailyResults: [result('2024-01-01', 60)],
      }),
    );
    expect(summary).toMatchObject({ comparison: { status: 'no_comparison' } });
  });

  it('日本時間の週の境目(日曜23:59 と月曜0:00)で「先週」が1週間分ずれる', () => {
    // 2024-01-07(日)23:59:59 時点の先週は 2023-12-25〜2023-12-31
    const sunday = calculateWeeklySummary(
      input({ now: jst('2024-01-07T23:59:59'), dailyResults: [result('2023-12-25', 60)] }),
    );
    expect(sunday).toMatchObject({ status: 'ok', weekStart: '2023-12-25', weekEnd: '2023-12-31' });

    // 1秒後、2024-01-08(月)0:00:00 時点の先週は 2024-01-01〜2024-01-07
    const monday = calculateWeeklySummary(
      input({ now: jst('2024-01-08T00:00:00'), dailyResults: [result('2024-01-01', 60)] }),
    );
    expect(monday).toMatchObject({ status: 'ok', weekStart: '2024-01-01', weekEnd: '2024-01-07' });
  });

  it('判定していない日(dailyResults がない日)はセッションから勉強時間を補い合計に含めるが、届いた日数には数えない', () => {
    const summary = calculateWeeklySummary(
      input({
        dailyResults: [result('2024-01-01', 60, { metMin: true, metGoal: false })],
        // 01-02 は課金切れ等で判定されず dailyResults がないが、セッションの記録は残っている
        sessions: [studied('2024-01-02', 90)],
      }),
    );
    expect(summary).toMatchObject({
      status: 'ok',
      totalMinutes: 60 + 90,
      metMinDays: 1, // 01-02 はセッションのみで判定結果がないため数えない
      metMinDenominator: 7,
    });
  });

  it('確認OFFで止めずに放置した計測は16時間を超えた分を合計に数えない(problem P-027)', () => {
    // 先週水曜(01-03)10:00 に開始し、止めずに now(01-10 10:00。7日後)まで放置(確認OFF)。
    // 16時間の上限(開始+16時間 = 01-04 02:00)で打ち切られた扱いになるため、セッション由来の
    // 合計は 01-03分(840分)+01-04分(120分)=960分(16時間ちょうど)で、本来ならその後も
    // 積み増せてしまっていた分は含めない
    const running = studied('2024-01-03', 0, { startAt: jst('2024-01-03T10:00:00'), stopAt: null });
    const summary = calculateWeeklySummary(input({ sessions: [running] }));
    expect(summary).toMatchObject({ status: 'ok', totalMinutes: 960 });
  });

  it('他の目標の dailyResults・セッションは数えない', () => {
    const summary = calculateWeeklySummary(
      input({
        dailyResults: [
          result('2024-01-01', 60),
          result('2024-01-02', 999, { goalId: 'other-goal' }),
        ],
        sessions: [studied('2024-01-03', 30, { goalId: 'other-goal' })],
      }),
    );
    expect(summary).toMatchObject({ totalMinutes: 60, metMinDays: 1 });
  });

  it('不正なセッションは除外して続行し、excludedSessions で返す', () => {
    const summary = calculateWeeklySummary(
      input({
        sessions: [
          studied('2024-01-01', 30),
          // now(2024-01-10T10:00) より後に開始した計測中のセッションは不正(now < startAt)
          { ...studied('2024-01-10', 0), id: 'bad', startAt: jst('2024-01-10T11:00:00'), stopAt: null },
        ],
      }),
    );
    expect(summary).toMatchObject({ status: 'ok', totalMinutes: 30 });
    if (summary.status === 'ok') {
      expect(summary.excludedSessions).toEqual([{ index: 1, id: 'bad', message: expect.any(String) }]);
    }
  });

  it('不正な目標・dailyResults・now は RangeError', () => {
    expect(() => calculateWeeklySummary(input({ now: NaN }))).toThrow(RangeError);
    expect(() =>
      calculateWeeklySummary(input({ goal: { startDate: 'x', examDate: '2024-02-01' } })),
    ).toThrow(RangeError);
    expect(() =>
      calculateWeeklySummary(input({ goal: { startDate: '2023-12-01', examDate: 'x' } })),
    ).toThrow(RangeError);
    expect(() =>
      calculateWeeklySummary(
        input({ dailyResults: [result('2024-01-01', 10), result('2024-01-01', 20)] }),
      ),
    ).toThrow(RangeError);
    expect(() => calculateWeeklySummary(input({ dailyResults: [result('2024-01-01', -1)] }))).toThrow(
      RangeError,
    );
  });
});

describe('calculateWeeklySummary: 休みの曜日(9-3)', () => {
  // 先週(2024-01-01 月〜01-07 日)の土(01-06)・日(01-07)を休みにする
  const RESTS_SAT_SUN: RestSchedule = [{ from: '2020-01-01', weekdays: [0, 6] }];
  const RESTS_ALL: RestSchedule = [{ from: '2020-01-01', weekdays: [0, 1, 2, 3, 4, 5, 6] }];

  it('届いた日数の分母・分子は休みの日を除くが、合計の勉強時間は休みの日の分も含める', () => {
    const summary = calculateWeeklySummary(
      input({
        goal: { startDate: '2024-01-01', examDate: '2024-02-01', restSchedule: RESTS_SAT_SUN },
        dailyResults: lastWeekResults([30, 60, 120, 0, 90, 61, 200]), // 月〜日
      }),
    );
    expect(summary).toMatchObject({
      status: 'ok',
      totalMinutes: 30 + 60 + 120 + 0 + 90 + 61 + 200, // 土日の61・200分も合計に含める
      metMinDays: 3, // 月〜金のうち60分以上: 60, 120, 90(土日の61・200は除く)
      metMinDenominator: 5, // 月〜金の5日
      metGoalDays: 1, // 月〜金のうち120分以上: 120
      metGoalDenominator: 5,
    });
  });

  it('先週の期間の日がすべて休みなら、合計時間は出し届いた日数(分母0)は出さない', () => {
    const summary = calculateWeeklySummary(
      input({
        goal: { startDate: '2024-01-01', examDate: '2024-02-01', restSchedule: RESTS_ALL },
        dailyResults: lastWeekResults([30, 60, 120, 0, 90, 61, 200]),
      }),
    );
    expect(summary).toMatchObject({
      status: 'ok',
      totalMinutes: 30 + 60 + 120 + 0 + 90 + 61 + 200,
      metMinDays: 0,
      metMinDenominator: 0,
      metGoalDays: 0,
      metGoalDenominator: 0,
    });
  });

  it('先々週の期間の日がすべて休みでも、合計時間で比較を出す(比較の可否に休みは関係しない。2026-12-23)', () => {
    // 2023-12-01〜2023-12-31 は全曜日休み(先々週 12/25〜12/31 がすべて休み)、
    // 2024-01-01 から休みなしに変わる(先週 01/01〜01/07 は休みなし)
    const restSchedule: RestSchedule = [
      { from: '2023-12-01', weekdays: [0, 1, 2, 3, 4, 5, 6] },
      { from: '2024-01-01', weekdays: [] },
    ];
    const summary = calculateWeeklySummary(
      input({
        goal: { startDate: '2023-11-01', examDate: '2024-02-01', restSchedule },
        dailyResults: [result('2023-12-25', 100), result('2024-01-01', 150)],
      }),
    );
    expect(summary).toMatchObject({
      status: 'ok',
      metMinDenominator: 7, // 先週は休みなし
      comparison: { status: 'increased', diffMinutes: 50, diff: { hours: 0, minutes: 50 } }, // 先々週が全休でも合計時間で比較する
    });
  });

  it('休みの指定がなければ今までどおり(休みなし)', () => {
    const summary = calculateWeeklySummary(
      input({
        goal: { startDate: '2024-01-01', examDate: '2024-02-01' },
        dailyResults: lastWeekResults([30, 60, 120, 0, 90, 61, 200]),
      }),
    );
    expect(summary).toMatchObject({ metMinDenominator: 7, metGoalDenominator: 7 });
  });
});

describe('isWeeklySummaryJudgementReady(9-2b)', () => {
  // 先週 2024-01-01(月)〜01-07(日)。月曜(01-08)1:00(日本時間)が猶予の境目。
  const summaryOf = (overrides: Partial<WeeklySummaryInput> = {}): WeeklySummaryOk => {
    const summary = calculateWeeklySummary(input(overrides));
    if (summary.status !== 'ok') throw new Error('status ok のテストのはず');
    return summary;
  };

  it('先週の期間の最後の日(weekEnd)が判定済みなら、1:00 前でも ready', () => {
    const summary = summaryOf({ dailyResults: [result('2024-01-07', 60)] });
    expect(isWeeklySummaryJudgementReady({
      goalId: GOAL_ID, examDate: GOAL.examDate, summary,
      dailyResults: [result('2024-01-07', 60)], now: jst('2024-01-08T00:30:00'),
    })).toBe(true);
  });

  it('weekEnd が未判定で、月曜1:00(日本時間)より前なら not ready', () => {
    const summary = summaryOf();
    expect(isWeeklySummaryJudgementReady({
      goalId: GOAL_ID, examDate: GOAL.examDate, summary,
      dailyResults: [], now: jst('2024-01-08T00:59:59'),
    })).toBe(false);
  });

  it('weekEnd が未判定でも、月曜1:00(日本時間)以降なら ready(課金切れ等で判定されない日があるため)', () => {
    const summary = summaryOf();
    expect(isWeeklySummaryJudgementReady({
      goalId: GOAL_ID, examDate: GOAL.examDate, summary,
      dailyResults: [], now: jst('2024-01-08T01:00:00'),
    })).toBe(true);
  });

  it('試験日をまたぐ週は、期間の最後の日(試験日前日)の判定を見る(weekEnd ではない)', () => {
    // 試験日前日(01-03)までが期間。期間の最後の日(01-03)は判定済み、weekEnd(01-07)は未判定
    const goal: WeeklySummaryGoal = { startDate: '2023-12-01', examDate: '2024-01-04' };
    const summary = summaryOf({ goal, dailyResults: [result('2024-01-03', 60)] });
    expect(isWeeklySummaryJudgementReady({
      goalId: GOAL_ID, examDate: goal.examDate, summary,
      dailyResults: [result('2024-01-03', 60)], now: jst('2024-01-08T00:30:00'),
    })).toBe(true);
  });

  it('他の目標の dailyResults は判定済みとして数えない', () => {
    const summary = summaryOf();
    expect(isWeeklySummaryJudgementReady({
      goalId: GOAL_ID, examDate: GOAL.examDate, summary,
      dailyResults: [result('2024-01-07', 60, { goalId: 'other-goal' })],
      now: jst('2024-01-08T00:30:00'),
    })).toBe(false);
  });

  it('不正な examDate・now は RangeError', () => {
    const summary = summaryOf();
    expect(() => isWeeklySummaryJudgementReady({
      goalId: GOAL_ID, examDate: 'x', summary, dailyResults: [], now: NOW,
    })).toThrow(RangeError);
    expect(() => isWeeklySummaryJudgementReady({
      goalId: GOAL_ID, examDate: GOAL.examDate, summary, dailyResults: [], now: NaN,
    })).toThrow(RangeError);
  });

  describe('休みの曜日(9-3)', () => {
    it('期間内で休みでない最後の日を見る(weekEnd が休みなら、その前の休みでない日)', () => {
      // weekEnd(01-07、日曜)を休みにすると、最後に見る日は土曜(01-06)になる
      const restSchedule: RestSchedule = [{ from: '2020-01-01', weekdays: [0] }];
      const goal: WeeklySummaryGoal = { ...GOAL, restSchedule };
      const summary = summaryOf({ goal });
      // 01-06 が判定済みなら、月曜1:00(日本時間)より前でも ready
      expect(isWeeklySummaryJudgementReady({
        goalId: GOAL_ID, examDate: goal.examDate, summary, restSchedule,
        dailyResults: [result('2024-01-06', 60)], now: jst('2024-01-08T00:30:00'),
      })).toBe(true);
      // 01-06 が未判定なら、月曜1:00より前は not ready(weekEnd の01-07は休みなので見ない)
      expect(isWeeklySummaryJudgementReady({
        goalId: GOAL_ID, examDate: goal.examDate, summary, restSchedule,
        dailyResults: [], now: jst('2024-01-08T00:30:00'),
      })).toBe(false);
    });

    it('先週の期間の日がすべて休みなら、判定を待つ日がないためすぐ ready', () => {
      const restSchedule: RestSchedule = [{ from: '2020-01-01', weekdays: [0, 1, 2, 3, 4, 5, 6] }];
      const goal: WeeklySummaryGoal = { ...GOAL, restSchedule };
      const summary = summaryOf({ goal });
      expect(isWeeklySummaryJudgementReady({
        goalId: GOAL_ID, examDate: goal.examDate, summary, restSchedule,
        dailyResults: [], now: jst('2024-01-08T00:00:00'),
      })).toBe(true);
    });

    it('restSchedule を渡さなければ今までどおり(休みなし)', () => {
      const summary = summaryOf({ dailyResults: [result('2024-01-07', 60)] });
      expect(isWeeklySummaryJudgementReady({
        goalId: GOAL_ID, examDate: GOAL.examDate, summary,
        dailyResults: [result('2024-01-07', 60)], now: jst('2024-01-08T00:30:00'),
      })).toBe(true);
    });
  });
});
