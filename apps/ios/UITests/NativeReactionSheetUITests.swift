// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import XCTest

@MainActor
final class NativeReactionSheetUITests: XCTestCase {
    private func start(extra: [String] = []) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--native-client-fixture", "--native-composer-fixture", "--native-reaction-sheet-fixture"]
        app.launchArguments += extra
        app.launchEnvironment["GRIDSPACE_COMPOSER_TEST_STORE"] = UUID().uuidString
        app.launch()
        XCTAssertTrue(app.buttons["native-feed-tab:home"].waitForExistence(timeout: 20))
        XCTAssertTrue(app.staticTexts["Short synthetic note"].waitForExistence(timeout: 15))
        app.buttons["native-note-reaction:synthetic-reaction-sheet"].tap()
        return app
    }
    func testLikeOnlyTogglesWithoutOpeningThePicker() async {
        let app = start(extra: ["--native-like-only-fixture"])
        defer { app.terminate() }
        let button = app.buttons["native-note-reaction:synthetic-reaction-sheet"]
        await fulfillment(of: [expectation(for: NSPredicate(format: "label == %@", "いいねを取り消す"), evaluatedWith: button)], timeout: 8)
        XCTAssertFalse(app.navigationBars["絵文字"].exists)
        XCTAssertFalse(app.buttons["native-reaction:synthetic-reaction-sheet:❤"].exists)
        button.tap()
        await fulfillment(of: [expectation(for: NSPredicate(format: "label == %@", "いいね"), evaluatedWith: button)], timeout: 8)
        XCTAssertFalse(app.navigationBars["絵文字"].exists)
    }

    func testSingleReactionSwitchesToMinusAndRemovesDirectly() async {
        let app = start(extra: ["--native-single-reaction-fixture"])
        defer { app.terminate() }
        await half(app)
        let search = app.textFields["native-emoji-search"]
        search.tap(); search.typeText("joy")
        let emoji = app.buttons["native-emoji:😂"]
        XCTAssertTrue(emoji.waitForExistence(timeout: 8)); emoji.tap()
        let chip = app.buttons["native-reaction:synthetic-reaction-sheet:😂"]
        XCTAssertTrue(chip.waitForExistence(timeout: 8))
        let button = app.buttons["native-note-reaction:synthetic-reaction-sheet"]
        XCTAssertEqual(button.label, "リアクションを取り消す")
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.lifetime = .keepAlways; add(screenshot)
        button.tap()
        XCTAssertTrue(chip.waitForNonExistence(timeout: 8))
        XCTAssertEqual(button.label, "リアクション")
        XCTAssertFalse(app.navigationBars["絵文字"].exists)
    }

    func testDelayedWriteImmediatelyShowsSelectionAndOwnAvatarThenAllowsQueuedRemoval() async {
        let app = start(extra: ["--native-reaction-avatars-fixture", "--native-reaction-delay-fixture"])
        defer { app.terminate() }
        await half(app)
        app.navigationBars["絵文字"].buttons["閉じる"].tap()
        let chip = app.buttons["native-reaction:synthetic-reaction-sheet:👍"]
        XCTAssertTrue(chip.waitForExistence(timeout: 10))
        let actors = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            (chip.value as? String)?.contains("@other") == true && (chip.value as? String)?.contains("@peer@peer.ios.test") == true
        }, object: nil)
        await fulfillment(of: [actors], timeout: 10)
        chip.tap()
        let optimistic = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            chip.isSelected && (chip.value as? String)?.contains("@compose-fixture") == true && chip.label.contains("3件")
        }, object: nil)
        await fulfillment(of: [optimistic], timeout: 2)
        XCTAssertEqual(app.activityIndicators.count, 0)
        XCTAssertTrue(app.buttons["native-note-reaction:synthetic-reaction-sheet"].isEnabled)
        chip.tap() // Removal queues behind the still unacknowledged add.
        let removed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            !chip.isSelected && (chip.value as? String)?.contains("@compose-fixture") != true && chip.label.contains("2件")
        }, object: nil)
        await fulfillment(of: [removed], timeout: 2)
        app.nativeTab("検索").tap()
        XCTAssertTrue(app.navigationBars["検索"].waitForExistence(timeout: 5))
        app.nativeTab("タイムライン").tap()
        XCTAssertTrue(chip.waitForExistence(timeout: 5))
        // Wait for both four-second acknowledgements, then verify the actual
        // server state through a fresh picker read rather than the projection.
        try? await Task.sleep(nanoseconds: 9_000_000_000)
        app.buttons["native-note-reaction:synthetic-reaction-sheet"].tap()
        await half(app)
        XCTAssertFalse(app.buttons["native-emoji-remove"].exists)
        app.navigationBars["絵文字"].buttons["閉じる"].tap()
        XCTAssertFalse(chip.isSelected)
        XCTAssertTrue((chip.value as? String)?.contains("@peer@peer.ios.test") == true)
    }
    private func half(_ app: XCUIApplication) async {
        let bar = app.navigationBars["絵文字"]
        let half = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            bar.exists && bar.frame.minY > app.frame.height * 0.35 && bar.frame.minY < app.frame.height * 0.7 && !app.keyboards.firstMatch.exists
        }, object: nil)
        await fulfillment(of: [half], timeout: 10)
        XCTAssertFalse(app.keyboards.firstMatch.exists)
    }
    private func assertCompactGrid(_ app: XCUIApplication) {
        let custom = app.descendants(matching: .any)["native-emoji:synthetic_animation"]
        XCTAssertTrue(custom.waitForExistence(timeout: 5))
        XCTAssertEqual(custom.label, ":synthetic_animation:")
        let customFrame = custom.frame
        XCTAssertGreaterThanOrEqual(customFrame.width, 44)
        XCTAssertGreaterThanOrEqual(customFrame.height, 44)
        XCTAssertLessThanOrEqual(customFrame.height, 47)

        XCTAssertFalse(app.segmentedControls.buttons["標準"].exists)
        XCTAssertFalse(app.descendants(matching: .any)["native-emoji:grid_0"].isEnabled)
        XCTAssertFalse(app.descendants(matching: .any)["native-emoji:grid_1"].exists)
        let buttons = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "native-emoji:"))
        let first = buttons.element(boundBy: 0)
        XCTAssertTrue(first.waitForExistence(timeout: 5))
        let frame = first.frame
        XCTAssertGreaterThanOrEqual(frame.width, 44)
        XCTAssertEqual(frame.height, customFrame.height, accuracy: 1)
        var columns = 1
        while columns < 32 && abs(buttons.element(boundBy: columns).frame.midY - frame.midY) < 1 { columns += 1 }
        XCTAssertGreaterThanOrEqual(columns, Int(app.navigationBars["絵文字"].frame.width / 52))
        XCTAssertEqual(buttons.element(boundBy: columns).frame.midY, frame.midY + frame.height, accuracy: 1)
        print("Emoji picker layout: \(columns) columns, button \(frame.size)")
    }
    func testSearchAcrossCategoriesRestoresTabAndSubmitsExactUnicodeBeforeAlias() async {
        let app = start(extra: ["--native-emoji-grid-fixture"]); defer { app.terminate() }
        await half(app)
        assertCompactGrid(app)
        XCTAssertFalse(app.segmentedControls.buttons["カスタム"].exists)
        app.buttons["native-emoji-category"].tap()
        app.buttons["テスト用"].tap()
        let search = app.textFields["native-emoji-search"]
        search.tap()
        await expanded(app)
        search.typeText(":jo:y:")
        let custom = app.descendants(matching: .any)["native-emoji:synthetic_animation"]
        let joy = app.buttons["native-emoji:😂"]
        XCTAssertTrue(custom.waitForExistence(timeout: 5))
        XCTAssertTrue(joy.waitForExistence(timeout: 5))
        XCTAssertLessThan(custom.frame.midY, joy.frame.midY)
        app.buttons["検索をクリア"].tap()
        XCTAssertTrue(app.buttons["native-emoji-category"].waitForExistence(timeout: 5))
        XCTAssertFalse(joy.exists)
        XCTAssertFalse(custom.exists)
        XCTAssertTrue(app.descendants(matching: .any)["native-emoji:grid_2"].exists)
        search.typeText("joy\n")
        XCTAssertTrue(app.buttons["native-reaction:synthetic-reaction-sheet:😂"].waitForExistence(timeout: 10))
    }
    func testComposerSearchFromRecentInsertsFirstCustomMatchOnReturn() async {
        let app = start(); defer { app.terminate() }
        await half(app)
        let bar = app.navigationBars["絵文字"]
        bar.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).press(forDuration: 0.05,
            thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)))
        await expanded(app)
        bar.buttons["閉じる"].tap()
        XCTAssertTrue(app.staticTexts["Short synthetic note"].exists)
        app.buttons["native-floating-compose"].tap()
        let editor = app.textViews["native-compose-text"]
        XCTAssertTrue(editor.waitForExistence(timeout: 10))
        app.buttons["native-compose-emoji"].tap()
        let search = app.textFields["native-emoji-search"]
        XCTAssertTrue(search.waitForExistence(timeout: 5))
        search.tap()
        search.typeText("synth anim")
        XCTAssertTrue(app.descendants(matching: .any)["native-emoji:synthetic_animation"].waitForExistence(timeout: 5))
        search.typeText("\n")
        let inserted = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            (editor.value as? String)?.contains(":synthetic_animation:") == true
        }, object: nil)
        await fulfillment(of: [inserted], timeout: 10)
    }
    func testRecentsOpenFirstInUseOrderAndCachedCatalogSurvivesOfflineRestart() async {
        let app = start(); defer { app.terminate() }
        await half(app)
        XCTAssertFalse(app.segmentedControls.buttons["最近"].exists)
        XCTAssertFalse(app.staticTexts["絵文字を取得中"].exists)
        XCTAssertEqual(app.activityIndicators.count, 0)
        let search = app.textFields["native-emoji-search"]
        search.tap(); search.typeText("嬉し泣き") // Search all emoji from Recent.
        let joy = app.buttons["native-emoji:😂"]
        XCTAssertTrue(joy.waitForExistence(timeout: 10)); joy.tap()
        XCTAssertTrue(app.buttons["native-reaction:synthetic-reaction-sheet:😂"].waitForExistence(timeout: 10))
        app.buttons["native-note-reaction:synthetic-reaction-sheet"].tap()
        await half(app)
        XCTAssertFalse(app.segmentedControls.buttons["最近"].exists)
        let recentJoy = app.descendants(matching: .any)["native-emoji-recent:😂"]
        XCTAssertTrue(recentJoy.exists)
        let custom = app.descendants(matching: .any)["native-emoji:synthetic_animation"]
        XCTAssertTrue(custom.waitForExistence(timeout: 10)); custom.tap()
        XCTAssertTrue(app.buttons["native-reaction:synthetic-reaction-sheet::synthetic_animation@.:"].waitForExistence(timeout: 10))
        app.buttons["native-note-reaction:synthetic-reaction-sheet"].tap()
        await half(app)
        let recentCustom = app.descendants(matching: .any)["native-emoji-recent:synthetic_animation"]
        XCTAssertTrue(recentCustom.exists); XCTAssertTrue(recentJoy.exists)
        XCTAssertLessThan(recentCustom.frame.midY, custom.frame.midY)
        search.tap(); search.typeText("👍")
        let thumbs = app.buttons["native-emoji:👍"]
        XCTAssertTrue(thumbs.waitForExistence(timeout: 10)); thumbs.tap()
        XCTAssertTrue(app.buttons["native-reaction:synthetic-reaction-sheet:👍"].waitForExistence(timeout: 10))
        app.terminate()
        app.launchArguments.append("--native-emoji-catalog-offline-fixture")
        app.launch()
        XCTAssertTrue(app.staticTexts["Short synthetic note"].waitForExistence(timeout: 20))
        app.buttons["native-note-reaction:synthetic-reaction-sheet"].tap()
        await half(app)
        XCTAssertFalse(app.segmentedControls.buttons["最近"].exists)
        let recentThumbs = app.descendants(matching: .any)["native-emoji-recent:👍"]
        XCTAssertTrue(recentCustom.waitForExistence(timeout: 2)); XCTAssertTrue(recentThumbs.exists); XCTAssertTrue(recentJoy.exists)
        XCTAssertTrue(recentCustom.isEnabled)
        XCTAssertLessThan(recentThumbs.frame.minX, recentCustom.frame.minX)
        XCTAssertLessThan(recentCustom.frame.minX, recentJoy.frame.minX)
        XCTAssertEqual(app.activityIndicators.count, 0)
        XCTAssertFalse(app.staticTexts["絵文字を取得中"].exists)
        XCTAssertFalse(app.staticTexts["通信できませんでした。接続を確認して再試行してください。"].exists)
    }
    private func expanded(_ app: XCUIApplication) async {
        let bar = app.navigationBars["絵文字"]
        let full = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in bar.exists && bar.frame.minY < app.frame.height * 0.2 }, object: nil)
        await fulfillment(of: [full], timeout: 10)
    }
    func testTwoReactionsCoexistAndRemovingThePrimaryKeepsTheAnimatedCustomReaction() async {
        let app = start(); defer { app.terminate() }
        await half(app)
        let search = app.textFields["native-emoji-search"]
        search.tap()
        await expanded(app)
        search.typeText("嬉し泣き")
        let first = app.buttons["native-emoji:😂"]
        XCTAssertTrue(first.waitForExistence(timeout: 10)); first.tap()
        XCTAssertTrue(app.navigationBars["絵文字"].waitForNonExistence(timeout: 10))
        let firstChip = app.buttons["native-reaction:synthetic-reaction-sheet:😂"]
        XCTAssertTrue(firstChip.waitForExistence(timeout: 10))
        app.buttons["native-note-reaction:synthetic-reaction-sheet"].tap()
        await half(app)
        let custom = app.descendants(matching: .any)["native-emoji:synthetic_animation"]
        XCTAssertTrue(custom.waitForExistence(timeout: 10)); custom.tap()
        let extra = app.buttons["native-reaction:synthetic-reaction-sheet::synthetic_animation@.:"]
        XCTAssertTrue(extra.waitForExistence(timeout: 10)); XCTAssertTrue(firstChip.exists)
        let plus = app.buttons["native-note-reaction:synthetic-reaction-sheet"]
        XCTAssertEqual(plus.label, "リアクション")
        XCTAssertLessThan(firstChip.frame.minX, extra.frame.minX)
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.lifetime = .keepAlways; add(shot)
        plus.tap()
        await half(app)
        app.buttons["native-emoji-remove"].tap()
        let removeFirst = app.buttons["native-emoji-remove:😂"]
        XCTAssertTrue(removeFirst.waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["native-emoji-remove::synthetic_animation@.:"].exists)
        removeFirst.tap()
        let removed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in !firstChip.exists && extra.exists }, object: nil)
        await fulfillment(of: [removed], timeout: 10)
        app.buttons["native-note-reaction:synthetic-reaction-sheet"].tap()
        await half(app)
        let remove = app.buttons["native-emoji-remove"]
        XCTAssertTrue(remove.waitForExistence(timeout: 10)); remove.tap()
        let empty = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in !extra.exists }, object: nil)
        await fulfillment(of: [empty], timeout: 10)
    }

}
