// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import Foundation

extension ClientNote {
    func hasSamePostingScope(as previous: ClientNote) -> Bool {
        id == previous.id && user.id == previous.user.id && isHidden != true &&
        visibility == previous.visibility && localOnly == previous.localOnly && noRelay == previous.noRelay &&
        visibleUserIds == previous.visibleUserIds && channelId == previous.channelId &&
        multiNoteKind == previous.multiNoteKind && includeDefault == previous.includeDefault &&
        isLocalConversation == previous.isLocalConversation
    }

    func permitsQuickRenote(of previous: ClientNote, viewer: String, toChannel: Bool) -> Bool {
        guard hasSamePostingScope(as: previous), !needsWebComposer, !previous.needsWebComposer,
              reshareVisibilities(viewer: viewer).contains(visibility),
              previous.reshareVisibilities(viewer: viewer).contains(visibility) else { return false }
        return !toChannel || (previous.canRenoteToChannel && canRenoteToChannel)
    }
}

enum NativeQuickRenote {
    case note(ClientNote, NativePostDestinations.Channel? = nil)
    case placement(ClientNote, NativePlacementSource)
    case peer(NativePeerSource)

    var key: String {
        switch self {
        case .note(let note, _), .placement(let note, _): return "local:" + note.id
        case .peer(let source): return source.peer.authority + ":" + source.channel + ":" + source.note.id
        }
    }
}

extension NativeAPI {
    // Checking the audience needs only the latest note, not a second reaction-state request.
    func renoteSource(_ id: String) async throws -> ClientNote {
        try await request("notes/show", ["noteId": id], requiresAccount: true)
    }
}

extension NativeClientSession {
    func quickRenote(_ action: NativeQuickRenote, posted: @escaping () -> Void = {}, resume: @escaping () -> Void = {}) {
        guard signedIn, active, !authenticating, let owner = accountID else { return }
        let generation = revision
        let api = api
        let requestID = UUID()
        guard pendingRenotes.insert(action.key).inserted else { return }
        Task {
            defer { if generation == revision { pendingRenotes.remove(action.key) } }
            guard accepts(generation), accountID == owner else { return }
            var writing = false
            var pending: NativePeerDraftScope?
            let store = NativeDraftStore.current()
            do {
                let created: ClientNote?
                switch action {
                case .note(let original, let destination):
                    let fresh = try await api.renoteSource(original.id)
                    guard accepts(generation) else { return }
                    guard fresh.permitsQuickRenote(of: original, viewer: owner, toChannel: destination != nil) else {
                        message = "公開範囲や投稿先が変わったため、リノートを中止しました。"; return
                    }
                    var scope = NativePostDestinations()
                    if let destination {
                        scope = .init(includeDefault: false, channels: [destination])
                        if destination.peer != nil {
                            let supported = try await api.supportsPostDestinations(peer: true)
                            guard accepts(generation) else { return }
                            guard supported else { message = "このチャンネルにはリノートできません。"; return }
                        }
                    }
                    var options = NativeComposeOptions()
                    if fresh.noRelay == true { options.delivery = .noRelay }
                    writing = true
                    created = try await api.create(text: "", cw: nil, visibility: fresh.visibility, renoteId: fresh.id,
                        localOnly: fresh.localOnly == true, destinations: scope, requestID: destination?.peer == nil ? nil : requestID,
                        options: options, channelID: destination == nil ? fresh.channelId : nil)
                case .placement(let original, let source):
                    let fresh = try await api.renoteSource(original.id)
                    guard accepts(generation) else { return }
                    guard fresh.hasSamePostingScope(as: original), fresh.placementSources(local: origin).contains(source) else {
                        message = "投稿元が変わったため、リノートを中止しました。"; return
                    }
                    writing = true
                    created = try await api.placementPost(source: source,
                        destinations: .init(includeDefault: false, channels: [source.channel]), requestID: requestID,
                        visibility: "public", text: "", cw: nil, options: .init(), files: [])
                case .peer(let source):
                    guard source.canRenote, source.original || source.reference != nil else { return }
                    let actor: String
                    if source.original {
                        let info = try await api.delegatedPost(source, intent: .renote)
                        guard accepts(generation) else { return }
                        guard info.canReply else { message = "この名義ではリノートできません。"; return }
                        actor = info.account.uri
                    } else { actor = source.local.url.absoluteString }
                    let scope = NativePeerDraftScope(source: source, owner: owner, actor: actor, intent: .renote, external: false)
                    // Reopen the status flow instead of duplicating an unconfirmed write.
                    if try scope.read(store) != nil { resume(); return }
                    guard scope.write(NativeDraft(visibility: "home", outcomeUnknown: true, requestID: requestID), to: store) else {
                        message = "送信状態を保存できなかったため、リノートを中止しました。"; return
                    }
                    pending = scope
                    writing = true
                    if source.original {
                        let receipt = try await api.delegatedPost(source, intent: .renote, actor: actor, requestID: requestID)
                        guard let id = receipt.createdNoteId, ClientFeedTab.validPeerID(id) else { throw ClientAPIError.invalidResponse }
                        created = nil
                    } else {
                        created = try await api.referencePost(source, external: false, visibility: "public",
                            requestID: requestID, text: "", cw: nil)
                    }
                }
                if let created, created.user.id != owner { throw ClientAPIError.invalidResponse }
                pending?.remove(store)
                guard accepts(generation) else { return }
                if let created { didPost(created, generation: generation) }
                posted()
                renoteReceipt = requestID
                Task {
                    try? await Task.sleep(for: .seconds(3))
                    if renoteReceipt == requestID { renoteReceipt = nil }
                }
            } catch {
                if case ClientAPIError.rejected(let status, _) = error, (400..<500).contains(status), status != 408 {
                    pending?.remove(store)
                    writing = false
                }
                guard accepts(generation), !(await invalidateIfUnauthorized(error, generation: generation)) else { return }
                message = writing ? "リノートの結果が不明です。再送前に投稿先を確認してください。" : Self.explain(error)
            }
        }
    }
}
