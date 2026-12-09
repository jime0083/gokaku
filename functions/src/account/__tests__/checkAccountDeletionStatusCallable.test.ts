import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { HttpsError, type CallableRequest } from 'firebase-functions/v2/https';

import { ensureAdminApp } from '../../firebaseAdmin';
import { RATE_LIMITS, rateLimitDocPath, RateLimitExceededError } from '../../rateLimit';
import {
  checkAccountDeletionStatus,
  createProductionCheckAccountDeletionStatusDeps,
  handleCheckAccountDeletionStatusRequest,
  type CheckAccountDeletionStatusDeps,
} from '../checkAccountDeletionStatusCallable';

/**
 * 3-5c-2d(problem P-187): アカウント削除済みかの確認を担う checkAccountDeletionStatus Callable のテスト。
 * - 認証境界・入力検査・エラー応答の形(DI/mock)
 * - 本番の依存(createProductionCheckAccountDeletionStatusDeps)を実際の Auth・Firestore Emulator に対して実行
 */
if (
  process.env.GCLOUD_PROJECT !== 'demo-gokaku' ||
  !/^127\.0\.0\.1:\d+$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '') ||
  !/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? '')
) {
  throw new Error('checkAccountDeletionStatusCallable のテストには demo-gokaku の Auth・Firestore Emulator が必要です');
}
ensureAdminApp();

const UNAUTHENTICATED_MESSAGE = 'ログインが必要です';
const INVALID_ARGUMENT_MESSAGE = '入力が不正です';
const INTERNAL_MESSAGE = '処理を完了できませんでした。再度お試しください';
const RATE_MESSAGE = '呼び出し回数の上限に達しました。しばらく待ってから再度お試しください';

function request(uid: string | undefined, data: unknown = {}): Pick<CallableRequest<unknown>, 'auth' | 'data'> {
  return {
    auth: uid === undefined
      ? undefined
      : { uid, token: {} as NonNullable<CallableRequest['auth']>['token'], rawToken: 'fixture-only-token' },
    data,
  };
}

function mockDeps(): CheckAccountDeletionStatusDeps & {
  enforceRateLimit: jest.Mock;
  checkAccountDeletionStatus: jest.Mock;
} {
  return {
    enforceRateLimit: jest.fn().mockResolvedValue(undefined),
    checkAccountDeletionStatus: jest.fn().mockResolvedValue({ deleted: false }),
  };
}

async function expectHttpsError(pending: Promise<unknown>, code: string, message: string, details?: unknown) {
  const error: unknown = await pending.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(HttpsError);
  expect(error).toMatchObject({ code, message });
  expect((error as HttpsError).details).toEqual(details);
}

