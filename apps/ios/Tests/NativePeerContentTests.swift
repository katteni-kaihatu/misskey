// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import XCTest
@testable import GridSpace

final class NativePeerContentTests: XCTestCase {
    private func snapshot(_ extra: String = "") throws -> ClientPeerChannelNote {
        let json = """
        {
            "id":"n1","origin":"https://peer.example","createdAt":"2026-12-21T08:00:00.000Z",
            "author":{"username":"person","host":"peer.example"},"visibility":"public",
            "channelPlacements":[{"origin":"https://peer.example","channelId":"c1","state":"active"}],
            "files":[
                {"id":"f1","name":"cat.png","comment":"猫","type":"image/png","size":3,"isSensitive":false,
                 "url":"https://images.example/cat.png","thumbnailUrl":"https://images.example/small.png"},
                {"id":"f2","name":"cat.mov","type":"video/quicktime","size":400,"isSensitive":false},
                {"id":"f3","name":"cat.jpg","type":"image/jpeg","size":3,"isSensitive":true},
                {"id":"f4","name":"bad.svg","type":"image/svg+xml","size":3,"isSensitive":false},
                {"id":"f5","name":"huge.png","type":"image/png","size":16777217,"isSensitive":false},
                {"id":"link","name":"link.webp","type":"image/webp","size":0,"isSensitive":false,"url":"https://images.example/a.webp"},
                {"id":"noSize","name":"unknown.webp","type":"image/webp","isSensitive":false,"url":"https://images.example/b.webp"},
                {"id":"sensitive","name":"hidden.webp","type":"image/webp","size":0,"isSensitive":true},
                {"id":"invalid","name":"bad.webp","type":"image/webp","size":-1,"isSensitive":false}
            ],
            "emojis":{"cat":"https://images.example/cat.webp"},
            "renoteId":"n2","renote":{
                "id":"n2","origin":"https://peer.example","channelId":"c1","cw":"ネタバレ",
                "author":{"username":"person2","host":"peer.example"},
                "files":[{"id":"f6","name":"purr.mp3","type":"audio/mpeg","size":100,"isSensitive":false}],
                "poll":{"choices":[{"text":"Yes","votes":2,"isVoted":true},{"text":"No","votes":5}],"multiple":false}
            }
            \(extra)
        }
        """
        return try JSONDecoder().decode(ClientPeerChannelNote.self, from: Data(json.utf8))
    }

    private func source(_ note: ClientPeerChannelNote, _ id: String, quoted: Bool = false) -> NativePeerFile? {
        NativePeerFile(note: note, channel: "c1", origin: "https://peer.example", quoted: quoted, fileID: id)
    }

