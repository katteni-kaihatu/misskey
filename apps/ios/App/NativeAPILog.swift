// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import Foundation
import OSLog

/// Keep diagnostic values independent of URLs, request bodies and server-provided messages.
enum NativeAPILog {
    private static let logger = Logger(subsystem: "dev.gridspace.ios", category: "API")
    private static let queue = DispatchQueue(label: "dev.gridspace.ios.api-log", qos: .utility)

    enum Failure {
        case http(Int, code: String, reason: String?)
        case network(Int)
        case decoding
        case invalidResponse
        case channelMismatch

        var description: String {
            switch self {
            case let .http(status, code, reason):
                let codes = ["GRIDSPACE_CHANNEL_POST_UNAVAILABLE", "GRIDSPACE_REPLY_UNAVAILABLE", "GRIDSPACE_RENOTE_UNAVAILABLE",
                             "GRIDSPACE_ACTION_UNAVAILABLE", "ACCESS_DENIED", "INVALID_NOTE_PLACEMENT", "GRIDSPACE_PRIVATE_UNAVAILABLE", "GRIDSPACE_CHANNEL_UNAVAILABLE", "PERMISSION_DENIED",
                             "AUTHENTICATION_FAILED", "RATE_LIMIT_EXCEEDED", "INVALID_PARAM"]
                let reasons = ["REPLY_CONFLICT", "REPLY_UNAVAILABLE", "REPLY_REJECTED", "ACTION_REJECTED", "LINK_REVOKED", "PEER_UNAVAILABLE", "AUTHORIZATION_REVOKED", "INVALID_CURSOR", "CHANNEL_UNAVAILABLE", "RATE_LIMITED"]
                let safeCode = codes.contains(code) ? code : "OTHER"
                let safeReason = reason.flatMap { reasons.contains($0) ? $0 : nil }
                return "HTTP \(status) " + safeCode + (safeReason.map { " " + $0 } ?? "")
            case .network(let code): return "network \(code)"
            case .decoding: return "decode"
            case .invalidResponse: return "invalid-response"
            case .channelMismatch: return "channel-mismatch"
            }
        }
    }

    static func operation(_ endpoint: String) -> String {
        switch endpoint {
        case "gridspace/channel-delete", "gridspace/note-link", "gridspace/note-menu",
             "gridspace/multi-note/remove", "gridspace/multi-note/retry", "gridspace/channel-post", "gridspace/private-reply", "gridspace/renote-target", "gridspace/delete-reply",
             "gridspace/private-file", "gridspace/private-video", "gridspace/private-upload", "notes/create-status", "notes/polls/vote",
             "gridspace/private-action", "gridspace/private-notes", "gridspace/channels", "channels/timeline", "channels/search",
             "notes/timeline", "notes/local-timeline", "notes/global-timeline", "notes/create", "i/notifications",
             "drive/files/create", "notes/extended-reactions/show": return endpoint
        default: return "api"
        }
    }

    static func record(_ endpoint: String, _ failure: Failure) {
        let event = operation(endpoint) + " " + failure.description
        logger.error("\(event, privacy: .public)")
        queue.async {
            let file = FileManager.default.temporaryDirectory.appendingPathComponent("gridspace-api-errors.log")
            let previous = (try? String(contentsOf: file, encoding: .utf8)) ?? ""
            let line = ISO8601DateFormatter().string(from: Date()) + " " + event
            let lines = previous.split(separator: "\n").suffix(49) + [Substring(line)]
            try? Data((lines.joined(separator: "\n") + "\n").utf8).write(to: file, options: [.atomic, .completeFileProtection])
        }
    }
}