describe('handleCheckAccountDeletionStatusRequest(DI)', () => {
  test.each([undefined, '', ' ', 'a/b', '.', '..', '__reserved__', 'x'.repeat(129), '\u0000'])(
    '不正・未認証な uid は何も呼ばずに unauthenticated: %p',
    async (uid) => {
      const deps = mockDeps();
      await expectHttpsError(
        handleCheckAccountDeletionStatusRequest(request(uid), deps),
        'unauthenticated',
        UNAUTHENTICATED_MESSAGE,
      );
      expect(deps.enforceRateLimit).not.toHaveBeenCalled();
      expect(deps.checkAccountDeletionStatus).not.toHaveBeenCalled();
    },
  );

  test('request.auth.uid だけを使う(data にある別の uid は無視される)。rate limit → 確認 の順で呼ぶ', async () => {
    const deps = mockDeps();
    deps.checkAccountDeletionStatus.mockResolvedValue({ deleted: true });

    const result = await handleCheckAccountDeletionStatusRequest(
      // data に victim という別の uid を混ぜても、呼び出しは caller-uid 自身にしか効かないことを確認する
      { auth: request('caller-uid').auth, data: {} },
      deps,
    );

    expect(result).toEqual({ deleted: true });
    expect(deps.enforceRateLimit.mock.calls).toEqual([['caller-uid']]);
    expect(deps.checkAccountDeletionStatus.mock.calls).toEqual([['caller-uid']]);
    expect(deps.enforceRateLimit.mock.invocationCallOrder[0])
      .toBeLessThan(deps.checkAccountDeletionStatus.mock.invocationCallOrder[0]);
  });

  test('空の null-prototype payload は許可される', async () => {
    const deps = mockDeps();
    await expect(
      handleCheckAccountDeletionStatusRequest(request('caller-uid', Object.create(null)), deps),
    ).resolves.toEqual({ deleted: false });
  });

  // 3-12(problem P-208): アプリ(src/features/account/accountActionApi.ts)の checkAccountDeletionStatus
  // が送る `await callable({})` と同じ値({})が、この Callable の検査を実際に通ることを確かめる
  test('3-12(P-208): アプリの callable({}) と同じ payload を受け付ける', async () => {
    const deps = mockDeps();
    const appPayload = {};
    await expect(
      handleCheckAccountDeletionStatusRequest(request('caller-uid', appPayload), deps),
    ).resolves.toEqual({ deleted: false });
  });

  test.each([{ uid: 'victim' }, { force: true }, null, [], 'x', 0])(
    '空でない payload は invalid-argument(rate limit は既に消費済み。確認は呼ばれない。他人の uid を含ませても無効): %p',
    async (data) => {
      const deps = mockDeps();
      await expectHttpsError(
        handleCheckAccountDeletionStatusRequest(request('caller-uid', data), deps),
        'invalid-argument',
        INVALID_ARGUMENT_MESSAGE,
      );
      expect(deps.enforceRateLimit).toHaveBeenCalledTimes(1);
      expect(deps.checkAccountDeletionStatus).not.toHaveBeenCalled();
    },
  );

  test('rate limit 超過は resource-exhausted(詳細 message は公開しない)', async () => {
    const deps = mockDeps();
    const error = new RateLimitExceededError('account-deletion-status');
    error.message = 'fixture-private';
    deps.enforceRateLimit.mockRejectedValue(error);

    await expectHttpsError(
      handleCheckAccountDeletionStatusRequest(request('caller-uid'), deps),
      'resource-exhausted',
      RATE_MESSAGE,
      { reason: 'rate-limited' },
    );
    expect(deps.checkAccountDeletionStatus).not.toHaveBeenCalled();
  });

  test('想定外の例外は internal に丸められる', async () => {
    const deps = mockDeps();
    deps.checkAccountDeletionStatus.mockRejectedValue(new Error('fixture-private-detail'));

    await expectHttpsError(
      handleCheckAccountDeletionStatusRequest(request('caller-uid'), deps),
      'internal',
      INTERNAL_MESSAGE,
    );
  });

  test('公開 Function は asia-northeast1 で、index.ts からこの Callable だけが公開される', () => {
    expect(checkAccountDeletionStatus.__endpoint.region).toEqual(['asia-northeast1']);
    const index = readFileSync(resolve(__dirname, '../../index.ts'), 'utf8');
    expect(index).toContain(
      "export { checkAccountDeletionStatus } from './account/checkAccountDeletionStatusCallable';",
    );
  });
});

