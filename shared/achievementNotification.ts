/**
 * 達成・未達成の通知の計算(requirements 11「9-1 の詳しい仕様」「9-3 の詳しい仕様」)。
 * 画面・ネイティブ・予約(expo-notifications 等)の処理は含まない純粋な関数のみ。
 *
 * 連続の日数(calculateStreakDays):
 * - 今の目標(goalId)の中で、today からさかのぼって最低勉強時間に届いた日が途切れずに続いた日数(today を含む)
 * - today より前の日は確定した判定結果(dailyResults に当たるもの)を使い、today は todayMetMin(呼び出し側が
 *   その日のそれまでの合計 ≥ 最低勉強時間で判断した値)を使う
 * - 届かなかった日・判定結果がない日(課金切れ等で判定しなかった日)があれば、そこで途切れる
 * - 休みの曜日(restSchedule)の日は、届いていても届いていなくても連続の日数を +1 しない(今日(today)が
 *   休みの日でも同じ)。途切れもせず、その日はないものとして前の日を引き続き調べる(2026-12-23 ユーザー決定。
 *   休みの日はサーバーが判定せず「届いたか」の記録が残らないため)
 * - 目標の開始日(startDate)より前は数えない
 *
 * 達成の通知を出すか(shouldSendAchievementStreakNotification):
 * - 届いた結果の連続の日数が 5 の倍数(5・10・15…)になる日だけ true
 *
 * 達成の通知が届く時刻(calculateAchievementNotificationTime):
 * - 計測の開始時刻・今日のそれまでの合計(計測を始める時点まで)・最低勉強時間から、合計が最低勉強時間に届く時刻を求める
 * - 日本時間の 0:00 をまたぐ場合(その日のうちに届かない)、すでに届いている場合は null
 * - 計測を始めた日が休みの曜日(restSchedule)なら null(9-3。休みの日には「○日連続達成」の通知を出さない)
 *
 * 未達成の通知の時刻(calculateMissedNotificationTime):
 * - 判定する日(目標の開始日〜試験日の前日)について「23:00 − 最低勉強時間」(日本時間)の時刻を求める
 * - その時刻を過ぎていれば null。その日すでに最低勉強時間に届いていれば null
 * - 計測中で、達成の通知が届く時刻がその時刻以前なら null(その時刻より後に届くなら、その時刻を返す)
 * - 判定する日の範囲外(開始日より前・試験日以降)は null
 * - 判定する日が休みの曜日(restSchedule)なら null(9-3。休みの日に未達成の通知は出さない)
 */

import {
  addDays,
  type DateKey,
  diffDays,
  isValidDateKey,
  jstStartOfDay,
  jstStartOfNextDay,
  toJstDateKey,
} from './date';
import { type HoursMinutes, splitHoursMinutes } from './displayNumber';
import { isRestDay, type RestSchedule } from './restDays';
import { MS_PER_MINUTE } from './studyTime';

/** 23:00(日本時間)の、その日の 0:00 からの分数 */
const MISSED_NOTIFICATION_BASE_MINUTES = 23 * 60;

function assertNonNegativeInteger(value: unknown, name: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} は 0 以上の整数である必要があります: ${String(value)}`);
  }
}

function assertPositiveInteger(value: unknown, name: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${name} は 1 以上の整数である必要があります: ${String(value)}`);
  }
}

function assertFiniteNumber(value: unknown, name: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`${name} は有限の数値である必要があります: ${String(value)}`);
  }
}

function assertDateKey(value: unknown, name: string): asserts value is DateKey {
  if (typeof value !== 'string' || !isValidDateKey(value)) {
    throw new RangeError(`${name} は実在する 'YYYY-MM-DD' である必要があります: ${String(value)}`);
  }
}

function assertGoalId(value: unknown): asserts value is string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new RangeError(`goalId は空白以外を含む文字列である必要があります: ${String(value)}`);
  }
}

function assertBoolean(value: unknown, name: string): asserts value is boolean {
  if (typeof value !== 'boolean') {
    throw new RangeError(`${name} は boolean である必要があります: ${String(value)}`);
  }
}

/** 連続の日数の計算に使う、判定済みの日の結果(users/{uid}/dailyResults の該当項目) */
export type StreakDailyResult = {
  date: DateKey;
  goalId: string;
  metMin: boolean;
};

