import {
  buildAchievementStreakNotification as exportedBuildAchievement,
  buildMissedStudyNotification as exportedBuildMissed,
  calculateAchievementNotificationTime as exportedCalcAchievementTime,
  calculateMissedNotificationTime as exportedCalcMissedTime,
  calculateStreakDays as exportedCalcStreak,
  shouldSendAchievementStreakNotification as exportedShouldSend,
} from '../index';
import {
  buildAchievementStreakNotification,
  buildMissedStudyNotification,
  calculateAchievementNotificationTime,
  calculateMissedNotificationTime,
  calculateStreakDays,
  shouldSendAchievementStreakNotification,
  type MissedNotificationTimeInput,
  type StreakDailyResult,
  type StreakInput,
} from '../achievementNotification';
import { DAILY_MINUTES_RANGE } from '../pace';

/** 日本時間の ISO (+09:00) を epoch ミリ秒に(TZ に依存しない。dailyJudgement.test.ts と同じ考え方) */
const jst = (iso: string): number => Date.parse(`${iso}+09:00`);
const MIN = 60 * 1000;

const GOAL_ID = 'goal-1';
const START_DATE = '2026-10-01';
const TODAY = '2026-10-10';

const result = (date: string, metMin = true, goalId = GOAL_ID): StreakDailyResult => ({
  date,
  goalId,
  metMin,
});

const streakInput = (overrides: Partial<StreakInput> = {}): StreakInput => ({
  goalId: GOAL_ID,
  startDate: START_DATE,
  today: TODAY,
  dailyResults: [],
  todayMetMin: true,
  ...overrides,
});

describe('calculateStreakDays', () => {
  it('today が届いていれば today を含めて1日と数える', () => {
    expect(calculateStreakDays(streakInput({ dailyResults: [] }))).toBe(1);
  });

  it('today が届いていなければ 0', () => {
    expect(calculateStreakDays(streakInput({ todayMetMin: false }))).toBe(0);
  });

  it('境界: 4日連続(today含む)と5日連続', () => {
    const fourDays = [
      result('2026-10-07'), result('2026-10-08'), result('2026-10-09'),
    ];
    expect(calculateStreakDays(streakInput({ dailyResults: fourDays, today: '2026-10-10' })))
      .toBe(4);

    const fiveDays = [
      result('2026-10-06'), result('2026-10-07'), result('2026-10-08'), result('2026-10-09'),
    ];
    expect(calculateStreakDays(streakInput({ dailyResults: fiveDays, today: '2026-10-10' })))
      .toBe(5);
  });

  it('目標の開始日より前は数えない(開始日に途切れた扱いでそこで打ち切る)', () => {
    // 2026-09-30(開始日より前)が届いていても、開始日より前は数えない
    const dailyResults = [
      result('2026-09-30'), result(START_DATE),
    ];
    expect(calculateStreakDays(streakInput({ dailyResults, today: '2026-10-02' })))
      .toBe(2); // 10-02(today) + 10-01(startDate) の2日。09-30は数えない
  });

  it('today が開始日そのものでも1日と数える', () => {
    expect(calculateStreakDays(streakInput({ today: START_DATE, dailyResults: [] })))
      .toBe(1);
  });

  it('途切れ: 未達成の日があるとそこで途切れる', () => {
    const dailyResults = [
      result('2026-10-07'), result('2026-10-08', false), result('2026-10-09'),
    ];
    // today(10-10)・10-09 は届いたが、10-08 が未達成なので2日で打ち切る
    expect(calculateStreakDays(streakInput({ dailyResults, today: '2026-10-10' }))).toBe(2);
  });

  it('途切れ: 判定しなかった日(dailyResults が欠けている)でも途切れる', () => {
    const dailyResults = [
      result('2026-10-07'), result('2026-10-09'), // 10-08 が欠けている
    ];
    expect(calculateStreakDays(streakInput({ dailyResults, today: '2026-10-10' }))).toBe(2);
  });

  it('他の目標の結果は数えない(goalId で絞る)', () => {
    const dailyResults = [
      result('2026-10-09', true, 'other-goal'), result('2026-10-09', false, GOAL_ID),
    ];
    // 現goalの10-09はfalseなので途切れる
    expect(calculateStreakDays(streakInput({ dailyResults, today: '2026-10-10' }))).toBe(1);
  });

  it('today より後・today 自身の dailyResults は無視する', () => {
    const dailyResults = [
      result('2026-10-09'), result(TODAY), result('2026-10-11'),
    ];
    expect(calculateStreakDays(streakInput({ dailyResults, today: TODAY }))).toBe(2);
  });

  it('同じ日付の重複はRangeError', () => {
    const dailyResults = [result('2026-10-09'), result('2026-10-09')];
    expect(() => calculateStreakDays(streakInput({ dailyResults }))).toThrow(RangeError);
  });

  it('today が startDate より前ならRangeError', () => {
    expect(() => calculateStreakDays(streakInput({ today: '2026-09-30' }))).toThrow(RangeError);
  });

  it('goalId・日付・metMin の形式が不正ならRangeError', () => {
    expect(() => calculateStreakDays(streakInput({ goalId: '' }))).toThrow(RangeError);
    expect(() => calculateStreakDays(streakInput({ startDate: '2026-02-30' }))).toThrow(RangeError);
    expect(() => calculateStreakDays(streakInput({ today: 'invalid' as unknown as string })))
      .toThrow(RangeError);
    expect(() => calculateStreakDays(streakInput({
      dailyResults: [{ date: 'invalid', goalId: GOAL_ID, metMin: true }],
    }))).toThrow(RangeError);
    expect(() => calculateStreakDays(streakInput({
      dailyResults: [{ date: '2026-10-09', goalId: GOAL_ID, metMin: 1 as unknown as boolean }],
    }))).toThrow(RangeError);
  });

  it('shared/index から同じ API を公開する', () => {
    expect(exportedCalcStreak).toBe(calculateStreakDays);
  });
});

