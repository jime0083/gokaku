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
  ensureUserAccount as ensureUserAccountDocument,
  EnsureUserAccountError,
  type AuthAccountState,
  type EnsureUserAccountResult,
} from './ensureUserAccount';

export type EnsureUserAccountDeps = {
  enforceRateLimit: (uid: string) => Promise<void>;
  ensureUserAccount: (uid: string) => Promise<EnsureUserAccountResult>;
};

const MAX_UID_LENGTH = 128;
const ERROR_MESSAGES = {
  unauthenticated: 'ログインが必要です',
  invalidArgument: '入力が不正です',
  failedPrecondition: 'アカウントを確認できませんでした',
  internal: '処理を完了できませんでした。再度お試しください',
  rateLimited: '呼び出し回数の上限に達しました。しばらく待ってから再度お試しください',
} as const;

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
  if (error instanceof EnsureUserAccountError) {
    return new HttpsError('failed-precondition', ERROR_MESSAGES.failedPrecondition);
  }
  return new HttpsError('internal', ERROR_MESSAGES.internal);
}

/** auth().getUser(uid) で Firebase Auth の現在のアカウント状態を取得する(見つからなければ null) */
async function getAuthAccountState(uid: string): Promise<AuthAccountState> {
  ensureAdminApp();
  try {
    const record = await getAuth().getUser(uid);
    return { disabled: record.disabled === true };
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'auth/user-not-found') {
      return null;
    }
    throw error;
  }
}

export function createProductionEnsureUserAccountDeps(
  rateLimitDeps: RateLimitDeps = createProductionRateLimitDeps(),
): EnsureUserAccountDeps {
  return {
    // users/{uid} がまだ存在しないことこそが正常なケースなので、account guard は経由しない(rateLimit.ts)
    enforceRateLimit: (uid) =>
      enforceRateLimit(uid, 'account-ensure', rateLimitDeps, { requireExistingAccount: false }),
    ensureUserAccount: (uid) => {
      ensureAdminApp();
      return ensureUserAccountDocument(getFirestore(), uid, getAuthAccountState);
    },
  };
}

export async function handleEnsureUserAccountRequest(
  request: Pick<CallableRequest<unknown>, 'auth' | 'data'>,
  deps: EnsureUserAccountDeps,
): Promise<EnsureUserAccountResult> {
  const uid = request.auth?.uid;
  if (!isValidUid(uid)) {
    throw new HttpsError('unauthenticated', ERROR_MESSAGES.unauthenticated);
  }

  // 不正payloadによる反復も数える。既存の制限と同じく、認証直後・入力検査前。
  try {
    await deps.enforceRateLimit(uid);
  } catch (error) {
    throw publicError(error);
  }
  if (!isEmptyPayload(request.data)) {
    throw new HttpsError('invalid-argument', ERROR_MESSAGES.invalidArgument);
  }

  try {
    return await deps.ensureUserAccount(uid);
  } catch (error) {
    throw publicError(error);
  }
}

export const ensureUserAccount = onCall({ region: FUNCTIONS_REGION }, (request) =>
  handleEnsureUserAccountRequest(request, createProductionEnsureUserAccountDeps()),
);
