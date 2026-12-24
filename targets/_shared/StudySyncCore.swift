import Foundation
import os
import Security
import UserNotifications

/// Console.app(unified logging)で確認するためのログ。メインアプリ・WidgetKit 拡張のどちらの
/// プロセスで実行していても、それぞれの実行時に出力される(5-3c-4: ウィジェットの拡張からも
/// NativeSyncBaseURL が読めていることを確かめるため)
private let studySyncLogger = Logger(subsystem: "com.jime0083.gokakuwatch.studysync", category: "StudySyncAPI")

/// Phase 5-3c-2: アプリ側(Expo Module)・ロック画面側(WidgetKit 拡張)の両方が使う、
/// Cloud Functions(nativeSync)への送信・Keychain(デバイストークン)・App Group キュー
/// (オフライン時の再送)。`targets/_shared/` に置く理由は StudySyncConstants.swift と同じ
/// (以前は modules/study-sync/ios と targets/widget に少しずつ違う内容で複製されていた。5-3c-0)
enum StudySyncAction: String, Codable {
    case start
    case stop
    case confirm
}

/// nativeSync(functions/src/nativeSync.ts)が受け取る本文の形(5-3c-4。requirements 3-2)。
/// アプリの記録(recordStudyEvent。5-1b-1・5-2a)と揃えてある: sessionId・action・clientTimeMs・
/// idempotencyKey・goalId、action が start のときだけ checkEnabled を送る。
/// source は本文に含めない(nativeSync からの記録は常に 'lockscreen' とサーバー側が決める)
struct StudySyncEvent: Codable {
    let uid: String
    let sessionId: String
    let goalId: String
    let action: StudySyncAction
    /// 端末時刻(epoch ms)。サーバー側は受信時刻(serverReceivedAt)も別途記録する
    let clientTimeMs: Double
    /// 再送時の重複書き込みを防ぐための冪等キー(UUID)
    let idempotencyKey: String
    /// action が .start のときだけ値を持つ。nil の場合、JSONEncoder はキー自体を省く
    /// (Swift の自動合成された Encodable は Optional プロパティに encodeIfPresent を使うため)
    let checkEnabled: Bool?
}

/// Keychain への書き込み(delete→add)が失敗した場合に投げるエラー。
/// OSStatus を含めて呼び出し元(JS)まで伝える(problem P-012: 失敗を握りつぶして
/// 古いデバイストークンが Keychain に残ったまま認証に使われる不具合の再発防止)
struct StudySyncKeychainError: Error, LocalizedError {
    let operation: String
    let account: String
    let status: OSStatus

    var errorDescription: String? {
        "Keychain \(operation) 失敗 (account=\(account), OSStatus=\(status))"
    }
}

/// App Group を介してメインアプリと共有する Keychain アクセスグループ。
/// kSecAttrAccessible は kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly を使う(P-033 修正。5-3c-2 決定):
/// 端末再起動後に一度でもロック解除されていれば、以後は画面がロックされていても
/// (ロック画面コントロール・ライブアクティビティ・通知アクションからの)操作でトークンを読める必要があるため。
/// もっと厳しい kSecAttrAccessibleWhenUnlocked だと、画面ロック中はまさにこの用途(ロック画面からの操作)で
/// 読めなくなってしまう。
/// `ThisDeviceOnly` を付けるのは、暗号化された iCloud・Finder のバックアップにデバイストークンが
/// 含まれて別の端末に復元されてしまうと、本人になりすましてロック画面の操作(開始・停止・確認)を
/// 送れてしまうため(P-033)。機種変更など端末が変わった場合は、デバイストークンが無い状態から
/// issueDeviceToken で作り直す設計(5-3a-2)になっており、デバイストークンを端末間で引き継ぐ想定が
/// そもそもないため、ThisDeviceOnly にしても不都合はない
///
/// kSecAttrAccessible は read/delete の検索条件(baseQuery)には含めない。Keychain の項目を
/// 一意に決めるのは class・service・account・accessGroup で、accessible は検索条件ではなく
/// 「書き込み時に付ける属性」(Apple のドキュメント通り)。検索条件に含めてしまうと、
/// 古い accessible 値(このアプリでは以前は未指定=既定の kSecAttrAccessibleWhenUnlocked)で
/// 保存済みの項目が見つからず delete できないまま、SecItemAdd が同じ項目に衝突して
/// errSecDuplicateItem(-25299)で失敗する(実機・シミュレータで実際に確認した不具合。
/// 以前保存した項目がある状態で動作検証した際に発生し、原因を特定して本実装にした)。
/// delete を accessible 無しの条件にすることで、古い accessible 値の項目も確実に消してから
/// add できるため、既存に保存済みの項目の移行(書き込みし直し)は特別な処理なしで次回の
/// 発行・保存時に自動的に行われる
///
/// `serviceName`・`accessGroup` はテスト専用の注入口(8-6e-2b。problem P-170): 省略時は
/// 必ず本番の値(StudySyncConstants.keychainService・StudySyncConstants.appGroupIdentifier)になり、
/// 本番の呼び出し(StudyLiveActivityIntent・StudySyncModule 等、引数を渡していない箇所)の動きは
/// 変わらない。本物の Keychain の本番の項目に一切触れたくないテストは、一時の serviceName を
/// 明示的に渡すこと。accessGroup は `nil` を渡すと検索条件・書き込み属性から kSecAttrAccessGroup
/// 自体を外す(entitlement の無い macOS の `swift test` では accessGroup 付きの操作ができないため)
enum StudySyncKeychain {
    /// serviceName の既定値(本番はこの値を使う)。各関数の既定引数の表現としても使う
    /// (8-6e-2b。StudySyncQueue.defaultPreferencesID と同じ考え方: 本番の呼び出しが
    /// 今と同じ値を使っていることを XCTest で確かめられるようにするための1か所)
    static var defaultServiceName: String { StudySyncConstants.keychainService }

    /// accessGroup の既定値(本番はこの値を使う)。各関数の既定引数の表現としても使う(8-6e-2b)
    static var defaultAccessGroup: String { StudySyncConstants.appGroupIdentifier }

    static func readDeviceToken(
        serviceName: String = StudySyncKeychain.defaultServiceName,
        accessGroup: String? = StudySyncKeychain.defaultAccessGroup
    ) -> (uid: String, token: String)? {
        guard
            let token = read(
                account: StudySyncConstants.keychainAccountDeviceToken,
                serviceName: serviceName, accessGroup: accessGroup
            ),
            let uid = read(
                account: StudySyncConstants.keychainAccountUid,
                serviceName: serviceName, accessGroup: accessGroup
            )
        else {
            return nil
        }
        return (uid: uid, token: token)
    }

    static func save(
        uid: String, token: String,
        serviceName: String = StudySyncKeychain.defaultServiceName,
        accessGroup: String? = StudySyncKeychain.defaultAccessGroup
    ) throws {
        try write(
            account: StudySyncConstants.keychainAccountUid, value: uid,
            serviceName: serviceName, accessGroup: accessGroup
        )
        try write(
            account: StudySyncConstants.keychainAccountDeviceToken, value: token,
            serviceName: serviceName, accessGroup: accessGroup
        )
    }

    static func clear(
        serviceName: String = StudySyncKeychain.defaultServiceName,
        accessGroup: String? = StudySyncKeychain.defaultAccessGroup
    ) throws {
        try deleteOrThrow(
            account: StudySyncConstants.keychainAccountUid,
            serviceName: serviceName, accessGroup: accessGroup
        )
        try deleteOrThrow(
            account: StudySyncConstants.keychainAccountDeviceToken,
            serviceName: serviceName, accessGroup: accessGroup
        )
    }


    // Account cleanup専用。呼出し側はaccount操作leaseを保持すること。
    enum AccountInspection: Equatable {
        case empty
        case owned(uid: String, hasToken: Bool)
    }

    enum AccountClearResult: Equatable {
        case empty
        case cleared
        case otherOwner
    }

    enum AccountInspectionError: Error, LocalizedError {
        case readFailed(OSStatus)
        case invalidData
        case unknownOwner
        case invalidExpectedUid

        var errorDescription: String? {
            switch self {
            case .readFailed(let status):
                return "Keychain inspection failed (OSStatus=\(status))"
            case .invalidData:
                return "Keychain inspection found invalid data"
            case .unknownOwner:
                return "Keychain ownership could not be verified"
            case .invalidExpectedUid:
                return "Keychain cleanup requires a valid UID"
            }
        }
    }

    /// 引数なしの形(本番用)。StudySyncAccountOperations のデフォルト引数が
    /// `StudySyncKeychain.inspectForAccountOperation` を関数参照としてそのまま使うため、
    /// `() throws -> AccountInspection` という形を保つ必要がある(8-6e-2b)。
    /// 一時の serviceName・accessGroup で確かめたいテストは、下の
    /// `inspectForAccountOperation(serviceName:accessGroup:)` を直接呼ぶこと
    static func inspectForAccountOperation() throws -> AccountInspection {
        try inspectForAccountOperation(
            serviceName: StudySyncKeychain.defaultServiceName,
            accessGroup: StudySyncKeychain.defaultAccessGroup
        )
    }

