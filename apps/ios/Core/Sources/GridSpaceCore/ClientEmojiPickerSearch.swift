// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import Foundation

/// Mirrors MkEmojiPicker.vue. Each emoji enters only its highest matching
/// group, preserving API / emojilist order within that group.
public struct ClientEmojiPickerSearch: Sendable {
    public enum Choice: Sendable {
        case custom(ClientCustomEmoji)
        case unicode(ClientUnicodeEmoji)
    }

    public let custom: [ClientCustomEmoji]
    public let unicode: [ClientUnicodeEmoji]
    public let exact: Choice?

    public var selection: Choice? {
        exact ?? custom.first.map(Choice.custom) ?? unicode.first.map(Choice.unicode)
    }

    public init?(_ input: String, custom catalog: [ClientCustomEmoji], showSensitive: Bool,
                 unicode definitions: [ClientUnicodeEmoji] = ClientUnicodeEmoji.all) {
        let trimmed = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        let raw = trimmed.replacingOccurrences(of: ":", with: "")
        let query = raw.lowercased()
        let terms = query.components(separatedBy: " ").filter { !$0.isEmpty }
        let multiple = query.contains(" ")
        var exactCustom: ClientCustomEmoji?
        var exactUnicode: ClientUnicodeEmoji?

        custom = Self.ranked(catalog) { emoji in
            guard showSensitive || emoji.isSensitive != true else { return nil }
            if emoji.name == raw { exactCustom = emoji }
            if emoji.name == query { return 0 }
            if multiple {
                if terms.allSatisfy({ emoji.name.contains($0) }) { return 1 }
                return terms.allSatisfy { term in
                    emoji.name.contains(term) || emoji.aliases.contains { $0.contains(term) }
                } ? 2 : nil
            }
            if emoji.aliases.contains(query) { return 1 }
            if emoji.name.hasPrefix(query) { return 2 }
            if emoji.aliases.contains(where: { $0.hasPrefix(query) }) { return 3 }
            if emoji.name.contains(query) { return 4 }
            if emoji.aliases.contains(where: { $0.contains(query) }) { return 5 }
            return nil
        }
        unicode = Self.ranked(definitions) { emoji in
            if exactUnicode == nil && (emoji.char == raw || emoji.name == raw) { exactUnicode = emoji }
            // Keep direct glyph input tappable even before pressing Return.
            if emoji.char == raw || emoji.name == query { return 0 }
            if multiple {
                if terms.allSatisfy({ emoji.name.contains($0) }) { return 1 }
                if terms.allSatisfy({ term in emoji.keywords.contains { $0.contains(term) } }) { return 2 }
                if terms.allSatisfy({ term in emoji.hiragana.contains { $0.contains(term) } }) { return 3 }
                return nil
            }
            if emoji.name.hasPrefix(query) { return 1 }
            if emoji.keywords.contains(where: { $0.hasPrefix(query) }) { return 2 }
            if emoji.hiragana.contains(where: { $0.hasPrefix(query) }) { return 3 }
            if emoji.name.contains(query) { return 4 }
            if emoji.keywords.contains(where: { $0.contains(query) }) { return 5 }
            if emoji.hiragana.contains(where: { $0.contains(query) }) { return 6 }
            return nil
        }
        exact = exactCustom.map(Choice.custom) ?? exactUnicode.map(Choice.unicode)
    }

    private static func ranked<Item: Identifiable>(_ items: [Item], rank: (Item) -> Int?) -> [Item] {
        let limit = 100
        var groups = Array(repeating: [Item](), count: 7)
        for item in items {
            if let index = rank(item), groups[index].count < limit {
                groups[index].append(item)
            }
        }
        var seen = Set<Item.ID>()
        var results = [Item]()
        for item in groups.joined() where seen.insert(item.id).inserted {
            results.append(item)
            if results.count == limit { break }
        }
        return results
    }
}
