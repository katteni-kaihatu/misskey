// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI
import ImageIO

struct NativeClientView: View {
    @StateObject private var session: NativeClientSession
    @StateObject private var preferences = NativeFeedPreferences(store: .current())
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL
    @State private var sheet: ClientSheet?
    @State private var selectedTab: ClientTab = .timeline
    @State private var showingFeedList = false
    @State private var timelineFeed: ClientFeedTab = .timeline(.local)
    @State private var timelineTopRequest: NativeTimelineScrollRequest?
    @State private var timelinePath: [ClientDestination] = []
    @State private var searchPath: [ClientDestination] = []
    @State private var notificationPath: [ClientDestination] = []
    @State private var profilePath: [ClientDestination] = []
    @State private var observedAccountID: String?
    init(origin: ServerOrigin) {
        _session = StateObject(wrappedValue: NativeClientSession(origin: origin))
    }

    var body: some View {
        lifecycleClient
            .overlay(alignment: .top) {
                if session.renoteReceipt != nil && session.message == nil {
                    Label("リノートしました", systemImage: "checkmark.circle.fill")
                        .font(.subheadline.bold()).padding(.horizontal, 16).padding(.vertical, 10)
                        .background(.regularMaterial, in: Capsule()).allowsHitTesting(false)
                        .accessibilityElement(children: .combine)
                        .accessibilityIdentifier("native-renote-success")
                }
            }
            .environment(\.nativeVisualMemory, session.visuals)
            .environment(\.nativeVisualGeneration, session.revision)
            .task(id: scenePhase) {
                if scenePhase == .active { await NativeTimeClock.shared.run() }
            }

    }

    private var lifecycleClient: some View {
        clientTabs
            .disabled(session.authenticating)
            .overlay { authenticationCover }
            .overlay(alignment: .bottom) { NativeDraftNotice(session: session).padding(.trailing, 76).padding(.bottom, 68) }
            .sheet(item: $sheet, onDismiss: session.finishDraft, content: sheetContent)
            .task { await session.restore() }
            .task(id: session.accountID) { preferences.activate(origin: session.origin, account: session.accountID) }
            .onChange(of: session.accountID) { id in
                // Initial restoration identifies the current session. Treating
                // it as an account switch can close the first composer just
                // after the user opens it on a cold launch.
                let changedKnownAccount = observedAccountID != nil || id == nil
                observedAccountID = id
                if changedKnownAccount {
                    timelinePath = []; searchPath = []; notificationPath = []; profilePath = []; sheet = nil
                    timelineFeed = .timeline(.local); timelineTopRequest = nil
                }
            }
            .onChange(of: scenePhase) { phase in
                Task { await session.scenePhaseChanged(phase) }
            }
            .nativeNotice($session.message)
    }

    private func selectTab(_ tab: ClientTab) {
        showingFeedList = false
        if tab == .timeline && selectedTab == .timeline {
            timelinePath = []
            timelineTopRequest = NativeTimelineScrollRequest(feedID: timelineFeed.id)
        }
        selectedTab = tab
    }

