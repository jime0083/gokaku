/**
 * 8-6f-1(requirements 9「E2E のログイン」)完了条件(4): 開発用の E2E ログインのあと、
 * 「OK、登録する」(registerGoal)がログインを飛ばして登録まで進むことを、実際に動いている
 * Firebase Auth Emulator で確かめる。
 *
 * registerGoal 自身は @react-native-firebase を直接使う(createEnsureUserDocumentDeps・
 * createGoalFirestoreDeps 経由)ため、ネイティブモジュール未登録の Jest 環境では動かせない
 * (src/features/goals/__tests__/registerGoalFlow.test.ts と同じ理由でモックする)。
 * このテストだけ、既存のモックテストと違って getCurrentUid が返す uid を「scripts/e2e-env.js の
 * 試験用ユーザーと同じ資格情報で、実際に動いている Auth Emulator にサインインして得た本物の uid」に
 * する。これにより、(1) Auth Emulator 専用の試験用ユーザーが実際に作成・サインインできること、
 * (2) その uid で registerGoal が(未ログインの signInWithApple/signInWithGoogle を呼ばずに)
 * ログインを飛ばして登録まで進むこと、の両方を Emulator 上で確かめる
 * (dev-e2e-login.tsx 自体が signInWithEmailAndPassword(@react-native-firebase/auth)で行う部分は
 * ネイティブモジュールが要るため、画面側のモックテスト(src/app/__tests__/dev-e2e-login.test.tsx)で
 * 別に確かめている)。
 *
 * 実行には Firebase Auth Emulator が要る: `npm run test:e2e-login`
 * (firebase emulators:exec --only auth で Auth Emulator を起動してから実行する。
 * 既定の `npm test` の roots には含めない)
 *
 * サインインは 'firebase'(Web SDK)を使わず、scripts/e2e-env.js の ensureE2ETestUser と同じ
 * Identity Toolkit Emulator の REST(accounts:signUp・accounts:signInWithPassword)を
 * 'node:http' で直接呼ぶ(scripts/e2e-env.js の requestJson と同じやり方)。'firebase' パッケージは
 * package.json の "browser"/"exports" が ESM 専用ビルドを指しており、jest-expo preset の変換設定
 * では読み込めない。グローバルの fetch も使わない: jest-expo preset(本テストが @/ 配下の本物の
 * registerGoal 等を読み込むために必要)は実行環境のグローバル fetch を Expo の polyfill
 * (expo/src/winter/fetch)に差し替えており、この polyfill で Auth Emulator に実際にリクエストすると
 * レスポンス本文が空になり `res.json()` が `SyntaxError: "undefined" is not valid JSON` になる
 * (2026-12-10 8-6f-1 で確認。'node:http' を直接使えばこの polyfill を経由しない)
 */
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { resolve } from 'node:path';

import { getCurrentUid } from '@/config/firebase';
import { verifyAccountLinkSafety, linkPendingCredential } from '@/features/account/accountLink';
import { signInWithApple } from '@/features/account/appleSignIn';
import { ensureUserDocument } from '@/features/account/ensureUserDocument';
import { createEnsureUserDocumentDeps } from '@/features/account/ensureUserDocumentDeps';
import { signInWithGoogle } from '@/features/account/googleSignIn';
import { ensureDeviceToken } from '@/features/deviceToken/ensureDeviceToken';
import { createGoalFirestoreDeps } from '@/features/goals/goalFirestoreDeps';
import { submitGoalReplacement } from '@/features/goals/goalReplacementFlow';
import { registerGoal } from '@/features/goals/registerGoalFlow';
import { saveGoal } from '@/features/goals/saveGoal';
import { clearOnboardingDraft } from '@/features/onboarding/storage';
import { INITIAL_ONBOARDING_DRAFT } from '@/features/onboarding/types';

