import jwt from 'jsonwebtoken';

import { FieldPath, getFirestore } from 'firebase-admin/firestore';

import { AppStoreServerAPIClient, Environment, SignedDataVerifier } from '@apple/app-store-server-library';
import { error as logError, info as logInfo } from 'firebase-functions/logger';

import { markAccountDeletionStarted } from '../account/accountWriteGuard';
import { deriveAppAccountToken, MONTHLY_PRODUCT_ID } from '../domain';
import { ensureAdminApp } from '../firebaseAdmin';
import {
  handleVerifyApplePurchaseRequest,
  verifyApplePurchaseCore,
  type AppleApiClientLike,
  type AppleEnvironmentName,
  type VerifyApplePurchaseDeps,
} from '../applePurchase/verifyApplePurchase';
import {
  TEST_INTERMEDIATE_CA_DER_BASE64,
  TEST_LEAF_CERT_DER_BASE64,
  TEST_LEAF_PRIVATE_KEY_PEM,
  TEST_ROOT_CA_DER_BASE64,
} from './testFixtures/appleTestCertChain';

jest.mock('firebase-functions/logger', () => ({ info: jest.fn(), error: jest.fn() }));

/**
 * 8-11: verifyApplePurchase の失敗した段階が Cloud Logging に記録されることのテスト(problem P-218)。
 * 返す値・HttpsError 自体は変わらないこと(動作そのもの)は既存の verifyApplePurchase.test.ts で確認済み。
 * ここでは記録の内容(stage・environment・Apple の情報・エラーの種類)と、
 * 記録に秘密情報・取引番号・uid が混ざらないことだけを確認する
 */

const BUNDLE_ID = 'com.jime0083.gokakuwatch';

const appleTestPaths = new Set<string>();
const appleTestUids = new Set<string>();

beforeAll(() => {
  if (!process.env.GCLOUD_PROJECT?.startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error('Apple購入テストはdemoプロジェクトのFirestore Emulatorで実行してください');
  }
});

afterEach(async () => {
  jest.clearAllMocks();
  ensureAdminApp();
  const db = getFirestore();
  try {
    const failures: unknown[] = [];
    await Promise.all([...appleTestUids].map(async (uid) => {
      try {
        const counters = await db.collection('rateLimits')
          .where(FieldPath.documentId(), '>=', `${uid}_purchase-verify_`)
          .where(FieldPath.documentId(), '<', `${uid}_purchase-verify_`)
          .get();
        for (const counter of counters.docs) {
          appleTestPaths.add(counter.ref.path);
        }
      } catch (error) {
        failures.push(error);
      }
    }));
    const results = await Promise.allSettled([...appleTestPaths].map((path) => db.doc(path).delete()));
    for (const result of results) {
      if (result.status === 'rejected') failures.push(result.reason);
    }
    if (failures.length > 0) throw new AggregateError(failures, 'Appleテストデータの後片付けに失敗しました');
  } finally {
    appleTestPaths.clear();
    appleTestUids.clear();
  }
});

async function seedUser(uid: string): Promise<void> {
  ensureAdminApp();
  await getFirestore().doc(`users/${uid}`).set({ checkEnabled: true });
}

function toDerBuffer(base64Der: string): Buffer {
  return Buffer.from(base64Der, 'base64');
}

