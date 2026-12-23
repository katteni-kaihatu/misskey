// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import Foundation

public struct ClientPeerChannelPage: Decodable, Sendable {
    public let origin: String
    public let channels: [ClientChannel]
    public let next: String?
}
public struct ClientPeerChannelChoice: Identifiable, Sendable {
    public let origin: String
    public let channel: ClientChannel
    public init(origin: String, channel: ClientChannel) { self.origin = origin; self.channel = channel }
    public var tab: ClientFeedTab { .peerChannel(origin: origin, id: channel.id, name: channel.name) }
    public var id: String { tab.id }
}

/// Peer IDs and author identities never become local ClientNote/User IDs.
/// Deliberately Decodable only: authorized snapshots are held in memory.
public struct ClientPeerChannelNote: Decodable, Identifiable, Sendable {
    public struct Author: Decodable, Sendable {
        public let uri: String?
        public let name: String?
        public let username: String
        public let host: String
        public let avatarUrl: String?
        public let emojis: [String: String]?
    }
    public struct ReactionPreview: Decodable, Sendable {
        public let reaction: String
        public let account: Author
    }
    public struct File: Decodable, Identifiable, Sendable {
        public let id: String
        public let name: String
        public let isSensitive: Bool
        public let type: String?
        public let size: Int?
        public let comment: String?
        public let url: String?
        public let thumbnailUrl: String?
    }
    public final class Quote: Decodable, Sendable {
        public let createdAt: String?
        public let localOnly: Bool?
        public let canQuoteOutside: Bool?
        public let replyId: String?
        public let renoteId: String?
        public let renoteUnavailable: Bool?
        public let reactions: [String: Int]?
        public let myReactions: [String]?
        public let myReaction: String?
        public let extendedReactions: Bool?
        public let reactionEmojis: [String: String]?
        public let reactionPreviews: [ReactionPreview]?
        public let id: String?
        public let origin: String?
        public let visibility: String?
        public let channelId: String?
        public let author: Author
        public let text: String?
        public let cw: String?
        public let emojis: [String: String]?
        public let files: [File]?
        public let poll: ClientPoll?
        public let gridspaceQuote: String?
        public let uri: String?
        public let multiNoteKind: String?
        public let includeDefault: Bool?
        public let conversationUri: String?
        public var conversationTarget: String? {
            guard includeDefault != true else { return nil }
            return conversationUri ?? (multiNoteKind != nil && includeDefault == false ? uri : nil)
        }
    }
    public struct Placement: Decodable, Sendable {
        public let origin: String
        public let channelId: String
        public let state: String
        public let canonicalUri: String?
        public let name: String?
        public let isArchived: Bool?
        public let isSensitive: Bool?
        public let allowRenoteToExternal: Bool?
    }
    public let id: String
    public let origin: String
    public let createdAt: String
    public let text: String?
    public let cw: String?
    public let author: Author
    public let channelId: String?
    public let channel: ClientNote.Channel?
    public let visibility: String?
    public let replyId: String?
    public let renoteId: String?
    public let localOnly: Bool?
    public let canQuoteOutside: Bool?
    public let canDelete: Bool?
    public let canSelfRenote: Bool?
    public let channelPlacementsUnavailable: Bool?
    public let channelPlacements: [Placement]?
    public let files: [File]
    public let renote: Quote?
    public let renoteUnavailable: Bool?
    public let emojis: [String: String]?
    public let poll: ClientPoll?
    public let gridspaceQuote: String?
    public let uri: String?
    public let conversationUri: String?
    public let multiNoteKind: String?
    public let includeDefault: Bool?
    public let reactions: [String: Int]?
    public let myReactions: [String]?
    public let myReaction: String?
    public let extendedReactions: Bool?
    public let reactionEmojis: [String: String]?
    public let reactionPreviews: [ReactionPreview]?

    public func reactors(for value: String) -> [Author] {
        var seen = Set<String>()
        var result: [Author] = []
        for preview in reactionPreviews ?? [] where ClientEmojiSearch.equivalent(preview.reaction, value) {
            guard let uri = preview.account.uri, !uri.isEmpty, seen.insert(uri).inserted else { continue }
            result.append(preview.account)
            if result.count == 10 { break }
        }
        return result
    }

    public var ownReactions: [String] { myReactions ?? myReaction.map { [$0] } ?? [] }
    public var conversationTarget: String? {
        guard includeDefault != true else { return nil }
        return conversationUri ?? (multiNoteKind != nil && includeDefault == false ? uri : nil)
    }

    public func belongs(to channelID: String, on peer: ServerOrigin) -> Bool {
        guard (try? ServerOrigin(origin)) == peer else { return false }
        if channelId == channelID || channel?.id == channelID { return true }
        // A multi-channel post can have no primary channel. IDs are scoped to each origin.
        return channelPlacements?.contains {
            $0.state == "active" && $0.channelId == channelID && (try? ServerOrigin($0.origin)) == peer
        } == true
    }
}
extension ClientPeerChannelNote {
    /// Only a pure RN with a fully visible original in this very channel can
    /// forward its actions. A text quote keeps its own buttons and identity.
    public func original(in channel: String, peer: ServerOrigin) -> ClientPeerChannelNote? {
        guard channelId == channel, (try? ServerOrigin(origin)) == peer,
              text == nil, cw == nil, replyId == nil, poll == nil, files.isEmpty,
              renoteUnavailable != true, let quote = renote, let id = quote.id,
              id != self.id, id == renoteId, ClientFeedTab.validPeerID(id),
              let raw = quote.origin, (try? ServerOrigin(raw)) == peer,
              quote.channelId == channel, quote.multiNoteKind == nil,
              quote.visibility == "public", let created = quote.createdAt,
              let files = quote.files else { return nil }
        return ClientPeerChannelNote(id: id, origin: raw, createdAt: created, text: quote.text, cw: quote.cw,
            author: quote.author, channelId: channel, channel: nil, visibility: quote.visibility,
            replyId: quote.replyId, renoteId: quote.renoteId, localOnly: quote.localOnly,
            canQuoteOutside: quote.canQuoteOutside, canDelete: nil, canSelfRenote: nil,
            channelPlacementsUnavailable: nil, channelPlacements: nil, files: files,
            renote: nil, renoteUnavailable: quote.renoteUnavailable, emojis: quote.emojis, poll: quote.poll,
            gridspaceQuote: quote.gridspaceQuote, uri: quote.uri, conversationUri: nil,
            multiNoteKind: nil, includeDefault: quote.includeDefault, reactions: quote.reactions,
            myReactions: quote.myReactions, myReaction: quote.myReaction, extendedReactions: quote.extendedReactions,
            reactionEmojis: quote.reactionEmojis, reactionPreviews: quote.reactionPreviews)
    }
}

public struct ClientPeerChannelNotePage: Decodable, Sendable {
    public let notes: [ClientPeerChannelNote]
    public let cursor: String?
    public let observedAt: String
    public let validForMs: Int?
}