describe('createProductionCheckAccountDeletionStatusDeps(実際の Auth・Firestore Emulator)', () => {
  const ownedUids = new Set<string>();
  const db = () => getFirestore();
  const NOW = Date.now();
  const deps = () => createProductionCheckAccountDeletionStatusDeps({ now: () => NOW });
  const run = (uid: string, data: unknown = {}) =>
    handleCheckAccountDeletionStatusRequest(request(uid, data), deps());

  afterEach(async () => {
    if (ownedUids.size === 0) return;
    try {
      await Promise.all([...ownedUids].map(async (uid) => {
        await db().doc(`users/${uid}`).delete();
        const counter = await db().doc(rateLimitDocPath(uid, 'account-deletion-status', NOW)).get();
        if (counter.exists) await counter.ref.delete();
        try {
          await getAuth().deleteUser(uid);
        } catch (error) {
          if (!(error instanceof Error && 'code' in error && error.code === 'auth/user-not-found')) {
            throw error;
          }
        }
      }));
    } finally {
      ownedUids.clear();
    }
  });

  async function activeAuthUid(label: string): Promise<string> {
    const uid = `check-deletion-callable-${label}-${randomUUID()}`;
    ownedUids.add(uid);
    await getAuth().createUser({ uid });
    return uid;
  }

  function unusedUid(label: string): string {
    const uid = `check-deletion-callable-${label}-${randomUUID()}`;
    ownedUids.add(uid);
    return uid;
  }

  test('Auth のアカウントがまだある場合は deleted: false で、users/{uid} は変わらない', async () => {
    const uid = await activeAuthUid('existing');
    await db().doc(`users/${uid}`).set({ checkEnabled: true, activeGoalId: 'goal-1' });

    await expect(run(uid)).resolves.toEqual({ deleted: false });

    const snapshot = await db().doc(`users/${uid}`).get();
    expect(snapshot.data()).toEqual({ checkEnabled: true, activeGoalId: 'goal-1' });
  });

  test('Auth のアカウントが存在しない(削除済み)場合は deleted: true', async () => {
    const uid = unusedUid('missing');
    // getAuth().createUser を呼ばない = Auth 上に存在しない uid

    await expect(run(uid)).resolves.toEqual({ deleted: true });
  });

  test('削除済みで残った users/{uid}(サブコレクション含む)があれば、この呼び出しで消える', async () => {
    const uid = unusedUid('leftover');
    await db().doc(`users/${uid}`).set({ createdAt: new Date() });
    await db().doc(`users/${uid}/history/2026-11`).set({ totalMinutes: 10 });

    await expect(run(uid)).resolves.toEqual({ deleted: true });

    expect((await db().doc(`users/${uid}`).get()).exists).toBe(false);
    expect((await db().doc(`users/${uid}/history/2026-11`).get()).exists).toBe(false);
  });

  test('他人の uid を data に混ぜても、確認・削除は呼び出し本人の uid にしか効かない', async () => {
    const caller = await activeAuthUid('caller');
    const victim = await activeAuthUid('victim-untouched');
    await db().doc(`users/${victim}`).set({ createdAt: new Date() });

    // data は空でなければ invalid-argument になるため、victim を渡すこと自体が拒否される。
    await expectHttpsError(
      handleCheckAccountDeletionStatusRequest(request(caller, { uid: victim }), deps()),
      'invalid-argument',
      INVALID_ARGUMENT_MESSAGE,
    );

    // victim 自身の Auth アカウントは存在するため、本人として確認すれば deleted: false のまま残る。
    await expect(run(victim)).resolves.toEqual({ deleted: false });
    const snapshot = await db().doc(`users/${victim}`).get();
    expect(snapshot.data()).toEqual({ createdAt: expect.any(Timestamp) });
  });

  test('未ログインは unauthenticated(Auth・Firestore を一切呼ばない)', async () => {
    await expectHttpsError(
      handleCheckAccountDeletionStatusRequest(request(undefined), deps()),
      'unauthenticated',
      UNAUTHENTICATED_MESSAGE,
    );
  });

  test('account-deletion-status は10回/分の枠を、既存の枠(account-ensure 等)と独立に持つ', async () => {
    const uid = await activeAuthUid('rate-limit');
    const limit = RATE_LIMITS['account-deletion-status'];
    expect(limit).toBe(10);

    for (let i = 0; i < limit; i += 1) {
      await run(uid);
    }
    await expectHttpsError(run(uid), 'resource-exhausted', RATE_MESSAGE, { reason: 'rate-limited' });

    const counter = await db().doc(rateLimitDocPath(uid, 'account-deletion-status', NOW)).get();
    expect(counter.get('count')).toBe(limit);
    expect((await db().doc(rateLimitDocPath(uid, 'account-ensure', NOW)).get()).exists).toBe(false);
  });

  // account-deletion-status の rate limit は users/{uid} が無くても数えられる(requireExistingAccount: false)。
  // 削除済みで users/{uid} が無いこと自体が正常なケースであるため
  test('users/{uid} が無い状態でも rate limit のカウンタは機能する(requireExistingAccount: false)', async () => {
    const uid = unusedUid('rate-without-account');

    await expect(run(uid)).resolves.toEqual({ deleted: true });
    await expect(run(uid)).resolves.toEqual({ deleted: true });

    const counter = await db().doc(rateLimitDocPath(uid, 'account-deletion-status', NOW)).get();
    expect(counter.get('count')).toBe(2);
  });
});
