// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import XCTest
@testable import GridSpace

final class NativeServerDraftEditingTests: XCTestCase {
    private let list = "/api/notes/drafts/list"
    private let update = "/api/notes/drafts/update"
    private let fixture = #"""
    {
        "id":"draft1","userId":"owner","text":"first","cw":"warning","hashtag":"music",
        "visibility":"specified","localOnly":true,"visibleUserIds":["recipient1","recipient2"],"replyId":"reply1",
        "fileIds":["file1"],"files":[{"id":"file1","name":"test.jpg","type":"image/jpeg","isSensitive":true,"comment":"alt"}],
        "reactionAcceptance":"likeOnly","scheduledAt":4000000000123,"isActuallyScheduled":true,
        "poll":{"choices":["A","B"],"multiple":true,"expiresAt":"2099-01-01T00:00:00.001Z"}
    }
    """#

    override func tearDown() { NativeAPIStub.reset(); super.tearDown() }

    private func api() throws -> NativeAPI {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [NativeAPIStub.self]
        return NativeAPI(origin: try ServerOrigin("synthetic.example"), token: "test", configuration: config)
    }

    private func draft(_ input: String? = nil) throws -> NativeServerDraft {
        try JSONDecoder().decode(NativeServerDraft.self, from: Data((input ?? fixture).utf8))
    }

    func testChangingTextRepostsAllDeliveryFieldsAndTimestamps() async throws {
        let client = try api(), original = try draft()
        var change = NativeServerDraftEdit(original)
        change.text = "edited"
        NativeAPIStub.respond(path: list, status: 200, body: "[" + fixture + "]")
        NativeAPIStub.respond(path: update, status: 200, body: "{\"updatedDraft\":" + fixture.replacingOccurrences(of: "first", with: "edited") + "}")
        let fresh = try await client.currentServerDraft(original)
        let updated = try await client.updateServerDraft(change, fresh: fresh)
        XCTAssertEqual(updated.text, "edited")
        let data = try XCTUnwrap(NativeAPIStub.bodies(path: update).first)
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(body["draftId"] as? String, "draft1")
        XCTAssertEqual(body["localOnly"] as? Bool, true)
        XCTAssertEqual(body["isActuallyScheduled"] as? Bool, true)
        XCTAssertEqual(body["scheduledAt"] as? Int, 4000000000123)
        XCTAssertEqual(body["visibleUserIds"] as? [String], ["recipient1", "recipient2"])
        XCTAssertEqual(body["fileIds"] as? [String], ["file1"])
        XCTAssertEqual(body["replyId"] as? String, "reply1")
        XCTAssertEqual(body["reactionAcceptance"] as? String, "likeOnly")
        XCTAssertEqual(body["cw"] as? String, "warning")
        XCTAssertEqual(body["hashtag"] as? String, "music")
        let poll = try XCTUnwrap(body["poll"] as? [String: Any])
        XCTAssertEqual(poll["expiresAt"] as? Int, 4070908800001)
        XCTAssertEqual(poll["choices"] as? [String], ["A", "B"])
        XCTAssertEqual(poll["multiple"] as? Bool, true)
    }

    func testOtherClientChangesStopWrite() async throws {
        let client = try api(), original = try draft()
        var change = NativeServerDraftEdit(original)
        change.text = "edited"
        for field in ["recipient1", "reply1", "first", "warning", "music", "alt", "4000000000123"] {
            let replacement = field == "4000000000123" ? "4000000000124" : "other"
            NativeAPIStub.respond(path: list, status: 200, body: "[" + fixture.replacingOccurrences(of: field, with: replacement) + "]")
            let fresh = try await client.currentServerDraft(original)
            do {
                _ = try await client.updateServerDraft(change, fresh: fresh)
                XCTFail("A concurrent change must prevent saving")
            } catch { XCTAssertEqual(error as? NativeDraftEditFailure, .conflict) }
        }
        XCTAssertTrue(NativeAPIStub.bodies(path: update).isEmpty)
    }

    func testScheduleAndRelativePollExpiryRemainIndependent() throws {
        let original = try draft(fixture.replacingOccurrences(of: #""expiresAt":"2099-01-01T00:00:00.001Z""#, with: #""expiredAfter":"3600000""#))
        var change = NativeServerDraftEdit(original)
        change.date = Date(timeIntervalSince1970: 4_000_000_001)
        let body = try change.parameters(fresh: original)
        XCTAssertEqual(body["scheduledAt"] as? Int, 4_000_000_001_000)
        let poll = try XCTUnwrap(body["poll"] as? [String: Any])
        XCTAssertEqual(poll["expiredAfter"] as? Int, 3_600_000)
        XCTAssertTrue(poll["expiresAt"] is NSNull)
        change.scheduled = false
        let unscheduled = try change.parameters(fresh: original)
        XCTAssertEqual(unscheduled["isActuallyScheduled"] as? Bool, false)
        XCTAssertTrue(unscheduled["scheduledAt"] is NSNull)
    }

    func testProvisionalDateCannotActivateAnUnscheduledDraft() throws {
        let original = try draft(fixture.replacingOccurrences(of: #""isActuallyScheduled":true"#, with: #""isActuallyScheduled":false"#))
        var change = NativeServerDraftEdit(original)
        change.cw = ""
        let body = try change.parameters(fresh: original)
        XCTAssertEqual(body["scheduledAt"] as? Int, 4000000000123)
        XCTAssertEqual(body["isActuallyScheduled"] as? Bool, false)
        XCTAssertTrue(body["cw"] is NSNull)
        change.scheduled = true
        change.date = Date(timeIntervalSince1970: 4_090_000_000)
        XCTAssertThrowsError(try change.parameters(fresh: original))
    }

    func testLostOrMismatchedAcknowledgementIsNeverRetried() async throws {
        let client = try api(), item = try draft()
        var change = NativeServerDraftEdit(item)
        change.text = "new"
        NativeAPIStub.respond(path: update, status: 200, body: "{\"updatedDraft\":" + fixture + "}")
        do {
            _ = try await client.updateServerDraft(change, fresh: item)
            XCTFail("Unexpected returned draft")
        } catch { XCTAssertEqual(error as? NativeDraftEditFailure, .unknown) }
        XCTAssertEqual(NativeAPIStub.bodies(path: update).count, 1)
    }
}