jest.mock('@/config/firebase', () => ({ getCurrentUid: jest.fn() }));
jest.mock('@/features/account/accountLink', () => ({
  ...jest.requireActual('@/features/account/accountLink'),
  verifyAccountLinkSafety: jest.fn(),
  linkPendingCredential: jest.fn(),
}));
jest.mock('@/features/account/appleSignIn', () => ({
  ...jest.requireActual('@/features/account/appleSignIn'),
  signInWithApple: jest.fn(),
}));
jest.mock('@/features/account/googleSignIn', () => ({
  ...jest.requireActual('@/features/account/googleSignIn'),
  signInWithGoogle: jest.fn(),
}));
jest.mock('@/features/account/ensureUserDocument', () => ({ ensureUserDocument: jest.fn() }));
jest.mock('@/features/account/ensureUserDocumentDeps', () => ({ createEnsureUserDocumentDeps: jest.fn() }));
jest.mock('@/features/deviceToken/ensureDeviceToken', () => ({ ensureDeviceToken: jest.fn() }));
jest.mock('@/features/onboarding/storage', () => ({
  ...jest.requireActual('@/features/onboarding/storage'),
  clearOnboardingDraft: jest.fn(),
}));
jest.mock('@/features/goals/goalFirestoreDeps', () => ({ createGoalFirestoreDeps: jest.fn() }));
jest.mock('@/features/goals/goalReplacementFlow', () => {
  const actual = jest.requireActual('@/features/goals/goalReplacementFlow');
  return { ...actual, submitGoalReplacement: jest.fn() };
});
jest.mock('@/features/goals/saveGoal', () => {
  const actual = jest.requireActual('@/features/goals/saveGoal');
  return { ...actual, saveGoal: jest.fn() };
});
// purgeForeignNativeAccountData(registerGoalFlow.ts が呼ぶ)が requireNativeModule するため、
// 他の app 側テストと同じ手動モックに差し替える
jest.mock('../../modules/study-sync/src/StudySyncModule');

// scripts/e2e-env.js の E2E_TEST_USER_EMAIL/E2E_TEST_USER_PASSWORD・src/app/dev-e2e-login.tsx の
// TEST_EMAIL/TEST_PASSWORD と同じ値であること(tests/lint/devE2eLoginCredentials.test.ts が
// dev-e2e-login.tsx と scripts/e2e-env.js の一致を確かめている)
const TEST_EMAIL = 'dev-e2e-login@example.com';
const TEST_PASSWORD = 'dev-e2e-login-password';

/** firebase.json の emulators.auth の接続先(ポートのハードコードを避ける) */
function readAuthEmulatorAddress(): { host: string; port: number } {
  const firebaseJson = JSON.parse(
    readFileSync(resolve(__dirname, '../../firebase.json'), 'utf8'),
  ) as { emulators?: { auth?: { host?: string; port?: number } } };
  const auth = firebaseJson.emulators?.auth;
  if (!auth?.host || !auth.port) {
    throw new Error('firebase.json に emulators.auth.host/port がありません');
  }
  return { host: auth.host, port: auth.port };
}

/**
 * host・port への HTTP POST を1回行い、レスポンスボディを JSON として返す(scripts/e2e-env.js の
 * requestJson と同じやり方。'node:http' を直接使い、jest-expo preset が差し替える
 * グローバル fetch(Expo の polyfill)を経由しない)
 */
