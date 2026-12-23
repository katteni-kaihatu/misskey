// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI

extension ClientPeerChannelNote {
    /// A dedicated reply has no channel placement. The peer supplies its own
    /// canonical URI, even though the original's database uri is null.
    func isDedicated(on peer: ServerOrigin) -> Bool {
        guard (try? ServerOrigin(origin)) == peer, ClientFeedTab.validPeerID(id),
              channelId == nil, channel == nil, includeDefault == false, localOnly == true,
              ["public", "home"].contains(visibility),
              multiNoteKind == "root" || multiNoteKind == "conversation-reply" else { return false }
        let canonical = peer.url.appendingPathComponent("notes/" + id).absoluteString
        return conversationTarget == canonical && uri == canonical
    }
}

/// In ordinary channels "context" is a chronological window around a note.
/// Only dedicated placement conversations return a root and its replies.
struct NativePeerThreadQuery: Sendable {
    let peer: ServerOrigin
    let channel: String
    let anchor: String
    let conversation: String?
    let older: Bool

    init?(_ source: NativePeerSource, older: Bool) {
        let note = source.note
        let dedicated = note.isDedicated(on: source.peer)
        guard source.local != source.peer, ClientFeedTab.validPeerID(source.channel),
              ClientFeedTab.validPeerID(note.id),
              dedicated || (source.original && note.conversationTarget == nil &&
                            note.belongs(to: source.channel, on: source.peer)) else { return nil }
        peer = source.peer
        channel = source.channel
        anchor = note.id
        conversation = note.conversationTarget
        self.older = older && conversation == nil
    }

    func allows(_ note: ClientPeerChannelNote) -> Bool {
        guard ClientFeedTab.validPeerID(note.id) else { return false }
        if conversation != nil {
            return note.isDedicated(on: peer) && (note.id != anchor || note.conversationTarget == conversation)
        }
        return note.belongs(to: channel, on: peer) && (note.id != anchor || note.channelId == channel)
    }
}

extension NativeAPI {
    func peerThread(_ query: NativePeerThreadQuery, show: String? = nil, cursor: String? = nil,
                    validating: [String]? = nil) async throws -> ClientPeerChannelNotePage {
        guard query.peer != origin, cursor.map({ !$0.isEmpty && $0.utf8.count <= 4096 }) ?? true else {
            throw ClientAPIError.invalidResponse
        }
        var body: [String: Any] = ["noteId": show ?? query.anchor, "limit": show == nil ? 20 : 1]
        if let uri = query.conversation { body["conversationUri"] = uri }
        else { body["channelId"] = query.channel }
        if let show {
            guard ClientFeedTab.validPeerID(show), query.conversation == nil || show == query.anchor,
                  validating == nil, cursor == nil else { throw ClientAPIError.invalidResponse }
            body["mode"] = "show"
        } else {
            if query.conversation == nil { body["contextScope"] = "channel" }
            body["order"] = query.older ? "newest" : "oldest"
            if let validating {
                guard !validating.isEmpty, validating.count <= 100, Set(validating).count == validating.count,
                      validating.allSatisfy(ClientFeedTab.validPeerID), cursor == nil else { throw ClientAPIError.invalidResponse }
                body["mode"] = "validate"
                body["contextMode"] = "context"
                body["ids"] = validating
            } else {
                body["mode"] = "context"
                body["cursor"] = cursor
            }
        }
        try Task.checkCancellation()
        let page: ClientPeerChannelNotePage = try await request("gridspace/private-notes", body, requiresAccount: true)
        let limit = validating?.count ?? (show == nil ? 20 : 1)
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard page.notes.count <= limit, Set(page.notes.map(\.id)).count == page.notes.count,
              ISO8601DateFormatter().date(from: page.observedAt) != nil || fractional.date(from: page.observedAt) != nil,
              page.cursor.map({ !$0.isEmpty && $0.utf8.count <= 4096 && $0 != cursor }) ?? true,
              page.notes.allSatisfy({ query.allows($0) && (show == nil || $0.id == show) && (validating?.contains($0.id) ?? true) })
        else { throw ClientAPIError.invalidResponse }
        return page
    }
}

private struct PeerThreadSnapshot {
    var selected: ClientPeerChannelNote?
    var parent: ClientPeerChannelNote?
    var context: [ClientPeerChannelNote] = []
    var cursor: String?
    var paged = false

    mutating func update(_ note: ClientPeerChannelNote) {
        if selected?.id == note.id { selected = note }
        if parent?.id == note.id { parent = note }
        if let i = context.firstIndex(where: { $0.id == note.id }) { context[i] = note }
    }