    /// テスト専用の注入口付きの形(8-6e-2b。problem P-170)。本番の呼び出しは上の引数なしの形
    /// (必ずこの既定値と同じ serviceName・accessGroup)を使う
    static func inspectForAccountOperation(
        serviceName: String, accessGroup: String?
    ) throws -> AccountInspection {
        let uid = try readForAccountOperation(
            account: StudySyncConstants.keychainAccountUid,
            serviceName: serviceName, accessGroup: accessGroup
        )
        let token = try readForAccountOperation(
            account: StudySyncConstants.keychainAccountDeviceToken,
            serviceName: serviceName, accessGroup: accessGroup
        )
        guard let uid else {
            guard token == nil else {
                throw AccountInspectionError.unknownOwner
            }
            return .empty
        }
        guard !uid.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw AccountInspectionError.invalidData
        }
        return .owned(uid: uid, hasToken: token != nil)
    }

    /// purgeForeign の結果(ログイン時、ログイン中の uid 以外の端末トークンの消去。
    /// problem P-196。3-7e)。`AccountClearResult` とは意味が逆(あちらは expectedUid と
    /// 一致したときだけ消す。こちらは expectedUid と一致しないときに消す)のため、
    /// 混同を避けて別の型にする
    enum ForeignClearResult: Equatable {
        /// 何も保存していなかった
        case empty
        /// owner が expectedUid と一致したため、変更しなかった(本人の端末トークン)
        case kept
        /// owner が他 uid、または壊れていた(legacy相当)ため消した
        case cleared
    }

    /// ログイン時、ログイン中の uid(`expectedUid`)以外の端末トークンを使う前に消す
    /// (requirements 3-2 2026-11-29 決定。problem P-196。3-7e)。
    /// - 何も保存していない: 何もしない(.empty)
    /// - owner が expectedUid と一致: 変更しない(.kept。本人の端末トークン)
    /// - owner が他 uid、または壊れている(unknownOwner・invalidData。legacy相当で
    ///   持ち主を確認できない): expectedUid との一致を求めず無条件に消す(.cleared)
    /// IO失敗(readFailed)はそのまま伝える(握りつぶさない)
    @discardableResult
    static func purgeForeign(
        expectedUid: String,
        serviceName: String = StudySyncKeychain.defaultServiceName,
        accessGroup: String? = StudySyncKeychain.defaultAccessGroup
    ) throws -> ForeignClearResult {
        guard !expectedUid.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw AccountInspectionError.invalidExpectedUid
        }
        let owner: String?
        do {
            switch try inspectForAccountOperation(serviceName: serviceName, accessGroup: accessGroup) {
            case .empty:
                return .empty
            case .owned(let uid, _):
                owner = uid
            }
        } catch AccountInspectionError.unknownOwner, AccountInspectionError.invalidData {
            owner = nil
        }
        guard owner != expectedUid else { return .kept }
        try deleteOrThrow(
            account: StudySyncConstants.keychainAccountDeviceToken,
            serviceName: serviceName, accessGroup: accessGroup
        )
        try deleteOrThrow(
            account: StudySyncConstants.keychainAccountUid,
            serviceName: serviceName, accessGroup: accessGroup
        )
        return .cleared
    }

    @discardableResult
    static func clear(
        expectedUid: String,
        serviceName: String = StudySyncKeychain.defaultServiceName,
        accessGroup: String? = StudySyncKeychain.defaultAccessGroup
    ) throws -> AccountClearResult {
        guard !expectedUid.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw AccountInspectionError.invalidExpectedUid
        }
        switch try inspectForAccountOperation(serviceName: serviceName, accessGroup: accessGroup) {
        case .empty:
            return .empty
        case .owned(let uid, _):
            guard uid == expectedUid else { return .otherOwner }
            // token削除に失敗した場合はUIDを残し、再試行の所有証明を保持する。
            try deleteOrThrow(
                account: StudySyncConstants.keychainAccountDeviceToken,
                serviceName: serviceName, accessGroup: accessGroup
            )
            try deleteOrThrow(
                account: StudySyncConstants.keychainAccountUid,
                serviceName: serviceName, accessGroup: accessGroup
            )
            return .cleared
        }
    }

    private static func readForAccountOperation(
        account: String, serviceName: String, accessGroup: String?
    ) throws -> String? {
        var query = baseQuery(account: account, serviceName: serviceName, accessGroup: accessGroup)
        query[kSecReturnData] = true
        query[kSecMatchLimit] = kSecMatchLimitOne
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess else {
            throw AccountInspectionError.readFailed(status)
        }
        guard let data = result as? Data,
            let value = String(data: data, encoding: .utf8)
        else {
            throw AccountInspectionError.invalidData
        }
        return value
    }

    /// `accessGroup` が nil の場合は kSecAttrAccessGroup 自体をクエリに含めない
    /// (entitlement の無い macOS の `swift test` では accessGroup 付きの操作ができないため。8-6e-2b)
    private static func baseQuery(
        account: String, serviceName: String, accessGroup: String?
    ) -> [CFString: Any] {
        var query: [CFString: Any] = [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: serviceName,
            kSecAttrAccount: account,
        ]
        if let accessGroup {
            query[kSecAttrAccessGroup] = accessGroup
        }
        return query
    }

    private static func read(
        account: String, serviceName: String, accessGroup: String?
    ) -> String? {
        var query = baseQuery(account: account, serviceName: serviceName, accessGroup: accessGroup)
        query[kSecReturnData] = true
        query[kSecMatchLimit] = kSecMatchLimitOne
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess, let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    /// 既存の値を削除してから書き込む。delete・add のどちらの OSStatus も確認し、
    /// 失敗時は例外を投げる(以前は戻り値を見ておらず、add が errSecDuplicateItem 等で
    /// 失敗しても古い値が残ったまま成功したかのように扱われていた)
    private static func write(
        account: String, value: String, serviceName: String, accessGroup: String?
    ) throws {
        try deleteOrThrow(account: account, serviceName: serviceName, accessGroup: accessGroup)
        var query = baseQuery(account: account, serviceName: serviceName, accessGroup: accessGroup)
        query[kSecValueData] = value.data(using: .utf8)
        query[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(query as CFDictionary, nil)
        guard status == errSecSuccess else {
            throw StudySyncKeychainError(operation: "add", account: account, status: status)
        }
    }

    /// 項目が無い(errSecItemNotFound)は正常(初回書き込み時など)。それ以外の失敗は例外にする
    private static func deleteOrThrow(
        account: String, serviceName: String, accessGroup: String?
    ) throws {
        let query = baseQuery(account: account, serviceName: serviceName, accessGroup: accessGroup)
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw StudySyncKeychainError(operation: "delete", account: account, status: status)
        }
    }
}

/// App Group のキューに積む1件(5-3c-6)。元の操作(event)に加え、nativeSync から 401 を受けたときに
/// 立てる「トークンを待つ」印(waitingForToken)を持たせる。印の付いた項目は、通常の再送
/// (StudySyncAPI.flushQueue)では送らない(同じ古いトークンで何度も401を受けないため)。
/// アプリが StudySyncModule.setAuthContext で新しいトークンを保存したときだけ、その uid の
/// 印付きの項目を送り直す(StudySyncAPI.flushWaitingForToken)
struct StudySyncQueueItem: Codable {
    let event: StudySyncEvent
    var waitingForToken: Bool
}

/// 送れなかった操作を App Group の UserDefaults に溜めておく簡易キュー
enum StudySyncQueue {
    /// 保管場所(CFPreferences のドメイン)の既定値。本番はこの値(App Group の識別子)を使う。
    /// 各関数の `preferencesID` 引数はテスト専用の注入口(8-6e-2a。problem P-170): 省略時は
    /// 必ずこの既定値になり、本番の呼び出し(StudySyncAPI 等、引数を渡していない箇所)の動きは
    /// 変わらない。本物の App Group の設定に書きたくないテストは、一時の識別子を明示的に渡すこと
    static var defaultPreferencesID: CFString {
        StudySyncConstants.appGroupIdentifier as CFString
    }

    /// キューに積める件数の上限(StudySyncConstants.queueMaxItems を参照。5-3c-6)
    static var maxItems: Int { StudySyncConstants.queueMaxItems }

    /// 末尾に積む。上限(maxItems)を超えたら、最も古いものから捨てる(古い順に並んでいる前提。5-3c-6)
    /// `write` はテスト専用の注入口(8-10): 「実際には書き込みが反映されない」状態を作り、
    /// synchronize の戻り値(Bool)に頼らず読み直しの一致で成否を判断していることを確かめるため
    @discardableResult
    static func enqueue(
        _ item: StudySyncQueueItem,
        preferencesID: CFString = StudySyncQueue.defaultPreferencesID,
        synchronize: (CFString) -> Bool = CFPreferencesAppSynchronize,
        write: (CFString, CFPropertyList?, CFString) -> Void = CFPreferencesSetAppValue
    ) -> Bool {
        guard let data = try? JSONEncoder().encode(item) else { return false }
        var items = synchronizedRawItems(preferencesID: preferencesID, synchronize: synchronize)
        items.append(data)
        if items.count > maxItems {
            items.removeFirst(items.count - maxItems)
        }
        return writeAndVerify(items, preferencesID: preferencesID, synchronize: synchronize, write: write)
    }

    /// キューの内容を全て読み出す(空にはしない。読み込めない項目は捨てる。既存の動き)。
    /// 5-3c-6: 以前はここでキューを空にしてから(drain)、送信結果に応じて書き戻していたが、
    /// 書き戻す前にプロセスが終了する(setAuthContext の fire-and-forget な Task が
    /// 完了を待たれずにプロセスごと終了する等)と、まだ一度も読み出していない・このフラッシュの
    /// 対象ですらない項目までキューから消えてしまう(実機の確認で再現した)。
    /// そのため読み出し(peekAll)と置き換え(replaceAll)を分離し、StudySyncAPI.flush が
    /// 計算を終えた最後に1回だけ replaceAll で書き戻す形にする(book 木に途中経過を書かない)
    static func peekAll(
        preferencesID: CFString = StudySyncQueue.defaultPreferencesID,
        synchronize: (CFString) -> Bool = CFPreferencesAppSynchronize
    ) -> [StudySyncQueueItem] {
        decodedItems(preferencesID: preferencesID, synchronize: synchronize)
    }

    /// キューの内容を丸ごと置き換える(1回の書き込み)。上限(maxItems)を超えたら、
    /// 最も古いものから捨てる(渡された配列が古い順に並んでいる前提)
    @discardableResult
    static func replaceAll(
        _ items: [StudySyncQueueItem],
        preferencesID: CFString = StudySyncQueue.defaultPreferencesID,
        synchronize: (CFString) -> Bool = CFPreferencesAppSynchronize,
        write: (CFString, CFPropertyList?, CFString) -> Void = CFPreferencesSetAppValue
    ) -> Bool {
        var trimmed = items
        if trimmed.count > maxItems {
            trimmed.removeFirst(trimmed.count - maxItems)
        }
        let encoded = trimmed.compactMap { try? JSONEncoder().encode($0) }
        return writeAndVerify(encoded, preferencesID: preferencesID, synchronize: synchronize, write: write)
    }