export type StreakInput = {
  /** 今の目標の goalId */
  goalId: string;
  /** 目標の開始日(登録日) */
  startDate: DateKey;
  /** 連続日数を数える最後の日(通常は今日) */
  today: DateKey;
  /**
   * today より前の、確定した判定結果。他の目標・today 以降の日付のものが含まれていてもよい
   * (goalId で絞り、today 以降は無視する)
   */
  dailyResults: readonly StreakDailyResult[];
  /** today の時点で、その日の勉強時間の合計が最低勉強時間に届いているか */
  todayMetMin: boolean;
  /** 休みの曜日の設定(9-3。未指定なら休みなし) */
  restSchedule?: RestSchedule;
};

function assertStreakDailyResult(result: StreakDailyResult): void {
  assertDateKey(result.date, 'dailyResults の date');
  assertBoolean(result.metMin, `dailyResults(${result.date}) の metMin`);
}

/**
 * today より前の、goalId が一致する判定結果を日付ごとにする(startDate 〜 today の前日のみ)。
 * 同じ日付が重複したら RangeError(homeSummary の collectDailyResults と同じ考え方)。
 */
function collectStreakResults(
  results: readonly StreakDailyResult[],
  goalId: string,
  startDate: DateKey,
  today: DateKey,
): ReadonlyMap<DateKey, StreakDailyResult> {
  return results
    .filter((result) => result.goalId === goalId)
    .reduce((map, result) => {
      assertStreakDailyResult(result);
      if (diffDays(startDate, result.date) < 0 || diffDays(today, result.date) >= 0) {
        return map;
      }
      if (map.has(result.date)) {
        throw new RangeError(`dailyResults の日付が重複しています: ${result.date}`);
      }
      return new Map(map).set(result.date, result);
    }, new Map<DateKey, StreakDailyResult>());
}

/**
 * today からさかのぼって、最低勉強時間に届いた日が途切れずに続いた日数(today を含む)。
 * 休みの曜日(restSchedule)の日は、届いていても届いていなくても +1 しない(today でも同じ)。
 * 途切れもせず、その日はないものとして前の日を引き続き調べる。startDate より前は数えない。
 */
export function calculateStreakDays(input: StreakInput): number {
  const { goalId, startDate, today, dailyResults, todayMetMin, restSchedule } = input;
  assertGoalId(goalId);
  assertDateKey(startDate, 'startDate');
  assertDateKey(today, 'today');
  if (diffDays(startDate, today) < 0) {
    throw new RangeError(`today は startDate 以降である必要があります: ${startDate} / ${today}`);
  }
  assertBoolean(todayMetMin, 'todayMetMin');

  // 検証(不正な dailyResults・restSchedule への気付き)は分岐によらず必ず行う
  const judged = collectStreakResults(dailyResults, goalId, startDate, today);

  let count = 0;
  let cursor: DateKey = today;
  let isToday = true;
  for (;;) {
    if (!isRestDay(restSchedule, cursor)) {
      const met = isToday ? todayMetMin : judged.get(cursor)?.metMin === true;
      if (!met) break;
      count += 1;
    }
    if (diffDays(startDate, cursor) <= 0) break;
    cursor = addDays(cursor, -1);
    isToday = false;
  }
  return count;
}

/** 連続の日数が 5 の倍数(5・10・15…)なら true(達成の通知を出す日) */
export function shouldSendAchievementStreakNotification(streakDays: number): boolean {
  assertNonNegativeInteger(streakDays, 'streakDays');
  return streakDays > 0 && streakDays % 5 === 0;
}

export type AchievementNotificationTimeInput = {
  /** 計測を始めた時刻(epoch ミリ秒) */
  sessionStartAt: number;
  /** 計測を始める時点までの、今日の勉強時間の合計(分) */
  todaySoFarMinutes: number;
  /** 1日の最低勉強時間(分) */
  minDailyMinutes: number;
  /** 休みの曜日の設定(9-3。未指定なら休みなし) */
  restSchedule?: RestSchedule;
};

/**
 * 計測の開始時刻・今日のそれまでの合計・最低勉強時間から、合計が最低勉強時間に届く時刻(epoch ミリ秒)を求める。
 * すでに届いている場合、日本時間の 0:00 をまたぐ場合(その日のうちに届かない)は null。
 * 計測を始めた日が休みの曜日(restSchedule)なら null(9-3。休みの日には達成の通知を出さない)。
 */
