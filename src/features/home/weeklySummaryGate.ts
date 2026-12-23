/**
 * ホームを開いたとき(前面に戻ったときも)に「先週のまとめ」ポップアップを出すか決める(9-2b。
 * requirements 11「9-2 の詳しい仕様」)。
 * 1. restScheduleInvalid(9-3h。目標の restSchedule フィールドの形が不正)なら出さない
 * 2. shared/weeklySummary.ts の calculateWeeklySummary(9-2a)で先週のまとめを計算する
 *    (goal.restSchedule があれば休みの曜日を分母・比較から除く。9-3h)
 * 3. status が 'ok' でなければ出さない(先週に目標の期間の日が1日もない)
 * 4. isWeeklySummaryJudgementReady(9-2b。9-3h で restSchedule も渡す)で、月曜 0:00 の判定が
 *    終わっているか確認する
 * 5. 端末の記録(weeklySummaryNoticeStorage)で、その週(weekStart)をもう出したか確認する
 * 計算に失敗した(不正なデータ)場合も出さない(ホーム本体の表示は壊さない)。
 */
import {
  calculateWeeklySummary, isWeeklySummaryJudgementReady,
  type HomeDailyResult, type HomeGoal, type JudgementSession, type WeeklySummaryOk,
} from '@shared/index';

import { loadWeeklySummaryNotice } from './weeklySummaryNoticeStorage';

export async function resolveWeeklySummaryToShow(input: {
  uid: string;
  goalId: string;
  goal: HomeGoal;
  dailyResults: readonly HomeDailyResult[];
  sessions: readonly JudgementSession[];
  now: number;
  /** 目標の restSchedule フィールドの形が不正だった(9-3h。homeDataRepository.parseGoal) */
  restScheduleInvalid?: boolean;
}): Promise<WeeklySummaryOk | null> {
  const { uid, goalId, goal, dailyResults, sessions, now, restScheduleInvalid } = input;
  if (restScheduleInvalid) {
    return null;
  }
  let summary;
  try {
    summary = calculateWeeklySummary({ goalId, goal, dailyResults, sessions, now });
  } catch {
    return null;
  }
  if (summary.status !== 'ok') {
    return null;
  }
  const ready = isWeeklySummaryJudgementReady({
    goalId, examDate: goal.examDate, summary, dailyResults, now, restSchedule: goal.restSchedule,
  });
  if (!ready) {
    return null;
  }
  const stored = await loadWeeklySummaryNotice(uid).catch(() => null);
  if (stored && stored.lastShownWeekStart === summary.weekStart) {
    return null;
  }
  return summary;
}
