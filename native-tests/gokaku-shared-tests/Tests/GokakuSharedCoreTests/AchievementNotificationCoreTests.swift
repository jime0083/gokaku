import XCTest
@testable import GokakuSharedCore

/// AchievementNotificationCore・JstAchievementDate(9-1d)の XCTest。
/// shared/achievementNotification.ts(shared/__tests__/achievementNotification.test.ts。9-1a)と
/// 同じ例で同じ結果になることを確かめる
final class AchievementNotificationCoreTests: XCTestCase {
    /// 日本時間の ISO (+09:00) を epoch ミリ秒に(shared のテストの jst ヘルパーと同じ考え方)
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

    private let minute: Double = 60 * 1000
    private let maxDailyMinutes = 960 // DAILY_MINUTES_RANGE.max(shared/pace.ts)と同じ

    // MARK: - JstAchievementDate

    func test_isValidDateKey_正しい形式と実在する日付だけtrue() {
        XCTAssertTrue(JstAchievementDate.isValidDateKey("2026-10-07"))
        XCTAssertFalse(JstAchievementDate.isValidDateKey("2026-02-30"))
        XCTAssertFalse(JstAchievementDate.isValidDateKey("invalid"))
    }

    func test_dateKey_epochミリ秒から日本時間の日付キーを求める() {
        // 2026-10-07T23:30:00+09:00 は日本時間では10-07のまま
        XCTAssertEqual(JstAchievementDate.dateKey(fromEpochMs: jst("2026-10-07T23:30:00")), "2026-10-07")
        // 翌日の0:00ちょうどは10-08
        XCTAssertEqual(JstAchievementDate.dateKey(fromEpochMs: jst("2026-10-08T00:00:00")), "2026-10-08")
    }

    func test_startOfNextDayMs_翌日0時を返す() {
        XCTAssertEqual(
            JstAchievementDate.startOfNextDayMs("2026-10-07"),
            jst("2026-10-08T00:00:00")
        )
    }

    func test_diffDays_toからfromを引いた日数() {
        XCTAssertEqual(JstAchievementDate.diffDays(from: "2026-10-01", to: "2026-10-07"), 6)
        XCTAssertEqual(JstAchievementDate.diffDays(from: "2026-10-07", to: "2026-10-01"), -6)
        XCTAssertEqual(JstAchievementDate.diffDays(from: "2026-10-07", to: "2026-10-07"), 0)
    }

    // MARK: - calculateAchievementNotificationTime

    func test_achievementTime_開始時刻と今日のそれまでの合計と最低勉強時間から届く時刻を求める() {
        let sessionStartAt = jst("2026-10-07T09:00:00")
        let result = AchievementNotificationCore.calculateAchievementNotificationTime(
            sessionStartAtMs: sessionStartAt, todaySoFarMinutes: 30, minDailyMinutes: 60
        )
        XCTAssertEqual(result, sessionStartAt + 30 * minute)
    }

    func test_achievementTime_すでに届いている場合はnil() {
        XCTAssertNil(AchievementNotificationCore.calculateAchievementNotificationTime(
            sessionStartAtMs: jst("2026-10-07T09:00:00"), todaySoFarMinutes: 60, minDailyMinutes: 60
        ))
        XCTAssertNil(AchievementNotificationCore.calculateAchievementNotificationTime(
            sessionStartAtMs: jst("2026-10-07T09:00:00"), todaySoFarMinutes: 90, minDailyMinutes: 60
        ))
    }

    func test_achievementTime_境界_日本時間の0時をまたぐ場合はnil_またがなければ値() {
        // 23:30開始、残り29分 → 23:59、またがない
        XCTAssertEqual(
            AchievementNotificationCore.calculateAchievementNotificationTime(
                sessionStartAtMs: jst("2026-10-07T23:30:00"), todaySoFarMinutes: 0, minDailyMinutes: 29
            ),
            jst("2026-10-07T23:59:00")
        )
        // 23:30開始、残り30分 → ちょうど0:00(翌日扱い) → またぐのでnil
        XCTAssertNil(AchievementNotificationCore.calculateAchievementNotificationTime(
            sessionStartAtMs: jst("2026-10-07T23:30:00"), todaySoFarMinutes: 0, minDailyMinutes: 30
        ))
        // 23:30開始、残り31分 → 0:01(翌日) → またぐのでnil
        XCTAssertNil(AchievementNotificationCore.calculateAchievementNotificationTime(
            sessionStartAtMs: jst("2026-10-07T23:30:00"), todaySoFarMinutes: 0, minDailyMinutes: 31
        ))
    }

    func test_achievementTime_最低勉強時間の最大値16時間_またがなければ値またげばnil() {
        // 0:00開始なら16時間後の16:00で、またがない
        let startOfDay = jst("2026-10-07T00:00:00")
        XCTAssertEqual(
            AchievementNotificationCore.calculateAchievementNotificationTime(
                sessionStartAtMs: startOfDay, todaySoFarMinutes: 0, minDailyMinutes: maxDailyMinutes
            ),
            startOfDay + Double(maxDailyMinutes) * minute
        )
        // 9:00開始だと16時間後は翌日1:00になり、またぐのでnull
        XCTAssertNil(AchievementNotificationCore.calculateAchievementNotificationTime(
            sessionStartAtMs: jst("2026-10-07T09:00:00"), todaySoFarMinutes: 0, minDailyMinutes: maxDailyMinutes
        ))
    }

