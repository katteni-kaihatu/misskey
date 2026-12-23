// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI

struct NativeNoteWebView: View {
    let origin: ServerOrigin
    let url: URL
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Group {
                if origin.contains(url) {
                    VStack(spacing: 20) {
                        Image(systemName: "safari").font(.largeTitle)
                        Text("この操作はWeb版で利用できます。")
                        Text("ブラウザでログイン中のアカウントを確認してください。").foregroundStyle(.secondary)
                        Link("ブラウザで開く", destination: url).buttonStyle(.borderedProminent)
                        Button("リンクをコピー") { UIPasteboard.general.url = url }
                    }.multilineTextAlignment(.center).padding()
                } else {
                    Text("このサーバーでは開けません。")
                }
            }
            .navigationTitle("Web版 · " + origin.authority)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("閉じる") { dismiss() } } }
        }
    }
}

extension ClientPeerChannelNote {
    func webURL(local: ServerOrigin, channel: String) -> URL {
        var url = URLComponents(url: local.url.appendingPathComponent("gridspace/private"), resolvingAgainstBaseURL: false)
        var items = [URLQueryItem(name: "noteId", value: id)]
        if let target = conversationTarget { items.append(.init(name: "conversationUri", value: target)) }
        else { items.append(.init(name: "channelId", value: channel)) }
        url?.queryItems = items
        return url?.url ?? local.url
    }
}

enum NativePeerIntent: String, Identifiable {
    case reply = "返信", renote = "リノート", quote = "引用リノート", web = "Web版"
    var id: String { rawValue }
}

struct NativePeerSource {
    let note: ClientPeerChannelNote
    let channel: String
    let peer: ServerOrigin
    let local: ServerOrigin
    let name: String

    var url: URL { note.webURL(local: local, channel: channel) }
    var channelDestination: NativeChannelDestination? {
        let title: String?
        if note.channelId == channel {
            title = note.channel?.id == channel ? note.channel?.name : nil
        } else if let placement {
            title = placement.name
        } else { return nil }
        return NativeChannelDestination(id: channel, name: title ?? name, origin: peer, local: local)
    }
    var original: Bool { note.channelId == channel && note.multiNoteKind == nil }
    var supportsLinkedMenu: Bool {
        original && note.conversationTarget == nil && (note.channel == nil || note.channel?.id == channel) &&
            note.uri == peer.url.appendingPathComponent("notes/" + note.id).absoluteString &&
            note.belongs(to: channel, on: peer)
    }
    var placement: ClientPeerChannelNote.Placement? {
        guard note.channelPlacementsUnavailable != true else { return nil }
        return note.channelPlacements?.first {
            $0.state == "active" && $0.channelId == channel && (try? ServerOrigin($0.origin)) == peer
        }
    }
    var isPublicCopy: Bool {
        guard let placement, let uri = note.uri, placement.canonicalUri == uri, placement.isArchived == false,
              placement.allowRenoteToExternal == true, reference != nil, note.channelId == nil,
              note.channel == nil, note.conversationTarget == nil, note.includeDefault != false,
              note.multiNoteKind == nil || (note.multiNoteKind == "root" && note.includeDefault == true) else { return false }
        return ["public", "home"].contains(note.visibility)
    }
    var canPost: Bool {
        guard peer != local, note.belongs(to: channel, on: peer) || note.isDedicated(on: peer), ClientFeedTab.validPeerID(channel),
              ClientFeedTab.validPeerID(note.id) else { return false }
        return !(note.renoteId != nil && note.text == nil && note.cw == nil && note.files.isEmpty && note.poll == nil && note.replyId == nil)
    }
    var reference: String? {
        if original { return url.absoluteString }
        guard let placement, placement.isArchived == false, let canonical = placement.canonicalUri, canonical == note.uri,
              let target = URL(string: canonical), local.contains(target) || peer.contains(target),
              target.pathComponents.count == 3, target.pathComponents[1] == "notes",
              ClientFeedTab.validPeerID(target.lastPathComponent), target.query == nil, target.fragment == nil,
              let owner = ("https://" + peer.authority).addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(.init(charactersIn: "-._~"))) else { return nil }
        return canonical + "?gridspaceChannelOrigin=" + owner + "&gridspaceChannelId=" + channel
    }
    var canRenote: Bool {
        canPost && ["public", "home"].contains(note.visibility) && (original || reference != nil || isPublicCopy)
    }
    var allowsExternal: Bool {
        canRenote && (original ? note.canQuoteOutside == true : placement?.allowRenoteToExternal == true)
    }
    func canDelete(owner: String?) -> Bool {
        guard let owner, ClientFeedTab.validPeerID(owner), peer != local, ClientFeedTab.validPeerID(channel),
              ClientFeedTab.validPeerID(note.id) else { return false }
        if original {
            return note.belongs(to: channel, on: peer) && note.author.uri == local.url.appendingPathComponent("users/" + owner).absoluteString
        }
        return note.canDelete == true && note.multiNoteKind == "conversation-reply" && note.isDedicated(on: peer)
    }
    func permitsDestination(_ destination: NativePostDestinations.Channel) -> Bool {
        guard canRenote, allowsExternal, reference != nil, ClientFeedTab.validPeerID(destination.channelID) else { return false }
        guard let raw = destination.peer else { return true }
        return (try? ServerOrigin(raw)) == peer
    }
    var needsDelegation: Bool { original || note.conversationTarget != nil }

    // Peer IDs are valid only in the delegated API. A mirror must first resolve to a local Note.
    func validateResolved(_ result: ClientNote) throws -> String {
        guard canPost, isPublicCopy, let uri = note.uri,
              (result.uri ?? local.url.appendingPathComponent("notes/" + result.id).absoluteString) == uri,
              result.isHidden != true, !result.isPureRenote, result.channelId == nil, result.includeDefault != false,
              result.visibility == note.visibility, note.localOnly != true || result.localOnly == true else {
            throw ClientAPIError.invalidResponse
        }
        return result.id
    }
}

