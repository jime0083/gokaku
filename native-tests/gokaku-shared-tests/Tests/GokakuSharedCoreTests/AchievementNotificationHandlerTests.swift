import XCTest
@testable import GokakuSharedCore

/// StudySyncAchievementNotificationHandler(9-1d。requirements 11「9-1 の詳しい仕様」)の XCTest。
/// レビュー差し戻し(App Group の値に書いた日(writtenForDate)が無く、古い日の値を今日のものとして
/// 誤って使っていた)の修正を確かめる: readState・writeState・schedule*・cancel* をすべて
/// クロージャで差し替え、本物の App Group・通知センターには一切触れない。
final class AchievementNotificationHandlerTests: XCTestCase {
    /// 日本時間の ISO (+09:00) を epoch ミリ秒に(AchievementNotificationCoreTests と同じ)
    private func jst(_ iso: String) -> Double {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.dateFormat = "yyyy-MM-dd'T'HH:mm:ssxxxxx"
        guard let date = formatter.date(from: "\(iso)+09:00") else {
            XCTFail("invalid iso: \(iso)")
            return 0
        }
        return date.timeIntervalSince1970 * 1000
    }

    private func date(_ iso: String) -> Date {
        Date(timeIntervalSince1970: jst(iso) / 1000)
    }

    private func sampleState(
        todaySoFarMinutes: Int = 30,
        minDailyMinutes: Int = 120,
        streakDaysExcludingToday: Int = 4,
        writtenForDate: String = "2026-12-17",
        todayIsRestDay: Bool = false
    ) -> StudySyncAchievementNotificationState {
        StudySyncAchievementNotificationState(
            todaySoFarMinutes: todaySoFarMinutes,
            minDailyMinutes: minDailyMinutes,
            streakDaysExcludingToday: streakDaysExcludingToday,
            noticeEnabled: true,
            notificationPermissionGranted: true,
            startDate: "2026-12-01",
            examDate: "2027-02-01",
            writtenForDate: writtenForDate,
            todayIsRestDay: todayIsRestDay
        )
    }

    // MARK: - handleMeasurementStart

    func test_start_writtenForDateが今日と違えば何も予約も取り消しもしない() async {
        // 12-15 に書かれた値のまま、12-17 にロック画面から開始(レビュー差し戻しの再現例)
        var scheduleCalled = false
        var cancelAchievementCalled = false
        var cancelMissedCalled = false
        let state = sampleState(todaySoFarMinutes: 90, minDailyMinutes: 120, streakDaysExcludingToday: 4, writtenForDate: "2026-12-15")

        await StudySyncAchievementNotificationHandler.handleMeasurementStart(
            startedAt: date("2026-12-17T08:00:00"),
            readState: { state },
            scheduleAchievement: { _, _, _ in scheduleCalled = true },
            cancelAchievement: { cancelAchievementCalled = true },
            cancelMissed: { _ in cancelMissedCalled = true }
        )

        XCTAssertFalse(scheduleCalled)
        XCTAssertFalse(cancelAchievementCalled)
        XCTAssertFalse(cancelMissedCalled)
    }

    func test_start_writtenForDateが今日と同じなら5の倍数の連続日数で達成を予約し今日の未達成を取り消す() async {
        // today を除く連続4日 + 今日届けば5日目。0分から120分の最低勉強時間、8:00開始 → 10:00に届く
        var scheduledAtMs: Double?
        var scheduledNowMs: Double?
        var scheduledStreak: Int?
        var cancelMissedDate: String?
        let state = sampleState(todaySoFarMinutes: 0, minDailyMinutes: 120, streakDaysExcludingToday: 4, writtenForDate: "2026-12-17")

        await StudySyncAchievementNotificationHandler.handleMeasurementStart(
            startedAt: date("2026-12-17T08:00:00"),
            readState: { state },
            scheduleAchievement: { atMs, nowMs, streak in
                scheduledAtMs = atMs
                scheduledNowMs = nowMs
                scheduledStreak = streak
            },
            cancelAchievement: { XCTFail("cancelAchievement は呼ばれない想定") },
            cancelMissed: { cancelMissedDate = $0 }
        )

        XCTAssertEqual(scheduledAtMs, jst("2026-12-17T10:00:00"))
        XCTAssertEqual(scheduledNowMs, jst("2026-12-17T08:00:00"))
        XCTAssertEqual(scheduledStreak, 5)
        // 届く時刻(10:00)は今日の未達成の固定時刻(23:00-120分=21:00)より前なので取り消す
        XCTAssertEqual(cancelMissedDate, "2026-12-17")
    }

