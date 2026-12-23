// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI

/// Expand the saved tabs in place without replacing the underlying pager.
struct NativeFeedList: View {
    @ObservedObject var session: NativeClientSession
    @ObservedObject var favorites: NativeChannelBrowserModel
    @ObservedObject var servers: NativeChannelBrowserModel
    let preferences: NativeFeedPreferences
    // Preserve row positions while multiple stars are changed in one presentation.
    @State var openingTabs: [ClientFeedTab]
    let selected: String
    let choose: (ClientFeedTab) -> Void
    let close: () -> Void
    @State private var query = ""
    @State private var contentHeight: CGFloat?

    @StateObject private var results = NativeChannelBrowserModel()
    private var directory: NativeChannelBrowserModel { term.isEmpty ? servers : results }
    @State private var localExpanded = false
    @State private var peerExpanded = false
    @State private var loadedQuery: String?

    private var term: String {
        query.split(whereSeparator: \.isWhitespace)
            .map { $0.trimmingCharacters(in: CharacterSet(charactersIn: "#＃")) }
            .filter { !$0.isEmpty }.joined(separator: " ")
    }

    private struct Groups {
        var favorites: [ClientFeedTab] = []
        var timelines: [ClientFeedTab] = []
        var local: [ClientFeedTab] = []
        var peer: [ClientFeedTab] = []
        var all: [ClientFeedTab] { favorites + timelines + local + peer }
    }

    private var groups: Groups {
        let words = term.split(separator: " ").map(String.init)
        var seen = Set<String>()
        var result = Groups()
        func add(_ tab: ClientFeedTab, to list: inout [ClientFeedTab], filtered: Bool = true) {
            guard !filtered || words.allSatisfy({ tab.title.localizedStandardContains($0) }),
                  seen.insert(tab.id).inserted else { return }
            list.append(tab)
        }
        for channel in favorites.channels where ClientFeedTab.validChannelID(channel.id) {
            add(.channel(id: channel.id, name: channel.name), to: &result.favorites)
        }
        for choice in favorites.peerChannels { add(choice.tab, to: &result.favorites) }
        // Registered tabs stay available offline and appear first on each server.
        for tab in openingTabs {
            switch tab {
            case .timeline: add(tab, to: &result.timelines)
            case .channel: add(tab, to: &result.local)
            case .peerChannel: add(tab, to: &result.peer)
            }
        }
        if term.isEmpty || loadedQuery == term {
            for channel in directory.channels where channel.isArchived != true {
                add(.channel(id: channel.id, name: channel.name), to: &result.local, filtered: false)
            }
            for choice in directory.peerChannels where choice.channel.isArchived != true {
                add(choice.tab, to: &result.peer, filtered: false)
            }
        }
        return result
    }

    var body: some View {
        ZStack(alignment: .top) {
            Color.black.opacity(0.3).onTapGesture(perform: close).accessibilityHidden(true)
            VStack(spacing: 0) {
                let values = groups
                search
                Divider()
                ScrollViewReader { proxy in
                    ScrollView {
                        VStack(spacing: 2) {
                            Color.clear.frame(height: 0).id("start")
                            sections(values)
                        }
                        .padding(8)
                        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { contentHeight = $0 }
                    }
                    .frame(maxHeight: contentHeight)
                    .scrollDismissesKeyboard(.immediately)
                    .onAppear { if !session.signedIn { proxy.scrollTo(selected, anchor: .center) } }
                    .onChange(of: query) { _ in proxy.scrollTo("start", anchor: .top) }
                }
                if session.signedIn && !values.timelines.isEmpty {
                    Divider()
                    HStack(spacing: 2) {
                        ForEach(values.timelines) { tab in
                            Button { choose(tab) } label: {
                                VStack(spacing: 3) {
                                    Image(systemName: symbol(tab))
                                    Text(verbatim: tab.title).font(.caption)
                                }
                                .frame(maxWidth: .infinity, minHeight: 48)
                                .contentShape(Rectangle())
                            }
                            .foregroundStyle(selected == tab.id ? ClientStyle.accent : Color.secondary)
                            .accessibilityAddTraits(selected == tab.id ? .isSelected : [])
                            .accessibilityIdentifier("native-feed-list-row:" + tab.id)
                        }
                    }.padding(.vertical, 4)
                }
            }
            .background(.regularMaterial)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .shadow(color: .black.opacity(0.16), radius: 12, y: 6)
            .padding(.horizontal, 8).padding(.top, 4).padding(.bottom, 12)
        }
        .accessibilityAction(.escape, close)
        .task(id: session.revision) {
            guard session.signedIn, !favorites.recentlyLoaded else { return }
            await loadFavorites()
        }
        .task(id: term) {
            let value = term
            localExpanded = false
            peerExpanded = false
            if !value.isEmpty {
                do { try await Task.sleep(for: .milliseconds(300)) } catch { return }
            }
            guard !Task.isCancelled else { return }
            loadedQuery = value
            if !value.isEmpty || !servers.recentlyLoaded { await loadDirectory(reset: true) }
        }
    }