    static func count(
        preferencesID: CFString = StudySyncQueue.defaultPreferencesID,
        synchronize: (CFString) -> Bool = CFPreferencesAppSynchronize
    ) -> Int {
        rawItems(preferencesID: preferencesID, synchronize: synchronize).count
    }

    /// 「トークンを待つ」印が付いている件数(キューを空にせずに数えるだけ。確認画面での表示用。5-3c-6)
    static func waitingForTokenCount(
        preferencesID: CFString = StudySyncQueue.defaultPreferencesID,
        synchronize: (CFString) -> Bool = CFPreferencesAppSynchronize
    ) -> Int {
        decodedItems(preferencesID: preferencesID, synchronize: synchronize).filter(\.waitingForToken).count
    }

    /// 指定した uid の操作だけを古い順で返す(読み出し専用。10-2b: JS の送信待ち
    /// (studyEventQueue.ts)と横断して「本人の未送信の操作」を読むためのヘルパーに使う。
    /// キューを空にしない・書き戻さない。「トークンを待つ」印の有無に関わらず全て返す)
    static func pendingEvents(
        forUID uid: String,
        preferencesID: CFString = StudySyncQueue.defaultPreferencesID,
        synchronize: (CFString) -> Bool = CFPreferencesAppSynchronize
    ) -> [StudySyncEvent] {
        decodedItems(preferencesID: preferencesID, synchronize: synchronize)
            .map(\.event)
            .filter { $0.uid == uid }
    }

    private static func decodedItems(
        preferencesID: CFString, synchronize: (CFString) -> Bool
    ) -> [StudySyncQueueItem] {
        rawItems(preferencesID: preferencesID, synchronize: synchronize).compactMap {
            try? JSONDecoder().decode(StudySyncQueueItem.self, from: $0)
        }
    }

    private static func rawItems(preferencesID: CFString, synchronize: (CFString) -> Bool) -> [Data] {
        synchronizedRawItems(preferencesID: preferencesID, synchronize: synchronize)
    }

    /// 呼び出し元の操作lease内で、別プロセスの最後の書き込みを読み直す。
    /// 8-10(problem P-217 原因2の派生): 以前は同期(synchronize)が false を返すと nil を返し、
    /// flush側はそれを「空キューとして書き戻さない」安全策として扱っていた。だが実機では
    /// 書き込みが実際には成功していても synchronize が false を返すことがあり、その場合に
    /// nil を返してしまうと読み出しそのものが常に失敗したことになり、送信待ちキューが
    /// 丸ごと機能しなくなる。そのため synchronize の戻り値に関わらず読み出す(常に配列を返す)
    static func peekAllSynchronizedUnlocked(
        preferencesID: CFString = StudySyncQueue.defaultPreferencesID,
        synchronize: (CFString) -> Bool = CFPreferencesAppSynchronize
    ) -> [StudySyncQueueItem] {
        synchronizedRawItems(preferencesID: preferencesID, synchronize: synchronize).compactMap {
            try? JSONDecoder().decode(StudySyncQueueItem.self, from: $0)
        }
    }

    /// CFPreferencesAppSynchronize を呼び、保留中の書き込みを永続化・最新値の読み直しを促す。
    /// 戻り値(Bool)は失敗の条件にしない(StudySyncAccountData.synchronize と同じ考え方。8-10):
    /// 実機では書き込みが実際には成功していても false を返すことがある(problem P-217 原因2)。
    private static func synchronizedRawItems(
        preferencesID: CFString, synchronize: (CFString) -> Bool
    ) -> [Data] {
        _ = synchronize(preferencesID)
        return (CFPreferencesCopyAppValue(
            StudySyncConstants.pendingQueueKey as CFString, preferencesID
        ) as? [Data]) ?? []
    }

    /// 書き込み後、synchronize の戻り値ではなく読み直した内容が一致するかどうかで成否を判断する
    /// (StudySyncAccountData の writeVerificationFailed と同じ考え方。8-10)
    private static func writeAndVerify(
        _ items: [Data], preferencesID: CFString,
        synchronize: (CFString) -> Bool,
        write: (CFString, CFPropertyList?, CFString) -> Void
    ) -> Bool {
        _ = synchronize(preferencesID)
        write(StudySyncConstants.pendingQueueKey as CFString, items as CFArray, preferencesID)
        let stored = synchronizedRawItems(preferencesID: preferencesID, synchronize: synchronize)
        return stored == items
    }
}

/// 直前の送信失敗の理由(検証画面での表示用。problem P-012: 「送信: false」だけでは
/// 認証失敗(Keychainのトークン不整合)・サーバー拒否(401等)・通信不可のどれかが分からなかった)
enum StudySyncLastSyncError {
    private static let lock = NSLock()
    private static var message: String?

    static func set(_ value: String?) {
        lock.lock()
        message = value
        lock.unlock()
    }

    static func get() -> String? {
        lock.lock()
        defer { lock.unlock() }
        return message
    }
}

/// nativeSync への1回の送信結果の扱い(5-3c-6。functions/src/nativeSync.ts のエラー応答のコメントに対応)。
/// - success: 200。キューから消す(呼び出し元は再度積まない)
/// - retry(reason): 送り直す(500・通信エラー・429 rate_limited・本文が読めない429・それ以外の想定外の
///   応答。いずれも「少し待てば・設定が直れば通る可能性がある」失敗)。キューに残す(印は付けない)
/// - discard(reason): 捨てる(400・413・429 confirmation_limit_exceeded。送り直しても結果が変わらない)。
///   キューに戻さない(理由だけ StudySyncLastSyncError に記録する)
/// - discardStartTooOld(reason): 捨てる(400 start_too_old。10-1e。requirements 12、problem P-027)。
///   discard と同じく送り直しても結果が変わらないが、加えて「記録できなかった」印(App Group。
///   StudySyncSharedState.setStartTooOldNotice)を残す。次に JS がホーム画面を開いたときに
///   取り込んで知らせる
/// - waitingForToken(reason): 401。アプリが setAuthContext で新しいトークンを保存するまで、
///   「トークンを待つ」印を付けてキューに残す(Keychain にトークンが無い場合も同じ扱い。
///   どちらも「有効なトークンが無い」という同じ状態のため)
/// アクセス範囲は internal(8-6e-2a。problem P-170): classifyFailureResponse(internal)の判定結果を
/// テストから直接検証できるようにするための最小の変更。動きは変えない
enum StudySyncPostResult: Equatable {
    case success
    case retry(reason: String)
    case discard(reason: String)
    case discardStartTooOld(reason: String)
    case waitingForToken(reason: String)
}

enum StudySyncAPI {
    /// 操作を nativeSync(Cloud Functions)へ送る。送れなければ応答に応じてキューに積む
    /// (捨てる場合は積まない)。戻り値は送れたか(true=200)
    @discardableResult
    static func send(_ event: StudySyncEvent) async -> Bool {
        do {
            return try await StudySyncAccountGate().withNormalOperation {
                await sendUnlocked(event)
            }
        } catch {
            StudySyncLastSyncError.set("native操作を実行できませんでした。再試行してください")
            return false
        }
    }

    /// Intent等が操作全体のleaseを保持している場合だけ使う。ここでは再取得しない。
    @discardableResult
    static func sendUnlocked(_ event: StudySyncEvent) async -> Bool {
        let result = await post(event)
        return applyAndEnqueueIfNeeded(event: event, result: result)
    }

    /// 次の機会(アプリ起動時・次の操作時)に溜まっていたキューを送り直す。
    /// 「トークンを待つ」印の付いた項目は送らない(印の付いていない項目だけが対象。5-3c-6)
    static func flushQueue() async -> Int {
        do {
            return try await StudySyncAccountGate().withNormalOperation {
                await flushUnlocked { !$0.waitingForToken }
            }
        } catch {
            StudySyncLastSyncError.set("native操作を実行できませんでした。再試行してください")
            return 0
        }
    }

    /// setAuthContext で新しいトークンを保存した直後に呼ぶ(5-3c-6)。その uid の
    /// 「トークンを待つ」印が付いた項目だけを送り直す(ほかの uid の印付き項目はそのまま残す)
    static func flushWaitingForToken(forUid uid: String) async -> Int {
        do {
            return try await StudySyncAccountGate().withNormalOperation {
                await flushUnlocked { $0.waitingForToken && $0.event.uid == uid }
            }
        } catch {
            StudySyncLastSyncError.set("native操作を実行できませんでした。再試行してください")
            return 0
        }
    }

    /// キューを(空にせずに)読み出し、`shouldSend` に合う項目だけを古い順に送る。合わない項目は
    /// そのまま残す。送信を試みて「送り直す」または「トークンを待つ」になった項目が出た時点で、
    /// それ以降の項目は試みずそのまま残す(同じ原因(通信不可・サーバー障害・同じ古いトークン)で
    /// 後続も同じ結果になると見込まれるため。5-3c-6 で決定)。「捨てる」になった項目は残さず、
    /// 後続の項目は引き続き試みる(その項目限りの失敗のため)。
    /// 計算した新しいキューの内容は、最後に1回だけ書き戻す(StudySyncQueue.replaceAll。
    /// 送信中にプロセスが終了しても、書き戻し前であれば元のキューの内容がそのまま残る)
    // 専用account drainも、withAccountOperationのlease内からだけ呼ぶ。
    static func flushUnlocked(
        retainDiscarded: Bool = false,
        matching shouldSend: (StudySyncQueueItem) -> Bool
    ) async -> Int {
        let pending = StudySyncQueue.peekAllSynchronizedUnlocked()
        var sentCount = 0
        var newQueue: [StudySyncQueueItem] = []
        var stopped = false

        for item in pending {
            guard !stopped, shouldSend(item) else {
                newQueue.append(item)
                continue
            }
            let result = await post(item.event)
            switch result {
            case .success:
                sentCount += 1
                StudySyncLastSyncError.set(nil)
            case .retry(let reason):
                StudySyncLastSyncError.set(reason)
                newQueue.append(StudySyncQueueItem(event: item.event, waitingForToken: false))
                stopped = true
            case .waitingForToken(let reason):
                StudySyncLastSyncError.set(reason)
                newQueue.append(StudySyncQueueItem(event: item.event, waitingForToken: true))
                stopped = true
            case .discard(let reason):
                StudySyncLastSyncError.set(reason)
                if retainDiscarded {
                    // account専用では未成功項目を失わず、再試行でも未同期を検出する。
                    newQueue.append(item)
                    stopped = true
                }
                // 通常の既定動作は捨てて後続を引き続き試みる。
            case .discardStartTooOld(let reason):
                // discard と同じ扱いに加え、「記録できなかった」印を残す(10-1e。requirements 12、
                // problem P-027)。この印は App Group に残り、次に JS がホーム画面を開いたときに
                // 取り込んで知らせる(ロック画面から送った分もここを通る)
                StudySyncLastSyncError.set(reason)
                _ = StudySyncSharedState.setStartTooOldNotice(uid: item.event.uid)
                if retainDiscarded {
                    newQueue.append(item)
                    stopped = true
                }
            }
        }

        guard StudySyncQueue.replaceAll(newQueue) else {
            StudySyncLastSyncError.set("nativeキューを保存できませんでした。再試行してください")
            return 0
        }
        return sentCount
    }

