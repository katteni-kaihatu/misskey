// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import Foundation
import GridSpaceCore

struct NativeNoteState: Decodable, Sendable {
    var isFavorited: Bool
    var isMutedThread: Bool
    let gridspaceDeleteTarget: LinkedTarget?
    struct LinkedTarget: Decodable, Sendable { let noteId: String }
}

struct NativeClip: Identifiable, Decodable, Sendable {
    let id: String
    let name: String
    let isPublic: Bool
}

struct NativeNoteClips: Decodable, Sendable {
    struct Entry: Decodable, Identifiable, Sendable {
        let clip: NativeClip
        let user: ClientUser
        let gridspaceOrigin: String?
        var id: String { (gridspaceOrigin ?? "") + ":" + clip.id }
        private enum CodingKeys: CodingKey { case user, gridspaceOrigin }

        init(from decoder: Decoder) throws {
            let values = try decoder.container(keyedBy: CodingKeys.self)
            clip = try NativeClip(from: decoder)
            user = try values.decode(ClientUser.self, forKey: .user)
            gridspaceOrigin = try values.decodeIfPresent(String.self, forKey: .gridspaceOrigin)
            guard clip.isPublic, ClientFeedTab.validPeerID(clip.id) else { throw ClientAPIError.invalidResponse }
            if let gridspaceOrigin { _ = try ServerOrigin(gridspaceOrigin) }
        }

        func url(origin: ServerOrigin) -> URL {
            let local = origin.url.appendingPathComponent("clips").appendingPathComponent(clip.id)
            return gridspaceOrigin == nil ? local : local.appendingPathComponent("linked")
        }
    }

    let clips: [Entry]
    let partial: Bool
}

enum NativeNoteCollection: Sendable {
    case favorites, clip(NativeClip), renotes(String), mentions, featured, polls, hybrid
    var title: String {
        switch self {
        case .mentions: return "自分へのメンション"
        case .featured: return "人気のノート"
        case .polls: return "おすすめの投票"
        case .hybrid: return "ソーシャルタイムライン"
        case .favorites: return "お気に入り"
        case .clip(let clip): return clip.name
        case .renotes: return "リノート・引用一覧"
        }
    }
}

extension NativeMutedWord {
    var label: String {
        switch self {
        case .regex(let value): return value
        case .words(let values): return values.joined(separator: " ")
        }
    }
    fileprivate var payload: Any {
        switch self {
        case .regex(let value): return value
        case .words(let values): return values
        }
    }
}

struct NativeMutedWords: Decodable, Equatable, Sendable {
    var mutedWords: [NativeMutedWord]
    var hardMutedWords: [NativeMutedWord]
    subscript(hard: Bool) -> [NativeMutedWord] {
        get { hard ? hardMutedWords : mutedWords }
        set { if hard { hardMutedWords = newValue } else { mutedWords = newValue } }
    }
}

struct NativeChannelPins: Decodable, Sendable {
    let id: String
    let name: String
    let pinnedNoteUris: [String]?
}

enum NativeNoteActionError: Error { case changed, invalidReport }

extension NativeAPI {
    private struct NoteActionAck: Decodable {}

    func noteState(_ id: String) async throws -> NativeNoteState {
        try await request("notes/state", ["noteId": id], requiresAccount: true)
    }

    func setFavorite(_ enabled: Bool, note: String) async throws {
        let _: NoteActionAck = try await request(enabled ? "notes/favorites/create" : "notes/favorites/delete",
                                                ["noteId": note], requiresAccount: true)
    }

    func setThreadMute(_ enabled: Bool, note: String) async throws {
        let _: NoteActionAck = try await request(enabled ? "notes/thread-muting/create" : "notes/thread-muting/delete",
                                                ["noteId": note], requiresAccount: true)
    }

    func profilePins() async throws -> [String] {
        struct Pins: Decodable { let pinnedNoteIds: [String] }
        let result: Pins = try await request("i", [:], requiresAccount: true)
        return result.pinnedNoteIds
    }

    func setProfilePin(_ enabled: Bool, note: String) async throws {
        let _: NoteActionAck = try await request(enabled ? "i/pin" : "i/unpin", ["noteId": note], requiresAccount: true)
    }

    func channelPins(_ id: String) async throws -> NativeChannelPins {
        let result: NativeChannelPins = try await request("channels/show", ["channelId": id], requiresAccount: true)
        guard result.id == id else { throw ClientAPIError.invalidResponse }
        return result
    }

