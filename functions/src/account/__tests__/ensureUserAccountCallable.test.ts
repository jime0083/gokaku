import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { HttpsError, type CallableRequest } from 'firebase-functions/v2/https';

import { ensureAdminApp } from '../../firebaseAdmin';
import { RATE_LIMITS, rateLimitDocPath, RateLimitExceededError } from '../../rateLimit';
import { EnsureUserAccountError } from '../ensureUserAccount';
import {
  createProductionEnsureUserAccountDeps,
  ensureUserAccount,
  handleEnsureUserAccountRequest,
  type EnsureUserAccountDeps,
} from '../ensureUserAccountCallable';

/**
 * 3-5c-2a(作り直し。problem P-184): users/{uid} の初回作成を担う ensureUserAccount Callable のテスト。
 * - 認証境界・入力検査・エラー応答の形(DI/mock)
 * - 本番の依存(createProductionEnsureUserAccountDeps)を実際の Auth・Firestore Emulator に対して実行
 */
if (
  process.env.GCLOUD_PROJECT !== 'demo-gokaku' ||
  !/^127\.0\.0\.1:\d+$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '') ||
  !/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? '')
) {
  throw new Error('ensureUserAccountCallable のテストには demo-gokaku の Auth・Firestore Emulator が必要です');
}
ensureAdminApp();

const UNAUTHENTICATED_MESSAGE = 'ログインが必要です';
const INVALID_ARGUMENT_MESSAGE = '入力が不正です';
const PRECONDITION_MESSAGE = 'アカウントを確認できませんでした';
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

function mockDeps(): EnsureUserAccountDeps & {
  enforceRateLimit: jest.Mock;
  ensureUserAccount: jest.Mock;
} {
  return {
    enforceRateLimit: jest.fn().mockResolvedValue(undefined),
    ensureUserAccount: jest.fn().mockResolvedValue({ status: 'created' }),
  };
}

async function expectHttpsError(pending: Promise<unknown>, code: string, message: string, details?: unknown) {
  const error: unknown = await pending.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(HttpsError);
  expect(error).toMatchObject({ code, message });
  expect((error as HttpsError).details).toEqual(details);
}

describe('handleEnsureUserAccountRequest(DI)', () => {
  test.each([undefined, '', ' ', 'a/b', '.', '..', '__reserved__', 'x'.repeat(129), '\u0000'])(
    '不正・未認証な uid は何も呼ばずに unauthenticated: %p',
    async (uid) => {
      const deps = mockDeps();
      await expectHttpsError(
        handleEnsureUserAccountRequest(request(uid), deps),
        'unauthenticated',
        UNAUTHENTICATED_MESSAGE,
      );
      expect(deps.enforceRateLimit).not.toHaveBeenCalled();
      expect(deps.ensureUserAccount).not.toHaveBeenCalled();
    },
  );

  test('request.auth.uid だけを使う(data の uid は無視される)。rate limit → ensureUserAccount の順で呼ぶ', async () => {
    const deps = mockDeps();
    deps.ensureUserAccount.mockResolvedValue({ status: 'existing' });

    const result = await handleEnsureUserAccountRequest(request('caller-uid', {}), deps);

    expect(result).toEqual({ status: 'existing' });
    expect(deps.enforceRateLimit.mock.calls).toEqual([['caller-uid']]);
    expect(deps.ensureUserAccount.mock.calls).toEqual([['caller-uid']]);
    expect(deps.enforceRateLimit.mock.invocationCallOrder[0])
      .toBeLessThan(deps.ensureUserAccount.mock.invocationCallOrder[0]);
  });

  test('空の null-prototype payload は許可される', async () => {
    const deps = mockDeps();
    await expect(
      handleEnsureUserAccountRequest(request('caller-uid', Object.create(null)), deps),
    ).resolves.toEqual({ status: 'created' });
  });

  // 3-12(problem P-208): アプリ(src/features/account/ensureUserDocumentDeps.ts)の
  // `const callable = httpsCallable(...); await callable({})` が送る中身と同じ値({})が、
  // この Callable の検査を実際に通ることを確かめる(修正前は引数なしで呼び、data が null になり拒まれていた)
  test('3-12(P-208): アプリの callable({}) と同じ payload を受け付ける', async () => {
    const deps = mockDeps();
    const appPayload = {};
    await expect(
      handleEnsureUserAccountRequest(request('caller-uid', appPayload), deps),
    ).resolves.toEqual({ status: 'created' });
  });

  test.each([{ uid: 'victim' }, { force: true }, null, [], 'x', 0])(
    '空でない payload は invalid-argument(rate limit は既に消費済み。ensureUserAccount は呼ばれない): %p',
    async (data) => {
      const deps = mockDeps();
      await expectHttpsError(
        handleEnsureUserAccountRequest(request('caller-uid', data), deps),
        'invalid-argument',
        INVALID_ARGUMENT_MESSAGE,
      );
      expect(deps.enforceRateLimit).toHaveBeenCalledTimes(1);
      expect(deps.ensureUserAccount).not.toHaveBeenCalled();
    },
  );

  test('rate limit 超過は resource-exhausted(詳細 message は公開しない)', async () => {
    const deps = mockDeps();
    const error = new RateLimitExceededError('account-ensure');
    error.message = 'fixture-private';
    deps.enforceRateLimit.mockRejectedValue(error);

    await expectHttpsError(
      handleEnsureUserAccountRequest(request('caller-uid'), deps),
      'resource-exhausted',
      RATE_MESSAGE,
      { reason: 'rate-limited' },
    );
    expect(deps.ensureUserAccount).not.toHaveBeenCalled();
  });

  test('EnsureUserAccountError(削除済み・無効化)は failed-precondition(uid・詳細は含まない)', async () => {
    const deps = mockDeps();
    deps.ensureUserAccount.mockRejectedValue(new EnsureUserAccountError());

    await expectHttpsError(
      handleEnsureUserAccountRequest(request('caller-uid'), deps),
      'failed-precondition',
      PRECONDITION_MESSAGE,
    );
  });

  test('想定外の例外は internal に丸められる', async () => {
    const deps = mockDeps();
    deps.ensureUserAccount.mockRejectedValue(new Error('fixture-private-detail'));

    await expectHttpsError(
      handleEnsureUserAccountRequest(request('caller-uid'), deps),
      'internal',
      INTERNAL_MESSAGE,
    );
  });

  test('公開 Function は asia-northeast1 で、index.ts からこの Callable だけが公開される', () => {
    expect(ensureUserAccount.__endpoint.region).toEqual(['asia-northeast1']);
    const index = readFileSync(resolve(__dirname, '../../index.ts'), 'utf8');
    expect(index).toContain("export { ensureUserAccount } from './account/ensureUserAccountCallable';");
  });
});

