/**
 * achievementNotificationScheduler(9-1c。requirements 11「9-1 の詳しい仕様」)のユニットテスト。
 * expo-notifications は jest.setup.ts でモックする。識別子で予約・取り消しすること、
 * cancelAllAchievementAndMissedNotifications が識別子で正しく絞り込むことを確かめる
 */
import * as Notifications from 'expo-notifications';

import {
  ACHIEVEMENT_NOTIFICATION_IDENTIFIER,
  cancelAchievementStreakNotification,
  cancelAllAchievementAndMissedNotifications,
  cancelMissedStudyNotification,
  isAchievementOrMissedNotificationIdentifier,
  missedNotificationIdentifier,
  scheduleAchievementStreakNotification,
  scheduleMissedStudyNotification,
} from '@/features/timer/achievementNotificationScheduler';

const mockSchedule = jest.mocked(Notifications.scheduleNotificationAsync);
const mockCancel = jest.mocked(Notifications.cancelScheduledNotificationAsync);
const mockGetAll = jest.mocked(Notifications.getAllScheduledNotificationsAsync);

beforeEach(() => {
  mockSchedule.mockClear();
  mockCancel.mockClear();
  mockGetAll.mockClear();
});

describe('scheduleAchievementStreakNotification / cancelAchievementStreakNotification', () => {
  it('固定の識別子・DATE トリガーで予約する', async () => {
    await scheduleAchievementStreakNotification(1234567, { title: 't', body: 'b' });
    expect(mockSchedule).toHaveBeenCalledWith({
      identifier: ACHIEVEMENT_NOTIFICATION_IDENTIFIER,
      content: { title: 't', body: 'b' },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: 1234567 },
    });
  });

  it('固定の識別子で取り消す', async () => {
    await cancelAchievementStreakNotification();
    expect(mockCancel).toHaveBeenCalledWith(ACHIEVEMENT_NOTIFICATION_IDENTIFIER);
  });
});

describe('scheduleMissedStudyNotification / cancelMissedStudyNotification', () => {
  it('日付ごとの識別子・DATE トリガーで予約する', async () => {
    await scheduleMissedStudyNotification('2026-12-20', 999, { title: 't2', body: 'b2' });
    expect(mockSchedule).toHaveBeenCalledWith({
      identifier: missedNotificationIdentifier('2026-12-20'),
      content: { title: 't2', body: 'b2' },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: 999 },
    });
  });

  it('日付ごとの識別子で取り消す', async () => {
    await cancelMissedStudyNotification('2026-12-20');
    expect(mockCancel).toHaveBeenCalledWith(missedNotificationIdentifier('2026-12-20'));
  });

  it('日付が違えば識別子も違う', () => {
    expect(missedNotificationIdentifier('2026-12-20')).not.toBe(missedNotificationIdentifier('2026-12-21'));
  });
});

describe('isAchievementOrMissedNotificationIdentifier(studyCheckNotifications.ts の setNotificationHandler が前面表示を分けるために使う)', () => {
  it('達成・未達成の識別子なら true', () => {
    expect(isAchievementOrMissedNotificationIdentifier(ACHIEVEMENT_NOTIFICATION_IDENTIFIER)).toBe(true);
    expect(isAchievementOrMissedNotificationIdentifier(missedNotificationIdentifier('2026-12-20'))).toBe(true);
  });

  it('「勉強中?」など、ほかの識別子なら false', () => {
    expect(isAchievementOrMissedNotificationIdentifier('study-check-notification')).toBe(false);
  });
});

describe('cancelAllAchievementAndMissedNotifications', () => {
  it('達成・未達成の識別子だけを取り消し、ほかの予約(「勉強中?」等)には触れない', async () => {
    mockGetAll.mockResolvedValue([
      { identifier: ACHIEVEMENT_NOTIFICATION_IDENTIFIER, content: {} as never, trigger: {} as never },
      { identifier: missedNotificationIdentifier('2026-12-20'), content: {} as never, trigger: {} as never },
      { identifier: missedNotificationIdentifier('2026-12-21'), content: {} as never, trigger: {} as never },
      { identifier: 'study-check-notification', content: {} as never, trigger: {} as never },
    ]);
    await cancelAllAchievementAndMissedNotifications();
    expect(mockCancel).toHaveBeenCalledTimes(3);
    expect(mockCancel).toHaveBeenCalledWith(ACHIEVEMENT_NOTIFICATION_IDENTIFIER);
    expect(mockCancel).toHaveBeenCalledWith(missedNotificationIdentifier('2026-12-20'));
    expect(mockCancel).toHaveBeenCalledWith(missedNotificationIdentifier('2026-12-21'));
    expect(mockCancel).not.toHaveBeenCalledWith('study-check-notification');
  });

  it('予約がなければ何も取り消さない', async () => {
    mockGetAll.mockResolvedValue([]);
    await cancelAllAchievementAndMissedNotifications();
    expect(mockCancel).not.toHaveBeenCalled();
  });
});
