// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import XCTest

@MainActor
final class NativePureRenoteUITests: XCTestCase {
    func testChannelRenoteAndQuoteShowDestinationsAboveTheOriginal() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--native-client-fixture", "--native-composer-fixture",
                               "--native-reaction-sheet-fixture", "--native-channel-renote-fixture", "--native-peer-channels-fixture"]
        app.launchEnvironment["GRIDSPACE_FEED_TEST_STORE"] = UUID().uuidString
        app.launchEnvironment["GRIDSPACE_COMPOSER_TEST_STORE"] = UUID().uuidString
        app.launch(); defer { app.terminate() }
        let labels = app.buttons.matching(identifier: "native-renote-destination")
        XCTAssertTrue(labels.element(boundBy: 1).waitForExistence(timeout: 15))
        XCTAssertEqual(labels.element(boundBy: 0).label, "リノート先 #ぐりすぺフィードバック")
        XCTAssertEqual(labels.element(boundBy: 1).label, "リノート先 #LLM 生成 AI 関連の話題（連携先）")
        let byline = app.buttons["native-renote-by:channel-rn"]
        let original = app.buttons["native-note-author:source-author"]
        XCTAssertTrue(byline.exists)
        XCTAssertTrue(original.exists)
        XCTAssertLessThan(byline.frame.minY, original.frame.minY)
        XCTAssertFalse(app.buttons["native-renote-by:peer-quote"].exists)
        XCTAssertEqual(app.buttons.matching(NSPredicate(format: "label == %@", "引用元のノートを開く")).count, 1)
        XCTAssertTrue(app.staticTexts["引用コメント"].exists)
        XCTAssertTrue(app.buttons["native-post-channel"].exists)
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "Channel renote destinations"
        shot.lifetime = .keepAlways
        add(shot)

        app.staticTexts["元のノートの本文"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["native-note-time-detail:synthetic-reaction-sheet"].waitForExistence(timeout: 8))
        XCTAssertFalse(app.buttons["native-renote-by:channel-rn"].exists)
        app.navigationBars.buttons["ぐりすぺ"].tap()
        XCTAssertTrue(labels.element(boundBy: 0).waitForExistence(timeout: 8))

        // The two destinations deliberately share an ID but use different APIs.
        labels.element(boundBy: 0).tap()
        XCTAssertTrue(app.staticTexts["LOCAL CHANNEL NOTE"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.staticTexts["PEER CHANNEL NOTE peerNote0"].exists)
        app.navigationBars.buttons["ぐりすぺ"].tap()
        XCTAssertTrue(labels.element(boundBy: 1).waitForExistence(timeout: 8))
        labels.element(boundBy: 1).tap()
        XCTAssertTrue(app.staticTexts["PEER CHANNEL NOTE peerNote0"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.staticTexts["LOCAL CHANNEL NOTE"].exists)
        app.navigationBars.buttons["ぐりすぺ"].tap()
        XCTAssertTrue(labels.element(boundBy: 0).waitForExistence(timeout: 8))
        XCTAssertFalse(app.buttons["native-feed-tab:channel:collision1"].exists)
    }

    func testReferenceRenoteUsesFullPeerNoteButReferenceQuoteKeepsPreviewAndCW() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--native-client-fixture", "--native-composer-fixture",
                               "--native-reaction-sheet-fixture", "--native-referenced-rn-fixture"]
        app.launchEnvironment["GRIDSPACE_COMPOSER_TEST_STORE"] = UUID().uuidString
        app.launch(); defer { app.terminate() }
        XCTAssertTrue(app.buttons["native-renote-by:synthetic-reaction-sheet"].waitForExistence(timeout: 12))
        XCTAssertTrue(app.buttons["native-peer-reaction:peerSource"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["連携先のノートを引用"].exists)
        XCTAssertFalse(app.buttons["native-renote-by:synthetic-reaction-sheet-second"].exists)
        XCTAssertFalse(app.staticTexts["連携先の本文"].exists)
        app.buttons["内容を表示"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["連携先の本文"].waitForExistence(timeout: 5))
        XCTAssertEqual(app.staticTexts.matching(identifier: "連携先の本文").count, 1)
        XCTAssertTrue(app.buttons["引用を表示"].exists)
    }

    func testQuickRenotePreservesHomeAndLocalOnlyOnTheOriginal() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--native-client-fixture", "--native-composer-fixture",
                               "--native-reaction-sheet-fixture", "--native-pure-renote-fixture", "--quick-renote-fixture"]
        app.launchEnvironment["GRIDSPACE_COMPOSER_TEST_STORE"] = UUID().uuidString
        app.launch(); defer { app.terminate() }
        let wrapper = app.buttons["native-note-renote:synthetic-pure-renote"]
        XCTAssertTrue(wrapper.waitForExistence(timeout: 15))
        wrapper.tap()
        XCTAssertTrue(app.buttons["引用"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["チャンネルにリノート"].exists)
        app.buttons["リノート"].tap()
        let success = app.descendants(matching: .any)["native-renote-success"]
        XCTAssertTrue(success.exists || success.waitForExistence(timeout: 8))
        XCTAssertFalse(app.buttons["native-compose-send"].exists)
    }

    func testPlusOnPureRenoteReactsToOriginalAndTimestampOpensDetail() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--native-client-fixture", "--native-composer-fixture",
                               "--native-reaction-sheet-fixture", "--native-pure-renote-fixture"]
        app.launchEnvironment["GRIDSPACE_COMPOSER_TEST_STORE"] = UUID().uuidString
        app.launch(); defer { app.terminate() }
        let button = app.buttons["native-note-reaction:synthetic-pure-renote"]
        XCTAssertTrue(button.waitForExistence(timeout: 15))
        XCTAssertTrue(app.buttons["native-renote-by:synthetic-pure-renote"].exists)
        XCTAssertEqual(app.buttons.matching(identifier: "native-note-detail:synthetic-reaction-sheet").count, 2)
        XCTAssertFalse(app.buttons["引用元のノートを開く"].exists)
        button.tap()
        let search = app.textFields["native-emoji-search"]
        XCTAssertTrue(search.waitForExistence(timeout: 8))
        search.tap(); search.typeText("joy")
        let joy = app.buttons["native-emoji:😂"]
        XCTAssertTrue(joy.waitForExistence(timeout: 8)); joy.tap()
        let originals = app.buttons.matching(identifier: "native-reaction:synthetic-reaction-sheet:😂")
        XCTAssertTrue(originals.element(boundBy: 1).waitForExistence(timeout: 8))
        XCTAssertFalse(app.buttons["native-reaction:synthetic-pure-renote:😂"].exists)
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.lifetime = .keepAlways; add(shot)
        app.buttons["native-note-detail:synthetic-pure-renote"].tap()
        XCTAssertTrue(app.navigationBars["ノート"].waitForExistence(timeout: 8))
    }

    func testPureRenoteHasNoFalseServerErrorAndResharingStillOpensTheOriginal() async {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--native-client-fixture", "--native-composer-fixture", "--native-reaction-sheet-fixture", "--native-pure-renote-fixture"]
        app.launchEnvironment["GRIDSPACE_COMPOSER_TEST_STORE"] = UUID().uuidString
        app.launch(); defer { app.terminate() }
        let wrapper = app.buttons["native-note-renote:synthetic-pure-renote"]
        XCTAssertTrue(wrapper.waitForExistence(timeout: 15))
        XCTAssertFalse(app.staticTexts["サーバーからの応答を確認できませんでした。"].waitForExistence(timeout: 2))
        XCTAssertFalse(app.buttons["状態を再取得"].exists)
        wrapper.tap()
        XCTAssertTrue(app.buttons["リノート"].waitForExistence(timeout: 5))
        app.buttons["引用"].tap()
        XCTAssertTrue(app.navigationBars["リノート・引用"].waitForExistence(timeout: 10))
        let send = app.buttons["native-compose-send"]
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in send.exists && send.isEnabled }, object: nil)
        await fulfillment(of: [ready], timeout: 10)
        XCTAssertFalse(app.staticTexts["native-compose-error"].exists)
        // No notes/create call: opening the original is enough to check routing.
    }
}
