// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import XCTest

@MainActor
final class NativeTimeUITests: XCTestCase {
    func testWebTimestamps() async {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--native-client-fixture", "--native-composer-fixture",
                               "--native-reaction-sheet-fixture", "--native-time-fixture"]
        app.launchEnvironment["GRIDSPACE_FEED_TEST_STORE"] = UUID().uuidString
        app.launchEnvironment["GRIDSPACE_COMPOSER_TEST_STORE"] = UUID().uuidString
        app.launch(); defer { app.terminate() }
        let now = app.buttons["native-note-detail:now"]
        XCTAssertTrue(now.waitForExistence(timeout: 12))
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.lifetime = .keepAlways
        add(shot)
        now.tap()
        let time = app.staticTexts["native-note-time-detail:now"]
        XCTAssertTrue(time.waitForExistence(timeout: 10))
        XCTAssertTrue(time.label.hasSuffix(" (たった今)"), time.label)
        let tick = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label ENDSWITH %@", "秒前)"), object: time)
        await fulfillment(of: [tick], timeout: 24)
    }
}
