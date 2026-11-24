import { type Firestore } from 'firebase-admin/firestore';

/**
 * 3-5c-2d(problem P-187): アカウント削除のやり直し用。request.auth.uid について Firebase Auth の
 * アカウントが存在するかだけを確かめる。存在しない(削除済み)場合は、deleteRelatedData と
 * deleteAuthUser の間に ensureUserAccount が作り直した users/{uid}(P-186 の残る限界)が
 * 残っていれば消してから deleted: true を返す。存在する場合は何も変更せず deleted: false を返す。
 *
 * uid は呼び出し側(checkAccountDeletionStatusCallable.ts)が request.auth.uid からだけ取る。
 * この関数自身もクライアントの入力を一切受け取らない(他人の uid を確認・削除させる経路を作らない)。
 */

const MAX_UID_LENGTH = 128;

/** Firestore のドキュメントIDとして安全な uid か(ensureUserAccount.ts の isSafeUid と同じ方針) */
function isSafeUid(uid: string): boolean {
  return uid.length > 0 && uid.length <= MAX_UID_LENGTH
    && !uid.includes('/') && uid !== '.' && uid !== '..'
    && !/^__.*__$/.test(uid)
    && !/[\u0000-\u001f\u007f]/.test(uid)
    && Buffer.from(uid, 'utf8').toString('utf8') === uid;
}

export class CheckAccountDeletionStatusError extends Error {
  constructor() {
    super('確認できませんでした');
    this.name = 'CheckAccountDeletionStatusError';
  }
}

export type CheckAccountDeletionStatusResult = { deleted: boolean };

export async function checkAccountDeletionStatus(
  db: Firestore,
  uid: string,
  authUserExists: (uid: string) => Promise<boolean>,
): Promise<CheckAccountDeletionStatusResult> {
  if (!isSafeUid(uid)) {
    throw new CheckAccountDeletionStatusError();
  }

  const exists = await authUserExists(uid);
  if (exists) {
    return { deleted: false };
  }

  // Auth アカウントが無い = 削除済み。残った users/{uid}(あれば)を消す。
  // recursiveDelete は対象が無ければ何もしないため、残っていなかった場合も安全に呼べる。
  await db.recursiveDelete(db.doc(`users/${uid}`));
  return { deleted: true };
}
