import { randomUUID } from 'node:crypto';

import { getFirestore } from 'firebase-admin/firestore';

import { ensureAdminApp } from '../../firebaseAdmin';
import {
  CheckAccountDeletionStatusError,
  checkAccountDeletionStatus,
} from '../checkAccountDeletionStatus';

/**
 * 3-5c-2d(problem P-187): checkAccountDeletionStatus のコア処理(Firebase Auth にこの uid の
 * アカウントが存在するかを確かめ、無ければ残った users/{uid} を消す部分)のテスト。
 * Auth の確認は authUserExists(呼び出し側が満たす)として差し替えられるので、ここでは固定の値を渡す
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

const alwaysExists = async (): Promise<boolean> => true;
const neverExists = async (): Promise<boolean> => false;

function newUid(label: string): string {
  const uid = `check-deletion-status-${label}-${randomUUID()}`;
  ownedUids.add(uid);
  return uid;
}

describe('checkAccountDeletionStatus', () => {
  it('Auth のアカウントがまだあれば deleted: false を返し、users/{uid} は変えない', async () => {
    const uid = newUid('existing-account');
    const db = getFirestore();
    await db.doc(`users/${uid}`).set({ checkEnabled: true, activeGoalId: 'goal-1' });

    const result = await checkAccountDeletionStatus(db, uid, alwaysExists);

    expect(result).toEqual({ deleted: false });
    const snapshot = await db.doc(`users/${uid}`).get();
    expect(snapshot.data()).toEqual({ checkEnabled: true, activeGoalId: 'goal-1' });
  });

  it('Auth のアカウントがなく users/{uid} も無ければ deleted: true(何も消さない)', async () => {
    const uid = newUid('already-clean');
    const db = getFirestore();

    const result = await checkAccountDeletionStatus(db, uid, neverExists);

    expect(result).toEqual({ deleted: true });
    expect((await db.doc(`users/${uid}`).get()).exists).toBe(false);
  });

  it('Auth のアカウントが無く、残った users/{uid}(サブコレクション含む)があれば消して deleted: true', async () => {
    const uid = newUid('leftover');
    const db = getFirestore();
    await db.doc(`users/${uid}`).set({ createdAt: new Date() });
    await db.doc(`users/${uid}/history/2026-11`).set({ totalMinutes: 10 });

    const result = await checkAccountDeletionStatus(db, uid, neverExists);

    expect(result).toEqual({ deleted: true });
    expect((await db.doc(`users/${uid}`).get()).exists).toBe(false);
    expect((await db.doc(`users/${uid}/history/2026-11`).get()).exists).toBe(false);
  });

  it('呼び出し側が渡す authUserExists には、確認対象のこの uid だけを渡す', async () => {
    const uid = newUid('scoped-call');
    const db = getFirestore();
    const seen: string[] = [];
    const recordingCheck = async (checkedUid: string): Promise<boolean> => {
      seen.push(checkedUid);
      return true;
    };

    await checkAccountDeletionStatus(db, uid, recordingCheck);

    expect(seen).toEqual([uid]);
  });

  it.each(['', '/', '.', '..', '__reserved__', 'x'.repeat(129), '\u0000', 'a/b'])(
    '不正な uid %p は CheckAccountDeletionStatusError になり、Auth の確認も Firestore も触らない',
    async (uid) => {
      const touched: string[] = [];
      await expect(
        checkAccountDeletionStatus(getFirestore(), uid, async (checkedUid) => {
          touched.push(checkedUid);
          return false;
        }),
      ).rejects.toBeInstanceOf(CheckAccountDeletionStatusError);
      expect(touched).toEqual([]);
    },
  );

  it('他人の uid の users/{uid} には影響しない(確認対象の uid の文書だけを消す)', async () => {
    const target = newUid('target');
    const other = newUid('bystander');
    const db = getFirestore();
    await db.doc(`users/${target}`).set({ createdAt: new Date() });
    await db.doc(`users/${other}`).set({ checkEnabled: true, activeGoalId: 'goal-keep' });

    const result = await checkAccountDeletionStatus(db, target, neverExists);

    expect(result).toEqual({ deleted: true });
    expect((await db.doc(`users/${target}`).get()).exists).toBe(false);
    const otherSnapshot = await db.doc(`users/${other}`).get();
    expect(otherSnapshot.data()).toEqual({ checkEnabled: true, activeGoalId: 'goal-keep' });
  });
});
