/**
 * achievementNotificationNativeState(9-1d。requirements 11「9-1 の詳しい仕様」)のユニットテスト。
 * modules/study-sync/src/StudySyncModule を手動モック(5-3c-3 と同じ方式。jest.mock(パス)だけ呼び、
 * 隣の __mocks__/StudySyncModule.ts に差し替わる)に差し替え、setAchievementNotificationState・
 * clearAchievementNotificationState を正しい引数で呼ぶこと、例外を投げても無視することを確かめる
 */
import StudySync from '../../../../modules/study-sync/src/StudySyncModule';
import {
  clearAchievementNotificationNativeState,
  writeAchievementNotificationNativeState,
} from '../achievementNotificationNativeState';

jest.mock('../../../../modules/study-sync/src/StudySyncModule');

const mockSet = jest.mocked(StudySync.setAchievementNotificationState);
const mockClear = jest.mocked(StudySync.clearAchievementNotificationState);

const SAMPLE_STATE = {
  todaySoFarMinutes: 30,
  minDailyMinutes: 120,
  streakDaysExcludingToday: 4,
  noticeEnabled: true,
  notificationPermissionGranted: true,
  startDate: '2026-12-01',
  examDate: '2027-02-01',
  writtenForDate: '2026-12-16',
  todayIsRestDay: false,
};

beforeEach(() => {
  jest.clearAllMocks();
});

describe('writeAchievementNotificationNativeState', () => {
  it('uid・値をそのまま native の setAchievementNotificationState に渡す', () => {
    writeAchievementNotificationNativeState('uid-1', SAMPLE_STATE);
    expect(mockSet).toHaveBeenCalledWith('uid-1', SAMPLE_STATE);
  });

  it('native の呼び出しが例外を投げても無視する', () => {
    mockSet.mockImplementation(() => {
      throw new Error('native error');
    });
    expect(() => writeAchievementNotificationNativeState('uid-1', SAMPLE_STATE)).not.toThrow();
  });
});

describe('clearAchievementNotificationNativeState', () => {
  it('native の clearAchievementNotificationState を呼ぶ', () => {
    clearAchievementNotificationNativeState();
    expect(mockClear).toHaveBeenCalledTimes(1);
  });

  it('native の呼び出しが例外を投げても無視する', () => {
    mockClear.mockImplementation(() => {
      throw new Error('native error');
    });
    expect(() => clearAchievementNotificationNativeState()).not.toThrow();
  });
});