    /// post の結果を StudySyncLastSyncError に記録し、必要ならキューに積む。戻り値は送れたか。
    ///
    /// `setStartTooOldNotice` はテスト専用の注入口(10-1e。8-6e-2a と同じ方針): 省略時は
    /// `StudySyncSharedState.setStartTooOldNotice` そのもの(本番の呼び出し元(sendUnlocked)は
    /// 引数を渡していないため挙動は変わらない)。discardStartTooOld のときに呼ぶことと、
    /// 他の discard では呼ばないことを、App Group に触れずに XCTest から確かめるための変更。
    /// アクセス範囲は internal(他の注入口付き関数と同じ理由。動きは変えない)
    @discardableResult
    static func applyAndEnqueueIfNeeded(
        event: StudySyncEvent,
        result: StudySyncPostResult,
        setStartTooOldNotice: (String) -> Bool = StudySyncSharedState.setStartTooOldNotice
    ) -> Bool {
        switch result {
        case .success:
            StudySyncLastSyncError.set(nil)
            return true
        case .retry(let reason):
            StudySyncLastSyncError.set(reason)
            if !StudySyncQueue.enqueue(StudySyncQueueItem(event: event, waitingForToken: false)) {
                StudySyncLastSyncError.set("nativeキューを保存できませんでした。再試行してください")
            }
            return false
        case .waitingForToken(let reason):
            StudySyncLastSyncError.set(reason)
            if !StudySyncQueue.enqueue(StudySyncQueueItem(event: event, waitingForToken: true)) {
                StudySyncLastSyncError.set("nativeキューを保存できませんでした。再試行してください")
            }
            return false
        case .discard(let reason):
            StudySyncLastSyncError.set(reason)
            return false
        case .discardStartTooOld(let reason):
            StudySyncLastSyncError.set(reason)
            _ = setStartTooOldNotice(event.uid)
            return false
        }
    }

    /// `transport` はテスト専用の注入口(8-6e-2a。problem P-170 のレビュー差し戻し): 省略時は
    /// `URLSession.shared.data(for:)` と同じ動き(本番の呼び出し元は全て引数を渡していないため、
    /// 挙動は変わらない)。実際の通信をせずに「通信エラー(throw)→retry」「HTTP応答→
    /// classifyFailureResponse の判定」を XCTest で確かめられるようにするための変更で、
    /// アクセス範囲を internal にした以外はロジックを変えていない
    static func post(
        _ event: StudySyncEvent,
        transport: (URLRequest) async throws -> (Data, URLResponse) = { request in
            try await URLSession.shared.data(for: request)
        }
    ) async -> StudySyncPostResult {
        guard let auth = StudySyncKeychain.readDeviceToken() else {
            // トークンが無い(未発行・ログアウト直後など)のは、401(トークンが無効)と同じ
            // 「有効なトークンが無い」状態なので同じ扱いにする(setAuthContext 後に送り直す)
            return .waitingForToken(reason: "Keychainにデバイストークンが無い(未発行、または書き込み失敗)")
        }
        guard auth.uid == event.uid else {
            // Keychain の uid(今ログイン中のアカウント)と、この操作の uid が異なる。
            // 別アカウントの操作であり、今のトークンでは(新しいトークンに替わっても他人の uid のままなら)
            // 届けられないため、送り直さず捨てる
            return .discard(reason: "Keychainのuidと送信対象のuidが一致しない(別アカウントの操作)")
        }
        guard let body = try? JSONEncoder().encode(event) else {
            return .discard(reason: "イベントのエンコードに失敗した")
        }
        guard let baseURL = StudySyncConstants.nativeSyncBaseURL else {
            studySyncLogger.error("NativeSyncBaseURL が読めない・不正(action=\(event.action.rawValue, privacy: .public))")
            // 設定が直れば送れるようになるため、捨てずに送り直す対象にする
            return .retry(reason: "送信先の設定(Info.plist の NativeSyncBaseURL)が読めない・不正なため送信できない")
        }
        studySyncLogger.info(
            "NativeSyncBaseURL を読めた(host=\(baseURL.host ?? "?", privacy: .public), action=\(event.action.rawValue, privacy: .public))"
        )

        var request = URLRequest(url: baseURL)
        request.httpMethod = "POST"
        request.timeoutInterval = 8
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(auth.token)", forHTTPHeaderField: "Authorization")
        request.httpBody = body

        return await performRequest(request, transport: transport)
    }

    /// `post` から通信部分だけを切り出したもの(8-6e-2a。problem P-170 のレビュー差し戻し)。
    /// Keychain・エンコード・送信先設定の前提は呼び出し元(post)が済ませてから呼ぶ。
    /// Keychain に一切触れないため、XCTest から直接呼んで通信エラー・HTTP応答の分類を
    /// 確かめられる(本物の通信・Keychainのどちらにも触れない)。アクセス範囲は internal。
    /// ロジックは post から移しただけで変えていない
    static func performRequest(
        _ request: URLRequest,
        transport: (URLRequest) async throws -> (Data, URLResponse)
    ) async -> StudySyncPostResult {
        do {
            let (data, response) = try await transport(request)
            guard let http = response as? HTTPURLResponse else {
                return .retry(reason: "HTTPURLResponseを取得できなかった")
            }
            if (200..<300).contains(http.statusCode) {
                return .success
            }
            return classifyFailureResponse(statusCode: http.statusCode, body: data)
        } catch {
            return .retry(reason: "通信エラー: \(error.localizedDescription)")
        }
    }

    /// nativeSync(functions/src/nativeSync.ts)のエラー応答を、送り直す・捨てる・トークンを待つに分ける
    /// (5-3c-6)。応答の形は `{ "error": "<理由>" }`。
    /// アクセス範囲は internal(8-6e-2a。problem P-170): XCTest から直接呼んで再送ルールを確かめるため。
    /// 動きは変えない
    static func classifyFailureResponse(statusCode: Int, body: Data) -> StudySyncPostResult {
        switch statusCode {
        case 401:
            // トークンが無い・ハッシュが不一致・期限切れのいずれも 401(nativeSync.ts)。
            // アプリが setAuthContext で新しいトークンを保存するまで待つ
            return .waitingForToken(reason: "サーバーが 401 を返した(トークンが無効・期限切れ)")
        case 400:
            // start_too_old(開始時刻が24時間以上前。10-1e)だけ、捨てることに加えて
            // 「記録できなかった」印を残す(requirements 12、problem P-027)
            if errorField(from: body) == "start_too_old" {
                return .discardStartTooOld(reason: "サーバーが 400(start_too_old)を返した")
            }
            // invalid_body(本文の形が不正)・goal_not_found(架空の goalId)のいずれも、
            // 送り直しても結果は変わらない(nativeSync.ts のコメント参照)
            return .discard(reason: "サーバーが 400 を返した(本文が不正、または存在しない目標)")
        case 413:
            // payload_too_large。正しい形の本文はこの大きさを超えないため、送り直しても変わらない
            return .discard(reason: "サーバーが 413 を返した(本文が大きすぎる)")
        case 429:
            guard let errorReason = errorField(from: body) else {
                // 本文が読めない(壊れている・空)場合は、原因を区別できないので送り直す側に倒す(5-3c-6 決定)
                return .retry(reason: "サーバーが 429 を返したが、本文から理由を読み取れなかった")
            }
            if errorReason == "confirmation_limit_exceeded" {
                // 確認の上限超え。送り直しても結果は変わらない
                return .discard(reason: "サーバーが 429(confirmation_limit_exceeded)を返した")
            }
            // rate_limited、または未知の理由は、少し待てば通る可能性があるため送り直す
            return .retry(reason: "サーバーが 429(\(errorReason))を返した")
        case 500:
            return .retry(reason: "サーバーが 500 を返した")
        default:
            // nativeSync.ts が返すのは上記のみだが、想定外の応答(502 等)は安全側に倒して送り直す
            return .retry(reason: "サーバーが \(statusCode) を返した")
        }
    }

    /// 応答本文の `{ "error": "..." }` を読む。形が JSON でない・error が文字列でない場合は nil
    private static func errorField(from body: Data) -> String? {
        guard
            let json = try? JSONSerialization.jsonObject(with: body) as? [String: Any],
            let error = json["error"] as? String
        else {
            return nil
        }
        return error
    }
}

/// ロック画面コントロール・ライブアクティビティが参照する「現在の目標ID」等の共有状態。
/// アプリ側(StudySyncModule.swift)が setCurrentGoalId で書き、ロック画面コントロール
/// (targets/widget/StudyControlWidget.swift の StartStudyIntent)が currentGoalId() で読む
enum StudySyncSharedState {
    fileprivate static var defaults: UserDefaults? {
        UserDefaults(suiteName: StudySyncConstants.appGroupIdentifier)
    }

    static func setCurrentGoalId(_ goalId: String?) {
        defaults?.set(goalId, forKey: "studySync.currentGoalId")
    }

    static func currentGoalId() -> String? {
        defaults?.string(forKey: "studySync.currentGoalId")
    }
}

