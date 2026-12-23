/**
 * 毎週月曜の初回起動時に出す「先週のまとめ」の計算(requirements 11「9-2 の詳しい仕様」「9-3 の詳しい仕様」)。
 *
 * - 「先週」は日本時間の月曜〜日曜の7日(今日が属する週の直前の週)
 * - 合計の勉強時間・達成日数は、ホームと同じ数え方(shared/homeSummary.ts)を使う:
 *   判定済みの日(dailyResults がある日)は dailyResults.studiedMinutes / metMin / metGoal を正とする。
 *   判定していない日(dailyResults がない日。課金切れ等で 0:00 の判定が行われなかった日)は、
 *   ホームの積み上げ時間と同じ方法(その目標のセッションから aggregateEffectiveDailyStudyMinutes で計算)で
 *   勉強時間を補う(ホームの accumulatedMinutes が課金切れの日の計測も積み上げに含めているのと同じ扱い)。
 *   ただし metMin / metGoal(達成したかどうか)は判定済みの日の値しか存在しないため、
 *   判定していない日は「届いた日数」には数えない(ホームの metMinDays / metGoalDays が
 *   判定済みの日だけを数えているのと同じ扱い)
 * - 「届いた日数」の分母は、ホームの elapsedDays(判定済みの日数)ではなく、
 *   先週のうち目標の期間(開始日〜試験日の前日)に入る日数のうち、休みの曜日(restSchedule)ではない日数
 *   (2026-12-22・2026-12-23 仕様決定の記載どおり)。そのため判定していない日があっても分母には数える(分子には数えない)。
 *   合計の勉強時間は休みの日の分も含める(休みの日に勉強した時間は合計に足す)
 * - 先週に目標の期間の日が1日もなければ出さない(status: 'no_data')。先週の期間の日がすべて休みなら、
 *   合計の勉強時間は出す(denominator が 0 になる。呼び出し側は denominator === 0 のとき「届いた日数」の行を出さない)
 * - 前の週(先々週)との比較を出すかどうかは、休みの曜日に関係なく今までどおり「先々週にも目標の期間の日が
 *   1日以上あるか」だけで決める(先々週の期間の日がすべて休みでも、合計時間で比較を出す。2026-12-23 メイン決定)。
 *   比較に使う合計の勉強時間は(今週と同じく)休みの日の分も含める
 *
 * 不正なセッション(時刻が不正などで RangeError)はそのセッションだけを除外して excludedSessions で返す
 * (dailyJudgement・homeSummary と同じ扱い)。目標・dailyResults・now が不正な場合は RangeError。
 */

import { addDays, type DateKey, diffDays, isValidDateKey, JST_OFFSET_MS, jstStartOfDay, toJstDateKey } from './date';
import type { ExcludedSession, JudgementSession } from './dailyJudgement';
import { splitHoursMinutes, type HoursMinutes } from './displayNumber';
import { collectDailyResults, type HomeDailyResult } from './homeSummary';
import { isRestDay, type RestSchedule } from './restDays';
import { partitionGoalSessions } from './sessionFilter';
import { aggregateEffectiveDailyStudyMinutes, type CheckedStudySession, resolveSessionEnd } from './studyCheck';

/** まとめの計算に使う目標の値(users/{uid}/goals/{goalId} の該当項目) */
export type WeeklySummaryGoal = {
  /** 目標の開始日(登録日) */
  startDate: DateKey;
  /** 試験日 */
  examDate: DateKey;
  /** 休みの曜日の設定(9-3。未指定なら休みなし) */
  restSchedule?: RestSchedule;
};

export type WeeklySummaryInput = {
  /** 現在の目標の goalId */
  goalId: string;
  goal: WeeklySummaryGoal;
  /** dailyResults。他の目標のものが含まれていてもよい(goalId で絞る) */
  dailyResults: readonly HomeDailyResult[];
  /** セッション。他の目標のものが含まれていてもよい(goalId で絞る)。判定していない日の
   *  勉強時間をホームと同じ方法で補うために使う */
  sessions: readonly JudgementSession[];
  /** 現在時刻(epoch ミリ秒)。この時刻の日本時間の日付が属する週の、直前の週を「先週」とする */
  now: number;
};

/** 先々週との合計の比較 */
export type WeeklyComparison =
  | { status: 'no_comparison' } // 先々週に目標の期間の日が1日もない(休みの曜日は関係ない)
  | { status: 'increased'; diffMinutes: number; diff: HoursMinutes }
  | { status: 'decreased'; diffMinutes: number; diff: HoursMinutes }
  | { status: 'same' };

