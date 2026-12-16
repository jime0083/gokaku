/**
 * achievementNoticeRepository(9-1c。requirements 11「設定」)のユニットテスト。
 * checkEnabledRepository.test.ts と同じ理由で、テスト対象を require で読み込む。
 */
const mockGetCurrentUid = jest.fn();
const mockGetApp = jest.fn(() => ({}));
const mockGetFirestore = jest.fn(() => ({}));
const mockDoc = jest.fn(() => ({}));
const mockGetDoc = jest.fn();

jest.mock('@/config/firebase', () => ({
  getCurrentUid: mockGetCurrentUid,
}));
jest.mock('@react-native-firebase/app', () => ({
  getApp: mockGetApp,
}));
jest.mock('@react-native-firebase/firestore', () => ({
  getFirestore: mockGetFirestore,
  doc: mockDoc,
  getDoc: mockGetDoc,
}));

const { fetchAchievementNoticeEnabled } =
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@/features/timer/achievementNoticeRepository') as
    typeof import('@/features/timer/achievementNoticeRepository');

describe('fetchAchievementNoticeEnabled(9-1c)', () => {
  beforeEach(() => {
    mockGetCurrentUid.mockReset();
    mockGetDoc.mockReset();
  });

  it('未ログインの場合は初期値 ON(true)', async () => {
    mockGetCurrentUid.mockReturnValue(null);
    expect(await fetchAchievementNoticeEnabled()).toBe(true);
    expect(mockGetDoc).not.toHaveBeenCalled();
  });

  it('users/{uid}.achievementNoticeEnabled が false なら false', async () => {
    mockGetCurrentUid.mockReturnValue('uid-1');
    mockGetDoc.mockResolvedValue({ exists: () => true, data: () => ({ achievementNoticeEnabled: false }) });
    expect(await fetchAchievementNoticeEnabled()).toBe(false);
  });

  it('users/{uid}.achievementNoticeEnabled が true なら true', async () => {
    mockGetCurrentUid.mockReturnValue('uid-1');
    mockGetDoc.mockResolvedValue({ exists: () => true, data: () => ({ achievementNoticeEnabled: true }) });
    expect(await fetchAchievementNoticeEnabled()).toBe(true);
  });

  it('値がない(未設定)場合は初期値 ON(true)', async () => {
    mockGetCurrentUid.mockReturnValue('uid-1');
    mockGetDoc.mockResolvedValue({ exists: () => true, data: () => ({}) });
    expect(await fetchAchievementNoticeEnabled()).toBe(true);
  });

  it('ドキュメントが存在しない場合は初期値 ON(true)', async () => {
    mockGetCurrentUid.mockReturnValue('uid-1');
    mockGetDoc.mockResolvedValue({ exists: () => false, data: () => undefined });
    expect(await fetchAchievementNoticeEnabled()).toBe(true);
  });

  it('通信エラーの場合は初期値 ON(true)', async () => {
    mockGetCurrentUid.mockReturnValue('uid-1');
    mockGetDoc.mockRejectedValue(new Error('network'));
    expect(await fetchAchievementNoticeEnabled()).toBe(true);
  });
});
