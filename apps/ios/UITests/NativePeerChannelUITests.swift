// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import XCTest

@MainActor
final class NativePeerChannelUITests: XCTestCase {
    private enum StartScreen { case timeline, directory, peer }

    private func start(_ flag: String? = nil, at screen: StartScreen = .peer) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--native-client-fixture", "--native-composer-fixture", "--native-peer-channels-fixture"]
        if let flag { app.launchArguments.append(flag) }
        if flag == "--native-original-retry-fixture" { app.launchArguments.append("--native-peer-mirror-fixture") }
        if screen == .peer { app.launchArguments.append("--native-saved-peer-tab") }
        app.launchEnvironment["GRIDSPACE_COMPOSER_TEST_STORE"] = UUID().uuidString
        app.launchEnvironment["GRIDSPACE_FEED_TEST_STORE"] = UUID().uuidString
        if flag == "--native-video-fixture" || flag == "--native-large-video-fixture", let clip = Bundle(for: Self.self).url(forResource: "TestClip", withExtension: "mp4") {
            app.launchEnvironment["GRIDSPACE_TEST_CLIP"] = try? Data(contentsOf: clip).base64EncodedString()
        }
        app.launch()
        XCTAssertTrue(app.buttons["native-feed-tab:home"].waitForExistence(timeout: 20))
        switch screen {
        case .timeline: break
        case .directory:
            app.buttons["native-feed-list-open"].tap()
            XCTAssertTrue(app.buttons["native-feed-list-row:channel:collision1"].waitForExistence(timeout: 10))
        case .peer:
            let tab = app.buttons["native-feed-tab:peer-channel:https://peer.ios.test/:collision1"]
            XCTAssertTrue(tab.waitForExistence(timeout: 10))
            tab.tap()
            XCTAssertTrue(tab.isSelected)
            assertPeerLoaded(app)
        }
        return app
    }
    private func assertPeerLoaded(_ app: XCUIApplication) {
        let loaded = app.staticTexts["PEER CHANNEL NOTE peerNote0"].waitForExistence(timeout: 15)
        if !loaded {
            let state = XCTAttachment(string: app.debugDescription)
            state.name = "Synthetic peer initial accessibility"; state.lifetime = .keepAlways; add(state)
        }
        XCTAssertTrue(loaded)
        XCTAssertFalse(app.staticTexts["LOCAL CHANNEL NOTE"].exists)
    }
    func testPeerBodyOpensConversationAndGutterOpensChannelDetail() {
        let app = start()
        defer { app.terminate() }
        let body = app.staticTexts["PEER CHANNEL NOTE peerNote0"]
        body.tap()
        let bar = app.navigationBars["ノートの詳細"]
        XCTAssertTrue(bar.waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["ほかの投稿はありません"].waitForExistence(timeout: 8))
        bar.buttons["閉じる"].tap()
        XCTAssertTrue(bar.waitForNonExistence(timeout: 5))
        let next = app.staticTexts["PEER CHANNEL NOTE peerNote2"]
        XCTAssertTrue(next.waitForExistence(timeout: 6))
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 32, dy: next.frame.midY)).tap()
        XCTAssertTrue(bar.waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["前後の投稿はありません"].waitForExistence(timeout: 8))
        XCTAssertTrue(next.exists)
    }

    func testPeerMirrorBodyOpensOriginalInApp() {
        let app = start("--native-peer-mirror-fixture")
        defer { app.terminate() }
        app.staticTexts["PEER CHANNEL NOTE peerNote0"].tap()
        XCTAssertTrue(app.navigationBars["ノート"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["ORIGINAL MIXED POST"].waitForExistence(timeout: 8))
    }

    func testLocalPlacementLeadsPeerChannelAndOpensTheLocalOriginal() {
        let app = start("--native-peer-local-placement-fixture")
        defer { app.terminate() }
        let first = app.staticTexts["NEW LOCAL CHANNEL POST"]
        XCTAssertTrue(first.waitForExistence(timeout: 12))
        XCTAssertLessThan(first.frame.minY, app.staticTexts["PEER CHANNEL NOTE peerNote0"].frame.minY)
        XCTAssertTrue(app.buttons["チャンネル #音楽（連携先）"].exists)
        XCTAssertTrue(app.buttons["native-note-reaction:localNew"].exists)
        XCTAssertTrue(app.buttons["native-note-reply:localNew"].exists)
        XCTAssertFalse(app.buttons["native-peer-reply:localNew"].exists)
        app.buttons["native-note-detail:localNew"].tap()
        XCTAssertTrue(app.navigationBars["ノート"].waitForExistence(timeout: 10))
        XCTAssertTrue(first.waitForExistence(timeout: 8))
        XCTAssertEqual(app.webViews.count, 0)
    }

    func testPeerVideoAndPagePreview() {
        checkVideo("--native-video-fixture", large: false)
    }

    func testLargePeerVideoSeeksAndSwipesBack() {
        checkVideo("--native-large-video-fixture", large: true)
    }

    private func checkVideo(_ flag: String, large: Bool) {
        let app = start(flag)
        defer { app.terminate() }
        let play = app.buttons["native-video-play"].firstMatch
        let player = app.descendants(matching: .any)["native-video-player"].firstMatch
        XCTAssertTrue(play.waitForExistence(timeout: 8))
        XCTAssertFalse(player.exists)
        XCTAssertFalse(app.scrollViews["native-attachment-strip"].exists)
        let autoplay = NSPredicate(format: "value == %@", "ミュートで再生中")
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: autoplay, object: play)], timeout: 20), .completed)
        let inline = XCTAttachment(screenshot: app.screenshot())
        inline.name = "Muted autoplay"
        inline.lifetime = .keepAlways
        add(inline)
        let originalY = play.frame.midY
        play.tap()
        XCTAssertTrue(player.waitForExistence(timeout: 25))
        XCTAssertGreaterThan(player.frame.height, app.frame.height * 0.75)
        let toggle = app.buttons["native-video-toggle"].firstMatch
        // This six-second clip can finish between the inline screenshot
        // and the tap. Never restart an already paused movie before seeking.
        XCTAssertTrue(toggle.waitForExistence(timeout: 10))
        if toggle.label == "一時停止" { toggle.tap() }
        if toggle.label == "一時停止" { toggle.tap() }
        XCTAssertEqual(toggle.label, "再生")
        XCTAssertFalse(app.staticTexts["動画を再生できませんでした"].exists)
        if large {
            let seek = app.sliders["native-video-seek"].firstMatch
            XCTAssertTrue(seek.waitForExistence(timeout: 8))
            seek.adjust(toNormalizedSliderPosition: 0.73)
            XCTAssertGreaterThan(seek.normalizedSliderPosition, 0.50)
            app.buttons["native-video-mute"].firstMatch.tap()
            XCTAssertEqual(app.buttons["native-video-mute"].firstMatch.label, "ミュートを解除")
        }
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.lifetime = .keepAlways
        add(shot)
        if large {
            let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.34, dy: 0.33))
            start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: 270)))
        } else {
            app.buttons["native-video-close"].firstMatch.tap()
        }
        XCTAssertTrue(play.waitForExistence(timeout: 8))
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: autoplay, object: play)], timeout: 10), .completed)
        XCTAssertEqual(play.frame.midY, originalY, accuracy: 2)
        let card = app.buttons["native-page-card"].firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 10))
        XCTAssertTrue(card.label.contains("海辺の散歩"))
        XCTAssertFalse(app.staticTexts["動画を再生できませんでした"].exists)
        XCTAssertEqual(app.webViews.count, 0)
    }

    func testMultipleXPreviewsScrollHorizontallyInNoteOrder() {
        let app = start("--native-x-strip-fixture")
        defer { app.terminate() }
        let strip = app.scrollViews["native-x-strip"]
        XCTAssertTrue(strip.waitForExistence(timeout: 10))
        let first = app.staticTexts["Post 42"]
        XCTAssertTrue(first.waitForExistence(timeout: 8))
        if strip.frame.midY > app.frame.height * 0.72 {
            let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.09, dy: 0.70))
            start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -180)), withVelocity: .slow, thenHoldForDuration: 0.3)
        }
        let second = app.staticTexts["Post 43"]
        XCTAssertTrue(second.waitForExistence(timeout: 8))
        XCTAssertEqual(first.frame.minY, second.frame.minY, accuracy: 2)
        XCTAssertGreaterThan(second.frame.minX, first.frame.maxX)
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.lifetime = .keepAlways
        add(shot)
        strip.swipeLeft(velocity: .slow)
        XCTAssertTrue(app.buttons["native-x-media:43:0"].isHittable)
        strip.swipeLeft()
        let last = app.buttons["native-x-media:46:0"]
        for _ in 0..<3 {
            if last.exists && last.isHittable { break }
            strip.swipeLeft()
        }
        XCTAssertTrue(last.waitForExistence(timeout: 6))
        XCTAssertTrue(last.isHittable)
        last.tap()
        XCTAssertTrue(app.navigationBars["Xの画像"].waitForExistence(timeout: 6))
    }

    func testXPreviewOpensPhotoInsidePeerChannel() {
        let app = start("--native-x-preview-fixture")
        defer { app.terminate() }
        let image = app.buttons["native-x-media:42:0"]
        XCTAssertTrue(image.waitForExistence(timeout: 12))
        if !image.isHittable { app.swipeUp() }
        XCTAssertTrue(app.staticTexts["Synthetic X preview"].exists)
        image.tap()
        XCTAssertTrue(app.navigationBars["Xの画像"].waitForExistence(timeout: 6))
        app.navigationBars.buttons["閉じる"].tap()
        XCTAssertTrue(app.navigationBars["Xの画像"].waitForNonExistence(timeout: 6))
        XCTAssertTrue(image.exists)
    }

    func testOrdinaryPostOpensEachActiveChannelAndReturns() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--native-client-fixture", "--native-composer-fixture",
                               "--native-peer-channels-fixture", "--native-reaction-sheet-fixture", "--native-post-channels-fixture"]
        app.launchEnvironment["GRIDSPACE_COMPOSER_TEST_STORE"] = UUID().uuidString
        app.launchEnvironment["GRIDSPACE_FEED_TEST_STORE"] = UUID().uuidString
        app.launch(); defer { app.terminate() }
        let buttons = app.buttons.matching(identifier: "native-post-channel")
        XCTAssertTrue(buttons.element(boundBy: 1).waitForExistence(timeout: 15))
        XCTAssertEqual(buttons.count, 2)
        XCTAssertEqual(buttons.element(boundBy: 0).label, "チャンネル #音楽")
        XCTAssertEqual(buttons.element(boundBy: 1).label, "チャンネル #ゲーム（連携先）")
        XCTAssertTrue(app.staticTexts["#写真・反映中"].exists)
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "Ordinary post channels"
        shot.lifetime = .keepAlways
        add(shot)
        for (index, text) in ["LOCAL CHANNEL NOTE", "PEER CHANNEL NOTE peerNote0"].enumerated() {
            buttons.element(boundBy: index).tap()
            XCTAssertTrue(app.staticTexts[text].waitForExistence(timeout: 10))
            app.buttons["native-floating-compose"].tap()
            let destinations = app.buttons["native-compose-destinations"]
            XCTAssertTrue(destinations.waitForExistence(timeout: 8))
            XCTAssertEqual(destinations.label, index == 0 ? "音楽（ぐりすぺ）" : "ゲーム（peer.ios.test）")
            XCTAssertTrue(app.staticTexts["チャンネルのみ"].exists)
            app.navigationBars.buttons["閉じる"].tap()
            XCTAssertTrue(destinations.waitForNonExistence(timeout: 6))
            app.navigationBars.buttons["ぐりすぺ"].tap()
            XCTAssertTrue(app.staticTexts["Short synthetic note"].waitForExistence(timeout: 8))
        }
        XCTAssertEqual(buttons.count, 2)
        XCTAssertFalse(app.buttons["native-feed-tab:channel:collision1"].exists)
    }

    func testComposeFromPeerTabSendsOnlyToThatChannelAndHomeStaysDefault() {
        let app = start()
        defer { app.terminate() }
        let compose = app.buttons["native-floating-compose"]
        compose.tap()
        let destinations = app.buttons["native-compose-destinations"]
        XCTAssertTrue(destinations.waitForExistence(timeout: 8))
        XCTAssertEqual(destinations.label, "Synthetic peer music（peer.ios.test）")
        let editor = app.textViews["native-compose-text"]
        editor.tap()
        editor.typeText("Peer only")
        app.buttons["native-compose-send"].tap()
        XCTAssertTrue(destinations.waitForNonExistence(timeout: 10))
        app.buttons["native-feed-tab:home"].tap()
        compose.tap()
        XCTAssertTrue(destinations.waitForExistence(timeout: 8))
        XCTAssertEqual(destinations.label, "通常の投稿先")
    }

    func testTimelineRenoteToLocalChannelAndQuoteToPeerChannel() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--native-client-fixture", "--native-composer-fixture",
                               "--native-peer-channels-fixture", "--native-reaction-sheet-fixture"]
        app.launchEnvironment["GRIDSPACE_COMPOSER_TEST_STORE"] = UUID().uuidString
        app.launchEnvironment["GRIDSPACE_FEED_TEST_STORE"] = UUID().uuidString
        app.launch(); defer { app.terminate() }
        let renote = app.buttons["native-note-renote:synthetic-reaction-sheet"]
        let destinations = app.buttons["native-compose-destinations"]
        let send = app.buttons["native-compose-send"]
        for quote in [false, true] {
            XCTAssertTrue(renote.waitForExistence(timeout: 16))
            renote.tap()
            app.buttons[quote ? "引用" : "チャンネルにリノート"].tap()
            if quote {
                XCTAssertTrue(destinations.waitForExistence(timeout: 10))
                destinations.tap()
            }
            let local = app.buttons["native-post-catalog:local:collision1"]
            XCTAssertTrue(local.waitForExistence(timeout: 8))
            local.tap()
            if !quote {
                let success = app.descendants(matching: .any)["native-renote-success"]
                XCTAssertTrue(success.exists || success.waitForExistence(timeout: 8))
                XCTAssertFalse(send.exists)
                continue
            }
            let peer = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'native-post-catalog:https://peer.ios.test'")).firstMatch
            XCTAssertTrue(peer.waitForExistence(timeout: 8))
            peer.tap()
            XCTAssertFalse(local.isSelected)
            app.buttons["native-post-done"].tap()
            XCTAssertTrue(destinations.waitForExistence(timeout: 6))
            let editor = app.textViews["native-compose-text"]
            editor.tap(); editor.typeText("Quote")
            XCTAssertTrue(send.isEnabled)
            send.tap()
            XCTAssertTrue(send.waitForNonExistence(timeout: 10))
        }
    }

    func testPeerAndLocalSameIDRemainDistinctAndPeerTabRestores() async {
        let app = start(at: .directory); defer { app.terminate() }
        let star = app.buttons["native-channel-star:peer-channel:https://peer.ios.test/:collision1"]
        XCTAssertTrue(star.waitForExistence(timeout: 10))
        star.tap()
        XCTAssertTrue(star.isSelected)
        XCTAssertFalse(app.buttons["native-channel-star:channel:collision1"].isSelected)
        app.buttons["native-feed-list-row:peer-channel:https://peer.ios.test/:collision1"].tap()
        assertPeerLoaded(app)
        let originalY = app.staticTexts["PEER CHANNEL NOTE peerNote0"].frame.minY
        let list = app.collectionViews["native-peer-channel-timeline"]
        let extra = app.staticTexts["PEER CHANNEL NOTE peerNote11"]
        for _ in 0..<8 { if extra.exists && extra.isHittable { break }; list.swipeUp() }
        let loaded = extra.waitForExistence(timeout: 10)
        XCTAssertTrue(loaded)
        XCTAssertFalse(app.buttons["native-peer-channel-more"].exists)
        app.nativeTab("タイムライン").tap()
        let backAtTop = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            let first = app.staticTexts["PEER CHANNEL NOTE peerNote0"]
            return first.exists && first.isHittable && abs(first.frame.minY - originalY) < 4
        }, object: nil)
        await fulfillment(of: [backAtTop], timeout: 10)
        XCTAssertTrue(app.buttons["native-feed-tab:peer-channel:https://peer.ios.test/:collision1"].isSelected)
        app.terminate(); app.launch()
        let tab = app.buttons["native-feed-tab:peer-channel:https://peer.ios.test/:collision1"]
        XCTAssertTrue(tab.waitForExistence(timeout: 20))
        app.scrollViews.containing(.button, identifier: "native-feed-tab:local").firstMatch.swipeLeft()
        tab.tap()
        let selected = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in tab.isSelected }, object: nil)
        await fulfillment(of: [selected], timeout: 10)
        let restored = app.staticTexts["PEER CHANNEL NOTE peerNote0"].waitForExistence(timeout: 15)
        if !restored {
            let state = XCTAttachment(string: app.debugDescription)
            state.name = "Synthetic peer restored accessibility"; state.lifetime = .keepAlways; add(state)
        }
        XCTAssertTrue(restored)
    }
    func testUnsupportedPeerBodyOpensOnlyItsWebDetail() {
        let app = start("--native-link-open-fixture"); defer { app.terminate() }
        app.staticTexts["PEER CHANNEL NOTE peerNote1"].tap()
        let opened = app.staticTexts["native-opened-url"]
        XCTAssertTrue(opened.waitForExistence(timeout: 6))
        XCTAssertTrue(opened.label.contains("/gridspace/private?noteId=peerNote1&channelId=collision1"))
        XCTAssertFalse(app.navigationBars["ノートの詳細"].exists)
    }

    func testUnsupportedReplyOpensWebWithoutAnIntermediateScreen() {
        let app = start("--native-link-open-fixture"); defer { app.terminate() }
        let reply = app.buttons["native-peer-reply:peerNote1"]
        XCTAssertTrue(reply.waitForExistence(timeout: 10))
        XCTAssertEqual(reply.label, "Web版で返信")
        reply.tap()
        let opened = app.staticTexts["native-opened-url"]
        XCTAssertTrue(opened.waitForExistence(timeout: 6))
        XCTAssertTrue(opened.label.contains("/gridspace/private?noteId=peerNote1&channelId=collision1"))
        XCTAssertFalse(app.buttons["ブラウザで開く"].exists)
    }

    func testOriginalRetryKeepsTheRequestedQuoteAction() {
        let app = start("--native-original-retry-fixture"); defer { app.terminate() }
        app.buttons["native-peer-renote:peerNote0"].tap()
        app.buttons["通常の投稿先へ引用リノート"].tap()
        let retry = app.buttons["再試行"].firstMatch
        XCTAssertTrue(retry.waitForExistence(timeout: 8))
        XCTAssertFalse(app.alerts.firstMatch.exists)
        retry.tap()
        XCTAssertTrue(app.textViews["native-compose-text"].waitForExistence(timeout: 10))
    }

    func testPeerClipActionsStayInOneSheet() {
        let app = start("--native-peer-mirror-fixture"); defer { app.terminate() }
        app.buttons["native-peer-menu:peerNote2"].tap()
        app.buttons["連携先で保存・ミュート・通報"].tap()
        let picker = app.buttons["native-peer-clips"]
        XCTAssertTrue(picker.waitForExistence(timeout: 8))
        picker.tap()
        let add = app.buttons["「連携資料」に追加"]
        XCTAssertTrue(add.waitForExistence(timeout: 8))
        add.tap()
        XCTAssertTrue(add.waitForNonExistence(timeout: 6))
        let remove = app.buttons["「連携資料」から外す"]
        XCTAssertTrue(remove.waitForExistence(timeout: 6))
        remove.tap()
        XCTAssertTrue(add.waitForExistence(timeout: 6))
    }

    func testPeerFavoriteAndMirrorQuoteUseDifferentNoteIDs() {
        let app = start("--native-peer-mirror-fixture"); defer { app.terminate() }
        app.buttons["native-peer-menu:peerNote2"].tap()
        app.buttons["連携先で保存・ミュート・通報"].tap()
        let favorite = app.buttons["お気に入りに追加"]
        XCTAssertTrue(favorite.waitForExistence(timeout: 8))
        favorite.tap()
        XCTAssertTrue(app.buttons["お気に入りを解除"].waitForExistence(timeout: 8))
        app.buttons["閉じる"].tap()
        XCTAssertTrue(app.buttons["お気に入りを解除"].waitForNonExistence(timeout: 6))
        let renote = app.buttons["native-peer-renote:peerNote0"]
        XCTAssertTrue(renote.waitForExistence(timeout: 10))
        renote.tap()
        app.buttons["通常の投稿先へ引用リノート"].tap()
        let editor = app.textViews["native-compose-text"]
        XCTAssertTrue(editor.waitForExistence(timeout: 10))
        editor.tap(); editor.typeText("Quote")
        app.buttons["native-compose-send"].tap()
        XCTAssertTrue(editor.waitForNonExistence(timeout: 10))
        let tools = app.buttons["native-peer-menu:peerNote0"]
        XCTAssertTrue(tools.waitForExistence(timeout: 10))
        tools.tap()
        app.buttons["ぐりすぺで元ノートを開く"].tap()
        XCTAssertTrue(app.buttons["native-note-actions:original9"].waitForExistence(timeout: 8))
    }

    func testPeerNoteCanRenoteToAnotherPeerChannelAndQuoteToLocalChannel() {
        let app = start("--native-peer-change-channel-fixture"); defer { app.terminate() }
        for quote in [false, true] {
            let renote = app.buttons["native-peer-renote:peerNote2"]
            XCTAssertTrue(renote.waitForExistence(timeout: 10))
            renote.tap()
            app.buttons[quote ? "別のチャンネルに引用リノート" : "別のチャンネルにリノート"].tap()
            let target = quote ? app.buttons["native-post-catalog:local:collision1"] :
                app.buttons.matching(NSPredicate(format: "identifier ENDSWITH ':second2'")).firstMatch
            XCTAssertTrue(target.waitForExistence(timeout: 10))
            if !target.isHittable { app.swipeUp() }
            target.tap()
            let send = app.buttons["native-peer-send"]
            XCTAssertTrue(send.waitForExistence(timeout: 8))
            if quote {
                let editor = app.textViews["native-peer-post-text"]
                editor.tap(); editor.typeText("Quote")
            } else {
                XCTAssertTrue(app.staticTexts["投稿名義  @peer-actor@peer.ios.test"].waitForExistence(timeout: 8))
            }
            XCTAssertTrue(send.isEnabled)
            send.tap()
            XCTAssertTrue(send.waitForNonExistence(timeout: 10))
        }
    }

    func testDelegatedVoteAndChannelRenote() {
        let app = start("--native-peer-poll-fixture"); defer { app.terminate() }
        let choice = app.buttons["native-peer-vote-0"]
        XCTAssertTrue(choice.waitForExistence(timeout: 6))
        choice.tap()
        XCTAssertTrue(app.staticTexts["計1票"].waitForExistence(timeout: 8))
        XCTAssertFalse(choice.exists)
        let renote = app.buttons["native-peer-renote:peerNote2"]
        if !renote.isHittable { app.collectionViews["native-peer-channel-timeline"].swipeUp() }
        XCTAssertTrue(renote.waitForExistence(timeout: 6))
        renote.tap()
        let option = app.buttons["チャンネル内でリノート"]
        XCTAssertTrue(option.waitForExistence(timeout: 5))
        option.tap()
        let success = app.descendants(matching: .any)["native-renote-success"]
        XCTAssertTrue(success.exists || success.waitForExistence(timeout: 8))
        XCTAssertFalse(app.buttons["native-peer-send"].exists)
    }

    func testPeerReplyAndPlacementRenotes() {
        let app = start(); defer { app.terminate() }
        let send = app.buttons["native-peer-send"]
        let editor = app.textViews["native-peer-post-text"]
        app.buttons["native-peer-reply:peerNote0"].tap()
        XCTAssertTrue(app.staticTexts["投稿名義  @peer-actor@peer.ios.test"].waitForExistence(timeout: 10))
        XCTAssertFalse(send.isEnabled)
        editor.tap(); editor.typeText("Reply")
        app.buttons["閉じる"].tap()
        XCTAssertTrue(send.waitForNonExistence(timeout: 8))
        app.buttons["native-peer-reply:peerNote0"].tap()
        XCTAssertTrue(app.staticTexts["投稿名義  @peer-actor@peer.ios.test"].waitForExistence(timeout: 10))
        XCTAssertEqual(editor.value as? String, "Reply")
        XCTAssertTrue(send.isEnabled)
        send.tap()
        XCTAssertTrue(send.waitForNonExistence(timeout: 8))
        for quote in [false, true] {
            app.buttons["native-peer-renote:peerNote0"].tap()
            let option = app.buttons[quote ? "チャンネル内で引用リノート" : "チャンネル内でリノート"]
            XCTAssertTrue(option.waitForExistence(timeout: 5))
            XCTAssertFalse(app.buttons["通常の投稿先へリノート"].exists)
            option.tap()
            if !quote {
                let success = app.descendants(matching: .any)["native-renote-success"]
                XCTAssertTrue(success.exists || success.waitForExistence(timeout: 8))
                XCTAssertFalse(send.exists)
                continue
            }
            XCTAssertTrue(send.waitForExistence(timeout: 8))
            XCTAssertFalse(send.isEnabled)
            editor.tap(); editor.typeText("Quote")
            XCTAssertTrue(send.isEnabled)
            send.tap()
            XCTAssertTrue(send.waitForNonExistence(timeout: 8))
        }
    }

    func testFeedListShowsFavoritesThenServersAndOpensUnsavedPeer() {
        let app = start("--native-feed-favorites-fixture", at: .timeline)
        defer { app.terminate() }
        let point = app.buttons["native-feed-tab:local"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        point.press(forDuration: 0.05, thenDragTo: point.withOffset(CGVector(dx: 0, dy: 140)))
        let local = app.buttons["native-feed-list-row:channel:collision1"]
        let peer = app.buttons["native-feed-list-row:peer-channel:https://peer.ios.test/:collision1"]
        let photos = app.buttons["native-feed-list-row:channel:other2"]
        let books = app.buttons["native-feed-list-row:peer-channel:https://peer.ios.test/:second2"]
        XCTAssertTrue(peer.waitForExistence(timeout: 8))
        XCTAssertTrue(books.waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["お気に入り"].exists)
        XCTAssertLessThan(local.frame.midY, peer.frame.midY)
        XCTAssertLessThan(peer.frame.midY, photos.frame.midY)
        XCTAssertLessThan(photos.frame.midY, books.frame.midY)
        XCTAssertEqual(app.buttons.matching(identifier: peer.identifier).count, 1)
        let localStar = app.buttons["native-channel-star:channel:collision1"]
        let peerStar = app.buttons["native-channel-star:peer-channel:https://peer.ios.test/:collision1"]
        localStar.tap()
        XCTAssertTrue(localStar.isSelected)
        XCTAssertFalse(peerStar.isSelected)
        XCTAssertLessThan(local.frame.maxX, localStar.frame.midX)
        app.buttons["native-channel-star:peer-channel:https://peer.ios.test/:second2"].tap()
        XCTAssertTrue(localStar.isSelected)
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.lifetime = .keepAlways
        add(shot)
        peer.tap()
        XCTAssertTrue(app.staticTexts["PEER CHANNEL NOTE peerNote0"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.staticTexts["LOCAL CHANNEL NOTE"].exists)
        XCTAssertTrue(peerStar.waitForExistence(timeout: 5))
        XCTAssertFalse(peerStar.isSelected)
        peerStar.tap()
        XCTAssertTrue(peerStar.isSelected)
        peerStar.tap()
        app.navigationBars.buttons["ぐりすぺ"].tap()
        XCTAssertTrue(app.buttons["native-feed-tab:home"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.buttons["native-feed-tab:channel:collision1"].exists)
        XCTAssertFalse(app.buttons["native-feed-tab:peer-channel:https://peer.ios.test/:collision1"].exists)
    }

    func testSinglePeerPhotoLeavesHorizontalSwipeToFeed() {
        let app = start("--native-single-peer-photo")
        defer { app.terminate() }
        let photo = app.buttons["native-peer-preview:photo1"]
        XCTAssertTrue(photo.waitForExistence(timeout: 12))
        XCTAssertFalse(app.scrollViews["native-attachment-strip"].exists)
        photo.swipeRight()
        let previous = app.buttons["native-feed-tab:local"]
        XCTAssertTrue(previous.isSelected)
        let point = previous.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        point.press(forDuration: 0.05, thenDragTo: point.withOffset(CGVector(dx: 0, dy: 140)))
        let peer = app.buttons["native-feed-list-row:peer-channel:https://peer.ios.test/:collision1"]
        XCTAssertTrue(peer.waitForExistence(timeout: 5))
        peer.tap()
        assertPeerLoaded(app)
        XCTAssertTrue(app.buttons["native-feed-tab:peer-channel:https://peer.ios.test/:collision1"].isSelected)
        XCTAssertFalse(app.textFields["native-feed-list-search"].exists)
    }

    func testLinkedImagesPreviewAutomaticallyAndOpenAtFullSize() {
        let app = start("--native-linked-images-fixture"); defer { app.terminate() }
        let first = app.buttons["native-peer-preview:photo1"]
        XCTAssertTrue(first.waitForExistence(timeout: 12))
        XCTAssertTrue(app.scrollViews["native-attachment-strip"].exists)
        XCTAssertFalse(app.buttons["画像を表示"].exists)
        first.tap()
        XCTAssertTrue(app.navigationBars["first.webp"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.images["native-peer-full:photo1"].waitForExistence(timeout: 8))
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.28))
        start.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.92)))
        XCTAssertTrue(first.waitForExistence(timeout: 8))
        first.swipeLeft()
        let second = app.buttons["native-peer-preview:photo2"]
        XCTAssertTrue(second.waitForExistence(timeout: 8))
        XCTAssertTrue(second.isHittable)
    }

    func testPeerReactionAndMultiChannelPost() {
        let app = start(); defer { app.terminate() }
        let react = app.buttons["native-peer-reaction:peerNote1"]
        let ready = react.waitForExistence(timeout: 8)
        if !ready { add(XCTAttachment(string: app.debugDescription)) }
        XCTAssertTrue(ready); react.tap()
        let search = app.textFields["native-emoji-search"]
        XCTAssertTrue(search.waitForExistence(timeout: 10)); search.tap(); search.typeText("joy")
        let emoji = app.buttons["native-emoji:😂"]
        XCTAssertTrue(emoji.waitForExistence(timeout: 8)); emoji.tap()
        let chip = app.buttons["native-peer-chip:peerNote1:😂"]
        XCTAssertTrue(chip.waitForExistence(timeout: 10))
        XCTAssertTrue(chip.isSelected)
        XCTAssertEqual(chip.value as? String, "@actor@peer.ios.test")
        capture(app, "Peer reaction")
        chip.tap()
        XCTAssertTrue(chip.waitForNonExistence(timeout: 10))
        app.buttons["native-feed-tab:home"].tap()
        app.buttons["native-floating-compose"].tap()
        let editor = app.textViews["native-compose-text"]
        XCTAssertTrue(editor.waitForExistence(timeout: 10)); editor.tap(); editor.typeText("test")
        app.buttons["native-compose-destinations"].tap()
        let local = app.buttons["native-post-catalog:local:collision1"]
        XCTAssertTrue(local.waitForExistence(timeout: 10)); local.tap()
        let peer = app.buttons["native-post-saved:https://peer.ios.test/:collision1"]
        XCTAssertTrue(peer.waitForExistence(timeout: 10)); peer.tap()
        capture(app, "Post destinations")
        app.buttons["native-post-done"].tap()
        app.buttons["native-compose-send"].tap()
        XCTAssertTrue(app.staticTexts["MULTI POST VERIFIED"].waitForExistence(timeout: 15))
    }
    private func capture(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name; attachment.lifetime = .keepAlways; add(attachment)
    }
    func testPermissionFailureLeavesLocalCatalogAndShowsLoginUpdate() {
        let app = start("--native-peer-permission-fixture", at: .directory); defer { app.terminate() }
        XCTAssertTrue(app.buttons["native-peer-channel-login"].waitForExistence(timeout: 10))
        let local = app.buttons["native-feed-list-row:channel:collision1"]
        XCTAssertTrue(local.isEnabled)
        local.tap()
        XCTAssertTrue(app.staticTexts["LOCAL CHANNEL NOTE"].waitForExistence(timeout: 15))
    }
    func testRevocationDuringDisplayErasesPeerText() async {
        let app = start("--native-peer-revocation-fixture"); defer { app.terminate() }
        let erased = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in !app.staticTexts["PEER CHANNEL NOTE peerNote0"].exists }, object: nil)
        await fulfillment(of: [erased], timeout: 25)
        XCTAssertFalse(app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'native-note-reaction:'")).firstMatch.exists)
    }
}
