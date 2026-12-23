/**
 * achievementNotificationDataRepository(9-1c。requirements 11「9-1 の詳しい仕様」)のユニットテスト。
 * checkEnabledRepository.test.ts と同じ理由で、テスト対象を require で読み込む。
 */
const mockGetApp = jest.fn(() => ({}));
const mockGetFirestore = jest.fn(() => ({}));
const mockDoc = jest.fn((...args: unknown[]) => ({ path: args.slice(1).join('/') }));
const mockGetDoc = jest.fn();
const mockCollection = jest.fn((...args: unknown[]) => ({ path: args.slice(1).join('/') }));
const mockQuery = jest.fn((collectionRef: unknown, ...clauses: unknown[]) => ({ collectionRef, clauses }));
const mockWhere = jest.fn((field: string, op: string, value: unknown) => ({ field, op, value }));
const mockGetDocs = jest.fn();

jest.mock('@react-native-firebase/app', () => ({
  getApp: mockGetApp,
}));
jest.mock('@react-native-firebase/firestore', () => ({
  getFirestore: mockGetFirestore,
  doc: mockDoc,
  getDoc: mockGetDoc,
  collection: mockCollection,
  query: mockQuery,
  where: mockWhere,
  getDocs: mockGetDocs,
}));

const { fetchAchievementNotificationData } =
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@/features/timer/achievementNotificationDataRepository') as
    typeof import('@/features/timer/achievementNotificationDataRepository');

function docSnapshot(id: string, data: Record<string, unknown>) {
  return { id, data: () => data };
}

describe('fetchAchievementNotificationData(9-1c)', () => {
  beforeEach(() => {
    mockGetDoc.mockReset();
    mockGetDocs.mockReset();
    mockWhere.mockClear();
  });

  it('有効な目標がない場合は null', async () => {
    mockGetDoc.mockResolvedValueOnce({ exists: () => true, data: () => ({}) }); // users/{uid}
    const result = await fetchAchievementNotificationData('uid-1');
    expect(result).toBeNull();
    expect(mockGetDocs).not.toHaveBeenCalled();
  });

  it('ユーザードキュメントが存在しない場合は null', async () => {
    mockGetDoc.mockResolvedValueOnce({ exists: () => false, data: () => undefined });
    expect(await fetchAchievementNotificationData('uid-1')).toBeNull();
  });

  it('目標ドキュメントが存在しない場合は null', async () => {
    mockGetDoc
      .mockResolvedValueOnce({ exists: () => true, data: () => ({ activeGoalId: 'goal-1' }) })
      .mockResolvedValueOnce({ exists: () => false, data: () => undefined });
    expect(await fetchAchievementNotificationData('uid-1')).toBeNull();
  });

  it('目標ドキュメントの形が不正(minDailyMinutes が数値でない)なら null', async () => {
    mockGetDoc
      .mockResolvedValueOnce({ exists: () => true, data: () => ({ activeGoalId: 'goal-1' }) })
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ startDate: '2026-01-01', examDate: '2026-06-01', minDailyMinutes: '120' }),
      });
    expect(await fetchAchievementNotificationData('uid-1')).toBeNull();
  });

  it('9-3h: restSchedule の形が不正なら、今の『不正なデータ』と同じ扱いで null', async () => {
    mockGetDoc
      .mockResolvedValueOnce({ exists: () => true, data: () => ({ activeGoalId: 'goal-1' }) })
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({
          startDate: '2026-01-01', examDate: '2026-06-01', minDailyMinutes: 120,
          restSchedule: [{ from: '2026-01-01', weekdays: [9] }], // 9 は曜日として不正
        }),
      });
    expect(await fetchAchievementNotificationData('uid-1')).toBeNull();
    expect(mockGetDocs).not.toHaveBeenCalled();
  });

  it('9-3h: restSchedule がなければ goal.restSchedule は undefined(今までどおり休みなし)', async () => {
    mockGetDoc
      .mockResolvedValueOnce({ exists: () => true, data: () => ({ activeGoalId: 'goal-1' }) })
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ startDate: '2026-01-01', examDate: '2026-06-01', minDailyMinutes: 120 }),
      });
    mockGetDocs.mockResolvedValueOnce({ docs: [] });
    const result = await fetchAchievementNotificationData('uid-1');
    expect(result?.goal.restSchedule).toBeUndefined();
  });

  it('9-3h: 妥当な restSchedule はそのまま goal.restSchedule に入れる', async () => {
    const restSchedule = [{ from: '2026-01-01', weekdays: [0, 6] }];
    mockGetDoc
      .mockResolvedValueOnce({ exists: () => true, data: () => ({ activeGoalId: 'goal-1' }) })
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({
          startDate: '2026-01-01', examDate: '2026-06-01', minDailyMinutes: 120, restSchedule,
        }),
      });
    mockGetDocs.mockResolvedValueOnce({ docs: [] });
    const result = await fetchAchievementNotificationData('uid-1');
    expect(result?.goal.restSchedule).toEqual(restSchedule);
  });

  it('goal と goalId 一致の dailyResults(metMin を含む)を返す', async () => {
    mockGetDoc
      .mockResolvedValueOnce({ exists: () => true, data: () => ({ activeGoalId: 'goal-1' }) })
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ startDate: '2026-01-01', examDate: '2026-06-01', minDailyMinutes: 120 }),
      });
    mockGetDocs.mockResolvedValueOnce({
      docs: [
        docSnapshot('2026-01-01', { goalId: 'goal-1', studiedMinutes: 120, metMin: true, metGoal: false }),
        docSnapshot('2026-01-02', { goalId: 'goal-1', studiedMinutes: 10, metMin: false, metGoal: false }),
        docSnapshot('broken', { studiedMinutes: 10 }), // goalId がなく不正 → 除外
      ],
    });

    const result = await fetchAchievementNotificationData('uid-1');
    expect(result).toEqual({
      goal: { goalId: 'goal-1', startDate: '2026-01-01', examDate: '2026-06-01', minDailyMinutes: 120 },
      dailyResults: [
        { date: '2026-01-01', goalId: 'goal-1', metMin: true },
        { date: '2026-01-02', goalId: 'goal-1', metMin: false },
      ],
    });
    expect(mockWhere).toHaveBeenCalledWith('goalId', '==', 'goal-1');
  });

  it('通信エラーの場合は null', async () => {
    mockGetDoc.mockRejectedValueOnce(new Error('network'));
    expect(await fetchAchievementNotificationData('uid-1')).toBeNull();
  });
});
