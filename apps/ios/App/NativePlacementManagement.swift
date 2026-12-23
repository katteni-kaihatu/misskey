// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI

struct NativePlacementChange: Identifiable, Sendable {
    let canonical: String
    let origin: String
    let channel: String
    let label: String
    let retry: Bool
    var id: String { retry ? "retry" : origin + "/" + channel }
    var endpoint: String { "gridspace/multi-note/" + (retry ? "retry" : "remove") }
    var body: [String: String] {
        retry ? ["canonicalUri": canonical] : ["canonicalUri": canonical, "channelOrigin": origin, "channelId": channel]
    }
    init?(_ item: ClientNote.Placement, note: ClientNote, owner: String, local: ServerOrigin, retry: Bool) {
        guard note.user.id == owner, note.user.host == nil, note.uri == nil, note.isHidden != true,
              note.multiNoteKind == "root", note.channelPlacementsUnavailable != true,
              ClientFeedTab.validPeerID(note.id), ClientFeedTab.validPeerID(item.channelId),
              let site = try? ServerOrigin(item.origin), let uri = item.canonicalUri,
              uri == note.localNoteURL(origin: local).absoluteString,
              ["active", "pending", "failed"].contains(item.state),
              retry ? item.canRetry == true && ["pending", "failed"].contains(item.state) : item.canRemove == true
        else { return nil }
        self.canonical = uri
        self.origin = "https://" + site.authority
        self.channel = item.channelId
        self.label = (item.name ?? item.channelId) + " · " + site.authority
        self.retry = retry
    }
}

extension NativeAPI {
    func changePlacement(_ change: NativePlacementChange, noteID: String, owner: String) async throws {
        let fresh = try await note(noteID)
        guard fresh.id == noteID, fresh.channelPlacements?.contains(where: { item in
            guard let current = NativePlacementChange(item, note: fresh, owner: owner, local: origin, retry: change.retry) else { return false }
            return current.canonical == change.canonical && current.channel == change.channel && current.origin == change.origin
        }) == true else { throw NativeNoteActionError.changed }
        try Task.checkCancellation()
        struct Ack: Decodable {}
        let _: Ack = try await request(change.endpoint, change.body, requiresAccount: true)
    }
}

struct NativePlacementManagement: View {
    let note: ClientNote
    @State private var refreshed: ClientNote?
    private var current: ClientNote { refreshed ?? note }
    @ObservedObject var session: NativeClientSession
    @State private var selection: NativePlacementChange?
    @Environment(\.openURL) private var openURL
    @StateObject private var request = NativeNoteRequest()
    private var items: [ClientNote.Placement] { current.channelPlacements ?? [] }
    private func action(_ item: ClientNote.Placement, retry: Bool) -> NativePlacementChange? {
        guard let owner = session.accountID else { return nil }
        return NativePlacementChange(item, note: current, owner: owner, local: session.origin, retry: retry)
    }
    private func status(_ item: ClientNote.Placement) -> String {
        switch item.state {
        case "active": return "掲載中"
        case "pending": return "配信待ち"
        case "failed": return "配信失敗"
        case "removed": return "解除済み"
        default: return "確認できません"
        }
    }
    var body: some View {
        List {
            if current.channelPlacementsUnavailable == true || items.isEmpty { Text("投稿先を取得できませんでした。") }
            ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                VStack(alignment: .leading, spacing: 6) {
                    Text(item.name ?? item.channelId)
                    Text(status(item) + " · " + item.origin).font(.caption).foregroundStyle(.secondary)
                    if let change = action(item, retry: false) {
                        Button("このチャンネルへの掲載を解除", role: .destructive) { selection = change }
                    }
                }
            }
            if let retry = items.compactMap({ action($0, retry: true) }).first {
                Button("未配信の投稿先すべてに再送") { selection = retry }
            }
            if request.busy { ProgressView() }
            if let error = request.error { Text(error).foregroundStyle(.secondary) }
            Button("Web版でノートを確認") { openURL.openWeb(note.localNoteURL(origin: session.origin), on: session.origin) }
        }
        .navigationTitle("投稿先の管理")
        .disabled(request.busy)
        .alert(item: $selection) { change in
            let confirm = {
                guard let owner = session.accountID else { return }
                Task {
                    if await request.perform(session, { api in
                        try await api.changePlacement(change, noteID: note.id, owner: owner)
                        return true
                    }) == true {
                        let generation = session.revision
                        let updated = await request.perform(session) { try await $0.note(note.id) }
                        guard session.accepts(generation) else { return }
                        if updated?.id == note.id { refreshed = updated }
                        session.placementChanged(change, id: note.id, updated: updated)
                    }
                }
            }
            if change.retry {
                return Alert(title: Text("再送できる投稿先すべてに再送しますか？"), primaryButton: .default(Text("再送"), action: confirm), secondaryButton: .cancel())
            }
            return Alert(title: Text("掲載を解除しますか？"), message: Text(change.label + " からこのノートを外します。"),
                         primaryButton: .destructive(Text("掲載を解除"), action: confirm), secondaryButton: .cancel())
        }
    }
}
