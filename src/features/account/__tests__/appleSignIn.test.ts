import * as Apple from 'expo-apple-authentication';
import * as Auth from '@react-native-firebase/auth';

import { ensureDeviceToken } from '@/features/deviceToken/ensureDeviceToken';

import { createAppleNonce } from '../appleNonce';
import {
  AppleSignInAccountExistsError,
  AppleSignInCancelledError,
  AppleSignInFailedError,
  AppleSignInNetworkError,
  signInWithApple,
} from '../appleSignIn';

jest.mock('expo-apple-authentication', () => ({
  signInAsync: jest.fn(),
  // problem P-206: appleSignIn.ts が requestedScopes: [AppleAuthenticationScope.EMAIL] を渡す
  AppleAuthenticationScope: { FULL_NAME: 0, EMAIL: 1 },
}));
jest.mock('@react-native-firebase/auth', () => ({
  getAuth: jest.fn(),
  AppleAuthProvider: { credential: jest.fn() },
  signInWithCredential: jest.fn(),
}));
jest.mock('@/config/firebase', () => ({
  connectFirebaseEmulatorsIfNeeded: jest.fn(),
}));
jest.mock('@/features/deviceToken/ensureDeviceToken', () => ({
  ensureDeviceToken: jest.fn(),
}));
jest.mock('../appleNonce', () => ({
  createAppleNonce: jest.fn(),
}));

const UID = 'signed-in-uid';
const NONCE = { rawNonce: 'mock-raw-nonce', hashedNonce: 'mock-hashed-nonce' };
const APPLE_RESPONSE = {
  user: 'mock-apple-user',
  identityToken: 'mock-identity-token',
  authorizationCode: 'mock-authorization-code',
  email: null,
  fullName: null,
  state: null,
  realUserStatus: 1,
};
const FIREBASE_CREDENTIAL = { providerId: 'apple.com' };
const AUTH_INSTANCE = { currentUser: null };

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * utf8 でエンコードしてから base64url にする(appleIdentityTokenEmail.ts の decodeBase64UrlToAsciiString
 * と対になる最小限のエンコード。Buffer(@types/node。アプリの tsconfig には node の型を入れていない)を
 * 使わず、TextEncoder(lib.dom に型があり Jest(Node)環境にも実装がある)だけで組み立てる)
 */
function encodeUtf8ToBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let value = 0;
  let bits = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 6) {
      bits -= 6;
      output += BASE64_ALPHABET[(value >> bits) & 0x3f];
    }
  }
  if (bits > 0) {
    output += BASE64_ALPHABET[(value << (6 - bits)) & 0x3f];
  }
  return output.replace(/\+/gu, '-').replace(/\//gu, '_');
}

/**
 * JWT の形(header.payload.signature)の文字列を作る(署名はダミー。appleIdentityTokenEmail.ts は
 * 署名を確かめないため、このテストではそれで十分)。
 */
function fakeIdentityToken(payload: Record<string, unknown>): string {
  return `${encodeUtf8ToBase64Url(JSON.stringify({ alg: 'RS256' }))}.` +
    `${encodeUtf8ToBase64Url(JSON.stringify(payload))}.dummy-signature`;
}

let logSpies: jest.SpyInstance[];

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(Auth.getAuth).mockReturnValue(AUTH_INSTANCE as never);
  jest.mocked(createAppleNonce).mockResolvedValue({ ...NONCE });
  jest.mocked(Apple.signInAsync).mockResolvedValue({ ...APPLE_RESPONSE } as never);
  jest.mocked(Auth.AppleAuthProvider.credential).mockReturnValue(FIREBASE_CREDENTIAL as never);
  jest.mocked(Auth.signInWithCredential).mockResolvedValue({ user: { uid: UID } } as never);
  jest.mocked(ensureDeviceToken).mockResolvedValue(undefined);
  logSpies = (['log', 'warn', 'error', 'debug', 'info'] as const)
    .map((method) => jest.spyOn(console, method).mockImplementation(() => undefined));
});

afterEach(() => {
  try {
    for (const spy of logSpies) expect(spy).not.toHaveBeenCalled();
  } finally {
    for (const spy of logSpies) spy.mockRestore();
  }
});

