import XCTest
@testable import GokakuSharedCore

/// StudySyncQueue の XCTest(problem P-170 / task 8-6e-2a)。
///
/// StudySyncQueue は CFPreferences(App Group の設定領域)に直接書き込むため、
/// 本番の識別子(StudySyncConstants.appGroupIdentifier = "group.com.jime0083.gokakuwatch")を
/// このテストで使うことは絶対にしない。各テストは setUp でテストごとに一意な一時の識別子
/// (UUID を含む文字列)を作り、StudySyncQueue の各関数の `preferencesID` 引数にその識別子を
/// 明示的に渡す。tearDown では値を nil にして同期し、さらに ~/Library/Preferences に
/// 作られた plist ファイルを直接削除する(cfprefsd のディスクへの反映に遅延があるため、
/// 値を nil にして同期するだけではファイルが消えない・古い内容が残ることがある。
/// 実機確認で確認した)。
final class StudySyncQueueTests: XCTestCase {
    private var preferencesID: CFString!
    private var preferencesIDString: String!

    override func setUpWithError() throws {
        try super.setUpWithError()
        let id = "gokaku-shared-tests.StudySyncQueue.\(UUID().uuidString)"
        preferencesIDString = id
        preferencesID = id as CFString
    }

    override func tearDownWithError() throws {
        // 値を空にしてから同期し、cfprefsd のキャッシュを確実に空にする
        CFPreferencesSetAppValue(
            "studySync.pendingEvents.v1" as CFString, nil, preferencesID
        )
        CFPreferencesAppSynchronize(preferencesID)
        // ディスク上に作られた plist ファイルがあれば削除する(cfprefsd の反映待ちをしない)
        let plistURL = FileManager.default
            .homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Preferences/\(preferencesIDString).plist")
        if FileManager.default.fileExists(atPath: plistURL.path) {
            try? FileManager.default.removeItem(at: plistURL)
        }
        preferencesID = nil
        preferencesIDString = nil
        try super.tearDownWithError()
    }

    // MARK: - fixtures

    private func makeItem(sessionId: String, waitingForToken: Bool = false) -> StudySyncQueueItem {
        StudySyncQueueItem(
            event: StudySyncEvent(
                uid: "uid-1",
                sessionId: sessionId,
                goalId: "goal-1",
                action: .start,
                clientTimeMs: 1_700_000_000_000,
                idempotencyKey: UUID().uuidString,
                checkEnabled: true
            ),
            waitingForToken: waitingForToken
        )
    }

    // MARK: - enqueue / peekAll(往復)

    func test_enqueue_積んだ内容をpeekAllで読み出せる() {
        XCTAssertTrue(
            StudySyncQueue.enqueue(makeItem(sessionId: "s1"), preferencesID: preferencesID)
        )
        XCTAssertTrue(
            StudySyncQueue.enqueue(makeItem(sessionId: "s2"), preferencesID: preferencesID)
        )

        let items = StudySyncQueue.peekAll(preferencesID: preferencesID)

        XCTAssertEqual(items.map(\.event.sessionId), ["s1", "s2"])
        XCTAssertEqual(StudySyncQueue.count(preferencesID: preferencesID), 2)
    }

    // MARK: - 上限200件(StudySyncConstants.queueMaxItems)

    func test_enqueue_上限を超えたら最も古いものから捨てる() {
        XCTAssertEqual(StudySyncQueue.maxItems, 200)

        for index in 0..<205 {
            StudySyncQueue.enqueue(
                makeItem(sessionId: "s\(index)"), preferencesID: preferencesID
            )
        }

        let items = StudySyncQueue.peekAll(preferencesID: preferencesID)

        XCTAssertEqual(items.count, 200)
        // 古い順に並んでいる前提: 先頭5件(s0〜s4)が捨てられ、s5が先頭に残る
        XCTAssertEqual(items.first?.event.sessionId, "s5")
        XCTAssertEqual(items.last?.event.sessionId, "s204")
    }

