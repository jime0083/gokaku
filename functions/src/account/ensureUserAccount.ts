import { FieldValue, type Firestore } from 'firebase-admin/firestore';

/**
 * 3-5c-2a(作り直し。problem P-184): users/{uid} の初回作成(requirements 4-1
 * 「ログイン後のデータの作成とデバイストークン」)。
 *
 * アプリから users/{uid} を直接作るルールは置かない(1回目は本人・createdAt だけ・request.time を
 * 確認する create ルールにしたが、セキュリティ確認で FAIL: 削除済みの uid でも、発行済みの ID トークンの
 * 有効期限内であれば文書を作り直せ、P-055(親の削除後の再作成を拒否)で塞いだ穴が再び開く)。
 * サーバー(Admin SDK)だけが、本人の uid について Firebase Auth のアカウントが存在する
 * (削除されていない)ことを確かめてから作る(あれば何もしない。項目は createdAt のみ)。
 * 削除の記録(tombstone)は残さない(2026-11-23 ユーザー決定)
 */

export type AuthAccountState = { disabled: boolean } | null;

export type EnsureUserAccountResult = { status: 'created' | 'existing' };

/** Firebase Auth のアカウントが見つからない・無効化されている場合に投げる(uid・詳細は含まない) */
export class EnsureUserAccountError extends Error {
  constructor() {
    super('アカウントを確認できませんでした');
    this.name = 'EnsureUserAccountError';
  }
}

const MAX_UID_LENGTH = 128;

/** Firestore のドキュメントIDとして安全な uid か(initializeHistory.ts の isDocumentId と同じ方針) */
function isSafeUid(uid: string): boolean {
  return uid.length > 0 && uid.length <= MAX_UID_LENGTH
    && !uid.includes('/') && uid !== '.' && uid !== '..'
    && !/^__.*__$/.test(uid)
    && !/[\u0000-\u001f\u007f]/.test(uid)
    && Buffer.from(uid, 'utf8').toString('utf8') === uid;
}

/**
 * request.auth.uid について Firebase Auth のアカウントが存在し無効化されていないことを
 * (getAuthAccountState で)確かめてから、users/{uid} が無ければ { createdAt: サーバー時刻 } で作る。
 * 既にあれば何もしない(上書きしない。既存ユーザーの項目を消さないため)。
 *
 * getAuthAccountState は呼び出し側(ensureUserAccountCallable.ts)が Admin SDK の auth().getUser(uid) で
 * 満たす。この関数自身は Firestore の Transaction で「無ければ作る」だけを担い、Auth の確認は
 * Firestore の Transaction の外(Admin Auth は Firestore のトランザクションに参加できない)で行う
 */
export async function ensureUserAccount(
  db: Firestore,
  uid: string,
  getAuthAccountState: (uid: string) => Promise<AuthAccountState>,
): Promise<EnsureUserAccountResult> {
  if (!isSafeUid(uid)) {
    throw new EnsureUserAccountError();
  }

  const account = await getAuthAccountState(uid);
  if (account === null || account.disabled) {
    throw new EnsureUserAccountError();
  }

  const userRef = db.doc(`users/${uid}`);
  return db.runTransaction<EnsureUserAccountResult>(async (tx) => {
    const snapshot = await tx.get(userRef);
    if (snapshot.exists) {
      return { status: 'existing' };
    }
    tx.create(userRef, { createdAt: FieldValue.serverTimestamp() });
    return { status: 'created' };
  });
}
