import Foundation
import CoreFoundation

/// P-060 C1: raw所有検査と、新規scalar書込のreceiptのみを扱う。
/// 全メソッドで操作gateの保持はcallerの責任。既存値のUID追認に使わない。
struct StudySyncAccountData {
    enum Field: String, CaseIterable, Hashable {
        case currentGoalId = "studySync.currentGoalId"
        case checkEnabledSetting = "studySync.checkEnabledSetting.v1"
        case lastLockscreenStop = "studySync.lastLockscreenStop.v1"
        /// 達成・未達成の通知をロック画面コントロールから予約するために必要な値(9-1d)
        case achievementNotificationState = "studySync.achievementNotificationState.v1"
        /// 開始時刻が24時間以上前のためサーバーに記録できなかった計測の uid(10-1e。requirements 12、
        /// problem P-027)。生の値(raw)そのものが uid の文字列(currentGoalId と同じ形)
        case startTooOldNotice = "studySync.startTooOldNotice.v1"

        var receiptKey: String { "studySync.ownerReceipt.v1.\(rawValue)" }
    }

    enum Ownership: Equatable {
        case absent
        case owned(String)
        case unknown
    }

    /// Equatable は 3-7d(problem P-196)で追加: XCTest から `catch`・パターンマッチ無しで
    /// `XCTAssertEqual` で比較できるようにするための最小の変更。全ケースが連想値を持たないため、
    /// 挙動は変えない
    enum DataError: Error, Equatable {
        case unknownOwnership
        case measuring
        case invalidIdentity
        case valueMismatch
        case writeVerificationFailed
        case pendingRecords
    }

    struct Inspection {
        let queueOwners: [String]
        let activeOwner: String?
        let scalarOwners: [Field: Ownership]
    }

    /// 隔離テストはin-memory実装を注入する。本番domainをテストから触らない。
    struct Preferences {
        let synchronize: () -> Bool
        let read: (String) -> Any?
        let write: (String, Any?) -> Void

        static var live: Preferences {
            let domain = StudySyncConstants.appGroupIdentifier as CFString
            return Preferences(
                synchronize: { CFPreferencesAppSynchronize(domain) },
                read: { CFPreferencesCopyAppValue($0 as CFString, domain) },
                write: { CFPreferencesSetAppValue($0 as CFString, $1 as CFPropertyList?, domain) }
            )
        }
    }

    static let activeSessionKey = "studySync.activeSession.v1"
    private static let receiptVersion = 1
    private let preferences: Preferences

    init(preferences: Preferences = .live) {
        self.preferences = preferences
    }

    static func invalidateOwnerReceipt(field: Field) throws {
        try Self().invalidateReceipt(field: field)
    }

    static func recordOwnerReceipt(field: Field, uid: String, value: String) throws {
        try Self().recordReceipt(field: field, uid: uid, value: value)
    }

    static func recordOwnerReceipt(field: Field, uid: String, value: Bool) throws {
        try Self().recordReceipt(field: field, uid: uid, value: value)
    }

    static func recordOwnerReceipt(field: Field, uid: String, value: Data) throws {
        try Self().recordReceipt(field: field, uid: uid, value: value)
    }

    /// sanitize loaderを介さず、rawの破損・UIDなしをエラーとして保持する。
    /// 検査は読み取りのみ。他UIDの項目も除外・変更しない。
    func inspectUnlocked() throws -> Inspection {
        synchronize()
        var queueOwners: [String] = []
        if let raw = preferences.read(StudySyncConstants.pendingQueueKey) {
            guard let entries = raw as? [Data] else {
                throw DataError.unknownOwnership
            }
            for data in entries {
                guard let item = try? JSONDecoder().decode(StudySyncQueueItem.self, from: data),
                    Self.validIdentity(item.event.uid),
                    Self.validIdentity(item.event.sessionId),
                    Self.validIdentity(item.event.goalId),
                    Self.validIdentity(item.event.idempotencyKey),
                    item.event.clientTimeMs.isFinite,
                    item.event.action != .start || item.event.checkEnabled != nil
                else { throw DataError.unknownOwnership }
                queueOwners.append(item.event.uid)
            }
        }

        var activeOwner: String?
        if let raw = preferences.read(Self.activeSessionKey) {
            guard let data = raw as? Data,
                let active = try? JSONDecoder().decode(StudySyncActiveSession.self, from: data),
                Self.validIdentity(active.uid),
                Self.validIdentity(active.sessionId),
                Self.validIdentity(active.goalId),
                active.startAt.isFinite,
                active.confirmations.allSatisfy({ $0.isFinite })
            else { throw DataError.unknownOwnership }
            activeOwner = active.uid
        }

        var scalarOwners: [Field: Ownership] = [:]
        for field in Field.allCases {
            scalarOwners[field] = ownership(field: field)
        }
        return Inspection(
            queueOwners: queueOwners, activeOwner: activeOwner,
            scalarOwners: scalarOwners
        )
    }