/// 計測中の状態(5-3c-3。requirements 3-2「アプリとロック画面の計測の共有」)。
/// アプリ・ロック画面(ライブアクティビティ・ロック画面コントロール)のどちらで開始した計測でも、
/// App Group に 1 件だけ置く(計測中でなければ存在しない)。どちらからも読み書き・消去できる。
/// shared/studyCheck.ts の CheckedStudySession(JS 側の計測中セッションの形)と対応させてある
/// (sessionId・goalId は StudySyncEvent と同じ役割、startAt・confirmations は epoch ミリ秒)
struct StudySyncActiveSession: Codable, Equatable {
    let sessionId: String
    let uid: String
    let goalId: String
    /// 計測開始時刻(epoch ミリ秒)
    let startAt: Double
    let checkEnabled: Bool
    /// 「勉強中」と応答した時刻(epoch ミリ秒)の配列。順不同
    let confirmations: [Double]
}

extension StudySyncActiveSession {
    /// JS(ExpoModulesCore)へ渡すための辞書形式。`[String: Any]` はそのまま JS のオブジェクトに変換される
    /// (expo-iap の fetchProducts 等と同じ、ExpoModulesCore が提供する Dictionary の AnyArgument 対応)
    func asDictionary() -> [String: Any] {
        [
            "sessionId": sessionId,
            "uid": uid,
            "goalId": goalId,
            "startAt": startAt,
            "checkEnabled": checkEnabled,
            "confirmations": confirmations,
        ]
    }

    /// JS から受け取った辞書を検査し、妥当な値なら StudySyncActiveSession を作る。
    /// 必須項目が無い・型が違う・confirmations に数値でない要素がある場合は nil
    /// (呼び出し元の StudySyncModule.setActiveSession が false を返し、書き込みを断る。5-3c-3)
    init?(dictionary: [String: Any]) {
        guard
            let sessionId = dictionary["sessionId"] as? String, !sessionId.isEmpty,
            let uid = dictionary["uid"] as? String, !uid.isEmpty,
            let goalId = dictionary["goalId"] as? String, !goalId.isEmpty,
            let startAt = dictionary["startAt"] as? Double, startAt.isFinite,
            let checkEnabled = dictionary["checkEnabled"] as? Bool
        else {
            return nil
        }
        let confirmationsRaw = dictionary["confirmations"] as? [Any] ?? []
        let confirmations = confirmationsRaw.compactMap { $0 as? Double }.filter { $0.isFinite }
        guard confirmations.count == confirmationsRaw.count else {
            // 数値でない要素があった(壊れた入力)。全体を不正として扱う
            return nil
        }
        self.sessionId = sessionId
        self.uid = uid
        self.goalId = goalId
        self.startAt = startAt
        self.checkEnabled = checkEnabled
        self.confirmations = confirmations
    }
}

/// ロック画面から開始した計測の「勉強中？」確認の通知(5-3c-4。requirements 3-2)。
/// JS 側(src/features/timer/studyCheckNotifications.ts)とまったく同じ識別子・カテゴリ・アクション・
/// 文言を使う(通知センター・ロック画面には区別がないため、どちらから予約しても同じ見え方・同じ
/// アクションの応答の受け取り方になる必要がある)。カテゴリ(STUDY_CHECK)・アクション
/// (STUDY_CHECK_CONFIRM)自体の登録は JS 側(configureStudyCheckNotifications)が行うため、
/// ここでは登録しない
enum StudySyncCheckNotification {
    /// 通知のアクションのカテゴリ識別子(JS の STUDY_CHECK_CATEGORY_IDENTIFIER と同じ)
    static let categoryIdentifier = "STUDY_CHECK"
    /// 予約する通知の識別子(JS の STUDY_CHECK_NOTIFICATION_IDENTIFIER と同じ。固定値なので
    /// 同じ識別子で予約し直すと置き換わる)
    static let notificationIdentifier = "study-check-notification"
    /// 本番の「勉強中？」確認の間隔(計測開始から120分ごと。requirements 3-2。2026-12-09 に60分から
    /// 変更。3-14。shared/studyCheck.ts の STUDY_CHECK_INTERVAL_MS と同じ値)
    static let productionIntervalSeconds: TimeInterval = 120 * 60

    /// 実際に通知の予約で使う間隔。開発ビルド(#if DEBUG)だけ、5-3e-2 の開発用の上書き設定
    /// (StudySyncSharedState.checkDevOverride)があれば使う。本番ビルドでは必ず
    /// productionIntervalSeconds を使う(#if DEBUG の外では上書き設定自体を読まない)
    static var firstCheckIntervalSeconds: TimeInterval {
        #if DEBUG
        if let override = StudySyncSharedState.checkDevOverride() {
            return override.intervalMs / 1000
        }
        #endif
        return productionIntervalSeconds
    }

    /// 計測開始から `firstCheckIntervalSeconds` 後に通知を1件予約する(既存の予約があれば置き換える)
    static func scheduleFirstCheck(uid: String) async {
        guard !uid.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        let content = UNMutableNotificationContent()
        content.title = "勉強中？"
        content.categoryIdentifier = categoryIdentifier
        content.userInfo["uid"] = uid
        let trigger = UNTimeIntervalNotificationTrigger(
            timeInterval: firstCheckIntervalSeconds,
            repeats: false
        )
        let request = UNNotificationRequest(
            identifier: notificationIdentifier,
            content: content,
            trigger: trigger
        )
        try? await UNUserNotificationCenter.current().add(request)
    }

    /// 予約中の確認の通知を取り消す(予約がなくても安全に呼べる)
    static func cancel() {
        UNUserNotificationCenter.current().removePendingNotificationRequests(
            withIdentifiers: [notificationIdentifier]
        )
    }
}

/// 1回の計測が16時間(STUDY_TIME_LIMIT_MS)に達して自動で止まったことを知らせる通知
/// (10-1d。requirements 12, problem P-027)。JS 側(src/features/timer/studyCheckNotifications.ts の
/// STUDY_TIME_LIMIT_NOTIFICATION_IDENTIFIER)とまったく同じ識別子・文言を使う(通知センターには
/// どちらから予約したかの区別がないため)。「勉強中?」確認の通知(StudySyncCheckNotification)とは
/// 別の識別子にすることで、互いに消し合わない。確認 ON/OFF に関わらず、計測を開始したら必ず予約する
enum StudySyncTimeLimitNotification {
    /// 予約する通知の識別子(JS の STUDY_TIME_LIMIT_NOTIFICATION_IDENTIFIER と同じ)
    static let notificationIdentifier = "study-time-limit-notification"
    /// 1回の計測の上限(16時間)。shared/studyCheck.ts の STUDY_TIME_LIMIT_MS(ミリ秒)と同じ値
    static let timeLimitIntervalSeconds: TimeInterval = 16 * 60 * 60

    /// 計測の開始時刻(startedAt)から timeLimitIntervalSeconds 後に通知を1件予約する
    /// (既存の予約があれば置き換える)
    static func schedule(startedAt: Date) async {
        let content = UNMutableNotificationContent()
        content.title = "16時間がたちました"
        content.body = "計測を自動で止めました。続けるときはもう一度開始してください。"
        let fireAt = startedAt.addingTimeInterval(timeLimitIntervalSeconds)
        let seconds = max(1, fireAt.timeIntervalSinceNow)
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: seconds, repeats: false)
        let request = UNNotificationRequest(
            identifier: notificationIdentifier,
            content: content,
            trigger: trigger
        )
        try? await UNUserNotificationCenter.current().add(request)
    }

    /// 予約中の16時間の上限の通知を取り消す(予約がなくても安全に呼べる)
    static func cancel() {
        UNUserNotificationCenter.current().removePendingNotificationRequests(
            withIdentifiers: [notificationIdentifier]
        )
    }
}

/// ロック画面(ライブアクティビティの停止ボタン。StopStudyIntent)で止めた最後の計測
/// (5-3c-5a。requirements 3-2「ロック画面で止めたあとにアプリを開いたときは…」)。
/// アプリが次に開かれたとき(5-3c-5b)に、この sessionId・stopAt を使って端末内の記録を
/// 「止まった計測」として取り込む。1 件だけ(上書き)
struct StudySyncLastLockscreenStop: Codable, Equatable {
    let sessionId: String
    /// ロック画面で止めた時刻(epoch ミリ秒)
    let stopAt: Double
}

extension StudySyncLastLockscreenStop {
    func asDictionary() -> [String: Any] {
        ["sessionId": sessionId, "stopAt": stopAt]
    }
}

extension StudySyncSharedState {
    private static let activeSessionKey = "studySync.activeSession.v1"
    /// 確認 ON/OFF の設定を覚えておく値(計測中の状態とは別に持つ。requirements 3-2:
    /// 「確認の ON/OFF は、アプリが端末に覚えておいた設定を使う」。ロック画面から計測を開始したとき
    /// (5-3c-4)に、計測中でなくてもこの設定を読めるようにするため、活動中の状態(activeSessionKey)とは
    /// 別のキーにする
    private static let checkEnabledSettingKey = "studySync.checkEnabledSetting.v1"
    /// ロック画面で止めた最後の計測(StudySyncLastLockscreenStop)を置くキー(5-3c-5a)
    private static let lastLockscreenStopKey = "studySync.lastLockscreenStop.v1"

    static func activeSession() -> StudySyncActiveSession? {
        guard let data = defaults?.data(forKey: activeSessionKey) else { return nil }
        return try? JSONDecoder().decode(StudySyncActiveSession.self, from: data)
    }

    /// 書き込みに成功したら true。JSON へのエンコードに失敗した場合(通常発生しない)は false
    @discardableResult
    static func setActiveSession(_ session: StudySyncActiveSession) -> Bool {
        guard let data = try? JSONEncoder().encode(session) else { return false }
        defaults?.set(data, forKey: activeSessionKey)
        return true
    }

    static func clearActiveSession() {
        defaults?.removeObject(forKey: activeSessionKey)
    }

    /// 初期値は ON(true)。requirements 3-2「勉強中？」確認(初期値ON)
    static func checkEnabledSetting() -> Bool {
        guard let defaults, defaults.object(forKey: checkEnabledSettingKey) != nil else {
            return true
        }
        return defaults.bool(forKey: checkEnabledSettingKey)
    }

