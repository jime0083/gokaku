import * as Apple from 'expo-apple-authentication';
import * as Auth from '@react-native-firebase/auth';

import { ensureDeviceToken } from '@/features/deviceToken/ensureDeviceToken';

import { createAppleNonce } from '../appleNonce';
import {
  AppleSignInCancelledError,
  AppleSignInFailedError,
  AppleSignInNetworkError,
  signInWithApple,
} from '../appleSignIn';

jest.mock('expo-apple-authentication', () => ({
  signInAsync: jest.fn(),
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
    await expect(signInWithApple()).resolves.toEqual({ uid: UID });

    expect(createAppleNonce).toHaveBeenCalledTimes(1);
    expect(Apple.signInAsync).toHaveBeenCalledWith({ nonce: NONCE.hashedNonce });
    expect(Auth.AppleAuthProvider.credential)
      .toHaveBeenCalledWith(APPLE_RESPONSE.identityToken, NONCE.rawNonce);
    expect(Auth.signInWithCredential).toHaveBeenCalledWith(AUTH_INSTANCE, FIREBASE_CREDENTIAL);
  });

  it('成功してもデバイストークンの発行(ensureDeviceToken)は呼ばない(2026-11-19: 呼ぶのは3-5b-2・3-5c-2側)', async () => {
    await expect(signInWithApple()).resolves.toEqual({ uid: UID });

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
});
