import { randomUUID } from 'node:crypto';

import jwt from 'jsonwebtoken';

import { getAuth } from 'firebase-admin/auth';

import { ensureAdminApp } from '../../firebaseAdmin';
import { signInWithIdpFakeIdToken } from '../../__tests__/emulator';

/**
 * 3-11b: Google の credential でのログインが Auth Emulator で通ることの確認(problem P-203)。
 *
 * アプリ側の signInWithGoogle(src/features/account/googleSignIn.ts)は
 * GoogleAuthProvider.credential(idToken) → signInWithCredential(auth, credential) で
 * Firebase にログインする。これは Firebase JS SDK の内部実装(node_modules/@firebase/auth)を
 * 確認したとおり、Auth Emulator の POST .../accounts:signInWithIdp へ
 * { requestUri: 'http://localhost', postBody: 'id_token=<idToken>&providerId=google.com',
 *   returnSecureToken: true } を送るのと同じになる。@react-native-firebase はネイティブモジュールの
 * ため Jest(Node)では動かせないので、このテストはその REST 呼び出しを直接行って確かめる
 * (作り物の JWT を使う。Auth Emulator は署名を検証しない。ensureUserAccountCallable.test.ts と
 * 同じ Auth・Firestore Emulator 前提のテストの作り方に合わせる)
 */
if (
  process.env.GCLOUD_PROJECT !== 'demo-gokaku' ||
  !/^127\.0\.0\.1:\d+$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '')
) {
  throw new Error('googleCredentialSignIn のテストには demo-gokaku の Auth Emulator が必要です');
}
ensureAdminApp();

const ownedUids = new Set<string>();

afterEach(async () => {
  if (ownedUids.size === 0) return;
  try {
    await Promise.all([...ownedUids].map(async (uid) => {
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

function fakeGoogleIdToken(claims: Record<string, unknown>): string {
  // Auth Emulator は署名を検証しない(sub クレームだけが必須)。HS256 のダミー鍵で十分
  return jwt.sign(claims, 'fixture-only-not-a-real-key', { algorithm: 'HS256' });
}

describe('Google の credential での Firebase Auth Emulator ログイン(3-11b)', () => {
  test('作り物の JWT(sub・email)で signInWithIdp(providerId=google.com)が通り、ユーザーが作られる', async () => {
    const sub = `google-sub-${randomUUID()}`;
    const email = `${sub}@example.com`;
    const idToken = fakeGoogleIdToken({ sub, email, email_verified: true });

    const result = await signInWithIdpFakeIdToken('google.com', idToken);
    ownedUids.add(result.localId);

    expect(result.isNewUser).toBe(true);
    expect(result.email).toBe(email);

    const user = await getAuth().getUser(result.localId);
    expect(user.providerData.some((provider) => provider.providerId === 'google.com')).toBe(true);
    expect(user.email).toBe(email);
  });

  test('同じ sub で2回ログインすると、同じ localId・isNewUser:false になる(既存ユーザーへのログイン)', async () => {
    const sub = `google-sub-${randomUUID()}`;
    const email = `${sub}@example.com`;
    const idToken = fakeGoogleIdToken({ sub, email, email_verified: true });

    const first = await signInWithIdpFakeIdToken('google.com', idToken);
    ownedUids.add(first.localId);

    const second = await signInWithIdpFakeIdToken('google.com', idToken);

    expect(second.localId).toBe(first.localId);
    expect(second.isNewUser).toBe(false);
  });

  test('sub クレームのない作り物の JWT は signInWithIdp が失敗する(アカウントを作らない)', async () => {
    const idToken = fakeGoogleIdToken({ email: 'no-sub@example.com' });

    await expect(signInWithIdpFakeIdToken('google.com', idToken)).rejects.toThrow();
  });
});
