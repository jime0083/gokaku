import {
  FieldValue,
  type Firestore,
  type Transaction,
} from 'firebase-admin/firestore';

import { isValidDateKey } from '../../../shared/date';

/**
 * 0:00判定のユーザー単位の失敗の原因を、サーバー内部の固定の種類だけで表す。
 * 個人情報・本文・例外メッセージ・トークンは一切含めない(problem P-173)。
 */
export type JudgementFailureReason = 'history_error' | 'other_error';

const MAX_UID_LENGTH = 128;
const MAX_RETRY_ROUND_ID_LENGTH = 512;
const REASONS: readonly JudgementFailureReason[] = ['history_error', 'other_error'];

function isDocumentId(value: unknown): value is string {
  return typeof value === 'string'
    && value.trim().length > 0
    && !value.includes('/')
    && value !== '.'
    && value !== '..'
    && !/^__.*__$/.test(value)
    && Buffer.from(value, 'utf8').toString('utf8') === value;
}

function requireUid(uid: string): void {
  if (!isDocumentId(uid) || uid.length > MAX_UID_LENGTH) {
    throw new RangeError('Invalid judgement failure UID');
  }
}

function requireReason(reason: JudgementFailureReason): void {
  if (!REASONS.includes(reason)) {
    throw new RangeError('Invalid judgement failure reason');
  }
}

function requireRetryRoundId(value: string): void {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_RETRY_ROUND_ID_LENGTH) {
    throw new RangeError('Invalid judgement failure retry round id');
  }
}

/**
 * runDailyJudgements・retryJudgementFailuresの1ユーザー分の判定失敗を
 * judgementFailures/{uid}_{date} に残す。
 * 既存のstatus(例: needs_attention)は8-6g-2のやり直し処理の管轄なのでここでは上書きしない。
 * サーバーのみが読み書きする(firestore.rulesでクライアントからのアクセスを拒否する)。
 * 戻り値は更新後のattempts(呼出側がneeds_attentionへの切替えしきい値を判定するために使う。8-6g-2)。
 *
 * retryRoundId(必須。8-6g-2・problem P-173。requirements 3-3「1回の0:00(Cloud Schedulerの
 * 再試行を含む)で、同じ項目の判定・やり直しは1回だけ数える」)は「今回の0:00判定の回」の識別子。
 * 呼出側(runDailyJudgementsは対象日=targetDateKey自身、retryJudgementFailuresはroundId)が
 * 必ず渡す。既存文書のlastRetryRoundIdと同じ値なら、dailyStudyJudgementのretryCount:3による
 * 呼び直しで同じuid・dateの失敗が同じ回に何度記録されても、1回の0:00につき1回だけ数える
 * (attemptsを増やさず、書込み自体も行わない)。新規作成・別の回での再失敗はlastRetryRoundIdを
 * この値に更新してattemptsを増やす。
 */
export async function recordJudgementFailure(
  db: Firestore,
  uid: string,
  targetDateKey: string,
  reason: JudgementFailureReason,
  retryRoundId: string,
): Promise<number> {
  requireUid(uid);
  if (typeof targetDateKey !== 'string' || !isValidDateKey(targetDateKey)) {
    throw new RangeError('Invalid judgement failure date');
  }
  requireReason(reason);
  requireRetryRoundId(retryRoundId);
  const failureRef = db.collection('judgementFailures').doc(`${uid}_${targetDateKey}`);

  return db.runTransaction(async (tx: Transaction) => {
    const existing = await tx.get(failureRef);
    if (existing.exists) {
      const data = existing.data();
      const previousAttempts = data !== undefined
        && typeof data.attempts === 'number'
        && Number.isSafeInteger(data.attempts)
        && data.attempts > 0
        ? data.attempts
        : 0;
      const previousRoundId = data !== undefined && typeof data.lastRetryRoundId === 'string'
        ? data.lastRetryRoundId
        : undefined;
      // 同じ回(roundId)で既に記録済みなら、1回の0:00につき1回だけ数える(書込みしない)。
      if (previousRoundId === retryRoundId) {
        return previousAttempts > 0 ? previousAttempts : 1;
      }
      const attempts = previousAttempts + 1;
      tx.update(failureRef, {
        reason,
        attempts,
        lastFailedAt: FieldValue.serverTimestamp(),
        lastRetryRoundId: retryRoundId,
      });
      return attempts;
    }
    tx.create(failureRef, {
      uid,
      date: targetDateKey,
      reason,
      attempts: 1,
      lastFailedAt: FieldValue.serverTimestamp(),
      status: 'pending',
      lastRetryRoundId: retryRoundId,
    });
    return 1;
  });
}

/**
 * やり直しの3回目の失敗で一覧のstatusをneeds_attentionにし、以後の自動やり直しを止める(8-6g-2)。
 * 既に消えた・既に切替え済みの文書への呼出しも安全に終える(update前提をexistsで確認する)。
 */
export async function markJudgementFailureNeedsAttention(
  db: Firestore,
  uid: string,
  targetDateKey: string,
): Promise<void> {
  requireUid(uid);
  if (typeof targetDateKey !== 'string' || !isValidDateKey(targetDateKey)) {
    throw new RangeError('Invalid judgement failure date');
  }
  const failureRef = db.collection('judgementFailures').doc(`${uid}_${targetDateKey}`);
  await db.runTransaction(async (tx: Transaction) => {
    const existing = await tx.get(failureRef);
    if (!existing.exists) return;
    tx.update(failureRef, { status: 'needs_attention' });
  });
}
