/**
 * requirements 4-1「Google でログインした人のアカウント削除」(3-11e)・「Google と Apple の両方が
 * つながったアカウントの削除」(3-11e-2。problem P-203)。accountActionService.ts の defaultDeps が、
 * ログインに使った方法(Firebase のユーザーの providerData)で reauthenticateAndRevoke・signOut を
 * 振り分けることを確かめる。本物の native SDK(StudySyncModule を含む)は使わず、各 SDK を最小限
 * モックして呼び出しだけを確かめる。
 */
import * as Auth from '@react-native-firebase/auth';
import * as RNGoogleSignin from '@react-native-google-signin/google-signin';

import { appleAccountAdapter } from '../appleAccountAdapter';
import { googleAccountAdapter } from '../googleAccountAdapter';
import {
  detectAccountSignInMethod,
  getCurrentAccountSignInMethod,
  reauthenticateAndRevokeByMethod,
  signOutCurrentUser,
} from '../accountActionService';

jest.mock('@/config/firebase', () => ({
  connectFirebaseEmulatorsIfNeeded: jest.fn(),
  getCurrentUid: jest.fn(() => null),
}));
jest.mock('@react-native-firebase/auth', () => ({
  getAuth: jest.fn(),
  signOut: jest.fn(),
}));
jest.mock('@react-native-google-signin/google-signin', () => ({
  GoogleSignin: { signOut: jest.fn() },
}));
jest.mock('../appleAccountAdapter', () => ({
  appleAccountAdapter: { reauthenticateAndRevoke: jest.fn() },
}));
jest.mock('../googleAccountAdapter', () => ({
  googleAccountAdapter: { reauthenticateAndRevoke: jest.fn(), revokeIfLinked: jest.fn() },
}));

const UID = 'service-owner';
const GOOGLE_USER = { uid: UID, providerData: [{ providerId: 'google.com' }] };
const APPLE_USER = { uid: UID, providerData: [{ providerId: 'apple.com' }] };
const BOTH_USER = {
  uid: UID,
  providerData: [{ providerId: 'google.com' }, { providerId: 'apple.com' }],
};

let auth: { currentUser: typeof GOOGLE_USER | typeof APPLE_USER | typeof BOTH_USER | null };

beforeEach(() => {
  jest.resetAllMocks();
  auth = { currentUser: APPLE_USER };
  jest.mocked(Auth.getAuth).mockReturnValue(auth as never);
  jest.mocked(Auth.signOut).mockResolvedValue(undefined as never);
  jest.mocked(RNGoogleSignin.GoogleSignin.signOut).mockResolvedValue(null);
  jest.mocked(appleAccountAdapter.reauthenticateAndRevoke).mockResolvedValue(undefined);
  jest.mocked(googleAccountAdapter.reauthenticateAndRevoke).mockResolvedValue(undefined);
  jest.mocked(googleAccountAdapter.revokeIfLinked).mockResolvedValue(undefined);
});

describe('detectAccountSignInMethod', () => {
  it('Google だけがつながっている場合は google', () => {
    expect(detectAccountSignInMethod(GOOGLE_USER)).toBe('google');
  });

  it('Apple だけがつながっている場合は apple', () => {
    expect(detectAccountSignInMethod(APPLE_USER)).toBe('apple');
  });

  it('両方つながっている場合は both(3-11e-2)', () => {
    expect(detectAccountSignInMethod(BOTH_USER)).toBe('both');
  });
});

describe('getCurrentAccountSignInMethod(3-11e-2)', () => {
  it('現在のユーザーの providerData から判定する', () => {
    auth.currentUser = BOTH_USER;
    expect(getCurrentAccountSignInMethod(UID)).toBe('both');
  });

  it.each([null, { uid: 'different-user', providerData: [{ providerId: 'google.com' }] }])(
    'currentUser が expectedUid と一致しない場合は null: %j',
    (user) => {
      auth.currentUser = user as never;
      expect(getCurrentAccountSignInMethod(UID)).toBeNull();
    },
  );
});

