/**
 * 達成・未達成の通知をロック画面コントロールから予約するために必要な値(9-1d。requirements 11
 * 「9-1 の詳しい仕様」)を App Group に書く・消す薄いラッパー(lockscreenSync.ts と同じ形)。
 * achievementNotificationSync.ts(syncAchievementNotifications)が、開始・停止・アプリを開いたとき・
 * 設定や最低勉強時間を変えたときに呼ぶ。消すのは achievementNotificationScheduler.ts の
 * cancelAllAchievementAndMissedNotifications(設定 OFF・通知の許可なし・有効な目標なし・
 * ログアウト・アカウント削除・目標の変更のすべてで呼ばれる)。
 *
 * modules/study-sync/src/StudySyncModule は import すると requireNativeModule が即座に実行されるため
 * (lockscreenSync.ts と同じ理由)、実際に呼ぶ関数の中でだけ require する。StudySync の呼び出しが
 * 失敗(例外)しても、アプリの達成・未達成の通知の予約(achievementNotificationScheduler.ts。
 * expo-notifications 側)は止めない
 */
// 型だけの import(値は参照しない)なので requireNativeModule は走らない
import type { AchievementNotificationSharedState } from '../../../modules/study-sync/src/StudySync.types';

type AchievementNotificationNativeBridge = {
  setAchievementNotificationState(uid: string, state: AchievementNotificationSharedState): boolean;
  clearAchievementNotificationState(): void;
};

/** require に失敗(ネイティブモジュール未登録。Jest 環境を含む)した場合は null を返す */
function getStudySync(): AchievementNotificationNativeBridge | null {
  try {
    return (
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('../../../modules/study-sync/src/StudySyncModule') as
        { default: AchievementNotificationNativeBridge }
    ).default;
  } catch {
    return null;
  }
}

/**
 * 達成・未達成の通知をロック画面コントロールから予約するために必要な値を App Group に書く
 * (1件だけ。上書き)。StudySync の呼び出しが例外を投げても無視する
 */
export function writeAchievementNotificationNativeState(
  uid: string,
  state: AchievementNotificationSharedState,
): void {
  try {
    getStudySync()?.setAchievementNotificationState(uid, state);
  } catch {
    // 無視する(lockscreenSync.ts と同じ: native 呼び出し失敗でアプリの動きは止めない)
  }
}

/** App Group に書いた値を消す(設定 OFF・通知の許可なし・有効な目標なし・ログアウト・アカウント削除・目標の変更) */
export function clearAchievementNotificationNativeState(): void {
  try {
    getStudySync()?.clearAchievementNotificationState();
  } catch {
    // 無視する
  }
}
