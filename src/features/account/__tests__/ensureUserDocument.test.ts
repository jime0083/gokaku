import { ensureUserDocument, type EnsureUserDocumentDeps } from '../ensureUserDocument';

function depsWith(status: 'created' | 'existing'): EnsureUserDocumentDeps & { callEnsureUserAccount: jest.Mock } {
  return {
    callEnsureUserAccount: jest.fn().mockResolvedValue({ status }),
  };
}

describe('ensureUserDocument(3-5c-2a)', () => {
  it('サーバー(ensureUserAccount Callable)を呼び、作成した結果をそのまま返す', async () => {
    const deps = depsWith('created');

    await expect(ensureUserDocument(deps)).resolves.toEqual({ status: 'created' });
    expect(deps.callEnsureUserAccount).toHaveBeenCalledTimes(1);
  });

  it('既にあった場合の結果もそのまま返す', async () => {
    const deps = depsWith('existing');

    await expect(ensureUserDocument(deps)).resolves.toEqual({ status: 'existing' });
  });

  it('呼び出しが失敗したら、そのまま例外を伝える(呼び出し元が通常の失敗として扱う)', async () => {
    const deps: EnsureUserDocumentDeps = {
      callEnsureUserAccount: jest.fn().mockRejectedValue(new Error('network error')),
    };

    await expect(ensureUserDocument(deps)).rejects.toThrow('network error');
  });
});