describe('reauthenticateAndRevokeByMethod(削除の本人確認・連携の解除の振り分け)', () => {
  it('Google だけの人は googleAccountAdapter を呼ぶ', async () => {
    auth.currentUser = GOOGLE_USER;

    await reauthenticateAndRevokeByMethod(UID);

    expect(googleAccountAdapter.reauthenticateAndRevoke).toHaveBeenCalledWith(UID);
    expect(appleAccountAdapter.reauthenticateAndRevoke).not.toHaveBeenCalled();
    expect(googleAccountAdapter.revokeIfLinked).not.toHaveBeenCalled();
  });

  it('Apple だけの人は appleAccountAdapter を呼ぶ(今までどおり)', async () => {
    auth.currentUser = APPLE_USER;

    await reauthenticateAndRevokeByMethod(UID);

    expect(appleAccountAdapter.reauthenticateAndRevoke).toHaveBeenCalledWith(UID);
    expect(googleAccountAdapter.reauthenticateAndRevoke).not.toHaveBeenCalled();
    expect(googleAccountAdapter.revokeIfLinked).not.toHaveBeenCalled();
  });

  it.each([null, { uid: 'different-user', providerData: [{ providerId: 'google.com' }] }])(
    'currentUser が expectedUid と一致しない場合は appleAccountAdapter に委ねる(adapter 側の UID 確認に任せる): %j',
    async (user) => {
      auth.currentUser = user as never;

      await reauthenticateAndRevokeByMethod(UID);

      expect(appleAccountAdapter.reauthenticateAndRevoke).toHaveBeenCalledWith(UID);
      expect(googleAccountAdapter.reauthenticateAndRevoke).not.toHaveBeenCalled();
    },
  );

  it('Google の本人確認のキャンセル・失敗はそのまま呼び出し元に伝わる', async () => {
    auth.currentUser = GOOGLE_USER;
    const failure = new Error('google-account-action-failed');
    jest.mocked(googleAccountAdapter.reauthenticateAndRevoke).mockRejectedValue(failure);

    await expect(reauthenticateAndRevokeByMethod(UID)).rejects.toThrow(
      'google-account-action-failed',
    );
  });

  describe('両方つながっている人(3-11e-2。requirements 4-1 の 2026-12-08 決定)', () => {
    it('Google を選んだ場合は Google → Apple の順に本人確認・解除する', async () => {
      auth.currentUser = BOTH_USER;

      await reauthenticateAndRevokeByMethod(UID, 'google');

      expect(googleAccountAdapter.reauthenticateAndRevoke).toHaveBeenCalledWith(UID);
      expect(appleAccountAdapter.reauthenticateAndRevoke).toHaveBeenCalledWith(UID);
      expect(googleAccountAdapter.revokeIfLinked).not.toHaveBeenCalled();
      expect(jest.mocked(googleAccountAdapter.reauthenticateAndRevoke).mock.invocationCallOrder[0])
        .toBeLessThan(jest.mocked(appleAccountAdapter.reauthenticateAndRevoke).mock.invocationCallOrder[0]);
    });

    it('Google を選び Apple のサインインが失敗したら全体を失敗にする(Apple は呼ばれた)', async () => {
      auth.currentUser = BOTH_USER;
      jest.mocked(appleAccountAdapter.reauthenticateAndRevoke)
        .mockRejectedValue(new Error('apple-account-action-failed'));

      await expect(reauthenticateAndRevokeByMethod(UID, 'google')).rejects.toThrow(
        'apple-account-action-failed',
      );
      expect(googleAccountAdapter.reauthenticateAndRevoke).toHaveBeenCalledWith(UID);
    });

    it('Apple を選んだ場合は Apple の本人確認・解除のあと Google の残っているログインを解除する', async () => {
      auth.currentUser = BOTH_USER;

      await reauthenticateAndRevokeByMethod(UID, 'apple');

      expect(appleAccountAdapter.reauthenticateAndRevoke).toHaveBeenCalledWith(UID);
      expect(googleAccountAdapter.revokeIfLinked).toHaveBeenCalledWith(UID);
      expect(googleAccountAdapter.reauthenticateAndRevoke).not.toHaveBeenCalled();
      expect(jest.mocked(appleAccountAdapter.reauthenticateAndRevoke).mock.invocationCallOrder[0])
        .toBeLessThan(jest.mocked(googleAccountAdapter.revokeIfLinked).mock.invocationCallOrder[0]);
    });

    it('Apple を選び Google の解除が失敗したら全体を失敗にする', async () => {
      auth.currentUser = BOTH_USER;
      jest.mocked(googleAccountAdapter.revokeIfLinked)
        .mockRejectedValue(new Error('google-account-action-failed'));

      await expect(reauthenticateAndRevokeByMethod(UID, 'apple')).rejects.toThrow(
        'google-account-action-failed',
      );
    });

    it('identityMethod が無い場合は失敗にする(画面は必ず選ばせるため本来は起きない)', async () => {
      auth.currentUser = BOTH_USER;

      await expect(reauthenticateAndRevokeByMethod(UID)).rejects.toThrow(
        'account-action-identity-method-missing',
      );
      expect(googleAccountAdapter.reauthenticateAndRevoke).not.toHaveBeenCalled();
      expect(appleAccountAdapter.reauthenticateAndRevoke).not.toHaveBeenCalled();
    });
  });
});