describe('createProductionEnsureUserAccountDeps(実際の Auth・Firestore Emulator)', () => {
  const ownedUids = new Set<string>();
  const db = () => getFirestore();
  const NOW = Date.now();
  const deps = () => createProductionEnsureUserAccountDeps({ now: () => NOW });
  const run = (uid: string, data: unknown = {}) =>
    handleEnsureUserAccountRequest(request(uid, data), deps());

  afterEach(async () => {
    if (ownedUids.size === 0) return;
    try {
      await Promise.all([...ownedUids].map(async (uid) => {
        await db().doc(`users/${uid}`).delete();
        const counter = await db().doc(rateLimitDocPath(uid, 'account-ensure', NOW)).get();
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
    const uid = `ensure-callable-${label}-${randomUUID()}`;
    ownedUids.add(uid);
    await getAuth().createUser({ uid });
    return uid;
  }

  test('有効なアカウント・未作成の users/{uid}: created になり、createdAt だけの文書ができる', async () => {
    const uid = await activeAuthUid('create');

    await expect(run(uid)).resolves.toEqual({ status: 'created' });

    const snapshot = await db().doc(`users/${uid}`).get();
    expect(snapshot.data()).toEqual({ createdAt: expect.any(Timestamp) });
  });

  test('既に users/{uid} がある場合は existing になり、既存の項目は変わらない', async () => {
    const uid = await activeAuthUid('existing');
    await db().doc(`users/${uid}`).set({ checkEnabled: true, activeGoalId: 'goal-1' });

    await expect(run(uid)).resolves.toEqual({ status: 'existing' });

    const snapshot = await db().doc(`users/${uid}`).get();
    expect(snapshot.data()).toEqual({ checkEnabled: true, activeGoalId: 'goal-1' });
  });

  test('Firebase Auth のアカウントが存在しない(削除済み)場合は failed-precondition になり、文書を作らない', async () => {
    const uid = `ensure-callable-missing-${randomUUID()}`;
    ownedUids.add(uid);
    // getAuth().createUser を呼ばない = Auth 上に存在しない uid

    await expectHttpsError(run(uid), 'failed-precondition', PRECONDITION_MESSAGE);

    expect((await db().doc(`users/${uid}`).get()).exists).toBe(false);
  });

  test('Firebase Auth のアカウントが無効化されている場合は failed-precondition になり、文書を作らない', async () => {
    const uid = `ensure-callable-disabled-${randomUUID()}`;
    ownedUids.add(uid);
    await getAuth().createUser({ uid, disabled: true });

    await expectHttpsError(run(uid), 'failed-precondition', PRECONDITION_MESSAGE);

    expect((await db().doc(`users/${uid}`).get()).exists).toBe(false);
  });

  test('未ログインは unauthenticated(Auth・Firestore を一切呼ばない)', async () => {
    await expectHttpsError(
      handleEnsureUserAccountRequest(request(undefined), deps()),
      'unauthenticated',
      UNAUTHENTICATED_MESSAGE,
    );
  });

  test('account-ensure は10回/分の枠を、既存の枠(study-event 等)と独立に持つ', async () => {
    const uid = await activeAuthUid('rate-limit');
    const limit = RATE_LIMITS['account-ensure'];
    expect(limit).toBe(10);

    for (let i = 0; i < limit; i += 1) {
      await run(uid);
    }
    await expectHttpsError(run(uid), 'resource-exhausted', RATE_MESSAGE, { reason: 'rate-limited' });

    const counter = await db().doc(rateLimitDocPath(uid, 'account-ensure', NOW)).get();
    expect(counter.get('count')).toBe(limit);
    expect((await db().doc(rateLimitDocPath(uid, 'study-event', NOW)).get()).exists).toBe(false);
  });

  // account-ensure の rate limit は users/{uid} が無くても数えられる(requireExistingAccount: false)。
  // users/{uid} がまだ無いこと自体が新規登録の正常なケースであるため
  test('users/{uid} が無い状態でも rate limit のカウンタは機能する(requireExistingAccount: false)', async () => {
    const uid = await activeAuthUid('rate-without-account');

    await expect(run(uid)).resolves.toEqual({ status: 'created' });
    // 1回目で作成済みなので、以降は existing として数えられる(カウンタ自体は users/{uid} の有無に依存しない)
    await expect(run(uid)).resolves.toEqual({ status: 'existing' });

    const counter = await db().doc(rateLimitDocPath(uid, 'account-ensure', NOW)).get();
    expect(counter.get('count')).toBe(2);
  });
});
