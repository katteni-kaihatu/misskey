// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import XCTest
@testable import GridSpace

final class NativeNoteActionsTests: XCTestCase {
    private func api() throws -> NativeAPI {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [NativeAPIStub.self]
        return NativeAPI(origin: try ServerOrigin("https://synthetic.example"), token: "test", configuration: config)
    }
    private func payload() throws -> [String: Any] {
        try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
    }
    override func tearDown() { NativeAPIStub.reset(); super.tearDown() }

    func testChannelDestinationBelongsToTheOuterRenote() throws {
        let local = try ServerOrigin("synthetic.example")
        func label(_ fields: String) throws -> String? {
            let json = #"{"id":"n","createdAt":"2026-12-20","user":{"id":"u","username":"test"},"visibility":"public","renoteId":"r","renote":{"id":"r","user":{"id":"a","username":"a"},"createdAt":"2026-12-20","visibility":"public","channelId":"src","channel":{"id":"src","name":"Source"},"text":"test"}\#(fields)}"#
            return try JSONDecoder().decode(ClientNote.self, from: Data(json.utf8)).channelDestinations(local: local).first?.label
        }
        XCTAssertNil(try label(""))
        XCTAssertEqual(try label(#","channelId":"dst","channel":{"id":"dst","name":"Music"}"#), "#Music")
        XCTAssertEqual(try label(#","channelId":"dst","channel":{"id":"src","name":"Source"}"#), "#dst")
        XCTAssertNil(try label(#","isHidden":true,"channelId":"dst","channel":{"id":"dst","name":"Music"}"#))
        XCTAssertEqual(try label(#","channelPlacements":[{"channelId":"one","name":"Removed","origin":"https://synthetic.example","state":"removed"},{"channelId":"one","name":"Music","origin":"https://peer.example","state":"active"}]"#), "#Music（連携先）")
    }

    func testChannelLabelPreservesAnExistingHashAndDestination() throws {
        let local = try ServerOrigin("synthetic.example")
        let peer = try ServerOrigin("peer.example")
        for title in ["#NSFWな話", "＃テスト"] {
            let destination = NativeChannelDestination(id: "c1", name: title, origin: peer, local: local)
            XCTAssertEqual(destination.label, title + "（連携先）")
            XCTAssertEqual(destination.feed, .peerChannel(origin: peer.url.absoluteString, id: "c1", name: title))
        }
    }

    func testOrdinaryChannelPostOpensItsOwnChannel() throws {
        let local = try ServerOrigin("synthetic.example")
        let json = #"{"id":"n","createdAt":"2026-12-20","user":{"id":"u","username":"test"},"visibility":"public","text":"post","channelId":"c1","channel":{"id":"c1","name":"Music"}}"#
        let note = try JSONDecoder().decode(ClientNote.self, from: Data(json.utf8))
        XCTAssertEqual(note.channelDestinations(local: local).map(\.feed), [.channel(id: "c1", name: "Music")])
    }

    func testRenoteChannelLinksKeepSiteAndIDSeparate() throws {
        let local = try ServerOrigin("synthetic.example")
        let peer = try ServerOrigin("peer.example")
        let json = #"{"id":"n","createdAt":"2026-12-20","user":{"id":"u","username":"test"},"visibility":"public","renoteId":"r","channelPlacements":[{"channelId":"same","name":"A","origin":"https://synthetic.example","state":"active"},{"channelId":"same","name":"B","origin":"https://peer.example","state":"active"},{"channelId":"pending","origin":"https://synthetic.example","state":"pending"},{"channelId":"removed","origin":"https://synthetic.example","state":"removed"}]}"#
        let note = try JSONDecoder().decode(ClientNote.self, from: Data(json.utf8))
        let routes = note.channelDestinations(local: local).map(\.feed)
        XCTAssertEqual(routes, [.channel(id: "same", name: "A"), .peerChannel(origin: peer.url.absoluteString, id: "same", name: "B"), nil])
        XCTAssertNil(NativeChannelDestination(id: "same", name: "A", origin: nil, local: local).feed)
        XCTAssertNil(NativeChannelDestination(id: "../invalid", name: "A", origin: local, local: local).feed)
    }

    func testFavoriteAndThreadStatePreserveLinkedTarget() async throws {
        NativeAPIStub.respond(status: 200, body: #"{"isFavorited":true,"isMutedThread":false,"gridspaceDeleteTarget":{"noteId":"remote","actorUri":"https://peer.example/users/1"}}"#)
        let client = try api()
        let state = try await client.noteState("local")
        XCTAssertTrue(state.isFavorited)
        XCTAssertFalse(state.isMutedThread)
        XCTAssertEqual(state.gridspaceDeleteTarget?.noteId, "remote")
        NativeAPIStub.respond(status: 204, body: "")
        try await client.setFavorite(false, note: "local")
        XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.path, "/api/notes/favorites/delete")
        XCTAssertEqual(try payload()["noteId"] as? String, "local")
        try await client.setThreadMute(true, note: "local")
        XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.path, "/api/notes/thread-muting/create")
        XCTAssertEqual(try payload()["noteId"] as? String, "local")
    }

    func testPeerAndLocalPublicClipsWithSameIDHaveDistinctLocalRoutes() async throws {
        let json = #"{"clips":[{"id":"same","name":"local","isPublic":true,"user":{"id":"me","username":"me"}},{"id":"same","name":"remote","gridspaceOrigin":"https://peer.example","isPublic":true,"user":{"id":"other","username":"them","host":"peer.example"}}],"partial":true}"#
        NativeAPIStub.respond(status: 200, body: json)
        let client = try api()
        let result = try await client.noteClips("local")
        XCTAssertEqual(Set(result.clips.map(\.id)).count, 2)
        let origin = try ServerOrigin("synthetic.example")
        XCTAssertEqual(result.clips.map { $0.url(origin: origin).absoluteString }, [
            "https://synthetic.example/clips/same", "https://synthetic.example/clips/same/linked"
        ])
        XCTAssertTrue(result.partial)
    }

    func testChannelOnlyNoteNeverUsesDefaultPostDestination() throws {
        let json = #"{"id":"local","createdAt":"2026-12-21T00:00:00Z","user":{"id":"user","username":"user"},"visibility":"public","multiNoteKind":"root","gridspaceQuote":"https://peer.example/gridspace/private?noteId=abc","includeDefault":false}"#
        let note = try JSONDecoder().decode(ClientNote.self, from: Data(json.utf8))
        XCTAssertTrue(note.needsWebComposer)
        XCTAssertEqual(note.localNoteURL(origin: try ServerOrigin("synthetic.example")).absoluteString, "https://synthetic.example/notes/local")
        let both = json.replacingOccurrences(of: "false", with: "true")
        XCTAssertFalse(try JSONDecoder().decode(ClientNote.self, from: Data(both.utf8)).needsWebComposer)
    }

    func testConversationReplyUsesParentWithoutCreatingAnotherPlacement() async throws {
        let client = try api()
        NativeAPIStub.respond(status: 200, body: #"{"createdNote":{"id":"reply","replyId":"root","localOnly":true,"multiNoteKind":"conversation-reply","includeDefault":false,"createdAt":"2026-12-21T00:00:00Z","user":{"id":"me","username":"me"},"visibility":"public"}}"#)
        let note = try await client.create(text: "hello", cw: nil, visibility: "public", replyId: "root",
                                           localOnly: true, conversationReply: true)
        XCTAssertTrue(note.isLocalConversation)
        let body = try payload()
        XCTAssertEqual(body["replyId"] as? String, "root")
        XCTAssertEqual(body["localOnly"] as? Bool, true)
        for key in ["clientRequestId", "includeDefault", "channelId", "channelIds", "channelTargets"] { XCTAssertNil(body[key]) }
        do {
            _ = try await client.create(text: "hello", cw: nil, visibility: "public", replyId: "root", conversationReply: true)
            XCTFail("Dedicated replies cannot federate")
        } catch ClientAPIError.invalidResponse {}
        XCTAssertEqual(NativeAPIStub.bodies(path: "/api/notes/create").count, 1)
    }

    func testPlacementRenoteUsesCanonicalReferenceAndRejectsDisallowedScope() async throws {
        let client = try api(), origin = try ServerOrigin("synthetic.example"), id = UUID()
        let json = #"{"id":"root","localOnly":true,"multiNoteKind":"root","includeDefault":false,"createdAt":"2026-12-21T00:00:00Z","user":{"id":"user","username":"user"},"visibility":"public","channelPlacements":[{"state":"active","origin":"https://synthetic.example","channelId":"one","name":"private","isArchived":false,"allowRenoteToExternal":false,"canonicalUri":"https://synthetic.example/notes/root"}]}"#
        let note = try JSONDecoder().decode(ClientNote.self, from: Data(json.utf8))
        let source = try XCTUnwrap(note.placementSources(local: origin).first)
        XCTAssertFalse(source.permits(.init(), visibility: "home"))
        XCTAssertFalse(source.permits(.init(includeDefault: false, channels: [.init(peer: "https://peer.example", channelID: "one", name: "other")]), visibility: "public"))
        XCTAssertEqual(source.reference, "https://synthetic.example/notes/root?gridspaceChannelOrigin=https%3A%2F%2Fsynthetic.example&gridspaceChannelId=one")
        NativeAPIStub.respond(status: 200, body: #"{"createdNote":{"id":"rn","localOnly":true,"multiNoteKind":"root","includeDefault":false,"createdAt":"2026-12-21T00:00:00Z","user":{"id":"me","username":"me"},"visibility":"public","gridspaceQuote":"\#(source.reference)"}}"#)
        let scope = NativePostDestinations(includeDefault: false, channels: [source.channel])
        _ = try await client.placementPost(source: source, destinations: scope, requestID: id, visibility: "public", text: "", cw: nil, options: .init(), files: [])
        let body = try payload()
        XCTAssertEqual(body["channelIds"] as? [String], ["one"])
        XCTAssertEqual(body["includeDefault"] as? Bool, false)
        XCTAssertEqual(body["gridspaceQuote"] as? String, source.reference)
        XCTAssertEqual(body["clientRequestId"] as? String, id.uuidString.lowercased())
        XCTAssertNil(body["renoteId"])
        XCTAssertNil(body["text"])
        let inactive = json.replacingOccurrences(of: "active", with: "pending")
        XCTAssertTrue(try JSONDecoder().decode(ClientNote.self, from: Data(inactive.utf8)).placementSources(local: origin).isEmpty)
    }

    func testFavoriteCursorUsesFavoriteRecordNotTheNoteID() async throws {
        let records = (0..<30).map { i in
            #"{"id":"record\#(i)","note":{"id":"n\#(i)","createdAt":"2026-12-21T00:00:00Z","user":{"id":"u","username":"user","host":"peer.example"},"visibility":"public"}}"#
        }
        NativeAPIStub.respond(status: 200, body: "[" + records.joined(separator: ",") + "]")
        let client = try api()
        let page = try await client.collectionNotes(.favorites, until: "before")
        XCTAssertEqual(page.notes.last?.id, "n29")
        XCTAssertEqual(page.cursor, "record29")
        XCTAssertEqual(try payload()["untilId"] as? String, "before")
    }

    func testClipCreationAndRemovalUseNoteAndClipIDsSeparately() async throws {
        NativeAPIStub.respond(status: 200, body: #"{"id":"clip1","name":"archive","isPublic":false}"#)
        let client = try api()
        let clip = try await client.createClip(name: "archive", description: "private", isPublic: false)
        XCTAssertEqual(try payload()["isPublic"] as? Bool, false)
        XCTAssertEqual(try payload()["description"] as? String, "private")
        NativeAPIStub.respond(status: 204, body: "")
        try await client.setClipped(false, note: "note1", clip: clip.id)
        XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.path, "/api/clips/remove-note")
        XCTAssertEqual(try payload()["noteId"] as? String, "note1")
        XCTAssertEqual(try payload()["clipId"] as? String, "clip1")
    }

    func testChannelPinKeepsPeerURIsAndRequiresEditorResponse() async throws {
        NativeAPIStub.respond(path: "/api/channels/show", status: 200, body: #"{"id":"chan","name":"channel","pinnedNoteIds":[],"pinnedNoteUris":["https://peer.example/notes/same"]}"#)
        NativeAPIStub.respond(status: 204, body: "")
        let client = try api()
        try await client.setChannelPin(true, channel: "chan", uri: "https://synthetic.example/notes/same")
        XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.path, "/api/channels/update")
        let body = try payload()
        XCTAssertNil(body["pinnedNoteIds"])
        XCTAssertEqual(body["pinnedNoteUris"] as? [String], ["https://peer.example/notes/same", "https://synthetic.example/notes/same"])
        NativeAPIStub.respond(path: "/api/channels/show", status: 200, body: #"{"id":"chan","name":"channel","pinnedNoteIds":[]}"#)
        do {
            try await client.setChannelPin(false, channel: "chan", uri: "https://peer.example/notes/same")
            XCTFail("Missing editor-only URI list")
        } catch NativeNoteActionError.changed {}
        XCTAssertEqual(NativeAPIStub.bodies(path: "/api/channels/update").count, 1)
    }

    func testWordMutePreservesRegexAndRejectsStaleSettings() async throws {
        NativeAPIStub.respond(path: "/api/i", status: 200, body: #"{"mutedWords":["/foo/i",["one","two"]],"hardMutedWords":[]}"#)
        NativeAPIStub.respond(status: 204, body: "")
        let client = try api()
        let words = try await client.wordMutes()
        let next = words.mutedWords + [.words(["three"])]
        try await client.updateWordMutes(from: words, hard: false, words: next)
        let body = try payload()
        XCTAssertNil(body["hardMutedWords"])
        let data = try JSONSerialization.data(withJSONObject: XCTUnwrap(body["mutedWords"]))
        XCTAssertEqual(try JSONDecoder().decode([NativeMutedWord].self, from: data), next)
        NativeAPIStub.respond(path: "/api/i", status: 200, body: #"{"mutedWords":[["another"]],"hardMutedWords":[]}"#)
        do {
            try await client.updateWordMutes(from: words, hard: false, words: next)
            XCTFail("Settings changed on another device")
        } catch NativeNoteActionError.changed {}
        XCTAssertEqual(NativeAPIStub.bodies(path: "/api/i/update").count, 1)
    }

    func testPlacementAndPrivateNotesAreNotRedraftedOrEmbeddedAsPublicPosts() throws {
        let json = #"{"id":"n1","createdAt":"2026-12-21T00:00:00Z","user":{"id":"user","username":"user"},"visibility":"specified","multiNoteKind":"root","channelPlacementsUnavailable":true}"#
        let note = try JSONDecoder().decode(ClientNote.self, from: Data(json.utf8))
        XCTAssertFalse(note.supportsNativeRedraft)
        XCTAssertNil(note.embedCode(origin: try ServerOrigin("synthetic.example")))
        let publicJSON = json.replacingOccurrences(of: "specified", with: "public")
        XCTAssertFalse(try JSONDecoder().decode(ClientNote.self, from: Data(publicJSON.utf8)).supportsNativeRedraft)
    }

    func testMuteHandlesNestedQuotesAndDoesNotMuteOwnText() throws {
        let user = try JSONDecoder().decode(ClientUser.self, from: Data(#"{"id":"me","username":"me","mutedWords":[["a","b"]],"hardMutedWords":[["hidden"]]}"#.utf8))
        let json = #"{"id":"n1","createdAt":"2026-12-21T00:00:00Z","user":{"id":"me","username":"me"},"visibility":"public","text":"hidden","renote":{"id":"n2","createdAt":"2026-12-21T00:00:00Z","user":{"id":"them","username":"them"},"visibility":"public","cw":"a","text":"b"}}"#
        let note = try JSONDecoder().decode(ClientNote.self, from: Data(json.utf8))
        XCTAssertEqual(NativeNoteMute.match(note, account: user), .soft)
        XCTAssertEqual(NativeNoteMute.match(note, account: nil), .none)
    }

    func testReportIncludesLinkAndExcludesNoteText() async throws {
        NativeAPIStub.respond(status: 204, body: "")
        let json = #"{"id":"n1","createdAt":"2026-12-21T00:00:00Z","user":{"id":"them","username":"them"},"visibility":"followers","text":"not part of comment"}"#
        let note = try JSONDecoder().decode(ClientNote.self, from: Data(json.utf8))
        let client = try api()
        try await client.reportNote(note, reason: "  reason ")
        XCTAssertEqual(try payload()["comment"] as? String, "https://synthetic.example/notes/n1\nreason")
        XCTAssertEqual(try payload()["userId"] as? String, "them")
        do {
            try await client.reportNote(note, reason: "  ")
            XCTFail("Empty report")
        } catch NativeNoteActionError.invalidReport {}
        XCTAssertEqual(NativeAPIStub.bodies(path: "/api/users/report-abuse").count, 1)
    }
}
