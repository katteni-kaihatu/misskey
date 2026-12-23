// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import XCTest
@testable import GridSpace

final class NativePeerLibraryTests: XCTestCase {
    private func api() throws -> NativeAPI {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [NativeAPIStub.self]
        NativeAPIStub.respond(path: "/api/gridspace/search-info", status: 200,
                              body: #"{"enabled":true,"origins":["https://synthetic.example","https://peer.example"]}"#)
        return NativeAPI(origin: try ServerOrigin("synthetic.example"), token: "synthetic-token", configuration: config)
    }

    private func body() throws -> [String: Any] {
        try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
    }
    private func page(_ id: String = "one", origin: String = "https://peer.example", visibility: String = "specified",
                      ttl: Int = 60_000, cursor: String = "null") -> String {
        let note = #"{"id":"\#(id)","createdAt":"2026-12-22T12:30:00.000Z","origin":"\#(origin)","author":{"username":"other","host":"peer.example"},"files":[],"cw":"cw","text":"private","visibility":"\#(visibility)"}"#
        return #"{"notes":[\#(note)],"observedAt":"2026-12-22T12:30:00Z","validForMs":\#(ttl),"cursor":\#(cursor)}"#
    }
    override func tearDown() { NativeAPIStub.reset(); super.tearDown() }

    func testSearchValidationUsesSameContextAndKeepsPeerIDsInLinkedReader() async throws {
        let client = try api()
        let peer = try await client.libraryPeer()
        XCTAssertNil(try body()["i"])
        NativeAPIStub.respond(status: 200, body: page())
        let query = try XCTUnwrap(NativePeerLibraryQuery(.search, text: "  test  "))
        let result = try await client.libraryPage(query, peer: peer, cursor: nil, validating: ["one"])
        let request = try body()
        XCTAssertEqual(request["mode"] as? String, "validate")
        XCTAssertEqual(request["contextMode"] as? String, "search")
        XCTAssertEqual(request["ids"] as? [String], ["one"])
        XCTAssertEqual(request["query"] as? String, "test")
        XCTAssertNil(request["channelId"])
        XCTAssertEqual(try result.notes.first?.libraryURL(local: ServerOrigin("synthetic.example"))?.absoluteString,
                       "https://synthetic.example/gridspace/private?noteId=one")
        XCTAssertNil(NativePeerLibraryQuery(.search, text: "  "))
        XCTAssertNil(NativePeerLibraryQuery(.search, text: String(repeating: "a", count: 201)))
    }

    func testDirectVisibilityOriginAndValidationIDAreEnforcedBeforeDisplay() async throws {
        let client = try api(), peer = try ServerOrigin("peer.example")
        let query = try XCTUnwrap(NativePeerLibraryQuery(.direct))
        for invalid in [page(visibility: "public"), page(origin: "https://synthetic.example"),
                        page(origin: "https://elsewhere.example"), page("another")] {
            NativeAPIStub.respond(status: 200, body: invalid)
            do {
                _ = try await client.libraryPage(query, peer: peer, cursor: nil, validating: ["one"])
                XCTFail("Mismatched private note")
            } catch ClientAPIError.invalidResponse {}
        }
    }

    @MainActor
    func testChannelActionCannotReplaceAnotherChannelOrExtendLibraryAccess() async throws {
        let client = try api(), model = NativePeerLibraryModel()
        let filter = try XCTUnwrap(NativePeerLibraryQuery(.mentions))
        let original = page(visibility: "public").replacingOccurrences(of: #""files":[]"#, with: #""files":[],"channelId":"abc""#)
        NativeAPIStub.respond(status: 200, body: original)
        await model.load(filter, more: false, api: client, accepts: { true })
        let expires = try XCTUnwrap(model.expires)
        func updated(channel: String) throws -> ClientPeerChannelNote {
            let json = original.replacingOccurrences(of: "abc", with: channel).replacingOccurrences(of: "private", with: "updated")
            return try XCTUnwrap(JSONDecoder().decode(ClientPeerChannelNotePage.self, from: Data(json.utf8)).notes.first)
        }
        model.updateChannelNote(try updated(channel: "different"))
        XCTAssertEqual(model.notes.first?.text, "private")
        model.updateChannelNote(try updated(channel: "abc"))
        XCTAssertEqual(model.notes.first?.text, "updated")
        XCTAssertEqual(model.expires, expires)
        model.revoke()
        model.updateChannelNote(try updated(channel: "abc"))
        XCTAssertTrue(model.notes.isEmpty)
    }

    @MainActor
    func testRevocationDiscardsPreviousResultsAndCursor() async throws {
        let client = try api(), model = NativePeerLibraryModel()
        let filter = try XCTUnwrap(NativePeerLibraryQuery(.favorites, text: "do not send"))
        NativeAPIStub.respond(status: 200, body: page(cursor: #""next""#))
        await model.load(filter, more: false, api: client, accepts: { true })
        XCTAssertEqual(model.notes.map(\.id), ["one"])
        XCTAssertEqual(model.cursor, "next")
        XCTAssertNil(try body()["query"])
        NativeAPIStub.respond(status: 403, body: #"{"error":{"code":"PERMISSION_DENIED"}}"#)
        await model.validate(api: client, accepts: { true })
        XCTAssertEqual(try body()["contextMode"] as? String, "favorites")
        XCTAssertTrue(model.needsLogin)
        XCTAssertTrue(model.notes.isEmpty)
        XCTAssertNil(model.peer)
        XCTAssertNil(model.cursor)
        XCTAssertNil(model.expires)
    }

    @MainActor
    func testOlderPageCannotExtendPreviousTTLAndValidateRemovesUnreturnedNotes() async throws {
        let client = try api(), model = NativePeerLibraryModel()
        let filter = try XCTUnwrap(NativePeerLibraryQuery(.mentions))
        NativeAPIStub.respond(status: 200, body: page(ttl: 30_000, cursor: #""next""#))
        await model.load(filter, more: false, api: client, accepts: { true })
        let deadline = try XCTUnwrap(model.expires)
        NativeAPIStub.respond(status: 200, body: page("two"))
        await model.load(filter, more: true, api: client, accepts: { true })
        XCTAssertEqual(try body()["cursor"] as? String, "next")
        XCTAssertEqual(model.expires, deadline)
        XCTAssertEqual(model.notes.map(\.id), ["one", "two"])
        await model.validate(api: client, accepts: { true })
        XCTAssertEqual(try body()["ids"] as? [String], ["one", "two"])
        XCTAssertEqual(model.notes.map(\.id), ["two"])
        model.clear()
        XCTAssertTrue(model.notes.isEmpty)
        XCTAssertNil(model.query)
        XCTAssertNil(model.expires)
    }

    @MainActor
    func testExpiredPageCannotBePublished() async throws {
        let client = try api(), model = NativePeerLibraryModel()
        NativeAPIStub.respond(status: 200, body: page(ttl: 0))
        let filter = try XCTUnwrap(NativePeerLibraryQuery(.direct))
        await model.load(filter, more: false, api: client, accepts: { true })
        XCTAssertNotNil(model.error)
        XCTAssertTrue(model.notes.isEmpty)
        XCTAssertNil(model.expires)
    }
}