    func test_replaceAll_上限を超えたら最も古いものから捨てる() {
        let items = (0..<210).map { makeItem(sessionId: "r\($0)") }

        XCTAssertTrue(StudySyncQueue.replaceAll(items, preferencesID: preferencesID))

        let stored = StudySyncQueue.peekAll(preferencesID: preferencesID)
        XCTAssertEqual(stored.count, 200)
        XCTAssertEqual(stored.first?.event.sessionId, "r10")
        XCTAssertEqual(stored.last?.event.sessionId, "r209")
    }

    // MARK: - waitingForTokenCount

    func test_waitingForTokenCount_印の付いた項目だけ数える() {
        StudySyncQueue.enqueue(
            makeItem(sessionId: "normal", waitingForToken: false), preferencesID: preferencesID
        )
        StudySyncQueue.enqueue(
            makeItem(sessionId: "waiting-1", waitingForToken: true), preferencesID: preferencesID
        )
        StudySyncQueue.enqueue(
            makeItem(sessionId: "waiting-2", waitingForToken: true), preferencesID: preferencesID
        )

        XCTAssertEqual(StudySyncQueue.waitingForTokenCount(preferencesID: preferencesID), 2)
        XCTAssertEqual(StudySyncQueue.count(preferencesID: preferencesID), 3)
    }

    // MARK: - peekAllSynchronizedUnlocked

    func test_peekAllSynchronizedUnlocked_同期できれば配列を返す() {
        StudySyncQueue.enqueue(makeItem(sessionId: "s1"), preferencesID: preferencesID)

        let items = StudySyncQueue.peekAllSynchronizedUnlocked(preferencesID: preferencesID)

        XCTAssertEqual(items.map(\.event.sessionId), ["s1"])
    }

    // MARK: - 8-10(problem P-217 原因2の派生): CFPreferencesAppSynchronize の戻り値(Bool)を
    // 失敗の条件にしない。実機では書き込みが実際には成功していても false を返すことがある

    /// synchronize が常に false を返しても、実際の書き込み・読み出し(本物の CFPreferences)が
    /// 正しく反映されていれば enqueue・replaceAll・各読み出しは成功する
    func test_synchronizeが常にfalseでもenqueue_replaceAll_読み出しは実際に書けていれば成功する() {
        let alwaysFalse: (CFString) -> Bool = { _ in false }

        XCTAssertTrue(
            StudySyncQueue.enqueue(
                makeItem(sessionId: "s1"), preferencesID: preferencesID, synchronize: alwaysFalse
            )
        )
        XCTAssertEqual(
            StudySyncQueue.peekAll(preferencesID: preferencesID, synchronize: alwaysFalse)
                .map(\.event.sessionId),
            ["s1"]
        )
        XCTAssertEqual(StudySyncQueue.count(preferencesID: preferencesID, synchronize: alwaysFalse), 1)
        XCTAssertEqual(
            StudySyncQueue.peekAllSynchronizedUnlocked(preferencesID: preferencesID, synchronize: alwaysFalse)
                .map(\.event.sessionId),
            ["s1"]
        )

        XCTAssertTrue(
            StudySyncQueue.replaceAll(
                [], preferencesID: preferencesID, synchronize: alwaysFalse
            )
        )
        XCTAssertEqual(StudySyncQueue.count(preferencesID: preferencesID, synchronize: alwaysFalse), 0)
    }

    /// synchronize の戻り値に関わらず、実際には書き込みが反映されなかった場合(write が無視される
    /// 作り物)は、読み直した内容が一致しないため enqueue・replaceAll は失敗(false)を返す
    func test_実際に書き込みが反映されない場合はenqueue_replaceAllが失敗する() {
        let ignoreWrite: (CFString, CFPropertyList?, CFString) -> Void = { _, _, _ in }

        XCTAssertFalse(
            StudySyncQueue.enqueue(
                makeItem(sessionId: "s1"), preferencesID: preferencesID, write: ignoreWrite
            )
        )
        XCTAssertEqual(StudySyncQueue.count(preferencesID: preferencesID), 0)

        XCTAssertTrue(
            StudySyncQueue.enqueue(makeItem(sessionId: "s2"), preferencesID: preferencesID)
        )
        XCTAssertFalse(
            StudySyncQueue.replaceAll(
                [], preferencesID: preferencesID, write: ignoreWrite
            )
        )
        // 書き込みが反映されなかったので、元の内容(s2)が残ったまま
        XCTAssertEqual(
            StudySyncQueue.peekAll(preferencesID: preferencesID).map(\.event.sessionId), ["s2"]
        )
    }

