// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import XCTest
@testable import GridSpace

final class NativeAPITests: XCTestCase {
    private func api(token: String = "synthetic-native-token") throws -> NativeAPI {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [NativeAPIStub.self]
        return NativeAPI(origin: try ServerOrigin("https://synthetic.example"), token: token, configuration: config)
    }

    override func tearDown() { NativeAPIStub.reset(); super.tearDown() }
    func testAPILogOnlyIncludesKnownOperationsAndFailureCodes() {
        XCTAssertEqual(NativeAPILog.operation("miauth/private-session/check"), "api")
        XCTAssertEqual(NativeAPILog.operation("gridspace/private-notes"), "gridspace/private-notes")
        XCTAssertEqual(NativeAPILog.Failure.http(400, code: "SECRET_TOKEN", reason: "untrusted\nmessage").description, "HTTP 400 OTHER")
        XCTAssertEqual(NativeAPILog.Failure.http(400, code: "GRIDSPACE_PRIVATE_UNAVAILABLE", reason: "PEER_UNAVAILABLE").description,
                       "HTTP 400 GRIDSPACE_PRIVATE_UNAVAILABLE PEER_UNAVAILABLE")
    }
    func testReactionAvatarPagesUseTheMatchingEndpointTypeAndTenActorLimit() async throws {
        NativeAPIStub.respond(status: 200, body: #"[{"id":"row1","type":"😂","user":{"id":"one","username":"first"}},{"id":"row2","type":"😂","user":{"id":"one","username":"first"}},{"id":"row3","type":"😂","user":{"id":"two","username":"second","host":"peer.example"}}]"#)
        let client = try api()
        let users = try await client.reactionUsers(note: "note", reaction: "😂", extended: true)
        XCTAssertEqual(users.map(\.id), ["one", "two"])
        XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.path, "/api/notes/extended-reactions/list")
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
        XCTAssertEqual(body["noteId"] as? String, "note"); XCTAssertEqual(body["type"] as? String, "😂"); XCTAssertEqual(body["limit"] as? Int, 10)
        _ = try await client.reactionUsers(note: "note", reaction: "😂", extended: false)
        XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.path, "/api/notes/reactions")
        do { _ = try await client.reactionUsers(note: "note", reaction: "👍", extended: true); XCTFail("Reject unrelated reaction actors") }
        catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
    }
    func testReshareAndQuotePayloadsKeepTheTargetAndLocalOnlyWithoutAnEmptyBody() async throws {
        NativeAPIStub.respond(status: 200, body: "{\"createdNote\":{\"id\":\"created\",\"renoteId\":\"original\",\"createdAt\":\"2026-11-16T00:00:00Z\",\"visibility\":\"home\",\"user\":{\"id\":\"owner\",\"username\":\"synthetic\"}}}")
        let client = try api()
        _ = try await client.create(text: "", cw: nil, visibility: "home", renoteId: "original", localOnly: true)
        var body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
        XCTAssertEqual(body["renoteId"] as? String, "original"); XCTAssertEqual(body["localOnly"] as? Bool, true)
        XCTAssertNil(body["text"]); XCTAssertNil(body["replyId"])
        _ = try await client.create(text: "Own synthetic quote", cw: "Synthetic CW", visibility: "home", fileIDs: ["attachment"], renoteId: "original")
        body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
        XCTAssertEqual(body["text"] as? String, "Own synthetic quote"); XCTAssertEqual(body["fileIds"] as? [String], ["attachment"])
        XCTAssertEqual(body["cw"] as? String, "Synthetic CW"); XCTAssertNil(body["replyId"])
        do { _ = try await client.create(text: "", cw: nil, visibility: "home", replyId: "reply", renoteId: "quote"); XCTFail("Do not mix native target modes") }
        catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
        do { _ = try await client.create(text: "", cw: nil, visibility: "home", renoteId: "different"); XCTFail("Reject an unrelated created target") }
        catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
    }
    func testChannelRenoteAndQuoteUseOneSiteAndNeverPublishToDefault() async throws {
        let client = try api()
        let local = NativePostDestinations.Channel(peer: nil, channelID: "same", name: "local")
        let peer = NativePostDestinations.Channel(peer: "https://peer.example/", channelID: "same", name: "peer")
        for destination in [local, peer] {
            let route = destination == local ? #""channelId":"same","channel":{"id":"same"}"# : #""multiNoteKind":"root""#
            let response = #"{"createdNote":{"id":"created","renoteId":"original",\#(route),"includeDefault":false,"localOnly":true,"createdAt":"2026-11-16T00:00:00Z","visibility":"public","user":{"id":"owner","username":"synthetic"}}}"#
            NativeAPIStub.respond(status: 200, body: response)
            let selected = NativePostDestinations(includeDefault: false, channels: [destination])
            XCTAssertEqual(selected.usesPlacements(renoteID: "original"), destination == peer)
            XCTAssertTrue(selected.usesPlacements(renoteID: nil))
            for text in ["", "comment"] {
                let uuid = destination == peer ? UUID() : nil
                let created = try await client.create(text: text, cw: nil, visibility: "home", renoteId: "original", destinations: selected, requestID: uuid)
                let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
                if destination == local {
                    XCTAssertEqual(body["channelId"] as? String, "same")
                    XCTAssertEqual(created.channel?.id, "same")
                    for key in ["channelIds", "channelTargets", "includeDefault", "clientRequestId"] { XCTAssertNil(body[key]) }
                } else {
                    XCTAssertNil(body["channelId"])
                    XCTAssertEqual(body["channelIds"] as? [String], [])
                    XCTAssertEqual(body["channelTargets"] as? [[String: String]], [["origin": "https://peer.example", "channelId": "same"]])
                    XCTAssertEqual(body["includeDefault"] as? Bool, false)
                    XCTAssertEqual(body["clientRequestId"] as? String, uuid?.uuidString.lowercased())
                }
                XCTAssertEqual(body["visibility"] as? String, "public")
                XCTAssertEqual(body["localOnly"] as? Bool, true)
                XCTAssertEqual(body["renoteId"] as? String, "original")
                XCTAssertEqual(body["text"] as? String, text.isEmpty ? nil : text)
                XCTAssertNil(body["replyId"])
            }
        }
        for invalid in [NativePostDestinations(channels: [local]), .init(includeDefault: false, channels: [local, peer])] {
            do {
                _ = try await client.create(text: "", cw: nil, visibility: "public", renoteId: "original", destinations: invalid, requestID: UUID())
                XCTFail("Invalid renote destination")
            } catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
        }
        XCTAssertEqual(NativeAPIStub.bodies(path: "/api/notes/create").count, 4)
    }

    func testQuickRenoteRejectsChangedOrRestrictedTargets() throws {
        func note(_ visibility: String, _ extra: String = "") throws -> ClientNote {
            let json = #"{"id":"source","user":{"id":"owner","username":"test"},"createdAt":"2026-11-16","visibility":"\#(visibility)","text":"test"\#(extra)}"#
            return try JSONDecoder().decode(ClientNote.self, from: Data(json.utf8))
        }
        let home = try note("home")
        let followers = try note("followers")
        XCTAssertTrue(home.permitsQuickRenote(of: home, viewer: "me", toChannel: false))
        XCTAssertTrue(followers.permitsQuickRenote(of: followers, viewer: "owner", toChannel: false))
        XCTAssertFalse(followers.permitsQuickRenote(of: followers, viewer: "me", toChannel: false))
        XCTAssertFalse(followers.permitsQuickRenote(of: followers, viewer: "owner", toChannel: true))
        XCTAssertFalse(try note("public").permitsQuickRenote(of: home, viewer: "me", toChannel: false))
        for change in [#","localOnly":true"#, #","noRelay":true"#, #","isHidden":true"#, #","includeDefault":false"#] {
            XCTAssertFalse(try note("home", change).permitsQuickRenote(of: home, viewer: "me", toChannel: false))
        }
        let channel = try note("public", #","channelId":"one","channel":{"id":"one","allowRenoteToExternal":false}"#)
        XCTAssertTrue(channel.permitsQuickRenote(of: channel, viewer: "me", toChannel: false))
        XCTAssertFalse(channel.permitsQuickRenote(of: channel, viewer: "me", toChannel: true))
    }

    func testChannelRenoteRequiresVisibleExportableOriginal() throws {
        func note(_ visibility: String, _ extra: String = "") throws -> ClientNote {
            let json = #"{"id":"source","user":{"id":"other","username":"test"},"createdAt":"2026-11-16","visibility":"\#(visibility)","text":"test"\#(extra)}"#
            return try JSONDecoder().decode(ClientNote.self, from: Data(json.utf8))
        }
        XCTAssertTrue(try note("public").canRenoteToChannel)
        XCTAssertTrue(try note("home").canRenoteToChannel)
        XCTAssertFalse(try note("followers").canRenoteToChannel)
        XCTAssertFalse(try note("specified").canRenoteToChannel)
        XCTAssertFalse(try note("public", #","isHidden":true"#).canRenoteToChannel)
        XCTAssertFalse(try note("public", #","channelId":"one","channel":{"id":"one","allowRenoteToExternal":false}"#).canRenoteToChannel)
        XCTAssertTrue(try note("public", #","channelId":"one","channel":{"id":"one","allowRenoteToExternal":true}"#).canRenoteToChannel)
        XCTAssertFalse(try note("public", #","includeDefault":false,"multiNoteKind":"root""#).canRenoteToChannel)
    }

    func testChannelOnlyPostKeepsOriginsAndReceiptSeparateFromDefaultTimelines() async throws {
        let client = try api(), request = UUID()
        var selection = NativePostDestinations(includeDefault: false)
        XCTAssertNotNil(selection.issue(visibility: "public"))
        selection.channels = [.init(peer: "https://peer.example/", channelID: "same", name: "peer"),
                              .init(peer: nil, channelID: "same", name: "local")]
        let snapshot = NativeDraft(text: "draft", destinations: selection, requestID: request)
        XCTAssertEqual(try JSONDecoder().decode(NativeDraft.self, from: JSONEncoder().encode(snapshot)), snapshot)
        NativeAPIStub.respond(status: 200, body: #"{"createdNote":{"id":"created","createdAt":"2026-11-16T00:00:00Z","visibility":"public","includeDefault":false,"channelPlacements":[{"channelId":"same","origin":"https://synthetic.example","state":"active"}],"user":{"id":"owner","username":"synthetic"}}}"#)
        let created = try await client.create(text: "draft", cw: nil, visibility: "home", fileIDs: ["file"], destinations: selection, requestID: request)
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
        XCTAssertEqual(body["channelIds"] as? [String], ["same"])
        XCTAssertEqual(body["channelTargets"] as? [[String: String]], [["origin": "https://peer.example", "channelId": "same"]])
        XCTAssertEqual(body["includeDefault"] as? Bool, false)
        XCTAssertEqual(body["visibility"] as? String, "public")
        XCTAssertEqual(body["clientRequestId"] as? String, request.uuidString.lowercased())
        XCTAssertEqual(body["fileIds"] as? [String], ["file"])
        let local = try ServerOrigin("synthetic.example")
        await MainActor.run {
            XCTAssertFalse(NativeTimelineModel.matches(created, feed: .timeline(.home)))
            XCTAssertTrue(NativeTimelineModel.matches(created, feed: .channel(id: "same", name: ""), local: local))
        }
        XCTAssertFalse(created.belongsToChannel("same", local: try ServerOrigin("peer.example")))
        selection.includeDefault = true
        XCTAssertNotNil(selection.issue(visibility: "followers"))
        XCTAssertNil(selection.issue(visibility: "home"))
        selection.channels[0].allowsExternal = false
        XCTAssertNotNil(selection.issue(visibility: "public"))
        selection.channels.append(selection.channels[1])
        XCTAssertThrowsError(try selection.parameters(local: local, requestID: request))
        NativeAPIStub.respond(status: 200, body: #"{"status":"missing","createdNote":null}"#)
        let receipt = try await client.postStatus(request)
        XCTAssertEqual(receipt.status, "missing")
        XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.path, "/api/notes/create-status")
    }

    func testPeerReactionsUseTheViewedChannelForMirrorsAndMixedPosts() async throws {
        let client = try api(), peer = try ServerOrigin("peer.example")
        for fields in ["", #""multiNoteKind":"root","includeDefault":true,"#] {
            let json = """
            {"id":"placed","origin":"https://peer.example","createdAt":"2026-11-16T00:00:01Z",
             \(fields)"channelId":null,"author":{"username":"author","host":"peer.example"},"files":[],
             "extendedReactions":true,"channelPlacements":[
                {"origin":"https://peer.example","channelId":"a","state":"pending"},
                {"origin":"https://other.example","channelId":"a","state":"active"},
                {"origin":"https://peer.example","channelId":"b","state":"active"}]}
            """
            let note = try JSONDecoder().decode(ClientPeerChannelNote.self, from: Data(json.utf8))
            NativeAPIStub.respond(status: 200, body: #"{"canInteract":true,"account":{"uri":"https://peer.example/users/me"},"note":\#(json)}"#)
            let info = try await client.peerReaction(note, channel: "b", peer: peer)
            _ = try await client.peerReaction(info.note, channel: "b", peer: peer, actor: info.account.uri, value: "👍")
            let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
            XCTAssertEqual(body["channelId"] as? String, "b")
            XCTAssertEqual(body["action"] as? String, "add-reaction")
            XCTAssertNil(body["conversationUri"])
            do { _ = try await client.peerReaction(note, channel: "a", peer: peer); XCTFail("Unrelated placement") }
            catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
        }
        XCTAssertEqual(NativeAPIStub.bodies(path: "/api/gridspace/private-action").count, 4)
    }

    func testPeerReactionsBindActorAndConversationAndNeverWriteLocalNoteIDs() async throws {
        let client = try api(), peer = try ServerOrigin("peer.example")
        let json = #"{"id":"n1","createdAt":"2026-11-16T00:00:00Z","origin":"https://peer.example","uri":"https://peer.example/notes/n1","multiNoteKind":"root","includeDefault":false,"channelPlacements":[{"origin":"https://peer.example","channelId":"c1","state":"active"}],"author":{"username":"test","host":"peer.example"},"files":[],"extendedReactions":true}"#
        let note = try JSONDecoder().decode(ClientPeerChannelNote.self, from: Data(json.utf8))
        NativeAPIStub.respond(status: 200, body: #"{"canInteract":true,"account":{"uri":"https://peer.example/users/me"},"note":\#(json)}"#)
        let info = try await client.peerReaction(note, channel: "c1", peer: peer)
        _ = try await client.peerReaction(note, channel: "c1", peer: peer, actor: info.account.uri, value: "👍", removing: true)
        let bodies = try NativeAPIStub.bodies(path: "/api/gridspace/private-action").map { try XCTUnwrap(JSONSerialization.jsonObject(with: $0) as? [String: Any]) }
        XCTAssertEqual(bodies.map { $0["action"] as? String }, ["prepare", "remove-reaction"])
        let body = try XCTUnwrap(bodies.last)
        XCTAssertEqual(body["conversationUri"] as? String, "https://peer.example/notes/n1")
        XCTAssertEqual(body["expectedActorUri"] as? String, info.account.uri)
        XCTAssertNil(body["channelId"])
        do { _ = try await client.peerReaction(note, channel: "c1", peer: peer, actor: "another"); XCTFail("Changed actor") }
        catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
        do { _ = try await client.peerReaction(note, channel: "other", peer: peer); XCTFail("Unrelated channel") }
        catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
    }
    func testPeerCatalogUsesTheLocalAuthenticatedProxyAndItsOwnPaginationContract() async throws {
        NativeAPIStub.respond(status: 200, body: #"{"origin":"https://peer.example","channels":[{"id":"channel1","name":"Peer"}],"next":"next1"}"#)
        let client = try api(); let page = try await client.peerChannels(query: "Music", before: "boundary1")
        XCTAssertEqual(page.channels.first?.name, "Peer"); XCTAssertEqual(page.next, "next1")
        let request = try XCTUnwrap(NativeAPIStub.lastRequest())
        XCTAssertEqual(request.url?.host, "synthetic.example"); XCTAssertEqual(request.url?.path, "/api/gridspace/channels")
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
        XCTAssertEqual(body["i"] as? String, "synthetic-native-token"); XCTAssertEqual(body["list"] as? String, "search")
        XCTAssertEqual(body["queryType"] as? String, "nameAndDescription"); XCTAssertEqual(body["before"] as? String, "boundary1")
        XCTAssertNil(body["untilId"]); XCTAssertEqual(body["limit"] as? Int, 20)
        let anonymous = NativeAPI(origin: try ServerOrigin("https://synthetic.example"))
        do { _ = try await anonymous.peerChannels(query: ""); XCTFail("Require app authentication") }
        catch { XCTAssertEqual(error as? ClientAPIError, .notAuthenticated) }
    }
    func testPeerNotesKeepOpaqueCursorsValidationContextAndRejectWrongSource() async throws {
        let snapshot = #"{"notes":[{"id":"peer1","origin":"https://peer.example","createdAt":"2026-11-16T00:00:00Z","text":"Synthetic peer note","channelId":"channel1","author":{"username":"author","host":"peer.example"},"files":[]}],"cursor":null,"observedAt":"2026-11-16T00:00:00.000Z"}"#
        NativeAPIStub.respond(status: 200, body: snapshot)
        let client = try api()
        let page = try await client.peerChannelNotes("channel1", expectedOrigin: "https://peer.example", cursor: "opaque+/cursor=")
        XCTAssertEqual(page.notes.first?.author.username, "author")
        var body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
        XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.path, "/api/gridspace/private-notes")
        XCTAssertEqual(body["cursor"] as? String, "opaque+/cursor="); XCTAssertEqual(body["mode"] as? String, "channel"); XCTAssertNil(body["untilId"])
        _ = try await client.peerChannelNotes("channel1", expectedOrigin: "https://peer.example", validating: ["peer1"])
        body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
        XCTAssertEqual(body["mode"] as? String, "validate"); XCTAssertEqual(body["contextMode"] as? String, "channel"); XCTAssertEqual(body["ids"] as? [String], ["peer1"]); XCTAssertNil(body["cursor"])
        do { _ = try await client.peerChannelNotes("channel1", expectedOrigin: "https://different.example"); XCTFail("Do not reuse IDs on another peer") }
        catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
        do { _ = try await client.peerChannelNotes("channel1", expectedOrigin: "https://peer.example", validating: ["other"]); XCTFail("Reject extra validation IDs") }
        catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
    }

    func testMixedChannelValidatesLocalOriginAndRoutesBeforeReadingAnOriginal() async throws {
        let client = try api()
        let peer = try ServerOrigin("https://peer.example")
        let placement = #"{"origin":"https://peer.example","channelId":"music","state":"active","canonicalUri":"https://synthetic.example/notes/same"}"#
        let snapshot = """
        {"notes":[
          {"id":"same","origin":"https://synthetic.example","createdAt":"2026-12-23T04:04:22Z","multiNoteKind":"root",
           "localOnly":true,"includeDefault":false,"visibility":"public","uri":"https://synthetic.example/notes/same",
           "author":{"username":"a","host":"synthetic.example"},"files":[],"channelPlacements":[\(placement)]},
          {"id":"same","origin":"https://peer.example","createdAt":"2026-12-15T10:46:24Z",
           "channelId":"music","author":{"username":"b","host":"peer.example"},"files":[]}
        ],"cursor":null,"observedAt":"2026-12-23T04:04:24Z"}
        """
        NativeAPIStub.respond(status: 200, body: snapshot)
        let page = try await client.peerChannelNotes("music", expectedOrigin: peer.url.absoluteString)
        XCTAssertEqual(Set(page.notes.map(\.channelRowID)).count, 2)
        let placed = try XCTUnwrap(page.notes.first)
        XCTAssertFalse(placed.belongs(to: "music", on: peer))
        let original = """
        {"id":"same","createdAt":"2026-12-23T04:04:22Z","visibility":"public","user":{"id":"a","username":"a"},
         "multiNoteKind":"root","includeDefault":false,"localOnly":true,"channelPlacements":[\(placement)]}
        """
        NativeAPIStub.respond(status: 200, body: original)
        let note = try await client.localChannelOriginal(placed, channel: "music", peer: peer)
        XCTAssertTrue(note.isLocalConversation)
        for invalid in [original.replacingOccurrences(of: "active", with: "removed"),
                        original.replacingOccurrences(of: "same", with: "different")] {
            NativeAPIStub.respond(status: 200, body: invalid)
            do { _ = try await client.localChannelOriginal(placed, channel: "music", peer: peer); XCTFail("Wrong original") }
            catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
        }
        let reply = snapshot.replacingOccurrences(of: "root", with: "conversation-reply")
        NativeAPIStub.respond(status: 200, body: reply)
        let replyPage = try await client.peerChannelNotes("music", expectedOrigin: peer.url.absoluteString)
        let replyOriginal = original.replacingOccurrences(of: "root", with: "conversation-reply")
            .replacingOccurrences(of: "\"channelPlacements\":[\(placement)]", with: #""replyId":"parent""#)
        NativeAPIStub.respond(status: 200, body: replyOriginal)
        let child = try await client.localChannelOriginal(XCTUnwrap(replyPage.notes.first), channel: "music", peer: peer)
        XCTAssertEqual(child.replyId, "parent")

        for invalid in [snapshot.replacingOccurrences(of: "active", with: "pending"),
                        snapshot.replacingOccurrences(of: "active", with: "removed"),
                        snapshot.replacingOccurrences(of: #""localOnly":true"#, with: #""localOnly":false"#),
                        snapshot.replacingOccurrences(of: placement, with: placement.replacingOccurrences(of: "/same", with: "/elsewhere")),
                        snapshot.replacingOccurrences(of: "synthetic.example", with: "other.example"),
                        snapshot.replacingOccurrences(of: placement, with: placement.replacingOccurrences(of: "music", with: "other")),
                        snapshot.replacingOccurrences(of: placement, with: placement.replacingOccurrences(of: "peer.example", with: "synthetic.example"))] {
            NativeAPIStub.respond(status: 200, body: invalid)
            do { _ = try await client.peerChannelNotes("music", expectedOrigin: peer.url.absoluteString); XCTFail("Wrong placement") }
            catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
        }
    }

    func testPeerChannelAcceptsActivePlacementsOnlyOnTheSelectedPeerAndChannel() async throws {
        let client = try api()
        let snapshot = """
        {"notes":[
          {"id":"legacy","origin":"https://peer.example","createdAt":"2026-11-16T00:00:00Z","channelId":"music",
           "author":{"username":"author","host":"peer.example"},"files":[]},
          {"id":"placed","origin":"https://peer.example","createdAt":"2026-11-16T00:00:01Z","channelId":null,"channel":null,
           "author":{"username":"author","host":"peer.example"},"files":[],"multiNoteKind":"root",
           "channelPlacements":[{"origin":"https://other.example","channelId":"music","state":"active"},
                                {"origin":"https://peer.example/","channelId":"music","state":"active"}]}
        ],"cursor":"next","observedAt":"2026-11-16T00:00:02.000Z"}
        """
        NativeAPIStub.respond(status: 200, body: snapshot)
        let page = try await client.peerChannelNotes("music", expectedOrigin: "https://peer.example")
        XCTAssertEqual(page.notes.map(\.id), ["legacy", "placed"])
        XCTAssertEqual(page.cursor, "next")
        let checked = try await client.peerChannelNotes("music", expectedOrigin: "https://peer.example", validating: ["legacy", "placed"])
        XCTAssertEqual(checked.notes.map(\.id), ["legacy", "placed"])

        for invalid in [
            snapshot.replacingOccurrences(of: "https://peer.example/", with: "https://other.example/"),
            snapshot.replacingOccurrences(of: "active", with: "removed"),
            snapshot.replacingOccurrences(of: "active", with: "pending"),
            snapshot.replacingOccurrences(of: #""channelId":"music","state""#, with: #""channelId":"other","state""#),
        ] {
            NativeAPIStub.respond(status: 200, body: invalid)
            do {
                _ = try await client.peerChannelNotes("music", expectedOrigin: "https://peer.example")
                XCTFail("A placement must be active in this channel on this peer")
            } catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
        }
    }

    func testChannelSearchAndTimelineKeepDistinctCursorsAndChannelIdentity() async throws {
        NativeAPIStub.respond(status: 200, body: "[]")
        let client = try api()
        _ = try await client.channels(query: "Synthetic music", until: "channel-cursor")
        var body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
        XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.path, "/api/channels/search")
        XCTAssertEqual(body["query"] as? String, "Synthetic music"); XCTAssertEqual(body["untilId"] as? String, "channel-cursor")
        _ = try await client.channelTimeline("channel-a")
        body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
        XCTAssertEqual(body["allowPartial"] as? Bool, true); XCTAssertNil(body["untilId"])
        _ = try await client.channelTimeline("channel-a", until: "note-cursor")
        body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
        XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.path, "/api/channels/timeline")
        XCTAssertEqual(body["channelId"] as? String, "channel-a"); XCTAssertEqual(body["untilId"] as? String, "note-cursor")
        XCTAssertNil(body["query"]); XCTAssertEqual(body["limit"] as? Int, 30); XCTAssertNil(body["allowPartial"])
        NativeAPIStub.respond(status: 200, body: #"[{"id":"note","createdAt":"2026-11-16T00:00:00Z","visibility":"public","channelId":"other","user":{"id":"user","username":"synthetic"}}]"#)
        do { _ = try await client.channelTimeline("channel-a"); XCTFail("Reject a different channel's notes") }
        catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
        do { _ = try await client.channelTimeline("../wrong"); XCTFail("Reject invalid IDs before sending") }
        catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
    }

    func testExtendedReactionWritesKeepTheExactEmojiAndNeverUseLegacyDeletion() async throws {
        NativeAPIStub.respond(status: 204, body: "")
        let client = try api()
        try await client.react(note: "note", reaction: ":synthetic@.:", extended: true)
        XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.path, "/api/notes/extended-reactions/create")
        try await client.removeReaction(note: "note", reaction: ":synthetic@.:", extended: true)
        XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.path, "/api/notes/extended-reactions/delete")
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
        XCTAssertEqual(body["noteId"] as? String, "note"); XCTAssertEqual(body["reaction"] as? String, ":synthetic@.:")
        let sent = NativeAPIStub.lastBody()
        do { try await client.removeReaction(note: "note", extended: true); XCTFail("Extended removal needs one exact emoji") }
        catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
        XCTAssertEqual(NativeAPIStub.lastBody(), sent)
    }
    func testTimelineBatchesFullOwnReactionSetsAndMarksFailedOrMissingStatesIncomplete() async throws {
        let notes = (0..<105).map { ["id": "note-\($0)", "createdAt": "2026-11-16T00:00:00Z", "visibility": "home", "user": ["id": "author", "username": "synthetic"]] as [String: Any] }
        NativeAPIStub.respond(status: 200, body: String(decoding: try JSONSerialization.data(withJSONObject: notes), as: UTF8.self))
        let state = #"[{"noteId":"note-0","reactions":{"😂":1,"👍":1},"reactionEmojis":{},"myReaction":null,"myReactions":["😂","👍"],"complete":true}]"#
        NativeAPIStub.respond(path: "/api/notes/extended-reactions/show", status: 200, body: state)
        let result = try await api().timeline(.home)
        XCTAssertEqual(result.first?.ownReactions, ["😂", "👍"]); XCTAssertNil(result.first?.myReaction)
        XCTAssertEqual(result.first?.reactionStateComplete, true)
        XCTAssertEqual(result[1].reactionStateComplete, false)
        let batches = try NativeAPIStub.bodies(path: "/api/notes/extended-reactions/show").map { try XCTUnwrap(JSONSerialization.jsonObject(with: $0) as? [String: Any])["noteIds"] as? [String] }
        XCTAssertEqual(batches.compactMap { $0?.count }, [100, 5])
        NativeAPIStub.respond(path: "/api/notes/extended-reactions/show", status: 503, body: "{}")
        let failed = try await api().timeline(.home)
        XCTAssertEqual(failed.first?.reactionStateComplete, false)
        XCTAssertTrue(failed.first?.supportsExtendedReactions == true)
    }

    func testDeletionUsesTheExactOuterNoteAndAccepts204() async throws {
        NativeAPIStub.respond(status: 204, body: "")
        let client = try api(); try await client.deleteNote("outer-renote")
        XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.path, "/api/notes/delete")
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
        XCTAssertEqual(body["noteId"] as? String, "outer-renote"); XCTAssertNil(body["renoteId"])
    }

    func testOrdinaryHomeUsesJSONTokenAndCursorWithoutCookiesOrURLCredentials() async throws {
        NativeAPIStub.respond(status: 200, body: "[]")
        let client = try api()
        _ = try await client.timeline(.home, until: "boundary")
        let request = try XCTUnwrap(NativeAPIStub.lastRequest())
        XCTAssertEqual(request.url?.absoluteString, "https://synthetic.example/api/notes/timeline")
        XCTAssertEqual(request.value(forHTTPHeaderField: "User-Agent"), "GridSpace-iOS/0.1")
        XCTAssertNil(request.value(forHTTPHeaderField: "Cookie"))
        XCTAssertNil(request.url?.user)
        let body = try XCTUnwrap(NativeAPIStub.lastBody())
        let value = try XCTUnwrap(JSONSerialization.jsonObject(with: body) as? [String: Any])
        XCTAssertEqual(value["i"] as? String, "synthetic-native-token")
        XCTAssertEqual(value["untilId"] as? String, "boundary")
        await client.cancelRequests()
    }

    func testNotificationTypeAndCursorDoNotChangeTheExplicitReadOnlyFlag() async throws {
        NativeAPIStub.respond(status: 200, body: "[]")
        let client = try api()
        _ = try await client.notifications(until: "notification-cursor", kind: .follow)
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
        XCTAssertEqual(body["untilId"] as? String, "notification-cursor")
        XCTAssertEqual(body["includeTypes"] as? [String], ["follow"])
        XCTAssertEqual(body["markAsRead"] as? Bool, false)
        XCTAssertEqual(body["limit"] as? Int, 30)
        _ = try await client.notifications()
        let all = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
        XCTAssertNil(all["includeTypes"]); XCTAssertNil(all["untilId"])
        XCTAssertEqual(all["markAsRead"] as? Bool, false)
        await client.cancelRequests()
    }
    func testReadAllNotificationsUsesTheDedicatedWriteEndpointAnd204Response() async throws {
        NativeAPIStub.respond(status: 204, body: "")
        let client = try api(); try await client.markAllNotificationsRead()
        XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.path, "/api/notifications/mark-all-as-read")
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
        XCTAssertEqual(body["i"] as? String, "synthetic-native-token"); XCTAssertEqual(body.count, 1)
    }

    func testMiAuthCheckNeverAttachesAnExistingAccountsToken() async throws {
        NativeAPIStub.respond(status: 200, body: "{\"ok\":true,\"token\":\"synthetic-new-token\",\"user\":{\"id\":\"new\",\"username\":\"new\"}}")
        let client = try api()
        let result = try await client.checkMiAuth(UUID())
        XCTAssertEqual(result.0, "synthetic-new-token")
        let value = try JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any]
        XCTAssertNil(value?["i"])
        await client.cancelRequests()
    }

    func testServerFailureRetainsItsStatusAndDoesNotBecomeAnEmptyTimeline() async throws {
        NativeAPIStub.respond(status: 403, body: "{\"error\":{\"code\":\"LTL_DISABLED\"}}")
        let client = try api()
        do { _ = try await client.timeline(.local); XCTFail("Expected the actual server error") }
        catch { XCTAssertEqual(error as? ClientAPIError, .rejected(status: 403, code: "LTL_DISABLED")) }
        await client.cancelRequests()
    }

    func testSearchRestrictionIsRetainedAsAServerError() async throws {
        NativeAPIStub.respond(status: 400, body: "{\"error\":{\"code\":\"UNAVAILABLE\"}}")
        let client = try api()
        do { _ = try await client.search("synthetic"); XCTFail("A restricted search is not an empty result") }
        catch { XCTAssertEqual(error as? ClientAPIError, .rejected(status: 400, code: "UNAVAILABLE")) }
        await client.cancelRequests()
    }

    func testFileOnlyPostSendsOrderedIDsWithoutAnEmptyTextField() async throws {
        NativeAPIStub.respond(status: 200, body: "{\"createdNote\":{\"id\":\"n\",\"createdAt\":\"2026-11-16T00:00:00Z\",\"visibility\":\"followers\",\"user\":{\"id\":\"u\",\"username\":\"synthetic\"}}}")
        let client = try api()
        _ = try await client.create(text: " \n", cw: nil, visibility: "followers", fileIDs: ["second", "first"])
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
        XCTAssertNil(body["text"])
        XCTAssertEqual(body["fileIds"] as? [String], ["second", "first"])
        XCTAssertEqual(body["visibility"] as? String, "followers")
    }

    func testMultipartUploadUsesBearerHeaderAndNeverWritesTheTokenIntoItsBody() async throws {
        NativeAPIStub.respond(status: 200, body: "{\"id\":\"file\",\"name\":\"synthetic\",\"type\":\"text/plain\",\"isSensitive\":false}")
        let source = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let bytes = Data("synthetic upload bytes".utf8)
        try bytes.write(to: source)
        defer { try? FileManager.default.removeItem(at: source) }
        let client = try api()
        _ = try await client.upload(source: source, entry: NativeAttachmentDraft(name: "synthetic.txt", byteCount: bytes.count, mimeType: "text/plain"))
        let request = try XCTUnwrap(NativeAPIStub.lastRequest()), body = try XCTUnwrap(NativeAPIStub.lastBody())
        XCTAssertEqual(request.url?.absoluteString, "https://synthetic.example/api/drive/files/create")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer synthetic-native-token")
        XCTAssertEqual(request.value(forHTTPHeaderField: "User-Agent"), "GridSpace-iOS/0.1")
        XCTAssertNil(request.value(forHTTPHeaderField: "Cookie"))
        XCTAssertNotNil(body.range(of: bytes))
        XCTAssertNil(body.range(of: Data("synthetic-native-token".utf8)))
    }

    func testRestoredAttachmentMustStillBelongToThePostingAccount() async throws {
        NativeAPIStub.respond(status: 200, body: "{\"id\":\"file\",\"userId\":\"other\",\"name\":\"synthetic\",\"type\":\"text/plain\",\"isSensitive\":false}")
        let client = try api()
        do { try await client.verifyOwnFile("file", owner: "owner"); XCTFail("Reject a different owner") }
        catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
    }

    func testConversationOffsetAndReplyCursorUseTheirDistinctPaginationContracts() async throws {
        NativeAPIStub.respond(status: 200, body: "[]")
        let client = try api()
        _ = try await client.conversation("target", offset: 40)
        var body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
        XCTAssertEqual(body["offset"] as? Int, 40); XCTAssertEqual(body["limit"] as? Int, 20)
        XCTAssertEqual(body["noteId"] as? String, "target"); XCTAssertNil(body["untilId"])
        _ = try await client.replies("target", until: "cursor")
        body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
        XCTAssertEqual(body["untilId"] as? String, "cursor"); XCTAssertEqual(body["limit"] as? Int, 30); XCTAssertNil(body["offset"])
    }
    func testPollVoteSendsAnIntegerChoiceAndAcceptsAnEmptySuccessResponse() async throws {
        NativeAPIStub.respond(status: 204, body: "")
        let client = try api()
        try await client.vote("target", choice: 1)
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
        XCTAssertEqual(body["choice"] as? Int, 1); XCTAssertEqual(body["noteId"] as? String, "target")
        XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.path, "/api/notes/polls/vote")
    }
    func testProfileFiltersNeverCombineRepliesWithFilesAndKeepTheNoteCursor() async throws {
        NativeAPIStub.respond(status: 200, body: "[]")
        let client = try api()
        for filter in ClientProfileFilter.allCases {
            _ = try await client.userNotes("target", filter: filter, until: "note-cursor")
            let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
            XCTAssertEqual(body["userId"] as? String, "target"); XCTAssertEqual(body["untilId"] as? String, "note-cursor")
            XCTAssertEqual(body["withReplies"] as? Bool, filter == .replies); XCTAssertEqual(body["withFiles"] as? Bool, filter == .media)
            XCTAssertEqual(body["limit"] as? Int, 30); XCTAssertNil(body["allowPartial"])
        }
    }
    func testFollowingAndFollowersKeepTheRelationshipCursorAndDistinctRoutes() async throws {
        NativeAPIStub.respond(status: 200, body: "[]")
        let client = try api()
        for kind: ClientPeopleKind in [.following, .followers] {
            _ = try await client.people("owner", kind: kind, until: "edge-cursor")
            let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
            XCTAssertEqual(body["untilId"] as? String, "edge-cursor"); XCTAssertEqual(body["userId"] as? String, "owner")
            XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.path, "/api/" + kind.endpoint)
        }
    }
    func testExplicitRelationshipActionsUseTheirOwnEndpointsAndVerifyTheReturnedTarget() async throws {
        NativeAPIStub.respond(status: 200, body: "{\"id\":\"target\"}")
        let client = try api()
        for action: ClientFollowAction in [.follow, .request, .unfollow, .cancelRequest] {
            try await client.changeFollowing("target", action: action)
            XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.path, "/api/" + action.endpoint)
        }
        NativeAPIStub.respond(status: 200, body: "{\"id\":\"other\"}")
        do { try await client.changeFollowing("target", action: .follow); XCTFail("Reject a mismatched response") }
        catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
    }
    func testReplacingAClientCannotRetargetAnOlderAccountsRequests() async throws {
        NativeAPIStub.respond(status: 200, body: "[]")
        let old = try api(token: "synthetic-old-account"), new = try api(token: "synthetic-new-account")
        for (client, expected) in [(old, "synthetic-old-account"), (new, "synthetic-new-account"), (old, "synthetic-old-account")] {
            _ = try await client.timeline(.home)
            let body = try JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any]
            XCTAssertEqual(body?["i"] as? String, expected)
        }
        await old.cancelRequests(); await new.cancelRequests()
    }
}

final class NativeAPIStub: URLProtocol, @unchecked Sendable {
    private final class Storage: @unchecked Sendable {
        let lock = NSLock()
        var response = (200, "[]")
        var captured: (URLRequest, Data)?
        var history: [(URLRequest, Data)] = []
        var routes: [String: (Int, String)] = [:]
    }
    private static let storage = Storage()
    static func respond(status: Int, body: String) { storage.lock.lock(); defer { storage.lock.unlock() }; storage.response = (status, body) }
    static func respond(path: String, status: Int, body: String) { storage.lock.lock(); defer { storage.lock.unlock() }; storage.routes[path] = (status, body) }
    static func bodies(path: String) -> [Data] { storage.lock.lock(); defer { storage.lock.unlock() }; return storage.history.filter { $0.0.url?.path == path }.map { $0.1 } }
    static func reset() { storage.lock.lock(); defer { storage.lock.unlock() }; storage.captured = nil; storage.history = []; storage.routes = [:]; storage.response = (200, "[]") }
    static func lastRequest() -> URLRequest? { storage.lock.lock(); defer { storage.lock.unlock() }; return storage.captured?.0 }
    static func lastBody() -> Data? { storage.lock.lock(); defer { storage.lock.unlock() }; return storage.captured?.1 }
    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "synthetic.example" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        var body = request.httpBody ?? Data()
        if body.isEmpty, let stream = request.httpBodyStream {
            stream.open(); defer { stream.close() }
            var buffer = [UInt8](repeating: 0, count: 1024)
            while stream.hasBytesAvailable { let count = stream.read(&buffer, maxLength: buffer.count); if count <= 0 { break }; body.append(buffer, count: count) }
        }
        Self.storage.lock.lock(); Self.storage.captured = (request, body); Self.storage.history.append((request, body)); let response = Self.storage.routes[request.url?.path ?? ""] ?? Self.storage.response; Self.storage.lock.unlock()
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: response.0, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(response.1.utf8)); client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

extension NativeAPITests {
    func testPeerAttachmentUsesAuthenticatedLocalProxyAndReportsRevocation() async throws {
        let note = try JSONDecoder().decode(ClientPeerChannelNote.self, from: Data("""
        {
            "id":"n1","origin":"https://peer.example","createdAt":"2026-12-21T08:00:00.000Z",
            "author":{"username":"person","host":"peer.example"},"channelId":"c1",
            "files":[{"id":"f1","name":"cat.png","type":"image/png","size":3,"isSensitive":false}]
        }
        """.utf8))
        let source = try XCTUnwrap(NativePeerFile(note: note, channel: "c1", origin: note.origin, quoted: false, fileID: "f1"))
        NativeAPIStub.respond(status: 200, body: #"{"type":"image/png","data":"AQID"}"#)
        let client = try api()
        let data = try await client.peerFile(source)
        XCTAssertEqual(data, Data([1, 2, 3]))
        XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.absoluteString, "https://synthetic.example/api/gridspace/private-file")
        let body = try JSONDecoder().decode([String: String].self, from: XCTUnwrap(NativeAPIStub.lastBody()))
        XCTAssertEqual(body, ["noteId": "n1", "channelId": "c1", "fileId": "f1", "i": "synthetic-native-token"])
        for reason in ["AUTHORIZATION_REVOKED", "LINK_REVOKED", "UNAVAILABLE"] {
            NativeAPIStub.respond(status: 400, body: #"{"error":{"code":"GRIDSPACE_PRIVATE_UNAVAILABLE","info":{"reason":"\#(reason)"}}}"#)
            do {
                _ = try await client.peerFile(source)
                XCTFail("Unauthorized attachment must fail")
            } catch {
                XCTAssertEqual(NativePeerFile.revoked(error), reason != "UNAVAILABLE")
            }
        }
    }
}

extension NativeAPITests {
    func testPeerThreadContextValidatesMembershipAndDedicatedProvenance() async throws {
        let client = try api()
        let peer = try ServerOrigin("https://peer.example")
        let local = try ServerOrigin("https://synthetic.example")
        func snapshot(_ id: String, _ fields: String) -> String {
            #"{ "id":"\#(id)", "origin":"https://peer.example","createdAt":"2026-12-21T08:00:00.000Z","author":{"username":"person","host":"peer.example"},"files":[],\#(fields) }"#
        }
        func source(_ json: String) throws -> NativePeerSource {
            let note = try JSONDecoder().decode(ClientPeerChannelNote.self, from: Data(json.utf8))
            return NativePeerSource(note: note, channel: "c1", peer: peer, local: local, name: "Channel")
        }
        func respond(_ json: String) {
            NativeAPIStub.respond(status: 200, body: #"{"notes":[\#(json)],"observedAt":"2026-12-21T08:00:00.000Z","cursor":null}"#)
        }
        func body() throws -> [String: Any] {
            try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
        }

        let original = snapshot("n1", #""channelId":"c1""#)
        let channel = try XCTUnwrap(NativePeerThreadQuery(try source(original), older: false))
        respond(original)
        _ = try await client.peerThread(channel, show: "n1")
        XCTAssertEqual(try body()["mode"] as? String, "show")
        respond(snapshot("n2", #""channelId":"c1""#))
        _ = try await client.peerThread(channel, cursor: "next")
        XCTAssertEqual(try body()["contextScope"] as? String, "channel")
        XCTAssertEqual(try body()["cursor"] as? String, "next")
        XCTAssertEqual(try body()["order"] as? String, "oldest")
        _ = try await client.peerThread(channel, validating: ["n2"])
        XCTAssertEqual(try body()["contextMode"] as? String, "context")
        XCTAssertEqual(try body()["mode"] as? String, "validate")
        XCTAssertEqual(try body()["ids"] as? [String], ["n2"])
        respond(snapshot("n2", #""channelId":"c2""#))
        do { _ = try await client.peerThread(channel); XCTFail("Unrelated channel returned") }
        catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }

        let fields = #""localOnly":true,"includeDefault":false,"visibility":"public","multiNoteKind":"root","uri":"https://peer.example/notes/n1""#
        let conversation = try XCTUnwrap(NativePeerThreadQuery(try source(snapshot("n1", fields)), older: false))
        respond(snapshot("n2", #""localOnly":true,"includeDefault":false,"visibility":"home","multiNoteKind":"conversation-reply","uri":"https://peer.example/notes/n2""#))
        let page = try await client.peerThread(conversation)
        XCTAssertEqual(page.notes.first?.id, "n2")
        XCTAssertNil(try body()["channelId"])
        XCTAssertNil(try body()["contextScope"])
        XCTAssertEqual(try body()["conversationUri"] as? String, "https://peer.example/notes/n1")
        XCTAssertNil(NativePeerThreadQuery(try source(snapshot("n2", fields)), older: false))
        XCTAssertNil(NativePeerThreadQuery(try source(snapshot("n1", fields.replacingOccurrences(of: "peer.example", with: "other.example"))), older: false))
    }
}

extension NativeAPITests {
    func testPeerVoteChecksActorAndAuthoritativeResultBeforeUpdating() async throws {
        let noteJSON = """
        {
            "id":"n1","origin":"https://peer.example","createdAt":"2026-12-21T08:00:00.000Z",
            "author":{"username":"person","host":"peer.example"},"channelId":"c1","files":[],
            "poll":{"multiple":false,"choices":[{"text":"Yes","votes":0,"isVoted":false},{"text":"No","votes":4}]}
        }
        """
        let note = try JSONDecoder().decode(ClientPeerChannelNote.self, from: Data(noteJSON.utf8))
        let target = try XCTUnwrap(NativePeerVoteTarget(note, channel: "c1", origin: note.origin))
        let client = try api()
        let reply = #"{"canInteract":true,"account":{"uri":"https://peer.example/users/me"},"note":\#(noteJSON)}"#
        NativeAPIStub.respond(status: 200, body: reply)
        let prepared = try await client.peerPoll(target)
        let request = try JSONDecoder().decode([String: String].self, from: XCTUnwrap(NativeAPIStub.lastBody()))
        XCTAssertEqual(request["action"], "prepare")
        XCTAssertEqual(request["channelId"], "c1")
        XCTAssertNil(request["choice"])
        XCTAssertNil(request["expectedActorUri"])
        do {
            _ = try await client.peerPoll(target, vote: (prepared, 99))
            XCTFail("Out of range vote sent")
        } catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
        XCTAssertEqual(NativeAPIStub.bodies(path: "/api/gridspace/private-action").count, 1)

        let committed = reply.replacingOccurrences(of: #""votes":0,"isVoted":false"#, with: #""votes":3,"isVoted":true"#)
        NativeAPIStub.respond(status: 200, body: committed)
        let result = try await client.peerPoll(target, vote: (prepared, 0))
        XCTAssertEqual(result.note.poll?.totalVotes, 7)
        XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.path, "/api/gridspace/private-action")
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
        XCTAssertEqual(body["action"] as? String, "vote")
        XCTAssertEqual(body["choice"] as? Int, 0)
        XCTAssertEqual(body["expectedActorUri"] as? String, prepared.account.uri)
        XCTAssertNil(body["reaction"])
        for invalid in [reply, committed.replacingOccurrences(of: "/users/me", with: "/users/other")] {
            NativeAPIStub.respond(status: 200, body: invalid)
            do {
                _ = try await client.peerPoll(target, vote: (prepared, 0))
                XCTFail("Mismatched actor or unchanged vote")
            } catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
        }
    }

    func testLinkedQuoteUsesViewerAuthenticationAndChecksQuotePermission() async throws {
        let client = try api()
        let value = "https://synthetic.example/gridspace/private?noteId=n1&channelId=c1"
        let response = """
        {"note":{
            "id":"n1","origin":"https://peer.example","createdAt":"2026-12-21T08:00:00.000Z",
            "author":{"username":"person","host":"peer.example"},"channelId":"c1","files":[],
            "canQuoteOutside":true, "cw":"Spoiler", "text":"Body"
        },"localNote":null}
        """
        NativeAPIStub.respond(status: 200, body: response)
        let quote = try await client.linkedQuote(value)
        XCTAssertEqual(quote.note?.cw, "Spoiler")
        XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.absoluteString, "https://synthetic.example/api/gridspace/note-link")
        let request = try JSONDecoder().decode([String: String].self, from: XCTUnwrap(NativeAPIStub.lastBody()))
        XCTAssertEqual(request, ["i": "synthetic-native-token", "url": value])
        for invalid in [response.replacingOccurrences(of: "true", with: "false"),
                        response.replacingOccurrences(of: "c1", with: "c2"),
                        response.replacingOccurrences(of: "n1", with: "n2")] {
            NativeAPIStub.respond(status: 200, body: invalid)
            do { _ = try await client.linkedQuote(value); XCTFail("Do not render unrelated or restricted quotes") }
            catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
        }
    }
}

extension NativeAPITests {
    private func peerMovie(size: Int) throws -> NativePeerFile {
        let note = try JSONDecoder().decode(ClientPeerChannelNote.self, from: Data("""
        {
            "id":"n1","origin":"https://peer.example","createdAt":"2026-12-21T08:00:00.000Z",
            "author":{"username":"person","host":"peer.example"},"channelId":"c1",
            "files":[{"id":"f1","name":"clip.mp4","type":"video/mp4","size":\(size),"isSensitive":false,
                     "url":"https://other.example/ignore.mp4"}]
        }
        """.utf8))
        return try XCTUnwrap(NativePeerFile(note: note, channel: "c1", origin: note.origin, quoted: false, fileID: "f1"))
    }

    func testPeerVideoRequestsAnAuthenticatedRangePast16MiB() async throws {
        let file = try peerMovie(size: 20_971_523)
        XCTAssertNil(file.direct)
        XCTAssertFalse(file.allowsDownload)
        XCTAssertTrue(file.requiresVideoStream)
        XCTAssertTrue(try peerMovie(size: 0).requiresVideoStream)
        XCTAssertFalse(try peerMovie(size: 200).requiresVideoStream)
        let client = try api()
        NativeAPIStub.respond(status: 200, body: #"{"type":"video/mp4","offset":20971520,"total":20971523,"data":"AQID"}"#)
        let reply = try await client.peerVideo(file, offset: 20_971_520)
        XCTAssertEqual(reply.bytes, Data([1, 2, 3]))
        XCTAssertEqual(NativeAPIStub.lastRequest()?.url?.absoluteString, "https://synthetic.example/api/gridspace/private-video")
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(NativeAPIStub.lastBody())) as? [String: Any])
        XCTAssertEqual(body["offset"] as? Int, 20_971_520)
        XCTAssertEqual(body["length"] as? Int, 2_097_152)
        XCTAssertEqual(body["noteId"] as? String, "n1")
        XCTAssertEqual(body["fileId"] as? String, "f1")
        XCTAssertEqual(body["channelId"] as? String, "c1")
        XCTAssertEqual(body["i"] as? String, "synthetic-native-token")
        NativeAPIStub.respond(status: 400, body: #"{"error":{"code":"GRIDSPACE_PRIVATE_UNAVAILABLE","info":{"reason":"LINK_REVOKED"}}}"#)
        do {
            _ = try await client.peerVideo(file, offset: 0)
            XCTFail("Must reject revocation")
        } catch { XCTAssertTrue(NativePeerFile.revoked(error)) }
    }

    func testPeerVideoRejectsMalformedOrMismatchedRanges() throws {
        let file = try peerMovie(size: 20_971_523)
        let offset = 20_971_520
        for response in [
            NativeVideoChunk.Response(offset: offset + 1, total: offset + 3, type: "video/mp4", data: "AQID"),
            .init(offset: offset, total: offset + 4, type: "video/mp4", data: "AQIDBA=="),
            .init(offset: offset, total: offset + 3, type: "video/mp4", data: "AQI="),
            .init(offset: offset, total: offset + 3, type: "image/png", data: "AQID"),
            .init(offset: offset, total: offset + 3, type: "video/mp4", data: "!!!!")
        ] {
            XCTAssertThrowsError(try NativeVideoChunk(response, offset: offset, file: file))
        }
    }

    @MainActor
    func testPeerVideoSharesConcurrentReadsAndDiscardsCacheOnClose() async throws {
        actor Requests {
            var count = 0
            func read() { count += 1 }
        }
        let calls = Requests()
        let file = try peerMovie(size: 0)
        let stream = try NativePeerVideoStream(file: file, fetch: { offset in
            await calls.read()
            return try NativeVideoChunk(.init(offset: offset, total: 3, type: "video/mp4", data: "AQID"),
                                        offset: offset, file: file)
        }, revoked: {})
        async let first = stream.chunk(at: 0)
        async let second = stream.chunk(at: 1)
        let chunks = try await [first, second]
        XCTAssertEqual(chunks.map(\.offset), [0, 0])
        _ = try await stream.chunk(at: 2)
        let count = await calls.count
        XCTAssertEqual(count, 1)
        stream.invalidate()
        do {
            _ = try await stream.chunk(at: 0)
            XCTFail("Closed player must not return cached private bytes")
        } catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
    }
}
