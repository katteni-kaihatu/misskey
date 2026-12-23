// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import XCTest
@testable import GridSpace

final class NativePeerPostingTests: XCTestCase {
    private func source(_ extra: String = #""channelId":"abc""#, author: String = "https://peer.example/users/author") throws -> NativePeerSource {
        let json = #"{"id":"n1","origin":"https://peer.example","createdAt":"2026-12-01T00:00:00Z","author":{"uri":"\#(author)","username":"peer","host":"peer.example"},"uri":"https://peer.example/notes/n1","visibility":"public","files":[],"text":"test",\#(extra)}"#
        return NativePeerSource(note: try JSONDecoder().decode(ClientPeerChannelNote.self, from: Data(json.utf8)),
            channel: "abc", peer: try ServerOrigin("peer.example"), local: try ServerOrigin("synthetic.example"), name: "music")
    }
    private func api() throws -> NativeAPI {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [NativeAPIStub.self]
        return NativeAPI(origin: try ServerOrigin("synthetic.example"), token: "test", configuration: config)
    }
    private func body() throws -> [String: Any] {
        try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
    }
    private let receipt = #"{"visibility":"public","localOnly":true,"canReply":true,"canAttach":true,"maxTextLength":3000,"account":{"uri":"https://peer.example/users/1","host":"peer.example","username":"actor"},"createdNoteId":"result"}"#
    private let dedicated = #""multiNoteKind":"root","includeDefault":false,"localOnly":true,"channelPlacements":[{"state":"active","origin":"https://peer.example","channelId":"abc","isArchived":false,"canonicalUri":"https://peer.example/notes/n1"}]"#
    override func tearDown() { NativeAPIStub.reset(); super.tearDown() }

