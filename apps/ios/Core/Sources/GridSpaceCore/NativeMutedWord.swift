// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import Foundation

/// Misskey stores a regex as a string and an AND group as an array.
public enum NativeMutedWord: Decodable, Equatable, Sendable {
    case regex(String), words([String])
    public init(from decoder: Decoder) throws {
        let value = try decoder.singleValueContainer()
        if let regex = try? value.decode(String.self) { self = .regex(regex) }
        else { self = .words(try value.decode([String].self)) }
    }
    public func matches(_ text: String) -> Bool {
        guard !text.isEmpty else { return false }
        switch self {
        case .words(let words):
            return words.contains { !$0.isEmpty } && words.allSatisfy { $0.isEmpty || text.contains($0) }
        case .regex(let rule):
            guard rule.first == "/", let end = rule.lastIndex(of: "/"), end > rule.startIndex else { return false }
            let flags = rule[rule.index(after: end)...]
            var options: NSRegularExpression.Options = []
            if flags.contains("i") { options.insert(.caseInsensitive) }
            if flags.contains("m") { options.insert(.anchorsMatchLines) }
            if flags.contains("s") { options.insert(.dotMatchesLineSeparators) }
            let pattern = String(rule[..<end].dropFirst())
            guard !pattern.isEmpty, let regex = try? NSRegularExpression(pattern: pattern, options: options) else { return false }
            // Bound backtracking when rendering arbitrary remote text with account-defined filters.
            let deadline = ProcessInfo.processInfo.systemUptime + 0.005
            var found = false
            regex.enumerateMatches(in: text, options: .reportProgress, range: NSRange(text.startIndex..., in: text)) { result, _, stop in
                if result != nil { found = true }
                if found || ProcessInfo.processInfo.systemUptime > deadline { stop.pointee = true }
            }
            return found
        }
    }
}
