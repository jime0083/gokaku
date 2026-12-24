/**
 * 計測中の状態(5-3c-3。requirements 3-2「アプリとロック画面の計測の共有」)。
 * App Group に 1 件だけ置く値の形。アプリ・ロック画面(ライブアクティビティ・ロック画面コントロール)の
 * どちらで開始した計測でも同じ形で持ち、どちらからも読み書き・消去できる。
 * startAt・confirmations は epoch ミリ秒(shared/studyCheck.ts の CheckedStudySession と対応する形)
 */
export type ActiveStudySession = {
  sessionId: string;
  uid: string;
  goalId: string;
  /** 計測開始時刻(epoch ミリ秒) */
  startAt: number;
  checkEnabled: boolean;
  /** 「勉強中」と応答した時刻(epoch ミリ秒)の配列。順不同 */
  confirmations: number[];
};

/**
 * ロック画面(ライブアクティビティの停止ボタン。StopStudyIntent)で止めた最後の計測
 * (5-3c-5a。requirements 3-2「ロック画面で止めたあとにアプリを開いたときは…」)。
 * App Group に 1 件だけ置く(上書き)。stopAt は epoch ミリ秒
 */
export type LastLockscreenStop = {
  sessionId: string;
  stopAt: number;
};

/**
 * 達成・未達成の通知をロック画面コントロールから予約するために必要な値(9-1d。requirements 11
 * 「9-1 の詳しい仕様」)。アプリが開始・停止・アプリを開いたとき・設定や最低勉強時間を変えたときに
 * App Group に 1 件だけ置く(上書き)。Swift 側(targets/_shared/StudySyncCore.swift の
 * AchievementNotificationCore)の計算が shared/achievementNotification.ts と同じ結果になるように使う
 */
export type AchievementNotificationSharedState = {
  /** 計測を始める時点までの、今日(日本時間)の勉強時間の合計(分) */
  todaySoFarMinutes: number;
  /** 1日の最低勉強時間(分) */
  minDailyMinutes: number;
  /** 今日を除く、それまでの連続の日数(今日に届けば +1 した値が「連続の日数」になる) */
  streakDaysExcludingToday: number;
  /** 「達成・未達成のお知らせ」設定(users/{uid}.achievementNoticeEnabled) */
  noticeEnabled: boolean;
  /** 通知の許可があるか */
  notificationPermissionGranted: boolean;
  /** 判定する日の範囲(目標の開始日。'YYYY-MM-DD') */
  startDate: string;
  /** 判定する日の範囲(試験日。この日は判定しない。'YYYY-MM-DD') */
  examDate: string;
  /**
   * この値を書いた時点の日本時間の日付キー('YYYY-MM-DD')。todaySoFarMinutes・
   * streakDaysExcludingToday がどの日のものかを表す(レビュー差し戻し: 9-1d)。
   * Swift 側(StudySyncAchievementNotificationHandler)は、この値が「今日」と一致するときだけ使う
   */
  writtenForDate: string;
  /**
   * writtenForDate の日(今日)が休みの曜日(restSchedule)か(9-3h。requirements 11「9-3 の詳しい仕様」)。
   * Swift 側で読む・使うのは 9-3i(このキーが増えても、今の Swift の辞書からの読み取りは既知のキーだけを
   * 見るため壊れない)
   */
  todayIsRestDay: boolean;
};

/** 永続native block。operationIdは同じ処理の再開時も保持するUUID。 */
export type AccountOperationBlock = {
  version: 1;
  uid: string;
  action: 'logout' | 'delete';
  operationId: string;
};

/**
 * Swift 側の送信待ちキュー(targets/_shared/StudySyncCore.swift の StudySyncQueue)にある1件
 * (10-2b。requirements 12「送れなかった計測の操作の溜め場所の一本化」案C。
 * docs/design/10-2-pending-queue.md 4章)。getPendingStudyEvents が返す読み出し専用の形で、
 * 送信・削除は行わない。JS 側の PendingStudyEvent(src/features/timer/studyEventQueue.ts)と違い、
 * goalId を持つ(StudySyncEvent は操作の時点の goalId をキューに積む時点で埋め込んでいるため)
 */
export type PendingNativeStudyEvent = {
  sessionId: string;
  goalId: string;
  action: 'start' | 'stop' | 'confirm';
  /** 端末時刻(epoch ミリ秒) */
  clientTimeMs: number;
  idempotencyKey: string;
  /** action が 'start' のときだけ値を持つ */
  checkEnabled?: boolean;
};

/** 専用lease内で検査したnative状態。pendingRecordsは対象UIDだけ。 */
export type AccountOperationInspection = {
  measuring: boolean;
  ownership: 'known' | 'unknown';
  pendingRecords: boolean;
};