function uniqueId(label: string): string {
  const id = `${label}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  if (label.startsWith('uid-')) {
    appleTestUids.add(id);
    appleTestPaths.add(`users/${id}`);
  } else if (label.startsWith('otxn-')) {
    appleTestPaths.add(`appleSubscriptions/${id}`);
  }
  return id;
}

/** 数字だけの一意な transactionId(/^[0-9]+$/ を満たす) */
function uniqueTransactionId(): string {
  return `${Date.now()}${Math.floor(Math.random() * 1_000_000)}`;
}

function signTestTransaction(payload: Record<string, unknown>): string {
  return jwt.sign(payload, TEST_LEAF_PRIVATE_KEY_PEM, {
    algorithm: 'ES256',
    header: { alg: 'ES256', x5c: [TEST_LEAF_CERT_DER_BASE64, TEST_INTERMEDIATE_CA_DER_BASE64, TEST_ROOT_CA_DER_BASE64] },
  });
}

function createTestVerifier(environment: AppleEnvironmentName) {
  return new SignedDataVerifier(
    [toDerBuffer(TEST_ROOT_CA_DER_BASE64)],
    false,
    environment === 'PRODUCTION' ? Environment.PRODUCTION : Environment.SANDBOX,
    BUNDLE_ID,
    environment === 'PRODUCTION' ? 1234 : undefined,
  );
}

function createTestApiClient(environment: AppleEnvironmentName): AppStoreServerAPIClient {
  return new AppStoreServerAPIClient(
    TEST_LEAF_PRIVATE_KEY_PEM,
    'test-key-id',
    'test-issuer-id',
    BUNDLE_ID,
    environment === 'PRODUCTION' ? Environment.PRODUCTION : Environment.SANDBOX,
  );
}

type FetchResult = { ok: true; body: unknown } | { ok: false; status: number; errorCode?: number } | { throws: Error };

type EnvResponses = {
  transactionInfo?: FetchResult;
  subscriptionStatuses?: FetchResult;
};

/** AppStoreServerAPIClient.makeFetchRequest をパスで振り分けてモックする */
function mockClient(client: AppStoreServerAPIClient, responses: EnvResponses): void {
  jest
    .spyOn(client as unknown as { makeFetchRequest: (...args: unknown[]) => Promise<unknown> }, 'makeFetchRequest')
    .mockImplementation(async (...args: unknown[]) => {
      const path = args[0] as string;
      const pick = (result: FetchResult | undefined, label: string): Promise<unknown> => {
        if (!result) {
          throw new Error(`テストのモック未設定: ${label} (${path})`);
        }
        if ('throws' in result) {
          throw result.throws;
        }
        if (result.ok) {
          return Promise.resolve({ ok: true, json: async () => result.body });
        }
        return Promise.resolve({
          ok: false,
          status: result.status,
          json: async () => ({ errorCode: result.errorCode, errorMessage: 'mock-error' }),
        });
      };
      if (path.includes('/inApps/v1/transactions/')) {
        return pick(responses.transactionInfo, 'transactionInfo');
      }
      if (path.includes('/inApps/v1/subscriptions/')) {
        return pick(responses.subscriptionStatuses, 'subscriptionStatuses');
      }
      throw new Error(`テストで未対応のパス: ${path}`);
    });
}

function buildDeps(options: {
  production?: EnvResponses;
  sandbox?: EnvResponses;
  now?: number;
}): VerifyApplePurchaseDeps {
  return {
    createApiClient: (environment): AppleApiClientLike => {
      const client = createTestApiClient(environment);
      const responses = environment === 'PRODUCTION' ? options.production : options.sandbox;
      if (responses) {
        mockClient(client, responses);
      }
      return client;
    },
    createVerifier: (environment) => createTestVerifier(environment),
    now: () => options.now ?? Date.now(),
  };
}

/** logger への全呼び出しの中に、指定した秘密情報・取引番号・uid の文字列が1つも出ていないことを確かめる */
function assertNoSecretsLogged(secrets: string[]): void {
  const allCalls = [...(logInfo as jest.Mock).mock.calls, ...(logError as jest.Mock).mock.calls];
  const serialized = JSON.stringify(allCalls);
  for (const secret of secrets) {
    expect(serialized).not.toContain(secret);
  }
}

describe('8-11 verifyApplePurchase の段階ごとの記録(problem P-218)', () => {
  it('Production への問い合わせが通信エラーで失敗すると stage=production-get-transaction・environment=PRODUCTION で記録する', async () => {
    const uid = uniqueId('uid-log-prod-network');
    await seedUser(uid);
    const transactionId = uniqueTransactionId();
    const deps = buildDeps({ production: { transactionInfo: { throws: new Error('network down') } } });

    await expect(verifyApplePurchaseCore(uid, transactionId, deps)).rejects.toThrow();

    expect(logError).toHaveBeenCalledWith(expect.objectContaining({
      event: 'apple_verify_failure',
      stage: 'production-get-transaction',
      environment: 'PRODUCTION',
      errorClass: 'Error',
    }));
    assertNoSecretsLogged([uid, transactionId]);
  });

  it('Production が Apple の APIException(非404)で失敗すると httpStatusCode・apiError・errorMessage を記録する', async () => {
    const uid = uniqueId('uid-log-prod-api');
    await seedUser(uid);
    const transactionId = uniqueTransactionId();
    const deps = buildDeps({ production: { transactionInfo: { ok: false, status: 500, errorCode: 5000000 } } });

    await expect(verifyApplePurchaseCore(uid, transactionId, deps)).rejects.toThrow();

    expect(logError).toHaveBeenCalledWith(expect.objectContaining({
      event: 'apple_verify_failure',
      stage: 'production-get-transaction',
      environment: 'PRODUCTION',
      httpStatusCode: 500,
      apiError: 5000000,
      errorMessage: 'mock-error',
    }));
    // APIException 由来の errorClass・errorCode(Apple 以外由来の汎用項目)は付かない
    const call = (logError as jest.Mock).mock.calls.find(([entry]) => entry.stage === 'production-get-transaction');
    expect(call?.[0]).not.toHaveProperty('errorClass');
    assertNoSecretsLogged([uid, transactionId]);
  });

  it('Production で404(TRANSACTION_ID_NOT_FOUND)→ Sandbox も通信エラーで失敗すると stage=sandbox-get-transaction・environment=SANDBOX で記録する', async () => {
    const uid = uniqueId('uid-log-sandbox');
    await seedUser(uid);
    const transactionId = uniqueTransactionId();
    const deps = buildDeps({
      production: { transactionInfo: { ok: false, status: 404, errorCode: 4040010 } },
      sandbox: { transactionInfo: { throws: new Error('sandbox down') } },
    });

    await expect(verifyApplePurchaseCore(uid, transactionId, deps)).rejects.toThrow();

    // Production → Sandbox への切り替え自体も(失敗ではなく)記録される
    expect(logInfo).toHaveBeenCalledWith(expect.objectContaining({
      event: 'apple_verify_sandbox_fallback',
      stage: 'sandbox-get-transaction',
    }));
    expect(logError).toHaveBeenCalledWith(expect.objectContaining({
      event: 'apple_verify_failure',
      stage: 'sandbox-get-transaction',
      environment: 'SANDBOX',
      errorClass: 'Error',
    }));
    assertNoSecretsLogged([uid, transactionId]);
  });

  it('Production が401(未公開のアプリ。problem P-218)を返すと、reason=unauthorized・httpStatusCode=401でSandboxフォールバックを記録する', async () => {
    const uid = uniqueId('uid-log-prod-401');
    await seedUser(uid);
    const originalTransactionId = uniqueId('otxn-log-prod-401');
    const transactionId = uniqueTransactionId();
    const futureExpiresDate = Date.now() + 1000 * 60 * 60 * 24 * 30;
    const signed = signTestTransaction({
      bundleId: BUNDLE_ID,
      environment: Environment.SANDBOX,
      transactionId,
      originalTransactionId,
      productId: MONTHLY_PRODUCT_ID,
      appAccountToken: deriveAppAccountToken(uid),
      expiresDate: futureExpiresDate,
    });
    const deps = buildDeps({
      production: { transactionInfo: { ok: false, status: 401 } },
      sandbox: {
        transactionInfo: { ok: true, body: { signedTransactionInfo: signed } },
        subscriptionStatuses: { ok: true, body: { data: [{ lastTransactions: [{ originalTransactionId, signedTransactionInfo: signed }] }] } },
      },
    });

    const result = await verifyApplePurchaseCore(uid, transactionId, deps);
    expect(result.status).toBe('active');

    expect(logInfo).toHaveBeenCalledWith(expect.objectContaining({
      event: 'apple_verify_sandbox_fallback',
      stage: 'sandbox-get-transaction',
      reason: 'unauthorized',
      httpStatusCode: 401,
    }));
    // 401 の間は失敗として記録しない(Sandbox へ進むのは正常な分岐のため)
    expect(logError).not.toHaveBeenCalledWith(expect.objectContaining({ stage: 'production-get-transaction' }));
    assertNoSecretsLogged([uid, transactionId, originalTransactionId, signed]);
  });

  it('Production が401、Sandboxも401だと、Sandboxフォールバックと両方の段階の失敗が記録され verification-unavailable になる', async () => {
    const uid = uniqueId('uid-log-401-both');
    await seedUser(uid);
    const transactionId = uniqueTransactionId();
    const deps = buildDeps({
      production: { transactionInfo: { ok: false, status: 401 } },
      sandbox: { transactionInfo: { ok: false, status: 401 } },
    });

    await expect(verifyApplePurchaseCore(uid, transactionId, deps)).rejects.toMatchObject({ reason: 'verification-unavailable' });

    // 本番の401で Sandbox に進んだことが記録される
    expect(logInfo).toHaveBeenCalledWith(expect.objectContaining({
      event: 'apple_verify_sandbox_fallback',
      stage: 'sandbox-get-transaction',
      reason: 'unauthorized',
      httpStatusCode: 401,
    }));
    // Sandbox も401で失敗したことが記録される(両方の段階が記録される)
    expect(logError).toHaveBeenCalledWith(expect.objectContaining({
      event: 'apple_verify_failure',
      stage: 'sandbox-get-transaction',
      environment: 'SANDBOX',
      httpStatusCode: 401,
    }));
    // 本番側は失敗としては記録されない(Sandbox フォールバックの情報のみ)
    expect(logError).not.toHaveBeenCalledWith(expect.objectContaining({ stage: 'production-get-transaction' }));
    assertNoSecretsLogged([uid, transactionId]);
  });

  it('1回目の署名検証(first-verify)が改ざんで失敗すると VerificationException のクラス名・status を記録する', async () => {
    const uid = uniqueId('uid-log-first-verify');
    await seedUser(uid);
    const transactionId = uniqueTransactionId();
    const signed = signTestTransaction({
      bundleId: BUNDLE_ID,
      environment: Environment.PRODUCTION,
      transactionId,
      originalTransactionId: uniqueId('otxn-log-first-verify'),
      productId: MONTHLY_PRODUCT_ID,
      appAccountToken: deriveAppAccountToken(uid),
    });
    const [headerPart, , signaturePart] = signed.split('.');
    const tamperedPayload = Buffer.from(JSON.stringify({ bundleId: BUNDLE_ID, environment: Environment.PRODUCTION, transactionId: 'evil' })).toString('base64url');
    const tampered = `${headerPart}.${tamperedPayload}.${signaturePart}`;
    const deps = buildDeps({ production: { transactionInfo: { ok: true, body: { signedTransactionInfo: tampered } } } });

    await expect(verifyApplePurchaseCore(uid, transactionId, deps)).rejects.toThrow();

    expect(logError).toHaveBeenCalledWith(expect.objectContaining({
      event: 'apple_verify_failure',
      stage: 'first-verify',
      environment: 'PRODUCTION',
      errorClass: 'VerificationException',
      errorCode: expect.any(Number),
    }));
    assertNoSecretsLogged([uid, transactionId, TEST_LEAF_PRIVATE_KEY_PEM, signed, tampered]);
  });

  it('productId が未知だと stage=first-verify-product で記録する', async () => {
    const uid = uniqueId('uid-log-product');
    await seedUser(uid);
    const transactionId = uniqueTransactionId();
    const signed = signTestTransaction({
      bundleId: BUNDLE_ID,
      environment: Environment.PRODUCTION,
      transactionId,
      originalTransactionId: uniqueId('otxn-log-product'),
      productId: 'com.jime0083.gokakuwatch.not-a-real-product',
      appAccountToken: deriveAppAccountToken(uid),
    });
    const deps = buildDeps({ production: { transactionInfo: { ok: true, body: { signedTransactionInfo: signed } } } });

    await expect(verifyApplePurchaseCore(uid, transactionId, deps)).rejects.toThrow();

    expect(logError).toHaveBeenCalledWith(expect.objectContaining({
      event: 'apple_verify_failure',
      stage: 'first-verify-product',
      environment: 'PRODUCTION',
      errorClass: 'VerifyApplePurchaseError',
    }));
    assertNoSecretsLogged([uid, transactionId, signed]);
  });

  it('appAccountToken が一致しないと stage=first-verify-account-token で記録する', async () => {
    const uid = uniqueId('uid-log-token');
    await seedUser(uid);
    const transactionId = uniqueTransactionId();
    const signed = signTestTransaction({
      bundleId: BUNDLE_ID,
      environment: Environment.PRODUCTION,
      transactionId,
      originalTransactionId: uniqueId('otxn-log-token'),
      productId: MONTHLY_PRODUCT_ID,
      appAccountToken: '11111111-2222-3333-4444-555555555555',
    });
    const deps = buildDeps({ production: { transactionInfo: { ok: true, body: { signedTransactionInfo: signed } } } });

    await expect(verifyApplePurchaseCore(uid, transactionId, deps)).rejects.toThrow();

    expect(logError).toHaveBeenCalledWith(expect.objectContaining({
      event: 'apple_verify_failure',
      stage: 'first-verify-account-token',
      environment: 'PRODUCTION',
      errorClass: 'VerifyApplePurchaseError',
    }));
    assertNoSecretsLogged([uid, transactionId, signed]);
  });

  it('別のアカウントが持ち主だと stage=ownership で記録する', async () => {
    const ownerUid = uniqueId('uid-log-owner');
    await seedUser(ownerUid);
    const otherUid = uniqueId('uid-log-other');
    await seedUser(otherUid);
    const originalTransactionId = uniqueId('otxn-log-owned');
    const futureExpiresDate = Date.now() + 60_000;

    const ownerTransactionId = uniqueTransactionId();
    const signedForOwner = signTestTransaction({
      bundleId: BUNDLE_ID,
      environment: Environment.PRODUCTION,
      transactionId: ownerTransactionId,
      originalTransactionId,
      productId: MONTHLY_PRODUCT_ID,
      appAccountToken: deriveAppAccountToken(ownerUid),
      expiresDate: futureExpiresDate,
    });
    await verifyApplePurchaseCore(
      ownerUid,
      ownerTransactionId,
      buildDeps({
        production: {
          transactionInfo: { ok: true, body: { signedTransactionInfo: signedForOwner } },
          subscriptionStatuses: { ok: true, body: { data: [{ lastTransactions: [{ originalTransactionId, signedTransactionInfo: signedForOwner }] }] } },
        },
      }),
    );
    jest.clearAllMocks();

    const otherTransactionId = uniqueTransactionId();
    const signedForOther = signTestTransaction({
      bundleId: BUNDLE_ID,
      environment: Environment.PRODUCTION,
      transactionId: otherTransactionId,
      originalTransactionId,
      productId: MONTHLY_PRODUCT_ID,
      appAccountToken: deriveAppAccountToken(otherUid),
      expiresDate: futureExpiresDate,
    });

    await expect(verifyApplePurchaseCore(
      otherUid,
      otherTransactionId,
      buildDeps({ production: { transactionInfo: { ok: true, body: { signedTransactionInfo: signedForOther } } } }),
    )).rejects.toThrow();

    expect(logError).toHaveBeenCalledWith(expect.objectContaining({
      event: 'apple_verify_failure',
      stage: 'ownership',
      environment: 'PRODUCTION',
      errorClass: 'VerifyApplePurchaseError',
    }));
    assertNoSecretsLogged([ownerUid, otherUid, ownerTransactionId, otherTransactionId, originalTransactionId, signedForOwner, signedForOther]);
  });

  it('getAllSubscriptionStatuses が失敗すると stage=get-subscription-statuses で記録する', async () => {
    const uid = uniqueId('uid-log-statuses');
    await seedUser(uid);
    const originalTransactionId = uniqueId('otxn-log-statuses');
    const transactionId = uniqueTransactionId();
    const signed = signTestTransaction({
      bundleId: BUNDLE_ID,
      environment: Environment.PRODUCTION,
      transactionId,
      originalTransactionId,
      productId: MONTHLY_PRODUCT_ID,
      appAccountToken: deriveAppAccountToken(uid),
      expiresDate: Date.now() + 1000,
    });
    const deps = buildDeps({
      production: {
        transactionInfo: { ok: true, body: { signedTransactionInfo: signed } },
        subscriptionStatuses: { throws: new Error('status fetch failed') },
      },
    });

    await expect(verifyApplePurchaseCore(uid, transactionId, deps)).rejects.toThrow();

    expect(logError).toHaveBeenCalledWith(expect.objectContaining({
      event: 'apple_verify_failure',
      stage: 'get-subscription-statuses',
      environment: 'PRODUCTION',
      errorClass: 'Error',
    }));
    assertNoSecretsLogged([uid, transactionId, originalTransactionId, signed]);
  });

  it('getAllSubscriptionStatuses の応答に該当取引がないと stage=latest-transaction-missing で記録する', async () => {
    const uid = uniqueId('uid-log-missing');
    await seedUser(uid);
    const originalTransactionId = uniqueId('otxn-log-missing');
    const transactionId = uniqueTransactionId();
    const signed = signTestTransaction({
      bundleId: BUNDLE_ID,
      environment: Environment.PRODUCTION,
      transactionId,
      originalTransactionId,
      productId: MONTHLY_PRODUCT_ID,
      appAccountToken: deriveAppAccountToken(uid),
      expiresDate: Date.now() + 1000,
    });
    const deps = buildDeps({
      production: {
        transactionInfo: { ok: true, body: { signedTransactionInfo: signed } },
        subscriptionStatuses: { ok: true, body: { data: [] } },
      },
    });

    await expect(verifyApplePurchaseCore(uid, transactionId, deps)).rejects.toThrow();

    expect(logError).toHaveBeenCalledWith(expect.objectContaining({
      event: 'apple_verify_failure',
      stage: 'latest-transaction-missing',
      environment: 'PRODUCTION',
      errorClass: 'VerifyApplePurchaseError',
    }));
    assertNoSecretsLogged([uid, transactionId, originalTransactionId, signed]);
  });

  it('2回目の署名検証(second-verify)が改ざんで失敗すると stage=second-verify で記録する', async () => {
    const uid = uniqueId('uid-log-second-verify');
    await seedUser(uid);
    const originalTransactionId = uniqueId('otxn-log-second-verify');
    const transactionId = uniqueTransactionId();
    const firstSigned = signTestTransaction({
      bundleId: BUNDLE_ID,
      environment: Environment.PRODUCTION,
      transactionId,
      originalTransactionId,
      productId: MONTHLY_PRODUCT_ID,
      appAccountToken: deriveAppAccountToken(uid),
      expiresDate: Date.now() + 1000,
    });
    const secondSigned = signTestTransaction({
      bundleId: BUNDLE_ID,
      environment: Environment.PRODUCTION,
      transactionId: uniqueTransactionId(),
      originalTransactionId,
      productId: MONTHLY_PRODUCT_ID,
      expiresDate: Date.now() + 1000,
    });
    const [headerPart, , signaturePart] = secondSigned.split('.');
    const tamperedPayload = Buffer.from(JSON.stringify({ bundleId: BUNDLE_ID, environment: Environment.PRODUCTION, transactionId: 'evil' })).toString('base64url');
    const tamperedSecond = `${headerPart}.${tamperedPayload}.${signaturePart}`;

    const deps = buildDeps({
      production: {
        transactionInfo: { ok: true, body: { signedTransactionInfo: firstSigned } },
        subscriptionStatuses: { ok: true, body: { data: [{ lastTransactions: [{ originalTransactionId, signedTransactionInfo: tamperedSecond }] }] } },
      },
    });

    await expect(verifyApplePurchaseCore(uid, transactionId, deps)).rejects.toThrow();

    expect(logError).toHaveBeenCalledWith(expect.objectContaining({
      event: 'apple_verify_failure',
      stage: 'second-verify',
      environment: 'PRODUCTION',
      errorClass: 'VerificationException',
      errorCode: expect.any(Number),
    }));
    assertNoSecretsLogged([uid, transactionId, originalTransactionId, firstSigned, secondSigned, tamperedSecond]);
  });

  it('最新の取引に期限情報がないと stage=expiry-or-product で記録する', async () => {
    const uid = uniqueId('uid-log-expiry');
    await seedUser(uid);
    const originalTransactionId = uniqueId('otxn-log-expiry');
    const transactionId = uniqueTransactionId();
    const firstSigned = signTestTransaction({
      bundleId: BUNDLE_ID,
      environment: Environment.PRODUCTION,
      transactionId,
      originalTransactionId,
      productId: MONTHLY_PRODUCT_ID,
      appAccountToken: deriveAppAccountToken(uid),
      expiresDate: Date.now() + 1000,
    });
    // expiresDate も revocationDate も持たない最新の取引(期限情報が無い)
    const secondSigned = signTestTransaction({
      bundleId: BUNDLE_ID,
      environment: Environment.PRODUCTION,
      transactionId: uniqueTransactionId(),
      originalTransactionId,
      productId: MONTHLY_PRODUCT_ID,
    });

    const deps = buildDeps({
      production: {
        transactionInfo: { ok: true, body: { signedTransactionInfo: firstSigned } },
        subscriptionStatuses: { ok: true, body: { data: [{ lastTransactions: [{ originalTransactionId, signedTransactionInfo: secondSigned }] }] } },
      },
    });

    await expect(verifyApplePurchaseCore(uid, transactionId, deps)).rejects.toThrow();

    expect(logError).toHaveBeenCalledWith(expect.objectContaining({
      event: 'apple_verify_failure',
      stage: 'expiry-or-product',
      environment: 'PRODUCTION',
      errorClass: 'VerifyApplePurchaseError',
    }));
    assertNoSecretsLogged([uid, transactionId, originalTransactionId, firstSigned, secondSigned]);
  });

  it('正常な取引は stage=verify-success・status を記録する', async () => {
    const uid = uniqueId('uid-log-success');
    await seedUser(uid);
    const originalTransactionId = uniqueId('otxn-log-success');
    const transactionId = uniqueTransactionId();
    const futureExpiresDate = Date.now() + 1000 * 60 * 60 * 24 * 30;
    const signed = signTestTransaction({
      bundleId: BUNDLE_ID,
      environment: Environment.PRODUCTION,
      transactionId,
      originalTransactionId,
      productId: MONTHLY_PRODUCT_ID,
      appAccountToken: deriveAppAccountToken(uid),
      expiresDate: futureExpiresDate,
    });
    const deps = buildDeps({
      production: {
        transactionInfo: { ok: true, body: { signedTransactionInfo: signed } },
        subscriptionStatuses: { ok: true, body: { data: [{ lastTransactions: [{ originalTransactionId, signedTransactionInfo: signed }] }] } },
      },
    });

    const result = await verifyApplePurchaseCore(uid, transactionId, deps);
    expect(result.status).toBe('active');

    expect(logInfo).toHaveBeenCalledWith({
      event: 'apple_verify_success',
      stage: 'verify-success',
      status: 'active',
      environment: 'PRODUCTION',
    });
    expect(logError).not.toHaveBeenCalled();
    assertNoSecretsLogged([uid, transactionId, originalTransactionId, signed]);
  });

  it('呼び出し回数の制限の確認自体が失敗(想定外)すると stage=rate-limit で記録し、記録に uid を含めない', async () => {
    // users/{uid} を作らないまま呼ぶと、enforceRateLimit の内部(getWritableAccount)が
    // RateLimitExceededError ではない AccountWriteBlockedError('missing') を投げる
    const uid = uniqueId('uid-log-ratelimit');
    const transactionId = uniqueTransactionId();
    const authData = { uid, token: {} as never, rawToken: '' };
    const deps = buildDeps({});

    const error = await handleVerifyApplePurchaseRequest({ auth: authData, data: { transactionId } }, deps).catch((e) => e);
    expect(error).toMatchObject({ code: 'internal' });

    expect(logError).toHaveBeenCalledWith(expect.objectContaining({
      event: 'apple_verify_failure',
      stage: 'rate-limit',
      errorClass: 'AccountWriteBlockedError',
      errorCode: 'missing',
    }));
    const call = (logError as jest.Mock).mock.calls.find(([entry]) => entry.stage === 'rate-limit');
    expect(call?.[0]).not.toHaveProperty('environment');
    assertNoSecretsLogged([uid, transactionId]);
  });

  it('想定外のエラー(アカウント削除中)は stage=unexpected で記録し、HttpsError(internal) は変わらない', async () => {
    const uid = uniqueId('uid-log-unexpected');
    await seedUser(uid);
    const transactionId = uniqueTransactionId();
    const signed = signTestTransaction({
      bundleId: BUNDLE_ID,
      environment: Environment.PRODUCTION,
      transactionId,
      originalTransactionId: uniqueId('otxn-log-unexpected'),
      productId: MONTHLY_PRODUCT_ID,
      appAccountToken: deriveAppAccountToken(uid),
      expiresDate: Date.now() + 60_000,
    });
    const client: AppleApiClientLike = {
      getTransactionInfo: jest.fn(async () => {
        // claimOrVerifyOwnership の getWritableAccount が AccountWriteBlockedError('deleting') を
        // 投げるよう、取得の途中でアカウント削除開始フラグを立てる(P-055 と同じ手法)
        await markAccountDeletionStarted(uid);
        return { signedTransactionInfo: signed };
      }),
      getAllSubscriptionStatuses: jest.fn(async () => ({ data: [] })),
    };
    const authData = { uid, token: {} as never, rawToken: '' };
    const deps: VerifyApplePurchaseDeps = {
      createApiClient: () => client,
      createVerifier: createTestVerifier,
      now: () => Date.now(),
    };

    const error = await handleVerifyApplePurchaseRequest({ auth: authData, data: { transactionId } }, deps).catch((e) => e);
    expect(error).toMatchObject({ code: 'internal' });

    expect(logError).toHaveBeenCalledWith(expect.objectContaining({
      event: 'apple_verify_failure',
      stage: 'unexpected',
      errorClass: 'AccountWriteBlockedError',
      errorCode: 'deleting',
    }));
    const call = (logError as jest.Mock).mock.calls.find(([entry]) => entry.stage === 'unexpected');
    expect(call?.[0]).not.toHaveProperty('environment');
    assertNoSecretsLogged([uid, transactionId, signed]);
  });
});
