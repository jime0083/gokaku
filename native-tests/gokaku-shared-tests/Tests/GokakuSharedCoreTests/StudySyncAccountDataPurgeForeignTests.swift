import XCTest
@testable import GokakuSharedCore

/// StudySyncAccountData.purgeForeignUnlocked の XCTest(task 3-7d。problem P-196)。
///
/// `StudySyncAccountData.Preferences` の注入口(in-memory 実装)だけを使う。本物の App Group
/// (CFPreferences の `group.com.jime0083.gokakuwatch` ドメイン)には一切触れない。
final class StudySyncAccountDataPurgeForeignTests: XCTestCase {
    /// `StudySyncAccountData.Preferences` が読み書きする先の in-memory な保管場所。
    /// 本物の CFPreferences の代わりに辞書を使う(8-6e-2a/2b と同じ「既存の Preferences の
    /// 注入口を使う」方針)
    private final class InMemoryStore {
        var storage: [String: Any] = [:]

        var preferences: StudySyncAccountData.Preferences {
            StudySyncAccountData.Preferences(
                synchronize: { true },
                read: { [weak self] key in self?.storage[key] },
                write: { [weak self] key, value in
                    if let value {
                        self?.storage[key] = value
                    } else {
                        self?.storage.removeValue(forKey: key)
                    }
                }
            )
        }
    }

    /// synchronize() の呼び出し回数を数え、指定した呼び出し回数だけ失敗(false)を返す
    /// (完了条件3: 途中で失敗したときに安全に止まり、再実行できることを確かめるための注入)
    private final class CountingSynchronizer {
        private(set) var callCount = 0
        var failOnCall: Int?

        func synchronize() -> Bool {
            callCount += 1
            if let failOnCall, callCount == failOnCall {
                return false
            }
            return true
        }

        func reset() {
            callCount = 0
        }
    }

    // MARK: - fixtures

    private func activeSessionData(
        uid: String, sessionId: String = "session-1"
    ) -> Data {
        let session = StudySyncActiveSession(
            sessionId: sessionId, uid: uid, goalId: "goal-1",
            startAt: 1_700_000_000_000, checkEnabled: true, confirmations: []
        )
        return try! JSONEncoder().encode(session)
    }

    /// UID 欄の追加(Phase 6)より前の形。正規の StudySyncActiveSession とは違い "uid" を持たない
    private func legacyActiveSessionData(sessionId: String = "legacy-session") -> Data {
        try! JSONSerialization.data(withJSONObject: [
            "sessionId": sessionId,
            "goalId": "goal-1",
            "startAt": 1_700_000_000_000,
            "checkEnabled": true,
            "confirmations": [],
        ])
    }

    private func queueItemData(
        uid: String, sessionId: String = "session-1", idempotencyKey: String = "key-1"
    ) -> Data {
        let item = StudySyncQueueItem(
            event: StudySyncEvent(
                uid: uid, sessionId: sessionId, goalId: "goal-1", action: .start,
                clientTimeMs: 1_700_000_000_000, idempotencyKey: idempotencyKey, checkEnabled: true
            ),
            waitingForToken: false
        )
        return try! JSONEncoder().encode(item)
    }

    /// UID 欄の無い legacy のキュー項目
    private func legacyQueueItemData(idempotencyKey: String = "legacy-key") -> Data {
        try! JSONSerialization.data(withJSONObject: [
            "event": [
                "sessionId": "legacy-session",
                "goalId": "goal-1",
                "action": "start",
                "clientTimeMs": 1_700_000_000_000,
                "idempotencyKey": idempotencyKey,
                "checkEnabled": true,
            ],
            "waitingForToken": false,
        ])
    }

    // MARK: - 完了条件1: 他アカウント・legacy は消え、ログイン中の uid の記録は残る

    func test_purge_他uidのactiveSessionは消え自分のactiveSessionは残る() throws {
        let store = InMemoryStore()
        store.storage[StudySyncAccountData.activeSessionKey] = activeSessionData(uid: "uid-self")
        let data = StudySyncAccountData(preferences: store.preferences)

        try data.purgeForeignUnlocked(uid: "uid-self")

        XCTAssertEqual(try data.inspectUnlocked().activeOwner, "uid-self")
    }

    func test_purge_他uidのactiveSessionは消える() throws {
        let store = InMemoryStore()
        store.storage[StudySyncAccountData.activeSessionKey] = activeSessionData(uid: "uid-other")
        let data = StudySyncAccountData(preferences: store.preferences)

        try data.purgeForeignUnlocked(uid: "uid-self")

        XCTAssertNil(try data.inspectUnlocked().activeOwner)
        XCTAssertNil(store.storage[StudySyncAccountData.activeSessionKey])
    }