export type WeeklySummary =
  | { status: 'no_data' } // 先週に目標の期間の日が1日もない(出さない)
  | {
      status: 'ok';
      /** 先週の月曜日 */
      weekStart: DateKey;
      /** 先週の日曜日 */
      weekEnd: DateKey;
      /** 先週の合計の勉強時間(分) */
      totalMinutes: number;
      total: HoursMinutes;
      /** 最低勉強時間に届いた日数 */
      metMinDays: number;
      /** 最低勉強時間の日数の分母(先週のうち目標の期間に入り、休みの曜日ではない日数。0 なら「届いた日数」の行を出さない) */
      metMinDenominator: number;
      /** 努力目標に届いた日数 */
      metGoalDays: number;
      /** 努力目標の日数の分母(先週のうち目標の期間に入り、休みの曜日ではない日数。metMinDenominator と同じ値) */
      metGoalDenominator: number;
      comparison: WeeklyComparison;
      /** 不正データとして除外したセッション(呼び出し側でログに出す) */
      excludedSessions: readonly ExcludedSession[];
    };

/** calculateWeeklySummary の結果のうち「出す」場合(9-2b がポップアップに使う) */
export type WeeklySummaryOk = Extract<WeeklySummary, { status: 'ok' }>;

function assertGoal(goal: WeeklySummaryGoal): void {
  if (!isValidDateKey(goal.startDate) || !isValidDateKey(goal.examDate)) {
    throw new RangeError(
      `startDate / examDate は実在する 'YYYY-MM-DD' である必要があります: ${goal.startDate} / ${goal.examDate}`,
    );
  }
}

/** その日(日本時間)が属する週の月曜日を求める */
function mondayOfWeek(date: DateKey): DateKey {
  // jstStartOfDay(date) + JST_OFFSET_MS は date の 0:00(日本時間)を UTC のフィールドで表した時刻になる
  // (date.ts の toJstDateKey と同じ手法)。getUTCDay() は 0=日曜 … 6=土曜
  const sundayBasedWeekday = new Date(jstStartOfDay(date) + JST_OFFSET_MS).getUTCDay();
  const daysSinceMonday = (sundayBasedWeekday + 6) % 7; // 0=月曜 … 6=日曜
  return addDays(date, -daysSinceMonday);
}

/** 月曜日から7日分(月〜日)の日付キー */
function weekDates(monday: DateKey): DateKey[] {
  return Array.from({ length: 7 }, (_unused, index) => addDays(monday, index));
}

/** date が開始日〜periodEnd(試験日の前日)の範囲に入るか */
function isInPeriod(date: DateKey, startDate: DateKey, periodEnd: DateKey): boolean {
  return diffDays(startDate, date) >= 0 && diffDays(date, periodEnd) >= 0;
}