    // MARK: - shouldSendAchievementStreakNotification

    func test_shouldSend_境界_4日は出さず5日は出す() {
        XCTAssertFalse(AchievementNotificationCore.shouldSendAchievementStreakNotification(streakDays: 4))
        XCTAssertTrue(AchievementNotificationCore.shouldSendAchievementStreakNotification(streakDays: 5))
    }

    func test_shouldSend_5の倍数は出すそれ以外は出さない() {
        XCTAssertTrue(AchievementNotificationCore.shouldSendAchievementStreakNotification(streakDays: 10))
        XCTAssertTrue(AchievementNotificationCore.shouldSendAchievementStreakNotification(streakDays: 15))
        XCTAssertTrue(AchievementNotificationCore.shouldSendAchievementStreakNotification(streakDays: 20))
        XCTAssertFalse(AchievementNotificationCore.shouldSendAchievementStreakNotification(streakDays: 6))
        XCTAssertFalse(AchievementNotificationCore.shouldSendAchievementStreakNotification(streakDays: 1))
        XCTAssertFalse(AchievementNotificationCore.shouldSendAchievementStreakNotification(streakDays: 0))
    }

    // MARK: - buildAchievementStreakNotification / buildMissedStudyNotification

    func test_buildAchievement_文面() {
        let built5 = AchievementNotificationCore.buildAchievementStreakNotification(streakDays: 5)
        XCTAssertEqual(built5.title, "5日連続達成！")
        XCTAssertEqual(built5.body, "最低勉強時間を5日連続で達成しました。この調子で合格まで積み上げましょう")

        let built10 = AchievementNotificationCore.buildAchievementStreakNotification(streakDays: 10)
        XCTAssertEqual(built10.title, "10日連続達成！")
        XCTAssertEqual(built10.body, "最低勉強時間を10日連続で達成しました。この調子で合格まで積み上げましょう")
    }

    func test_buildMissed_文面() {
        let built120 = AchievementNotificationCore.buildMissedStudyNotification(minDailyMinutes: 120)
        XCTAssertEqual(built120.title, "まだ間に合います")
        XCTAssertEqual(built120.body, "今日の最低勉強時間(2時間0分)にまだ届いていません。今から始めましょう")

        let built90 = AchievementNotificationCore.buildMissedStudyNotification(minDailyMinutes: 90)
        XCTAssertEqual(built90.body, "今日の最低勉強時間(1時間30分)にまだ届いていません。今から始めましょう")
    }

    func test_buildMissed_入力範囲の最小値最大値でも0分を省略しない() {
        XCTAssertTrue(
            AchievementNotificationCore.buildMissedStudyNotification(minDailyMinutes: 10).body
                .contains("0時間10分")
        )
        XCTAssertTrue(
            AchievementNotificationCore.buildMissedStudyNotification(minDailyMinutes: maxDailyMinutes).body
                .contains("16時間0分")
        )
    }

    // MARK: - calculateMissedNotificationTime

    private let missedDate = "2026-10-07"
    private let missedStartDate = "2026-10-01"
    private let missedExamDate = "2027-02-01"

    func test_missedTime_23時引く最低勉強時間を返す() {
        XCTAssertEqual(
            AchievementNotificationCore.calculateMissedNotificationTime(
                date: missedDate, startDate: missedStartDate, examDate: missedExamDate,
                minDailyMinutes: 120, nowMs: jst("2026-10-07T00:00:00"),
                alreadyMet: false, achievementTimeMs: nil
            ),
            jst("2026-10-07T21:00:00")
        )
    }

    func test_missedTime_最低勉強時間の最大値16時間なら23時マイナス16時間で7時() {
        XCTAssertEqual(
            AchievementNotificationCore.calculateMissedNotificationTime(
                date: missedDate, startDate: missedStartDate, examDate: missedExamDate,
                minDailyMinutes: maxDailyMinutes, nowMs: jst("2026-10-07T00:00:00"),
                alreadyMet: false, achievementTimeMs: nil
            ),
            jst("2026-10-07T07:00:00")
        )
    }

    func test_missedTime_境界_時刻を過ぎていればnil過ぎていなければ値() {
        let fixedAt = jst("2026-10-07T21:00:00")
        XCTAssertEqual(
            AchievementNotificationCore.calculateMissedNotificationTime(
                date: missedDate, startDate: missedStartDate, examDate: missedExamDate,
                minDailyMinutes: 120, nowMs: fixedAt, alreadyMet: false, achievementTimeMs: nil
            ),
            fixedAt
        )
        XCTAssertNil(AchievementNotificationCore.calculateMissedNotificationTime(
            date: missedDate, startDate: missedStartDate, examDate: missedExamDate,
            minDailyMinutes: 120, nowMs: fixedAt + 1, alreadyMet: false, achievementTimeMs: nil
        ))
        XCTAssertEqual(
            AchievementNotificationCore.calculateMissedNotificationTime(
                date: missedDate, startDate: missedStartDate, examDate: missedExamDate,
                minDailyMinutes: 120, nowMs: fixedAt - 1, alreadyMet: false, achievementTimeMs: nil
            ),
            fixedAt
        )
    }