describe('shouldSendAchievementStreakNotification', () => {
  it('境界: 4日は出さず、5日は出す', () => {
    expect(shouldSendAchievementStreakNotification(4)).toBe(false);
    expect(shouldSendAchievementStreakNotification(5)).toBe(true);
  });

  it('5の倍数(10・15・20)は出す。それ以外は出さない', () => {
    expect(shouldSendAchievementStreakNotification(10)).toBe(true);
    expect(shouldSendAchievementStreakNotification(15)).toBe(true);
    expect(shouldSendAchievementStreakNotification(20)).toBe(true);
    expect(shouldSendAchievementStreakNotification(6)).toBe(false);
    expect(shouldSendAchievementStreakNotification(1)).toBe(false);
    expect(shouldSendAchievementStreakNotification(0)).toBe(false);
  });

  it('負数・非整数はRangeError', () => {
    expect(() => shouldSendAchievementStreakNotification(-1)).toThrow(RangeError);
    expect(() => shouldSendAchievementStreakNotification(1.5)).toThrow(RangeError);
  });

  it('shared/index から同じ API を公開する', () => {
    expect(exportedShouldSend).toBe(shouldSendAchievementStreakNotification);
  });
});

describe('calculateAchievementNotificationTime', () => {
  it('開始時刻・今日のそれまでの合計・最低勉強時間から届く時刻を求める', () => {
    const sessionStartAt = jst('2026-10-07T09:00:00');
    const result1 = calculateAchievementNotificationTime({
      sessionStartAt,
      todaySoFarMinutes: 30,
      minDailyMinutes: 60,
    });
    expect(result1).toBe(sessionStartAt + 30 * MIN);
  });

  it('すでに届いている場合は null', () => {
    expect(calculateAchievementNotificationTime({
      sessionStartAt: jst('2026-10-07T09:00:00'),
      todaySoFarMinutes: 60,
      minDailyMinutes: 60,
    })).toBeNull();
    expect(calculateAchievementNotificationTime({
      sessionStartAt: jst('2026-10-07T09:00:00'),
      todaySoFarMinutes: 90,
      minDailyMinutes: 60,
    })).toBeNull();
  });

  it('境界: 日本時間の0:00をまたぐ場合はnull、またがなければ値を返す', () => {
    // 23:30開始、残り29分 → 23:59、またがない
    const notCrossing = calculateAchievementNotificationTime({
      sessionStartAt: jst('2026-10-07T23:30:00'),
      todaySoFarMinutes: 0,
      minDailyMinutes: 29,
    });
    expect(notCrossing).toBe(jst('2026-10-07T23:59:00'));

    // 23:30開始、残り30分 → ちょうど0:00(翌日扱い) → またぐのでnull
    expect(calculateAchievementNotificationTime({
      sessionStartAt: jst('2026-10-07T23:30:00'),
      todaySoFarMinutes: 0,
      minDailyMinutes: 30,
    })).toBeNull();

    // 23:30開始、残り31分 → 0:01(翌日) → またぐのでnull
    expect(calculateAchievementNotificationTime({
      sessionStartAt: jst('2026-10-07T23:30:00'),
      todaySoFarMinutes: 0,
      minDailyMinutes: 31,
    })).toBeNull();
  });

  it('最低勉強時間の最大値16時間(960分): またがなければ値、またげばnull', () => {
    const maxMinutes = DAILY_MINUTES_RANGE.max;
    expect(maxMinutes).toBe(960);

    // 0:00開始なら16時間後の16:00で、またがない
    const startOfDay = jst('2026-10-07T00:00:00');
    expect(calculateAchievementNotificationTime({
      sessionStartAt: startOfDay,
      todaySoFarMinutes: 0,
      minDailyMinutes: maxMinutes,
    })).toBe(startOfDay + maxMinutes * MIN);

    // 9:00開始だと16時間後は翌日1:00になり、またぐのでnull
    expect(calculateAchievementNotificationTime({
      sessionStartAt: jst('2026-10-07T09:00:00'),
      todaySoFarMinutes: 0,
      minDailyMinutes: maxMinutes,
    })).toBeNull();
  });

  it('不正な入力はRangeError', () => {
    expect(() => calculateAchievementNotificationTime({
      sessionStartAt: Number.NaN,
      todaySoFarMinutes: 0,
      minDailyMinutes: 60,
    })).toThrow(RangeError);
    expect(() => calculateAchievementNotificationTime({
      sessionStartAt: jst('2026-10-07T09:00:00'),
      todaySoFarMinutes: -1,
      minDailyMinutes: 60,
    })).toThrow(RangeError);
    expect(() => calculateAchievementNotificationTime({
      sessionStartAt: jst('2026-10-07T09:00:00'),
      todaySoFarMinutes: 0,
      minDailyMinutes: 1.5,
    })).toThrow(RangeError);
  });

  it('shared/index から同じ API を公開する', () => {
    expect(exportedCalcAchievementTime).toBe(calculateAchievementNotificationTime);
  });
});

