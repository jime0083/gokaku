import * as Functions from '@react-native-firebase/functions';
import { FUNCTIONS_REGION } from '@shared/index';

import { connectFirebaseEmulatorsIfNeeded } from '@/config/firebase';

import { createEnsureUserDocumentDeps } from '../ensureUserDocumentDeps';

jest.mock('@react-native-firebase/app', () => ({ getApp: jest.fn(() => 'app') }));
jest.mock('@react-native-firebase/functions', () => ({
  getFunctions: jest.fn(() => 'functions'), httpsCallable: jest.fn(),
}));
jest.mock('@/config/firebase', () => ({ connectFirebaseEmulatorsIfNeeded: jest.fn() }));

const callable = Object.assign(jest.fn(), { stream: jest.fn() });

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(Functions.httpsCallable).mockReturnValue(callable);
  callable.mockImplementation(async () => ({ data: { status: 'created' } }));
});

/**
 * 3-12(problem P-208): callEnsureUserAccount が送る payload のテスト。
 * 修正前(引数なしの `callable()`)は React Native Firebase が data を null にして送り、
 * サーバー(ensureUserAccountCallable.ts の isEmptyPayload)に拒まれていた。
 */
describe('createEnsureUserDocumentDeps().callEnsureUserAccount(3-12)', () => {
  it('同じ app・region で ensureUserAccount を呼び、中身は {} を送る(引数なしではない)', async () => {
    const deps = createEnsureUserDocumentDeps();

    await expect(deps.callEnsureUserAccount()).resolves.toEqual({ status: 'created' });

    expect(connectFirebaseEmulatorsIfNeeded).toHaveBeenCalledTimes(1);
    expect(Functions.getFunctions).toHaveBeenCalledWith('app', FUNCTIONS_REGION);
    expect(Functions.httpsCallable).toHaveBeenCalledWith('functions', 'ensureUserAccount');
    expect(callable).toHaveBeenCalledTimes(1);
    expect(callable).toHaveBeenCalledWith({});
  });

  it.each(['created', 'existing'] as const)('応答の status をそのまま返す: %s', async (status) => {
    callable.mockResolvedValueOnce({ data: { status } });
    const deps = createEnsureUserDocumentDeps();

    await expect(deps.callEnsureUserAccount()).resolves.toEqual({ status });
  });

  it.each([undefined, null, [], {}, { status: 'other' }, { status: 1 }])(
    '想定外の応答は例外にする: %j', async (data) => {
      callable.mockResolvedValueOnce({ data });
      const deps = createEnsureUserDocumentDeps();

      await expect(deps.callEnsureUserAccount()).rejects.toThrow(
        'ensureUserAccount から想定外の応答を受け取りました',
      );
    },
  );

  it('呼び出しの失敗はそのまま例外として伝える', async () => {
    callable.mockRejectedValueOnce(new Error('mock-http-failure'));
    const deps = createEnsureUserDocumentDeps();

    await expect(deps.callEnsureUserAccount()).rejects.toThrow('mock-http-failure');
  });
});
