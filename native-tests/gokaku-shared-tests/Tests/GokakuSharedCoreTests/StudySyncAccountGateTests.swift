import Darwin
import XCTest
@testable import GokakuSharedCore

/// StudySyncAccountGate の XCTest(problem P-170 / task 8-6e-1)。
/// containerURL にテストごとの一時フォルダを注入するため、App Group・Keychain・
/// 本物の設定領域には一切触れない。各テストは setUp で新しい一時フォルダを作り、
/// tearDown で必ず削除する(失敗時も後片付けする)。
final class StudySyncAccountGateTests: XCTestCase {
    private var tempDirectory: URL!
    private var gate: StudySyncAccountGate!

    override func setUpWithError() throws {
        try super.setUpWithError()
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("gokaku-shared-tests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        tempDirectory = directory
        gate = try StudySyncAccountGate(containerURL: directory)
    }

    override func tearDownWithError() throws {
        if let tempDirectory {
            try? FileManager.default.removeItem(at: tempDirectory)
        }
        tempDirectory = nil
        gate = nil
        try super.tearDownWithError()
    }

    // MARK: - beginAccount(開始)

    func test_beginAccount_正常系_ブロックを作成し永続化する() throws {
        let block = try gate.beginAccount(uid: "user-1", action: .logout, validate: {})

        XCTAssertEqual(block.uid, "user-1")
        XCTAssertEqual(block.action, .logout)
        XCTAssertTrue(try gate.isPersistentlyBlocked())
        XCTAssertEqual(try gate.readFreshBlock(), block)
    }

    func test_beginAccount_異常系_uidが空なら書き込まずinvalidIdentity() throws {
        assertThrowsGateError(.invalidIdentity) {
            try self.gate.beginAccount(uid: "", action: .delete, validate: {})
        }
        XCTAssertFalse(try gate.isPersistentlyBlocked())
    }

    func test_beginAccount_異常系_既にブロック済みならblocked() throws {
        _ = try gate.beginAccount(uid: "user-1", action: .logout, validate: {})

        assertThrowsGateError(.blocked) {
            try self.gate.beginAccount(uid: "user-2", action: .delete, validate: {})
        }
        // 既存のブロックは上書きされない
        XCTAssertEqual(try gate.readFreshBlock()?.uid, "user-1")
    }

    func test_beginAccount_異常系_validateが失敗したらブロックを残さない() throws {
        XCTAssertThrowsError(
            try gate.beginAccount(uid: "user-1", action: .logout, validate: { throw DummyError.failed })
        ) { error in
            XCTAssertTrue(error is DummyError)
        }
        XCTAssertFalse(try gate.isPersistentlyBlocked())
    }

    // MARK: - finishAccount(終了・同期版)

    func test_finishAccount_正常系_一致する操作でブロックを消す() throws {
        let block = try gate.beginAccount(uid: "user-1", action: .logout, validate: {})

        try gate.finishAccount(
            uid: block.uid, action: block.action, operationId: block.operationId, validate: {}
        )

        XCTAssertFalse(try gate.isPersistentlyBlocked())
    }

    func test_finishAccount_正常系_ブロックが無い再実行でもvalidateは呼ばれる() throws {
        var called = false

        try gate.finishAccount(
            uid: "user-1", action: .logout, operationId: UUID(), validate: { called = true }
        )

        XCTAssertTrue(called)
        XCTAssertFalse(try gate.isPersistentlyBlocked())
    }

    func test_finishAccount_異常系_uidが空ならinvalidIdentity() throws {
        assertThrowsGateError(.invalidIdentity) {
            try self.gate.finishAccount(uid: "", action: .logout, operationId: UUID(), validate: {})
        }
    }

    func test_finishAccount_異常系_operationIdが違うとoperationMismatchでブロックを残す() throws {
        let block = try gate.beginAccount(uid: "user-1", action: .logout, validate: {})

        assertThrowsGateError(.operationMismatch) {
            try self.gate.finishAccount(
                uid: block.uid, action: block.action, operationId: UUID(), validate: {}
            )
        }
        XCTAssertTrue(try gate.isPersistentlyBlocked())
    }

    func test_finishAccount_異常系_validateが失敗したらブロックを残す() throws {
        let block = try gate.beginAccount(uid: "user-1", action: .logout, validate: {})

        XCTAssertThrowsError(
            try gate.finishAccount(
                uid: block.uid, action: block.action, operationId: block.operationId,
                validate: { throw DummyError.failed }
            )
        ) { error in
            XCTAssertTrue(error is DummyError)
        }
        XCTAssertTrue(try gate.isPersistentlyBlocked())
    }

    // MARK: - finishAccount(終了・非同期版)

    // validate を `() async throws -> Void` と明示することで、sync版と曖昧にならず
    // 必ず async版の finishAccount オーバーロードを呼ぶ(明示しないと `try await` の
    // await が効かず sync版が選ばれ、コンパイラ警告になる)。

    func test_finishAccountAsync_正常系_一致する操作でブロックを消す() async throws {
        let block = try gate.beginAccount(uid: "user-1", action: .delete, validate: {})

        try await gate.finishAccount(
            uid: block.uid, action: block.action, operationId: block.operationId,
            validate: { () async throws -> Void in }
        )

        XCTAssertFalse(try gate.isPersistentlyBlocked())
    }

    func test_finishAccountAsync_異常系_operationIdが違うとoperationMismatch() async throws {
        let block = try gate.beginAccount(uid: "user-1", action: .delete, validate: {})

        await assertThrowsGateErrorAsync(.operationMismatch) {
            try await self.gate.finishAccount(
                uid: block.uid, action: block.action, operationId: UUID(),
                validate: { () async throws -> Void in }
            )
        }
        XCTAssertTrue(try gate.isPersistentlyBlocked())
    }

    func test_finishAccountAsync_異常系_validateが失敗したらブロックを残す() async throws {
        let block = try gate.beginAccount(uid: "user-1", action: .delete, validate: {})

        do {
            try await gate.finishAccount(
                uid: block.uid, action: block.action, operationId: block.operationId,
                validate: { () async throws -> Void in throw DummyError.failed }
            )
            XCTFail("エラーが投げられるはず")
        } catch is DummyError {
            // 期待どおり
        }
        XCTAssertTrue(try gate.isPersistentlyBlocked())
    }

    // MARK: - resumeAccount(再開)

    func test_resumeAccount_正常系_一致するブロックを返す() throws {
        let begun = try gate.beginAccount(uid: "user-1", action: .logout, validate: {})

        let resumed = try gate.resumeAccount(
            boundUid: "user-1", action: .logout, validateBoundIdentity: {}
        )

        XCTAssertEqual(resumed, begun)
        // resume はブロックを消さない
        XCTAssertTrue(try gate.isPersistentlyBlocked())
    }

    func test_resumeAccount_異常系_boundUidが空ならinvalidIdentity() throws {
        assertThrowsGateError(.invalidIdentity) {
            try self.gate.resumeAccount(boundUid: "", action: .logout, validateBoundIdentity: {})
        }
    }

    func test_resumeAccount_異常系_ブロックが無ければoperationMismatch() throws {
        assertThrowsGateError(.operationMismatch) {
            try self.gate.resumeAccount(boundUid: "user-1", action: .logout, validateBoundIdentity: {})
        }
    }

    func test_resumeAccount_異常系_uidが違えばoperationMismatch() throws {
        _ = try gate.beginAccount(uid: "user-1", action: .logout, validate: {})

        assertThrowsGateError(.operationMismatch) {
            try self.gate.resumeAccount(boundUid: "user-2", action: .logout, validateBoundIdentity: {})
        }
    }

    func test_resumeAccount_異常系_actionが違えばoperationMismatch() throws {
        _ = try gate.beginAccount(uid: "user-1", action: .logout, validate: {})

        assertThrowsGateError(.operationMismatch) {
            try self.gate.resumeAccount(boundUid: "user-1", action: .delete, validateBoundIdentity: {})
        }
    }

    func test_resumeAccount_異常系_validateBoundIdentityが失敗してもブロックは残る() throws {
        _ = try gate.beginAccount(uid: "user-1", action: .logout, validate: {})

        XCTAssertThrowsError(
            try gate.resumeAccount(
                boundUid: "user-1", action: .logout, validateBoundIdentity: { throw DummyError.failed }
            )
        ) { error in
            XCTAssertTrue(error is DummyError)
        }
        XCTAssertTrue(try gate.isPersistentlyBlocked())
    }

    // MARK: - cancelAccount(取り消し)

    func test_cancelAccount_正常系_一致する操作でブロックを消す() throws {
        let block = try gate.beginAccount(uid: "user-1", action: .delete, validate: {})

        try gate.cancelAccount(
            uid: block.uid, action: block.action, operationId: block.operationId, validate: {}
        )

        XCTAssertFalse(try gate.isPersistentlyBlocked())
    }

    func test_cancelAccount_異常系_uidが空ならinvalidIdentity() throws {
        assertThrowsGateError(.invalidIdentity) {
            try self.gate.cancelAccount(uid: "", action: .delete, operationId: UUID(), validate: {})
        }
    }

    func test_cancelAccount_異常系_operationIdが違うとoperationMismatchでブロックを残す() throws {
        let block = try gate.beginAccount(uid: "user-1", action: .delete, validate: {})

        assertThrowsGateError(.operationMismatch) {
            try self.gate.cancelAccount(
                uid: block.uid, action: block.action, operationId: UUID(), validate: {}
            )
        }
        XCTAssertTrue(try gate.isPersistentlyBlocked())
    }

    // MARK: - withNormalOperation

    func test_withNormalOperation_正常系_ブロックが無ければbodyを実行する() throws {
        let result = try gate.withNormalOperation { 42 }
        XCTAssertEqual(result, 42)
    }

    func test_withNormalOperation_異常系_ブロック中はbodyを実行せずblocked() throws {
        _ = try gate.beginAccount(uid: "user-1", action: .logout, validate: {})
        var executed = false

        assertThrowsGateError(.blocked) {
            try self.gate.withNormalOperation { executed = true }
        }
        XCTAssertFalse(executed)
    }

    func test_withNormalOperationAsync_正常系_ブロックが無ければbodyを実行する() async throws {
        let result = try await gate.withNormalOperation { () async throws -> Int in 7 }
        XCTAssertEqual(result, 7)
    }

    func test_withNormalOperationAsync_異常系_ブロック中はbodyを実行せずblocked() async throws {
        _ = try gate.beginAccount(uid: "user-1", action: .delete, validate: {})

        await assertThrowsGateErrorAsync(.blocked) {
            try await self.gate.withNormalOperation { () async throws -> Void in
                XCTFail("ブロック中は実行されないはず")
            }
        }
    }

    // MARK: - withAccountOperation

    func test_withAccountOperation_正常系_一致する操作ならbodyを実行する() throws {
        let block = try gate.beginAccount(uid: "user-1", action: .logout, validate: {})

        let result = try gate.withAccountOperation(
            uid: block.uid, action: block.action, operationId: block.operationId
        ) { "drained" }

        XCTAssertEqual(result, "drained")
        // withAccountOperation 自体はブロックを消さない
        XCTAssertTrue(try gate.isPersistentlyBlocked())
    }

    func test_withAccountOperation_異常系_一致しなければoperationMismatchでbodyを実行しない() throws {
        var executed = false

        assertThrowsGateError(.operationMismatch) {
            try self.gate.withAccountOperation(
                uid: "user-1", action: .logout, operationId: UUID()
            ) { executed = true }
        }
        XCTAssertFalse(executed)
    }

    // withAccountOperation の非同期版(body: () async throws -> T)。body は
    // `() async throws -> T in` と明示して async版オーバーロードを強制的に選択する。

    func test_withAccountOperationAsync_正常系_一致する操作ならbodyを実行する() async throws {
        let block = try gate.beginAccount(uid: "user-1", action: .delete, validate: {})

        let result = try await gate.withAccountOperation(
            uid: block.uid, action: block.action, operationId: block.operationId
        ) { () async throws -> String in "drained" }

        XCTAssertEqual(result, "drained")
        // withAccountOperation 自体はブロックを消さない
        XCTAssertTrue(try gate.isPersistentlyBlocked())
    }

    func test_withAccountOperationAsync_異常系_一致しなければoperationMismatchでbodyを実行しない() async throws {
        await assertThrowsGateErrorAsync(.operationMismatch) {
            try await self.gate.withAccountOperation(
                uid: "user-1", action: .logout, operationId: UUID()
            ) { () async throws -> Void in
                XCTFail("operationMismatch のときは実行されないはず")
            }
        }
    }

    // MARK: - GateError.busy(排他: P-060 の中核)
    //
    // 製品コードの acquireLease は lockName("studySync.accountGate.v1.lock") を
    // flock(LOCK_EX | LOCK_NB) で排他する。レビューで確認された方法と同じく、
    // テスト側で別のFDを開いて同じlockファイルを先に flock しておくことで、
    // gate 側の acquireLease が EWOULDBLOCK/EAGAIN を検出し .busy になることを確かめる。
    // 外部で取得したFDは各テストの最後に必ず閉じる(defer または明示的close)。

    func test_withNormalOperation_異常系_外部で排他中はbusyで解放後は通る() throws {
        var externalFd: Int32? = try acquireExternalLock()
        defer {
            if let fd = externalFd { Darwin.close(fd) }
        }
        var executed = false

        assertThrowsGateError(.busy) {
            try self.gate.withNormalOperation { executed = true }
        }
        XCTAssertFalse(executed)

        // 外部の排他を解放すれば、以後は通常どおり通る
        if let fd = externalFd {
            Darwin.close(fd)
            externalFd = nil
        }
        let result = try gate.withNormalOperation { 1 }
        XCTAssertEqual(result, 1)
    }

    func test_withAccountOperation_異常系_外部で排他中はbusyで解放後は通る() throws {
        let block = try gate.beginAccount(uid: "user-1", action: .logout, validate: {})
        var externalFd: Int32? = try acquireExternalLock()
        defer {
            if let fd = externalFd { Darwin.close(fd) }
        }
        var executed = false

        assertThrowsGateError(.busy) {
            try self.gate.withAccountOperation(
                uid: block.uid, action: block.action, operationId: block.operationId
            ) { executed = true }
        }
        XCTAssertFalse(executed)

        if let fd = externalFd {
            Darwin.close(fd)
            externalFd = nil
        }
        let result = try gate.withAccountOperation(
            uid: block.uid, action: block.action, operationId: block.operationId
        ) { "drained" }
        XCTAssertEqual(result, "drained")
    }

    // MARK: - readFreshBlock / isPersistentlyBlocked

    func test_readFreshBlock_ブロックが無ければnilを返す() throws {
        XCTAssertNil(try gate.readFreshBlock())
        XCTAssertFalse(try gate.isPersistentlyBlocked())
    }

    func test_readFreshBlock_異常系_形が違うJSONはinvalidBlock() throws {
        // 構文としては正しいJSONだが、必要なキー(version・uid・action・operationId)を
        // 持たないため、readBlock の形チェック(guard)で invalidBlock になる。
        // (構文自体が壊れたJSONはそのままJSONSerializationのエラーが伝播し
        // GateErrorにならないため、この経路は別の異常系として扱う必要がある)
        _ = try gate.beginAccount(uid: "user-1", action: .logout, validate: {})
        let blockFile = tempDirectory.appendingPathComponent("studySync.accountGate.v1.json")
        try Data("{}".utf8).write(to: blockFile, options: .atomic)

        assertThrowsGateError(.invalidBlock) {
            try self.gate.readFreshBlock()
        }
    }

    func test_readFreshBlock_異常系_構文が壊れたJSONはGateError以外のエラーが伝播する() throws {
        // readBlock は JSONSerialization.jsonObject の throw をそのまま伝播させる
        // (invalidBlock に変換しない)。この挙動を固定する。
        _ = try gate.beginAccount(uid: "user-1", action: .logout, validate: {})
        let blockFile = tempDirectory.appendingPathComponent("studySync.accountGate.v1.json")
        try Data("not-json".utf8).write(to: blockFile, options: .atomic)

        XCTAssertThrowsError(try gate.readFreshBlock()) { error in
            XCTAssertFalse(error is StudySyncAccountGate.GateError)
            let nsError = error as NSError
            XCTAssertEqual(nsError.domain, NSCocoaErrorDomain)
        }
    }
}

private enum DummyError: Error {
    case failed
}

private enum TestLockSetupError: Error {
    case openFailed
    case flockFailed
}

extension StudySyncAccountGateTests {
    /// 製品コード(StudySyncAccountGate.acquireLease)と同じlockファイル名を
    /// 別のFDで flock(LOCK_EX | LOCK_NB) して排他を奪い、gate側からの取得が
    /// .busy になることを確かめるための小道具。返したFDは呼び出し側が必ず閉じる。
    func acquireExternalLock() throws -> Int32 {
        let url = tempDirectory.appendingPathComponent("studySync.accountGate.v1.lock")
        let fd = url.withUnsafeFileSystemRepresentation { path -> Int32 in
            guard let path else { return -1 }
            return Darwin.open(
                path,
                O_CREAT | O_RDWR | O_CLOEXEC,
                mode_t(S_IRUSR | S_IWUSR)
            )
        }
        guard fd >= 0 else {
            throw TestLockSetupError.openFailed
        }
        guard flock(fd, LOCK_EX | LOCK_NB) == 0 else {
            Darwin.close(fd)
            throw TestLockSetupError.flockFailed
        }
        return fd
    }
}

extension StudySyncAccountGateTests {
    /// GateError は Equatable ではないため、ケース(必要なら io の associated value)を
    /// 手動で比較するアサーションヘルパー。
    func assertThrowsGateError(
        _ expected: StudySyncAccountGate.GateError,
        file: StaticString = #filePath,
        line: UInt = #line,
        _ expression: () throws -> some Any
    ) {
        XCTAssertThrowsError(try expression(), file: file, line: line) { error in
            guard let gateError = error as? StudySyncAccountGate.GateError else {
                XCTFail("GateError ではない: \(error)", file: file, line: line)
                return
            }
            XCTAssertTrue(
                Self.isSameGateErrorCase(gateError, expected),
                "期待: \(expected), 実際: \(gateError)",
                file: file,
                line: line
            )
        }
    }

