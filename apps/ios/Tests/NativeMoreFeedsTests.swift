// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import XCTest
@testable import GridSpace

final class NativeMoreFeedsTests: XCTestCase {
    private func api(token: String? = "synthetic-token") throws -> NativeAPI {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [NativeAPIStub.self]
        return NativeAPI(origin: try ServerOrigin("synthetic.example"), token: token, configuration: config)
    }

    private func body() throws -> [String: Any] {
        try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
    }

    private func note(_ id: String, _ properties: String) -> String {
        #"{"id":"\#(id)","visibility":"public","createdAt":"2026-12-22T00:00:00Z","user":{"id":"author","username":"someone","host":"other.example"},\#(properties)}"#
    }

    override func tearDown() { NativeAPIStub.reset(); super.tearDown() }

    func testCatalogHonorsRoleAndDoesNotActivateStoppedAntennas() async throws {
        let client = try api()
        NativeAPIStub.respond(path: "/api/endpoints", status: 200, body:
            #"["notes/vmimi-relay-timeline","notes/vmimi-relay-hybrid-timeline","notes/user-list-timeline","users/lists/list","antennas/list","antennas/notes"]"#)
        NativeAPIStub.respond(path: "/api/i", status: 200, body: #"{"policies":{"vrtlAvailable":false}}"#)
        NativeAPIStub.respond(path: "/api/users/lists/list", status: 200, body: #"[{"id":"same","name":"friends"}]"#)
        NativeAPIStub.respond(path: "/api/antennas/list", status: 200, body:
            #"[{"id":"same","name":"games","isActive":true},{"id":"paused","name":"off","isActive":false}]"#)
        let restricted = try await client.moreFeeds(signedIn: true)
        XCTAssertEqual(restricted.feeds.map(\.id), ["notes/user-list-timeline:same", "antennas/notes:same"])
        XCTAssertTrue(NativeAPIStub.bodies(path: "/api/antennas/notes").isEmpty)
        NativeAPIStub.respond(path: "/api/i", status: 200, body: #"{"policies":{"vrtlAvailable":true}}"#)
        let available = try await client.moreFeeds(signedIn: true)
        XCTAssertEqual(available.feeds.prefix(2).map(\.id), ["notes/vmimi-relay-timeline", "notes/vmimi-relay-hybrid-timeline"])
        XCTAssertTrue(available.failed.isEmpty)
    }

    func testGuestAndStandardMisskeyCapabilities() async throws {
        let client = try api(token: nil)
        NativeAPIStub.respond(path: "/api/endpoints", status: 200, body: #"["notes/vmimi-relay-timeline","notes/vmimi-relay-hybrid-timeline","antennas/list","antennas/notes"]"#)
        NativeAPIStub.respond(path: "/api/meta", status: 200, body: #"{"policies":{"vrtlAvailable":true}}"#)
        let guest = try await client.moreFeeds(signedIn: false)
        XCTAssertEqual(guest.feeds.map(\.id), ["notes/vmimi-relay-timeline"])
        XCTAssertTrue(NativeAPIStub.bodies(path: "/api/antennas/list").isEmpty)
        NativeAPIStub.respond(path: "/api/endpoints", status: 200, body: #"["notes/hybrid-timeline","antennas/list","antennas/notes"]"#)
        let standard = try await client.moreFeeds(signedIn: false)
        XCTAssertTrue(standard.feeds.isEmpty)
        XCTAssertTrue(NativeAPIStub.bodies(path: "/api/i").isEmpty)
    }

    func testListAndAntennaUseDifferentPayloadsAndAdvanceShortPages() async throws {
        let client = try api()
        let ref = NativeMoreFeed.Reference(id: "one", name: "sample", isActive: true)
        NativeAPIStub.respond(status: 200, body: "[" + note("older", #""includeDefault":true"#) + "]")
        let filter = NativeMoreFeedFilter(content: .filesOnly, withRenotes: false)
        let list = try await client.moreFeedNotes(.list(ref), filter: filter, until: "start")
        XCTAssertEqual(list.cursor, "older")
        XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.path, "/api/notes/user-list-timeline")
        let listBody = try body()
        XCTAssertEqual(listBody["listId"] as? String, "one")
        XCTAssertEqual(listBody["withFiles"] as? Bool, true)
        XCTAssertEqual(listBody["withRenotes"] as? Bool, false)
        XCTAssertNil(listBody["withReplies"])
        let antenna = try await client.moreFeedNotes(.antenna(ref), filter: filter, until: list.cursor)
        XCTAssertNil(antenna.cursor)
        XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.path, "/api/antennas/notes")
        let antennaBody = try body()
        XCTAssertEqual(antennaBody["antennaId"] as? String, "one")
        XCTAssertEqual(antennaBody["untilId"] as? String, "older")
        XCTAssertNil(antennaBody["listId"])
        XCTAssertNil(antennaBody["withFiles"])
        XCTAssertNil(antennaBody["allowPartial"])
    }

    func testRelayAndSocialDoNotMixDedicatedConversationsWithOrdinaryNotes() async throws {
        let client = try api()
        let items = [
            note("public", #""includeDefault":true"#),
            note("only", #""multiNoteKind":"root","includeDefault":false,"channelPlacements":[{"state":"active","channelId":"c","origin":"https://synthetic.example"}]"#),
            note("legacy", #""channelId":"c","includeDefault":false"#),
            note("reply", #""includeDefault":false,"multiNoteKind":"conversation-reply""#)
        ]
        NativeAPIStub.respond(status: 200, body: "[" + items.joined(separator: ",") + "]")
        let relay = try await client.moreFeedNotes(.relay, filter: .init(content: .withReplies), until: nil)
        XCTAssertEqual(relay.notes.map(\.id), ["public"])
        XCTAssertEqual(relay.cursor, "reply")
        XCTAssertEqual(try body()["withReplies"] as? Bool, true)
        XCTAssertEqual(try body()["withFiles"] as? Bool, false)
        let social = try await client.moreFeedNotes(.social, filter: .init(), until: nil)
        XCTAssertEqual(social.notes.map(\.id), ["public", "only", "legacy"])
        let ref = NativeMoreFeed.Reference(id: "one", name: "sample", isActive: true)
        let antenna = try await client.moreFeedNotes(.antenna(ref), filter: .init(), until: nil)
        XCTAssertEqual(antenna.notes.map(\.id), ["public", "legacy"])
        let list = try await client.moreFeedNotes(.list(ref), filter: .init(), until: nil)
        XCTAssertEqual(list.notes.map(\.id), ["public"])
    }
}
