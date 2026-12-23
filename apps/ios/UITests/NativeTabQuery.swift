// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import XCTest

extension XCUIApplication {
    /// The system tab bar can expose just the label after a page transition.
    @MainActor func nativeTab(_ title: String) -> XCUIElement {
        if #available(iOS 26.0, *) {
            return tabBars.firstMatch.buttons.matching(
                NSPredicate(format: "identifier == %@ OR label == %@", "native-tab:" + title, title)
            ).firstMatch
        }
        return buttons["native-tab:" + title]
    }
}
