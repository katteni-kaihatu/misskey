// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import XCTest
@testable import GridSpace

final class NativePeerUploadsTests: XCTestCase {
    private let actor = "https://synthetic.example/users/me"
    private let peerPath = "/api/gridspace/private-upload"
    private let drivePath = "/api/drive/files/create"
    private let receipt = #"{"visibility":"public","localOnly":true,"canReply":true,"canAttach":true,"maxTextLength":3000,"account":{"uri":"https://synthetic.example/users/me","host":"synthetic.example","username":"actor"}}"#

    private func source(_ conversation: Bool = false, exportable: Bool = false) throws -> NativePeerSource {
        let extra = conversation
            ? #""multiNoteKind":"root","includeDefault":false,"localOnly":true,"channelPlacements":[{"state":"active","origin":"https://peer.example","channelId":"abc","canonicalUri":"https://peer.example/notes/n1"}]"#
            : #""channelId":"abc","canQuoteOutside":\#(exportable)"#
        let json = #"{"id":"n1","origin":"https://peer.example","createdAt":"2026-12-01T00:00:00Z","author":{"username":"peer","host":"peer.example"},"uri":"https://peer.example/notes/n1","visibility":"public","files":[],"text":"test",\#(extra)}"#
        return NativePeerSource(note: try JSONDecoder().decode(ClientPeerChannelNote.self, from: Data(json.utf8)),
            channel: "abc", peer: try ServerOrigin("peer.example"), local: try ServerOrigin("synthetic.example"), name: "music")
    }
    private func target(_ conversation: Bool = false, receipt: String? = nil, expected: String? = nil) throws -> NativePeerUploadTarget {
        try NativePeerUploadTarget(source: source(conversation), owner: "me", expectedActor: expected ?? actor,
            receipt: JSONDecoder().decode(NativePeerReceipt.self, from: Data((receipt ?? self.receipt).utf8)))
    }
    private func api() throws -> NativeAPI {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [NativeAPIStub.self]
        return NativeAPI(origin: try ServerOrigin("synthetic.example"), token: "test-token", configuration: config)
    }
    private func fixture() throws -> (URL, NativeAttachmentFiles, NativeAttachmentDraft) {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let entry = NativeAttachmentDraft(name: "test.png", comment: "caption", sensitive: true, byteCount: 3, mimeType: "image/png")
        try Data("abc".utf8).write(to: dir.appendingPathComponent(entry.id.uuidString))
        return (dir, NativeAttachmentFiles(testing: true, directory: dir), entry)
    }
    override func tearDown() { NativeAPIStub.reset(); super.tearDown() }

    func testCrossChannelUploadUsesDestinationAndRejectsUnapprovedSource() throws {
        let info = try JSONDecoder().decode(NativePeerReceipt.self, from: Data(receipt.utf8))
        let other = NativePostDestinations.Channel(peer: "https://peer.example", channelID: "second", name: "new")
        let target = try NativePeerUploadTarget(source: source(exportable: true), owner: "me", expectedActor: actor, receipt: info, destination: other)
        XCTAssertEqual(Dictionary(uniqueKeysWithValues: target.fields)["channelId"], "second")
        XCTAssertThrowsError(try NativePeerUploadTarget(source: source(), owner: "me", expectedActor: actor, receipt: info, destination: other))
    }

    func testLinkedUploadChecksActorPermissionsAndMetadataBeforeSending() throws {
        let linked = receipt.replacingOccurrences(of: "synthetic.example", with: "peer.example")
        XCTAssertThrowsError(try target(receipt: linked, expected: "https://peer.example/users/me"))
        XCTAssertThrowsError(try target(expected: "https://peer.example/users/other"))
        XCTAssertThrowsError(try target(receipt: receipt.replacingOccurrences(of: "canAttach\":true", with: "canAttach\":false")))
        XCTAssertThrowsError(try target(receipt: receipt.replacingOccurrences(of: "canReply\":true", with: "canReply\":false")))
        let destination = try target()
        var entry = NativeAttachmentDraft(name: "image", byteCount: 16 * 1024 * 1024, mimeType: "image/png")
        XCTAssertNoThrow(try destination.validate(entry))
        entry.byteCount += 1
        XCTAssertThrowsError(try destination.validate(entry))
        entry.byteCount = 1; entry.comment = String(repeating: "猫", count: 501)
        XCTAssertThrowsError(try destination.validate(entry))
        entry.comment = ""; entry.driveID = "localfile"
        XCTAssertThrowsError(try destination.validate(entry))
    }