    func test_start_writtenForDateが今日と同じでも連続日数が5の倍数でなければ達成を取り消すだけ() async {
        var cancelAchievementCalled = false
        var scheduleCalled = false
        let state = sampleState(todaySoFarMinutes: 0, minDailyMinutes: 120, streakDaysExcludingToday: 3, writtenForDate: "2026-12-17")

        await StudySyncAchievementNotificationHandler.handleMeasurementStart(
            startedAt: date("2026-12-17T08:00:00"),
            readState: { state },
            scheduleAchievement: { _, _, _ in scheduleCalled = true },
            cancelAchievement: { cancelAchievementCalled = true },
            cancelMissed: { _ in }
        )

        XCTAssertTrue(cancelAchievementCalled)
        XCTAssertFalse(scheduleCalled)
    }

    func test_start_すでに今日の最低勉強時間に届いていれば達成を取り消すだけで未達成には触れない() async {
        var cancelAchievementCalled = false
        var cancelMissedCalled = false
        let state = sampleState(todaySoFarMinutes: 120, minDailyMinutes: 120, writtenForDate: "2026-12-17")

        await StudySyncAchievementNotificationHandler.handleMeasurementStart(
            startedAt: date("2026-12-17T08:00:00"),
            readState: { state },
            scheduleAchievement: { _, _, _ in XCTFail("scheduleAchievement は呼ばれない想定") },
            cancelAchievement: { cancelAchievementCalled = true },
            cancelMissed: { _ in cancelMissedCalled = true }
        )

        XCTAssertTrue(cancelAchievementCalled)
        XCTAssertFalse(cancelMissedCalled)
    }

    func test_start_設定OFFなら何もしない() async {
        var called = false
        let state = StudySyncAchievementNotificationState(
            todaySoFarMinutes: 0, minDailyMinutes: 120, streakDaysExcludingToday: 4,
            noticeEnabled: false, notificationPermissionGranted: true,
            startDate: "2026-12-01", examDate: "2027-02-01", writtenForDate: "2026-12-17",
            todayIsRestDay: false
        )
        await StudySyncAchievementNotificationHandler.handleMeasurementStart(
            startedAt: date("2026-12-17T08:00:00"),
            readState: { state },
            scheduleAchievement: { _, _, _ in called = true },
            cancelAchievement: { called = true },
            cancelMissed: { _ in called = true }
        )
        XCTAssertFalse(called)
    }

    // MARK: - handleMeasurementStart: 9-3i(休みの日)

    func test_start_todayIsRestDayがtrueなら達成も未達成も予約せず取り消す() async {
        var scheduleCalled = false
        var cancelAchievementCalled = false
        var cancelMissedDate: String?
        // 最低勉強時間にまだ届いておらず、連続日数も5の倍数になる値(休みでなければ両方予約される条件)
        let state = sampleState(
            todaySoFarMinutes: 0, minDailyMinutes: 120, streakDaysExcludingToday: 4,
            writtenForDate: "2026-12-17", todayIsRestDay: true
        )

        await StudySyncAchievementNotificationHandler.handleMeasurementStart(
            startedAt: date("2026-12-17T08:00:00"),
            readState: { state },
            scheduleAchievement: { _, _, _ in scheduleCalled = true },
            cancelAchievement: { cancelAchievementCalled = true },
            cancelMissed: { cancelMissedDate = $0 }
        )

        XCTAssertFalse(scheduleCalled)
        XCTAssertTrue(cancelAchievementCalled)
        XCTAssertEqual(cancelMissedDate, "2026-12-17")
    }

    func test_start_todayIsRestDayがtrueでもwrittenForDateが今日でなければ何もしない() async {
        // 古い値の判定(writtenForDate 不一致)が todayIsRestDay より先に効く
        var called = false
        let state = sampleState(writtenForDate: "2026-12-15", todayIsRestDay: true)

        await StudySyncAchievementNotificationHandler.handleMeasurementStart(
            startedAt: date("2026-12-17T08:00:00"),
            readState: { state },
            scheduleAchievement: { _, _, _ in called = true },
            cancelAchievement: { called = true },
            cancelMissed: { _ in called = true }
        )

        XCTAssertFalse(called)
    }

    // MARK: - handleMeasurementStart: 日本時間0:00の前後の境目