    func test_purge_legacy形式のactiveSessionは消える() throws {
        let store = InMemoryStore()
        store.storage[StudySyncAccountData.activeSessionKey] = legacyActiveSessionData()
        let data = StudySyncAccountData(preferences: store.preferences)

        try data.purgeForeignUnlocked(uid: "uid-self")

        XCTAssertNil(store.storage[StudySyncAccountData.activeSessionKey])
    }

    func test_purge_他uid_legacyのqueueは消え自分のqueueは残る() throws {
        let store = InMemoryStore()
        store.storage[StudySyncConstants.pendingQueueKey] = [
            queueItemData(uid: "uid-self", idempotencyKey: "self-key"),
            queueItemData(uid: "uid-other", idempotencyKey: "other-key"),
            legacyQueueItemData(),
        ]
        let data = StudySyncAccountData(preferences: store.preferences)

        try data.purgeForeignUnlocked(uid: "uid-self")

        let inspection = try data.inspectUnlocked()
        XCTAssertEqual(inspection.queueOwners, ["uid-self"])
    }

    func test_purge_queueが全て他uidなら送信待ちキー自体が消える() throws {
        let store = InMemoryStore()
        store.storage[StudySyncConstants.pendingQueueKey] = [queueItemData(uid: "uid-other")]
        let data = StudySyncAccountData(preferences: store.preferences)

        try data.purgeForeignUnlocked(uid: "uid-self")

        XCTAssertNil(store.storage[StudySyncConstants.pendingQueueKey])
    }

    func test_purge_queueの形式自体が不正なら消える() throws {
        let store = InMemoryStore()
        // [Data] ではない壊れた形
        store.storage[StudySyncConstants.pendingQueueKey] = "not-an-array"
        let data = StudySyncAccountData(preferences: store.preferences)

        try data.purgeForeignUnlocked(uid: "uid-self")

        XCTAssertNil(store.storage[StudySyncConstants.pendingQueueKey])
    }

    func test_purge_他uidのscalarは消え自分のscalarは残る() throws {
        let store = InMemoryStore()
        let data = StudySyncAccountData(preferences: store.preferences)
        store.storage[StudySyncAccountData.Field.currentGoalId.rawValue] = "goal-self"
        try data.recordReceipt(field: .currentGoalId, uid: "uid-self", value: "goal-self")

        try data.purgeForeignUnlocked(uid: "uid-self")

        let inspection = try data.inspectUnlocked()
        XCTAssertEqual(inspection.scalarOwners[.currentGoalId], .owned("uid-self"))
    }

    func test_purge_他uid所有のscalarは消える() throws {
        let store = InMemoryStore()
        let data = StudySyncAccountData(preferences: store.preferences)
        store.storage[StudySyncAccountData.Field.currentGoalId.rawValue] = "goal-other"
        try data.recordReceipt(field: .currentGoalId, uid: "uid-other", value: "goal-other")

        try data.purgeForeignUnlocked(uid: "uid-self")

        let inspection = try data.inspectUnlocked()
        XCTAssertEqual(inspection.scalarOwners[.currentGoalId], .absent)
    }

    func test_purge_receiptの無いlegacy相当のscalarは消える() throws {
        let store = InMemoryStore()
        // raw値だけがあり、receiptが無い(legacy相当。unknown)
        store.storage[StudySyncAccountData.Field.checkEnabledSetting.rawValue] = true as NSNumber
        let data = StudySyncAccountData(preferences: store.preferences)

        try data.purgeForeignUnlocked(uid: "uid-self")

        let inspection = try data.inspectUnlocked()
        XCTAssertEqual(inspection.scalarOwners[.checkEnabledSetting], .absent)
    }

    func test_purge_未設定のscalarはabsentのまま() throws {
        let store = InMemoryStore()
        let data = StudySyncAccountData(preferences: store.preferences)

        try data.purgeForeignUnlocked(uid: "uid-self")

        let inspection = try data.inspectUnlocked()
        XCTAssertEqual(inspection.scalarOwners[.currentGoalId], .absent)
    }

    // MARK: - 完了条件2: 消した後、ログイン中の uid の検査(inspect)が measuring/unknown-owner で止まらない

    func test_purge前は他uidのactiveSessionとlegacyのscalarでinspectがmeasuring_unknownになる() throws {
        let store = InMemoryStore()
        store.storage[StudySyncAccountData.activeSessionKey] = activeSessionData(uid: "uid-other")
        store.storage[StudySyncAccountData.Field.checkEnabledSetting.rawValue] = true as NSNumber
        let data = StudySyncAccountData(preferences: store.preferences)

        // problem P-196 (a)(b) の再現: uid-self 自身は何も測定していないのに、
        // 他uidのactiveSession・receiptの無いlegacy値のせいで measuring/unknown-owner になる
        let before = try data.inspectUnlocked()
        XCTAssertNotNil(before.activeOwner)
        XCTAssertTrue(before.scalarOwners.values.contains(.unknown))
    }