    /// begin等の前提検証用。どのUIDのactiveでも計測中として拒否する。
    /// queueの同期・消去は行わない（次の単位の責務）。
    func requireKnownOwnershipUnlocked() throws {
        let inspection = try inspectUnlocked()
        guard inspection.activeOwner == nil else { throw DataError.measuring }
        guard !inspection.scalarOwners.values.contains(.unknown) else {
            throw DataError.unknownOwnership
        }
    }

    /// 専用account lease保持下だけで使う。対象UIDのscalarとreceiptだけを消す。
    /// queue/active/permission/dev timingは変更しない。IO/unknownは停止する。
    func eraseScalarsForAccountUnlocked(uid: String) throws {
        guard Self.validIdentity(uid) else { throw DataError.invalidIdentity }
        let before = try inspectUnlocked()
        guard before.activeOwner == nil else { throw DataError.measuring }
        guard !before.scalarOwners.values.contains(.unknown) else {
            throw DataError.unknownOwnership
        }
        guard !before.queueOwners.contains(uid) else { throw DataError.pendingRecords }
        for field in Field.allCases where before.scalarOwners[field] == .owned(uid) {
            preferences.write(field.rawValue, nil)
            preferences.write(field.receiptKey, nil)
            synchronize()
            guard preferences.read(field.rawValue) == nil,
                preferences.read(field.receiptKey) == nil
            else { throw DataError.writeVerificationFailed }
        }
        let after = try inspectUnlocked()
        guard !after.scalarOwners.values.contains(.unknown) else {
            throw DataError.unknownOwnership
        }
        guard !after.scalarOwners.values.contains(.owned(uid)) else {
            throw DataError.writeVerificationFailed
        }
    }

    /// 通常の新規書込の直前に既存receiptを無効化する。raw値は触らない。
    func invalidateReceipt(field: Field) throws {
        synchronize()
        preferences.write(field.receiptKey, nil)
        synchronize()
        guard preferences.read(field.receiptKey) == nil else {
            throw DataError.writeVerificationFailed
        }
    }

    /// callerが明示UIDで新値を書いた直後にのみ呼ぶ。既存値の移行APIではない。
    /// Keychainや現在ログイン中のUIDから所有を推定しない。
    func recordReceipt(field: Field, uid: String, value: String) throws {
        try recordReceiptValue(field: field, uid: uid, value: value)
    }

    func recordReceipt(field: Field, uid: String, value: Bool) throws {
        try recordReceiptValue(field: field, uid: uid, value: value)
    }

    func recordReceipt(field: Field, uid: String, value: Data) throws {
        try recordReceiptValue(field: field, uid: uid, value: value)
    }

    private func recordReceiptValue(field: Field, uid: String, value: Any) throws {
        guard Self.validIdentity(uid) else { throw DataError.invalidIdentity }
        synchronize()
        guard let raw = preferences.read(field.rawValue),
            Self.validScalar(raw, field: field),
            Self.equalScalar(raw, value, field: field)
        else { throw DataError.valueMismatch }
        preferences.write(field.receiptKey, [
            "version": Self.receiptVersion, "uid": uid, "value": value,
        ])
        synchronize()
        guard ownership(field: field) == .owned(uid),
            let written = preferences.read(field.rawValue),
            Self.equalScalar(written, value, field: field)
        else { throw DataError.writeVerificationFailed }
    }

