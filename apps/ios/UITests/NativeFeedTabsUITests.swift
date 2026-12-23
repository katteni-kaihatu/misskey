// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import XCTest

@MainActor
final class NativeFeedTabsUITests: XCTestCase {
    func testPullDownTabsSearchAndJumpToLastChannel() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--native-client-fixture", "--native-refresh-fixture", "--native-many-feed-tabs"]
        app.launchEnvironment["GRIDSPACE_FEED_TEST_STORE"] = UUID().uuidString
        app.launch()
        defer { app.terminate() }
        let local = app.buttons["native-feed-tab:local"]
        XCTAssertTrue(local.waitForExistence(timeout: 15))
        let search = app.textFields["native-feed-list-search"]
        func pull(_ tab: XCUIElement) {
            let point = tab.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            point.press(forDuration: 0.05, thenDragTo: point.withOffset(CGVector(dx: 0, dy: 175)), withVelocity: .slow, thenHoldForDuration: 0.1)
            XCTAssertTrue(search.waitForExistence(timeout: 5))
        }
        pull(local)
        let current = app.buttons["native-feed-list-row:local"]
        XCTAssertTrue(current.isSelected)
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.lifetime = .keepAlways
        add(shot)
        current.swipeUp()
        search.tap()
        search.typeText("music")
        let last = app.buttons["native-feed-list-row:channel:fixture-channel-17"]
        XCTAssertTrue(last.waitForExistence(timeout: 5))
        XCTAssertTrue(last.isHittable)
        last.tap()
        let selected = app.buttons["native-feed-tab:channel:fixture-channel-17"]
        XCTAssertTrue(selected.waitForExistence(timeout: 8))
        XCTAssertTrue(selected.isSelected)
        XCTAssertTrue(app.staticTexts["Synthetic channel timeline batch 1"].waitForExistence(timeout: 10))
        XCTAssertFalse(search.exists)
        pull(selected)
        XCTAssertTrue(last.isSelected)
        XCTAssertTrue(last.isHittable)
        app.buttons["native-feed-list-close"].tap()
        XCTAssertTrue(selected.isSelected)
        XCTAssertFalse(search.exists)
        let leading = app.buttons["native-feed-tab:channel:fixture-channel-15"]
        let initialX = leading.frame.midX
        let start = leading.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 175, dy: 4)),
                    withVelocity: .slow, thenHoldForDuration: 0.2)
        XCTAssertGreaterThan(leading.frame.midX, initialX + 80)
        XCTAssertTrue(selected.isSelected)
        XCTAssertFalse(search.exists)
    }

    func testLongPressMovesTheSelectedChannelAndPersistsSwipeOrder() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--native-client-fixture", "--native-refresh-fixture"]
        app.launchEnvironment["GRIDSPACE_FEED_TEST_STORE"] = UUID().uuidString
        app.launch()
        defer { app.terminate() }
        let open = app.buttons["native-feed-list-open"]
        XCTAssertTrue(open.waitForExistence(timeout: 15))
        open.tap()
        let first = app.buttons["native-channel-star:channel:fixture-channel-0"]
        XCTAssertTrue(first.waitForExistence(timeout: 10))
        first.tap()
        app.buttons["native-channel-star:channel:fixture-channel-1"].tap()
        app.buttons["native-feed-list-row:channel:fixture-channel-1"].tap()
        let a = app.buttons["native-feed-tab:channel:fixture-channel-0"]
        let b = app.buttons["native-feed-tab:channel:fixture-channel-1"]
        XCTAssertTrue(b.waitForExistence(timeout: 8))
        XCTAssertTrue(b.isSelected)
        XCTAssertLessThan(a.frame.midX, b.frame.midX)
        let center = CGVector(dx: 0.5, dy: 0.5)
        b.coordinate(withNormalizedOffset: center).press(forDuration: 0.8,
            thenDragTo: a.coordinate(withNormalizedOffset: center), withVelocity: .slow, thenHoldForDuration: 0.35)
        XCTAssertLessThan(b.frame.midX, a.frame.midX)
        XCTAssertTrue(b.isSelected)
        XCTAssertFalse(app.textFields["native-feed-list-search"].exists)
        app.collectionViews["native-timeline"].swipeLeft()
        XCTAssertTrue(a.isSelected)
        app.terminate()
        app.launch()
        XCTAssertTrue(a.waitForExistence(timeout: 15))
        XCTAssertLessThan(b.frame.midX, a.frame.midX)
    }

    func testStarredChannelSupportsSwipingRefreshAndPersistentRemoval() async {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--native-client-fixture", "--native-refresh-fixture"]
        app.launchEnvironment["GRIDSPACE_FEED_TEST_STORE"] = UUID().uuidString
        app.launch(); defer { app.terminate() }
        XCTAssertTrue(app.staticTexts["Synthetic refresh batch 1"].waitForExistence(timeout: 20))
        app.buttons["native-feed-list-open"].tap()
        let search = app.textFields["native-feed-list-search"]
        XCTAssertTrue(search.waitForExistence(timeout: 10)); search.tap(); search.typeText("music")
        let star = app.buttons["native-channel-star:channel:fixture-music"]
        XCTAssertTrue(star.waitForExistence(timeout: 10)); star.tap()
        XCTAssertTrue(star.isSelected)
        XCTAssertTrue(search.exists)
        app.buttons["native-feed-list-row:channel:fixture-music"].tap()
        let channel = app.buttons["native-feed-tab:channel:fixture-music"]
        XCTAssertTrue(channel.waitForExistence(timeout: 10)); XCTAssertTrue(channel.isSelected)
        XCTAssertTrue(app.staticTexts["Synthetic channel timeline batch 1"].waitForExistence(timeout: 15))
        let list = app.descendants(matching: .any).matching(identifier: "native-timeline").firstMatch
        list.swipeRight()
        let global = app.buttons["native-feed-tab:global"]
        let selected = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in global.exists && global.isSelected }, object: nil)
        await fulfillment(of: [selected], timeout: 10)
        channel.tap()
        let channelTop = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Synthetic channel timeline batch '")).firstMatch
        XCTAssertTrue(channelTop.waitForExistence(timeout: 15))
        let beforeRefresh = channelTop.label
        list.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).press(forDuration: 0.05,
            thenDragTo: list.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.8)))
        let refreshed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in channelTop.exists && channelTop.label != beforeRefresh }, object: nil)
        await fulfillment(of: [refreshed], timeout: 15)
        app.terminate(); app.launch()
        XCTAssertTrue(channel.waitForExistence(timeout: 20))
        channel.tap()
        XCTAssertTrue(app.staticTexts["Synthetic channel timeline batch 1"].waitForExistence(timeout: 15))
        app.buttons["native-feed-list-open"].tap()
        XCTAssertTrue(star.waitForExistence(timeout: 8))
        XCTAssertTrue(star.isSelected)
        star.tap()
        XCTAssertFalse(star.isSelected)
        app.buttons["native-feed-list-close"].tap()
        XCTAssertTrue(channel.waitForNonExistence(timeout: 5))
        XCTAssertTrue(app.buttons["native-feed-tab:local"].isSelected)
        app.terminate(); app.launch()
        XCTAssertTrue(app.buttons["native-feed-tab:local"].waitForExistence(timeout: 15))
        XCTAssertFalse(channel.exists)
    }
}