    static func setCheckEnabledSetting(_ enabled: Bool) {
        defaults?.set(enabled, forKey: checkEnabledSettingKey)
    }

    /// ロック画面で止めた最後の計測を読む。無ければ nil
    static func lastLockscreenStop() -> StudySyncLastLockscreenStop? {
        guard let data = defaults?.data(forKey: lastLockscreenStopKey) else { return nil }
        return try? JSONDecoder().decode(StudySyncLastLockscreenStop.self, from: data)
    }

    /// 書き込みに成功したら true。JSON へのエンコードに失敗した場合(通常発生しない)は false
    @discardableResult
    static func setLastLockscreenStop(_ stop: StudySyncLastLockscreenStop) -> Bool {
        guard let data = try? JSONEncoder().encode(stop) else { return false }
        // UIDのない通常書込は、同じ値でも以前の所有receiptを引き継がない。
        do {
            try StudySyncAccountData.invalidateOwnerReceipt(field: .lastLockscreenStop)
            defaults?.set(data, forKey: lastLockscreenStopKey)
            return true
        } catch {
            return false
        }
    }

    /// callerが保持するnormal lease内で、新しい停止値だけを元sessionのUIDへ帰属させる。
    @discardableResult
    static func setLastLockscreenStop(_ stop: StudySyncLastLockscreenStop, uid: String) -> Bool {
        guard !uid.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
            let data = try? JSONEncoder().encode(stop)
        else { return false }
        do {
            try StudySyncAccountData.invalidateOwnerReceipt(field: .lastLockscreenStop)
            defaults?.set(data, forKey: lastLockscreenStopKey)
            try StudySyncAccountData.recordOwnerReceipt(
                field: .lastLockscreenStop, uid: uid, value: data
            )
            return true
        } catch {
            return false
        }
    }

    static func clearLastLockscreenStop() {
        defaults?.removeObject(forKey: lastLockscreenStopKey)
    }

    /// 開始時刻が24時間以上前のためサーバーに記録できなかった計測の uid を置くキー(10-1e。
    /// requirements 12、problem P-027)。StudySyncAccountData.Field.startTooOldNotice と同じ値
    private static let startTooOldNoticeKey = "studySync.startTooOldNotice.v1"

    /// 開始時刻が24時間以上前のため記録できなかった計測の uid を読む。無ければ nil
    static func startTooOldNoticeUid() -> String? {
        defaults?.string(forKey: startTooOldNoticeKey)
    }

    /// nativeSync が 400 start_too_old を返したときに呼ぶ(StudySyncAPI の discard 経路から)。
    /// setLastLockscreenStop(_:uid:) と同じ形(invalidate→write→record)。呼び出し元が既に
    /// StudySyncAccountGate の lease を保持している前提(ここでは gate を取得し直さない)
    @discardableResult
    static func setStartTooOldNotice(uid: String) -> Bool {
        guard !uid.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
        do {
            try StudySyncAccountData.invalidateOwnerReceipt(field: .startTooOldNotice)
            defaults?.set(uid, forKey: startTooOldNoticeKey)
            try StudySyncAccountData.recordOwnerReceipt(field: .startTooOldNotice, uid: uid, value: uid)
            return true
        } catch {
            return false
        }
    }

    /// JS が端末の印(AsyncStorage)に取り込んだ後に呼ぶ(StudySyncModule.clearStartTooOldNotice)
    static func clearStartTooOldNotice() {
        defaults?.removeObject(forKey: startTooOldNoticeKey)
    }

    #if DEBUG
    /// 開発ビルド専用(5-3e-2。problem P-011 (3)): 「勉強中？」確認の間隔・応答期限の上書き設定を置くキー。
    /// #if DEBUG の外(本番ビルド)ではこのキー自体を読み書きしない
    private static let checkDevOverrideKey = "studySync.checkDevOverride.v1"

    /// 開発ビルド専用の上書き設定を読む。無ければ nil
    static func checkDevOverride() -> StudySyncCheckDevOverride? {
        guard let data = defaults?.data(forKey: checkDevOverrideKey) else { return nil }
        return try? JSONDecoder().decode(StudySyncCheckDevOverride.self, from: data)
    }

    /// 開発ビルド専用の上書き設定を書く。nil を渡すと消す(本番の値に戻す)
    static func setCheckDevOverride(_ override: StudySyncCheckDevOverride?) {
        guard let defaults else { return }
        guard let override else {
            defaults.removeObject(forKey: checkDevOverrideKey)
            return
        }
        guard let data = try? JSONEncoder().encode(override) else { return }
        defaults.set(data, forKey: checkDevOverrideKey)
    }
    #endif
}

#if DEBUG
/// 開発ビルド専用(5-3e-2): 「勉強中？」確認の間隔・応答期限の開発用の上書き設定(ミリ秒)。
/// App Group に置き、アプリ(JS。src/features/timer/studyCheckDevOverride.ts)・ロック画面から開始した
/// ときの通知の予約(StudySyncCheckNotification)の両方から読む。#if DEBUG でくくっているため、
/// 本番ビルド(Release)にはこの型・読み書きの関数自体が存在しない
struct StudySyncCheckDevOverride: Codable, Equatable {
    let intervalMs: Double
    let responseWindowMs: Double
}
#endif

// MARK: - 9-1d: 達成・未達成の通知(ロック画面コントロールから計測を始めた/止めたとき)

/// 日本時間(Asia/Tokyo)固定オフセット(UTC+9)の日付計算(shared/date.ts の Swift 版。9-1d。
/// requirements 11「9-1 の詳しい仕様」)。日本は 1952年以降夏時間を実施していないため、UTC+9
/// 固定で計算する前提は shared と同じ。ActivityKit を使わないため native-tests の XCTest(macOS)で
/// 動かせる
enum JstAchievementDate {
    static let offsetMs: Double = 9 * 60 * 60 * 1000
    static let msPerDay: Double = 24 * 60 * 60 * 1000

    private static var utcCalendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        return calendar
    }

    /// 'YYYY-MM-DD' の年月日(実在する日付のときだけ非 nil。shared の parseDateKey と同じ検査)
    private static func components(ofDateKey key: String) -> (year: Int, month: Int, day: Int)? {
        let parts = key.split(separator: "-", omittingEmptySubsequences: false)
        guard parts.count == 3, parts[0].count == 4, parts[1].count == 2, parts[2].count == 2,
            let year = Int(parts[0]), let month = Int(parts[1]), let day = Int(parts[2])
        else { return nil }
        var comps = DateComponents()
        comps.year = year
        comps.month = month
        comps.day = day
        guard let date = utcCalendar.date(from: comps) else { return nil }
        let recomposed = utcCalendar.dateComponents([.year, .month, .day], from: date)
        guard recomposed.year == year, recomposed.month == month, recomposed.day == day else {
            return nil
        }
        return (year, month, day)
    }

    /// 正しい形式かつ実在する日付の 'YYYY-MM-DD' か(shared の isValidDateKey と同じ)
    static func isValidDateKey(_ key: String) -> Bool {
        components(ofDateKey: key) != nil
    }

    /// 'YYYY-MM-DD' → その日の 0:00(日本時間)の epoch ミリ秒。不正な日付キーは nil
    static func startOfDayMs(_ key: String) -> Double? {
        guard let parsed = components(ofDateKey: key) else { return nil }
        var comps = DateComponents()
        comps.year = parsed.year
        comps.month = parsed.month
        comps.day = parsed.day
        guard let utcMidnight = utcCalendar.date(from: comps) else { return nil }
        return utcMidnight.timeIntervalSince1970 * 1000 - offsetMs
    }

    /// 'YYYY-MM-DD' → 翌日 0:00(日本時間)の epoch ミリ秒
    static func startOfNextDayMs(_ key: String) -> Double? {
        startOfDayMs(key).map { $0 + msPerDay }
    }

    /// epoch ミリ秒 → その時刻の日本時間の 'YYYY-MM-DD'
    static func dateKey(fromEpochMs ms: Double) -> String {
        let shifted = Date(timeIntervalSince1970: (ms + offsetMs) / 1000)
        let comps = utcCalendar.dateComponents([.year, .month, .day], from: shifted)
        return String(format: "%04d-%02d-%02d", comps.year ?? 0, comps.month ?? 0, comps.day ?? 0)
    }

    /// to − from の日数(同じ日なら0、from が翌日なら-1)。どちらかが不正な日付キーなら nil
    static func diffDays(from: String, to: String) -> Int? {
        guard let fromMs = startOfDayMs(from), let toMs = startOfDayMs(to) else { return nil }
        return Int(((toMs - fromMs) / msPerDay).rounded())
    }
}

/// 達成・未達成の通知の計算(shared/achievementNotification.ts の Swift 版。9-1d。
/// requirements 11「9-1 の詳しい仕様」)。ActivityKit を使わないため native-tests の XCTest(macOS)で
/// 動かせる。shared 側と同じ結果になることを同じ例で確かめている
/// (native-tests/gokaku-shared-tests/Tests/GokakuSharedCoreTests/AchievementNotificationCoreTests.swift)
enum AchievementNotificationCore {
    /// 23:00(日本時間)の、その日の 0:00 からの分数(shared と同じ値)
    static let missedNotificationBaseMinutes: Double = 23 * 60
    static let msPerMinute: Double = 60 * 1000

    /// shared の calculateAchievementNotificationTime と同じ
    static func calculateAchievementNotificationTime(
        sessionStartAtMs: Double,
        todaySoFarMinutes: Int,
        minDailyMinutes: Int
    ) -> Double? {
        guard todaySoFarMinutes < minDailyMinutes else { return nil }
        let remainingMinutes = Double(minDailyMinutes - todaySoFarMinutes)
        let candidate = sessionStartAtMs + remainingMinutes * msPerMinute
        guard let nextDayStart = JstAchievementDate.startOfNextDayMs(
            JstAchievementDate.dateKey(fromEpochMs: sessionStartAtMs)
        ) else { return nil }
        guard candidate < nextDayStart else { return nil }
        return candidate
    }