    /// ログイン時、ログイン中の uid(`uid`)以外(他アカウント・UID の無い legacy・壊れた形式)の
    /// App Group の記録(activeSession・送信待ち・scalar)を使う前に消す
    /// (requirements 3-2 2026-11-29 決定。problem P-196)。ログイン中の uid の記録は変更しない。
    /// ActivityKit・Keychain・通知はここでは扱わない(呼び出し側・3-7e の役目)。
    /// 呼び出し側が排他(StudySyncAccountGate)を保持すること。
    /// 各対象(activeSession・queue・scalarの各field)を独立して検査・消去・書込検証するため、
    /// 途中で書込検証(writeVerificationFailed)等が失敗して throw しても、それより前に消したものは
    /// 消えたままになる(再実行すれば、まだ残っている分だけを続けて消せる。冪等)
    func purgeForeignUnlocked(uid: String) throws {
        guard Self.validIdentity(uid) else { throw DataError.invalidIdentity }
        try purgeActiveSessionUnlocked(keeping: uid)
        try purgeQueueUnlocked(keeping: uid)
        try purgeScalarsUnlocked(keeping: uid)

        let after = try inspectUnlocked()
        guard !after.scalarOwners.values.contains(.unknown) else {
            throw DataError.unknownOwnership
        }
        guard after.scalarOwners.values.allSatisfy({ $0 == .absent || $0 == .owned(uid) }) else {
            throw DataError.writeVerificationFailed
        }
        guard after.activeOwner == nil || after.activeOwner == uid else {
            throw DataError.writeVerificationFailed
        }
        guard after.queueOwners.allSatisfy({ $0 == uid }) else {
            throw DataError.writeVerificationFailed
        }
    }

    /// activeSession が uid 以外(他uid・壊れた形式=legacy相当)なら消す。uid 自身のものは残す
    private func purgeActiveSessionUnlocked(keeping uid: String) throws {
        synchronize()
        guard let raw = preferences.read(Self.activeSessionKey) else { return }
        let ownUid: String?
        if let data = raw as? Data,
            let active = try? JSONDecoder().decode(StudySyncActiveSession.self, from: data),
            Self.validIdentity(active.uid), Self.validIdentity(active.sessionId),
            Self.validIdentity(active.goalId), active.startAt.isFinite,
            active.confirmations.allSatisfy({ $0.isFinite }) {
            ownUid = active.uid
        } else {
            ownUid = nil
        }
        guard ownUid != uid else { return }
        preferences.write(Self.activeSessionKey, nil)
        synchronize()
        guard preferences.read(Self.activeSessionKey) == nil else {
            throw DataError.writeVerificationFailed
        }
    }

    /// 送信待ちキューのうち uid 以外(他uid・壊れた形式=legacy相当)の項目を消す。uid 自身の項目は残す
    private func purgeQueueUnlocked(keeping uid: String) throws {
        synchronize()
        guard let raw = preferences.read(StudySyncConstants.pendingQueueKey) else { return }
        guard let entries = raw as? [Data] else {
            preferences.write(StudySyncConstants.pendingQueueKey, nil)
            synchronize()
            guard preferences.read(StudySyncConstants.pendingQueueKey) == nil else {
                throw DataError.writeVerificationFailed
            }
            return
        }
        let kept = entries.filter { data in
            guard let item = try? JSONDecoder().decode(StudySyncQueueItem.self, from: data),
                Self.validIdentity(item.event.uid),
                Self.validIdentity(item.event.sessionId),
                Self.validIdentity(item.event.goalId),
                Self.validIdentity(item.event.idempotencyKey),
                item.event.clientTimeMs.isFinite,
                item.event.action != .start || item.event.checkEnabled != nil
            else { return false }
            return item.event.uid == uid
        }
        guard kept.count != entries.count else { return }
        preferences.write(StudySyncConstants.pendingQueueKey, kept.isEmpty ? nil : kept)
        synchronize()
        let after = (preferences.read(StudySyncConstants.pendingQueueKey) as? [Data]) ?? []
        guard after == kept else { throw DataError.writeVerificationFailed }
    }

