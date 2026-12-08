import * as RNGoogleSignin from '@react-native-google-signin/google-signin';
import * as Auth from '@react-native-firebase/auth';

import { googleAccountAdapter } from '../googleAccountAdapter';

jest.mock('@react-native-google-signin/google-signin', () => ({
  GoogleSignin: {
    configure: jest.fn(), signIn: jest.fn(), revokeAccess: jest.fn(),
    hasPreviousSignIn: jest.fn(),
  },
  isCancelledResponse: jest.fn((response: { type: string }) => response.type === 'cancelled'),
}));
jest.mock('@react-native-firebase/auth', () => ({
  getAuth: jest.fn(),
  GoogleAuthProvider: { credential: jest.fn() },
  reauthenticateWithCredential: jest.fn(),
}));
jest.mock('@/config/firebase', () => ({
  connectFirebaseEmulatorsIfNeeded: jest.fn(),
}));

const UID = 'account-owner';
const ERROR_MESSAGE = 'google-account-action-failed';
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

type TestUser = { uid: string };
let initialUser: TestUser;
let auth: { currentUser: TestUser | null };
let logSpies: jest.SpyInstance[];

beforeEach(() => {
  jest.resetAllMocks();
  initialUser = { uid: UID };
  auth = { currentUser: initialUser };
  jest.mocked(Auth.getAuth).mockReturnValue(auth as never);
  jest.mocked(RNGoogleSignin.isCancelledResponse)
    .mockImplementation((response: { type: string }) => response.type === 'cancelled');
  jest.mocked(RNGoogleSignin.GoogleSignin.configure).mockReturnValue(undefined);
  jest.mocked(RNGoogleSignin.GoogleSignin.signIn).mockResolvedValue({ ...SUCCESS_RESPONSE } as never);
  jest.mocked(Auth.GoogleAuthProvider.credential).mockReturnValue(FIREBASE_CREDENTIAL as never);
  jest.mocked(Auth.reauthenticateWithCredential).mockImplementation(async () => {
    // RNFB _setUserCredential replaces currentUser on successful reauthentication.
    const refreshedUser = { uid: UID };
    auth.currentUser = refreshedUser;
    return { user: refreshedUser } as never;
  });
  jest.mocked(RNGoogleSignin.GoogleSignin.revokeAccess).mockResolvedValue(null);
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

it('reauthenticates the bound user then revokes access on the same Auth instance', async () => {
  await expect(googleAccountAdapter.reauthenticateAndRevoke(UID))
    .resolves.toBeUndefined();

  expect(Auth.getAuth).toHaveBeenCalledTimes(1);
  expect(RNGoogleSignin.GoogleSignin.configure).toHaveBeenCalledTimes(1);
  expect(RNGoogleSignin.GoogleSignin.signIn).toHaveBeenCalledTimes(1);
  expect(Auth.GoogleAuthProvider.credential).toHaveBeenCalledWith(ID_TOKEN);
  expect(Auth.reauthenticateWithCredential)
    .toHaveBeenCalledWith(initialUser, FIREBASE_CREDENTIAL);
  expect(RNGoogleSignin.GoogleSignin.revokeAccess).toHaveBeenCalledTimes(1);
  expect(jest.mocked(Auth.reauthenticateWithCredential).mock.invocationCallOrder[0])
    .toBeLessThan(jest.mocked(RNGoogleSignin.GoogleSignin.revokeAccess).mock.invocationCallOrder[0]);
});

it.each([null, { uid: 'different-user' }])(
  'rejects an initially missing or different user: %j',
  async (user) => {
    auth.currentUser = user;
    await expect(googleAccountAdapter.reauthenticateAndRevoke(UID))
      .rejects.toThrow(ERROR_MESSAGE);
    expect(RNGoogleSignin.GoogleSignin.signIn).not.toHaveBeenCalled();
    expect(RNGoogleSignin.GoogleSignin.revokeAccess).not.toHaveBeenCalled();
  },
);

it('rejects an empty expected UID before requesting Google authentication', async () => {
  await expect(googleAccountAdapter.reauthenticateAndRevoke(''))
    .rejects.toThrow(ERROR_MESSAGE);
  expect(RNGoogleSignin.GoogleSignin.signIn).not.toHaveBeenCalled();
});

it('rejects a cancelled Google sign-in and does not revoke access', async () => {
  jest.mocked(RNGoogleSignin.GoogleSignin.signIn).mockResolvedValue({ ...CANCELLED_RESPONSE } as never);

  await expect(googleAccountAdapter.reauthenticateAndRevoke(UID))
    .rejects.toThrow(ERROR_MESSAGE);
  expect(Auth.GoogleAuthProvider.credential).not.toHaveBeenCalled();
  expect(Auth.reauthenticateWithCredential).not.toHaveBeenCalled();
  expect(RNGoogleSignin.GoogleSignin.revokeAccess).not.toHaveBeenCalled();
});

it('rejects a Google sign-in failure and does not revoke access', async () => {
  jest.mocked(RNGoogleSignin.GoogleSignin.signIn).mockRejectedValue(
    Object.assign(new Error('google failed'), { code: '-2' }),
  );

  await expect(googleAccountAdapter.reauthenticateAndRevoke(UID))
    .rejects.toThrow(ERROR_MESSAGE);
  expect(Auth.reauthenticateWithCredential).not.toHaveBeenCalled();
  expect(RNGoogleSignin.GoogleSignin.revokeAccess).not.toHaveBeenCalled();
});

describe.each(['signin', 'reauthenticate', 'revoke'] as const)(
  'user changes while awaiting %s',
  (stage) => {
    it.each([null, { uid: 'different-user' }])(
      'rejects after await with currentUser %j',
      async (replacement) => {
        if (stage === 'signin') {
          jest.mocked(RNGoogleSignin.GoogleSignin.signIn).mockImplementationOnce(async () => {
            auth.currentUser = replacement;
            return { ...SUCCESS_RESPONSE } as never;
          });
        } else if (stage === 'reauthenticate') {
          jest.mocked(Auth.reauthenticateWithCredential)
            .mockImplementationOnce(async () => {
              auth.currentUser = replacement;
              return { user: { uid: UID } } as never;
            });
        } else {
          jest.mocked(RNGoogleSignin.GoogleSignin.revokeAccess).mockImplementationOnce(async () => {
            auth.currentUser = replacement;
            return null;
          });
        }

        await expect(googleAccountAdapter.reauthenticateAndRevoke(UID))
          .rejects.toThrow(ERROR_MESSAGE);

        if (stage === 'signin') {
          expect(Auth.GoogleAuthProvider.credential).not.toHaveBeenCalled();
          expect(Auth.reauthenticateWithCredential).not.toHaveBeenCalled();
        }
        if (stage !== 'revoke') expect(RNGoogleSignin.GoogleSignin.revokeAccess).not.toHaveBeenCalled();
      },
    );
  },
);

it('rejects a different UID in the reauthentication result', async () => {
  jest.mocked(Auth.reauthenticateWithCredential)
    .mockResolvedValueOnce({ user: { uid: 'different-user' } } as never);

  await expect(googleAccountAdapter.reauthenticateAndRevoke(UID))
    .rejects.toThrow(ERROR_MESSAGE);
  expect(RNGoogleSignin.GoogleSignin.revokeAccess).not.toHaveBeenCalled();
});

it.each([
  { idToken: null },
  { idToken: '' },
  { idToken: '   ' },
])('rejects a Google response without an idToken: %j', async (missing) => {
  jest.mocked(RNGoogleSignin.GoogleSignin.signIn).mockResolvedValue({
    ...SUCCESS_RESPONSE,
    data: { ...SUCCESS_RESPONSE.data, ...missing },
  } as never);

  await expect(googleAccountAdapter.reauthenticateAndRevoke(UID))
    .rejects.toThrow(ERROR_MESSAGE);
  expect(Auth.GoogleAuthProvider.credential).not.toHaveBeenCalled();
  expect(Auth.reauthenticateWithCredential).not.toHaveBeenCalled();
  expect(RNGoogleSignin.GoogleSignin.revokeAccess).not.toHaveBeenCalled();
});

it.each([
  'configure',
  'signin',
  'credential',
  'reauthenticate',
  'revoke',
] as const)('sanitizes %s failures and permits a fresh retry', async (stage) => {
  const sensitiveError = Object.assign(
    new Error(`${ID_TOKEN}`),
    { code: 'mock-sdk-failure' },
  );

  if (stage === 'configure') {
    jest.mocked(RNGoogleSignin.GoogleSignin.configure).mockImplementationOnce(() => {
      throw sensitiveError;
    });
  } else if (stage === 'signin') {
    jest.mocked(RNGoogleSignin.GoogleSignin.signIn).mockRejectedValueOnce(sensitiveError);
  } else if (stage === 'credential') {
    jest.mocked(Auth.GoogleAuthProvider.credential)
      .mockImplementationOnce(() => { throw sensitiveError; });
  } else if (stage === 'reauthenticate') {
    jest.mocked(Auth.reauthenticateWithCredential).mockRejectedValueOnce(sensitiveError);
  } else {
    jest.mocked(RNGoogleSignin.GoogleSignin.revokeAccess).mockRejectedValueOnce(sensitiveError);
  }

  const error = await googleAccountAdapter.reauthenticateAndRevoke(UID)
    .then(() => undefined, (reason: unknown) => reason);

  expect(error).toBeInstanceOf(Error);
  expect(error).not.toBe(sensitiveError);
  expect((error as Error).message).toBe(ERROR_MESSAGE);
  expect(error).not.toHaveProperty('cause');
  expect(error).not.toHaveProperty('code');
  if (stage !== 'revoke') expect(RNGoogleSignin.GoogleSignin.revokeAccess).not.toHaveBeenCalled();

  await expect(googleAccountAdapter.reauthenticateAndRevoke(UID))
    .resolves.toBeUndefined();

  expect(RNGoogleSignin.GoogleSignin.revokeAccess).toHaveBeenCalled();
});

/**
 * requirements 4-1「Apple を選んで本人確認した場合の Google の連携」(2026-12-08。3-11e-2)。
 */
describe('revokeIfLinked', () => {
  beforeEach(() => {
    jest.mocked(RNGoogleSignin.GoogleSignin.hasPreviousSignIn).mockReturnValue(true);
  });

  it('端末にログインが残っている場合は configure・signIn を行わず revokeAccess だけ呼ぶ', async () => {
    await expect(googleAccountAdapter.revokeIfLinked(UID)).resolves.toBeUndefined();

    expect(RNGoogleSignin.GoogleSignin.hasPreviousSignIn).toHaveBeenCalledTimes(1);
    expect(RNGoogleSignin.GoogleSignin.revokeAccess).toHaveBeenCalledTimes(1);
    expect(RNGoogleSignin.GoogleSignin.configure).not.toHaveBeenCalled();
    expect(RNGoogleSignin.GoogleSignin.signIn).not.toHaveBeenCalled();
    expect(Auth.reauthenticateWithCredential).not.toHaveBeenCalled();
  });

  it('端末にログインが残っていない場合は何もせず成功する(失敗にしない)', async () => {
    jest.mocked(RNGoogleSignin.GoogleSignin.hasPreviousSignIn).mockReturnValue(false);

    await expect(googleAccountAdapter.revokeIfLinked(UID)).resolves.toBeUndefined();

    expect(RNGoogleSignin.GoogleSignin.revokeAccess).not.toHaveBeenCalled();
  });

  it.each([null, { uid: 'different-user' }])(
    'rejects an initially missing or different user: %j',
    async (user) => {
      auth.currentUser = user;
      await expect(googleAccountAdapter.revokeIfLinked(UID)).rejects.toThrow(ERROR_MESSAGE);
      expect(RNGoogleSignin.GoogleSignin.hasPreviousSignIn).not.toHaveBeenCalled();
      expect(RNGoogleSignin.GoogleSignin.revokeAccess).not.toHaveBeenCalled();
    },
  );

  it('rejects an empty expected UID', async () => {
    await expect(googleAccountAdapter.revokeIfLinked('')).rejects.toThrow(ERROR_MESSAGE);
    expect(RNGoogleSignin.GoogleSignin.hasPreviousSignIn).not.toHaveBeenCalled();
  });

  it('rejects a revokeAccess failure and sanitizes it', async () => {
    const sensitiveError = Object.assign(new Error(ID_TOKEN), { code: 'mock-sdk-failure' });
    jest.mocked(RNGoogleSignin.GoogleSignin.revokeAccess).mockRejectedValueOnce(sensitiveError);

    const error = await googleAccountAdapter.revokeIfLinked(UID)
      .then(() => undefined, (reason: unknown) => reason);

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBe(sensitiveError);
    expect((error as Error).message).toBe(ERROR_MESSAGE);
    expect(error).not.toHaveProperty('cause');
    expect(error).not.toHaveProperty('code');
  });

  it('rejects if the user changes while awaiting revokeAccess', async () => {
    jest.mocked(RNGoogleSignin.GoogleSignin.revokeAccess).mockImplementationOnce(async () => {
      auth.currentUser = { uid: 'different-user' };
      return null;
    });

    await expect(googleAccountAdapter.revokeIfLinked(UID)).rejects.toThrow(ERROR_MESSAGE);
  });
});