    func testMultipartKeepsDriveAndLinkedTargetsSeparate() async throws {
        let (dir, files, entry) = try fixture()
        defer { try? FileManager.default.removeItem(at: dir) }
        let api = try api()
        NativeAPIStub.respond(path: peerPath, status: 200, body: #"{"id":"peerFile","name":"test.png"}"#)
        for conversation in [false, true] {
            let id = try await api.uploadPeer(source: files.url(entry.id), entry: entry, target: target(conversation))
            XCTAssertEqual(id, "peerFile")
            let request = try XCTUnwrap(NativeAPIStub.lastRequest())
            XCTAssertEqual(request.url?.path, peerPath)
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer test-token")
            let body = String(decoding: try XCTUnwrap(NativeAPIStub.lastBody()), as: UTF8.self)
            XCTAssertFalse(body.contains("test-token"))
            XCTAssertFalse(body.contains("name=\"force\""))
            XCTAssertTrue(body.contains("name=\"expectedActorUri\"\r\n\r\n" + actor))
            XCTAssertTrue(body.contains("name=\"comment\"\r\n\r\ncaption"))
            XCTAssertTrue(body.contains("name=\"isSensitive\"\r\n\r\ntrue"))
            XCTAssertEqual(body.contains("name=\"channelId\"\r\n\r\nabc"), !conversation)
            XCTAssertEqual(body.contains("name=\"noteId\"\r\n\r\nn1"), conversation)
            XCTAssertEqual(body.contains("name=\"conversationUri\"\r\n\r\nhttps://peer.example/notes/n1"), conversation)
        }
        XCTAssertTrue(NativeAPIStub.bodies(path: drivePath).isEmpty)
    }

    @MainActor func testUploadIsReusedOnlyForTheOriginalRoute() async throws {
        let (dir, files, entry) = try fixture()
        defer { try? FileManager.default.removeItem(at: dir) }
        let api = try api(), uploads = NativePeerUploads()
        NativeAPIStub.respond(path: peerPath, status: 200, body: #"{"id":"peerFile","name":"test.png"}"#)
        for _ in 0..<2 {
            let ids = try await uploads.transfer([entry], files: files, api: api, owner: "me", target: target(), accepts: { true })
            XCTAssertEqual(ids, ["peerFile"])
        }
        do {
            _ = try await uploads.transfer([entry], files: files, api: api, owner: "me", target: target(true), accepts: { true })
            XCTFail("Do not reuse a channel upload in a conversation")
        } catch { XCTAssertEqual(error as? ClientAPIError, .invalidResponse) }
        XCTAssertEqual(NativeAPIStub.bodies(path: peerPath).count, 1)
        XCTAssertTrue(NativeAPIStub.bodies(path: "/api/drive/files/show").isEmpty)
    }

    @MainActor func testUnknownUploadOutcomeStopsResend() async throws {
        let (dir, files, entry) = try fixture()
        defer { try? FileManager.default.removeItem(at: dir) }
        let api = try api(), uploads = NativePeerUploads()
        NativeAPIStub.respond(path: peerPath, status: 502, body: "{}")
        for _ in 0..<2 {
            do {
                _ = try await uploads.transfer([entry], files: files, api: api, owner: "me", target: target(), accepts: { true })
                XCTFail("A lost upload must not be retried")
            } catch { XCTAssertTrue(uploads.unresolved([entry])) }
        }
        XCTAssertEqual(NativeAPIStub.bodies(path: peerPath).count, 1)
    }

    @MainActor func testNonDelegatedUploadsUseTheLocalDriveAndVerifyOwnership() async throws {
        let (dir, files, entry) = try fixture()
        defer { try? FileManager.default.removeItem(at: dir) }
        let api = try api(), uploads = NativePeerUploads()
        let file = #"{"id":"localFile","name":"test.png","type":"image/png","userId":"me","isSensitive":true,"comment":"caption"}"#
        NativeAPIStub.respond(path: drivePath, status: 200, body: file)
        NativeAPIStub.respond(path: "/api/drive/files/show", status: 200, body: file)
        let ids = try await uploads.transfer([entry], files: files, api: api, owner: "me", target: nil, accepts: { true })
        XCTAssertEqual(ids, ["localFile"])
        XCTAssertTrue(NativeAPIStub.bodies(path: peerPath).isEmpty)
        XCTAssertEqual(NativeAPIStub.bodies(path: drivePath).count, 1)
        XCTAssertEqual(NativeAPIStub.bodies(path: "/api/drive/files/show").count, 1)
    }
}