function postJson(
  host: string,
  port: number,
  urlPath: string,
  body: Record<string, unknown>,
): Promise<{ status: number | undefined; body: Record<string, unknown> | null; raw: string }> {
  return new Promise((resolvePromise, reject) => {
    const payload = JSON.stringify(body);
    const req = http.request(
      {
        method: 'POST',
        host,
        port,
        path: urlPath,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
      },
      (res) => {
        let responseBody = '';
        res.on('data', (chunk) => {
          responseBody += chunk;
        });
        res.on('end', () => {
          let parsed: Record<string, unknown> | null = null;
          try {
            parsed = responseBody ? JSON.parse(responseBody) : null;
          } catch {
            parsed = null;
          }
          resolvePromise({ status: res.statusCode, body: parsed, raw: responseBody });
        });
      },
    );
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

/**
 * Auth Emulator に scripts/e2e-env.js と同じ資格情報でサインアップし、本物の uid(localId)を返す。
 * すでに(別の実行で)作られていた場合(EMAIL_EXISTS)はサインインし直して uid を得る
 * (この Emulator は `npm run test:e2e-login` が --only auth で毎回まっさらな状態から起動するため、
 * 通常は毎回新規作成になるが、二重実行にも耐えるようにする)
 */
async function signInRealUid(email: string, password: string): Promise<string> {
  const { host, port } = readAuthEmulatorAddress();
  const signUp = await postJson(
    host,
    port,
    '/identitytoolkit.googleapis.com/v1/accounts:signUp?key=dev-e2e-login-test',
    { email, password, returnSecureToken: true },
  );
  const signUpLocalId = signUp.body?.localId;
  if (signUp.status === 200 && typeof signUpLocalId === 'string') {
    return signUpLocalId;
  }
  const signUpErrorMessage = (signUp.body?.error as { message?: string } | undefined)?.message;
  if (signUpErrorMessage !== 'EMAIL_EXISTS') {
    throw new Error(`Auth Emulator への accounts:signUp に失敗しました(${signUp.status}): ${signUp.raw}`);
  }
  const signIn = await postJson(
    host,
    port,
    '/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=dev-e2e-login-test',
    { email, password, returnSecureToken: true },
  );
  const signInLocalId = signIn.body?.localId;
  if (signIn.status !== 200 || typeof signInLocalId !== 'string') {
    throw new Error(`Auth Emulator への accounts:signInWithPassword に失敗しました(${signIn.status}): ${signIn.raw}`);
  }
  return signInLocalId;
}

const NOW = Date.parse('2027-01-01T10:00:00+09:00');
const draft = {
  ...INITIAL_ONBOARDING_DRAFT,
  type: 'exam' as const,
  university: '合格大学',
  targetDeviationText: '60.0',
  currentDeviationText: '50.0',
  subjectCount: 3,
  targetHoursText: '100',
  examDate: '2027-02-01' as const,
  minDailyMinutes: 60,
  goalDailyMinutes: 120,
};
const fakeFirestoreDeps = { kind: 'fake-firestore-deps' };

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(createEnsureUserDocumentDeps).mockReturnValue({ callEnsureUserAccount: jest.fn() });
  jest.mocked(createGoalFirestoreDeps).mockReturnValue(fakeFirestoreDeps as never);
});

it(
  'scripts/e2e-env.js と同じ資格情報で Auth Emulator に実際にサインインでき、その uid で' +
    'registerGoal がログイン(Sign in with Apple/Google)を飛ばして登録まで進む',
  async () => {
    const realUid = await signInRealUid(TEST_EMAIL, TEST_PASSWORD);
    expect(typeof realUid).toBe('string');
    expect(realUid.length).toBeGreaterThan(0);

    jest.mocked(getCurrentUid).mockReturnValue(realUid);

    await registerGoal(draft, NOW, 'apple');

    // すでにログイン中(getCurrentUid が本物の Emulator の uid を返す)なので、
    // Sign in with Apple/Google のどちらも呼ばれない
    expect(signInWithApple).not.toHaveBeenCalled();
    expect(signInWithGoogle).not.toHaveBeenCalled();
    expect(verifyAccountLinkSafety).not.toHaveBeenCalled();
    expect(linkPendingCredential).not.toHaveBeenCalled();
    expect(submitGoalReplacement).not.toHaveBeenCalled();

    // そのまま登録(users作成 → 保存 → デバイストークン)まで進む
    expect(ensureUserDocument).toHaveBeenCalledTimes(1);
    expect(saveGoal).toHaveBeenCalledWith(
      { ...fakeFirestoreDeps, clearOnboardingDraft },
      { uid: realUid, draft, now: NOW },
    );
    expect(ensureDeviceToken).toHaveBeenCalledTimes(1);
  },
);
