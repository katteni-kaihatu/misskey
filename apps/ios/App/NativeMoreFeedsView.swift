// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI

enum NativeMoreFeed: Identifiable, Sendable {
    enum Group: String, CaseIterable, Sendable {
        case relay = "ぶいみみ", list = "リスト", antenna = "アンテナ"
    }
    struct Reference: Decodable, Sendable {
        let id: String
        let name: String
        let isActive: Bool?
    }
    case relay, social, list(Reference), antenna(Reference)

    var group: Group {
        switch self {
        case .relay, .social: return .relay
        case .list: return .list
        case .antenna: return .antenna
        }
    }
    var endpoint: String {
        switch self {
        case .relay: return "notes/vmimi-relay-timeline"
        case .social: return "notes/vmimi-relay-hybrid-timeline"
        case .list: return "notes/user-list-timeline"
        case .antenna: return "antennas/notes"
        }
    }
    var id: String {
        switch self {
        case .relay, .social: return endpoint
        case .list(let ref), .antenna(let ref): return endpoint + ":" + ref.id
        }
    }
    var title: String {
        switch self {
        case .relay: return "ぶいみみリレー"
        case .social: return "ぶいみみソーシャル"
        case .list(let ref), .antenna(let ref): return ref.name
        }
    }
    var symbol: String {
        switch self {
        case .relay: return "globe.asia.australia"
        case .social: return "person.2"
        case .list: return "list.bullet"
        case .antenna: return "antenna.radiowaves.left.and.right"
        }
    }

    // The fork's relay-social endpoint includes followed channels. Ordinary
    // lists exclude channel-only roots, while antennas allow legacy channels.
    func includes(_ note: ClientNote, local: ServerOrigin) -> Bool {
        guard note.isHidden != true, note.multiNoteKind != "conversation-reply" else { return false }
        let singleChannel = note.channelId != nil || note.channel != nil
        let ordinary = note.includeDefault ?? !singleChannel
        switch self {
        case .relay: return ordinary && note.visibility == "public"
        case .social:
            if ordinary || singleChannel { return true }
            return note.channelPlacements?.contains {
                $0.state == "active" && (try? ServerOrigin($0.origin)) == local
            } == true
        case .list: return ordinary
        case .antenna: return ordinary || (note.multiNoteKind == nil && singleChannel)
        }
    }
}

struct NativeMoreFeedFilter: Hashable, Sendable {
    enum Content: Hashable, Sendable { case standard, withReplies, filesOnly }
    var content: Content = .standard
    var withRenotes = true
    var withLocalOnly = true
}

struct NativeMoreFeedCatalog: Sendable {
    var feeds: [NativeMoreFeed] = []
    var failed: [NativeMoreFeed.Group] = []
}

extension NativeAPI {
    private func relayAvailable(signedIn: Bool) async throws -> Bool {
        struct Settings: Decodable {
            struct Policies: Decodable { let vrtlAvailable: Bool? }
            struct Features: Decodable { let vmimiRelayTimeline: Bool? }
            let policies: Policies?
            let features: Features?
        }
        if signedIn {
            // The account policy can differ from the instance default.
            let user: Settings = try await request("i", [:], requiresAccount: true)
            return user.policies?.vrtlAvailable == true
        }
        let meta: Settings = try await request("meta", ["detail": true], useToken: false)
        return (meta.policies?.vrtlAvailable ?? meta.features?.vmimiRelayTimeline) == true
    }