export function calculateAchievementNotificationTime(
  input: AchievementNotificationTimeInput,
): number | null {
  const { sessionStartAt, todaySoFarMinutes, minDailyMinutes, restSchedule } = input;
  assertFiniteNumber(sessionStartAt, 'sessionStartAt');
  assertNonNegativeInteger(todaySoFarMinutes, 'todaySoFarMinutes');
  assertNonNegativeInteger(minDailyMinutes, 'minDailyMinutes');
  if (isRestDay(restSchedule, toJstDateKey(sessionStartAt))) {
    return null;
  }

  if (todaySoFarMinutes >= minDailyMinutes) {
    return null;
  }
  const remainingMinutes = minDailyMinutes - todaySoFarMinutes;
  const candidate = sessionStartAt + remainingMinutes * MS_PER_MINUTE;
  const nextDayStart = jstStartOfNextDay(toJstDateKey(sessionStartAt));
  if (candidate >= nextDayStart) {
    return null;
  }
  return candidate;
}

export type MissedNotificationTimeInput = {
  /** 判定する日 */
  date: DateKey;
  /** 目標の開始日(登録日) */
  startDate: DateKey;
  /** 試験日 */
  examDate: DateKey;
  /** 1日の最低勉強時間(分) */
  minDailyMinutes: number;
  /** 現在時刻(epoch ミリ秒) */
  now: number;
  /** date の時点で、すでにその日の最低勉強時間に届いているか */
  alreadyMet: boolean;
  /**
   * 計測中の場合、達成の通知が届く時刻(calculateAchievementNotificationTime の結果)。
   * 計測していない、またはその日のうちに届かない場合は null
   */
  achievementTime: number | null;
  /** 休みの曜日の設定(9-3。未指定なら休みなし) */
  restSchedule?: RestSchedule;
};

/**
 * 判定する日(startDate 〜 examDate の前日)の「23:00 − 最低勉強時間」(日本時間)の時刻を求める。
 * その時刻を過ぎていれば null。date の時点ですでに届いていれば null。
 * 計測中で、達成の通知が届く時刻がこの時刻以前なら null(それより後に届くなら、この時刻を返す)。
 * date が判定する日の範囲外(開始日より前・試験日以降)なら null。休みの曜日(restSchedule)なら null。
 */
export function calculateMissedNotificationTime(
  input: MissedNotificationTimeInput,
): number | null {
  const { date, startDate, examDate, minDailyMinutes, now, alreadyMet, achievementTime, restSchedule } = input;
  assertDateKey(date, 'date');
  assertDateKey(startDate, 'startDate');
  assertDateKey(examDate, 'examDate');
  assertNonNegativeInteger(minDailyMinutes, 'minDailyMinutes');
  assertFiniteNumber(now, 'now');
  assertBoolean(alreadyMet, 'alreadyMet');
  if (achievementTime !== null) {
    assertFiniteNumber(achievementTime, 'achievementTime');
  }

  if (diffDays(startDate, date) < 0 || diffDays(examDate, date) >= 0) {
    return null;
  }
  if (isRestDay(restSchedule, date)) {
    return null;
  }

  const fixedAt = jstStartOfDay(date) + (MISSED_NOTIFICATION_BASE_MINUTES - minDailyMinutes) * MS_PER_MINUTE;
  if (now > fixedAt) {
    return null;
  }
  if (alreadyMet) {
    return null;
  }
  if (achievementTime !== null && achievementTime <= fixedAt) {
    return null;
  }
  return fixedAt;
}

export type NotificationContent = { title: string; body: string };

/** 「○日連続達成！」(5日・10日連続達成などのお祝い) */
export function buildAchievementStreakNotification(streakDays: number): NotificationContent {
  assertPositiveInteger(streakDays, 'streakDays');
  return {
    title: `${streakDays}日連続達成！`,
    body: `最低勉強時間を${streakDays}日連続で達成しました。この調子で合格まで積み上げましょう`,
  };
}

/** 「まだ間に合います」(23:00 − 最低勉強時間、の未達成通知) */
export function buildMissedStudyNotification(minDailyMinutes: number): NotificationContent {
  assertNonNegativeInteger(minDailyMinutes, 'minDailyMinutes');
  const { hours, minutes }: HoursMinutes = splitHoursMinutes(minDailyMinutes);
  return {
    title: 'まだ間に合います',
    body: `今日の最低勉強時間(${hours}時間${minutes}分)にまだ届いていません。今から始めましょう`,
  };
}