/** 先週(日本時間の月〜日)のまとめを求める */
export function calculateWeeklySummary(input: WeeklySummaryInput): WeeklySummary {
  const { goalId, goal, dailyResults, sessions, now } = input;
  if (!Number.isFinite(now)) {
    throw new RangeError(`now は有限の数値(epoch ミリ秒)である必要があります: ${now}`);
  }
  assertGoal(goal);

  const periodEnd = addDays(goal.examDate, -1);
  const today = toJstDateKey(now);
  const thisMonday = mondayOfWeek(today);
  const lastMonday = addDays(thisMonday, -7);
  const lastSunday = addDays(lastMonday, 6);
  const previousMonday = addDays(lastMonday, -7);

  // 判定済みの日(dailyResults がある日)。today は先週より後なので、先週・先々週の日は必ずこの範囲に入る
  const judged = collectDailyResults(dailyResults, goalId, goal.startDate, today);

  const { valid, excluded } = partitionGoalSessions(sessions, goalId, (session): CheckedStudySession => {
    resolveSessionEnd(session, now);
    return session;
  });
  const sessionMinutes = aggregateEffectiveDailyStudyMinutes(valid, now);

  const minutesOf = (date: DateKey): number => judged.get(date)?.studiedMinutes ?? sessionMinutes[date] ?? 0;

  const periodDatesOfWeek = (monday: DateKey): DateKey[] =>
    weekDates(monday).filter((date) => isInPeriod(date, goal.startDate, periodEnd));

  const nonRestDatesOf = (dates: readonly DateKey[]): DateKey[] =>
    dates.filter((date) => !isRestDay(goal.restSchedule, date));

  const lastWeekDates = periodDatesOfWeek(lastMonday);
  if (lastWeekDates.length === 0) {
    return { status: 'no_data' };
  }
  const lastWeekStudyDates = nonRestDatesOf(lastWeekDates);

  // 合計の勉強時間は休みの日の分も含める(先週の期間の日すべて)。届いた日数は休みでない日だけで数える
  const totalMinutes = lastWeekDates.reduce((sum, date) => sum + minutesOf(date), 0);
  const metMinDays = lastWeekStudyDates.filter((date) => judged.get(date)?.metMin === true).length;
  const metGoalDays = lastWeekStudyDates.filter((date) => judged.get(date)?.metGoal === true).length;

  // 比較を出すかどうかは休みに関係なく「先々週に目標の期間の日が1日以上あるか」だけで決める(今までどおり)
  const previousWeekDates = periodDatesOfWeek(previousMonday);
  let comparison: WeeklyComparison;
  if (previousWeekDates.length === 0) {
    comparison = { status: 'no_comparison' };
  } else {
    const previousTotalMinutes = previousWeekDates.reduce((sum, date) => sum + minutesOf(date), 0);
    const diffMinutes = totalMinutes - previousTotalMinutes;
    if (diffMinutes === 0) {
      comparison = { status: 'same' };
    } else if (diffMinutes > 0) {
      comparison = { status: 'increased', diffMinutes, diff: splitHoursMinutes(diffMinutes) };
    } else {
      comparison = { status: 'decreased', diffMinutes: -diffMinutes, diff: splitHoursMinutes(-diffMinutes) };
    }
  }

  return {
    status: 'ok',
    weekStart: lastMonday,
    weekEnd: lastSunday,
    totalMinutes,
    total: splitHoursMinutes(totalMinutes),
    metMinDays,
    metMinDenominator: lastWeekStudyDates.length,
    metGoalDays,
    metGoalDenominator: lastWeekStudyDates.length,
    comparison,
    excludedSessions: excluded,
  };
}

/** 月曜 1:00(日本時間)までの猶予(9-2b。progress.txt 9-2b 2026-12-22 メインの判断) */
const JUDGEMENT_GRACE_MS = 60 * 60 * 1000;

/**
 * 「先週のまとめ」ポップアップを出してよいか(9-2b・9-3d)。
 * 月曜 0:00 の判定が終わる前に出さないための判定: 先週の期間のうち休みでない最後の日
 * (試験日前日と weekEnd の早い方から、休みの曜日(restSchedule)ではない最後の日を探す)の
 * 判定の結果(dailyResults にその日の記録があるか)がまだなく、かつ今(now)が月曜 1:00
 * (日本時間。weekEnd の翌日の 1:00)より前なら、まだ判定が終わっていない(false)とみなす。
 * 1:00 を過ぎたら判定の結果がなくても true とみなす(課金切れなどで判定されない日があるため)。
 * 先週の期間の日がすべて休みで、休みでない日が1日もなければ、判定を待つ日がないためすぐ true。
 */
export function isWeeklySummaryJudgementReady(input: {
  goalId: string;
  examDate: DateKey;
  summary: WeeklySummaryOk;
  restSchedule?: RestSchedule;
  dailyResults: readonly HomeDailyResult[];
  now: number;
}): boolean {
  const { goalId, examDate, summary, restSchedule, dailyResults, now } = input;
  if (!isValidDateKey(examDate)) {
    throw new RangeError(`examDate は実在する 'YYYY-MM-DD' である必要があります: ${examDate}`);
  }
  if (!Number.isFinite(now)) {
    throw new RangeError(`now は有限の数値(epoch ミリ秒)である必要があります: ${now}`);
  }
  const periodEnd = addDays(examDate, -1);
  const candidateLastDate = diffDays(summary.weekEnd, periodEnd) <= 0 ? periodEnd : summary.weekEnd;

  let lastPeriodDate: DateKey | null = null;
  for (let date = candidateLastDate; diffDays(summary.weekStart, date) >= 0; date = addDays(date, -1)) {
    if (!isRestDay(restSchedule, date)) {
      lastPeriodDate = date;
      break;
    }
  }
  if (lastPeriodDate === null) {
    return true;
  }

  const judged = dailyResults.some((result) => result.goalId === goalId && result.date === lastPeriodDate);
  if (judged) {
    return true;
  }
  const readyAt = jstStartOfDay(addDays(summary.weekEnd, 1)) + JUDGEMENT_GRACE_MS;
  return now >= readyAt;
}