    func assertThrowsGateErrorAsync(
        _ expected: StudySyncAccountGate.GateError,
        file: StaticString = #filePath,
        line: UInt = #line,
        _ expression: () async throws -> some Any
    ) async {
        do {
            _ = try await expression()
            XCTFail("エラーが投げられるはず", file: file, line: line)
        } catch let gateError as StudySyncAccountGate.GateError {
            XCTAssertTrue(
                Self.isSameGateErrorCase(gateError, expected),
                "期待: \(expected), 実際: \(gateError)",
                file: file,
                line: line
            )
        } catch {
            XCTFail("GateError ではない: \(error)", file: file, line: line)
        }
    }

    private static func isSameGateErrorCase(
        _ lhs: StudySyncAccountGate.GateError, _ rhs: StudySyncAccountGate.GateError
    ) -> Bool {
        switch (lhs, rhs) {
        case (.unavailable, .unavailable),
            (.busy, .busy),
            (.blocked, .blocked),
            (.invalidIdentity, .invalidIdentity),
            (.invalidBlock, .invalidBlock),
            (.operationMismatch, .operationMismatch),
            (.writeVerificationFailed, .writeVerificationFailed):
            return true
        case (.io(let a), .io(let b)):
            return a == b
        default:
            return false
        }
    }
}
