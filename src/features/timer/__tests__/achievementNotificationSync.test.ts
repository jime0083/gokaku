/**
 * achievementNotificationSync(9-1c。requirements 11「9-1 の詳しい仕様」)のユニットテスト。
 * 読み取り(achievementNoticeRepository・achievementNotificationDataRepository)・許可
 * (studyCheckNotifications.isNotificationPermissionGranted)・予約/取り消し
 * (achievementNotificationScheduler)をすべてモックし、syncAchievementNotifications が
 * 正しい条件で正しい関数を呼ぶかだけを確かめる(計算そのものは shared/achievementNotification.ts の
 * ユニットテストで確認済み)
 */
import { addDays, jstStartOfDay, toJstDateKey, type RestSchedule } from '@shared/index';

const mockFetchAchievementNoticeEnabled = jest.fn();
const mockFetchAchievementNotificationData = jest.fn();
const mockIsNotificationPermissionGranted = jest.fn();
const mockScheduleAchievementStreakNotification = jest.fn();
const mockCancelAchievementStreakNotification = jest.fn();
const mockScheduleMissedStudyNotification = jest.fn();
const mockCancelMissedStudyNotification = jest.fn();
const mockCancelAllAchievementAndMissedNotifications = jest.fn();
const mockWriteAchievementNotificationNativeState = jest.fn();

