/**
 * ホームを開いたとき(前面に戻ったときも)に「先週のまとめ」ポップアップを出すか決める(9-2b。
 * requirements 11「9-2 の詳しい仕様」)。
 * 1. shared/weeklySummary.ts の calculateWeeklySummary(9-2a)で先週のまとめを計算する
 * 2. status が 'ok' でなければ出さない(先週に目標の期間の日が1日もない)
 * 3. isWeeklySummaryJudgementReady(9-2b)で、月曜 0:00 の判定が終わっているか確認する
 * 4. 端末の記録(weeklySummaryNoticeStorage)で、その週(weekStart)をもう出したか確認する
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
}): Promise<WeeklySummaryOk | null> {
  const { uid, goalId, goal, dailyResults, sessions, now } = input;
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
    goalId, examDate: goal.examDate, summary, dailyResults, now,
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