    func test_start_開始時刻が日付をまたぐ直前直後でwrittenForDateとの一致判定が正しい() async {
        // writtenForDate は 12-17。開始が 12-17 23:59:59(日付をまたぐ直前)なら一致 → 予約処理が走る
        var cancelAchievementCalledBefore = false
        let stateBefore = sampleState(todaySoFarMinutes: 200, minDailyMinutes: 120, writtenForDate: "2026-12-17")
        await StudySyncAchievementNotificationHandler.handleMeasurementStart(
            startedAt: date("2026-12-17T23:59:59"),
            readState: { stateBefore },
            scheduleAchievement: { _, _, _ in },
            cancelAchievement: { cancelAchievementCalledBefore = true },
            cancelMissed: { _ in }
        )
        XCTAssertTrue(cancelAchievementCalledBefore, "同じ日(今日=12-17)の扱いになるため、すでに届いている判定(cancelAchievement)まで進む")

        // 開始が 12-18 00:00:00(日付をまたいだ直後)なら writtenForDate(12-17) と不一致 → 何もしない
        var calledAfter = false
        let stateAfter = sampleState(todaySoFarMinutes: 200, minDailyMinutes: 120, writtenForDate: "2026-12-17")
        await StudySyncAchievementNotificationHandler.handleMeasurementStart(
            startedAt: date("2026-12-18T00:00:00"),
            readState: { stateAfter },
            scheduleAchievement: { _, _, _ in calledAfter = true },
            cancelAchievement: { calledAfter = true },
            cancelMissed: { _ in calledAfter = true }
        )
        XCTAssertFalse(calledAfter, "日付をまたいだ直後は writtenForDate と一致しないため、何もしない")
    }

    // MARK: - handleMeasurementStop

    func test_stop_達成の通知は常に取り消す() async {
        var cancelAchievementCalled = false
        await StudySyncAchievementNotificationHandler.handleMeasurementStop(
            uid: "uid-1",
            sessionStartAt: date("2026-12-17T08:00:00"),
            stoppedAt: date("2026-12-17T08:30:00"),
            readState: { nil },
            writeState: { _, _ in },
            cancelAchievement: { cancelAchievementCalled = true },
            scheduleMissed: { _, _, _, _ in }
        )
        XCTAssertTrue(cancelAchievementCalled)
    }

    func test_stop_writtenForDateが今日と違えば書き戻し_未達成の取り消し_予約し直しのどれも行わない() async {
        var writeCalled = false
        var scheduleMissedCalled = false
        let state = sampleState(todaySoFarMinutes: 90, minDailyMinutes: 120, writtenForDate: "2026-12-15")

        await StudySyncAchievementNotificationHandler.handleMeasurementStop(
            uid: "uid-1",
            sessionStartAt: date("2026-12-17T08:00:00"),
            stoppedAt: date("2026-12-17T08:30:00"),
            readState: { state },
            writeState: { _, _ in writeCalled = true },
            cancelAchievement: { },
            scheduleMissed: { _, _, _, _ in scheduleMissedCalled = true }
        )

        XCTAssertFalse(writeCalled)
        XCTAssertFalse(scheduleMissedCalled)
    }

    func test_stop_同じ日なら計測した分をtodaySoFarMinutesに足して書き戻す() async {
        // 8:00〜8:30の30分を、すでにあった90分に足して120分にする
        var writtenState: StudySyncAchievementNotificationState?
        var writtenUid: String?
        let state = sampleState(todaySoFarMinutes: 90, minDailyMinutes: 120, writtenForDate: "2026-12-17")

        await StudySyncAchievementNotificationHandler.handleMeasurementStop(
            uid: "uid-1",
            sessionStartAt: date("2026-12-17T08:00:00"),
            stoppedAt: date("2026-12-17T08:30:00"),
            readState: { state },
            writeState: { newState, uid in
                writtenState = newState
                writtenUid = uid
            },
            cancelAchievement: { },
            scheduleMissed: { _, _, _, _ in }
        )

        XCTAssertEqual(writtenState?.todaySoFarMinutes, 120)
        XCTAssertEqual(writtenState?.minDailyMinutes, 120)
        XCTAssertEqual(writtenState?.streakDaysExcludingToday, state.streakDaysExcludingToday)
        XCTAssertEqual(writtenState?.writtenForDate, "2026-12-17")
        XCTAssertEqual(writtenUid, "uid-1")
    }

    func test_stop_書き戻した合計がまだ最低勉強時間未満なら今日の未達成を予約し直す() async {
        var scheduledDate: String?
        var scheduledAtMs: Double?
        var scheduledMinDaily: Int?
        let state = sampleState(todaySoFarMinutes: 30, minDailyMinutes: 120, writtenForDate: "2026-12-17")

        await StudySyncAchievementNotificationHandler.handleMeasurementStop(
            uid: "uid-1",
            sessionStartAt: date("2026-12-17T08:00:00"),
            stoppedAt: date("2026-12-17T08:30:00"),
            readState: { state },
            writeState: { _, _ in },
            cancelAchievement: { },
            scheduleMissed: { date, atMs, nowMs, minDaily in
                scheduledDate = date
                scheduledAtMs = atMs
                scheduledMinDaily = minDaily
                _ = nowMs
            }
        )

        // 30+30=60分、まだ120分に届いていない → 23:00-120分=21:00に予約し直す
        XCTAssertEqual(scheduledDate, "2026-12-17")
        XCTAssertEqual(scheduledAtMs, jst("2026-12-17T21:00:00"))
        XCTAssertEqual(scheduledMinDaily, 120)
    }