describe('calculateMissedNotificationTime', () => {
  const DATE = '2026-10-07';
  const START_DATE_M = '2026-10-01';
  const EXAM_DATE = '2027-02-01';

  const missedInput = (
    overrides: Partial<MissedNotificationTimeInput> = {},
  ): MissedNotificationTimeInput => ({
    date: DATE,
    startDate: START_DATE_M,
    examDate: EXAM_DATE,
    minDailyMinutes: 120,
    now: jst('2026-10-07T00:00:00'),
    alreadyMet: false,
    achievementTime: null,
    ...overrides,
  });

  it('23:00 − 最低勉強時間(例: 最低2時間なら21:00)を返す', () => {
    expect(calculateMissedNotificationTime(missedInput())).toBe(jst('2026-10-07T21:00:00'));
  });

  it('最低勉強時間の最大値16時間(960分): 23:00-16:00=7:00', () => {
    const maxMinutes = DAILY_MINUTES_RANGE.max;
    expect(calculateMissedNotificationTime(missedInput({ minDailyMinutes: maxMinutes })))
      .toBe(jst('2026-10-07T07:00:00'));
  });

  it('境界: 時刻を過ぎていればnull、過ぎていなければ値を返す', () => {
    const fixedAt = jst('2026-10-07T21:00:00');
    expect(calculateMissedNotificationTime(missedInput({ now: fixedAt }))).toBe(fixedAt);
    expect(calculateMissedNotificationTime(missedInput({ now: fixedAt + 1 }))).toBeNull();
    expect(calculateMissedNotificationTime(missedInput({ now: fixedAt - 1 }))).toBe(fixedAt);
  });

  it('その日すでに最低勉強時間に届いていればnull', () => {
    expect(calculateMissedNotificationTime(missedInput({ alreadyMet: true }))).toBeNull();
  });

  it('計測中で届く時刻が23:00-最低勉強時間以前ならnull、後なら値を返す', () => {
    const fixedAt = jst('2026-10-07T21:00:00');
    expect(calculateMissedNotificationTime(missedInput({ achievementTime: fixedAt })))
      .toBeNull();
    expect(calculateMissedNotificationTime(missedInput({ achievementTime: fixedAt - 1 })))
      .toBeNull();
    expect(calculateMissedNotificationTime(missedInput({ achievementTime: fixedAt + 1 })))
      .toBe(fixedAt);
  });

  it('判定する日の範囲: 開始日は含み、開始日より前・試験日以降は対象外(null)', () => {
    expect(calculateMissedNotificationTime(missedInput({
      date: START_DATE_M, now: jst(`${START_DATE_M}T00:00:00`),
    }))).toBe(jst(`${START_DATE_M}T21:00:00`));
    expect(calculateMissedNotificationTime(missedInput({
      date: '2026-09-30', now: jst('2026-09-30T00:00:00'),
    }))).toBeNull();
    expect(calculateMissedNotificationTime(missedInput({
      date: EXAM_DATE, now: jst(`${EXAM_DATE}T00:00:00`),
    }))).toBeNull();
    const dayBeforeExam = '2027-01-31';
    expect(calculateMissedNotificationTime(missedInput({
      date: dayBeforeExam, now: jst(`${dayBeforeExam}T00:00:00`),
    }))).toBe(jst(`${dayBeforeExam}T21:00:00`));
  });

  it('不正な入力はRangeError', () => {
    expect(() => calculateMissedNotificationTime(missedInput({ date: '2026-02-30' })))
      .toThrow(RangeError);
    expect(() => calculateMissedNotificationTime(missedInput({ minDailyMinutes: -1 })))
      .toThrow(RangeError);
    expect(() => calculateMissedNotificationTime(missedInput({ now: Number.NaN })))
      .toThrow(RangeError);
    expect(() => calculateMissedNotificationTime(missedInput({
      alreadyMet: 1 as unknown as boolean,
    }))).toThrow(RangeError);
    expect(() => calculateMissedNotificationTime(missedInput({
      achievementTime: Number.NaN,
    }))).toThrow(RangeError);
  });

  it('shared/index から同じ API を公開する', () => {
    expect(exportedCalcMissedTime).toBe(calculateMissedNotificationTime);
  });
});

