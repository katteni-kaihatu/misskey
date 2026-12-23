// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import SwiftUI
import XCTest
@testable import GridSpace

final class NativeTimeTests: XCTestCase {
    func testWebRelativeTimeBoundariesAndRounding() {
        let examples: [(TimeInterval, String)] = [
            (-3, "たった今"), (0, "たった今"), (9.999, "たった今"), (10, "10秒前"),
            (59.999, "59秒前"), (60, "1分前"), (119.999, "1分前"), (3599, "59分前"),
            (3600, "1時間前"), (5399, "1時間前"), (5400, "2時間前"), (86399, "24時間前"),
            (86400, "1日前"), (604799, "7日前"), (604800, "1週間前"),
            (2_591_999, "4週間前"), (2_592_000, "1ヶ月前"), (31_535_999, "12ヶ月前"),
            (31_536_000, "1年前"), (47_304_000, "2年前"), (.nan, "日時の解析に失敗"),
        ]
        for (seconds, label) in examples { XCTAssertEqual(NativeTimeFormat.relative(seconds), label, "\(seconds)") }
    }

    func testFutureCutoffsMatchWeb() {
        let examples: [(TimeInterval, String)] = [
            (-3.1, "3秒後"), (-60, "0秒後"), (-60.1, "1分後"), (-3600, "60分後"),
            (-3601, "1時間後"), (-5400, "2時間後"), (-86400, "24時間後"), (-86401, "1日後"),
            (-604801, "1週間後"), (-2_592_001, "1ヶ月後"), (-31_536_001, "1年後"),
        ]
        for (seconds, label) in examples { XCTAssertEqual(NativeTimeFormat.relative(seconds), label, "\(seconds)") }
    }

    func testOldNoteColorsAndInputPrecision() throws {
        let day: TimeInterval = 86400
        XCTAssertEqual(NativeTimeFormat.noteColor(90 * day), .secondary)
        let warning = NativeTimeFormat.noteColor(90 * day + 1)
        XCTAssertNotEqual(warning, .secondary)
        XCTAssertEqual(NativeTimeFormat.noteColor(180 * day), warning)
        XCTAssertNotEqual(NativeTimeFormat.noteColor(180 * day + 1), warning)
        let utc = try XCTUnwrap(NativeTimeFormat.parse("2026-12-23T00:00:00Z"))
        let local = try XCTUnwrap(NativeTimeFormat.parse("2026-12-23T09:00:00.123+09:00"))
        XCTAssertEqual(local.timeIntervalSince(utc), 0.123, accuracy: 0.0001)
        XCTAssertNil(NativeTimeFormat.parse("invalid"))
    }
}
