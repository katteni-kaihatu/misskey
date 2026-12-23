// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import XCTest

final class NativeMutedWordTests: XCTestCase {
    func testMixedMuteListAndRegexFlags() throws {
        let json = #"{"id":"me","username":"me","mutedWords":[["alpha","beta"],"/^NEKO$/im"],"hardMutedWords":[["hard"]]}"#
        let account = try JSONDecoder().decode(ClientUser.self, from: Data(json.utf8))
        let soft = try XCTUnwrap(account.mutedWords)
        XCTAssertEqual(soft, [.words(["alpha", "beta"]), .regex("/^NEKO$/im")])
        XCTAssertTrue(soft[0].matches("beta and alpha"))
        XCTAssertFalse(soft[0].matches("alpha"))
        XCTAssertTrue(soft[1].matches("cat\nneko"))
        XCTAssertFalse(soft[1].matches("neko neko"))
        XCTAssertTrue(account.hardMutedWords?.first?.matches("hard") == true)
        XCTAssertFalse(NativeMutedWord.words([""]).matches("foo"))
        XCTAssertFalse(NativeMutedWord.regex("/[/").matches("bar"))
    }
}
