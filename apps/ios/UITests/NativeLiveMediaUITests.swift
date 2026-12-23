// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import XCTest

@MainActor
final class NativeLiveMediaUITests: XCTestCase {
    private func start(_ extra: String) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--native-client-fixture", "--native-refresh-fixture", extra]
        app.launch(); return app
    }
    func testLivePeerAndLocalPostsFlowAtTopButHistoryDoesNotMoveUntilNewNotesAreOpened() async {
        let app = start("--native-live-fixture"); defer { app.terminate() }
        let list = app.descendants(matching: .any).matching(identifier: "native-timeline").firstMatch
        let peer = app.staticTexts["Synthetic live 2"]
        XCTAssertTrue(peer.waitForExistence(timeout: 20), "Paired-server posts must pass the LTL stream filter")
        XCTAssertTrue(peer.isHittable)
        XCTAssertTrue(app.staticTexts["Synthetic live 4"].waitForExistence(timeout: 10))
        // Use the actual top row, including the sign-in prompt and current font metrics.
        let firstLive = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Synthetic live ")).firstMatch
        let initialY = firstLive.frame.minY
        let initialLabel = firstLive.label
        list.swipeUp()
        let anchor = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Synthetic refresh row ")).allElementsBoundByIndex.first { $0.isHittable && $0.frame.minY > 170 }
        XCTAssertNotNil(anchor)
        guard let anchor else { return }
        let y = anchor.frame.minY
        let pending = app.buttons["native-timeline-new-notes"]
        XCTAssertTrue(pending.waitForExistence(timeout: 10))
        try? await Task.sleep(nanoseconds: 4_000_000_000)
        XCTAssertEqual(anchor.frame.minY, y, accuracy: 3)
        pending.tap()
        let flowing = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            !pending.exists && firstLive.exists && firstLive.isHittable &&
                firstLive.label != initialLabel && abs(firstLive.frame.minY - initialY) < 4
        }, object: nil)
        await fulfillment(of: [flowing], timeout: 10)
    }
    func testMFMSearchFieldsAreEditableAndIndependent() {
        let app = start("--native-mfm-search-fixture")
        defer { app.terminate() }
        let fields = app.textFields.matching(identifier: "native-mfm-query")
        let first = fields.element(boundBy: 0)
        let second = fields.element(boundBy: 1)
        XCTAssertTrue(second.waitForExistence(timeout: 12))
        XCTAssertEqual(first.value as? String, "ぐりすぺ iOS")
        XCTAssertEqual(second.value as? String, "Misskey MFM")
        XCTAssertEqual(app.buttons.matching(identifier: "native-mfm-search").count, 2)
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.lifetime = .keepAlways
        add(shot)
        first.tap()
        first.typeText(" beta")
        XCTAssertEqual(first.value as? String, "ぐりすぺ iOS beta")
        XCTAssertEqual(second.value as? String, "Misskey MFM")
    }

    func testSwipeAttachmentsKeepsFeedAndRevealsOnlyTheSelectedPhoto() {
        let app = start("--native-gallery-fixture"); defer { app.terminate() }
        let first = app.buttons["native-file-preview:first"]
        let second = app.buttons["native-file-preview:second"]
        let local = app.buttons["native-feed-tab:local"]
        XCTAssertTrue(first.waitForExistence(timeout: 15))
        XCTAssertTrue(local.isSelected)
        let initial = first.frame
        first.swipeLeft()
        XCTAssertTrue(local.isSelected)
        XCTAssertFalse(second.exists)
        let reveal = app.buttons["センシティブな添付を表示"]
        XCTAssertTrue(reveal.isHittable)
        XCTAssertEqual(reveal.frame.midY, initial.midY, accuracy: 2)
        reveal.tap()
        XCTAssertTrue(second.waitForExistence(timeout: 5))
        XCTAssertEqual(second.frame.minY, initial.minY, accuracy: 2)
        XCTAssertEqual(second.frame.height, 240, accuracy: 1)
        second.tap()
        XCTAssertTrue(app.navigationBars["Second photo"].waitForExistence(timeout: 5))
    }

    func testImageHeightAndEmojiTextStayStableWhileLoadingAndAfterScrollingAwayAndBack() async {
        let app = start("--native-media-cache-fixture"); defer { app.terminate() }
        let preview = app.buttons["native-file-preview:owned-photo"]
        XCTAssertTrue(preview.waitForExistence(timeout: 15))
        XCTAssertEqual(preview.frame.height, 240, accuracy: 1)
        let y = preview.frame.minY
        try? await Task.sleep(nanoseconds: 2_000_000_000)
        XCTAssertEqual(preview.frame.height, 240, accuracy: 1)
        XCTAssertEqual(preview.frame.minY, y, accuracy: 2)
        let list = app.descendants(matching: .any).matching(identifier: "native-timeline").firstMatch
        list.swipeUp(); list.swipeUp(); list.swipeDown(); list.swipeDown()
        let returned = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in preview.exists && preview.isHittable }, object: nil)
        await fulfillment(of: [returned], timeout: 10)
        XCTAssertEqual(preview.frame.height, 240, accuracy: 1)
        XCTAssertFalse(app.activityIndicators["本文を読み込み中"].exists)
    }
}
