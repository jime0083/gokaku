/**
 * 達成・未達成の通知の予約・取り消し(expo-notifications のラッパー。9-1c。
 * requirements 11「9-1 の詳しい仕様」)。shared/achievementNotification.ts の計算結果を使って
 * 実際の予約・取り消しだけを行う(計算そのものは含めない。achievementNotificationSync.ts が呼ぶ)。
 * studyCheckNotifications.ts と同じ形(同じ識別子で scheduleNotificationAsync を呼ぶと、
 * 先に予約していたものは置き換わる)。
 *
 * 識別子は「勉強中?」の通知(STUDY_CHECK_NOTIFICATION_IDENTIFIER)と取り合わない固定の文字列にする。
 *
 * 未達成の通知は日付ごとに1件(識別子に日付を含む)。何日分を予約するか
 * (MISSED_NOTIFICATION_HORIZON_DAYS)は、iOS(UNUserNotificationCenter)がアプリごとに同時に
 * 予約できるローカル通知を最大 64 件までに制限しているという、広く知られた制約をもとに決めた
 * (この実装中は Apple 公式ドキュメントへの接続確認ができなかったため、数値は一般に知られている
 * 情報に基づく。レビュー時に最新のドキュメントでの再確認を推奨する)。
 * 達成の通知(最大1件)・「勉強中?」の通知(最大1件)と合わせても、30件なら十分な余裕がある
 */
import * as Notifications from 'expo-notifications';

import type { DateKey, NotificationContent } from '@shared/index';

import { clearAchievementNotificationNativeState } from './achievementNotificationNativeState';

/** 達成の通知の識別子(計測中、常に0または1件だけ予約する) */
export const ACHIEVEMENT_NOTIFICATION_IDENTIFIER = 'achievement-streak-notification';

/** 未達成の通知を予約する日数(今日を含む)。上のファイル冒頭コメントの根拠で決めた値 */
export const MISSED_NOTIFICATION_HORIZON_DAYS = 30;

const MISSED_NOTIFICATION_IDENTIFIER_PREFIX = 'missed-study-notification-';

/** 未達成の通知の識別子(日付ごとに1件) */
export function missedNotificationIdentifier(date: DateKey): string {
  return `${MISSED_NOTIFICATION_IDENTIFIER_PREFIX}${date}`;
}

function toContent(content: NotificationContent): Notifications.NotificationContentInput {
  return { title: content.title, body: content.body };
}

/** 達成の通知を atMs(epoch ミリ秒)に予約する(既存の予約があれば置き換える) */
export async function scheduleAchievementStreakNotification(
  atMs: number,
  content: NotificationContent,
): Promise<void> {
  await Notifications.scheduleNotificationAsync({
    identifier: ACHIEVEMENT_NOTIFICATION_IDENTIFIER,
    content: toContent(content),
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: atMs },
  });
}

/** 予約中の達成の通知を取り消す(予約がなくても安全に呼べる) */
export async function cancelAchievementStreakNotification(): Promise<void> {
  await Notifications.cancelScheduledNotificationAsync(ACHIEVEMENT_NOTIFICATION_IDENTIFIER);
}

/** date の未達成の通知を atMs(epoch ミリ秒)に予約する(既存の予約があれば置き換える) */
export async function scheduleMissedStudyNotification(
  date: DateKey,
  atMs: number,
  content: NotificationContent,
): Promise<void> {
  await Notifications.scheduleNotificationAsync({
    identifier: missedNotificationIdentifier(date),
    content: toContent(content),
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: atMs },
  });
}

/** date の未達成の通知を取り消す(予約がなくても安全に呼べる) */
export async function cancelMissedStudyNotification(date: DateKey): Promise<void> {
  await Notifications.cancelScheduledNotificationAsync(missedNotificationIdentifier(date));
}

/**
 * identifier が達成の通知・未達成の通知のどちらかか(studyCheckNotifications.ts の
 * setNotificationHandler が、前面表示するかどうかをこの識別子で分けるために使う。
 * requirements 11「9-1 の詳しい仕様」アプリを開いているとき、2026-12-16 ユーザー決定)
 */
export function isAchievementOrMissedNotificationIdentifier(identifier: string): boolean {
  return (
    identifier === ACHIEVEMENT_NOTIFICATION_IDENTIFIER ||
    identifier.startsWith(MISSED_NOTIFICATION_IDENTIFIER_PREFIX)
  );
}

/**
 * 達成・未達成の通知を予約しているものをすべて取り消す(設定 OFF・通知の許可がない・ログアウト・
 * アカウント削除・目標の変更。requirements 11「9-1 の詳しい仕様」)。
 * 予約済みの一覧(getAllScheduledNotificationsAsync)を識別子で絞り込むため、
 * どの日付を予約していたかを呼び出し側が覚えていなくても確実に消せる。
 *
 * 9-1d: ロック画面コントロールから予約するために App Group に書いた値
 * (achievementNotificationNativeState.ts)も、この関数が呼ばれる条件すべて(設定 OFF・許可なし・
 * 有効な目標なし・ログアウト・アカウント削除・目標の変更)で一緒に消す
 * (「既存の App Group の消去の流れに合わせる」)
 */
export async function cancelAllAchievementAndMissedNotifications(): Promise<void> {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  const targets = scheduled
    .map((request) => request.identifier)
    .filter((identifier) => isAchievementOrMissedNotificationIdentifier(identifier));
  await Promise.all(targets.map((identifier) => Notifications.cancelScheduledNotificationAsync(identifier)));
  clearAchievementNotificationNativeState();
}
