import XCTest
@testable import GokakuSharedCore

/// StudySyncCheckNotification の本番の間隔(3-14)の XCTest。
///
/// ロック画面から計測を始めたときに予約する「勉強中？」通知の間隔
/// (StudySyncCheckNotification.productionIntervalSeconds)が、アプリ側
/// (shared/studyCheck.ts の STUDY_CHECK_INTERVAL_MS)と同じ120分であることを確かめる。
/// shared 側とのミリ秒/秒の突き合わせは tests/lint/studyCheckIntervalCrosscheck.test.ts(Jest)で行う
final class StudySyncCheckNotificationTests: XCTestCase {
    func test_本番の間隔は120分() {
        XCTAssertEqual(StudySyncCheckNotification.productionIntervalSeconds, 120 * 60)
    }

    func test_通知の識別子とカテゴリはJS側と同じ固定値() {
        XCTAssertEqual(StudySyncCheckNotification.notificationIdentifier, "study-check-notification")
        XCTAssertEqual(StudySyncCheckNotification.categoryIdentifier, "STUDY_CHECK")
    }
}