    // MARK: - pendingEvents(forUID:)(10-2b: JS の送信待ちと横断して読むヘルパーが使う)

    func test_pendingEvents_指定したuidの操作だけを古い順で返す() {
        StudySyncQueue.enqueue(makeItem(sessionId: "mine-1"), preferencesID: preferencesID)
        var other = makeItem(sessionId: "other-1")
        other = StudySyncQueueItem(
            event: StudySyncEvent(
                uid: "uid-2", sessionId: "other-1", goalId: "goal-1", action: .start,
                clientTimeMs: 1_700_000_000_500, idempotencyKey: UUID().uuidString, checkEnabled: true
            ),
            waitingForToken: false
        )
        StudySyncQueue.enqueue(other, preferencesID: preferencesID)
        StudySyncQueue.enqueue(makeItem(sessionId: "mine-2"), preferencesID: preferencesID)

        let events = StudySyncQueue.pendingEvents(forUID: "uid-1", preferencesID: preferencesID)

        XCTAssertEqual(events.map(\.sessionId), ["mine-1", "mine-2"])
        XCTAssertTrue(events.allSatisfy { $0.uid == "uid-1" })
    }

    func test_pendingEvents_waitingForTokenの印に関わらず全て返す() {
        StudySyncQueue.enqueue(
            makeItem(sessionId: "waiting", waitingForToken: true), preferencesID: preferencesID
        )

        let events = StudySyncQueue.pendingEvents(forUID: "uid-1", preferencesID: preferencesID)

        XCTAssertEqual(events.map(\.sessionId), ["waiting"])
    }

    func test_pendingEvents_一致するuidが無ければ空配列() {
        StudySyncQueue.enqueue(makeItem(sessionId: "mine-1"), preferencesID: preferencesID)

        let events = StudySyncQueue.pendingEvents(forUID: "no-such-uid", preferencesID: preferencesID)

        XCTAssertTrue(events.isEmpty)
    }

    // MARK: - 既定値(本番の保管場所)が本番の識別子と一致すること

    func test_defaultPreferencesID_は本番のAppGroup識別子() {
        XCTAssertEqual(
            StudySyncQueue.defaultPreferencesID as String,
            StudySyncConstants.appGroupIdentifier
        )
    }
}

/// classifyFailureResponse(nativeSync の失敗応答の分類)の XCTest(problem P-170 / task 8-6e-2a)。
/// ネットワーク通信は一切行わず、ステータスコードと応答本文だけを渡して判定結果を確かめる
/// (CFPreferences・Keychain・通信のどれにも触れない純粋なテスト)
final class StudySyncPostResultClassificationTests: XCTestCase {
    private func body(_ json: String) -> Data {
        Data(json.utf8)
    }

    // MARK: - retry(残す): 500・429 rate_limited・本文が読めない429・想定外のコード