    func testOnlyAuthorizedSnapshotFilesAndMatchingActivePlacement() throws {
        let note = try snapshot(#","multiNoteKind":"root","includeDefault":true"#)
        XCTAssertEqual(note.emojis?["cat"], "https://images.example/cat.webp")
        let file = try XCTUnwrap(source(note, "f1"))
        XCTAssertEqual(file.parameters, ["noteId": "n1", "fileId": "f1", "channelId": "c1"])
        XCTAssertEqual(file.file.comment, "猫")
        XCTAssertNil(file.direct)
        XCTAssertNil(file.thumbnail)
        XCTAssertNil(source(note, "unknown"))
        XCTAssertNil(NativePeerFile(note: note, channel: "c2", origin: "https://peer.example", quoted: false, fileID: "f1"))
        XCTAssertNil(NativePeerFile(note: note, channel: "c1", origin: "https://other.example", quoted: false, fileID: "f1"))
    }

    func testQuotedFileUsesOwnIDAndIsBlockedWhenUnavailable() throws {
        let note = try snapshot()
        XCTAssertEqual(note.renote?.cw, "ネタバレ")
        XCTAssertEqual(note.renote?.poll?.totalVotes, 7)
        XCTAssertEqual(note.renote?.poll?.choices.first?.isVoted, true)
        XCTAssertNil(source(note, "f6"))
        XCTAssertNil(source(note, "f1", quoted: true))
        let audio = try XCTUnwrap(source(note, "f6", quoted: true))
        XCTAssertTrue(audio.isAudio)
        XCTAssertEqual(audio.parameters, ["noteId": "n2", "fileId": "f6", "channelId": "c1"])
        XCTAssertNil(source(try snapshot(#","renoteUnavailable":true"#), "f6", quoted: true))
    }

    func testOnlyDedicatedConversationsUseDirectURLs() throws {
        let note = try snapshot(#","multiNoteKind":"root","includeDefault":false,"uri":"https://peer.example/notes/n1""#)
        XCTAssertEqual(source(note, "f1")?.direct?.host, "images.example")
        XCTAssertEqual(source(note, "f1")?.thumbnail?.path, "/small.png")
    }

    func testLinkedAndMissingSizesAllowBoundedImagePreviews() throws {
        for note in [try snapshot(), try snapshot(#","multiNoteKind":"root","includeDefault":false,"uri":"https://peer.example/notes/n1""#)] {
            for id in ["link", "noSize"] {
                let file = try XCTUnwrap(source(note, id))
                XCTAssertTrue(file.automatic)
                XCTAssertTrue(file.allowsDownload)
                XCTAssertEqual(file.direct != nil, file.dedicated)
                XCTAssertThrowsError(try file.decode(.init(data: "", type: "image/webp")))
            }
            XCTAssertFalse(try XCTUnwrap(source(note, "sensitive")).automatic)
            for id in ["f5", "invalid"] {
                let file = try XCTUnwrap(source(note, id))
                XCTAssertFalse(file.automatic)
                XCTAssertFalse(file.allowsDownload)
            }
        }
    }

    func testAutomaticMediaAndResponseValidation() throws {
        let note = try snapshot()
        let photo = try XCTUnwrap(source(note, "f1"))
        XCTAssertTrue(photo.automatic)
        for id in ["f2", "f3", "f4", "f5"] { XCTAssertFalse(try XCTUnwrap(source(note, id)).automatic) }
        XCTAssertFalse(try XCTUnwrap(source(note, "f4")).canPreview)
        XCTAssertEqual(try photo.decode(.init(data: "AQID", type: "image/png")), Data([1, 2, 3]))
        XCTAssertThrowsError(try photo.decode(.init(data: "AQID", type: "image/jpeg")))
        XCTAssertThrowsError(try photo.decode(.init(data: "invalid!", type: "image/png")))
        XCTAssertThrowsError(try photo.decode(.init(data: "", type: "image/png")))
    }
}

extension NativePeerContentTests {
    func testNestedVoteResolvesOnlyItsAuthorizedQuote() throws {
        let note = try snapshot()
        let target = try XCTUnwrap(NativePeerVoteTarget(note, channel: "c1", origin: note.origin, quoted: true))
        XCTAssertEqual(target.id, "n2")
        XCTAssertNil(NativePeerVoteTarget(note, channel: "c1", origin: note.origin))
        XCTAssertNil(NativePeerVoteTarget(note, channel: "c2", origin: note.origin, quoted: true))
        XCTAssertNil(NativePeerVoteTarget(try snapshot(#","renoteUnavailable":true"#), channel: "c1", origin: note.origin, quoted: true))
    }

    func testPlacementQuoteRequiresAnActiveMatchingCanonicalRoute() throws {
        let local = try ServerOrigin("https://local.example")
        let reference = try XCTUnwrap(URL(string: "https://local.example/notes/n1?gridspaceChannelOrigin=https%3A%2F%2Fpeer.example&gridspaceChannelId=c1"))
        let json = """
        {"localNote":{
            "id":"n1","createdAt":"2026-12-21T08:00:00.000Z","user":{"id":"u","username":"person"},
            "visibility":"public","multiNoteKind":"root","localOnly":true,"includeDefault":false,
            "channelPlacements":[{"origin":"https://peer.example","channelId":"c1","state":"active",
                    "canonicalUri":"https://local.example/notes/n1","isArchived":false}]
        }}
        """
        func allowed(_ body: String) throws -> Bool {
            try JSONDecoder().decode(NativeGridspaceQuote.self, from: Data(body.utf8)).authorized(for: reference, local: local)
        }
        XCTAssertTrue(try allowed(json))
        XCTAssertFalse(try allowed(json.replacingOccurrences(of: "active", with: "removed")))
        XCTAssertFalse(try allowed(json.replacingOccurrences(of: "/notes/n1", with: "/notes/n2")))
        XCTAssertFalse(try allowed(json.replacingOccurrences(of: #""isArchived":false"#, with: #""isArchived":true"#)))
    }
}