    @ViewBuilder private func sections(_ values: Groups) -> some View {
        if !values.favorites.isEmpty {
            heading("お気に入り", icon: "bookmark.fill")
            ForEach(values.favorites) { tab in row(tab, showServer: true).id(tab.id) }
        }
        if favorites.peerHasMore && !favorites.peerLoading {
            more("お気に入りをもっと見る") { await loadFavorites(peerOnly: true) }
        }
        if favorites.peerNeedsLogin || directory.peerNeedsLogin {
            Button("連携先を見るにはログインを更新") { Task { await session.signIn() } }
                .frame(minHeight: 44).accessibilityIdentifier("native-peer-channel-login")
        }
        if favorites.error != nil || (favorites.peerError != nil && !favorites.peerNeedsLogin) {
            more("お気に入りを再読み込み") { await loadFavorites() }
        }
        if !session.signedIn && !values.timelines.isEmpty {
            heading("タイムライン", icon: "rectangle.stack")
            ForEach(values.timelines) { tab in row(tab).id(tab.id) }
        }
        server(values.local, peer: false)
        server(values.peer, peer: true)
        if directory.loading || directory.peerLoading || favorites.loading || favorites.peerLoading || loadedQuery != term {
            ProgressView().padding(10)
        } else if values.all.isEmpty && directory.error == nil && directory.peerError == nil {
            Text("一致するチャンネルがありません").foregroundStyle(.secondary)
                .frame(maxWidth: .infinity).padding(.vertical, 28)
        }
    }

    @ViewBuilder private func server(_ choices: [ClientFeedTab], peer: Bool) -> some View {
        let error = peer ? (directory.peerNeedsLogin ? nil : directory.peerError) : directory.error
        let hasMore = peer ? directory.peerHasMore : directory.hasMore
        let expanded = peer ? peerExpanded : localExpanded
        let registered = choices.prefix { choice in openingTabs.contains { $0.id == choice.id } }.count
        let limit = expanded || !term.isEmpty ? choices.count : max(registered, 5)
        if !choices.isEmpty || error != nil || hasMore {
            heading(serverName(choices, peer: peer), icon: peer ? "link" : "server.rack")
            ForEach(choices.prefix(limit)) { tab in row(tab).id(tab.id) }
            if choices.count > limit {
                Button("もっと見る") {
                    if peer { peerExpanded = true } else { localExpanded = true }
                }.buttonStyle(.borderless).frame(minHeight: 44)
            } else if error != nil || hasMore {
                more(error == nil ? "さらに読み込む" : "再読み込み") {
                    await loadDirectory(reset: error != nil, peerOnly: peer)
                }
            }
        }
    }

    private func serverName(_ choices: [ClientFeedTab], peer: Bool) -> String {
        if !peer { return session.origin.host == "misskey.grid-space.io" ? "ぐりすぺ" : session.origin.authority }
        guard case .peerChannel(let raw, _, _) = choices.first, let origin = try? ServerOrigin(raw) else { return "連携先" }
        return origin.host == "misskey.resonite.love" ? "れぞらぶ" : origin.authority
    }