    func moreFeeds(signedIn: Bool) async throws -> NativeMoreFeedCatalog {
        let paths: [String] = try await request("endpoints", [:], useToken: false)
        let available = Set(paths)
        var catalog = NativeMoreFeedCatalog()
        for group in NativeMoreFeed.Group.allCases {
            try Task.checkCancellation()
            do {
                if group == .relay {
                    let relays: [NativeMoreFeed] = signedIn ? [.relay, .social] : [.relay]
                    let supported = relays.filter { available.contains($0.endpoint) }
                    if !supported.isEmpty, try await relayAvailable(signedIn: signedIn) {
                        catalog.feeds.append(contentsOf: supported)
                    }
                } else if signedIn {
                    let list = group == .list
                    let endpoint = list ? "users/lists/list" : "antennas/list"
                    guard available.contains(endpoint),
                          available.contains(list ? "notes/user-list-timeline" : "antennas/notes") else { continue }
                    let entries: [NativeMoreFeed.Reference] = try await request(endpoint, [:], requiresAccount: true)
                    var seen = Set<String>()
                    for item in entries {
                        guard ClientFeedTab.validChannelID(item.id), seen.insert(item.id).inserted else { continue }
                        // antennas/notes reactivates a stopped antenna as a side effect.
                        if list { catalog.feeds.append(.list(item)) }
                        else if item.isActive != false { catalog.feeds.append(.antenna(item)) }
                    }
                }
            } catch ClientAPIError.rejected(401, let code) {
                throw ClientAPIError.rejected(status: 401, code: code)
            } catch {
                try Task.checkCancellation()
                catalog.failed.append(group)
            }
        }
        return catalog
    }

    func moreFeedNotes(_ feed: NativeMoreFeed, filter: NativeMoreFeedFilter, until: String?) async throws
        -> (notes: [ClientNote], cursor: String?) {
        var body: [String: Any] = ["limit": 30]
        if let until {
            guard ClientFeedTab.validChannelID(until) else { throw ClientAPIError.invalidResponse }
            body["untilId"] = until
        }
        let requiresAccount: Bool
        switch feed {
        case .relay: requiresAccount = false
        case .social: requiresAccount = true
        case .list(let list):
            guard ClientFeedTab.validChannelID(list.id) else { throw ClientAPIError.invalidResponse }
            requiresAccount = true
            body["listId"] = list.id
        case .antenna(let antenna):
            guard ClientFeedTab.validChannelID(antenna.id), antenna.isActive != false else { throw ClientAPIError.invalidResponse }
            requiresAccount = true
            body["antennaId"] = antenna.id
        }
        if feed.group != .antenna {
            body["withRenotes"] = filter.withRenotes
            body["withFiles"] = filter.content == .filesOnly
            body["allowPartial"] = true
        }
        if feed.group == .relay {
            body["withLocalOnly"] = filter.withLocalOnly
            body["withReplies"] = filter.content == .withReplies
        }
        let raw: [ClientNote] = try await request(feed.endpoint, body, requiresAccount: requiresAccount)
        guard raw.count <= 30, raw.allSatisfy({ ClientFeedTab.validChannelID($0.id) }) else {
            throw ClientAPIError.invalidResponse
        }
        let visible = raw.filter { feed.includes($0, local: origin) }
        // Fanout/visibility filtering can return a short page with older rows still available.
        let cursor = raw.last?.id
        return (try await prepareLiveNotes(visible), cursor != until ? cursor : nil)
    }
}

struct NativeMoreFeedsView: View {
    @ObservedObject var session: NativeClientSession
    let open: (ClientRoute) -> Void

    var body: some View {
        NativeMoreFeedDirectory(session: session, open: open)
            .id(session.revision)
            .navigationTitle("その他のタイムライン")
            .navigationBarTitleDisplayMode(.inline)
    }
}

private struct NativeMoreFeedDirectory: View {
    @ObservedObject var session: NativeClientSession
    let open: (ClientRoute) -> Void
    @StateObject private var request = NativeNoteRequest()
    @State private var catalog: NativeMoreFeedCatalog?

