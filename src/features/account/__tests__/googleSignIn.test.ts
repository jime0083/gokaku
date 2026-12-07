import * as RNGoogleSignin from '@react-native-google-signin/google-signin';
import * as Auth from '@react-native-firebase/auth';

import {
  GoogleSignInCancelledError,
  GoogleSignInFailedError,
  GoogleSignInNetworkError,
  signInWithGoogle,
} from '../googleSignIn';

jest.mock('@react-native-google-signin/google-signin', () => ({
  GoogleSignin: { configure: jest.fn(), signIn: jest.fn() },
  isCancelledResponse: jest.fn((response: { type: string }) => response.type === 'cancelled'),
}));
jest.mock('@react-native-firebase/auth', () => ({
  getAuth: jest.fn(),
  GoogleAuthProvider: { credential: jest.fn() },
  signInWithCredential: jest.fn(),
}));
jest.mock('@/config/firebase', () => ({
  connectFirebaseEmulatorsIfNeeded: jest.fn(),
}));

const UID = 'google-signed-in-uid';
const ID_TOKEN = 'mock-google-id-token';
const SUCCESS_RESPONSE = {
  type: 'success' as const,
  data: {
    user: {
      id: 'mock-google-user-id',
      name: 'mock name',
      email: 'mock@example.com',
      photo: null,
      familyName: null,
      givenName: null,
    },
    scopes: [],
    idToken: ID_TOKEN,
    serverAuthCode: null,
  },
};
const CANCELLED_RESPONSE = { type: 'cancelled' as const, data: null };
const FIREBASE_CREDENTIAL = { providerId: 'google.com' };
const AUTH_INSTANCE = { currentUser: null };

let logSpies: jest.SpyInstance[];

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(RNGoogleSignin.isCancelledResponse)
    .mockImplementation((response: { type: string }) => response.type === 'cancelled');
  jest.mocked(RNGoogleSignin.GoogleSignin.configure).mockReturnValue(undefined);
  jest.mocked(RNGoogleSignin.GoogleSignin.signIn).mockResolvedValue({ ...SUCCESS_RESPONSE } as never);
  jest.mocked(Auth.getAuth).mockReturnValue(AUTH_INSTANCE as never);
  jest.mocked(Auth.GoogleAuthProvider.credential).mockReturnValue(FIREBASE_CREDENTIAL as never);
  jest.mocked(Auth.signInWithCredential).mockResolvedValue({ user: { uid: UID } } as never);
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

describe('signInWithGoogle(3-11b)', () => {
  it('成功時は configure してから signIn し、idToken で Firebase にログインする', async () => {
    await expect(signInWithGoogle()).resolves.toEqual({ uid: UID });

    expect(RNGoogleSignin.GoogleSignin.configure).toHaveBeenCalledTimes(1);
    expect(RNGoogleSignin.GoogleSignin.signIn).toHaveBeenCalledTimes(1);
    expect(Auth.GoogleAuthProvider.credential).toHaveBeenCalledWith(ID_TOKEN);
    expect(Auth.signInWithCredential).toHaveBeenCalledWith(AUTH_INSTANCE, FIREBASE_CREDENTIAL);
  });

  it('Google のサインインをキャンセルすると GoogleSignInCancelledError を投げ、Firebase には進まない', async () => {
    jest.mocked(RNGoogleSignin.GoogleSignin.signIn).mockResolvedValue({ ...CANCELLED_RESPONSE } as never);

    await expect(signInWithGoogle()).rejects.toBeInstanceOf(GoogleSignInCancelledError);

    expect(Auth.GoogleAuthProvider.credential).not.toHaveBeenCalled();
    expect(Auth.signInWithCredential).not.toHaveBeenCalled();
  });

  it('Google のサインインがキャンセル以外で失敗すると GoogleSignInFailedError を投げる', async () => {
    jest.mocked(RNGoogleSignin.GoogleSignin.signIn).mockRejectedValue(
      Object.assign(new Error('google failed'), { code: '-2' }),
    );

    const error = await signInWithGoogle().then(() => undefined, (reason: unknown) => reason);

    expect(error).toBeInstanceOf(GoogleSignInFailedError);
    expect((error as GoogleSignInFailedError).message)
      .toBe('ログインできませんでした。時間をおいてもう一度お試しください');
    expect(Auth.signInWithCredential).not.toHaveBeenCalled();
  });

  it('configure が失敗すると GoogleSignInFailedError を投げる', async () => {
    jest.mocked(RNGoogleSignin.GoogleSignin.configure).mockImplementation(() => {
      throw new Error('configure failed');
    });

    await expect(signInWithGoogle()).rejects.toBeInstanceOf(GoogleSignInFailedError);
    expect(RNGoogleSignin.GoogleSignin.signIn).not.toHaveBeenCalled();
  });

  it.each([
    { idToken: null },
    { idToken: '' },
    { idToken: '   ' },
  ])('Google の応答に idToken がない場合は GoogleSignInFailedError を投げる: %j', async (missing) => {
    jest.mocked(RNGoogleSignin.GoogleSignin.signIn).mockResolvedValue({
      ...SUCCESS_RESPONSE,
      data: { ...SUCCESS_RESPONSE.data, ...missing },
    } as never);

    await expect(signInWithGoogle()).rejects.toBeInstanceOf(GoogleSignInFailedError);
    expect(Auth.GoogleAuthProvider.credential).not.toHaveBeenCalled();
    expect(Auth.signInWithCredential).not.toHaveBeenCalled();
  });

  it('Firebase 側がネットワーク到達不可(auth/network-request-failed)なら GoogleSignInNetworkError を投げる', async () => {
    jest.mocked(Auth.signInWithCredential).mockRejectedValue(
      Object.assign(new Error('network'), { code: 'auth/network-request-failed' }),
    );

    const error = await signInWithGoogle().then(() => undefined, (reason: unknown) => reason);

    expect(error).toBeInstanceOf(GoogleSignInNetworkError);
    expect((error as GoogleSignInNetworkError).message)
      .toBe('通信できませんでした。電波の良い場所で再度お試しください');
  });

  it('Firebase 側がネットワーク以外の理由で失敗すると GoogleSignInFailedError を投げる', async () => {
    jest.mocked(Auth.signInWithCredential).mockRejectedValue(
      Object.assign(new Error('invalid credential'), { code: 'auth/invalid-credential' }),
    );

    await expect(signInWithGoogle()).rejects.toBeInstanceOf(GoogleSignInFailedError);
  });

  it('機微な情報を含むエラーをそのまま外に漏らさない(message は固定文言)', async () => {
    const sensitive = Object.assign(
      new Error(ID_TOKEN),
      { code: 'auth/invalid-credential' },
    );
    jest.mocked(Auth.signInWithCredential).mockRejectedValue(sensitive);

    const error = await signInWithGoogle().then(() => undefined, (reason: unknown) => reason);

    expect(error).toBeInstanceOf(GoogleSignInFailedError);
    expect((error as Error).message).not.toContain(ID_TOKEN);
  });
});