describe('signInWithApple(3-5b-1)', () => {
  it('成功時は nonce を生成し、生の nonce を Firebase に・ハッシュを Apple に渡してログインする', async () => {
    await expect(signInWithApple()).resolves.toEqual({ uid: UID, email: null });

    expect(createAppleNonce).toHaveBeenCalledTimes(1);
    expect(Auth.AppleAuthProvider.credential)
      .toHaveBeenCalledWith(APPLE_RESPONSE.identityToken, NONCE.rawNonce);
    expect(Auth.signInWithCredential).toHaveBeenCalledWith(AUTH_INSTANCE, FIREBASE_CREDENTIAL);
  });

  it('EMAIL スコープを要求する(FULL_NAME は要求しない。problem P-206)', async () => {
    await signInWithApple();

    expect(Apple.signInAsync).toHaveBeenCalledWith({
      nonce: NONCE.hashedNonce,
      requestedScopes: [Apple.AppleAuthenticationScope.EMAIL],
    });
  });

  it('成功時のメールアドレスは Firebase の signInWithCredential の結果から返す', async () => {
    jest.mocked(Auth.signInWithCredential).mockResolvedValue(
      { user: { uid: UID, email: 'apple-user@example.com' } } as never,
    );

    await expect(signInWithApple()).resolves.toEqual({ uid: UID, email: 'apple-user@example.com' });
  });

  it('成功してもデバイストークンの発行(ensureDeviceToken)は呼ばない(2026-11-19: 呼ぶのは3-5b-2・3-5c-2側)', async () => {
    await expect(signInWithApple()).resolves.toEqual({ uid: UID, email: null });

    expect(ensureDeviceToken).not.toHaveBeenCalled();
  });

  it('Apple のサインインをキャンセルすると AppleSignInCancelledError を投げ、Firebase には進まない', async () => {
    jest.mocked(Apple.signInAsync).mockRejectedValue(
      Object.assign(new Error('canceled'), { code: 'ERR_REQUEST_CANCELED' }),
    );

    await expect(signInWithApple()).rejects.toBeInstanceOf(AppleSignInCancelledError);

    expect(Auth.AppleAuthProvider.credential).not.toHaveBeenCalled();
    expect(Auth.signInWithCredential).not.toHaveBeenCalled();
    expect(ensureDeviceToken).not.toHaveBeenCalled();
  });

  it('Apple のサインインがキャンセル以外で失敗すると AppleSignInFailedError を投げる', async () => {
    jest.mocked(Apple.signInAsync).mockRejectedValue(
      Object.assign(new Error('apple failed'), { code: 'ERR_REQUEST_FAILED' }),
    );

    const error = await signInWithApple().then(() => undefined, (reason: unknown) => reason);

    expect(error).toBeInstanceOf(AppleSignInFailedError);
    expect((error as AppleSignInFailedError).message)
      .toBe('ログインできませんでした。時間をおいてもう一度お試しください');
    expect(Auth.signInWithCredential).not.toHaveBeenCalled();
  });

  it.each([
    { identityToken: null },
    { identityToken: '' },
    { identityToken: '   ' },
  ])('Apple の応答に identityToken がない場合は AppleSignInFailedError を投げる: %j', async (missing) => {
    jest.mocked(Apple.signInAsync).mockResolvedValue({ ...APPLE_RESPONSE, ...missing } as never);

    await expect(signInWithApple()).rejects.toBeInstanceOf(AppleSignInFailedError);
    expect(Auth.AppleAuthProvider.credential).not.toHaveBeenCalled();
    expect(Auth.signInWithCredential).not.toHaveBeenCalled();
  });

  it('Firebase 側がネットワーク到達不可(auth/network-request-failed)なら AppleSignInNetworkError を投げる', async () => {
    jest.mocked(Auth.signInWithCredential).mockRejectedValue(
      Object.assign(new Error('network'), { code: 'auth/network-request-failed' }),
    );

    const error = await signInWithApple().then(() => undefined, (reason: unknown) => reason);

    expect(error).toBeInstanceOf(AppleSignInNetworkError);
    expect((error as AppleSignInNetworkError).message)
      .toBe('通信できませんでした。電波の良い場所で再度お試しください');
    expect(ensureDeviceToken).not.toHaveBeenCalled();
  });

  it('Firebase 側がネットワーク以外の理由で失敗すると AppleSignInFailedError を投げる', async () => {
    jest.mocked(Auth.signInWithCredential).mockRejectedValue(
      Object.assign(new Error('invalid credential'), { code: 'auth/invalid-credential' }),
    );

    await expect(signInWithApple()).rejects.toBeInstanceOf(AppleSignInFailedError);
    expect(ensureDeviceToken).not.toHaveBeenCalled();
  });

  it('機微な情報を含むエラーをそのまま外に漏らさない(message は固定文言)', async () => {
    const sensitive = Object.assign(
      new Error(`${NONCE.rawNonce} ${APPLE_RESPONSE.identityToken}`),
      { code: 'auth/invalid-credential' },
    );
    jest.mocked(Auth.signInWithCredential).mockRejectedValue(sensitive);

    const error = await signInWithApple().then(() => undefined, (reason: unknown) => reason);

    expect(error).toBeInstanceOf(AppleSignInFailedError);
    expect((error as Error).message).not.toContain(NONCE.rawNonce);
    expect((error as Error).message).not.toContain(APPLE_RESPONSE.identityToken);
  });

  describe('同じメールが Google で登録済み(requirements 4-1「同じ人が Google と Apple の両方で' +
    'ログインした場合」。2026-12-07。problem P-203・P-206。3-11d)', () => {
    it('auth/account-exists-with-different-credential なら AppleSignInAccountExistsError を、' +
      'credential.email(初回ログイン)と最初に組み立てた credential を持たせて投げる', async () => {
      jest.mocked(Apple.signInAsync).mockResolvedValue(
        { ...APPLE_RESPONSE, email: 'apple-user@example.com' } as never,
      );
      jest.mocked(Auth.signInWithCredential).mockRejectedValue(
        Object.assign(new Error('exists'), { code: 'auth/account-exists-with-different-credential' }),
      );

      const error = await signInWithApple().then(() => undefined, (reason: unknown) => reason);

      expect(error).toBeInstanceOf(AppleSignInAccountExistsError);
      expect((error as AppleSignInAccountExistsError).email).toBe('apple-user@example.com');
      expect((error as AppleSignInAccountExistsError).credential).toBe(FIREBASE_CREDENTIAL);
    });

    it('credential.email がない(2回目以降の Apple ログイン)場合は、identityToken(JWT)の email' +
      ' クレームを使う(problem P-206)', async () => {
      const identityToken = fakeIdentityToken({ sub: 'apple-sub', email: 'jwt-email@example.com' });
      jest.mocked(Apple.signInAsync).mockResolvedValue(
        { ...APPLE_RESPONSE, email: null, identityToken } as never,
      );
      jest.mocked(Auth.signInWithCredential).mockRejectedValue(
        Object.assign(new Error('exists'), { code: 'auth/account-exists-with-different-credential' }),
      );

      const error = await signInWithApple().then(() => undefined, (reason: unknown) => reason);

      expect(error).toBeInstanceOf(AppleSignInAccountExistsError);
      expect((error as AppleSignInAccountExistsError).email).toBe('jwt-email@example.com');
    });

    it('credential.email も identityToken の email クレームもない場合は email: null', async () => {
      const identityToken = fakeIdentityToken({ sub: 'apple-sub' });
      jest.mocked(Apple.signInAsync).mockResolvedValue(
        { ...APPLE_RESPONSE, email: null, identityToken } as never,
      );
      jest.mocked(Auth.signInWithCredential).mockRejectedValue(
        Object.assign(new Error('exists'), { code: 'auth/account-exists-with-different-credential' }),
      );

      const error = await signInWithApple().then(() => undefined, (reason: unknown) => reason);

      expect(error).toBeInstanceOf(AppleSignInAccountExistsError);
      expect((error as AppleSignInAccountExistsError).email).toBeNull();
    });
  });
});
