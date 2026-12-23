import XCTest
@testable import GokakuSharedCore

/// StudySyncAchievementNotificationState の todayIsRestDay(9-3h・9-3i。requirements 11
/// 「9-3 の詳しい仕様」616行)の読み書きの XCTest。
/// - JS から受け取る辞書(init?(dictionary:))は todayIsRestDay を必須のキーとして読む
/// - App Group に保存済みの JSON(JSONDecoder)は、1.0.2 以前のアプリが書いた・todayIsRestDay が
///   無い値も false として読めることを確かめる(キーの有無だけが違いで、他のキーは必須のまま)
final class StudySyncAchievementNotificationStateTests: XCTestCase {
    private func sampleDictionary(todayIsRestDay: Any? = false) -> [String: Any] {
        var dictionary: [String: Any] = [
            "todaySoFarMinutes": 30.0,
            "minDailyMinutes": 120.0,
            "streakDaysExcludingToday": 4.0,
            "noticeEnabled": true,
            "notificationPermissionGranted": true,
            "startDate": "2026-12-01",
            "examDate": "2027-02-01",
            "writtenForDate": "2026-12-17",
        ]
        if let todayIsRestDay {
            dictionary["todayIsRestDay"] = todayIsRestDay
        }
        return dictionary
    }

    // MARK: - init?(dictionary:)

    func test_dictionary_todayIsRestDayがtrueなら読める() {
        let state = StudySyncAchievementNotificationState(dictionary: sampleDictionary(todayIsRestDay: true))
        XCTAssertEqual(state?.todayIsRestDay, true)
    }

    func test_dictionary_todayIsRestDayがfalseなら読める() {
        let state = StudySyncAchievementNotificationState(dictionary: sampleDictionary(todayIsRestDay: false))
        XCTAssertEqual(state?.todayIsRestDay, false)
    }

    func test_dictionary_todayIsRestDayが無ければnil() {
        let state = StudySyncAchievementNotificationState(dictionary: sampleDictionary(todayIsRestDay: nil))
        XCTAssertNil(state, "JS が常に書くキーなので、無ければ不正な辞書として扱う")
    }

    func test_dictionary_todayIsRestDayがBool以外ならnil() {
        let state = StudySyncAchievementNotificationState(dictionary: sampleDictionary(todayIsRestDay: "true"))
        XCTAssertNil(state)
    }

    // MARK: - JSONDecoder(App Group に保存済みの JSON の読み込み)

    private func jsonWithoutTodayIsRestDay() -> Data {
        // 1.0.2 以前のアプリが書いた値(todayIsRestDay キーが無い)を再現する
        let json = """
        {
            "todaySoFarMinutes": 30,
            "minDailyMinutes": 120,
            "streakDaysExcludingToday": 4,
            "noticeEnabled": true,
            "notificationPermissionGranted": true,
            "startDate": "2026-12-01",
            "examDate": "2027-02-01",
            "writtenForDate": "2026-12-17"
        }
        """
        return Data(json.utf8)
    }

    func test_decode_todayIsRestDayキーが無い古い値はfalseとして読める() throws {
        let state = try JSONDecoder().decode(
            StudySyncAchievementNotificationState.self, from: jsonWithoutTodayIsRestDay()
        )
        XCTAssertEqual(state.todayIsRestDay, false)
        XCTAssertEqual(state.writtenForDate, "2026-12-17")
    }

    func test_decode_todayIsRestDayキーがある値はその値を読む() throws {
        let state = StudySyncAchievementNotificationState(
            todaySoFarMinutes: 30, minDailyMinutes: 120, streakDaysExcludingToday: 4,
            noticeEnabled: true, notificationPermissionGranted: true,
            startDate: "2026-12-01", examDate: "2027-02-01", writtenForDate: "2026-12-17",
            todayIsRestDay: true
        )
        let data = try JSONEncoder().encode(state)
        let decoded = try JSONDecoder().decode(StudySyncAchievementNotificationState.self, from: data)
        XCTAssertEqual(decoded, state)
        XCTAssertEqual(decoded.todayIsRestDay, true)
    }

    func test_decode_todaySoFarMinutesなど他のキーが無ければ今まで通り失敗する() {
        // todayIsRestDay だけが特別扱い(無ければ false)であり、他の必須のキーは今まで通り
        let json = """
        {
            "minDailyMinutes": 120,
            "streakDaysExcludingToday": 4,
            "noticeEnabled": true,
            "notificationPermissionGranted": true,
            "startDate": "2026-12-01",
            "examDate": "2027-02-01",
            "writtenForDate": "2026-12-17"
        }
        """
        XCTAssertThrowsError(
            try JSONDecoder().decode(StudySyncAchievementNotificationState.self, from: Data(json.utf8))
        )
    }
}