describe('buildAchievementStreakNotification', () => {
  it('文面: 題名「◯日連続達成！」、本文「最低勉強時間を◯日連続で達成しました。この調子で合格まで積み上げましょう」', () => {
    expect(buildAchievementStreakNotification(5)).toEqual({
      title: '5日連続達成！',
      body: '最低勉強時間を5日連続で達成しました。この調子で合格まで積み上げましょう',
    });
    expect(buildAchievementStreakNotification(10)).toEqual({
      title: '10日連続達成！',
      body: '最低勉強時間を10日連続で達成しました。この調子で合格まで積み上げましょう',
    });
  });

  it('0以下・非整数はRangeError', () => {
    expect(() => buildAchievementStreakNotification(0)).toThrow(RangeError);
    expect(() => buildAchievementStreakNotification(-5)).toThrow(RangeError);
    expect(() => buildAchievementStreakNotification(5.5)).toThrow(RangeError);
  });

  it('shared/index から同じ API を公開する', () => {
    expect(exportedBuildAchievement).toBe(buildAchievementStreakNotification);
  });
});

describe('buildMissedStudyNotification', () => {
  it('文面: 題名「まだ間に合います」、本文「今日の最低勉強時間(△)にまだ届いていません。今から始めましょう」', () => {
    expect(buildMissedStudyNotification(120)).toEqual({
      title: 'まだ間に合います',
      body: '今日の最低勉強時間(2時間0分)にまだ届いていません。今から始めましょう',
    });
    expect(buildMissedStudyNotification(90)).toEqual({
      title: 'まだ間に合います',
      body: '今日の最低勉強時間(1時間30分)にまだ届いていません。今から始めましょう',
    });
  });

  it('入力範囲の最小値(10分)・最大値(16時間=960分)でも今の表示と同じ書き方(0分も省略しない)', () => {
    expect(buildMissedStudyNotification(DAILY_MINUTES_RANGE.min).body)
      .toContain('0時間10分');
    expect(buildMissedStudyNotification(DAILY_MINUTES_RANGE.max).body)
      .toContain('16時間0分');
  });

  it('負数・非整数はRangeError', () => {
    expect(() => buildMissedStudyNotification(-1)).toThrow(RangeError);
    expect(() => buildMissedStudyNotification(1.5)).toThrow(RangeError);
  });

  it('shared/index から同じ API を公開する', () => {
    expect(exportedBuildMissed).toBe(buildMissedStudyNotification);
  });
});
