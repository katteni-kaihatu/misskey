// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import XCTest

@MainActor
final class NativeHomeScrollUITests: XCTestCase {
    private func start(live: Bool = false) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--native-client-fixture", "--native-refresh-fixture"]
        if live { app.launchArguments.append("--native-live-fixture") }
        app.launchEnvironment["GRIDSPACE_FEED_TEST_STORE"] = UUID().uuidString
        app.launch(); return app
    }
    private func waitAtTop(_ top: XCUIElement, y: CGFloat) async {
        let returned = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            top.exists && top.isHittable && abs(top.frame.minY - y) < 4
        }, object: nil)
        await fulfillment(of: [returned], timeout: 10)
        XCTAssertEqual(top.frame.minY, y, accuracy: 4)
    }
    func testHomeTapReturnsOnlyTheSelectedFeedAndWorksAfterChangingBottomTabs() async {
        let app = start(); defer { app.terminate() }
        let top = app.staticTexts["Synthetic refresh batch 1"]
        XCTAssertTrue(top.waitForExistence(timeout: 15)); let y = top.frame.minY
        let list = app.collectionViews["native-timeline"], home = app.nativeTab("タイムライン")
        list.swipeUp(); list.swipeUp()
        XCTAssertFalse(top.exists && top.isHittable)
        app.buttons["native-feed-tab:global"].tap()
        XCTAssertTrue(top.waitForExistence(timeout: 15))
        list.swipeUp(); list.swipeUp(); home.tap()
        await waitAtTop(top, y: y)
        XCTAssertTrue(app.buttons["native-feed-tab:global"].isSelected)
        app.buttons["native-feed-tab:local"].tap()
        XCTAssertFalse(top.exists && top.isHittable, "The global feed's request must not reset the local feed")
        app.buttons["native-feed-tab:local"].tap()
        await waitAtTop(top, y: y)
        list.swipeUp(); app.nativeTab("検索").tap(); home.tap()
        XCTAssertTrue(list.waitForExistence(timeout: 5))
        XCTAssertFalse(top.exists && top.isHittable)
        home.tap()
        await waitAtTop(top, y: y)
    }
    func testHomeTapPopsANoteDetailAndReturnsTheTimelineToTheTop() async {
        let app = start(); defer { app.terminate() }
        let top = app.staticTexts["Synthetic refresh batch 1"]
        XCTAssertTrue(top.waitForExistence(timeout: 15)); let y = top.frame.minY
        app.collectionViews["native-timeline"].swipeUp()
        guard let detail = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'native-note-detail:'")).allElementsBoundByIndex.first(where: { $0.isHittable }) else {
            XCTFail("A visible synthetic note must be available"); return
        }
        detail.tap()
        XCTAssertTrue(app.navigationBars["ノート"].waitForExistence(timeout: 10))
        app.nativeTab("タイムライン").tap()
        XCTAssertTrue(app.collectionViews["native-timeline"].waitForExistence(timeout: 10))
        await waitAtTop(top, y: y)
    }
    func testHomeTapReleasesPendingLiveNotesAtTheTop() async {
        let app = start(live: true); defer { app.terminate() }
        XCTAssertTrue(app.staticTexts["Synthetic live 2"].waitForExistence(timeout: 15))
        // Use the actual top row, including the sign-in prompt and current font metrics.
        let firstLive = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Synthetic live ")).firstMatch
        let initialY = firstLive.frame.minY
        let initialLabel = firstLive.label
        let list = app.collectionViews["native-timeline"]
        list.swipeUp()
        let pending = app.buttons["native-timeline-new-notes"]
        XCTAssertTrue(pending.waitForExistence(timeout: 10))
        app.nativeTab("タイムライン").tap()
        let returned = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            !pending.exists && firstLive.exists && firstLive.isHittable &&
                firstLive.label != initialLabel && abs(firstLive.frame.minY - initialY) < 4
        }, object: nil)
        await fulfillment(of: [returned], timeout: 10)
    }
}