    @ViewBuilder private var clientTabs: some View {
        if #available(iOS 26.0, *) {
            TabView(selection: Binding(get: { selectedTab }, set: { selectTab($0) })) {
                Tab("タイムライン", systemImage: "house", value: ClientTab.timeline) {
                    timelineStack
                        .overlay(alignment: .bottomTrailing) {
                            if !showingFeedList { composeButton.padding(.bottom, 12) }
                        }
                }.accessibilityIdentifier("native-tab:タイムライン")
                Tab("検索", systemImage: "magnifyingglass", value: ClientTab.search) {
                    searchStack
                }.accessibilityIdentifier("native-tab:検索")
                Tab("通知", systemImage: "bell", value: ClientTab.notifications) {
                    notificationsStack
                }.accessibilityIdentifier("native-tab:通知")
                Tab("プロフィール", systemImage: "person.crop.circle", value: ClientTab.profile) {
                    profileStack
                }.accessibilityIdentifier("native-tab:プロフィール")
            }
            .tint(ClientStyle.accent)
        } else {
            TabView(selection: $selectedTab) {
                timelineStack.toolbar(.hidden, for: .tabBar).tag(ClientTab.timeline)
                searchStack.toolbar(.hidden, for: .tabBar).tag(ClientTab.search)
                notificationsStack.toolbar(.hidden, for: .tabBar).tag(ClientTab.notifications)
                profileStack.toolbar(.hidden, for: .tabBar).tag(ClientTab.profile)
            }
            .tint(ClientStyle.accent)
            .safeAreaInset(edge: .bottom, spacing: 0) {
                HStack(spacing: 0) {
                    clientTab(.timeline, title: "タイムライン", icon: "house", selectedIcon: "house.fill")
                    clientTab(.search, title: "検索", icon: "magnifyingglass", selectedIcon: "magnifyingglass")
                    clientTab(.notifications, title: "通知", icon: "bell", selectedIcon: "bell.fill")
                    clientTab(.profile, title: "プロフィール", icon: "person.crop.circle", selectedIcon: "person.crop.circle.fill")
                }.padding(.top, 4).background(.bar).overlay(alignment: .top) { Divider() }
            }
            .overlay(alignment: .bottomTrailing) {
                if selectedTab == .timeline && !showingFeedList { composeButton.padding(.bottom, 76) }
            }
        }
    }

    private var composeChannel: NativePostDestinations.Channel? {
        let path: [ClientDestination]
        switch selectedTab {
        case .timeline:
            if timelinePath.isEmpty { return timelineFeed.postChannel }
            path = timelinePath
        case .search: path = searchPath
        case .notifications: path = notificationPath
        case .profile: path = profilePath
        }
        if case .channel(let feed) = path.last { return feed.postChannel }
        return nil
    }

    private var composeButton: some View {
        Button {
            if session.signedIn { sheet = .compose(nil, nil, channel: composeChannel) } else { Task { await session.signIn() } }
        } label: {
            Image(systemName: "plus").font(.system(size: 28, weight: .medium))
                .foregroundStyle(.white).frame(width: 58, height: 58).background(ClientStyle.accent, in: Circle())
                .shadow(color: .black.opacity(0.18), radius: 7, y: 3)
        }.buttonStyle(.plain).padding(.trailing, 20)
            .accessibilityLabel("投稿を書く").accessibilityIdentifier("native-floating-compose")
            .disabled(session.authenticating || (session.signedIn && session.user == nil))
    }

    private var timelineStack: some View {
        NavigationStack(path: $timelinePath) {
            NativeTimelineView(session: session, preferences: preferences, kind: $timelineFeed, scrollRequest: $timelineTopRequest,
                               showingFeedList: $showingFeedList, isActive: selectedTab == .timeline, open: open)
                .navigationDestination(for: ClientDestination.self, destination: destination)
                .navigationTitle("ぐりすぺ")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { commonToolbar }
        }.id("timeline:" + (session.accountID ?? "anonymous"))
    }

    private var searchStack: some View {
        NavigationStack(path: $searchPath) {
            NativeNoteSearchView(session: session, open: open)
                .navigationDestination(for: ClientDestination.self, destination: destination)
                .navigationTitle("検索")
                .toolbar { commonToolbar }
        }.id("search:" + (session.accountID ?? "anonymous"))
    }

    private var notificationsStack: some View {
        NavigationStack(path: $notificationPath) {
            NativeNotificationsView(session: session, open: open)
                .navigationDestination(for: ClientDestination.self, destination: destination)
                .navigationTitle("通知")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { commonToolbar }
        }.id("notifications:" + (session.accountID ?? "anonymous"))
    }

    private var profileStack: some View {
        NavigationStack(path: $profilePath) {
            Group {
                if let id = session.accountID { NativeProfileView(userID: id, session: session, open: open) }
                else { VStack(spacing: 18) {
                    Image(systemName: "person.crop.circle").font(.system(size: 56)).foregroundStyle(.secondary)
                    Text("ぐりすぺへようこそ").font(.title2.bold())
                    Button("ログイン") { Task { await session.signIn() } }.buttonStyle(.borderedProminent)
                }.frame(maxWidth: .infinity, maxHeight: .infinity) }
            }
            .navigationDestination(for: ClientDestination.self, destination: destination)
            .toolbar { commonToolbar }
        }.id("profile:" + (session.accountID ?? "anonymous"))
    }

    private func clientTab(_ tab: ClientTab, title: String, icon: String, selectedIcon: String) -> some View {
        Button { selectTab(tab) } label: {
            Image(systemName: selectedTab == tab ? selectedIcon : icon)
                .font(.system(size: 23, weight: selectedTab == tab ? .semibold : .regular))
                .foregroundStyle(.primary).frame(maxWidth: .infinity, minHeight: 46).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityLabel(title).accessibilityAddTraits(selectedTab == tab ? .isSelected : [])
            .accessibilityIdentifier("native-tab:" + title)
    }

    @ViewBuilder private var authenticationCover: some View {
        if session.authenticating {
            ZStack {
                Color(uiColor: .systemBackground).ignoresSafeArea()
                ProgressView("ログインを確認中")
            }
        }
    }

    @ViewBuilder private func sheetContent(_ destination: ClientSheet) -> some View {
            NavigationStack {
                switch destination {
                case .compose(let reply, let renote, let channel): NativeComposerView(session: session, replyId: reply, renoteId: renote, initialChannel: channel, openHistory: {
                    if let id = session.accountID { sheet = .history(id) }
                })
                case .redraft(let note):
                    NativeComposerView(session: session, replyId: note.replyId, renoteId: note.renoteId,
                                       openHistory: { if let id = session.accountID { sheet = .history(id) } }, redraft: note)
                case .history(let id):
                    NativeProfileView(userID: id, session: session, open: { route in sheet = nil; open(route) })
                        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("閉じる") { sheet = nil } } }
                case .drive:
                    NativeDrivePicker(session: session, browsing: true, selected: { _ in })
                case .media(let file): NativeMediaView(file: file)
                }
            }
    }

    @ViewBuilder private func destination(_ target: ClientDestination) -> some View {
        switch target {
        case .channel(let feed):
            NativeChannelPage(session: session, feed: feed, open: open)
                .overlay(alignment: .bottomTrailing) {
                    if selectedTab != .timeline { composeButton.padding(.bottom, 12) }
                }
                .toolbar {
                    ToolbarItem(placement: .navigationBarTrailing) {
                        NativeChannelStar(tab: feed, preferences: preferences, session: session)
                    }
                }
                .navigationTitle(feed.title)
                .navigationBarTitleDisplayMode(.inline)
        case .saved: NativeSavedNotesView(session: session, open: open)
        case .profile(let id): NativeProfileView(userID: id, session: session, open: open)
        case .account(let username, let host): NativeAccountLookup(username: username, host: host, session: session, open: open)
        case .search(let query): NativeNoteSearchView(session: session, initialQuery: query, open: open).navigationTitle("検索")
        case .note(let id): NativeNoteDetail(id: id, session: session, open: open)
        case .people(let id, let kind): NativePeopleView(userID: id, kind: kind, session: session, open: open)
        }
    }

    @ToolbarContentBuilder private var commonToolbar: some ToolbarContent {
        ToolbarItem(placement: .navigationBarLeading) {
            Menu {
                if let user = session.user {
                    Text(user.handle)
                    Button("ノート一覧・お気に入り・クリップ") { push(.saved) }
                    Button("自分のプロフィール") { open(.profile(user.id)) }
                }
                if session.signedIn {
                    Button("ログインを更新・権限を追加") { Task { await session.signIn() } }.disabled(session.authenticating)
                    Button("別アカウントでログイン") { Task { await session.signIn() } }.disabled(session.authenticating)
                    Button("アプリからログアウト", role: .destructive) { Task { await session.signOut() } }
                } else {
                    Button("ログイン") { Task { await session.signIn() } }
                        .disabled(session.authenticating)
                }
                Divider()
                if session.signedIn { Button("ドライブ") { sheet = .drive } }
                Text(session.origin.authority)
            } label: {
                if let user = session.user { ClientAvatar(url: user.avatarUrl, size: 30) }
                else { Image(systemName: "person.crop.circle").foregroundStyle(.primary) }
            }
            .accessibilityLabel("アカウント")
        }
    }

    private func open(_ route: ClientRoute) {
        switch route {
        case .channel(let feed): push(.channel(feed))
        case .redraft(let note): if session.signedIn { sheet = .redraft(note) }
        case .profile(let id): push(.profile(id))
        case .people(let id, let kind): push(.people(id, kind))
        case .note(let id): push(.note(id))
        case .media(let file): sheet = .media(file)
        case .drive: sheet = .drive
        case .link(let url):
            guard MFMLinks.external(url.absoluteString) != nil else { return }
            if session.origin.contains(url) {
                let parts = url.path.split(separator: "/").map(String.init)
                if parts.count == 2, parts[0] == "notes" { push(.note(parts[1])) }
                else if parts.count == 2, parts[0] == "users" { push(.profile(parts[1])) }
                else if parts.count == 1, parts[0].hasPrefix("@") {
                    let account = parts[0].dropFirst().split(separator: "@", omittingEmptySubsequences: false)
                    if account.count == 1, !account[0].isEmpty { push(.account(String(account[0]), nil)) }
                    else if account.count == 2, !account[0].isEmpty, !account[1].isEmpty { push(.account(String(account[0]), String(account[1]))) }
                }
                else if parts.count == 2, parts[0] == "tags" { push(.search("#" + parts[1])) }
                else if parts == ["my", "drive"] { sheet = .drive }
                else { openURL(url) }
            } else { openURL(url) }
        case .reply(let id): if session.signedIn { sheet = .compose(id, nil) } else { Task { await session.signIn() } }
        case .renote(let id): if session.signedIn { sheet = .compose(nil, id) } else { Task { await session.signIn() } }
        }
    }

    private func push(_ target: ClientDestination) {
        switch selectedTab {
        case .timeline: timelinePath.append(target)
        case .search: searchPath.append(target)
        case .notifications: notificationPath.append(target)
        case .profile: profilePath.append(target)
        }
    }
}

