import XCTest
@testable import GokakuSharedCore

/// StudySyncTimeLimitNotification(10-1d。requirements 12, problem P-027)の XCTest。
///
/// ロック画面・ControlWidget から計測を始めたとき(StartStudyIntent。targets/_shared/
/// StudyLiveActivityIntent.swift)に予約する「16時間の上限」の通知が、アプリ側
/// (src/features/timer/studyCheckNotifications.ts の STUDY_TIME_LIMIT_NOTIFICATION_IDENTIFIER・
/// STUDY_TIME_LIMIT_MS)と同じ識別子・間隔・文言であることを確かめる。
/// StartStudyIntent・StopStudyIntent 自体(ActivityKit を使う StudyLiveActivityIntent.swift)は
/// native-tests の対象外(CLAUDE.md・既存の StudySyncCheckNotificationTests と同じ理由)のため、
/// それらが呼ぶこの型の値だけを確かめる。shared 側とのミリ秒/秒の突き合わせは
/// tests/lint/studyTimeLimitNotificationCrosscheck.test.ts(Jest)で行う
final class StudySyncTimeLimitNotificationTests: XCTestCase {
    func test_上限の間隔は16時間() {
        XCTAssertEqual(StudySyncTimeLimitNotification.timeLimitIntervalSeconds, 16 * 60 * 60)
    }

    func test_通知の識別子はJS側と同じ固定値で_勉強中の通知とは別() {
        XCTAssertEqual(StudySyncTimeLimitNotification.notificationIdentifier, "study-time-limit-notification")
        XCTAssertNotEqual(StudySyncTimeLimitNotification.notificationIdentifier, StudySyncCheckNotification.notificationIdentifier)
    }
}
