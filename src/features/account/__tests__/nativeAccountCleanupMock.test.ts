import type native from '../../../../modules/study-sync/src/StudySyncModule';
import mock from '../../../../modules/study-sync/src/__mocks__/StudySyncModule';

afterEach(() => { jest.clearAllMocks(); });

test('native and mock expose the same three signatures', () => {
  const signatures: Pick<typeof native,
    'cleanupAccountOperation' | 'finishAccountOperation' | 'cancelAccountOperation'
  > = mock;
  expect(signatures).toBe(mock);
});

// problem P-196・3-7e: purgeForeignAccountData も native/mock で同じ型(Promise<void>)であることを
// 確かめる(既定値は成功のため、上の「requires an explicit result」の対象には含めない)
test('native and mock expose the same purgeForeignAccountData signature', () => {
  const signature: Pick<typeof native, 'purgeForeignAccountData'> = mock;
  expect(signature).toBe(mock);
});

test('purgeForeignAccountData default resolves and preserves its uid argument', async () => {
  await expect(mock.purgeForeignAccountData('A')).resolves.toBeUndefined();
  expect(mock.purgeForeignAccountData).toHaveBeenCalledWith('A');
  const failure = new Error('isolated failure');
  mock.purgeForeignAccountData.mockRejectedValueOnce(failure);
  await expect(mock.purgeForeignAccountData('A')).rejects.toBe(failure);
});

test.each(['cleanupAccountOperation', 'finishAccountOperation'] as const)(
  '%s requires an explicit result',
  async (method) => {
    await expect(mock[method]('A', 'logout', 'operation')).rejects.toThrow('not configured');
  },
);

test.each(['cleanupAccountOperation', 'finishAccountOperation'] as const)(
  '%s preserves arguments and Promise<void>',
  async (method) => {
    mock[method].mockResolvedValueOnce(undefined);
    await expect(mock[method]('A', 'delete', 'operation')).resolves.toBeUndefined();
    expect(mock[method]).toHaveBeenCalledWith('A', 'delete', 'operation');
    const failure = new Error('isolated failure');
    mock[method].mockRejectedValueOnce(failure);
    await expect(mock[method]('A', 'delete', 'operation')).rejects.toBe(failure);
  },
);

test('cancel fails by default and returns void only when configured', () => {
  expect(() => mock.cancelAccountOperation('A', 'logout', 'operation')).toThrow('not configured');
  mock.cancelAccountOperation.mockImplementationOnce(() => {});
  expect(mock.cancelAccountOperation('A', 'logout', 'operation')).toBeUndefined();
  expect(mock.cancelAccountOperation).toHaveBeenLastCalledWith('A', 'logout', 'operation');
});