private enum ClientSheet: Identifiable {
    case compose(String?, String?, channel: NativePostDestinations.Channel? = nil), redraft(ClientNote), history(String), drive, media(ClientFile)
    var id: String {
        switch self {
        case .compose(let reply, let renote, let channel): return "compose:" + (reply ?? "new") + ":" + (renote ?? "") + ":" + (channel?.id ?? "")
        case .redraft(let note): return "redraft:" + note.id
        case .history(let id): return "history:" + id
        case .drive: return "drive"
        case .media(let file): return "media:" + file.id
        }
    }
}
enum ClientRoute { case channel(ClientFeedTab), redraft(ClientNote), link(URL), reply(String), renote(String), profile(String), note(String), people(String, ClientPeopleKind), media(ClientFile), drive }
struct NativeTimelineScrollRequest: Equatable {
    let id = UUID()
    let feedID: String
}
private enum ClientDestination: Hashable { case channel(ClientFeedTab), saved, profile(String), note(String), people(String, ClientPeopleKind), account(String, String?), search(String) }
private enum ClientTab: Hashable { case timeline, search, notifications, profile }

// A pushed channel has its own scroll position and never changes saved feed tabs.
private struct NativeChannelPage: View {
    @ObservedObject var session: NativeClientSession
    let feed: ClientFeedTab
    let open: (ClientRoute) -> Void
    @StateObject private var model = NativeTimelineModel()
    @StateObject private var peerModel = NativePeerChannelModel()
    @State private var topRequest: NativeTimelineScrollRequest?

