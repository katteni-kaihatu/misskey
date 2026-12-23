// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import XCTest
@testable import GridSpace

@MainActor
final class NativeReactionUsersTests: XCTestCase {
    func testFirstDisplaySortsByCountButLiveUpdatesKeepExistingTargetsStill() {
        let first = NativeReactionOrder.keys(["👍": 3, "❤": 8, "😂": 1, "🎉": 0], keeping: [])
        XCTAssertEqual(first, ["❤", "👍", "😂"])
        XCTAssertEqual(NativeReactionOrder.keys(["👍": 0, "❤": 2, "😂": 9, "🎉": 10], keeping: first),
                       ["❤", "😂", "🎉"])
    }

    func testPeerReactionPreviewsAreGroupedByEmojiAndDeduplicatedByURI() throws {
        let peer = try ServerOrigin("https://peer.ios.test")
        let account = ["username": "other", "host": peer.host, "uri": "https://peer.ios.test/users/a"]
        let row: [String: Any] = ["reaction": ":wave@.:", "account": account]
        let data = try JSONSerialization.data(withJSONObject: [
            "id": "peer", "createdAt": "2026-11-16T00:00:00Z", "origin": peer.url.absoluteString,
            "files": [], "author": account, "reactionPreviews": [row, row]
        ] as [String: Any])
        let note = try JSONDecoder().decode(ClientPeerChannelNote.self, from: data)
        XCTAssertEqual(note.reactors(for: ":wave:").map(\.username), ["other"])
        XCTAssertTrue(note.reactors(for: "👍").isEmpty)
        XCTAssertEqual(NativePeerReactionKey.adding(":wave@.:", source: peer), ":wave@peer.ios.test:")
        XCTAssertEqual(NativePeerReactionKey.adding(":wave@another.test:", source: peer), ":wave@another.test:")
        XCTAssertEqual(NativePeerReactionKey.adding("👍", source: peer), "👍")
    }

    func testTenUniqueAvatarsAndImmediateOptimisticOwnerInsertionAndRemoval() async throws {
        let api = ReactorAPI(), model = NativeReactionUsersModel()
        await model.load(note: "note", reaction: "😂", extended: true, api: api, accepts: { true })
        XCTAssertEqual(model.users.count, 10)
        let owner = try await api.account()
        let selected = model.previews(owner: owner, selected: true)
        XCTAssertEqual(selected.count, 10); XCTAssertEqual(selected.first?.id, owner.id)
        XCTAssertEqual(Set(selected.map(\.id)).count, selected.count)
        XCTAssertFalse(model.previews(owner: owner, selected: false).contains { $0.id == owner.id })
    }
    func testActorPageAfterSessionClearCannotRepopulateOldAccountState() async throws {
        let api = ReactorAPI(hold: true), model = NativeReactionUsersModel()
        let task = Task { await model.load(note: "note", reaction: "😂", extended: true, api: api, accepts: { true }) }
        for _ in 0..<200 { if await api.waiting { break }; await Task.yield() }
        let waiting = await api.waiting; XCTAssertTrue(waiting)
        model.clear(); await api.release(); await task.value
        XCTAssertTrue(model.users.isEmpty)
    }
}
private actor ReactorAPI: NativeEmojiAPI {
    let hold: Bool
    var continuation: CheckedContinuation<Void, Never>?
    var waiting: Bool { continuation != nil }
    init(hold: Bool = false) { self.hold = hold }
    func release() { continuation?.resume(); continuation = nil }
    func reactionUsers(note: String, reaction: String, extended: Bool) async throws -> [ClientUser] {
        if hold { await withCheckedContinuation { continuation = $0 } }
        return try (0..<12).map { try user(String($0 % 11)) }
    }
    func user(_ id: String) throws -> ClientUser {
        try JSONDecoder().decode(ClientUser.self, from: JSONSerialization.data(withJSONObject: ["id": id, "username": "synthetic-" + id]))
    }
    func account() throws -> ClientUser { try user("0") }
    func emojis() -> [ClientCustomEmoji] { [] }
    func emoji(_ name: String) throws -> ClientCustomEmoji { throw ClientAPIError.invalidResponse }
    func note(_ id: String) throws -> ClientNote { throw ClientAPIError.invalidResponse }
    func react(note: String, reaction: String, extended: Bool) {}
    func removeReaction(note: String, reaction: String?, extended: Bool) {}
}
