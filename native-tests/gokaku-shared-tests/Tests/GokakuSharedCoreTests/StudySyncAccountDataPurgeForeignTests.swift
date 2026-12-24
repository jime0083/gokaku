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

    /// synchronize() の呼び出し回数を数える(8-10: 戻り値(Bool)を失敗条件にしなくなった後も
    /// synchronize() 自体は呼ばれ続けることを確かめるための注入)。常に false を返す設定もできる。
    private final class CountingSynchronizer {
        private(set) var callCount = 0
        var alwaysReturnFalse = false

        func synchronize() -> Bool {
            callCount += 1
            return !alwaysReturnFalse
        }
    }

    /// 8-10(problem P-217 原因2): 実機では CFPreferencesAppSynchronize が、書き込みが実際には
    /// 成功していても false を返すことがある。このテストでは synchronize が常に false を返す中でも
    /// write/read 自体は正しく反映される(実機で確認された状態を模す)ため、purge が成功することを
    /// 確かめる。合わせて synchronize() が(戻り値を無視しつつも)呼ばれ続けていることも確かめる。
    private final class LyingSynchronizerStore {
        var storage: [String: Any] = [:]
        let synchronizer = CountingSynchronizer()

        init() {
            synchronizer.alwaysReturnFalse = true
        }

        var preferences: StudySyncAccountData.Preferences {
            StudySyncAccountData.Preferences(
                synchronize: { [weak self] in self?.synchronizer.synchronize() ?? false },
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

    /// 8-10: 実際には書き込みが反映されない(disk への書き込みそのものが本当に失敗した)状態を
    /// 作れる注入口。`failWriteForKey` に指定したキーへの write 呼び出しは無視される。
    private final class FailingWriteStore {
        var storage: [String: Any] = [:]
        var failWriteForKey: String?

        var preferences: StudySyncAccountData.Preferences {
            StudySyncAccountData.Preferences(
                synchronize: { true },
                read: { [weak self] key in self?.storage[key] },
                write: { [weak self] key, value in
                    guard self?.failWriteForKey != key else { return }
                    if let value {
                        self?.storage[key] = value
                    } else {
                        self?.storage.removeValue(forKey: key)
                    }
                }
            )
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

    func test_purge_他uidのstartTooOldNoticeは消え自分のは残る() throws {
        // 10-1e(requirements 12、problem P-027): currentGoalId と同じ形(raw値がそのまま uid)
        let store = InMemoryStore()
        let data = StudySyncAccountData(preferences: store.preferences)
        store.storage[StudySyncAccountData.Field.startTooOldNotice.rawValue] = "uid-self"
        try data.recordReceipt(field: .startTooOldNotice, uid: "uid-self", value: "uid-self")

        try data.purgeForeignUnlocked(uid: "uid-self")

        let inspection = try data.inspectUnlocked()
        XCTAssertEqual(inspection.scalarOwners[.startTooOldNotice], .owned("uid-self"))
    }

    func test_purge_他uid所有のstartTooOldNoticeは消える() throws {
        let store = InMemoryStore()
        let data = StudySyncAccountData(preferences: store.preferences)
        store.storage[StudySyncAccountData.Field.startTooOldNotice.rawValue] = "uid-other"
        try data.recordReceipt(field: .startTooOldNotice, uid: "uid-other", value: "uid-other")

        try data.purgeForeignUnlocked(uid: "uid-self")

        let inspection = try data.inspectUnlocked()
        XCTAssertEqual(inspection.scalarOwners[.startTooOldNotice], .absent)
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

    func test_purge_実際に書き込みが反映されない場合は安全に止まり再実行すれば続きから消せる() throws {
        let store = FailingWriteStore()
        store.storage[StudySyncAccountData.activeSessionKey] = activeSessionData(uid: "uid-other")
        store.storage[StudySyncConstants.pendingQueueKey] = [queueItemData(uid: "uid-other")]
        let data = StudySyncAccountData(preferences: store.preferences)

        // activeSession の消去は成功させ、queue の消去だけ実際には書き込みが反映されない状態にする
        store.failWriteForKey = StudySyncConstants.pendingQueueKey

        XCTAssertThrowsError(try data.purgeForeignUnlocked(uid: "uid-self")) { error in
            guard let dataError = error as? StudySyncAccountData.DataError else {
                XCTFail("DataError ではない: \(error)")
                return
            }
            XCTAssertEqual(dataError, .writeVerificationFailed)
        }

        // 安全に止まる: activeSession は既に消えているが、queue はまだ残っている
        XCTAssertNil(store.storage[StudySyncAccountData.activeSessionKey])
        XCTAssertNotNil(store.storage[StudySyncConstants.pendingQueueKey])

        // 実際に書き込みが反映されるようになれば、再実行だけで残りが消える
        store.failWriteForKey = nil
        try data.purgeForeignUnlocked(uid: "uid-self")

        let after = try data.inspectUnlocked()
        XCTAssertNil(after.activeOwner)
        XCTAssertTrue(after.queueOwners.isEmpty)
    }

    // MARK: - 8-10(problem P-217 原因2): synchronize() の戻り値(Bool)を失敗の条件にしない

    /// synchronize() が常に false を返しても(実機で確認された状態)、write/read 自体が正しく
    /// 反映されていれば消去は成功する。合わせて synchronize() 自体(呼び出し)は維持されている
    /// ことも確かめる(戻り値を無視するだけで、呼ぶこと自体はやめない)。
    func test_purge_synchronizeが常にfalseを返しても書込と読直しが一致していれば消去は成功する() throws {
        let store = LyingSynchronizerStore()
        let data = StudySyncAccountData(preferences: store.preferences)
        store.storage[StudySyncAccountData.activeSessionKey] = activeSessionData(uid: "uid-other")
        store.storage[StudySyncConstants.pendingQueueKey] = [queueItemData(uid: "uid-other")]
        store.storage[StudySyncAccountData.Field.currentGoalId.rawValue] = "goal-other"
        try data.recordReceipt(field: .currentGoalId, uid: "uid-other", value: "goal-other")

        try data.purgeForeignUnlocked(uid: "uid-self")

        XCTAssertNil(store.storage[StudySyncAccountData.activeSessionKey])
        XCTAssertNil(store.storage[StudySyncConstants.pendingQueueKey])
        let after = try data.inspectUnlocked()
        XCTAssertEqual(after.scalarOwners[.currentGoalId], .absent)
        XCTAssertGreaterThan(store.synchronizer.callCount, 0)
    }

    /// 実際に書き込みが反映されなかった場合は、synchronize() の戻り値に関係なく読み直しの検証
    /// (writeVerificationFailed)で失敗することを確かめる(戻り値を無視しても安全が保てることの確認)。
    func test_purge_synchronizeがtrueでも実際に書けていなければwriteVerificationFailedになる() throws {
        let store = FailingWriteStore()
        store.storage[StudySyncAccountData.activeSessionKey] = activeSessionData(uid: "uid-other")
        store.failWriteForKey = StudySyncAccountData.activeSessionKey
        let data = StudySyncAccountData(preferences: store.preferences)

        XCTAssertThrowsError(try data.purgeForeignUnlocked(uid: "uid-self")) { error in
            guard let dataError = error as? StudySyncAccountData.DataError else {
                XCTFail("DataError ではない: \(error)")
                return
            }
            XCTAssertEqual(dataError, .writeVerificationFailed)
        }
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