    var body: some View {
        if case .peerChannel(let origin, let id, let name) = feed {
            NativePeerChannelTimeline(session: session, channelID: id, peerOrigin: origin, channelName: name,
                                      open: navigate, isSelected: true, scrollRequest: topRequest, model: peerModel)
        } else {
            NativeTimelinePage(session: session, model: model, feed: feed, isSelected: true,
                               scrollRequest: topRequest, open: navigate)
        }
    }

    private func navigate(_ route: ClientRoute) {
        if case .channel(let target) = route, target.id == feed.id {
            topRequest = NativeTimelineScrollRequest(feedID: feed.id)
            return
        }
        open(route)
    }
}

private struct NativeTimelineView: View {
    @ObservedObject var session: NativeClientSession
    @ObservedObject var preferences: NativeFeedPreferences
    @Binding var kind: ClientFeedTab
    @Binding var scrollRequest: NativeTimelineScrollRequest?
    @Binding var showingFeedList: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let isActive: Bool
    let open: (ClientRoute) -> Void
    // Keep only the unfiltered lists while the timeline is active. Search results
    // belong to the individual presentation of the switcher.
    @State private var favorites = NativeChannelBrowserModel()
    @State private var servers = NativeChannelBrowserModel()
    private var tabs: [ClientFeedTab] { preferences.visible(signedIn: session.signedIn) }
    private var preloadKey: [String] {
        guard isActive, session.active, !session.signedIn || session.accountID != nil else { return [] }
        return [session.revision.uuidString, selection.wrappedValue] + tabs.map(\.id)
    }
    private var selection: Binding<String> {
        Binding(get: { tabs.contains { $0.id == kind.id } ? kind.id : tabs[0].id }, set: { id in
            if let tab = tabs.first(where: { $0.id == id }) { kind = tab }
        })
    }
    var body: some View {
        VStack(spacing: 0) {
            ClientFeedTabs(selection: selection, tabs: tabs, reselect: {
                scrollRequest = NativeTimelineScrollRequest(feedID: selection.wrappedValue)
            }, showList: { setFeedList(true) }, move: preferences.moveChannel)
            TabView(selection: selection) {
                ForEach(tabs) { feed in
                    Group {
                        if case .peerChannel(let origin, let id, let name) = feed {
                            NativePeerChannelTimeline(session: session, channelID: id, peerOrigin: origin, channelName: name, open: open,
                                                      isSelected: isActive && selection.wrappedValue == feed.id, scrollRequest: scrollRequest,
                                                      model: session.peerTimelineModel(feed.id))
                        } else {
                            NativeTimelinePage(session: session, model: session.timelineModel(feed.id), feed: feed, isSelected: isActive && selection.wrappedValue == feed.id,
                                               scrollRequest: scrollRequest, open: open)
                        }
                    }.tag(feed.id)
                }
            }.tabViewStyle(.page(indexDisplayMode: .never))
            // Authentication can insert the home tab before the initial page
            // finishes loading. Recreate the pager with the new session so
            // its selected page doesn't retain a cancelled anonymous task.
            .id([session.revision.uuidString] + tabs.map(\.id).sorted())
        }
        .allowsHitTesting(!showingFeedList)
        .accessibilityHidden(showingFeedList)
        .overlay(alignment: .top) {
            if showingFeedList {
                NativeFeedList(session: session, favorites: favorites, servers: servers, preferences: preferences, openingTabs: tabs, selected: selection.wrappedValue, choose: { tab in
                    setFeedList(false)
                    if tabs.contains(where: { $0.id == tab.id }) { selection.wrappedValue = tab.id }
                    else { open(.channel(tab)) }
                }, close: { setFeedList(false) })
                .transition(reduceMotion ? .opacity : .move(edge: .top).combined(with: .opacity))
            }
        }
        .task(id: tabs.map(\.id)) { session.retainTimelines(Set(tabs.map(\.id))) }
        .task(id: preloadKey) {
            guard !Task.isCancelled else { return }
            guard !preloadKey.isEmpty else { session.preloader.clear(); return }
            let generation = session.revision
            // Give the selected page priority and let rapid swipes settle.
            do { try await Task.sleep(for: .milliseconds(150)) } catch { return }
            guard !Task.isCancelled, session.accepts(generation) else { return }
            session.preloader.prepare(tabs: tabs, selected: selection.wrappedValue, api: session.api) { id in
                session.hasTimeline(id)
            }
        }
        .onDisappear { showingFeedList = false; session.preloader.clear() }
        .onChange(of: session.revision) { _ in
            showingFeedList = false
            favorites = NativeChannelBrowserModel()
            servers = NativeChannelBrowserModel()
        }
        .onChange(of: session.accountID) { _ in showingFeedList = false }
        .onChange(of: session.active) { active in if !active { showingFeedList = false } }
        .onChange(of: isActive) { if !$0 { showingFeedList = false } }
        .onChange(of: tabs) { updated in
            kind = updated.first { $0.id == kind.id } ?? updated[0]
        }
    }

