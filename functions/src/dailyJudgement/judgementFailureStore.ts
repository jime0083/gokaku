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

/**
 * runDailyJudgementsの1ユーザー分の判定失敗を judgementFailures/{uid}_{date} に残す。
 * 同じuid・dateの再失敗はattemptsを増やすだけで、二重に文書を作らない。
 * 既存のstatus(例: needs_attention)は8-6g-2のやり直し処理の管轄なのでここでは上書きしない。
 * サーバーのみが読み書きする(firestore.rulesでクライアントからのアクセスを拒否する)。
 */
export async function recordJudgementFailure(
  db: Firestore,
  uid: string,
  targetDateKey: string,
  reason: JudgementFailureReason,
): Promise<void> {
  requireUid(uid);
  if (typeof targetDateKey !== 'string' || !isValidDateKey(targetDateKey)) {
    throw new RangeError('Invalid judgement failure date');
  }
  requireReason(reason);
  const failureRef = db.collection('judgementFailures').doc(`${uid}_${targetDateKey}`);

  await db.runTransaction(async (tx: Transaction) => {
    const existing = await tx.get(failureRef);
    if (existing.exists) {
      const data = existing.data();
      const previousAttempts = data !== undefined
        && typeof data.attempts === 'number'
        && Number.isSafeInteger(data.attempts)
        && data.attempts > 0
        ? data.attempts
        : 0;
      tx.update(failureRef, {
        reason,
        attempts: previousAttempts + 1,
        lastFailedAt: FieldValue.serverTimestamp(),
      });
      return;
    }
    tx.create(failureRef, {
      uid,
      date: targetDateKey,
      reason,
      attempts: 1,
      lastFailedAt: FieldValue.serverTimestamp(),
      status: 'pending',
    });
  });
}