    /// shared の shouldSendAchievementStreakNotification と同じ
    static func shouldSendAchievementStreakNotification(streakDays: Int) -> Bool {
        streakDays > 0 && streakDays % 5 == 0
    }

    /// shared の buildAchievementStreakNotification と同じ文面
    static func buildAchievementStreakNotification(streakDays: Int) -> (title: String, body: String) {
        (
            title: "\(streakDays)日連続達成！",
            body: "最低勉強時間を\(streakDays)日連続で達成しました。この調子で合格まで積み上げましょう"
        )
    }

    /// shared の splitHoursMinutes と同じ(分 → 時間・分)
    static func splitHoursMinutes(_ totalMinutes: Int) -> (hours: Int, minutes: Int) {
        (totalMinutes / 60, totalMinutes % 60)
    }

    /// shared の buildMissedStudyNotification と同じ文面
    static func buildMissedStudyNotification(minDailyMinutes: Int) -> (title: String, body: String) {
        let parts = splitHoursMinutes(minDailyMinutes)
        return (
            title: "まだ間に合います",
            body: "今日の最低勉強時間(\(parts.hours)時間\(parts.minutes)分)にまだ届いていません。今から始めましょう"
        )
    }

    /// shared の calculateMissedNotificationTime と同じ。date・startDate・examDate が不正な
    /// 日付キーの場合は nil(呼び出し元は安全側=何もしない、として扱う)
    static func calculateMissedNotificationTime(
        date: String,
        startDate: String,
        examDate: String,
        minDailyMinutes: Int,
        nowMs: Double,
        alreadyMet: Bool,
        achievementTimeMs: Double?
    ) -> Double? {
        guard
            let diffFromStart = JstAchievementDate.diffDays(from: startDate, to: date),
            let diffFromExam = JstAchievementDate.diffDays(from: examDate, to: date),
            let dateStart = JstAchievementDate.startOfDayMs(date)
        else { return nil }
        guard diffFromStart >= 0, diffFromExam < 0 else { return nil }

        let fixedAt = dateStart + (missedNotificationBaseMinutes - Double(minDailyMinutes)) * msPerMinute
        guard nowMs <= fixedAt else { return nil }
        guard !alreadyMet else { return nil }
        if let achievementTimeMs, achievementTimeMs <= fixedAt { return nil }
        return fixedAt
    }
}

/// 達成・未達成の通知をロック画面コントロールから予約するために必要な値(9-1d。requirements 11
/// 「9-1 の詳しい仕様」)。アプリ(JS。achievementNotificationSync.ts の syncAchievementNotifications)が
/// 開始・停止・アプリを開いたとき・設定や最低勉強時間を変えたときに App Group に 1 件だけ置く(上書き)。
/// ログアウト・アカウント削除・目標の変更では消す(StudySyncModule.clearAchievementNotificationState)
struct StudySyncAchievementNotificationState: Codable, Equatable {
    /// 計測を始める時点までの、今日(日本時間)の勉強時間の合計(分)
    let todaySoFarMinutes: Int
    /// 1日の最低勉強時間(分)
    let minDailyMinutes: Int
    /// 今日を除く、それまでの連続の日数(今日に届けば +1 した値が「連続の日数」になる)
    let streakDaysExcludingToday: Int
    /// 「達成・未達成のお知らせ」設定(users/{uid}.achievementNoticeEnabled)
    let noticeEnabled: Bool
    /// 通知の許可があるか(isNotificationPermissionGranted と同じ判定)
    let notificationPermissionGranted: Bool
    /// 判定する日の範囲(目標の開始日。'YYYY-MM-DD')
    let startDate: String
    /// 判定する日の範囲(試験日。この日は判定しない。'YYYY-MM-DD')
    let examDate: String
    /// この値をアプリが書いた時点の日本時間の日付キー('YYYY-MM-DD')。todaySoFarMinutes・
    /// streakDaysExcludingToday がどの日のものかを表す。
    ///
    /// レビュー差し戻し(9-1d): この値が無いと、アプリを長時間開かないまま別の日にロック画面
    /// コントロールで計測を始めたとき、古い日の todaySoFarMinutes・streakDaysExcludingToday を
    /// 今日のものとして扱ってしまい、誤った達成の通知を予約し・今日の未達成の通知を誤って
    /// 取り消すおそれがあった(例: 12-15 に書かれた値のまま 12-17 にロック画面から開始)。
    /// StudySyncAchievementNotificationHandler は、この値が「今日」と一致するときだけ使う
    let writtenForDate: String
    /// writtenForDate の日(今日)が休みの曜日(restSchedule)か(9-3h・9-3i。requirements 11
    /// 「9-3 の詳しい仕様」616行)。JS(achievementNotificationSync.ts)が todayIsRestDay として書く。
    /// StudySyncAchievementNotificationHandler は、この値が true で writtenForDate が今日なら
    /// 達成・未達成の通知を予約せず取り消す
    let todayIsRestDay: Bool

    init(
        todaySoFarMinutes: Int,
        minDailyMinutes: Int,
        streakDaysExcludingToday: Int,
        noticeEnabled: Bool,
        notificationPermissionGranted: Bool,
        startDate: String,
        examDate: String,
        writtenForDate: String,
        todayIsRestDay: Bool
    ) {
        self.todaySoFarMinutes = todaySoFarMinutes
        self.minDailyMinutes = minDailyMinutes
        self.streakDaysExcludingToday = streakDaysExcludingToday
        self.noticeEnabled = noticeEnabled
        self.notificationPermissionGranted = notificationPermissionGranted
        self.startDate = startDate
        self.examDate = examDate
        self.writtenForDate = writtenForDate
        self.todayIsRestDay = todayIsRestDay
    }

    private enum CodingKeys: String, CodingKey {
        case todaySoFarMinutes, minDailyMinutes, streakDaysExcludingToday, noticeEnabled,
            notificationPermissionGranted, startDate, examDate, writtenForDate, todayIsRestDay
    }

    /// 1.0.2 以前のアプリが書いた値(todayIsRestDay キーが無い)も読めるように、そのキーだけ
    /// 無ければ false として読む(9-3i)。それ以外のキーは今まで通り必須
    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        todaySoFarMinutes = try container.decode(Int.self, forKey: .todaySoFarMinutes)
        minDailyMinutes = try container.decode(Int.self, forKey: .minDailyMinutes)
        streakDaysExcludingToday = try container.decode(Int.self, forKey: .streakDaysExcludingToday)
        noticeEnabled = try container.decode(Bool.self, forKey: .noticeEnabled)
        notificationPermissionGranted = try container.decode(Bool.self, forKey: .notificationPermissionGranted)
        startDate = try container.decode(String.self, forKey: .startDate)
        examDate = try container.decode(String.self, forKey: .examDate)
        writtenForDate = try container.decode(String.self, forKey: .writtenForDate)
        todayIsRestDay = try container.decodeIfPresent(Bool.self, forKey: .todayIsRestDay) ?? false
    }
}

extension StudySyncAchievementNotificationState {
    /// JS から受け取った辞書を検査し、妥当な値なら作る(StudySyncActiveSession.init?(dictionary:) と
    /// 同じ考え方。JS の数値は Double で届くため、整数値であることも確かめてから Int にする)
    init?(dictionary: [String: Any]) {
        func nonNegativeInt(_ raw: Any?) -> Int? {
            guard let value = raw as? Double, value.isFinite, value >= 0, value == value.rounded()
            else { return nil }
            return Int(value)
        }
        guard
            let todaySoFarMinutes = nonNegativeInt(dictionary["todaySoFarMinutes"]),
            let minDailyMinutes = nonNegativeInt(dictionary["minDailyMinutes"]),
            let streakDaysExcludingToday = nonNegativeInt(dictionary["streakDaysExcludingToday"]),
            let noticeEnabled = dictionary["noticeEnabled"] as? Bool,
            let notificationPermissionGranted = dictionary["notificationPermissionGranted"] as? Bool,
            let startDate = dictionary["startDate"] as? String, JstAchievementDate.isValidDateKey(startDate),
            let examDate = dictionary["examDate"] as? String, JstAchievementDate.isValidDateKey(examDate),
            let writtenForDate = dictionary["writtenForDate"] as? String,
            JstAchievementDate.isValidDateKey(writtenForDate),
            let todayIsRestDay = dictionary["todayIsRestDay"] as? Bool
        else {
            return nil
        }
        self.todaySoFarMinutes = todaySoFarMinutes
        self.minDailyMinutes = minDailyMinutes
        self.streakDaysExcludingToday = streakDaysExcludingToday
        self.noticeEnabled = noticeEnabled
        self.notificationPermissionGranted = notificationPermissionGranted
        self.startDate = startDate
        self.examDate = examDate
        self.writtenForDate = writtenForDate
        self.todayIsRestDay = todayIsRestDay
    }
}

extension StudySyncSharedState {
    private static let achievementNotificationStateKey = "studySync.achievementNotificationState.v1"

    /// 達成・未達成の通知をロック画面コントロールから予約するために必要な値を読む。無ければ nil
    static func achievementNotificationState() -> StudySyncAchievementNotificationState? {
        guard let data = defaults?.data(forKey: achievementNotificationStateKey) else { return nil }
        return try? JSONDecoder().decode(StudySyncAchievementNotificationState.self, from: data)
    }

    /// 新値の書き込みだけを明示 uid に帰属させる(setLastLockscreenStop(_:uid:) と同じ形)
    @discardableResult
    static func setAchievementNotificationState(
        _ state: StudySyncAchievementNotificationState, uid: String
    ) -> Bool {
        guard !uid.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
            let data = try? JSONEncoder().encode(state)
        else { return false }
        do {
            try StudySyncAccountData.invalidateOwnerReceipt(field: .achievementNotificationState)
            defaults?.set(data, forKey: achievementNotificationStateKey)
            try StudySyncAccountData.recordOwnerReceipt(
                field: .achievementNotificationState, uid: uid, value: data
            )
            return true
        } catch {
            return false
        }
    }

    /// 達成・未達成の通知の予約に使う値を消す(receipt の無効化は呼び出し側=
    /// StudySyncModule.clearAchievementNotificationState の役目。clearLastLockscreenStop と同じ形)
    static func clearAchievementNotificationState() {
        defaults?.removeObject(forKey: achievementNotificationStateKey)
    }
}