    func test_stop_書き戻した合計が最低勉強時間に届けば今日の未達成を予約し直さない() async {
        var scheduleMissedCalled = false
        let state = sampleState(todaySoFarMinutes: 90, minDailyMinutes: 120, writtenForDate: "2026-12-17")

        await StudySyncAchievementNotificationHandler.handleMeasurementStop(
            uid: "uid-1",
            sessionStartAt: date("2026-12-17T08:00:00"),
            stoppedAt: date("2026-12-17T08:30:00"),
            readState: { state },
            writeState: { _, _ in },
            cancelAchievement: { },
            scheduleMissed: { _, _, _, _ in scheduleMissedCalled = true }
        )

        XCTAssertFalse(scheduleMissedCalled)
    }

    // MARK: - handleMeasurementStop: 9-3i(休みの日)

    func test_stop_todayIsRestDayがtrueなら未達成も取り消し書き戻し_予約し直しをしない() async {
        var cancelAchievementCalled = false
        var cancelMissedDate: String?
        var writeCalled = false
        var scheduleMissedCalled = false
        // まだ最低勉強時間未満(休みでなければ未達成を予約し直す条件)
        let state = sampleState(
            todaySoFarMinutes: 30, minDailyMinutes: 120, writtenForDate: "2026-12-17", todayIsRestDay: true
        )

        await StudySyncAchievementNotificationHandler.handleMeasurementStop(
            uid: "uid-1",
            sessionStartAt: date("2026-12-17T08:00:00"),
            stoppedAt: date("2026-12-17T08:30:00"),
            readState: { state },
            writeState: { _, _ in writeCalled = true },
            cancelAchievement: { cancelAchievementCalled = true },
            cancelMissed: { cancelMissedDate = $0 },
            scheduleMissed: { _, _, _, _ in scheduleMissedCalled = true }
        )

        XCTAssertTrue(cancelAchievementCalled, "達成の通知は休みの日でも常に取り消す")
        XCTAssertEqual(cancelMissedDate, "2026-12-17")
        XCTAssertFalse(writeCalled)
        XCTAssertFalse(scheduleMissedCalled)
    }

    func test_stop_todayIsRestDayがtrueでもwrittenForDateが今日でなければ未達成を取り消さない() async {
        // 古い値の判定(writtenForDate 不一致)が todayIsRestDay より先に効く
        var cancelMissedCalled = false
        var writeCalled = false
        let state = sampleState(writtenForDate: "2026-12-15", todayIsRestDay: true)

        await StudySyncAchievementNotificationHandler.handleMeasurementStop(
            uid: "uid-1",
            sessionStartAt: date("2026-12-17T08:00:00"),
            stoppedAt: date("2026-12-17T08:30:00"),
            readState: { state },
            writeState: { _, _ in writeCalled = true },
            cancelAchievement: { },
            cancelMissed: { _ in cancelMissedCalled = true },
            scheduleMissed: { _, _, _, _ in }
        )

        XCTAssertFalse(cancelMissedCalled)
        XCTAssertFalse(writeCalled)
    }

    // MARK: - handleMeasurementStop: 日本時間0:00の前後の境目

    func test_stop_停止時刻が日付をまたいだ直後ならwrittenForDateと不一致で書き戻さない() async {
        // writtenForDate は 12-17(開始時にアプリが書いた日)。日をまたいでロック画面で止めた場合、
        // stoppedAt から計算する「今日」は 12-18 になり、writtenForDate(12-17)と不一致 → 書き戻さない
        var writeCalled = false
        let state = sampleState(todaySoFarMinutes: 200, minDailyMinutes: 120, writtenForDate: "2026-12-17")

        await StudySyncAchievementNotificationHandler.handleMeasurementStop(
            uid: "uid-1",
            sessionStartAt: date("2026-12-17T23:50:00"),
            stoppedAt: date("2026-12-18T00:00:00"),
            readState: { state },
            writeState: { _, _ in writeCalled = true },
            cancelAchievement: { },
            scheduleMissed: { _, _, _, _ in }
        )

        XCTAssertFalse(writeCalled)
    }
}