    func test_purge後は他uid_legacyの記録が残っていてもuid自身の検査はmeasuring_unknownOwnerにならない() throws {
        let store = InMemoryStore()
        store.storage[StudySyncAccountData.activeSessionKey] = activeSessionData(uid: "uid-other")
        store.storage[StudySyncConstants.pendingQueueKey] = [legacyQueueItemData()]
        store.storage[StudySyncAccountData.Field.checkEnabledSetting.rawValue] = true as NSNumber
        let data = StudySyncAccountData(preferences: store.preferences)

        try data.purgeForeignUnlocked(uid: "uid-self")

        let after = try data.inspectUnlocked()
        // StudySyncAccountOperations.inspectUnlocked(uid:) と同じ判定
        // (measuring: raw?.activeOwner != nil、ownership: !scalarOwners.contains(.unknown))が
        // uid-self 自身の cleanup/inspect を止めないことを確かめる
        let measuring = after.activeOwner != nil
        let known = !after.scalarOwners.values.contains(.unknown)
        XCTAssertFalse(measuring)
        XCTAssertTrue(known)
        XCTAssertTrue(after.queueOwners.isEmpty)
    }

    func test_purge後も自分自身が測定中なら残り続ける_他人のための消去ではない() throws {
        // uid-self 自身の計測中は、他uidのための消去では消えない(消すのはcleanupの役目)
        let store = InMemoryStore()
        store.storage[StudySyncAccountData.activeSessionKey] = activeSessionData(uid: "uid-self")
        let data = StudySyncAccountData(preferences: store.preferences)

        try data.purgeForeignUnlocked(uid: "uid-self")

        let after = try data.inspectUnlocked()
        XCTAssertEqual(after.activeOwner, "uid-self")
    }

    // MARK: - 完了条件3: 途中で失敗したときに安全に止まり、再実行できる

    func test_purge_同期に途中で失敗したら安全に止まり再実行すれば続きから消せる() throws {
        let store = InMemoryStore()
        let synchronizer = CountingSynchronizer()
        let preferences = StudySyncAccountData.Preferences(
            synchronize: { synchronizer.synchronize() },
            read: { [weak store] key in store?.storage[key] },
            write: { [weak store] key, value in
                if let value {
                    store?.storage[key] = value
                } else {
                    store?.storage.removeValue(forKey: key)
                }
            }
        )
        let data = StudySyncAccountData(preferences: preferences)
        store.storage[StudySyncAccountData.activeSessionKey] = activeSessionData(uid: "uid-other")
        store.storage[StudySyncConstants.pendingQueueKey] = [queueItemData(uid: "uid-other")]
        store.storage[StudySyncAccountData.Field.currentGoalId.rawValue] = "goal-other"
        try data.recordReceipt(field: .currentGoalId, uid: "uid-other", value: "goal-other")

        // activeSession の消去(呼び出し1・2回目のsynchronize)までは成功させ、
        // queue の消去に入る直前(3回目のsynchronize)で失敗させる
        synchronizer.reset()
        synchronizer.failOnCall = 3

        XCTAssertThrowsError(try data.purgeForeignUnlocked(uid: "uid-self")) { error in
            guard let dataError = error as? StudySyncAccountData.DataError else {
                XCTFail("DataError ではない: \(error)")
                return
            }
            XCTAssertEqual(dataError, .synchronizationFailed)
        }

        // 安全に止まる: activeSession は既に消えているが、queue・scalar はまだ残っている
        XCTAssertNil(store.storage[StudySyncAccountData.activeSessionKey])
        XCTAssertNotNil(store.storage[StudySyncConstants.pendingQueueKey])
        XCTAssertNotNil(store.storage[StudySyncAccountData.Field.currentGoalId.rawValue])

        // 同期が復旧すれば、再実行だけで残りが消える
        synchronizer.failOnCall = nil
        try data.purgeForeignUnlocked(uid: "uid-self")

        let after = try data.inspectUnlocked()
        XCTAssertNil(after.activeOwner)
        XCTAssertTrue(after.queueOwners.isEmpty)
        XCTAssertEqual(after.scalarOwners[.currentGoalId], .absent)
    }

    func test_purge_失敗の後に続けて呼んでも既に消えたものを壊さない() throws {
        // 1回目で既に全て消えて成功した後、もう一度呼んでも(冪等)自分の記録は残ったまま
        let store = InMemoryStore()
        store.storage[StudySyncAccountData.activeSessionKey] = activeSessionData(uid: "uid-self")
        let data = StudySyncAccountData(preferences: store.preferences)

        try data.purgeForeignUnlocked(uid: "uid-self")
        try data.purgeForeignUnlocked(uid: "uid-self")

        XCTAssertEqual(try data.inspectUnlocked().activeOwner, "uid-self")
    }
}
