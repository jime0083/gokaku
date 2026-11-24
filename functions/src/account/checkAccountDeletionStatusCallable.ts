import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall, type CallableRequest } from 'firebase-functions/v2/https';

import { FUNCTIONS_REGION } from '../config';
import { ensureAdminApp } from '../firebaseAdmin';
import {
  createProductionRateLimitDeps,
  enforceRateLimit,
  RateLimitExceededError,
  type RateLimitDeps,
} from '../rateLimit';
import {
  checkAccountDeletionStatus as checkAccountDeletionStatusCore,
  type CheckAccountDeletionStatusResult,
} from './checkAccountDeletionStatus';

export type CheckAccountDeletionStatusDeps = {
  enforceRateLimit: (uid: string) => Promise<void>;
  checkAccountDeletionStatus: (uid: string) => Promise<CheckAccountDeletionStatusResult>;
};

const MAX_UID_LENGTH = 128;
const ERROR_MESSAGES = {
  unauthenticated: 'ログインが必要です',
  invalidArgument: '入力が不正です',
  internal: '処理を完了できませんでした。再度お試しください',
  rateLimited: '呼び出し回数の上限に達しました。しばらく待ってから再度お試しください',
} as const;

/** ensureUserAccountCallable.ts の isValidUid と同じ方針(防御の重ね)。 */
function isValidUid(uid: unknown): uid is string {
  return typeof uid === 'string'
    && uid.length > 0 && uid.length <= MAX_UID_LENGTH
    && uid.trim().length > 0
    && !uid.includes('/') && uid !== '.' && uid !== '..'
    && !/^__.*__$/.test(uid)
    && !/[\u0000-\u001f\u007f]/.test(uid)
    && Buffer.from(uid, 'utf8').toString('utf8') === uid;
}

/** 入力値は一切受け取らない。hidden/symbol/getterや独自prototypeも拒否する。 */
function isEmptyPayload(data: unknown): boolean {
  try {
    if (typeof data !== 'object' || data === null || Array.isArray(data)) return false;
    const prototype: unknown = Object.getPrototypeOf(data);
    return (prototype === Object.prototype || prototype === null)
      && Reflect.ownKeys(data).length === 0;
  } catch {
    return false;
  }
}

/** SDK例外・uid・元のmessage/detailsを公開しない。 */
function publicError(error: unknown): HttpsError {
  if (error instanceof RateLimitExceededError) {
    return new HttpsError('resource-exhausted', ERROR_MESSAGES.rateLimited, { reason: 'rate-limited' });
  }
  return new HttpsError('internal', ERROR_MESSAGES.internal);
}

/** auth().getUser(uid) で Firebase Auth にこの uid のアカウントがあるか(見つからなければ false) */
async function authUserExists(uid: string): Promise<boolean> {
  ensureAdminApp();
  try {
    await getAuth().getUser(uid);
    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'auth/user-not-found') {
      return false;
    }
    throw error;
  }
}

export function createProductionCheckAccountDeletionStatusDeps(
  rateLimitDeps: RateLimitDeps = createProductionRateLimitDeps(),
): CheckAccountDeletionStatusDeps {
  return {
    // 削除済みの確認が目的なので、users/{uid} が無いことこそが正常なケース。account guard は経由しない。
    enforceRateLimit: (uid) =>
      enforceRateLimit(uid, 'account-deletion-status', rateLimitDeps, { requireExistingAccount: false }),
    checkAccountDeletionStatus: (uid) => {
      ensureAdminApp();
      return checkAccountDeletionStatusCore(getFirestore(), uid, authUserExists);
    },
  };
}

/**
 * request.auth.uid だけを使う(data は常に空であることを要求し、uid を一切含めない)。
 * 他人の uid を確認・削除させる経路を作らない(3-5c-2d の完了条件(3))。
 */
export async function handleCheckAccountDeletionStatusRequest(
  request: Pick<CallableRequest<unknown>, 'auth' | 'data'>,
  deps: CheckAccountDeletionStatusDeps,
): Promise<CheckAccountDeletionStatusResult> {
  const uid = request.auth?.uid;
  if (!isValidUid(uid)) {
    throw new HttpsError('unauthenticated', ERROR_MESSAGES.unauthenticated);
  }

  // 不正payloadによる反復も数える。既存の制限と同じく、認証直後・入力検査より前。
  try {
    await deps.enforceRateLimit(uid);
  } catch (error) {
    throw publicError(error);
  }
  if (!isEmptyPayload(request.data)) {
    throw new HttpsError('invalid-argument', ERROR_MESSAGES.invalidArgument);
  }

  try {
    return await deps.checkAccountDeletionStatus(uid);
  } catch (error) {
    throw publicError(error);
  }
}

export const checkAccountDeletionStatus = onCall({ region: FUNCTIONS_REGION }, (request) =>
  handleCheckAccountDeletionStatusRequest(request, createProductionCheckAccountDeletionStatusDeps()),
);