describe('signOutCurrentUser(ログアウト・削除時のサインアウト)', () => {
  it.each([
    ['Google だけの人', GOOGLE_USER],
    ['Apple だけの人', APPLE_USER],
    ['両方つながっている人', BOTH_USER],
  ])(
    '%s も、ログインに使った方法に関わらず常に GoogleSignin.signOut() → Firebase の signOut の順で呼ぶ' +
      '(requirements 3-2「1台の端末で使うアカウントは1つ」)',
    async (_label, user) => {
      auth.currentUser = user;

      await signOutCurrentUser(UID);

      expect(RNGoogleSignin.GoogleSignin.signOut).toHaveBeenCalledTimes(1);
      expect(Auth.signOut).toHaveBeenCalledWith(auth);
      expect(jest.mocked(RNGoogleSignin.GoogleSignin.signOut).mock.invocationCallOrder[0])
        .toBeLessThan(jest.mocked(Auth.signOut).mock.invocationCallOrder[0]);
    },
  );

  it('GoogleSignin.signOut() が失敗しても Firebase の signOut は呼ばれる(Google 側の失敗で止めない)', async () => {
    auth.currentUser = APPLE_USER;
    jest.mocked(RNGoogleSignin.GoogleSignin.signOut)
      .mockRejectedValue(new Error('google-signout-failed'));

    await expect(signOutCurrentUser(UID)).resolves.toBeUndefined();

    expect(RNGoogleSignin.GoogleSignin.signOut).toHaveBeenCalledTimes(1);
    expect(Auth.signOut).toHaveBeenCalledWith(auth);
  });

  it('currentUser が expectedUid と一致しない場合は失敗し、Google・Firebase のどちらも呼ばない', async () => {
    auth.currentUser = null;

    await expect(signOutCurrentUser(UID)).rejects.toThrow('uid-changed');
    expect(RNGoogleSignin.GoogleSignin.signOut).not.toHaveBeenCalled();
    expect(Auth.signOut).not.toHaveBeenCalled();
  });

  it('GoogleSignin.signOut() を待つ間に uid が変わったら、成功していても Firebase の signOut を呼ばずに失敗する', async () => {
    auth.currentUser = APPLE_USER;
    jest.mocked(RNGoogleSignin.GoogleSignin.signOut).mockImplementation(async () => {
      auth.currentUser = { uid: 'different-user', providerData: [] };
      return null;
    });

    await expect(signOutCurrentUser(UID)).rejects.toThrow('uid-changed');
    expect(Auth.signOut).not.toHaveBeenCalled();
  });
});