    private func setFeedList(_ visible: Bool) {
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { showingFeedList = visible }
    }
}

private struct NativeTimelinePage: View {
    @ObservedObject var session: NativeClientSession
    @ObservedObject var model: NativeTimelineModel
    let feed: ClientFeedTab
    let isSelected: Bool
    let scrollRequest: NativeTimelineScrollRequest?
    let open: (ClientRoute) -> Void
    @State private var handledTopRequest: UUID?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ScrollViewReader { proxy in
        List {
            NativeTimelinePosition(generation: session.revision) { model.setAtTop($0) }
                .frame(height: 1).listRowInsets(EdgeInsets()).listRowSeparator(.hidden)
                .id("native-timeline-head").accessibilityHidden(true)
            if !session.signedIn {
                Button("ログインしてホームを読む") { Task { await session.signIn() } }
            }
            ForEach(model.notes.filter(session.showsInTimeline)) { note in
                NativeNoteRow(note: note, session: session, open: open)
                    .onAppear {
                        if isSelected && session.active {
                            session.visuals.prefetch(NativeVisualMemory.upcomingPreviews(after: note.id, in: model.notes))
                        }
                    }
            }
            if let error = model.error, model.retryResets || model.notes.isEmpty {
                ClientErrorRow(message: error) { Task { await load(reset: model.retryResets) } }
            }
            // Pull-to-refresh owns its spinner. Do not swap the pagination
            // footer for another spinner and change row height mid-gesture.
            if model.loading && model.notes.isEmpty {
                HStack { Spacer(); ProgressView(); Spacer() }
            }
            if model.initialized && !model.loading && model.error == nil && model.notes.isEmpty { Text("ノートはありません").foregroundStyle(.secondary) }
            if model.hasMore && !model.notes.isEmpty {
                NativeAutoLoadMore(cursor: session.revision.uuidString + feed.id + (model.notes.last?.id ?? ""),
                                   active: isSelected && session.active, loading: model.loading, failed: model.error != nil,
                                   failure: model.retryResets ? nil : model.error) {
                    await load(reset: false)
                }
            }
        }
        .listStyle(.plain)
        .environment(\.defaultMinListRowHeight, 1)
        .modifier(NativeTimelineAutoplay(active: isSelected && session.active))
        .accessibilityIdentifier("native-timeline")
        .overlay(alignment: .top) {
            if model.pendingCount > 0 {
                Button("\(model.pendingCount)件の新着") {
                    proxy.returnToTimelineHead("native-timeline-head", reduceMotion: reduceMotion)
                }.buttonStyle(.borderedProminent).clipShape(Capsule()).padding(.top, 8)
                    .accessibilityIdentifier("native-timeline-new-notes")
            }
        }
        .onChange(of: model.topRevision) { _ in
            if isSelected && model.atTop { proxy.scrollTo("native-timeline-head", anchor: .top) }
        }
        .task(id: (scrollRequest?.id.uuidString ?? "") + String(isSelected)) {
            guard isSelected, session.active, let request = scrollRequest,
                  request.feedID == feed.id, handledTopRequest != request.id else { return }
            handledTopRequest = request.id
            proxy.returnToTimelineHead("native-timeline-head", reduceMotion: reduceMotion)
        }
        .refreshable { await load(reset: true) }
        // UIKit can keep the adjacent page alive during a swipe. Hide its
        // accessibility tree until selected, including from VoiceOver.
        .accessibilityHidden(!isSelected)
        .task(id: session.revision.uuidString + feed.id + String(isSelected)) {
            guard isSelected, session.active, !Task.isCancelled else { return }
            let generation = session.revision
            model.activate(generation.uuidString + feed.id)
            if !model.initialized {
                await load(reset: true, preloader: session.preloader)
                // A rapid swipe back can overlap the cancelled load's defer.
                // Retry only a cancelled initial read, never an API failure.
                if !model.initialized, model.error == nil, !model.requiresSignIn, session.accepts(generation) {
                    do { try await Task.sleep(for: .milliseconds(150)) } catch { return }
                    guard !Task.isCancelled, isSelected, session.accepts(generation) else { return }
                    if !model.initialized && model.error == nil { await load(reset: true) }
                }
            }
            guard !Task.isCancelled, isSelected, session.accepts(generation) else { return }
            await model.listen(feed: feed, api: session.api, local: session.origin, accepts: { session.accepts(generation) && isSelected })
            if model.requiresSignIn && session.accepts(generation) { await session.signOut() }
        }
        .onReceive(session.$postedNote) { note in
            if let note, let owner = session.accountID, session.active {
                model.receivePosted(note, feed: feed, owner: owner, local: session.origin)
            }
        }
        .onDisappear { model.stopLive() }
        .onChange(of: isSelected) { selected in if !selected { model.stopLive() } }
        }
    }

    private func load(reset: Bool, preloader: NativeFeedPreloader? = nil) async {
        let generation = session.revision
        // refreshable can retain the action created while this pager's
        // adjacent tab was inactive. Gate automatic pagination in its footer,
        // not with a captured selection value in this shared refresh action.
        await model.load(feed: feed, reset: reset, api: session.api, preloader: preloader, accepts: { session.accepts(generation) })
        if model.requiresSignIn, session.accepts(generation) {
            await session.signOut()
            session.message = "ログインの有効期限が切れました。もう一度ログインしてください。"
        }
    }
}