struct NativePeerReceipt: Decodable {
    struct Account: Decodable { let uri: String; let username: String; let host: String }
    let account: Account
    let visibility: String
    let localOnly: Bool
    let canReply: Bool
    let canAttach: Bool
    let maxTextLength: Int
    let createdNoteId: String?
}

extension NativeAPI {
    func deletePeerPost(_ source: NativePeerSource, owner: String, id: UUID) async throws {
        struct Deleted: Decodable { let deleted: Bool }
        let note = source.note
        guard source.local == origin, source.canDelete(owner: owner) else { throw ClientAPIError.invalidResponse }
        let result: Deleted
        if source.original {
            let page = try await peerChannelNotes(source.channel, expectedOrigin: source.peer.url.absoluteString, validating: [note.id])
            guard let current = page.notes.first(where: { $0.channelRowID == note.channelRowID }),
                  current.author.uri == note.author.uri, current.channelId == source.channel,
                  current.uri == note.uri else { throw ClientAPIError.invalidResponse }
            result = try await request("gridspace/channel-delete", ["noteId": note.id, "channelId": source.channel, "asCurrentAccount": true], requiresAccount: true)
        } else {
            guard let canonical = note.uri else { throw ClientAPIError.invalidResponse }
            result = try await request("gridspace/delete-reply", ["canonicalUri": canonical, "requestId": id.uuidString.lowercased()], requiresAccount: true)
        }
        guard result.deleted else { throw ClientAPIError.invalidResponse }
    }

    func resolvePeer(_ source: NativePeerSource) async throws -> String {
        guard source.local == origin, source.canPost, source.isPublicCopy else { throw ClientAPIError.invalidResponse }
        let result: ClientNote = try await request("gridspace/renote-target",
            ["noteId": source.note.id, "channelId": source.channel], requiresAccount: true)
        return try source.validateResolved(result)
    }

    func delegatedPost(_ source: NativePeerSource, intent: NativePeerIntent, destination: NativePostDestinations.Channel? = nil,
                       actor: String? = nil,
                       requestID: UUID? = nil, status: Bool = false, text: String = "", cw: String? = nil,
                       poll: [String: Any]? = nil, fileIDs: [String] = []) async throws -> NativePeerReceipt {
        guard source.local == origin, source.canPost, source.needsDelegation,
              intent == .reply || (source.original && source.canRenote && [.renote, .quote].contains(intent)),
              (actor == nil) == (requestID == nil), !status || actor != nil else { throw ClientAPIError.invalidResponse }
        var body: [String: Any] = [intent == .reply ? "noteId" : "renoteId": source.note.id,
                                   "action": requestID == nil ? "prepare" : status ? "status" : "send"]
        if let destination {
            guard source.original, intent != .reply, destination.peer != nil, source.permitsDestination(destination) else {
                throw ClientAPIError.invalidResponse
            }
            body["channelId"] = destination.channelID
            body["sourceChannelId"] = source.channel
        } else if source.original { body["channelId"] = source.channel }
        else { body["conversationUri"] = source.note.conversationTarget }
        if let actor, let requestID {
            body["expectedActorUri"] = actor
            body["requestId"] = requestID.uuidString.lowercased()
            if !text.isEmpty { body["text"] = text }
            body["cw"] = cw
            body["poll"] = poll
            if !fileIDs.isEmpty { body["fileIds"] = fileIDs }
        }
        let result: NativePeerReceipt = try await request(source.original ? "gridspace/channel-post" : "gridspace/private-reply", body, requiresAccount: true)
        guard result.visibility == "public", result.localOnly, !result.account.uri.isEmpty,
              actor == nil || actor == result.account.uri, result.maxTextLength > 0 else { throw ClientAPIError.invalidResponse }
        return result
    }

    func referencePost(_ source: NativePeerSource, external: Bool, visibility: String, requestID: UUID,
                       destination: NativePostDestinations.Channel? = nil,
                       text: String, cw: String?, poll: [String: Any]? = nil, fileIDs: [String] = []) async throws -> ClientNote {
        guard source.local == origin, source.canRenote, let reference = source.reference,
              external ? source.allowsExternal : (!source.original || destination != nil),
              !external || ["followers", "home"].contains(visibility) else { throw ClientAPIError.invalidResponse }
        if let destination {
            guard !external, source.permitsDestination(destination), !source.original || destination.peer == nil else {
                throw ClientAPIError.invalidResponse
            }
        }
        var body: [String: Any] = ["gridspaceQuote": reference, "localOnly": true, "visibility": external ? visibility : "public"]
        if !text.isEmpty { body["text"] = text }
        body["cw"] = cw
        body["poll"] = poll
        if !fileIDs.isEmpty { body["fileIds"] = fileIDs }
        if !external {
            let scope = NativePostDestinations(includeDefault: false, channels: [destination ?? .init(peer: source.peer.url.absoluteString, channelID: source.channel, name: source.name)])
            body.merge(try scope.parameters(local: origin, requestID: requestID)) { current, _ in current }
        }
        struct Result: Decodable { let createdNote: ClientNote }
        let result: Result = try await request("notes/create", body, requiresAccount: true)
        guard result.createdNote.localOnly == true, external ? result.createdNote.visibility == visibility : result.createdNote.includeDefault == false else { throw ClientAPIError.invalidResponse }
        return result.createdNote
    }
}
