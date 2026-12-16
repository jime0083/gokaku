/**
 * 達成・未達成の通知(9-1c。requirements 11「9-1 の詳しい仕様」)の予約し直し。
 * shared/achievementNotification.ts(9-1a)の計算 + 読み取り(achievementNoticeRepository・
 * achievementNotificationDataRepository)+ 予約・取り消し(achievementNotificationScheduler)を
 * まとめる。useTimerSession.ts が、計測を始めた・止めた・最低勉強時間を変えた・アプリを開いたとき
 * (前面に戻ったときを含む)に呼ぶ。
 *
 * 設定が OFF・通知の許可がない・有効な目標が読めない場合は、達成・未達成の通知をすべて取り消す
 * (requirements 11「設定: OFF にすると両方の通知の予約を消す」「通知の許可がない場合は送れない」)。
 */
import {
  addDays,
  buildAchievementStreakNotification,
  buildMissedStudyNotification,
  calculateAchievementNotificationTime,
  calculateMissedNotificationTime,
  calculateStreakDays,
  diffDays,
  shouldSendAchievementStreakNotification,
  toJstDateKey,
} from '@shared/index';

import { fetchAchievementNoticeEnabled } from './achievementNoticeRepository';
import { fetchAchievementNotificationData } from './achievementNotificationDataRepository';
import {
  cancelAchievementStreakNotification,
  cancelAllAchievementAndMissedNotifications,
  cancelMissedStudyNotification,
  MISSED_NOTIFICATION_HORIZON_DAYS,
  scheduleAchievementStreakNotification,
  scheduleMissedStudyNotification,
} from './achievementNotificationScheduler';
import { isNotificationPermissionGranted } from './studyCheckNotifications';

export { cancelAllAchievementAndMissedNotifications } from './achievementNotificationScheduler';

export type SyncAchievementNotificationsInput = {
  /** 対象の uid(fetchAchievementNoticeEnabled は現在ログイン中の uid を使うため、呼び出し側で一致を保証する) */
  uid: string;
  /** 現在時刻(epoch ミリ秒) */
  now: number;
  /**
   * 計測中のセッションを始める時点までの、今日(日本時間)の勉強時間の合計(分)。
   * 計測していないときは、今の実際の合計を渡す
   */
  todaySoFarMinutes: number;
  /** 計測中のセッションの開始時刻(epoch ミリ秒)。計測していないときは null */
  activeSessionStartAt: number | null;
};

/**
 * 達成・未達成の通知を、今の状態(設定・許可・目標・判定結果・計測中かどうか)に合わせて予約し直す。
 * 予約・取り消しは識別子ごとに行うため、呼び出すたびに今の状態がそのまま反映される
 * (前回の予約を覚えておく必要はない)
 */
export async function syncAchievementNotifications(input: SyncAchievementNotificationsInput): Promise<void> {
  const enabled = await fetchAchievementNoticeEnabled();
  const granted = enabled && (await isNotificationPermissionGranted());
  if (!enabled || !granted) {
    await cancelAllAchievementAndMissedNotifications();
    return;
  }

  const data = await fetchAchievementNotificationData(input.uid);
  if (!data) {
    await cancelAllAchievementAndMissedNotifications();
    return;
  }
  const { goal, dailyResults } = data;
  const today = toJstDateKey(input.now);

  // 達成の通知: 計測中で、今日のうちに最低勉強時間に届く見込みのときだけ、その時刻に予約する。
  // 届いたときの「連続の日数」が5の倍数の日だけ送る(requirements 11)
  const achievementTime = input.activeSessionStartAt !== null
    ? calculateAchievementNotificationTime({
      sessionStartAt: input.activeSessionStartAt,
      todaySoFarMinutes: input.todaySoFarMinutes,
      minDailyMinutes: goal.minDailyMinutes,
    })
    : null;

  if (achievementTime !== null && diffDays(goal.startDate, today) >= 0) {
    const streakDays = calculateStreakDays({
      goalId: goal.goalId,
      startDate: goal.startDate,
      today,
      dailyResults,
      todayMetMin: true, // achievementTime が非 null なのは「今日のうちに届く」場合のみ
    });
    if (shouldSendAchievementStreakNotification(streakDays)) {
      await scheduleAchievementStreakNotification(achievementTime, buildAchievementStreakNotification(streakDays));
    } else {
      await cancelAchievementStreakNotification();
    }
  } else {
    await cancelAchievementStreakNotification();
  }

  // 未達成の通知: 今日を含め MISSED_NOTIFICATION_HORIZON_DAYS 日分を予約し直す。
  // 範囲外(開始日より前・試験日以降)・すでに届いた日は calculateMissedNotificationTime が null を
  // 返すため、その日の予約は取り消す(前回までの予約が残らないようにする)
  const alreadyMetToday = input.todaySoFarMinutes >= goal.minDailyMinutes;
  for (let offset = 0; offset < MISSED_NOTIFICATION_HORIZON_DAYS; offset += 1) {
    const date = addDays(today, offset);
    const missedAt = calculateMissedNotificationTime({
      date,
      startDate: goal.startDate,
      examDate: goal.examDate,
      minDailyMinutes: goal.minDailyMinutes,
      now: input.now,
      alreadyMet: offset === 0 ? alreadyMetToday : false,
      achievementTime: offset === 0 ? achievementTime : null,
    });
    if (missedAt !== null) {
      await scheduleMissedStudyNotification(date, missedAt, buildMissedStudyNotification(goal.minDailyMinutes));
    } else {
      await cancelMissedStudyNotification(date);
    }
  }
}