/// ロック画面コントロールから計測を開始・停止したときの、達成の通知の予約・取り消し(9-1d。
/// requirements 11「9-1 の詳しい仕様」)。JS 側(src/features/timer/achievementNotificationScheduler.ts の
/// ACHIEVEMENT_NOTIFICATION_IDENTIFIER)とまったく同じ識別子を使う(どちらから予約しても同じ通知として
/// 扱われ、後から予約し直すと置き換わる)
enum StudySyncAchievementStreakNotification {
    static let identifier = "achievement-streak-notification"

    static func schedule(atMs: Double, nowMs: Double, streakDays: Int) async {
        let content = UNMutableNotificationContent()
        let built = AchievementNotificationCore.buildAchievementStreakNotification(streakDays: streakDays)
        content.title = built.title
        content.body = built.body
        let seconds = max((atMs - nowMs) / 1000, 1)
        let request = UNNotificationRequest(
            identifier: identifier,
            content: content,
            trigger: UNTimeIntervalNotificationTrigger(timeInterval: seconds, repeats: false)
        )
        try? await UNUserNotificationCenter.current().add(request)
    }

    static func cancel() {
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [identifier])
    }
}

/// 未達成の通知(9-1d はロック画面から始めた/止めたときの「今日」の分だけを扱う。それ以外の日を
/// 含む30日分の予約し直しは JS 側(9-1c。アプリを開いたとき等)の役目のまま)。JS 側の
/// MISSED_NOTIFICATION_IDENTIFIER_PREFIX とまったく同じ識別子を使う
enum StudySyncMissedStudyNotification {
    private static let identifierPrefix = "missed-study-notification-"

    static func identifier(forDate date: String) -> String {
        "\(identifierPrefix)\(date)"
    }

    static func schedule(date: String, atMs: Double, nowMs: Double, minDailyMinutes: Int) async {
        let content = UNMutableNotificationContent()
        let built = AchievementNotificationCore.buildMissedStudyNotification(minDailyMinutes: minDailyMinutes)
        content.title = built.title
        content.body = built.body
        let seconds = max((atMs - nowMs) / 1000, 1)
        let request = UNNotificationRequest(
            identifier: identifier(forDate: date),
            content: content,
            trigger: UNTimeIntervalNotificationTrigger(timeInterval: seconds, repeats: false)
        )
        try? await UNUserNotificationCenter.current().add(request)
    }

    static func cancel(date: String) {
        UNUserNotificationCenter.current().removePendingNotificationRequests(
            withIdentifiers: [identifier(forDate: date)]
        )
    }
}

/// ロック画面コントロールで計測を開始・停止したとき(targets/_shared/StudyLiveActivityIntent.swift の
/// StartStudyIntent・StopStudyIntent)に、達成・未達成の通知を予約・取り消しする(9-1d。requirements 11
/// 「9-1 の詳しい仕様」)。
///
/// 各関数の readState・writeState・schedule*・cancel* は XCTest からの差し替え用(既定値は本番の実装。
/// App Group(StudySyncSharedState)・UNUserNotificationCenter に実際に触れる)。
/// native-tests/gokaku-shared-tests の AchievementNotificationHandlerTests がこの差し替えを使い、
/// 本物の App Group・通知センターに触れずに判断ロジック(古い値の扱い・書き戻し)を確かめる
enum StudySyncAchievementNotificationHandler {
    /// 計測を開始したとき。アプリが App Group に書いておいた値
    /// (StudySyncSharedState.achievementNotificationState)が無い・設定が OFF・通知の許可が無ければ
    /// 何もしない。
    ///
    /// レビュー差し戻し(9-1d): 書かれた値の日付(writtenForDate)が今日(日本時間)と違えば、
    /// 古い値として安全側に倒す(達成の通知を予約しない。今日の未達成の通知の取り消しも行わない
    /// =アプリが予約した分をそのまま残す)
    ///
    /// 9-3i(requirements 11「9-3 の詳しい仕様」616行): writtenForDate が今日で todayIsRestDay が
    /// true(今日が休みの曜日)なら、達成・未達成のどちらの通知も予約せず、取り消す
    static func handleMeasurementStart(
        startedAt: Date,
        readState: () -> StudySyncAchievementNotificationState? = StudySyncSharedState.achievementNotificationState,
        scheduleAchievement: (Double, Double, Int) async -> Void = StudySyncAchievementStreakNotification.schedule,
        cancelAchievement: () -> Void = StudySyncAchievementStreakNotification.cancel,
        cancelMissed: (String) -> Void = StudySyncMissedStudyNotification.cancel
    ) async {
        guard let state = readState(), state.noticeEnabled, state.notificationPermissionGranted else { return }

        let startedAtMs = startedAt.timeIntervalSince1970 * 1000
        let today = JstAchievementDate.dateKey(fromEpochMs: startedAtMs)
        guard state.writtenForDate == today else {
            // 古い値(別の日にアプリが書いた値)。何もしない(達成の通知を予約しない・
            // 今日の未達成の通知の取り消し/予約し直しも行わない)
            return
        }

        guard !state.todayIsRestDay else {
            // 今日は休みの曜日。達成・未達成のどちらも予約せず、取り消す(9-3i)
            cancelAchievement()
            cancelMissed(today)
            return
        }

        let achievementTime = AchievementNotificationCore.calculateAchievementNotificationTime(
            sessionStartAtMs: startedAtMs,
            todaySoFarMinutes: state.todaySoFarMinutes,
            minDailyMinutes: state.minDailyMinutes
        )
        guard let achievementTime else {
            cancelAchievement()
            return
        }

        let streakDays = state.streakDaysExcludingToday + 1
        if AchievementNotificationCore.shouldSendAchievementStreakNotification(streakDays: streakDays) {
            await scheduleAchievement(achievementTime, startedAtMs, streakDays)
        } else {
            cancelAchievement()
        }

        // 今日の未達成の通知(JS が9-1cで予約済み)は、達成がその時刻より前に届くなら取り消す
        // (requirements 11「届く時刻がその通知の時刻より前なら、取り消す」)
        let missedTime = AchievementNotificationCore.calculateMissedNotificationTime(
            date: today, startDate: state.startDate, examDate: state.examDate,
            minDailyMinutes: state.minDailyMinutes, nowMs: startedAtMs,
            alreadyMet: false, achievementTimeMs: achievementTime
        )
        if missedTime == nil {
            cancelMissed(today)
        }
    }

    /// 計測を停止したとき。達成の通知は常に取り消す。
    ///
    /// レビュー差し戻し(9-1d): 書かれた値の日付(writtenForDate)が今日(日本時間)と違えば、
    /// 古い値として安全側に倒す(今日の未達成の通知の取り消し・予約し直しを行わない。
    /// todaySoFarMinutes の書き戻しも行わない=どの日の合計か分からないため)。
    /// 日付が同じなら、この計測した分(sessionStartAt 〜 stoppedAt)を todaySoFarMinutes に足して
    /// App Group に書き戻す(同じ日にもう一度ロック画面から始めたとき、合計が正しくなるように)。
    /// その上で、今日まだ最低勉強時間に届いていなければ今日の未達成の通知を予約し直す
    /// (時刻を過ぎていなければ)
    ///
    /// 9-3i(requirements 11「9-3 の詳しい仕様」616行): writtenForDate が今日で todayIsRestDay が
    /// true(今日が休みの曜日)なら、今日の未達成の通知も取り消し、書き戻し・予約し直しは行わない
    /// (達成の通知は上の cancelAchievement() で常に取り消し済み)
    static func handleMeasurementStop(
        uid: String,
        sessionStartAt: Date,
        stoppedAt: Date,
        readState: () -> StudySyncAchievementNotificationState? = StudySyncSharedState.achievementNotificationState,
        writeState: (StudySyncAchievementNotificationState, String) -> Void = { state, uid in
            _ = StudySyncSharedState.setAchievementNotificationState(state, uid: uid)
        },
        cancelAchievement: () -> Void = StudySyncAchievementStreakNotification.cancel,
        cancelMissed: (String) -> Void = StudySyncMissedStudyNotification.cancel,
        scheduleMissed: (String, Double, Double, Int) async -> Void = StudySyncMissedStudyNotification.schedule
    ) async {
        cancelAchievement()

        guard let state = readState(), state.noticeEnabled, state.notificationPermissionGranted else { return }

        let stoppedAtMs = stoppedAt.timeIntervalSince1970 * 1000
        let today = JstAchievementDate.dateKey(fromEpochMs: stoppedAtMs)
        guard state.writtenForDate == today else {
            // 古い値。書き戻し・今日の未達成の通知の取り消し・予約し直しのどれも行わない
            return
        }

        guard !state.todayIsRestDay else {
            // 今日は休みの曜日。未達成の通知も取り消し、書き戻し・予約し直しは行わない(9-3i)
            cancelMissed(today)
            return
        }

        let sessionMinutes = max(
            Int((stoppedAtMs - sessionStartAt.timeIntervalSince1970 * 1000) / AchievementNotificationCore.msPerMinute),
            0
        )
        let newTodayTotal = state.todaySoFarMinutes + sessionMinutes

        writeState(
            StudySyncAchievementNotificationState(
                todaySoFarMinutes: newTodayTotal,
                minDailyMinutes: state.minDailyMinutes,
                streakDaysExcludingToday: state.streakDaysExcludingToday,
                noticeEnabled: state.noticeEnabled,
                notificationPermissionGranted: state.notificationPermissionGranted,
                startDate: state.startDate,
                examDate: state.examDate,
                writtenForDate: state.writtenForDate,
                todayIsRestDay: state.todayIsRestDay
            ),
            uid
        )

        guard newTodayTotal < state.minDailyMinutes else { return }

        guard let missedTime = AchievementNotificationCore.calculateMissedNotificationTime(
            date: today, startDate: state.startDate, examDate: state.examDate,
            minDailyMinutes: state.minDailyMinutes, nowMs: stoppedAtMs,
            alreadyMet: false, achievementTimeMs: nil
        ) else { return }

        await scheduleMissed(today, missedTime, stoppedAtMs, state.minDailyMinutes)
    }
}