    /// scalar(currentGoalId 等)のうち uid 以外の所有(他uid所有・unknown=legacy相当)を消す。
    /// uid 自身の所有・未設定(absent)は変更しない(既存の eraseScalarsForAccountUnlocked と同じ形)
    private func purgeScalarsUnlocked(keeping uid: String) throws {
        synchronize()
        for field in Field.allCases {
            let current = ownership(field: field)
            guard current != .owned(uid), current != .absent else { continue }
            preferences.write(field.rawValue, nil)
            preferences.write(field.receiptKey, nil)
            synchronize()
            guard preferences.read(field.rawValue) == nil,
                preferences.read(field.receiptKey) == nil
            else { throw DataError.writeVerificationFailed }
        }
    }

    private func ownership(field: Field) -> Ownership {
        let raw = preferences.read(field.rawValue)
        let receiptRaw = preferences.read(field.receiptKey)
        guard raw != nil || receiptRaw != nil else { return .absent }
        guard let raw, Self.validScalar(raw, field: field),
            let receipt = receiptRaw as? [String: Any],
            Set(receipt.keys) == Set(["version", "uid", "value"]),
            let version = receipt["version"] as? NSNumber,
            CFGetTypeID(version) == CFNumberGetTypeID(),
            version == NSNumber(value: Self.receiptVersion),
            let uid = receipt["uid"] as? String, Self.validIdentity(uid),
            let value = receipt["value"], Self.equalScalar(raw, value, field: field)
        else { return .unknown }
        return .owned(uid)
    }

    /// CFPreferencesAppSynchronize を呼び、保留中の書き込みを永続化・最新値の読み直しを促す
    /// (Apple の文書: 複数回の CFPreferencesSetAppValue の後に呼ぶことが前提とされている)。
    /// 戻り値(Bool)は失敗の条件にしない: 実機では書き込みが実際には成功していても false を
    /// 返すことがある(problem P-217 原因2。シミュレータ・macOS では再現しない)。
    /// 本当に書けたかどうかは、呼び出し側が書き込み直後に read() で読み直して確かめる
    /// (writeVerificationFailed)。
    private func synchronize() {
        _ = preferences.synchronize()
    }

    private static func validIdentity(_ value: String) -> Bool {
        !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private static func validScalar(_ raw: Any, field: Field) -> Bool {
        switch field {
        case .currentGoalId:
            guard let value = raw as? String else { return false }
            return validIdentity(value)
        case .checkEnabledSetting:
            guard let value = raw as? NSNumber else { return false }
            return CFGetTypeID(value) == CFBooleanGetTypeID()
        case .lastLockscreenStop:
            guard let data = raw as? Data,
                let stop = try? JSONDecoder().decode(StudySyncLastLockscreenStop.self, from: data)
            else { return false }
            return validIdentity(stop.sessionId) && stop.stopAt.isFinite
        case .achievementNotificationState:
            guard let data = raw as? Data,
                let state = try? JSONDecoder().decode(StudySyncAchievementNotificationState.self, from: data)
            else { return false }
            return state.todaySoFarMinutes >= 0 && state.minDailyMinutes >= 0 &&
                state.streakDaysExcludingToday >= 0 &&
                JstAchievementDate.isValidDateKey(state.startDate) &&
                JstAchievementDate.isValidDateKey(state.examDate) &&
                JstAchievementDate.isValidDateKey(state.writtenForDate)
        case .startTooOldNotice:
            guard let value = raw as? String else { return false }
            return validIdentity(value)
        }
    }

    private static func equalScalar(_ lhs: Any, _ rhs: Any, field: Field) -> Bool {
        guard validScalar(lhs, field: field), validScalar(rhs, field: field) else {
            return false
        }
        switch field {
        case .currentGoalId: return (lhs as? String) == (rhs as? String)
        case .checkEnabledSetting: return (lhs as? NSNumber) == (rhs as? NSNumber)
        case .lastLockscreenStop: return (lhs as? Data) == (rhs as? Data)
        case .achievementNotificationState: return (lhs as? Data) == (rhs as? Data)
        case .startTooOldNotice: return (lhs as? String) == (rhs as? String)
        }
    }
}