    func refreshed(_ query: NativePeerThreadQuery, api: NativeAPI, more: Bool) async throws -> Self {
        var next = Self()
        let root = try await api.peerThread(query, show: query.anchor)
        guard let selected = root.notes.first else { throw ClientAPIError.invalidResponse }
        next.selected = selected
        if query.conversation == nil, let reply = selected.replyId, reply != selected.id {
            next.parent = try await api.peerThread(query, show: reply).notes.first
        }
        if more || paged {
            // Preserve pagination order, but discard every no-longer-readable body.
            let ids = context.map(\.id)
            for start in stride(from: 0, to: ids.count, by: 100) {
                let batch = Array(ids[start..<min(start + 100, ids.count)])
                let valid = try await api.peerThread(query, validating: batch)
                let byID = Dictionary(uniqueKeysWithValues: valid.notes.map { ($0.id, $0) })
                next.context.append(contentsOf: batch.compactMap { byID[$0] })
            }
            next.cursor = cursor
            next.paged = true
        }
        if more || !paged {
            let page = try await api.peerThread(query, cursor: more ? cursor : nil)
            var seen = Set(next.context.map(\.id))
            seen.insert(selected.id)
            if let parent = next.parent { seen.insert(parent.id) }
            next.context += page.notes.filter { seen.insert($0.id).inserted }
            next.cursor = page.cursor
        }
        return next
    }
}

struct NativePeerThreadView: View {
    let source: NativePeerSource
    @ObservedObject var session: NativeClientSession
    let open: (ClientRoute) -> Void
    var revoked: () -> Void = {}
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scene
    @State private var snapshot = PeerThreadSnapshot()
    @State private var rechecking = false
    @State private var older = false
    @State private var loading = false
    @State private var failed = false
    @State private var more = false
    @State private var request = UUID()
    @Environment(\.openURL) private var openURL

    var body: some View {
        if let query = NativePeerThreadQuery(source, older: older), source.local == session.origin {
            NavigationStack {
                List {
                    if let parent = snapshot.parent { Section("返信先") { row(parent) } }
                    if let selected = snapshot.selected {
                        Section("ノート") { row(selected, detailed: true) }
                        Section {
                            if query.conversation == nil {
                                Picker("表示する範囲", selection: $older) {
                                    Text("この後").tag(false)
                                    Text("この前").tag(true)
                                }.pickerStyle(.segmented).onChange(of: older) { _ in reload() }
                            }
                            ForEach(snapshot.context) { note in
                                VStack(alignment: .leading, spacing: 4) {
                                    if note.replyId == query.anchor {
                                        Label("このノートへの返信", systemImage: "arrowshape.turn.up.left").font(.caption).foregroundStyle(.secondary)
                                    }
                                    row(note)
                                }
                            }
                            if snapshot.cursor != nil {
                                Button("さらに読み込む") { more = true; request = UUID() }.disabled(loading)
                            } else if snapshot.context.isEmpty && !loading {
                                Text(query.conversation == nil ? "前後の投稿はありません" : "ほかの投稿はありません").foregroundStyle(.secondary)
                            }
                        } header: { Text(query.conversation == nil ? "チャンネルの前後の投稿" : "会話") }
                    }
                    if loading && snapshot.selected == nil { ProgressView("会話を確認中") }
                    if failed {
                        Text("連携先の会話を確認できませんでした。")
                        Button("再読み込み") { reload() }
                        Button("Web版で確認") { openURL.openWeb(source.url, on: session.origin) }
                    }
                }
                .listStyle(.plain)
                .overlay(alignment: .bottom) { NativeDraftNotice(session: session) }
                .opacity(rechecking ? 0 : 1)
                .accessibilityHidden(rechecking)
                .allowsHitTesting(!rechecking)
                .overlay { if rechecking { ProgressView() } }
                .onChange(of: scene) { if $0 == .background { rechecking = true } }
                .navigationTitle("ノートの詳細").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("閉じる") { dismiss() } }
                    ToolbarItem(placement: .primaryAction) { Button("Web版") { openURL.openWeb(source.url, on: session.origin) } }
                }
                .refreshable { reload() }
                .task(id: request.uuidString + String(scene == .background)) {
                    if scene != .background { await monitor(query) }
                }
                .onChange(of: session.revision) { _ in close() }
                .onChange(of: session.active) { if !$0 { close() } }
                .onDisappear { snapshot = PeerThreadSnapshot() }
            }
        } else {
            Color.clear.onAppear { dismiss() }
        }
    }

    private func row(_ note: ClientPeerChannelNote, detailed: Bool = false) -> some View {
        let item = NativePeerSource(note: note, channel: source.channel, peer: source.peer, local: source.local, name: source.name)
        return NativePeerChannelRow(envelope: item, session: session, open: { route in close(); open(route) },
            update: { snapshot.update($0) }, revoked: { close(); revoked() }, posted: { reload() },
            inThread: true, detailed: detailed)
    }

    private func close() { snapshot = PeerThreadSnapshot(); dismiss() }
    private func reload() {
        snapshot = PeerThreadSnapshot()
        more = false
        failed = false
        request = UUID()
    }

    private func monitor(_ query: NativePeerThreadQuery) async {
        let revision = session.revision, id = request
        while session.accepts(revision) && session.signedIn && !Task.isCancelled && id == request {
            loading = true
            do {
                let result = try await snapshot.refreshed(query, api: session.api, more: more)
                guard !Task.isCancelled, id == request, session.accepts(revision) else { return }
                snapshot = result
                failed = false
                rechecking = false
                loading = false
                more = false
            } catch {
                guard !Task.isCancelled, id == request, session.accepts(revision) else { return }
                snapshot = PeerThreadSnapshot()
                failed = true
                rechecking = false
                loading = false
                return
            }
            do { try await Task.sleep(nanoseconds: 15_000_000_000) }
            catch { return }
        }
    }
}