struct NativeNoteBody: View {
    let note: ClientNote
    @ObservedObject var session: NativeClientSession
    let open: (ClientRoute) -> Void
    let openDetail: (() -> Void)?
    var linkedQuoteWeb: (() -> Void)?
    @State private var expanded = false
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let cw = note.cw {
                Text(cw).font(.subheadline)
                Button(expanded ? "閉じる" : "内容を表示") { expanded.toggle() }.font(.caption)
            }
            if note.cw == nil || expanded {
                if let text = note.text, !text.isEmpty {
                    NativeMFMText(text: text, origin: session.origin, authorHost: note.user.host, emojis: note.emojis ?? [:],
                                  linkPreviews: session.visuals.linkPreviews, openDetail: openDetail, openLink: { open(.link($0)) })
                }
                if let files = note.files, !files.isEmpty {
                    NativeNoteAttachments(files: files) { file in
                        if file.isVideo, let url = clientImageURL(file.url) { open(.link(url)) }
                        else { open(.media(file)) }
                    }
                }
                if let poll = note.poll {
                    NativePollView(noteID: note.id, poll: poll, session: session)
                }
                if note.renote == nil, let value = note.gridspaceQuote, let linkedQuoteWeb {
                    NativeGridspaceQuotePreview(value: value, session: session, open: open, web: linkedQuoteWeb)
                        .accessibilityIdentifier("native-note-linked-quote:" + note.id)
                }
            }
        }.onChange(of: note.cw) { _ in expanded = false }
    }
}

