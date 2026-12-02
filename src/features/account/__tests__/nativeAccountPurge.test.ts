/**
 * purgeForeignNativeAccountData(problem P-196。3-7e)のユニットテスト。
 * modules/study-sync/src/StudySyncModule はネイティブモジュール(requireNativeModule を import 時に
 * 即実行する)のため、Jest 環境では必ずモックに差し替える(studySyncAuthContext.test.ts と同じ理由)
 */
const mockPurgeForeignAccountData = jest.fn<Promise<void>, [uid: string]>();

jest.mock('../../../../modules/study-sync/src/StudySyncModule', () => ({
  __esModule: true,
  default: {
    purgeForeignAccountData: mockPurgeForeignAccountData,
  },
}));
jest.mock('@/config/firebase', () => ({ getCurrentUid: jest.fn() }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { getCurrentUid } = require('@/config/firebase') as typeof import('@/config/firebase');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { purgeForeignNativeAccountData } = require('@/features/account/nativeAccountPurge') as
  typeof import('@/features/account/nativeAccountPurge');

describe('purgeForeignNativeAccountData(problem P-196。3-7e)', () => {
  beforeEach(() => {
    mockPurgeForeignAccountData.mockReset().mockResolvedValue(undefined);
    jest.mocked(getCurrentUid).mockReset();
  });

  it('ログイン中の uid と一致すれば、ネイティブの消去(StudySync.purgeForeignAccountData)をその uid で呼ぶ', async () => {
    jest.mocked(getCurrentUid).mockReturnValue('uid-1');

    await purgeForeignNativeAccountData('uid-1');

    expect(mockPurgeForeignAccountData).toHaveBeenCalledTimes(1);
    expect(mockPurgeForeignAccountData).toHaveBeenCalledWith('uid-1');
  });

  it('古い・途中で変わった uid(ログイン中の uid と不一致)は呼ばずに uid-changed を投げる', async () => {
    jest.mocked(getCurrentUid).mockReturnValue('uid-2');

    await expect(purgeForeignNativeAccountData('uid-1')).rejects.toThrow('uid-changed');

    expect(mockPurgeForeignAccountData).not.toHaveBeenCalled();
  });

  it('空の uid は呼ばずに uid-changed を投げる', async () => {
    jest.mocked(getCurrentUid).mockReturnValue('');

    await expect(purgeForeignNativeAccountData('')).rejects.toThrow('uid-changed');

    expect(mockPurgeForeignAccountData).not.toHaveBeenCalled();
  });

  it('未ログイン(getCurrentUid が null)なら呼ばずに uid-changed を投げる', async () => {
    jest.mocked(getCurrentUid).mockReturnValue(null);

    await expect(purgeForeignNativeAccountData('uid-1')).rejects.toThrow('uid-changed');

    expect(mockPurgeForeignAccountData).not.toHaveBeenCalled();
  });

  it('ネイティブ側の失敗はそのまま投げる(呼び出し側が JS の消去の失敗と同じ扱いにする)', async () => {
    jest.mocked(getCurrentUid).mockReturnValue('uid-1');
    const failure = new Error('native-purge-failed');
    mockPurgeForeignAccountData.mockRejectedValueOnce(failure);

    await expect(purgeForeignNativeAccountData('uid-1')).rejects.toBe(failure);
  });
});
