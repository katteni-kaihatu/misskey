// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI

extension ClientFeedTab {
    var postChannel: NativePostDestinations.Channel? {
        switch self {
        case .timeline: return nil
        case .channel(let id, let name): return .init(peer: nil, channelID: id, name: name)
        case .peerChannel(let origin, let id, let name): return .init(peer: origin, channelID: id, name: name)
        }
    }
}

struct NativePostDestinations: Codable, Equatable, Sendable {
    struct Channel: Codable, Identifiable, Equatable, Sendable {
        let peer: String?
        let channelID: String
        let name: String
        var allowsExternal: Bool? = nil
        var id: String { (peer ?? "local") + ":" + channelID }
        var label: String {
            guard let peer else { return name + "（ぐりすぺ）" }
            return name + "（" + ((try? ServerOrigin(peer).authority) ?? peer) + "）"
        }
    }
    var includeDefault = true
    var channels: [Channel] = []
    static func initial(channel: Channel?) -> Self {
        guard let channel else { return .init() }
        return .init(includeDefault: false, channels: [channel])
    }

    var summary: String {
        ((includeDefault ? ["通常の投稿先"] : []) + channels.map(\.label)).joined(separator: "、")
    }
    // Match Web: one local RN uses channelId. Peer RNs and ordinary posts use placements.
    func localRenoteChannelID(renoteID: String?) -> String? {
        guard renoteID != nil, !includeDefault, channels.count == 1,
              let channel = channels.first, channel.peer == nil else { return nil }
        return channel.channelID
    }

    func usesPlacements(renoteID: String?) -> Bool {
        !channels.isEmpty && localRenoteChannelID(renoteID: renoteID) == nil
    }

    func issue(visibility: String) -> String? {
        if channels.isEmpty { return includeDefault ? nil : "投稿先を選んでください。" }
        if includeDefault && channels.contains(where: { $0.allowsExternal == false }) {
            return "外部へのリノートが禁止されたチャンネルがあります。通常の投稿先を外してください。"
        }
        if includeDefault && !["public", "home"].contains(visibility) {
            return "通常の投稿先とチャンネルを併用するには、パブリックかホームを選んでください。"
        }
        return nil
    }

    func parameters(local: ServerOrigin, requestID: UUID) throws -> [String: Any] {
        var ids = [String](), peers = [(origin: String, id: String)](), seen = Set<String>()
        for item in channels {
            guard ClientFeedTab.validPeerID(item.channelID) else { throw ClientAPIError.invalidResponse }
            if let raw = item.peer {
                let peer = try ServerOrigin(raw)
                guard peer != local, seen.insert(peer.authority + ":" + item.channelID).inserted else { throw ClientAPIError.invalidResponse }
                peers.append(("https://" + peer.authority, item.channelID))
            } else {
                guard seen.insert(item.channelID).inserted else { throw ClientAPIError.invalidResponse }
                ids.append(item.channelID)
            }
        }
        return ["includeDefault": includeDefault, "channelIds": ids.sorted(),
                "channelTargets": peers.sorted { ($0.origin, $0.id) < ($1.origin, $1.id) }.map { ["origin": $0.origin, "channelId": $0.id] },
                "clientRequestId": requestID.uuidString.lowercased()]
    }
}

extension ClientNote {
    var canRenoteToChannel: Bool {
        guard isHidden != true, !isPureRenote, !needsWebComposer,
              ["public", "home"].contains(visibility) else { return false }
        if let channelId {
            return channel?.id == channelId && channel?.allowRenoteToExternal == true
        }
        return includeDefault != false
    }
}

enum NativeChannelList: String, CaseIterable {
    case search = "検索", favorite = "お気に入り", following = "フォロー中", featured = "人気"
}

struct NativeChannelCatalog: NativeChannelAPI {
    let api: NativeAPI
    let group: NativeChannelList
    func channels(query: String, until: String?) async throws -> [ClientChannel] {
        try await api.postingChannels(group, query: query, until: until)
    }
    func peerChannels(query: String, before: String?) async throws -> ClientPeerChannelPage {
        try await api.peerChannels(query: query, before: before, list: group)
    }
}

struct NativeDestinationPicker: View {
    @ObservedObject var session: NativeClientSession
    @Binding var selection: NativePostDestinations
    let visibility: String
    var renoteDefault: String? = nil
    var immediateRenote = false
    var chooseChannel: ((NativePostDestinations.Channel) -> Void)? = nil
    @Environment(\.dismiss) private var dismiss
    @StateObject private var model = NativeChannelBrowserModel()
    @State private var query = ""
    @State private var group = NativeChannelList.search
    @State private var saved: [NativePostDestinations.Channel] = []