    // The fork includes peer placements with no local ID. Only editors receive
    // pinnedNoteUris. Never replace that mixed list from its local ID projection.
    func setChannelPin(_ enabled: Bool, channel: String, uri: String) async throws {
        guard var pins = try await channelPins(channel).pinnedNoteUris else { throw NativeNoteActionError.changed }
        guard pins.contains(uri) != enabled else { return }
        if enabled { pins.append(uri) } else { pins.removeAll { $0 == uri } }
        try Task.checkCancellation()
        let _: NoteActionAck = try await request("channels/update", ["channelId": channel, "pinnedNoteUris": pins], requiresAccount: true)
    }

    func authorMuted(_ id: String) async throws -> Bool {
        struct Author: Decodable { let id: String; let isMuted: Bool }
        let result: Author = try await request("users/show", ["userId": id], requiresAccount: true)
        guard result.id == id else { throw ClientAPIError.invalidResponse }
        return result.isMuted
    }

    func setAuthorMute(_ enabled: Bool, user: String) async throws {
        let _: NoteActionAck = try await request(enabled ? "mute/create" : "mute/delete", ["userId": user], requiresAccount: true)
    }

    func wordMutes() async throws -> NativeMutedWords { try await request("i", [:], requiresAccount: true) }

    func updateWordMutes(from original: NativeMutedWords, hard: Bool, words: [NativeMutedWord]) async throws {
        guard try await wordMutes()[hard] == original[hard] else { throw NativeNoteActionError.changed }
        try Task.checkCancellation()
        let _: NoteActionAck = try await request("i/update", [hard ? "hardMutedWords" : "mutedWords": words.map(\.payload)], requiresAccount: true)
    }

    func reportNote(_ note: ClientNote, reason: String) async throws {
        let detail = reason.trimmingCharacters(in: .whitespacesAndNewlines)
        let url = note.localNoteURL(origin: origin)
        let comment = url.absoluteString + "\n" + detail
        guard !detail.isEmpty, comment.utf16.count <= 2048 else { throw NativeNoteActionError.invalidReport }
        let _: NoteActionAck = try await request("users/report-abuse", ["userId": note.user.id, "comment": comment], requiresAccount: true)
    }

    func translateNote(_ id: String) async throws -> String {
        struct Translation: Decodable { let text: String }
        let result: Translation = try await request("notes/translate", ["noteId": id, "targetLang": "ja"], requiresAccount: true)
        return result.text
    }

    func ownClips(until: String?) async throws -> [NativeClip] {
        var body: [String: Any] = ["limit": 30]
        if let until { body["untilId"] = until }
        return try await request("clips/list", body, requiresAccount: true)
    }

    func noteClips(_ id: String) async throws -> NativeNoteClips {
        try await request("gridspace/note-clips", ["source": "local", "noteId": id])
    }

    func createClip(name: String, description: String, isPublic: Bool) async throws -> NativeClip {
        var body: [String: Any] = ["name": name, "isPublic": isPublic]
        if !description.isEmpty { body["description"] = description }
        let result: NativeClip = try await request("clips/create", body, requiresAccount: true)
        guard result.isPublic == isPublic else { throw ClientAPIError.invalidResponse }
        return result
    }

    func setClipped(_ enabled: Bool, note: String, clip: String) async throws {
        let _: NoteActionAck = try await request(enabled ? "clips/add-note" : "clips/remove-note",
                                                ["noteId": note, "clipId": clip], requiresAccount: true)
    }

    func collectionNotes(_ collection: NativeNoteCollection, until: String?) async throws -> (notes: [ClientNote], cursor: String?) {
        var body: [String: Any] = ["limit": 30]
        if let until { body["untilId"] = until }
        let notes: [ClientNote], cursor: String?
        switch collection {
        case .mentions, .featured, .hybrid:
            let endpoint: String
            switch collection {
            case .mentions: endpoint = "notes/mentions"
            case .hybrid: endpoint = "notes/hybrid-timeline"
            default: endpoint = "notes/featured"
            }
            notes = try await request(endpoint, body, requiresAccount: true)
            cursor = notes.last?.id
        case .polls:
            let offset = until.flatMap(Int.init) ?? 0
            notes = try await request("notes/polls/recommendation", ["limit": 30, "offset": offset], requiresAccount: true)
            cursor = String(offset + notes.count)
        case .favorites:
            // i/favorites is paginated by favorite ID, independently of note creation order.
            struct Favorite: Decodable { let id: String; let note: ClientNote }
            let page: [Favorite] = try await request("i/favorites", body, requiresAccount: true)
            notes = page.map(\.note)
            cursor = page.last?.id
        case .clip(let clip):
            body["clipId"] = clip.id
            notes = try await request("clips/notes", body, requiresAccount: true)
            cursor = notes.last?.id
        case .renotes(let id):
            body["noteId"] = id
            notes = try await request("notes/renotes", body)
            cursor = notes.last?.id
        }
        return (try await prepareLiveNotes(notes), notes.count == 30 && cursor != until ? cursor : nil)
    }
}