private struct NativeNoteAttachments: View {
    let files: [ClientFile]
    let open: (ClientFile) -> Void

    var body: some View {
        if files.filter({ $0.type.hasPrefix("image/") || $0.isVideo }).count >= 2 {
            GeometryReader { bounds in
                // Leave the next attachment visible, including in narrow quoted notes.
                let width = min(360, bounds.size.width * 0.87)
                if #available(iOS 17.0, *) {
                    ScrollView(.horizontal, showsIndicators: false) {
                        strip(width: width).scrollTargetLayout()
                    }.scrollTargetBehavior(.viewAligned)
                } else {
                    ScrollView(.horizontal, showsIndicators: false) { strip(width: width) }
                }
            }.frame(height: NativeFilePreview.imageHeight)
        } else {
            ForEach(files) { file in NativeFilePreview(file: file) { open(file) } }
        }
    }

    private func strip(width: CGFloat) -> some View {
        LazyHStack(spacing: 8) {
            ForEach(Array(files.enumerated()), id: \.element.id) { index, file in
                NativeFilePreview(file: file) { open(file) }
                    .frame(width: width, height: NativeFilePreview.imageHeight)
                    .background(Color(uiColor: .secondarySystemBackground), in: RoundedRectangle(cornerRadius: 12))
                    .overlay(alignment: .topTrailing) {
                        Text("\(index + 1)/\(files.count)")
                            .font(.caption.bold().monospacedDigit()).foregroundStyle(.white)
                            .padding(.horizontal, 8).padding(.vertical, 4)
                            .background(.black.opacity(0.65), in: Capsule()).padding(8)
                            .allowsHitTesting(false).accessibilityHidden(true)
                    }
                    .accessibilityValue("添付\(files.count)件中\(index + 1)件目")
            }
        }
    }
}