    func test_500は送り直す() {
        let result = StudySyncAPI.classifyFailureResponse(
            statusCode: 500, body: body(#"{"error":"internal"}"#)
        )
        guard case .retry = result else {
            return XCTFail("500 は retry になるべき。実際: \(result)")
        }
    }

    func test_429_rate_limitedは送り直す() {
        let result = StudySyncAPI.classifyFailureResponse(
            statusCode: 429, body: body(#"{"error":"rate_limited"}"#)
        )
        guard case .retry = result else {
            return XCTFail("429 rate_limited は retry になるべき。実際: \(result)")
        }
    }

    func test_429で本文が読めない場合は送り直す() {
        let result = StudySyncAPI.classifyFailureResponse(
            statusCode: 429, body: body("not-json")
        )
        guard case .retry = result else {
            return XCTFail("本文が読めない429 は retry になるべき。実際: \(result)")
        }
    }

    func test_429で未知の理由は送り直す() {
        let result = StudySyncAPI.classifyFailureResponse(
            statusCode: 429, body: body(#"{"error":"something_unknown"}"#)
        )
        guard case .retry = result else {
            return XCTFail("未知の理由の429 は retry になるべき。実際: \(result)")
        }
    }

    func test_想定外のステータスコードは送り直す() {
        let result = StudySyncAPI.classifyFailureResponse(
            statusCode: 502, body: body(#"{"error":"bad_gateway"}"#)
        )
        guard case .retry = result else {
            return XCTFail("想定外のコード(502) は retry になるべき。実際: \(result)")
        }
    }

    // MARK: - discard(捨てる): 400・413・429 confirmation_limit_exceeded

    func test_400は捨てる() {
        let result = StudySyncAPI.classifyFailureResponse(
            statusCode: 400, body: body(#"{"error":"invalid_body"}"#)
        )
        guard case .discard = result else {
            return XCTFail("400 は discard になるべき。実際: \(result)")
        }
    }

    func test_413は捨てる() {
        let result = StudySyncAPI.classifyFailureResponse(
            statusCode: 413, body: body(#"{"error":"payload_too_large"}"#)
        )
        guard case .discard = result else {
            return XCTFail("413 は discard になるべき。実際: \(result)")
        }
    }

    func test_429_confirmation_limit_exceededは捨てる() {
        let result = StudySyncAPI.classifyFailureResponse(
            statusCode: 429, body: body(#"{"error":"confirmation_limit_exceeded"}"#)
        )
        guard case .discard = result else {
            return XCTFail("429 confirmation_limit_exceeded は discard になるべき。実際: \(result)")
        }
    }

    // MARK: - discardStartTooOld(捨てて印を残す): 400 start_too_old(10-1e。problem P-027)

    func test_400_start_too_oldは捨てて印を残す区別をする() {
        let result = StudySyncAPI.classifyFailureResponse(
            statusCode: 400, body: body(#"{"error":"start_too_old"}"#)
        )
        guard case .discardStartTooOld = result else {
            return XCTFail("400 start_too_old は discardStartTooOld になるべき。実際: \(result)")
        }
    }

    // MARK: - waitingForToken: 401

    func test_401はトークン待ち() {
        let result = StudySyncAPI.classifyFailureResponse(
            statusCode: 401, body: body(#"{"error":"invalid_token"}"#)
        )
        guard case .waitingForToken = result else {
            return XCTFail("401 は waitingForToken になるべき。実際: \(result)")
        }
    }
}

/// StudySyncAPI.performRequest(post から通信部分だけを切り出したもの)の XCTest
/// (problem P-170。8-6e-2a のレビュー差し戻し: 「通信エラーは残す」が classifyFailureResponse の
/// テストだけでは確かめられていなかった)。transport に差し替え用のクロージャを渡すことで、
/// 実際の通信・Keychain のどちらにも触れずに「通信エラー(throw)→retry」「HTTP応答→
/// classifyFailureResponse の判定どおりの結果」を確かめる
final class StudySyncPerformRequestTests: XCTestCase {
    private struct FakeTransportError: Error {}

    private func makeRequest() -> URLRequest {
        URLRequest(url: URL(string: "https://example.invalid/nativeSync")!)
    }

    private func httpResponse(statusCode: Int, url: URL) -> HTTPURLResponse {
        // swiftlint:disable:next force_unwrapping
        HTTPURLResponse(url: url, statusCode: statusCode, httpVersion: nil, headerFields: nil)!
    }

    func test_通信がthrowしたら送り直す() async {
        let result = await StudySyncAPI.performRequest(makeRequest()) { _ in
            throw FakeTransportError()
        }
        guard case .retry = result else {
            return XCTFail("通信エラー(throw)は retry になるべき。実際: \(result)")
        }
    }

    func test_200系の応答は成功() async {
        let result = await StudySyncAPI.performRequest(makeRequest()) { request in
            (Data(), self.httpResponse(statusCode: 200, url: request.url!))
        }
        XCTAssertEqual(result, .success)
    }

    func test_500の応答はclassifyFailureResponseどおり送り直す() async {
        let result = await StudySyncAPI.performRequest(makeRequest()) { request in
            (Data(#"{"error":"internal"}"#.utf8), self.httpResponse(statusCode: 500, url: request.url!))
        }
        guard case .retry = result else {
            return XCTFail("500 は classifyFailureResponse どおり retry になるべき。実際: \(result)")
        }
    }

    func test_400の応答はclassifyFailureResponseどおり捨てる() async {
        let result = await StudySyncAPI.performRequest(makeRequest()) { request in
            (Data(#"{"error":"invalid_body"}"#.utf8), self.httpResponse(statusCode: 400, url: request.url!))
        }
        guard case .discard = result else {
            return XCTFail("400 は classifyFailureResponse どおり discard になるべき。実際: \(result)")
        }
    }

    func test_400_start_too_oldの応答はclassifyFailureResponseどおり印を残す区別をする() async {
        let result = await StudySyncAPI.performRequest(makeRequest()) { request in
            (Data(#"{"error":"start_too_old"}"#.utf8), self.httpResponse(statusCode: 400, url: request.url!))
        }
        guard case .discardStartTooOld = result else {
            return XCTFail("400 start_too_old は classifyFailureResponse どおり discardStartTooOld になるべき。実際: \(result)")
        }
    }

    func test_HTTPURLResponseでない応答は送り直す() async {
        let result = await StudySyncAPI.performRequest(makeRequest()) { request in
            (Data(), URLResponse(url: request.url!, mimeType: nil, expectedContentLength: 0, textEncodingName: nil))
        }
        guard case .retry = result else {
            return XCTFail("HTTPURLResponseでない応答は retry になるべき。実際: \(result)")
        }
    }
}

/// StudySyncAPI.applyAndEnqueueIfNeeded(post の結果を記録し、必要ならキューに積む)の XCTest
/// (10-1e。requirements 12、problem P-027)。`setStartTooOldNotice` の注入口を使い、App Group の
/// 本物の設定(StudySyncSharedState)には一切触れずに、discardStartTooOld のときだけ
/// 「記録できなかった」印を書く関数が呼ばれることを確かめる
final class StudySyncApplyAndEnqueueIfNeededTests: XCTestCase {
    private func makeEvent(uid: String = "uid-1") -> StudySyncEvent {
        StudySyncEvent(
            uid: uid, sessionId: "session-1", goalId: "goal-1", action: .start,
            clientTimeMs: 1_700_000_000_000, idempotencyKey: UUID().uuidString, checkEnabled: true
        )
    }

    func test_discardStartTooOldは送れなかった扱いで印を残す関数を呼ぶ() {
        var calledWithUid: String?
        let result = StudySyncAPI.applyAndEnqueueIfNeeded(
            event: makeEvent(uid: "uid-1"),
            result: .discardStartTooOld(reason: "テスト用の理由"),
            setStartTooOldNotice: { uid in
                calledWithUid = uid
                return true
            }
        )
        XCTAssertFalse(result)
        XCTAssertEqual(calledWithUid, "uid-1")
    }

    func test_通常のdiscardでは印を残す関数を呼ばない() {
        var called = false
        let result = StudySyncAPI.applyAndEnqueueIfNeeded(
            event: makeEvent(),
            result: .discard(reason: "テスト用の理由"),
            setStartTooOldNotice: { _ in
                called = true
                return true
            }
        )
        XCTAssertFalse(result)
        XCTAssertFalse(called)
    }

    func test_successでは印を残す関数を呼ばず送れた扱いになる() {
        var called = false
        let result = StudySyncAPI.applyAndEnqueueIfNeeded(
            event: makeEvent(),
            result: .success,
            setStartTooOldNotice: { _ in
                called = true
                return true
            }
        )
        XCTAssertTrue(result)
        XCTAssertFalse(called)
    }
}
