import * as Auth from '@react-native-firebase/auth';

import {
  AccountLinkFailedError,
  linkPendingCredential,
  verifyAccountLinkSafety,
  type PendingAccountLink,
} from '../accountLink';

jest.mock('@react-native-firebase/auth', () => ({
  getAuth: jest.fn(),
  signOut: jest.fn(),
  linkWithCredential: jest.fn(),
}));
jest.mock('@/config/firebase', () => ({
  connectFirebaseEmulatorsIfNeeded: jest.fn(),
}));

const UID = 'confirmed-uid';
const OTHER_UID = 'someone-else-uid';
const EMAIL = 'shared@example.com';
const FIREBASE_CREDENTIAL = { providerId: 'google.com' } as never;

type TestUser = { uid: string };
let auth: { currentUser: TestUser | null };

function pending(overrides: Partial<PendingAccountLink> = {}): PendingAccountLink {
  return {
    attemptedMethod: 'google',
    confirmMethod: 'apple',
    email: EMAIL,
    credential: FIREBASE_CREDENTIAL,
    ...overrides,
  };
}

let logSpies: jest.SpyInstance[];

beforeEach(() => {
  jest.resetAllMocks();
  auth = { currentUser: { uid: UID } };
  jest.mocked(Auth.getAuth).mockReturnValue(auth as never);
  jest.mocked(Auth.signOut).mockImplementation(async () => { auth.currentUser = null; });
  jest.mocked(Auth.linkWithCredential).mockResolvedValue({ user: { uid: UID } } as never);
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

describe('verifyAccountLinkSafety(3-11d。requirements 4-1 の安全確認)', () => {
  it('メール・uid とも一致するなら何もしない(サインアウトしない)', async () => {
    await expect(
      verifyAccountLinkSafety(pending(), { uid: UID, email: EMAIL }),
    ).resolves.toBeUndefined();

    expect(Auth.signOut).not.toHaveBeenCalled();
  });

  it('最初のログインのメールが取得できない(null)場合はつながず、サインアウトして投げる', async () => {
    await expect(
      verifyAccountLinkSafety(pending({ email: null }), { uid: UID, email: EMAIL }),
    ).rejects.toBeInstanceOf(AccountLinkFailedError);

    expect(Auth.signOut).toHaveBeenCalledWith(auth);
    expect(auth.currentUser).toBeNull();
  });

  it('本人確認のメールが取得できない(null)場合はつながず、サインアウトして投げる', async () => {
    await expect(
      verifyAccountLinkSafety(pending(), { uid: UID, email: null }),
    ).rejects.toBeInstanceOf(AccountLinkFailedError);

    expect(Auth.signOut).toHaveBeenCalledWith(auth);
  });

  it('メールアドレスが一致しない(別人)場合はつながず、サインアウトして投げる', async () => {
    await expect(
      verifyAccountLinkSafety(pending({ email: EMAIL }), { uid: UID, email: 'someone-else@example.com' }),
    ).rejects.toMatchObject({ constructor: AccountLinkFailedError, message: 'ログインできませんでした。時間をおいてもう一度お試しください' });

    expect(Auth.signOut).toHaveBeenCalledWith(auth);
  });

  it('メールは一致するが Firebase Auth の現在のユーザーの uid が本人確認の結果と一致しない場合はつながない', async () => {
    auth.currentUser = { uid: OTHER_UID };

    await expect(
      verifyAccountLinkSafety(pending(), { uid: UID, email: EMAIL }),
    ).rejects.toBeInstanceOf(AccountLinkFailedError);

    // currentUser が confirmResult.uid と一致しないため、別人をサインアウトさせない
    expect(Auth.signOut).not.toHaveBeenCalled();
    expect(auth.currentUser).toEqual({ uid: OTHER_UID });
  });
});

describe('linkPendingCredential(3-11d)', () => {
  it('今のユーザーに credential をつなぐ', async () => {
    await linkPendingCredential(FIREBASE_CREDENTIAL);

    expect(Auth.linkWithCredential).toHaveBeenCalledWith(auth.currentUser, FIREBASE_CREDENTIAL);
  });

  it('すでにつながっている(provider-already-linked)場合は成功として扱う', async () => {
    jest.mocked(Auth.linkWithCredential).mockRejectedValue(
      Object.assign(new Error('already linked'), { code: 'auth/provider-already-linked' }),
    );

    await expect(linkPendingCredential(FIREBASE_CREDENTIAL)).resolves.toBeUndefined();
  });

  it('つなぐのに失敗したら AccountLinkFailedError を投げる(requirements 4-1 の文言)', async () => {
    jest.mocked(Auth.linkWithCredential).mockRejectedValue(new Error('network blip'));

    await expect(linkPendingCredential(FIREBASE_CREDENTIAL)).rejects.toMatchObject({
      constructor: AccountLinkFailedError,
      message: 'ログインできませんでした。時間をおいてもう一度お試しください',
    });
  });

  it('サインインしているユーザーがいない場合は AccountLinkFailedError を投げる', async () => {
    auth.currentUser = null;

    await expect(linkPendingCredential(FIREBASE_CREDENTIAL)).rejects.toBeInstanceOf(AccountLinkFailedError);
    expect(Auth.linkWithCredential).not.toHaveBeenCalled();
  });
});
