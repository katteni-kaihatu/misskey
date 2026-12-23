// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import XCTest
@testable import GridSpace

final class NativeComposeOptionsTests: XCTestCase {
    func testPollValidatesBoundariesBeforePostingAndEncodesMilliseconds() throws {
        var options = NativeComposeOptions()
        let now = Date(timeIntervalSince1970: 100)
        options.pollEnabled = true
        for optionsList in [["a"], ["x", " "], ["x", " x "], ["a", String(repeating: "猫", count: 51)], (0...10).map({ String($0) })] {
            options.choices = optionsList
            XCTAssertThrowsError(try options.parameters(visibility: "public", forceLocal: false, now: now))
        }
        options.choices = [" はい ", "いいえ"]
        options.multiple = true
        options.expiresAt = now
        XCTAssertNotNil(options.issue(visibility: "public", now: now))
        options.expiresAt = now.addingTimeInterval(5)
        options.scheduledAt = now.addingTimeInterval(6)
        XCTAssertNotNil(options.issue(visibility: "public", now: now))
        options.scheduledAt = now.addingTimeInterval(1)
        let body = try options.parameters(visibility: "public", forceLocal: false, now: now)
        let poll = try XCTUnwrap(body["poll"] as? [String: Any])
        XCTAssertEqual(poll["multiple"] as? Bool, true)
        XCTAssertEqual(poll["expiresAt"] as? Int, 105000)
        XCTAssertEqual(poll["choices"] as? [String], ["はい", "いいえ"])
    }

    func testRecipientIDsAreUniqueAndNeverSentToPublicFeeds() throws {
        var options = NativeComposeOptions()
        options.delivery = .noRelay
        XCTAssertThrowsError(try options.parameters(visibility: "specified", forceLocal: false))
        let recipient = NativeComposeOptions.Recipient(id: "one", handle: "@one")
        options.recipients = [recipient, recipient]
        XCTAssertThrowsError(try options.parameters(visibility: "specified", forceLocal: false))
        options.recipients = [recipient]
        let direct = try options.parameters(visibility: "specified", forceLocal: false)
        XCTAssertEqual(direct["visibleUserIds"] as? [String], ["one"])
        XCTAssertNil(direct["noRelay"])
        let general = try options.parameters(visibility: "public", forceLocal: false)
        XCTAssertNil(general["visibleUserIds"])
        XCTAssertEqual(general["noRelay"] as? Bool, true)
        XCTAssertNil(general["localOnly"])
        let channel = try options.parameters(visibility: "public", forceLocal: true)
        XCTAssertEqual(channel["localOnly"] as? Bool, true)
        XCTAssertNil(channel["noRelay"])
    }

    func testLegacyDraftAndRestoredDirectDraft() throws {
        let data = Data(#"{"text":"a","cw":"","useCW":false,"visibility":"home","outcomeUnknown":false}"#.utf8)
        var draft = try JSONDecoder().decode(NativeDraft.self, from: data)
        XCTAssertEqual(draft.options, NativeComposeOptions())
        draft.visibility = "specified"
        draft.options.recipients = [.init(id: "one", handle: "@one")]
        draft.options.reactions = .nonSensitiveOnlyForLocalLikeOnlyForRemote
        draft.options.hashtags = " 猫 #犬 "
        XCTAssertEqual(draft.options.content(draft.text), "a\n#猫 #犬")
        let body = try draft.options.parameters(visibility: "specified", forceLocal: false)
        XCTAssertEqual(body["reactionAcceptance"] as? String, "nonSensitiveOnlyForLocalLikeOnlyForRemote")
        let name = "NativeComposeOptionsTests." + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let store = NativeDraftStore(defaults: defaults), origin = try ServerOrigin("https://synthetic.example")
        XCTAssertTrue(store.write(draft, origin: origin, account: "me", reply: nil))
        XCTAssertEqual(store.read(origin: origin, account: "me", reply: nil), draft)
        XCTAssertNil(store.read(origin: origin, account: "other", reply: nil))
    }

    func testOnlyOwnStandaloneNotesCanBeDeletedForRedrafting() throws {
        func note(_ extra: [String: Any]) throws -> ClientNote {
            var value: [String: Any] = ["id": "abc", "createdAt": "2026-12-01T00:00:00Z", "text": "test",
                                       "user": ["id": "me", "username": "me"], "visibility": "home", "noRelay": true]
            value.merge(extra) { _, updated in updated }
            return try JSONDecoder().decode(ClientNote.self, from: JSONSerialization.data(withJSONObject: value))
        }
        XCTAssertEqual(try NativeDraft(redrafting: note([:]), owner: "me")?.options.delivery, .noRelay)
        XCTAssertNil(try NativeDraft(redrafting: note([:]), owner: "other"))
        XCTAssertNil(try NativeDraft(redrafting: note(["visibility": "specified"]), owner: "me"))
        XCTAssertNil(try NativeDraft(redrafting: note(["channelId": "abc"]), owner: "me"))
        XCTAssertNil(try NativeDraft(redrafting: note(["multiNoteKind": "root"]), owner: "me"))
        XCTAssertNil(try NativeDraft(redrafting: note(["gridspaceQuote": "https://peer.example/notes/a"]), owner: "me"))
    }

    func testSearchEndpointsKeepScopeAndCursorsSeparate() throws {
        let local = try ServerOrigin("https://synthetic.example")
        var criteria = NativeNoteSearch(scope: .local, query: " test ")
        var body = try criteria.parameters(origin: local, user: nil, cursor: "id1")
        XCTAssertEqual(criteria.endpoint, "notes/search")
        XCTAssertEqual(body["query"] as? String, "test")
        XCTAssertEqual(body["host"] as? String, ".")
        XCTAssertEqual(body["untilId"] as? String, "id1")
        criteria.scope = .community
        body = try criteria.parameters(origin: local, user: nil, cursor: "opaque")
        XCTAssertEqual(criteria.endpoint, "gridspace/search")
        XCTAssertEqual(body["cursor"] as? String, "opaque")
        XCTAssertNil(body["untilId"])
        XCTAssertNil(body["host"])
        criteria.scope = .tags
        criteria.query = "#cat #dog | #bird"
        criteria.withFiles = true
        criteria.withPoll = true
        body = try criteria.parameters(origin: local, user: nil, cursor: "id2")
        XCTAssertEqual(criteria.endpoint, "notes/search-by-tag")
        XCTAssertEqual(body["query"] as? [[String]], [["cat", "dog"], ["bird"]])
        XCTAssertEqual(body["poll"] as? Bool, true)
        XCTAssertEqual(body["withFiles"] as? Bool, true)
        XCTAssertNil(body["cursor"])
        criteria.query = "#cat |"
        XCTAssertThrowsError(try criteria.parameters(origin: local, user: nil, cursor: nil))
        criteria.scope = .author
        criteria.author = "@alice"
        XCTAssertThrowsError(try criteria.parameters(origin: local, user: nil, cursor: nil))
    }
}