    private func heading(_ title: String, icon: String) -> some View {
        Label(title, systemImage: icon)
            .font(.subheadline.weight(.semibold)).foregroundStyle(icon == "bookmark.fill" ? Color.orange : Color.secondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 12).padding(.top, 10).padding(.bottom, 4)
    }

    private func more(_ title: String, action: @escaping @MainActor () async -> Void) -> some View {
        Button(title) { Task { await action() } }.buttonStyle(.borderless).frame(minHeight: 44)
    }

    private func loadFavorites(peerOnly: Bool = false) async {
        let generation = session.revision
        let api = NativeChannelCatalog(api: session.api, group: .favorite)
        if peerOnly {
            await favorites.loadPeer(query: "", reset: false, api: api, accepts: { session.accepts(generation) })
        } else {
            await favorites.load(query: "", reset: true, includePeer: true, api: api, accepts: { session.accepts(generation) })
        }
    }

    private func loadDirectory(reset: Bool, peerOnly: Bool = false) async {
        let generation = session.revision
        let value = term
        if peerOnly {
            await directory.loadPeer(query: value, reset: reset, api: session.api, accepts: { session.accepts(generation) && term == value })
        } else {
            await directory.load(query: value, reset: reset, includePeer: reset && session.signedIn,
                                 api: session.api, accepts: { session.accepts(generation) && term == value })
        }
    }

    private var search: some View {
        HStack(spacing: 4) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                TextField("タブ・チャンネルを検索", text: $query)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .submitLabel(.search)
                    .onSubmit { if groups.all.count == 1, let tab = groups.all.first { choose(tab) } }
                    .accessibilityIdentifier("native-feed-list-search")
                if !query.isEmpty {
                    Button { query = "" } label: {
                        Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
                    }.accessibilityLabel("検索をクリア")
                }
            }
            .padding(.horizontal, 12).frame(minHeight: 40)
            .background(.quaternary, in: Capsule())
            Button(action: close) {
                Image(systemName: "chevron.up").font(.body.weight(.semibold))
                    .frame(width: 44, height: 44).contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityLabel("タブ一覧を閉じる")
                .accessibilityIdentifier("native-feed-list-close")
        }
        .padding(.leading, 12).padding(.trailing, 4).padding(.vertical, 6)
        .contentShape(Rectangle())
        .simultaneousGesture(DragGesture().onEnded { drag in
            let delta = drag.translation
            if -delta.height > max(30, abs(delta.width)) { close() }
        })
    }

    private func row(_ tab: ClientFeedTab, showServer: Bool = false) -> some View {
        let current = selected == tab.id
        return HStack(spacing: 0) {
            Button { choose(tab) } label: {
                HStack(spacing: 12) {
                    Image(systemName: symbol(tab)).frame(width: 24)
                        .foregroundStyle(current ? ClientStyle.accent : Color.secondary)
                    VStack(alignment: .leading, spacing: 2) {
                        if case .peerChannel(let origin, _, let name) = tab {
                            Text(verbatim: name)
                            if showServer {
                                Text(verbatim: (try? ServerOrigin(origin).authority) ?? origin)
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                        } else {
                            Text(verbatim: tab.title)
                        }
                    }
                    .font(.body.weight(current ? .semibold : .regular)).multilineTextAlignment(.leading)
                    Spacer(minLength: 0)
                    if current { Image(systemName: "checkmark").font(.body.bold()).foregroundStyle(ClientStyle.accent) }
                }
                .padding(.horizontal, 12).padding(.vertical, 8).frame(maxWidth: .infinity, minHeight: 46)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain).accessibilityLabel(tab.title)
            .accessibilityAddTraits(current ? .isSelected : [])
            .accessibilityIdentifier("native-feed-list-row:" + tab.id)
            if tab.isChannel {
                NativeChannelStar(tab: tab, preferences: preferences, session: session)
            }
        }
        .background(current ? ClientStyle.accent.opacity(0.14) : .clear, in: RoundedRectangle(cornerRadius: 12))
    }

    private func symbol(_ tab: ClientFeedTab) -> String {
        switch tab {
        case .timeline(.home): "house"
        case .timeline(.local): "person.2"
        case .timeline(.global): "globe"
        case .channel: "number"
        case .peerChannel: "link"
        }
    }
}
