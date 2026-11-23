import { randomUUID } from 'node:crypto';

import { getFirestore, Timestamp } from 'firebase-admin/firestore';

import { ensureAdminApp } from '../../firebaseAdmin';
import {
  ensureUserAccount,
  EnsureUserAccountError,
  type AuthAccountState,
} from '../ensureUserAccount';

/**
 * 3-5c-2a(作り直し): ensureUserAccount のコア処理(Firestore の Transaction で
 * 「users/{uid} が無ければ createdAt だけで作る。あれば何もしない」を行う部分)のテスト。
 * Firebase Auth のアカウント状態の確認は getAuthAccountState(呼び出し側が満たす)として
 * 差し替えられるので、ここでは固定の値を渡す
 */

beforeAll(() => {
  if (
    process.env.GCLOUD_PROJECT !== 'demo-gokaku' ||
    !/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? '')
  ) {
    throw new Error('demo-gokaku の Firestore Emulator が必要です');
  }
  ensureAdminApp();
});

const ownedUids = new Set<string>();

afterEach(async () => {
  if (ownedUids.size === 0) return;
  const db = getFirestore();
  try {
    await Promise.all([...ownedUids].map((uid) => db.doc(`users/${uid}`).delete()));
  } finally {
    ownedUids.clear();
  }
});

const activeAccount: AuthAccountState = { disabled: false };
const alwaysActive = async (): Promise<AuthAccountState> => activeAccount;

function newUid(label: string): string {
  const uid = `ensure-account-${label}-${randomUUID()}`;
  ownedUids.add(uid);
  return uid;
}

describe('ensureUserAccount', () => {
  it('users/{uid} が無ければ createdAt だけの文書を作り、status は created', async () => {
    const uid = newUid('create');
    const db = getFirestore();

    const result = await ensureUserAccount(db, uid, alwaysActive);

    expect(result).toEqual({ status: 'created' });
    const snapshot = await db.doc(`users/${uid}`).get();
    expect(snapshot.data()).toEqual({ createdAt: expect.any(Timestamp) });
  });

  it('既に users/{uid} があれば何もせず、status は existing(上書きしない)', async () => {
    const uid = newUid('existing');
    const db = getFirestore();
    await db.doc(`users/${uid}`).set({ checkEnabled: true, activeGoalId: 'goal-1' });

    const result = await ensureUserAccount(db, uid, alwaysActive);

    expect(result).toEqual({ status: 'existing' });
    const snapshot = await db.doc(`users/${uid}`).get();
    expect(snapshot.data()).toEqual({ checkEnabled: true, activeGoalId: 'goal-1' });
  });

  it('Firebase Auth のアカウントが見つからない(削除済み)場合は EnsureUserAccountError になり、文書を作らない', async () => {
    const uid = newUid('deleted');
    const db = getFirestore();

    await expect(ensureUserAccount(db, uid, async () => null)).rejects.toBeInstanceOf(EnsureUserAccountError);

    expect((await db.doc(`users/${uid}`).get()).exists).toBe(false);
  });

  it('Firebase Auth のアカウントが無効化されている場合は EnsureUserAccountError になり、文書を作らない', async () => {
    const uid = newUid('disabled');
    const db = getFirestore();

    await expect(
      ensureUserAccount(db, uid, async () => ({ disabled: true })),
    ).rejects.toBeInstanceOf(EnsureUserAccountError);

    expect((await db.doc(`users/${uid}`).get()).exists).toBe(false);
  });

  // 同じドキュメントへの2つの実際の Firestore Transaction は、片方が ABORTED になって Admin SDK の
  // 自動リトライ(バックオフ)を経由することがあり、Jest の既定の5000msを超えることがある
  // (initializeHistoryCallable.test.ts の同種のテストと同じ理由。P-176)
  it('同時に2回呼ばれても、どちらかが created・もう片方が existing になり、文書は一つだけ(例外にならない)', async () => {
    const uid = newUid('concurrent');
    const db = getFirestore();

    const [a, b] = await Promise.all([
      ensureUserAccount(db, uid, alwaysActive),
      ensureUserAccount(db, uid, alwaysActive),
    ]);

    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual(['created', 'existing']);
    const snapshot = await db.doc(`users/${uid}`).get();
    expect(snapshot.data()).toEqual({ createdAt: expect.any(Timestamp) });
  }, 30_000);
});
