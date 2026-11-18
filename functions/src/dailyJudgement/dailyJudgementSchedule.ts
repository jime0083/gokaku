import { getFirestore } from 'firebase-admin/firestore';
import * as logger from 'firebase-functions/logger';
import { onSchedule, type ScheduledEvent, type ScheduleOptions } from 'firebase-functions/v2/scheduler';
import { FUNCTIONS_REGION } from '../config';
import { ensureAdminApp } from '../firebaseAdmin';
import { retryJudgementFailures } from './retryJudgementFailures';
import { DailyJudgementsError, runDailyJudgements, targetDateKeyFromScheduleTime } from './runDailyJudgements';

const DAILY_JUDGEMENT_SCHEDULE_OPTIONS: ScheduleOptions = {
  schedule: '0 0 * * *',
  timeZone: 'Asia/Tokyo',
  region: FUNCTIONS_REGION,
  timeoutSeconds: 1800,
  maxInstances: 1,
  concurrency: 1,
  retryCount: 3,
  maxRetrySeconds: 21600,
  minBackoffSeconds: 60,
  maxBackoffSeconds: 600,
};

type DailyJudgementScheduleDeps = {
  runDailyJudgements: (scheduleTime: string) => Promise<unknown>;
  // roundIdは今回の0:00判定の回を一意に表す識別子(resolveRetryRoundIdで決める)。
  retryJudgementFailures: (roundId: string) => Promise<unknown>;
};

/** Admin SDKは依存の実行時に取得する。factory生成時には初期化しない。 */
function createProductionDailyJudgementScheduleDeps(): DailyJudgementScheduleDeps {
  return {
    runDailyJudgements: (scheduleTime) => {
      ensureAdminApp();
      return runDailyJudgements(scheduleTime, { db: getFirestore() });
    },
    retryJudgementFailures: (roundId) => {
      ensureAdminApp();
      return retryJudgementFailures({ db: getFirestore(), roundId });
    },
  };
}

/**
 * 今回の0:00判定の回を一意に表す識別子。Schedulerの予定時刻(event.scheduleTime)だけから
 * 直接計算し、runDailyJudgementsの成否には依存しない(8-6g-2・problem P-173のレビューで判明)。
 * dailyStudyJudgementはretryCount:3のため、関数が例外を投げるとCloud Schedulerは同じ回
 * (同じscheduleTime)で呼び直す。この関数はrunDailyJudgementsを呼ぶ前に実行するので、
 * 対象日が取れない(runDailyJudgements失敗)場合も含め、常に同じ値を返せる。
 * runDailyJudgements内のtargetDateKeyFromScheduleTimeと同じ計算(JSTの前日)を使うため、
 * scheduleTimeが有効な間は、通常の「今回の対象日」ともそのまま一致する。
 * scheduleTime自体が不正で対象日を計算できない極めて例外的な場合は、生のscheduleTimeを
 * そのまま識別子にすることで一意性だけは確保する(対象日としては使われない)。
 */
function resolveRetryRoundId(scheduleTime: unknown): string {
  if (typeof scheduleTime === 'string') {
    try {
      return targetDateKeyFromScheduleTime(scheduleTime);
    } catch {
      // 対象日の計算に失敗した場合は下のfallbackへ。
    }
  }
  return `invalid-schedule-time:${String(scheduleTime)}`;
}

const DAILY_JUDGEMENT_COUNT_KEYS = ['processed', 'initialized', 'failed'] as const;
const DAILY_JUDGEMENT_OUTCOME_KEYS = [
  'created', 'already', 'beforeCoverage', 'noAccount', 'deleting', 'noGoal', 'skipped',
] as const;
const DAILY_JUDGEMENT_EXCLUDED_KEYS = ['invalid_session_shape', 'invalid_session_time'] as const;

function isSummaryRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 固定キーのown data propertyだけを読み、欠損や不正値を補完しない。 */
function readSummaryCounts(
  value: unknown,
  keys: readonly string[],
): Record<string, number> | undefined {
  if (!isSummaryRecord(value)) return undefined;
  const counts: Record<string, number> = {};
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !('value' in descriptor)) return undefined;
    const count: unknown = descriptor.value;
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) return undefined;
    counts[key] = count;
  }
  return counts;
}

/** ログの抽出・出力失敗は判定結果やSchedulerの再試行へ影響させない。 */
function logDailyJudgementSummary(value: unknown): void {
  try {
    if (!isSummaryRecord(value)) return;
    const counts = readSummaryCounts(value, DAILY_JUDGEMENT_COUNT_KEYS);
    const outcomes = readSummaryCounts(value.outcomes, DAILY_JUDGEMENT_OUTCOME_KEYS);
    const excludedSessions = readSummaryCounts(value.excludedSessions, DAILY_JUDGEMENT_EXCLUDED_KEYS);
    if (counts === undefined || outcomes === undefined || excludedSessions === undefined) return;
    logger.info('usage_summary', {
      event: 'usage_summary',
      operation: 'daily_judgement',
      processed: counts.processed,
      initialized: counts.initialized,
      failed: counts.failed,
      outcomes,
      excludedSessions,
    });
  } catch {
    // raw errorや入力値を別のログへ渡さない。
  }
}

async function handleDailyJudgementSchedule(
  event: ScheduledEvent,
  deps: DailyJudgementScheduleDeps,
): Promise<void> {
  // runDailyJudgementsを呼ぶ前に決める。その成否やDailyJudgementsErrorかどうかに依存しないため、
  // Cloud Schedulerのretryで同じ回がこの関数を複数回呼んでも常に同じ値になる。
  const roundId = resolveRetryRoundId(event.scheduleTime);

  let summary: unknown;
  let failure: unknown;
  try {
    summary = await deps.runDailyJudgements(event.scheduleTime);
  } catch (error: unknown) {
    failure = error;
    if (error instanceof DailyJudgementsError) logDailyJudgementSummary(error.summary);
  }
  if (failure === undefined) logDailyJudgementSummary(summary);

  // 失敗一覧のやり直し(8-6g-2・problem P-173)。今日の判定の成否にかかわらず実行する。
  // 同じ回での重複やり直し防止(今回記録したばかりの失敗を除外する・既にこの回でやり直し済みの
  // 項目を再度やり直さない)はretryJudgementFailures側がroundIdを使って行う。
  // やり直し自体の失敗は今日の判定結果を上書きしない(一覧は次回の0:00で再試行される)。
  try {
    await deps.retryJudgementFailures(roundId);
  } catch {
    // 利用者に表示せず、ログも増やさない。失敗一覧は次回の0:00で再試行される。
  }

  if (failure !== undefined) throw failure;
}

export const dailyStudyJudgement = onSchedule(
  DAILY_JUDGEMENT_SCHEDULE_OPTIONS,
  (event) => handleDailyJudgementSchedule(event, createProductionDailyJudgementScheduleDeps()),
);