struct NativeFilePreview: View {
    static let imageHeight: CGFloat = 240
    let file: ClientFile
    let open: () -> Void
    @State private var revealed = false
    var body: some View {
        if file.isSensitive && !revealed {
            Button { revealed = true } label: { Label("センシティブな添付を表示", systemImage: "eye.slash") }
                .frame(maxWidth: .infinity).frame(height: file.type.hasPrefix("image/") || file.isVideo ? Self.imageHeight : 60)
        } else if file.isVideo, let url = clientImageURL(file.url) {
            NativeInlineVideo(source: .remote(url), label: file.name, poster: clientImageURL(file.thumbnailUrl), fallback: open)
                .frame(height: Self.imageHeight).id(url)
        } else if file.type.hasPrefix("image/"), let url = clientImageURL(file.thumbnailUrl ?? file.url) {
            Button(action: open) {
                NativeRemoteImage(url: url, fill: false)
                    .frame(maxWidth: .infinity).frame(height: Self.imageHeight)
                    .background(Color(uiColor: .secondarySystemBackground)).clipShape(RoundedRectangle(cornerRadius: 12))
            }.buttonStyle(.plain).accessibilityLabel(file.name)
                .accessibilityIdentifier("native-file-preview:" + file.id)
        } else {
            Button(action: open) { Label(file.name, systemImage: file.type.hasPrefix("video/") ? "play.rectangle" : "doc") }
        }
    }
}

func clientImageURL(_ value: String?) -> URL? {
    guard let value, let url = URL(string: value), url.scheme == "https", url.user == nil, url.password == nil else { return nil }
    return url
}

struct ClientAvatar: View {
    let url: String?
    var size: CGFloat = 40
    var body: some View {
        NativeRemoteImage(url: clientImageURL(url), fill: true, placeholder: "person.fill", cacheArtwork: true)
            .font(.system(size: size * 0.5))
            .frame(width: size, height: size).clipShape(Circle()).accessibilityHidden(true)
    }
}

/// Public artwork opts into the bounded cache; note media stays transient.
struct NativeRemoteImage: View {
    let url: URL?
    let fill: Bool
    var placeholder: String = "photo"
    var cacheArtwork = false
    var pixelLimit: Int? = nil
    @Environment(\.nativeVisualMemory) private var visuals
    @Environment(\.nativeVisualGeneration) private var generation
    @State private var image: UIImage?
    @State private var loadedKey: String?
    private var pixels: Int { pixelLimit ?? (fill ? 160 : 1200) }
    private var memory: NativeVisualMemory? { cacheArtwork ? .artwork : visuals }
    private var key: String { (cacheArtwork ? "public" : generation.uuidString) + "/\(pixels)/" + (url?.absoluteString ?? "") }
    private var displayed: UIImage? { (loadedKey == key ? image : nil) ?? url.flatMap { memory?.cached($0, pixels: pixels) } }
    var body: some View {
        ZStack {
            if let image = displayed {
                if fill { Image(uiImage: image).resizable().scaledToFill() }
                else { Image(uiImage: image).resizable().scaledToFit() }
            } else {
                Image(systemName: placeholder).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, minHeight: fill ? nil : 100, maxHeight: .infinity).background(.quaternary)
            }
        }.task(id: key) {
            let activeKey = key
            guard let url else { return }
            let value: UIImage?
            if let memory { value = await memory.image(url, pixels: pixels, artwork: cacheArtwork) }
            else { value = await NativeImageLoader.image(url, pixels: pixels, maximumBytes: 8 * 1024 * 1024, cached: cacheArtwork) }
            guard !Task.isCancelled else { return }
            image = value; loadedKey = activeKey
        }
        .onDisappear { image = nil; loadedKey = nil } // The bounded cache supplies the first returning frame.
    }
}

private typealias NativeNoteDetail = NativeThreadDetail

struct ClientErrorRow: View {
    let message: String
    let retry: () -> Void
    var body: some View { VStack(alignment: .leading, spacing: 8) { Text(message).foregroundStyle(.secondary); Button("再試行", action: retry) }.padding(.vertical, 8) }
}
