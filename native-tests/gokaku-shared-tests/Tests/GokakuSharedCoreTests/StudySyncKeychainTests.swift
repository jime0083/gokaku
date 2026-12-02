import Security
import XCTest
@testable import GokakuSharedCore

/// StudySyncKeychain の XCTest(problem P-170 / task 8-6e-2b)。
///
/// StudySyncKeychain は Keychain(Security API)に直接書き込むため、本番の値
/// (StudySyncConstants.keychainService = "com.jime0083.gokakuwatch.studysync"、
/// StudySyncConstants.appGroupIdentifier = "group.com.jime0083.gokakuwatch")をこのテストで
/// 使うことは絶対にしない。各テストは setUp でテストごとに一意な一時の serviceName
/// (UUID を含む文字列)を作り、StudySyncKeychain の各関数の `serviceName` 引数にその値を渡す。
/// `accessGroup` は常に nil を渡す(entitlement の無い macOS の `swift test` では accessGroup 付きの
/// Keychain 操作ができないため。8-6e-2b のタスク指示どおり、accessGroup を外す形でテスト側だけ解決する)。
/// tearDown では一時の serviceName に保存した項目を必ず削除する(失敗時も実行されるよう
/// tearDownWithError で行う)。
final class StudySyncKeychainTests: XCTestCase {
    private var serviceName: String!

    override func setUpWithError() throws {
        try super.setUpWithError()
        serviceName = "gokaku-shared-tests.keychain.\(UUID().uuidString)"
    }

    override func tearDownWithError() throws {
        // 失敗時も必ず一時の項目を消す(本番の accessGroup・serviceName には一切触れない)
        try? StudySyncKeychain.clear(serviceName: serviceName, accessGroup: nil)
        serviceName = nil
        try super.tearDownWithError()
    }

    // MARK: - 保存・読み出し

    func test_save_readDeviceToken_保存した値をそのまま読み出せる() throws {
        try StudySyncKeychain.save(
            uid: "uid-1", token: "token-1", serviceName: serviceName, accessGroup: nil
        )

        let auth = StudySyncKeychain.readDeviceToken(serviceName: serviceName, accessGroup: nil)

        XCTAssertEqual(auth?.uid, "uid-1")
        XCTAssertEqual(auth?.token, "token-1")
    }

    func test_readDeviceToken_何も保存していなければnil() {
        let auth = StudySyncKeychain.readDeviceToken(serviceName: serviceName, accessGroup: nil)

        XCTAssertNil(auth)
    }

    // MARK: - 作り直し(save を再度呼ぶと古い値を置き換える)

    func test_save_を2回呼ぶと新しい値に置き換わる() throws {
        try StudySyncKeychain.save(
            uid: "uid-1", token: "token-old", serviceName: serviceName, accessGroup: nil
        )
        try StudySyncKeychain.save(
            uid: "uid-1", token: "token-new", serviceName: serviceName, accessGroup: nil
        )

        let auth = StudySyncKeychain.readDeviceToken(serviceName: serviceName, accessGroup: nil)

        XCTAssertEqual(auth?.token, "token-new")
    }

    // MARK: - 削除(失効)

    func test_clear_保存した項目を消す() throws {
        try StudySyncKeychain.save(
            uid: "uid-1", token: "token-1", serviceName: serviceName, accessGroup: nil
        )

        try StudySyncKeychain.clear(serviceName: serviceName, accessGroup: nil)

        XCTAssertNil(StudySyncKeychain.readDeviceToken(serviceName: serviceName, accessGroup: nil))
    }

    func test_clear_何も保存していなくても失敗しない() throws {
        // errSecItemNotFound は正常(deleteOrThrow のコメントどおり)
        try StudySyncKeychain.clear(serviceName: serviceName, accessGroup: nil)
    }

    // MARK: - アカウント(uid)との結び付けの判定(inspectForAccountOperation)

    func test_inspectForAccountOperation_何も保存していなければempty() throws {
        let result = try StudySyncKeychain.inspectForAccountOperation(
            serviceName: serviceName, accessGroup: nil
        )

        XCTAssertEqual(result, .empty)
    }

    func test_inspectForAccountOperation_保存済みならownedでhasTokenがtrue() throws {
        try StudySyncKeychain.save(
            uid: "uid-1", token: "token-1", serviceName: serviceName, accessGroup: nil
        )

        let result = try StudySyncKeychain.inspectForAccountOperation(
            serviceName: serviceName, accessGroup: nil
        )

        XCTAssertEqual(result, .owned(uid: "uid-1", hasToken: true))
    }

    // MARK: - アカウント(uid)との結び付けの判定(clear(expectedUid:))

    func test_clear_expectedUid_何も保存していなければempty() throws {
        let result = try StudySyncKeychain.clear(
            expectedUid: "uid-1", serviceName: serviceName, accessGroup: nil
        )

        XCTAssertEqual(result, .empty)
    }