    func test_missedTime_その日すでに届いていればnil() {
        XCTAssertNil(AchievementNotificationCore.calculateMissedNotificationTime(
            date: missedDate, startDate: missedStartDate, examDate: missedExamDate,
            minDailyMinutes: 120, nowMs: jst("2026-10-07T00:00:00"), alreadyMet: true, achievementTimeMs: nil
        ))
    }

    func test_missedTime_計測中で届く時刻が23時引く最低勉強時間以前ならnil後なら値() {
        let fixedAt = jst("2026-10-07T21:00:00")
        let now = jst("2026-10-07T00:00:00")
        XCTAssertNil(AchievementNotificationCore.calculateMissedNotificationTime(
            date: missedDate, startDate: missedStartDate, examDate: missedExamDate,
            minDailyMinutes: 120, nowMs: now, alreadyMet: false, achievementTimeMs: fixedAt
        ))
        XCTAssertNil(AchievementNotificationCore.calculateMissedNotificationTime(
            date: missedDate, startDate: missedStartDate, examDate: missedExamDate,
            minDailyMinutes: 120, nowMs: now, alreadyMet: false, achievementTimeMs: fixedAt - 1
        ))
        XCTAssertEqual(
            AchievementNotificationCore.calculateMissedNotificationTime(
                date: missedDate, startDate: missedStartDate, examDate: missedExamDate,
                minDailyMinutes: 120, nowMs: now, alreadyMet: false, achievementTimeMs: fixedAt + 1
            ),
            fixedAt
        )
    }

    func test_missedTime_判定する日の範囲_開始日は含み開始日より前試験日以降は対象外() {
        XCTAssertEqual(
            AchievementNotificationCore.calculateMissedNotificationTime(
                date: missedStartDate, startDate: missedStartDate, examDate: missedExamDate,
                minDailyMinutes: 120, nowMs: jst("\(missedStartDate)T00:00:00"),
                alreadyMet: false, achievementTimeMs: nil
            ),
            jst("\(missedStartDate)T21:00:00")
        )
        XCTAssertNil(AchievementNotificationCore.calculateMissedNotificationTime(
            date: "2026-09-30", startDate: missedStartDate, examDate: missedExamDate,
            minDailyMinutes: 120, nowMs: jst("2026-09-30T00:00:00"), alreadyMet: false, achievementTimeMs: nil
        ))
        XCTAssertNil(AchievementNotificationCore.calculateMissedNotificationTime(
            date: missedExamDate, startDate: missedStartDate, examDate: missedExamDate,
            minDailyMinutes: 120, nowMs: jst("\(missedExamDate)T00:00:00"), alreadyMet: false, achievementTimeMs: nil
        ))
        let dayBeforeExam = "2027-01-31"
        XCTAssertEqual(
            AchievementNotificationCore.calculateMissedNotificationTime(
                date: dayBeforeExam, startDate: missedStartDate, examDate: missedExamDate,
                minDailyMinutes: 120, nowMs: jst("\(dayBeforeExam)T00:00:00"),
                alreadyMet: false, achievementTimeMs: nil
            ),
            jst("\(dayBeforeExam)T21:00:00")
        )
    }

    func test_missedTime_不正な日付キーはnil() {
        XCTAssertNil(AchievementNotificationCore.calculateMissedNotificationTime(
            date: "2026-02-30", startDate: missedStartDate, examDate: missedExamDate,
            minDailyMinutes: 120, nowMs: jst("2026-10-07T00:00:00"), alreadyMet: false, achievementTimeMs: nil
        ))
    }

    // MARK: - streakDaysExcludingToday + 1 == shared の calculateStreakDays(todayMetMin: true) と同じ扱い

    /// shared/__tests__/achievementNotification.test.ts の「境界: 4日連続(today含む)と5日連続」と
    /// 同じ例。アプリ(JS)が App Group に書く streakDaysExcludingToday(= shared の
    /// calculateStreakDays(todayMetMin: true) − 1)に +1 したものが、shared の計算結果と一致することを
    /// 確かめる(Swift 側は App Group に書かれた値をそのまま +1 するだけで、計算のやり直しはしない)
    func test_streakDaysExcludingTodayに1を足すとsharedのcalculateStreakDaysと同じ結果になる() {
        // 4日連続(today含む): streakDaysExcludingToday = 3 → +1 = 4(5の倍数ではない)
        XCTAssertFalse(AchievementNotificationCore.shouldSendAchievementStreakNotification(streakDays: 3 + 1))
        // 5日連続(today含む): streakDaysExcludingToday = 4 → +1 = 5(5の倍数)
        XCTAssertTrue(AchievementNotificationCore.shouldSendAchievementStreakNotification(streakDays: 4 + 1))
    }
}
