// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import XCTest
import CoreGraphics

@MainActor
final class NativeComposerUITests: XCTestCase {
    private var dedicatedSimulator: Bool {
        #if targetEnvironment(simulator)
        return ProcessInfo.processInfo.environment["SIMULATOR_DEVICE_NAME"] == "GridSpace Composer QA"
        #else
        return false
        #endif
    }
    private func start(systemLibrary: Bool = true) throws -> XCUIApplication {
        guard !systemLibrary || dedicatedSimulator else {
            throw XCTSkip("Photo UI QA requires the dedicated GridSpace Composer QA Simulator with its two synthetic PNGs; it never opens the user's library")
        }
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--native-client-fixture", "--native-composer-fixture"]
        app.launchEnvironment["GRIDSPACE_COMPOSER_TEST_STORE"] = UUID().uuidString
        app.launch()
        XCTAssertTrue(app.buttons["native-feed-tab:home"].waitForExistence(timeout: 20))
        let compose = app.buttons["native-floating-compose"]
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true"), object: compose)
        XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 10), .completed)
        compose.tap()
        XCTAssertTrue(app.textViews["native-compose-text"].waitForExistence(timeout: 10))
        return app
    }
    private func cancelPhotoPicker(_ app: XCUIApplication) {
        let cancel = app.buttons["Cancel"]
        XCTAssertTrue(cancel.waitForExistence(timeout: 15))
        cancel.tap()
        let back = app.navigationBars["投稿"].buttons["閉じる"]
        let returned = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in !cancel.exists && back.exists && back.isHittable }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [returned], timeout: 10), .completed)
    }
    func testClosingRestoresDraftAndDiscardRemovesIt() throws {
        let app = try start(systemLibrary: false); defer { app.terminate() }
        let editor = app.textViews["native-compose-text"]
        let close = app.navigationBars["投稿"].buttons["閉じる"]
        let compose = app.buttons["native-floating-compose"]
        let discard = app.buttons["破棄"]
        editor.tap(); editor.typeText("Synthetic draft")
        close.tap()
        XCTAssertTrue(editor.waitForNonExistence(timeout: 5))
        XCTAssertTrue(discard.waitForExistence(timeout: 6))
        compose.tap()
        XCTAssertTrue(editor.waitForExistence(timeout: 8))
        XCTAssertEqual(editor.value as? String, "Synthetic draft")
        let start = app.navigationBars["投稿"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        let bottom = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.92))
        start.press(forDuration: 0.1, thenDragTo: bottom, withVelocity: .fast, thenHoldForDuration: 0.1)
        XCTAssertTrue(editor.waitForNonExistence(timeout: 5))
        XCTAssertTrue(discard.waitForExistence(timeout: 6))
        discard.tap()
        XCTAssertTrue(discard.waitForNonExistence(timeout: 5))
        compose.tap()
        XCTAssertTrue(editor.waitForExistence(timeout: 8))
        XCTAssertNotEqual(editor.value as? String, "Synthetic draft")
    }

    func testInlinePhotoGridReplacesKeyboardAndAddsSelection() throws {
        let app = try start(systemLibrary: false); defer { app.terminate() }
        let editor = app.textViews["native-compose-text"]
        editor.tap(); editor.typeText("Photo grid")
        let photos = app.buttons["native-compose-photos"]
        photos.tap()
        let cells = (0...3).map { app.buttons["native-photo-cell:\($0)"] }
        XCTAssertTrue(cells[3].waitForExistence(timeout: 10))
        XCTAssertFalse(app.keyboards.firstMatch.exists)
        XCTAssertEqual(cells[0].frame.midY, cells[2].frame.midY, accuracy: 1)
        XCTAssertEqual(cells[0].frame.midX, cells[3].frame.midX, accuracy: 1)
        XCTAssertGreaterThan(cells[3].frame.midY, cells[0].frame.midY)
        XCTAssertEqual(cells[0].frame.width, cells[2].frame.width, accuracy: 1)
        XCTAssertGreaterThan(cells[0].frame.width, app.frame.width * 0.27)
        editor.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        XCTAssertFalse(cells[0].exists)
        photos.tap()
        XCTAssertTrue(cells[0].waitForExistence(timeout: 5))
        cells[2].tap(); cells[1].tap(); cells[2].tap(); cells[0].tap()
        XCTAssertEqual(cells[1].value as? String, "1番目に選択")
        XCTAssertEqual(cells[0].value as? String, "2番目に選択")
        XCTAssertFalse(app.buttons["native-compose-send"].isEnabled)
        let shot = XCTAttachment(screenshot: app.screenshot()); shot.lifetime = .keepAlways; add(shot)
        app.buttons["native-photo-add"].tap()
        let edits = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "native-attachment-edit:"))
        let imported = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in edits.count == 2 }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [imported], timeout: 15), .completed)
        let names = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Sample-")).allElementsBoundByIndex
        XCTAssertEqual(names.map { String($0.label.prefix(8)) }, ["Sample-1", "Sample-0"])
        XCTAssertEqual(editor.value as? String, "Photo grid")
        XCTAssertTrue(app.buttons["native-compose-send"].isEnabled)
    }

    func testPhotoGridExpandsScrollsAndReturnsWithSelection() throws {
        let app = try start(systemLibrary: false); defer { app.terminate() }
        app.buttons["native-compose-photos"].tap()
        let first = app.buttons["native-photo-cell:0"]
        let header = app.buttons["native-photo-add"]
        XCTAssertTrue(first.waitForExistence(timeout: 8))
        first.tap()
        let compactTop = header.frame.midY
        XCTAssertGreaterThan(compactTop, app.frame.midY)
        let bottom = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.87))
        let top = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.32))
        bottom.press(forDuration: 0.1, thenDragTo: top, withVelocity: .slow, thenHoldForDuration: 0.2)
        XCTAssertLessThan(header.frame.midY, app.frame.height * 0.25)
        let shot = XCTAttachment(screenshot: app.screenshot()); shot.lifetime = .keepAlways; add(shot)
        bottom.press(forDuration: 0.1, thenDragTo: top)
        XCTAssertTrue(app.buttons["native-photo-cell:23"].isHittable)
        for _ in 0..<3 where header.frame.midY < compactTop - 15 {
            top.press(forDuration: 0.1, thenDragTo: bottom, withVelocity: .slow, thenHoldForDuration: 0.2)
        }
        XCTAssertEqual(header.frame.midY, compactTop, accuracy: 10)
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: 10))
        app.activate()
        XCTAssertTrue(first.waitForExistence(timeout: 8))
        XCTAssertEqual(first.value as? String, "1番目に選択")
    }

    func testPhotoAlbumsOpensSystemPickerAndCancelKeepsTheText() throws {
        let app = try start(); defer { app.terminate() }
        let editor = app.textViews["native-compose-text"]
        editor.tap(); editor.typeText("Synthetic photo compose")
        let photos = app.buttons["native-compose-photos"]
        XCTAssertTrue(photos.isHittable); photos.tap()
        app.buttons["native-photo-albums"].tap()
        cancelPhotoPicker(app)
        XCTAssertTrue(editor.waitForExistence(timeout: 10)); XCTAssertEqual(editor.value as? String, "Synthetic photo compose")
    }
    #if targetEnvironment(simulator)
    private func syntheticPhotoPoints(_ app: XCUIApplication) -> [CGPoint]? {
        guard let image = app.screenshot().image.cgImage else { return nil }
        var bytes = [UInt8](repeating: 0, count: image.width * image.height * 4)
        let drawn = bytes.withUnsafeMutableBytes { storage -> Bool in
            guard let context = CGContext(data: storage.baseAddress, width: image.width, height: image.height,
                bitsPerComponent: 8, bytesPerRow: image.width * 4, space: CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
            context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height)); return true
        }
        guard drawn else { return nil }
        let colors = [(140, 103, 226), (44, 169, 175)]
        var points: [CGPoint] = []
        for color in colors {
            var count = 0, xSum = 0, ySum = 0
            for y in stride(from: 0, to: image.height, by: 3) {
                for x in stride(from: 0, to: image.width, by: 3) {
                    let offset = (y * image.width + x) * 4
                    if abs(Int(bytes[offset]) - color.0) < 4 && abs(Int(bytes[offset + 1]) - color.1) < 4 && abs(Int(bytes[offset + 2]) - color.2) < 4 {
                        count += 1; xSum += x; ySum += y
                    }
                }
            }
            guard count > 1000 else { return nil }
            points.append(CGPoint(x: CGFloat(xSum) / CGFloat(count) * app.frame.width / CGFloat(image.width),
                                  y: CGFloat(ySum) / CGFloat(count) * app.frame.height / CGFloat(image.height)))
        }
        return points
    }
    #endif

    func testTwoPhotosCanBeEditedReorderedAndPostedWithoutAManualUploadStep() async throws {
        #if targetEnvironment(simulator)
        let app = try start(); defer { app.terminate() }
        let text = "Synthetic photos posted together"
        app.textViews["native-compose-text"].typeText(text)
        app.buttons["native-compose-photos"].tap()
        app.buttons["native-photo-albums"].tap()
        // A dedicated Simulator contains two solid-color QA PNGs. Identify
        // their actual rendered pixels: iOS 26's remote PhotosPicker reports
        // stale/non-hittable accessibility grid items across presentations.
        let library = XCUIApplication(bundleIdentifier: "com.apple.mobileslideshow.photospicker")
        var points: [CGPoint]?
        for _ in 0..<30 {
            if library.buttons["OK"].exists { library.buttons["OK"].tap() }
            points = syntheticPhotoPoints(app)
            if points != nil { break }
            try? await Task.sleep(nanoseconds: 200_000_000)
        }
        let selected = try XCTUnwrap(points, "Seed the dedicated Simulator with the two known QA PNGs")
        for point in selected { app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: point.x, dy: point.y)).tap() }
        let confirm = app.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@ OR label CONTAINS[c] %@ OR label IN %@", "追加", "Add", ["Done", "完了"]))
        let confirmed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in confirm.allElementsBoundByIndex.contains { $0.isHittable } }, object: nil)
        await fulfillment(of: [confirmed], timeout: 10)
        confirm.allElementsBoundByIndex.first { $0.isHittable }?.tap()
        let edits = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "native-attachment-edit:"))
        let imported = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in edits.count == 2 }, object: nil)
        await fulfillment(of: [imported], timeout: 20)
        XCTAssertEqual(edits.count, 2)
        edits.firstMatch.tap()
        let alt = app.descendants(matching: .any).matching(identifier: "native-attachment-comment").firstMatch
        XCTAssertTrue(alt.waitForExistence(timeout: 10)); alt.tap(); alt.typeText("Synthetic image description")
        app.navigationBars["添付を編集"].buttons["完了"].tap()
        let actions = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "native-attachment-actions:")).firstMatch
        actions.tap(); app.buttons["後へ"].tap()
        let preview = XCTAttachment(screenshot: app.screenshot()); preview.name = "Composer image previews"; preview.lifetime = .keepAlways; add(preview)
        app.navigationBars["投稿"].buttons["閉じる"].tap()
        app.buttons["native-floating-compose"].tap()
        XCTAssertTrue(app.textViews["native-compose-text"].waitForExistence(timeout: 10))
        XCTAssertEqual(app.textViews["native-compose-text"].value as? String, text)
        app.buttons["native-compose-photos"].tap()
        app.buttons["native-photo-albums"].tap()
        cancelPhotoPicker(app)
        let send = app.buttons["native-compose-send"]
        XCTAssertTrue(send.isEnabled); send.tap()
        XCTAssertTrue(app.staticTexts[text].waitForExistence(timeout: 20))
        #else
        throw XCTSkip("Photo library selection uses only the two owned synthetic Simulator images")
        #endif
    }

}