    func test_clear_expectedUid_一致すれば消してclearedを返す() throws {
        try StudySyncKeychain.save(
            uid: "uid-1", token: "token-1", serviceName: serviceName, accessGroup: nil
        )

        let result = try StudySyncKeychain.clear(
            expectedUid: "uid-1", serviceName: serviceName, accessGroup: nil
        )

        XCTAssertEqual(result, .cleared)
        XCTAssertNil(StudySyncKeychain.readDeviceToken(serviceName: serviceName, accessGroup: nil))
    }

    func test_clear_expectedUid_別のuidでは消さずreadDeviceTokenも読めたまま() throws {
        try StudySyncKeychain.save(
            uid: "uid-1", token: "token-1", serviceName: serviceName, accessGroup: nil
        )

        let result = try StudySyncKeychain.clear(
            expectedUid: "uid-2", serviceName: serviceName, accessGroup: nil
        )

        XCTAssertEqual(result, .otherOwner)
        // 別の uid を指定した削除は、保存済みの項目(uid-1 のもの)をそのまま残す
        let auth = StudySyncKeychain.readDeviceToken(serviceName: serviceName, accessGroup: nil)
        XCTAssertEqual(auth?.uid, "uid-1")
        XCTAssertEqual(auth?.token, "token-1")
    }

    func test_clear_expectedUid_空文字はinvalidExpectedUid() {
        XCTAssertThrowsError(
            try StudySyncKeychain.clear(expectedUid: "", serviceName: serviceName, accessGroup: nil)
        ) { error in
            guard case StudySyncKeychain.AccountInspectionError.invalidExpectedUid = error else {
                return XCTFail("invalidExpectedUid になるべき。実際: \(error)")
            }
        }
    }

    // MARK: - ログイン時、ログイン中の uid 以外の端末トークンを消す(purgeForeign。problem P-196。3-7e)

    func test_purgeForeign_何も保存していなければempty() throws {
        let result = try StudySyncKeychain.purgeForeign(
            expectedUid: "uid-self", serviceName: serviceName, accessGroup: nil
        )

        XCTAssertEqual(result, .empty)
    }

    func test_purgeForeign_自分のトークンは消さずkept() throws {
        try StudySyncKeychain.save(
            uid: "uid-self", token: "token-self", serviceName: serviceName, accessGroup: nil
        )

        let result = try StudySyncKeychain.purgeForeign(
            expectedUid: "uid-self", serviceName: serviceName, accessGroup: nil
        )

        XCTAssertEqual(result, .kept)
        let auth = StudySyncKeychain.readDeviceToken(serviceName: serviceName, accessGroup: nil)
        XCTAssertEqual(auth?.uid, "uid-self")
        XCTAssertEqual(auth?.token, "token-self")
    }

    func test_purgeForeign_他uidのトークンは消してcleared() throws {
        try StudySyncKeychain.save(
            uid: "uid-other", token: "token-other", serviceName: serviceName, accessGroup: nil
        )

        let result = try StudySyncKeychain.purgeForeign(
            expectedUid: "uid-self", serviceName: serviceName, accessGroup: nil
        )

        XCTAssertEqual(result, .cleared)
        XCTAssertNil(StudySyncKeychain.readDeviceToken(serviceName: serviceName, accessGroup: nil))
    }

    func test_purgeForeign_uidの無いlegacy相当は消してcleared() throws {
        // uid 無しでトークンだけがある壊れた形(inspectForAccountOperation が unknownOwner)
        try write(account: StudySyncConstants.keychainAccountDeviceToken, value: "legacy-token")

        let result = try StudySyncKeychain.purgeForeign(
            expectedUid: "uid-self", serviceName: serviceName, accessGroup: nil
        )

        XCTAssertEqual(result, .cleared)
        XCTAssertNil(StudySyncKeychain.readDeviceToken(serviceName: serviceName, accessGroup: nil))
    }

    func test_purgeForeign_空文字はinvalidExpectedUid() {
        XCTAssertThrowsError(
            try StudySyncKeychain.purgeForeign(expectedUid: "", serviceName: serviceName, accessGroup: nil)
        ) { error in
            guard case StudySyncKeychain.AccountInspectionError.invalidExpectedUid = error else {
                return XCTFail("invalidExpectedUid になるべき。実際: \(error)")
            }
        }
    }

    /// StudySyncKeychain.write 相当(private)を使わず、テスト側だけで壊れた形(uid 無し)を作る。
    /// save(uid:token:) は常に両方の account を書くため、uid 無しの壊れた状態は作れない
    private func write(account: String, value: String) throws {
        var query: [CFString: Any] = [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: serviceName as String,
            kSecAttrAccount: account,
        ]
        SecItemDelete(query as CFDictionary)
        query[kSecValueData] = value.data(using: .utf8)
        query[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(query as CFDictionary, nil)
        guard status == errSecSuccess else {
            throw NSError(domain: "test", code: Int(status))
        }
    }

    // MARK: - 既定値(本番の serviceName・accessGroup)が本番の定数と一致すること

    func test_defaultServiceName_は本番のkeychainService() {
        XCTAssertEqual(StudySyncKeychain.defaultServiceName, StudySyncConstants.keychainService)
    }

    func test_defaultAccessGroup_は本番のAppGroup識別子() {
        XCTAssertEqual(StudySyncKeychain.defaultAccessGroup, StudySyncConstants.appGroupIdentifier)
    }
}