    var body: some View {
        List {
            if let catalog, session.active {
                ForEach(NativeMoreFeed.Group.allCases, id: \.self) { group in
                    let feeds = catalog.feeds.filter { $0.group == group }
                    if !feeds.isEmpty {
                        Section(group.rawValue) {
                            ForEach(feeds) { feed in
                                NavigationLink {
                                    NativeMoreFeedTimeline(feed: feed, session: session, open: open)
                                } label: { Label(feed.title, systemImage: feed.symbol) }
                                .accessibilityIdentifier("native-more-feed:" + feed.id)
                            }
                        }
                    }
                }
                if !catalog.failed.isEmpty {
                    let names = catalog.failed.map(\.rawValue).joined(separator: "、")
                    ClientErrorRow(message: names + "を取得できませんでした。") { Task { await load() } }
                } else if catalog.feeds.isEmpty {
                    Text("利用できるタイムラインはありません。").foregroundStyle(.secondary)
                }
            }
            if request.busy { ProgressView("利用できるタイムラインを確認中") }
            if let error = request.error { ClientErrorRow(message: error) { Task { await load() } } }
            if !session.signedIn { Button("ログインしてリスト・アンテナを見る") { Task { await session.signIn() } } }
        }
        .task { if catalog == nil { await load() } }
        .refreshable { await load() }
    }

    private func load() async {
        let signedIn = session.signedIn
        catalog = await request.perform(session) { try await $0.moreFeeds(signedIn: signedIn) }
    }
}

private struct NativeMoreFeedTimeline: View {
    let feed: NativeMoreFeed
    @ObservedObject var session: NativeClientSession
    let open: (ClientRoute) -> Void
    @State private var filter = NativeMoreFeedFilter()

    var body: some View {
        NativeMoreFeedPage(feed: feed, filter: filter, session: session, open: open)
            .id(filter)
            .navigationTitle(feed.title).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if feed.group != .antenna {
                    ToolbarItem(placement: .primaryAction) {
                        Menu {
                            Picker("表示するノート", selection: $filter.content) {
                                Text("標準").tag(NativeMoreFeedFilter.Content.standard)
                                if feed.group == .relay {
                                    Text("返信を含む").tag(NativeMoreFeedFilter.Content.withReplies)
                                }
                                Text("ファイル付きのみ").tag(NativeMoreFeedFilter.Content.filesOnly)
                            }
                            Toggle("リノートを含む", isOn: $filter.withRenotes)
                            if feed.group == .relay {
                                Toggle("ローカルのみの投稿を含む", isOn: $filter.withLocalOnly)
                            }
                        } label: { Label("表示設定", systemImage: "line.3.horizontal.decrease.circle") }
                    }
                }
            }
    }
}

private struct NativeMoreFeedPage: View {
    let feed: NativeMoreFeed
    let filter: NativeMoreFeedFilter
    @ObservedObject var session: NativeClientSession
    let open: (ClientRoute) -> Void
    @StateObject private var request = NativeNoteRequest()
    @State private var notes: [ClientNote] = []
    @State private var cursors: Set<String> = []
    @State private var cursor: String?
    @State private var loaded = false
    @State private var generation: UUID?

    var body: some View {
        List {
            if session.active, generation == session.revision {
                ForEach(notes) { note in NativeNoteRow(note: note, session: session, open: open) }
            }
            if let error = request.error {
                ClientErrorRow(message: error) { Task { await load(reset: !loaded) } }
            } else if request.busy || !loaded {
                ProgressView()
            } else if cursor != nil {
                Button("もっと見る") { Task { await load(reset: false) } }
                    .accessibilityIdentifier("native-more-feed-next")
            } else if notes.isEmpty {
                Text("ノートはありません").foregroundStyle(.secondary)
            }
        }
        .listStyle(.plain)
        .task { if !loaded { await load(reset: true) } }
        .refreshable { await load(reset: true) }
    }

    private func load(reset: Bool) async {
        guard !request.busy else { return }
        let until = reset ? nil : cursor
        if !reset, until == nil { return }
        if let page = await request.perform(session, { try await $0.moreFeedNotes(feed, filter: filter, until: until) }) {
            if reset { cursors.removeAll() }
            notes = appendClientNotes(page.notes, to: reset ? [] : notes)
            if let next = page.cursor, cursors.insert(next).inserted { cursor = next }
            else { cursor = nil }
            generation = session.revision
            loaded = true
        } else if request.error != nil {
            notes = []; cursors.removeAll(); cursor = nil; loaded = false
        }
    }
}