    var body: some View {
        NavigationStack {
            List {
                Section {
                    if chooseChannel != nil {
                        Text(immediateRenote ? "チャンネルを選ぶと、そのチャンネルだけにリノートします。" : "投稿先を選んだあと、送信前に名義と内容を確認できます。")
                    } else if let renoteDefault {
                        Button { selection = .init() } label: {
                            Label(renoteDefault, systemImage: selection.channels.isEmpty ? "checkmark.circle.fill" : "circle")
                        }.accessibilityIdentifier("native-post-default")
                        if let selected = selection.channels.first {
                            Label(selected.label, systemImage: "checkmark.circle.fill")
                        }
                    } else {
                        Toggle("通常の投稿先にも投稿", isOn: $selection.includeDefault)
                            .accessibilityIdentifier("native-post-default")
                        ForEach(selection.channels) { item in
                            Button { toggle(item) } label: {
                                Label(item.label, systemImage: "minus.circle.fill").foregroundStyle(.primary)
                            }.accessibilityLabel(item.label + "を外す")
                        }
                    }
                } header: { Text("投稿先") } footer: {
                    if renoteDefault != nil { Text("チャンネルを1つ選べます。選んだチャンネルのみにリノートし、通常のタイムラインには載りません。") }
                    else if chooseChannel != nil { EmptyView() }
                    else if let issue = selection.issue(visibility: visibility) { Text(issue).foregroundStyle(.orange) }
                    else if !selection.includeDefault { Text("選んだチャンネルのみに投稿します。通常のタイムラインには載りません。") }
                }
                if !saved.isEmpty && query.isEmpty && group == .search {
                    Section("タブに追加済み") { ForEach(saved) { row($0, prefix: "saved") } }
                }
                Section {
                    Picker("チャンネル一覧", selection: $group) {
                        ForEach(NativeChannelList.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                    }.pickerStyle(.segmented)
                    if group == .search {
                        TextField("チャンネル名・説明で検索", text: $query).accessibilityIdentifier("native-post-search")
                    }
                }
                Section("ぐりすぺ") {
                    ForEach(model.channels) { item in
                        row(.init(peer: nil, channelID: item.id, name: item.name, allowsExternal: item.allowRenoteToExternal),
                            archived: item.isArchived == true)
                    }
                    if model.loading { ProgressView() }
                    else if let error = model.error {
                        Text(error).font(.caption)
                        Button("再試行") { Task { await load(reset: true) } }
                        if group == .favorite || group == .following { Button("ログインを更新") { Task { await session.signIn() } } }
                    } else if model.hasMore && (group == .search || group == .following) {
                        Button("もっと見る") { Task { await load(reset: false) } }
                    } else if model.channels.isEmpty { Text("チャンネルがありません").foregroundStyle(.secondary) }
                }
                Section("連携先") {
                    ForEach(model.peerChannels) { item in
                        row(.init(peer: item.origin, channelID: item.channel.id, name: item.channel.name, allowsExternal: item.channel.allowRenoteToExternal),
                            archived: item.channel.isArchived == true)
                    }
                    if model.peerLoading { ProgressView() }
                    else if let error = model.peerError {
                        Text(error).font(.caption)
                        if model.peerNeedsLogin { Button("ログインを更新") { Task { await session.signIn() } } }
                        else { Button("再試行") { Task { await load(reset: true) } } }
                    } else if model.peerHasMore { Button("もっと見る") { Task { await load(reset: false, peerOnly: true) } } }
                    else if model.peerChannels.isEmpty && !model.loading { Text("チャンネルがありません").foregroundStyle(.secondary) }
                }
            }
            .navigationTitle(immediateRenote ? "チャンネルにリノート" : "投稿先を選択").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) {
                Button(chooseChannel == nil ? "完了" : "キャンセル") { dismiss() }.accessibilityIdentifier("native-post-done")
            } }
            .onAppear {
                saved = NativeFeedStore.current().read(origin: session.origin, account: session.accountID).compactMap(\.postChannel)
            }
            .task(id: [query, group.rawValue, session.revision.uuidString]) {
                model.clear()
                do { try await Task.sleep(for: .milliseconds(200)) } catch { return }
                await load(reset: true)
            }
        }
    }

    private func row(_ item: NativePostDestinations.Channel, archived: Bool = false, prefix: String = "catalog") -> some View {
        let checked = selection.channels.contains { $0.id == item.id }
        return Button { toggle(item) } label: {
            HStack {
                Text(item.name).foregroundStyle(.primary)
                if archived { Text("アーカイブ済み").font(.caption) }
                Spacer()
                Image(systemName: chooseChannel != nil ? "chevron.right" : checked ? "checkmark.circle.fill" : "circle")
            }
        }.disabled(archived && !checked).accessibilityLabel(item.label)
            .accessibilityIdentifier("native-post-" + prefix + ":" + item.id)
            .accessibilityAddTraits(checked ? .isSelected : [])
    }
    private func toggle(_ item: NativePostDestinations.Channel) {
        if let chooseChannel {
            chooseChannel(item)
        } else if renoteDefault != nil {
            // Changing the selection must never turn normal timeline delivery back on.
            selection = .init(includeDefault: false, channels: [item])
        } else if let index = selection.channels.firstIndex(where: { $0.id == item.id }) { selection.channels.remove(at: index) }
        else { selection.channels.append(item) }
    }
    private func load(reset: Bool, peerOnly: Bool = false) async {
        let source = NativeChannelCatalog(api: session.api, group: group), revision = session.revision
        if peerOnly { await model.loadPeer(query: query, reset: reset, api: source, accepts: { session.accepts(revision) }) }
        else { await model.load(query: query, reset: reset, includePeer: reset, api: source, accepts: { session.accepts(revision) }) }
    }
}