    func testPeerPostsAndRenotesUseChannelNameOrTheMatchingTab() throws {
        XCTAssertEqual(try source().channelDestination?.label, "#music（連携先）")
        XCTAssertEqual(try source(#""channelId":"abc","channel":{"id":"abc","name":"Music"},"renoteId":"r""#).channelDestination?.label, "#Music（連携先）")
        let target = try source(dedicated + #","renoteId":"r""#)
        XCTAssertEqual(target.channelDestination?.label, "#music（連携先）")
        XCTAssertEqual(target.channelDestination?.feed, .peerChannel(origin: target.peer.url.absoluteString, id: "abc", name: "music"))
    }

    func testPeerMuteChecksQuotedTextWithoutMistakingSameIDOnPeerForOwner() throws {
        let account = try JSONDecoder().decode(ClientUser.self, from: Data(#"{"id":"me","username":"me","mutedWords":[["test"]],"hardMutedWords":[["hidden"]]}"#.utf8))
        let foreign = try source(author: "https://peer.example/users/me")
        let own = try source(author: "https://synthetic.example/users/me")
        let quoting = try source(#""channelId":"abc","renote":{"author":{"username":"another","host":"peer.example"},"cw":"hidden"}"#)
        XCTAssertEqual(NativeNoteMute.match(foreign.note, account: account, local: foreign.local), .soft)
        XCTAssertEqual(NativeNoteMute.match(own.note, account: account, local: own.local), .none)
        XCTAssertEqual(NativeNoteMute.match(quoting.note, account: account, local: quoting.local), .hard)
    }

    func testPeerDraftSeparatesIdentityRouteAndActorAndRestoresUncertainSubmission() throws {
        let suite = UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let store = NativeDraftStore(defaults: defaults)
        let note = try source()
        func scope(_ actor: String = "one", _ intent: NativePeerIntent = .reply, external: Bool = false,
                   owner: String = "me", channel: String = "abc") -> NativePeerDraftScope {
            let target = NativePeerSource(note: note.note, channel: channel, peer: note.peer, local: note.local, name: "test")
            return NativePeerDraftScope(source: target, owner: owner, actor: actor, intent: intent, external: external)
        }
        let file = NativeAttachmentDraft(name: "sample.jpg", byteCount: 100, mimeType: "image/jpeg", outcomeUnknown: true)
        let draft = NativeDraft(text: "my reply", cw: "warning", useCW: true, visibility: "home",
                                outcomeUnknown: true, attachments: [file], requestID: UUID())
        XCTAssertTrue(scope().write(draft, to: store))
        XCTAssertEqual(try scope().read(store), draft)
        XCTAssertEqual(store.attachmentIDs(), [file.id])
        for other in [scope("two"), scope("one", .quote), scope(external: true), scope(owner: "you"), scope(channel: "other")] {
            XCTAssertNil(try other.read(store))
        }
        XCTAssertNil(store.read(origin: note.local, account: "me", reply: note.note.id))
        scope().remove(store)
        XCTAssertNil(try scope().read(store))
        XCTAssertEqual(store.attachmentIDs(), [])
    }

    func testChannelUsesActorAndSameReceiptAcrossStatus() async throws {
        let post = try source(), api = try api(), id = UUID()
        NativeAPIStub.respond(status: 200, body: receipt)
        let result = try await api.delegatedPost(post, intent: .quote)
        XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.path, "/api/gridspace/channel-post")
        XCTAssertEqual(try body()["action"] as? String, "prepare")
        XCTAssertNil(try body()["requestId"])
        for status in [false, true] {
            _ = try await api.delegatedPost(post, intent: .quote, actor: result.account.uri, requestID: id, status: status, text: "quote")
            let input = try body()
            XCTAssertEqual(input["action"] as? String, status ? "status" : "send")
            XCTAssertEqual(input["requestId"] as? String, id.uuidString.lowercased())
            XCTAssertEqual(input["expectedActorUri"] as? String, result.account.uri)
            XCTAssertEqual(input["renoteId"] as? String, "n1")
            XCTAssertEqual(input["channelId"] as? String, "abc")
            XCTAssertNil(input["noteId"])
        }
        do {
            _ = try await api.delegatedPost(post, intent: .renote, actor: "another", requestID: id)
            XCTFail("Changed actor")
        } catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
    }

    func testDedicatedPostNeverWidensAudience() async throws {
        let post = try source(dedicated), api = try api()
        XCTAssertFalse(post.allowsExternal)
        XCTAssertTrue(post.canRenote)
        XCTAssertFalse(post.isPublicCopy)
        XCTAssertEqual(post.reference, "https://peer.example/notes/n1?gridspaceChannelOrigin=https%3A%2F%2Fpeer.example&gridspaceChannelId=abc")
        NativeAPIStub.respond(status: 200, body: receipt)
        _ = try await api.delegatedPost(post, intent: .reply)
        XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.path, "/api/gridspace/private-reply")
        XCTAssertEqual(try body()["conversationUri"] as? String, post.note.uri)
        XCTAssertNil(try body()["channelId"])
        do {
            _ = try await api.referencePost(post, external: true, visibility: "home", requestID: UUID(), text: "", cw: nil)
            XCTFail("External sharing denied")
        } catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
        XCTAssertTrue(NativeAPIStub.bodies(path: "/api/notes/create").isEmpty)
        NativeAPIStub.respond(status: 200, body: #"{"createdNote":{"id":"posted","visibility":"public","includeDefault":false,"localOnly":true,"user":{"id":"me","username":"me"},"createdAt":"2026-01-01"}}"#)
        _ = try await api.referencePost(post, external: false, visibility: "home", requestID: UUID(), text: "Quote", cw: "CW")
        let input = try body()
        XCTAssertEqual(input["includeDefault"] as? Bool, false)
        XCTAssertEqual(input["localOnly"] as? Bool, true)
        XCTAssertEqual(input["channelTargets"] as? [[String: String]], [["origin":"https://peer.example","channelId":"abc"]])
        XCTAssertEqual(input["gridspaceQuote"] as? String, post.reference)
        XCTAssertNil(input["renoteId"])
    }

    func testArchivedAndWrongOriginCannotBecomeQuoteReferences() throws {
        XCTAssertFalse(try source(dedicated.replacingOccurrences(of: "Archived\":false", with: "Archived\":true")).canRenote)
        XCTAssertFalse(try source(dedicated.replacingOccurrences(of: "peer.example", with: "other.example")).canRenote)
        XCTAssertFalse(try source().allowsExternal)
        XCTAssertTrue(try source(#""channelId":"abc","canQuoteOutside":true"#).allowsExternal)
    }

    func testRenoteBetweenChannelsKeepsSourceDestinationAndReceiptDistinct() async throws {
        let api = try api(), post = try source(#""channelId":"abc","canQuoteOutside":true"#)
        let peer = NativePostDestinations.Channel(peer: "https://peer.example", channelID: "other", name: "peer")
        let local = NativePostDestinations.Channel(peer: nil, channelID: "abc", name: "local")
        let wrong = NativePostDestinations.Channel(peer: "https://different.example", channelID: "other", name: "other")
        XCTAssertFalse(try source().permitsDestination(local))
        XCTAssertFalse(post.permitsDestination(wrong))
        XCTAssertTrue(post.permitsDestination(local))
        NativeAPIStub.respond(status: 200, body: receipt)
        let prepared = try await api.delegatedPost(post, intent: .renote, destination: peer)
        XCTAssertEqual(try body()["sourceChannelId"] as? String, "abc")
        XCTAssertEqual(try body()["channelId"] as? String, "other")
        let id = UUID()
        for status in [false, true] {
            _ = try await api.delegatedPost(post, intent: .renote, destination: peer, actor: prepared.account.uri, requestID: id, status: status)
            XCTAssertEqual(try body()["renoteId"] as? String, "n1")
            XCTAssertEqual(try body()["sourceChannelId"] as? String, "abc")
            XCTAssertEqual(try body()["channelId"] as? String, "other")
            XCTAssertEqual(try body()["requestId"] as? String, id.uuidString.lowercased())
        }
        NativeAPIStub.respond(status: 200, body: #"{"createdNote":{"id":"local","visibility":"public","localOnly":true,"includeDefault":false,"user":{"id":"me","username":"me"},"createdAt":"2026-01-01"}}"#)
        _ = try await api.referencePost(post, external: false, visibility: "public", requestID: id,
                                        destination: local, text: "comment", cw: nil)
        XCTAssertEqual(try body()["channelIds"] as? [String], ["abc"])
        XCTAssertEqual(try body()["gridspaceQuote"] as? String, post.reference)
        XCTAssertNil(try body()["renoteId"])
        XCTAssertEqual(try body()["text"] as? String, "comment")
        for invalid in [wrong, local] {
            do {
                _ = try await api.delegatedPost(post, intent: .renote, destination: invalid)
                XCTFail("Unexpected destination")
            } catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
        }
    }

    func testMirrorMustMatchCanonicalNoteBeforeLocalPosting() async throws {
        let post = try source(#""includeDefault":true,"multiNoteKind":"root","channelPlacements":[{"state":"active","origin":"https://peer.example","channelId":"abc","canonicalUri":"https://peer.example/notes/n1","isArchived":false,"allowRenoteToExternal":true}]"#)
        let result = #"{"id":"local","visibility":"public","user":{"id":"me","username":"me"},"uri":"https://peer.example/notes/n1","createdAt":"2026-01-01"}"#
        NativeAPIStub.respond(status: 200, body: result)
        let id = try await api().resolvePeer(post)
        XCTAssertEqual(id, "local")
        XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.path, "/api/gridspace/renote-target")
        NativeAPIStub.respond(status: 200, body: result.replacingOccurrences(of: "peer.example", with: "other.example"))
        do {
            _ = try await api().resolvePeer(post)
            XCTFail("Different origin")
        } catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
    }

    func testPeerToolsBindAccountAndRejectUnexpectedOrigin() async throws {
        let post = try source(#""channelId":"abc","canQuoteOutside":true"#), api = try api()
        let state = #"{"actorUri":"https://peer.example/users/1","isOwn":false,"canWrite":true,"isFavorited":false,"isMutedThread":false,"clips":[{"id":"c1","name":"a"}]}"#
        let prepared = #"{"account":{"uri":"https://peer.example/users/1"},"canInteract":true,"note":{"id":"n1","origin":"https://peer.example","createdAt":"2026-12-01T00:00:00Z","author":{"uri":"https://peer.example/users/author","username":"peer","host":"peer.example"},"uri":"https://peer.example/notes/n1","visibility":"public","files":[],"text":"test","channelId":"abc"}}"#
        NativeAPIStub.respond(path: "/api/gridspace/private-action", status: 200, body: prepared)
        NativeAPIStub.respond(status: 200, body: state)
        let current = try await api.peerMenu(post, .state, previous: nil)
        XCTAssertEqual(try body()["expectedActorUri"] as? String, current.actorUri)
        _ = try await api.peerMenu(post, .add, previous: current, value: "c1")
        XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.path, "/api/gridspace/note-menu")
        XCTAssertEqual(try body()["channelId"] as? String, "abc")
        XCTAssertEqual(try body()["expectedActorUri"] as? String, current.actorUri)
        XCTAssertEqual(try body()["action"] as? String, "clip-add")
        for action in [NativePeerMenuAction.add, .create] {
            do {
                _ = try await api.peerMenu(source(), action, previous: current, value: "c1")
                XCTFail("Restricted clip addition")
            } catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
        }
        XCTAssertEqual(NativeAPIStub.bodies(path: "/api/gridspace/note-menu").count, 2)
        NativeAPIStub.respond(status: 200, body: state.replacingOccurrences(of: "peer.example", with: "third.example"))
        do {
            _ = try await api.peerMenu(post, .state, previous: nil)
            XCTFail("Wrong actor origin")
        } catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
    }

    func testPlacementChangesRequireAuthorAndServerCapability() throws {
        let json = #"{"id":"n1","visibility":"public","user":{"id":"me","username":"me"},"multiNoteKind":"root","createdAt":"2026-01-01","channelPlacements":[{"state":"pending","origin":"https://peer.example","channelId":"abc","canonicalUri":"https://synthetic.example/notes/n1","canRetry":true,"canRemove":true}]}"#
        let local = try ServerOrigin("synthetic.example")
        let note = try JSONDecoder().decode(ClientNote.self, from: Data(json.utf8))
        let item = try XCTUnwrap(note.channelPlacements?.first)
        XCTAssertNil(NativePlacementChange(item, note: note, owner: "other", local: local, retry: false))
        let remove = try XCTUnwrap(NativePlacementChange(item, note: note, owner: "me", local: local, retry: false))
        XCTAssertEqual(remove.body["channelOrigin"], "https://peer.example")
        let retry = try XCTUnwrap(NativePlacementChange(item, note: note, owner: "me", local: local, retry: true))
        XCTAssertEqual(retry.body, ["canonicalUri":"https://synthetic.example/notes/n1"])
        XCTAssertNil(NativePlacementChange(item, note: note, owner: "me", local: try ServerOrigin("third.example"), retry: true))
    }

    func testCannotDeleteWithoutCurrentPermission() async throws {
        let post = try source(), api = try api()
        do {
            try await api.deletePeerPost(post, owner: "me", id: UUID())
            XCTFail("Missing delete permission")
        } catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
        XCTAssertNil(NativeAPIStub.lastRequest())
        let original = try source(#""channelId":"abc","canDelete":true"#, author: "https://synthetic.example/users/me")
        XCTAssertFalse(post.canDelete(owner: "me"))
        XCTAssertTrue(original.canDelete(owner: "me"))
        XCTAssertFalse(original.canDelete(owner: "different"))
        NativeAPIStub.respond(status: 200, body: #"{"notes":[],"observedAt":"2026-01-01T00:00:00Z"}"#)
        do {
            try await api.deletePeerPost(original, owner: "me", id: UUID())
            XCTFail("Target was revoked")
        } catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
        XCTAssertTrue(NativeAPIStub.bodies(path: "/api/gridspace/channel-delete").isEmpty)
    }

    func testChannelRenoteForwardsOnlyPureSameChannelActions() throws {
        let json = """
        {"id":"outer","origin":"https://peer.example","createdAt":"2026-12-21T08:00:00Z",
         "author":{"username":"outer","host":"peer.example"},"channelId":"abc","files":[],"renoteId":"content",
         "renote":{"id":"content","origin":"https://peer.example","createdAt":"2026-12-21T07:00:00Z",
                   "visibility":"public","text":"Original","channelId":"abc","files":[],"reactions":{"👍":1},
                   "author":{"username":"inner","host":"peer.example"}}}
        """
        func target(_ value: String) throws -> ClientPeerChannelNote? {
            try JSONDecoder().decode(ClientPeerChannelNote.self, from: Data(value.utf8)).original(in: "abc", peer: ServerOrigin("peer.example"))
        }
        func inline(_ value: String) throws -> String? {
            try JSONDecoder().decode(ClientPeerChannelNote.self, from: Data(value.utf8)).inlineOriginal?.id
        }
        XCTAssertEqual(try inline(json), "content")
        XCTAssertEqual(try inline(json.replacingOccurrences(of: #""text":"Original","channelId":"abc""#, with: #""text":"Original","channelId":"other""#)), "content")
        for field in [#""text":"Comment""#, #""cw":"Warning""#, #""replyId":"other""#, #""renoteUnavailable":true"#] {
            XCTAssertNil(try inline(json.replacingOccurrences(of: #""renoteId":"content""#, with: field + #","renoteId":"content""#)))
        }
        XCTAssertEqual(try target(json)?.id, "content")
        XCTAssertEqual(try target(json)?.reactions?["👍"], 1)
        XCTAssertNil(try target(json.replacingOccurrences(of: #""renoteId":"content""#, with: #""text":"Quote","renoteId":"content""#)))
        XCTAssertNil(try target(json.replacingOccurrences(of: #""renoteId":"content""#, with: #""renoteId":"other""#)))
        XCTAssertNil(try target(json.replacingOccurrences(of: #""text":"Original","channelId":"abc""#, with: #""text":"Original","channelId":"other""#)))
    }
}