jest.mock('../achievementNoticeRepository', () => ({
  fetchAchievementNoticeEnabled: mockFetchAchievementNoticeEnabled,
}));
jest.mock('../achievementNotificationDataRepository', () => ({
  fetchAchievementNotificationData: mockFetchAchievementNotificationData,
}));
jest.mock('../achievementNotificationNativeState', () => ({
  writeAchievementNotificationNativeState: mockWriteAchievementNotificationNativeState,
}));
jest.mock('../studyCheckNotifications', () => ({
  isNotificationPermissionGranted: mockIsNotificationPermissionGranted,
}));
jest.mock('../achievementNotificationScheduler', () => ({
  MISSED_NOTIFICATION_HORIZON_DAYS: 30,
  scheduleAchievementStreakNotification: mockScheduleAchievementStreakNotification,
  cancelAchievementStreakNotification: mockCancelAchievementStreakNotification,
  scheduleMissedStudyNotification: mockScheduleMissedStudyNotification,
  cancelMissedStudyNotification: mockCancelMissedStudyNotification,
  cancelAllAchievementAndMissedNotifications: mockCancelAllAchievementAndMissedNotifications,
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { syncAchievementNotifications } = require('../achievementNotificationSync') as
  typeof import('../achievementNotificationSync');

const UID = 'uid-1';
const GOAL_ID = 'goal-1';
// 日本時間 2026-12-16(水)10:00
const NOW = jstStartOfDay('2026-12-16') + 10 * 60 * 60_000;
const TODAY = toJstDateKey(NOW);
// today(水曜)を休みにする restSchedule(9-3h)
const RESTS_WED: RestSchedule = [{ from: '2026-01-01', weekdays: [3] }];

function setupGoal(overrides: Partial<{
  startDate: string; examDate: string; minDailyMinutes: number; restSchedule: RestSchedule;
}> = {}, dailyResults: readonly { date: string; goalId: string; metMin: boolean }[] = []) {
  mockFetchAchievementNotificationData.mockResolvedValue({
    goal: {
      goalId: GOAL_ID,
      startDate: overrides.startDate ?? '2026-12-01',
      examDate: overrides.examDate ?? '2027-02-01',
      minDailyMinutes: overrides.minDailyMinutes ?? 120,
      restSchedule: overrides.restSchedule,
    },
    dailyResults,
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockFetchAchievementNoticeEnabled.mockResolvedValue(true);
  mockIsNotificationPermissionGranted.mockResolvedValue(true);
  mockScheduleAchievementStreakNotification.mockResolvedValue(undefined);
  mockCancelAchievementStreakNotification.mockResolvedValue(undefined);
  mockScheduleMissedStudyNotification.mockResolvedValue(undefined);
  mockCancelMissedStudyNotification.mockResolvedValue(undefined);
  mockCancelAllAchievementAndMissedNotifications.mockResolvedValue(undefined);
  setupGoal();
});

describe('設定 OFF・許可なし・目標なし', () => {
  it('設定が OFF ならすべて取り消し、読み取り(目標・dailyResults)は行わない', async () => {
    mockFetchAchievementNoticeEnabled.mockResolvedValue(false);
    await syncAchievementNotifications({
      uid: UID, now: NOW, todaySoFarMinutes: 0, activeSessionStartAt: null,
    });
    expect(mockCancelAllAchievementAndMissedNotifications).toHaveBeenCalledTimes(1);
    expect(mockFetchAchievementNotificationData).not.toHaveBeenCalled();
    expect(mockIsNotificationPermissionGranted).not.toHaveBeenCalled();
    expect(mockWriteAchievementNotificationNativeState).not.toHaveBeenCalled();
  });

  it('設定は ON だが通知の許可がなければすべて取り消す', async () => {
    mockIsNotificationPermissionGranted.mockResolvedValue(false);
    await syncAchievementNotifications({
      uid: UID, now: NOW, todaySoFarMinutes: 0, activeSessionStartAt: null,
    });
    expect(mockCancelAllAchievementAndMissedNotifications).toHaveBeenCalledTimes(1);
    expect(mockFetchAchievementNotificationData).not.toHaveBeenCalled();
    expect(mockWriteAchievementNotificationNativeState).not.toHaveBeenCalled();
  });

  it('有効な目標が読めなければすべて取り消す', async () => {
    mockFetchAchievementNotificationData.mockResolvedValue(null);
    await syncAchievementNotifications({
      uid: UID, now: NOW, todaySoFarMinutes: 0, activeSessionStartAt: null,
    });
    expect(mockCancelAllAchievementAndMissedNotifications).toHaveBeenCalledTimes(1);
    expect(mockScheduleMissedStudyNotification).not.toHaveBeenCalled();
    expect(mockWriteAchievementNotificationNativeState).not.toHaveBeenCalled();
  });
});

describe('App Group に書く値(9-1d。ロック画面コントロールから予約するために必要な値)', () => {
  it('設定・許可・目標が揃っていれば、今日のそれまでの合計・最低勉強時間・連続日数(今日を除く)・' +
    '設定ON/OFF・通知の許可・判定する日の範囲を書く', async () => {
    setupGoal({ startDate: '2026-12-12', minDailyMinutes: 120 }, [
      { date: '2026-12-12', goalId: GOAL_ID, metMin: true },
      { date: '2026-12-13', goalId: GOAL_ID, metMin: true },
      { date: '2026-12-14', goalId: GOAL_ID, metMin: true },
      { date: '2026-12-15', goalId: GOAL_ID, metMin: true },
    ]);
    await syncAchievementNotifications({
      uid: UID, now: NOW, todaySoFarMinutes: 30, activeSessionStartAt: null,
    });
    expect(mockWriteAchievementNotificationNativeState).toHaveBeenCalledWith(UID, {
      todaySoFarMinutes: 30,
      minDailyMinutes: 120,
      // 12-12〜12-15 の4日連続達成(today を除く) → today 自身を除いた連続日数は4
      streakDaysExcludingToday: 4,
      noticeEnabled: true,
      notificationPermissionGranted: true,
      startDate: '2026-12-12',
      examDate: '2027-02-01',
      // 9-1d: 書いた日(今日)の日付キー
      writtenForDate: TODAY,
      // 9-3h: restSchedule を渡していないので休みなし
      todayIsRestDay: false,
    });
  });

  it('目標の開始日が today より後なら、連続日数(今日を除く)は0', async () => {
    setupGoal({ startDate: addDays(TODAY, 1) });
    await syncAchievementNotifications({
      uid: UID, now: NOW, todaySoFarMinutes: 0, activeSessionStartAt: null,
    });
    expect(mockWriteAchievementNotificationNativeState).toHaveBeenCalledWith(
      UID, expect.objectContaining({ streakDaysExcludingToday: 0 }),
    );
  });

  it('9-3h: 今日が goal.restSchedule の休みの曜日なら todayIsRestDay は true', async () => {
    setupGoal({ restSchedule: RESTS_WED }); // TODAY(2026-12-16)は水曜
    await syncAchievementNotifications({
      uid: UID, now: NOW, todaySoFarMinutes: 0, activeSessionStartAt: null,
    });
    expect(mockWriteAchievementNotificationNativeState).toHaveBeenCalledWith(
      UID, expect.objectContaining({ todayIsRestDay: true }),
    );
  });

  it('9-3h: 連続の日数(今日を除く)は休みの日を飛ばす(途切れない)', async () => {
    // 12-12(土・休み)を挟んで 12-11・12-13〜12-15 が届いている → 休みを飛ばして4日連続
    const rests: RestSchedule = [{ from: '2026-01-01', weekdays: [6] }]; // 土曜が休み
    setupGoal({ startDate: '2026-12-11', restSchedule: rests }, [
      { date: '2026-12-11', goalId: GOAL_ID, metMin: true },
      { date: '2026-12-13', goalId: GOAL_ID, metMin: true },
      { date: '2026-12-14', goalId: GOAL_ID, metMin: true },
      { date: '2026-12-15', goalId: GOAL_ID, metMin: true },
    ]);
    await syncAchievementNotifications({
      uid: UID, now: NOW, todaySoFarMinutes: 0, activeSessionStartAt: null,
    });
    expect(mockWriteAchievementNotificationNativeState).toHaveBeenCalledWith(
      UID, expect.objectContaining({ streakDaysExcludingToday: 4 }),
    );
  });
});

describe('達成の通知', () => {
  it('計測していないときは達成の通知を取り消す', async () => {
    await syncAchievementNotifications({
      uid: UID, now: NOW, todaySoFarMinutes: 0, activeSessionStartAt: null,
    });
    expect(mockCancelAchievementStreakNotification).toHaveBeenCalledTimes(1);
    expect(mockScheduleAchievementStreakNotification).not.toHaveBeenCalled();
  });

  it('計測中で今日のうちに届き、連続日数が5の倍数なら予約する', async () => {
    // 4日連続達成済み(startDate からの前4日) + 今日届けば5日目
    setupGoal({ startDate: '2026-12-12' }, [
      { date: '2026-12-12', goalId: GOAL_ID, metMin: true },
      { date: '2026-12-13', goalId: GOAL_ID, metMin: true },
      { date: '2026-12-14', goalId: GOAL_ID, metMin: true },
      { date: '2026-12-15', goalId: GOAL_ID, metMin: true },
    ]);
    const sessionStartAt = NOW;
    await syncAchievementNotifications({
      uid: UID, now: NOW, todaySoFarMinutes: 0, activeSessionStartAt: sessionStartAt,
    });
    // 120分の最低勉強時間、0分から開始 → 120分後に届く
    const expectedAt = sessionStartAt + 120 * 60_000;
    expect(mockScheduleAchievementStreakNotification).toHaveBeenCalledWith(expectedAt, {
      title: '5日連続達成！',
      body: '最低勉強時間を5日連続で達成しました。この調子で合格まで積み上げましょう',
    });
    expect(mockCancelAchievementStreakNotification).not.toHaveBeenCalled();
  });

  it('9-3h: 計測を始めた日が休みの曜日なら、5の倍数でも達成の通知を予約しない', async () => {
    setupGoal({ startDate: '2026-12-12', restSchedule: RESTS_WED }, [
      { date: '2026-12-12', goalId: GOAL_ID, metMin: true },
      { date: '2026-12-13', goalId: GOAL_ID, metMin: true },
      { date: '2026-12-14', goalId: GOAL_ID, metMin: true },
      { date: '2026-12-15', goalId: GOAL_ID, metMin: true },
    ]);
    await syncAchievementNotifications({
      uid: UID, now: NOW, todaySoFarMinutes: 0, activeSessionStartAt: NOW, // NOW は休みの水曜
    });
    expect(mockScheduleAchievementStreakNotification).not.toHaveBeenCalled();
    expect(mockCancelAchievementStreakNotification).toHaveBeenCalledTimes(1);
  });

  it('計測中で今日のうちに届いても、連続日数が5の倍数でなければ取り消す', async () => {
    setupGoal({ startDate: '2026-12-14' }, [
      { date: '2026-12-14', goalId: GOAL_ID, metMin: true },
      { date: '2026-12-15', goalId: GOAL_ID, metMin: true },
    ]);
    await syncAchievementNotifications({
      uid: UID, now: NOW, todaySoFarMinutes: 0, activeSessionStartAt: NOW,
    });
    expect(mockScheduleAchievementStreakNotification).not.toHaveBeenCalled();
    expect(mockCancelAchievementStreakNotification).toHaveBeenCalledTimes(1);
  });

  it('計測中でも日付をまたいで届かない見込みなら取り消す(深夜0時近くに開始)', async () => {
    const lateStart = jstStartOfDay(TODAY) + 23 * 60 * 60_000 + 50 * 60_000; // 23:50
    setupGoal({ startDate: '2026-12-11' }, [
      { date: '2026-12-11', goalId: GOAL_ID, metMin: true },
      { date: '2026-12-12', goalId: GOAL_ID, metMin: true },
      { date: '2026-12-13', goalId: GOAL_ID, metMin: true },
      { date: '2026-12-14', goalId: GOAL_ID, metMin: true },
    ]);
    await syncAchievementNotifications({
      uid: UID, now: lateStart, todaySoFarMinutes: 0, activeSessionStartAt: lateStart,
    });
    expect(mockScheduleAchievementStreakNotification).not.toHaveBeenCalled();
    expect(mockCancelAchievementStreakNotification).toHaveBeenCalledTimes(1);
  });
});

describe('未達成の通知(今日を含む30日分)', () => {
  it('今日まだ届いておらず計測もしていなければ、今日の分を23:00-最低勉強時間に予約する', async () => {
    setupGoal({ minDailyMinutes: 120 });
    await syncAchievementNotifications({
      uid: UID, now: NOW, todaySoFarMinutes: 0, activeSessionStartAt: null,
    });
    const expectedAt = jstStartOfDay(TODAY) + (23 * 60 - 120) * 60_000; // 21:00
    expect(mockScheduleMissedStudyNotification).toHaveBeenCalledWith(TODAY, expectedAt, {
      title: 'まだ間に合います',
      body: '今日の最低勉強時間(2時間0分)にまだ届いていません。今から始めましょう',
    });
  });

  it('9-3h: 今日が休みの曜日なら、今日の分の未達成の通知は予約しない', async () => {
    setupGoal({ minDailyMinutes: 120, restSchedule: RESTS_WED }); // TODAY(2026-12-16)は水曜
    await syncAchievementNotifications({
      uid: UID, now: NOW, todaySoFarMinutes: 0, activeSessionStartAt: null,
    });
    expect(mockCancelMissedStudyNotification).toHaveBeenCalledWith(TODAY);
    expect(mockScheduleMissedStudyNotification).not.toHaveBeenCalledWith(
      TODAY, expect.anything(), expect.anything(),
    );
  });

  it('今日すでに届いていれば、今日の分は取り消す', async () => {
    setupGoal({ minDailyMinutes: 120 });
    await syncAchievementNotifications({
      uid: UID, now: NOW, todaySoFarMinutes: 150, activeSessionStartAt: null,
    });
    expect(mockCancelMissedStudyNotification).toHaveBeenCalledWith(TODAY);
    expect(mockScheduleMissedStudyNotification).not.toHaveBeenCalledWith(
      TODAY, expect.anything(), expect.anything(),
    );
  });

  it('今日の23:00-最低勉強時間をすでに過ぎていれば、今日の分は取り消す(登録・変更が遅かった場合)', async () => {
    setupGoal({ minDailyMinutes: 120 });
    const afterFixedTime = jstStartOfDay(TODAY) + 22 * 60 * 60_000; // 22:00(21:00を過ぎている)
    await syncAchievementNotifications({
      uid: UID, now: afterFixedTime, todaySoFarMinutes: 0, activeSessionStartAt: null,
    });
    expect(mockCancelMissedStudyNotification).toHaveBeenCalledWith(toJstDateKey(afterFixedTime));
  });

  it('試験日以降・開始日より前の日は取り消す(範囲外)', async () => {
    setupGoal({ startDate: TODAY, examDate: addDays(TODAY, 2) });
    await syncAchievementNotifications({
      uid: UID, now: NOW, todaySoFarMinutes: 0, activeSessionStartAt: null,
    });
    // 2日分(today, today+1)は予約、today+2以降(試験日以降)は取り消し
    expect(mockScheduleMissedStudyNotification).toHaveBeenCalledWith(
      TODAY, expect.any(Number), expect.anything(),
    );
    expect(mockScheduleMissedStudyNotification).toHaveBeenCalledWith(
      addDays(TODAY, 1), expect.any(Number), expect.anything(),
    );
    expect(mockCancelMissedStudyNotification).toHaveBeenCalledWith(addDays(TODAY, 2));
    expect(mockCancelMissedStudyNotification).toHaveBeenCalledWith(addDays(TODAY, 29));
    // 30日分すべてに予約/取り消しのどちらかが呼ばれている
    expect(mockScheduleMissedStudyNotification.mock.calls.length + mockCancelMissedStudyNotification.mock.calls.length)
      .toBe(30);
  });

  it('計測中で達成が未達成の固定時刻より後に届く見込みなら、今日の分はそのまま23:00-最低勉強時間に予約する', async () => {
    setupGoal({ minDailyMinutes: 120 });
    // 20:00開始・0分から(120分かかる) → 届くのは22:00。23:00-120分=21:00 より後に届く見込み
    const sessionStartAt = jstStartOfDay(TODAY) + 20 * 60 * 60_000;
    await syncAchievementNotifications({
      uid: UID, now: sessionStartAt, todaySoFarMinutes: 0, activeSessionStartAt: sessionStartAt,
    });
    const expectedAt = jstStartOfDay(TODAY) + 21 * 60 * 60_000;
    expect(mockScheduleMissedStudyNotification).toHaveBeenCalledWith(TODAY, expectedAt, expect.anything());
  });

  it('計測中で達成が未達成の固定時刻以前に届く見込みなら、今日の分は取り消す', async () => {
    setupGoal({ minDailyMinutes: 120 });
    const sessionStartAt = jstStartOfDay(TODAY) + 10 * 60 * 60_000; // 10:00開始、110分後(=11:50)に届く
    await syncAchievementNotifications({
      uid: UID, now: sessionStartAt, todaySoFarMinutes: 10, activeSessionStartAt: sessionStartAt,
    });
    expect(mockCancelMissedStudyNotification).toHaveBeenCalledWith(TODAY);
  });
});
