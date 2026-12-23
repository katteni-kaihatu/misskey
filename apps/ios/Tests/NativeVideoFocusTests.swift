// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import AVFoundation
import XCTest
@testable import GridSpace

@MainActor
final class NativeVideoFocusTests: XCTestCase {
    func testFullscreenPreservesActualPlayerItemTimeAndMuteState() async throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "TestClip", withExtension: "mp4"))
        let movie = NativeMoviePlayback()
        defer { movie.setMode(.off) }
        movie.setMode(.muted)
        await movie.load(.remote(url))
        let player = try XCTUnwrap(movie.player)
        let item = try XCTUnwrap(player.currentItem)
        XCTAssertTrue(player.isMuted)
        player.pause()
        let atTwo = CMTime(seconds: 2, preferredTimescale: 600)
        let positioned = await player.seek(to: atTwo, toleranceBefore: .zero, toleranceAfter: .zero)
        XCTAssertTrue(positioned)
        movie.setSuspended(true)
        XCTAssertTrue(player.currentItem === item)
        XCTAssertEqual(player.rate, 0)
        movie.setSuspended(false)
        XCTAssertTrue(movie.player === player)
        XCTAssertEqual(player.currentTime().seconds, 2, accuracy: 0.2)
        movie.setMode(.fullscreen)
        movie.setSuspended(true)
        movie.setSuspended(false)
        XCTAssertEqual(player.rate, 0)
        XCTAssertTrue(movie.player === player)
        XCTAssertTrue(player.currentItem === item)
        XCTAssertFalse(player.isMuted)
        XCTAssertEqual(player.currentTime().seconds, 2, accuracy: 0.2)
        let atFour = CMTime(seconds: 4, preferredTimescale: 600)
        let moved = await player.seek(to: atFour, toleranceBefore: .zero, toleranceAfter: .zero)
        XCTAssertTrue(moved)
        movie.setMode(.muted)
        XCTAssertTrue(movie.player === player)
        XCTAssertTrue(player.currentItem === item)
        XCTAssertTrue(player.isMuted)
        XCTAssertEqual(player.currentTime().seconds, 4, accuracy: 0.2)
        movie.setMode(.off)
        XCTAssertNil(player.currentItem)
    }

    func testSingleVisibleMovieAndHiddenPage() async {
        let focus = NativeVideoFocus()
        focus.viewport = CGRect(x: 0, y: 100, width: 400, height: 600)
        let first = NativeMoviePlayback()
        let second = NativeMoviePlayback()
        focus.update(first, frame: CGRect(x: 60, y: 155, width: 320, height: 200))
        focus.update(second, frame: CGRect(x: 60, y: 410, width: 320, height: 200))
        focus.choose()
        XCTAssertNil(first.request)
        XCTAssertNil(second.request)
        focus.active = true
        focus.choose()
        XCTAssertNil(first.request)
        XCTAssertEqual(second.mode, .muted)
        focus.update(second, frame: CGRect(x: 320, y: 410, width: 320, height: 200))
        focus.choose()
        XCTAssertEqual(first.mode, .muted)
        XCTAssertEqual(second.mode, .off)
        focus.update(first, frame: CGRect(x: 60, y: -10, width: 320, height: 200))
        focus.choose()
        XCTAssertEqual(first.mode, .off)
        focus.update(second, frame: CGRect(x: 60, y: 310, width: 320, height: 200))
        focus.choose()
        XCTAssertEqual(second.mode, .muted)
        focus.active = false
        focus.choose()
        XCTAssertNil(second.request)
    }

    func testTappingPinsPlayerAndPreservesInFlightRequest() async throws {
        let focus = NativeVideoFocus()
        focus.viewport = CGRect(x: 0, y: 0, width: 390, height: 700)
        focus.active = true
        let first = NativeMoviePlayback()
        let second = NativeMoviePlayback()
        focus.update(first, frame: CGRect(x: 0, y: 210, width: 300, height: 200))
        focus.choose()
        let request = try XCTUnwrap(first.request)
        focus.expand(first)
        XCTAssertEqual(first.mode, .fullscreen)
        XCTAssertEqual(first.request, request)
        focus.update(second, frame: CGRect(x: 0, y: 253, width: 300, height: 200))
        focus.choose()
        XCTAssertNil(second.request)
        focus.remove(second)
        focus.collapse(first)
        XCTAssertEqual(first.mode, .muted)
        XCTAssertEqual(first.request, request)
        focus.remove(first)
        XCTAssertNil(first.request)
    }
}
