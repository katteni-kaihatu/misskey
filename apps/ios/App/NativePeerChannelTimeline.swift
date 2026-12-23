// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI

extension ClientPeerChannelNote {
    // Both servers allocate IDs independently. Never reuse a row (or its action
    // state) across origins, even when both notes share the same bare ID.
    var channelRowID: String {
        guard let server = try? ServerOrigin(origin) else { return origin + "/notes/" + id }
        return server.url.appendingPathComponent("notes").appendingPathComponent(id).absoluteString
    }

    func isLocalPlacement(in channelID: String, on peer: ServerOrigin, local: ServerOrigin) -> Bool {
        guard peer != local, isDedicated(on: local), channelPlacementsUnavailable != true else { return false }
        return channelPlacements?.contains {
            $0.state == "active" && $0.channelId == channelID && (try? ServerOrigin($0.origin)) == peer &&
                $0.canonicalUri == uri
        } == true
    }
}

protocol NativePeerChannelAPI: Sendable {
    func peerChannelNotes(_ id: String, expectedOrigin: String, cursor: String?, validating: [String]?) async throws -> ClientPeerChannelNotePage
}

@MainActor
final class NativePeerChannelModel: ObservableObject {
    @Published private(set) var notes: [ClientPeerChannelNote] = []
    @Published private(set) var loading = false
    @Published private(set) var error: String?
    @Published private(set) var needsLogin = false
    @Published private(set) var hasMore = false
    @Published private(set) var headRevision = 0
    private(set) var generation: UUID?
    private(set) var cursor: String?
    private var requestID = UUID()
    var readingAnchor: String?
    func suspend() { requestID = UUID(); loading = false }
    func clear() { readingAnchor = nil; requestID = UUID(); notes = []; cursor = nil; loading = false; error = nil; hasMore = false; needsLogin = false; generation = nil }
    func remove(_ rowID: String) {
        guard notes.contains(where: { $0.channelRowID == rowID }) else { return }
        suspend()
        notes.removeAll { $0.channelRowID == rowID }
        if readingAnchor == rowID { readingAnchor = nil }
    }
    func update(_ note: ClientPeerChannelNote) {
        guard let index = notes.firstIndex(where: { $0.channelRowID == note.channelRowID }) else { return }
        notes[index] = note
    }
    func activate(_ value: UUID) { guard generation != value else { return }; clear(); generation = value }
    func load(id: String, origin: String, reset: Bool, api: any NativePeerChannelAPI,
              preloader: NativeFeedPreloader? = nil, accepts: () -> Bool) async {
        guard !loading, accepts(), !Task.isCancelled, reset || hasMore else { return }
        let request = UUID(); requestID = request; loading = true; error = nil
        if reset { readingAnchor = nil; notes = []; cursor = nil; hasMore = false }
        defer { if requestID == request { loading = false } }
        do {
            let previous = reset ? [] : try await validated(id: id, origin: origin, api: api)
            guard request == requestID, accepts(), !Task.isCancelled else { return }
            let page: ClientPeerChannelNotePage
            if reset, let preloader,
               case .peer(let ready) = await preloader.take(ClientFeedTab.peerChannel(origin: origin, id: id, name: "").id) {
                page = ready
            } else {
                guard request == requestID, accepts(), !Task.isCancelled else { return }
                page = try await api.peerChannelNotes(id, expectedOrigin: origin, cursor: cursor, validating: nil)
            }
            guard request == requestID, accepts(), !Task.isCancelled else { return }
            guard page.cursor == nil || page.cursor != cursor else { throw ClientAPIError.invalidResponse }
            var seen = Set(previous.map(\.channelRowID))
            notes = previous + page.notes.filter { seen.insert($0.channelRowID).inserted }
            cursor = page.cursor; hasMore = cursor != nil; needsLogin = false
        } catch { if request == requestID, accepts(), !Task.isCancelled { fail(error) } }
    }
    func revalidate(id: String, origin: String, api: any NativePeerChannelAPI, accepts: () -> Bool) async {
        guard !loading, error == nil, accepts(), !Task.isCancelled else { return }
        if notes.isEmpty { await load(id: id, origin: origin, reset: true, api: api, accepts: accepts); return }
        let request = UUID(); requestID = request; loading = true
        defer { if requestID == request { loading = false } }
        do {
            let current = try await validated(id: id, origin: origin, api: api)
            guard request == requestID, accepts(), !Task.isCancelled else { return }
            notes = current
        } catch { if request == requestID, accepts(), !Task.isCancelled { fail(error) } }
    }
    func refreshHead(id: String, origin: String, api: any NativePeerChannelAPI, accepts: () -> Bool) async {
        guard !loading, error == nil, accepts(), !Task.isCancelled else { return }
        let request = UUID(); requestID = request; loading = true
        defer { if requestID == request { loading = false } }
        do {
            let page = try await api.peerChannelNotes(id, expectedOrigin: origin, cursor: nil, validating: nil)
            guard request == requestID, accepts(), !Task.isCancelled else { return }
            let old = Set(notes.map(\.channelRowID))
            if page.notes.isEmpty || !page.notes.contains(where: { old.contains($0.channelRowID) }) {
                notes = page.notes; cursor = page.cursor; hasMore = cursor != nil
                if !old.isEmpty || !notes.isEmpty { headRevision += 1 }
            } else {
                let head = Set(page.notes.map(\.channelRowID))
                let merged = page.notes + notes.filter { !head.contains($0.channelRowID) }
                let moved = notes.first?.channelRowID != merged.first?.channelRowID
                notes = merged
                if moved { headRevision += 1 }
            }
        } catch { if request == requestID, accepts(), !Task.isCancelled { fail(error) } }
    }
    private func validated(id: String, origin: String, api: any NativePeerChannelAPI) async throws -> [ClientPeerChannelNote] {
        let snapshot = notes
        var allowed: [String: ClientPeerChannelNote] = [:]
        for offset in stride(from: 0, to: snapshot.count, by: 100) {
            try Task.checkCancellation()
            var seen = Set<String>()
            let ids = snapshot[offset..<min(snapshot.count, offset + 100)].map(\.id).filter { seen.insert($0).inserted }
            let page = try await api.peerChannelNotes(id, expectedOrigin: origin, cursor: nil, validating: ids)
            guard page.notes.allSatisfy({ ids.contains($0.id) }) else { throw ClientAPIError.invalidResponse }
            for note in page.notes { allowed[note.channelRowID] = note }
        }
        return snapshot.compactMap { allowed[$0.channelRowID] }
    }
    func revoke() {
        let previous = generation
        clear()
        generation = previous
        needsLogin = true
        error = "連携先の閲覧権限を再確認してください。"
    }
    private func fail(_ error: Error) {
        readingAnchor = nil
        notes = []; cursor = nil; hasMore = false
        needsLogin = error as? ClientAPIError == .notAuthenticated
        if case ClientAPIError.rejected(let status, let code) = error { needsLogin = status == 401 || (status == 403 && code == "PERMISSION_DENIED") }
        if needsLogin {
            self.error = "連携先のチャンネルを読む権限でログインを更新してください。"
        } else if case ClientAPIError.rejected(_, "GRIDSPACE_PRIVATE_UNAVAILABLE") = error {
            self.error = "サーバーが連携先の投稿を取得できませんでした。時間をおいて再試行してください。"
        } else if error is DecodingError || error as? ClientAPIError == .invalidResponse {
            self.error = "連携先から届いた投稿データを確認できませんでした。"
        } else {
            self.error = "連携先のチャンネルを読み込めませんでした。再試行してください。"
        }
    }
}

struct NativePeerChannelTimeline: View {
    @ObservedObject var session: NativeClientSession
    let channelID: String
    let peerOrigin: String
    let channelName: String
    let open: (ClientRoute) -> Void
    let isSelected: Bool
    let scrollRequest: NativeTimelineScrollRequest?
    @ObservedObject var model: NativePeerChannelModel
    @State private var validated = false
    @State private var restoreAnchor = true
    @Environment(\.scenePhase) private var scene
    @State private var atTop = true
    @State private var handledTopRequest: UUID?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private var masked: Bool { session.signedIn && !model.notes.isEmpty && !visible }
    private var current: Bool { session.active && model.generation == session.revision }
    private var visible: Bool { isSelected && current && validated }
    var body: some View {
        ScrollViewReader { proxy in
        List {
            if !session.signedIn {
                Button("ログインしてチャンネルを読む") { Task { await session.signIn() } }
            } else if current {
                NativeTimelinePosition(generation: session.revision) { atTop = $0 }.frame(height: 1)
                    .listRowInsets(EdgeInsets()).listRowSeparator(.hidden).id("native-peer-head").accessibilityHidden(true)
                ForEach(model.notes, id: \.channelRowID) { note in
                    Group {
                        if (try? ServerOrigin(note.origin)) == session.origin {
                            NativeLocalPlacementRow(entry: note, channelID: channelID, peerOrigin: peerOrigin,
                                                    session: session, open: open)
                        } else if let peer = try? ServerOrigin(peerOrigin) {
                            NativePeerChannelRow(envelope: NativePeerSource(note: note, channel: channelID, peer: peer, local: session.origin, name: channelName),
                                                 session: session, open: open, update: model.update, revoked: model.revoke) {
                                let generation = session.revision
                                Task { await model.refreshHead(id: channelID, origin: peerOrigin, api: session.api, accepts: { session.accepts(generation) && isSelected }) }
                            }
                        }
                    }
                    .onGeometryChange(for: Bool.self) { geometry in
                        let frame = geometry.frame(in: .named("peer-list"))
                        return frame.minY <= 2 && frame.maxY > 2
                    } action: { first in
                        if first && visible { model.readingAnchor = note.channelRowID }
                    }
                }
                if let error = model.error {
                    ClientErrorRow(message: error) { Task { await load(reset: true) } }
                    if model.needsLogin { Button("ログインを更新") { Task { await session.signIn() } }.accessibilityIdentifier("native-peer-channel-login") }
                }
                if model.loading && model.notes.isEmpty { ProgressView("チャンネルを読み込み中") }
                if !model.loading && model.error == nil && model.notes.isEmpty { Text("ノートはありません").foregroundStyle(.secondary) }
                if model.hasMore {
                    NativeAutoLoadMore(cursor: session.revision.uuidString + (model.cursor ?? ""),
                                       active: visible, loading: model.loading, failed: model.error != nil) {
                        await load(reset: false)
                    }
                }
            }
        }
        .coordinateSpace(name: "peer-list")
        .listStyle(.plain)
        .opacity(masked ? 0 : 1)
        .allowsHitTesting(!masked)
        .overlay { if masked && isSelected { ProgressView() } }
        .environment(\.defaultMinListRowHeight, 1)
        // The horizontal pager extends below the custom navigation bar.
        // Keep the last row and pagination indicator above that overlay.
        .safeAreaInset(edge: .bottom, spacing: 0) { Color.clear.frame(height: 50) }
        .modifier(NativeTimelineAutoplay(active: isSelected && current))
        .accessibilityIdentifier("native-peer-channel-timeline").accessibilityHidden(!isSelected || masked)
        .refreshable { await load(reset: true) }
        .onChange(of: model.headRevision) { _ in if atTop { proxy.scrollTo("native-peer-head", anchor: .top) } }
        .task(id: (scrollRequest?.id.uuidString ?? "") + String(isSelected)) {
            let feed = ClientFeedTab.peerChannel(origin: peerOrigin, id: channelID, name: "")
            guard isSelected, session.active, let request = scrollRequest, request.feedID == feed.id,
                  handledTopRequest != request.id else { return }
            handledTopRequest = request.id
            restoreAnchor = false
            model.readingAnchor = nil
            proxy.returnToTimelineHead("native-peer-head", reduceMotion: reduceMotion)
        }
        .task(id: session.revision.uuidString + String(isSelected && scene != .background)) {
            let generation = session.revision
            guard !Task.isCancelled, isSelected, scene != .background, session.accepts(generation), session.signedIn else { return }
            model.activate(generation)
            model.suspend()
            if model.notes.isEmpty {
                await model.load(id: channelID, origin: peerOrigin, reset: true, api: session.api,
                                 preloader: session.preloader, accepts: { session.accepts(generation) })
            } else {
                // Validate retained rows in place so paging and the scroll anchor survive.
                await model.revalidate(id: channelID, origin: peerOrigin, api: session.api, accepts: { session.accepts(generation) })
            }
            guard !Task.isCancelled, session.accepts(generation) else { return }
            if restoreAnchor, let anchor = model.readingAnchor, model.notes.contains(where: { $0.channelRowID == anchor }) {
                proxy.scrollTo(anchor, anchor: .top)
            }
            restoreAnchor = false
            validated = true
            do {
                while !Task.isCancelled && session.accepts(generation) {
                    try await Task.sleep(nanoseconds: 15_000_000_000)
                    try Task.checkCancellation()
                    await model.revalidate(id: channelID, origin: peerOrigin, api: session.api, accepts: { session.accepts(generation) })
                    if atTop {
                        await model.refreshHead(id: channelID, origin: peerOrigin, api: session.api, accepts: { session.accepts(generation) && isSelected && atTop })
                    }
                }
            } catch {}
        }
        .onChange(of: session.revision) { value in model.activate(value) }
        .onChange(of: session.active) { active in if !active { model.clear() } }
        .onChange(of: isSelected && scene != .background) { present in if !present { suspend() } }
        .onDisappear { suspend() }
        }
    }
    private func suspend() {
        validated = false
        model.suspend()
    }
    private func load(reset: Bool) async {
        let generation = session.revision
        guard isSelected, session.signedIn else { return }
        await model.load(id: channelID, origin: peerOrigin, reset: reset, api: session.api, accepts: { session.accepts(generation) })
    }
}

// A local channel-only original has no peer note to reply or react to.
// Resolve only visible rows through the same authenticated API as note detail.
private struct NativeLocalPlacementRow: View {
    let entry: ClientPeerChannelNote
    let channelID: String
    let peerOrigin: String
    @ObservedObject var session: NativeClientSession
    let open: (ClientRoute) -> Void
    @State private var original: ClientNote?
    @State private var failure: String?
    @State private var retry = UUID()

    var body: some View {
        Group {
            if let original {
                NativeNoteRow(note: original, session: session, open: open)
            } else if let failure {
                ClientErrorRow(message: failure) { retry = UUID() }
            } else {
                ProgressView().frame(maxWidth: .infinity, minHeight: 80)
            }
        }
        .task(id: retry) {
            guard original == nil, session.active, let peer = try? ServerOrigin(peerOrigin) else { return }
            let revision = session.revision
            failure = nil
            do {
                let note = try await session.api.localChannelOriginal(entry, channel: channelID, peer: peer)
                guard !Task.isCancelled, session.accepts(revision) else { return }
                original = note
            } catch {
                guard !Task.isCancelled, session.accepts(revision) else { return }
                failure = "掲載元のノートを読み込めませんでした。"
            }
        }
    }
}

struct NativePeerChannelRow: View {
    let envelope: NativePeerSource
    @State private var liveOriginal: (ClientPeerChannelNote.Quote, ClientPeerChannelNote)?
    private var source: NativePeerSource {
        guard let quote = envelope.note.renote,
              let original = envelope.note.original(in: envelope.channel, peer: envelope.peer) else { return envelope }
        let note = liveOriginal?.0 === quote ? liveOriginal?.1 ?? original : original
        return NativePeerSource(note: note, channel: envelope.channel, peer: envelope.peer, local: envelope.local, name: envelope.name)
    }
    private func apply(_ result: ClientPeerChannelNote) {
        if result.id == envelope.note.id { update(result) }
        else if let quote = envelope.note.renote, quote.id == result.id { liveOriginal = (quote, result) }
    }
    @ObservedObject var session: NativeClientSession
    let open: (ClientRoute) -> Void
    let update: (ClientPeerChannelNote) -> Void
    let revoked: () -> Void
    let posted: () -> Void
    var inThread = false
    var detailed = false
    @State private var expanded = false
    @Environment(\.openURL) private var openURL
    private func openWeb() { openURL.openWeb(source.url, on: session.origin) }
    @State private var intent: NativePeerIntent?
    @State private var channelIntent: NativePeerIntent?
    @State private var external = false
    @State private var tools = false
    @State private var confirmDelete = false
    @State private var deleteFailed = false
    @State private var deleteRequest = UUID()
    @State private var thread = false
    @State private var resolving = false
    @State private var retryRoute: ((String) -> ClientRoute)?
    private var webReply: Bool { !source.canPost || (!source.isPublicCopy && !source.needsDelegation) }
    private var nativeThread: Bool { source.local == session.origin && NativePeerThreadQuery(source, older: false) != nil }
    private var detailAction: (() -> Void)? {
        guard !detailed, !resolving else { return nil }
        return {
            if nativeThread { thread = true }
            else if source.isPublicCopy { resolveOriginal { .note($0) } }
            else { openWeb() }
        }
    }
    private var note: ClientPeerChannelNote { source.note }
    private var origin: String { source.peer.url.absoluteString }
    @State private var revealed = false

    var body: some View {
        if !session.removedPeerNotes.contains(envelope.note.channelRowID), !session.removedPeerNotes.contains(note.channelRowID) {
            switch NativeNoteMute.match(envelope.note, account: session.user, local: session.origin) {
            case .hard: EmptyView()
            case .soft where !revealed:
                Button("ミュートしたノートを表示") { revealed = true }
            default: content
            }
        }
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 5) {
            let isRenote = note.id != envelope.note.id || note.inlineOriginal != nil || note.renoteReference != nil
            if isRenote {
                let actor = envelope.note.author
                HStack(spacing: 6) {
                    NativeRenoteAttribution(avatar: actor.avatarUrl) {
                        NativeUserName(name: actor.name ?? actor.username, host: actor.host,
                                       emojis: actor.emojis ?? [:], session: session, style: .caption1)
                    }
                    Spacer(minLength: 0)
                    NativeTime(envelope.note.createdAt, mode: .renote).font(.caption)
                    if note.renoteReference != nil || note.inlineOriginal != nil { noteMenu.buttonStyle(.borderless) }
                }
                if let destination = envelope.channelDestination {
                    NativeChannelBadge(destination: destination, isRenote: true, open: open)
                }
            }
            if let value = note.renoteReference {
                NativeGridspaceQuotePreview(value: value, session: session, open: open,
                                            web: openWeb, fullNote: true)
            } else {
                article(showChannel: !isRenote)
            }
            if let retryRoute {
                VStack(alignment: .leading, spacing: 4) {
                    Text("元ノートを読み込めませんでした").foregroundStyle(.secondary)
                    HStack(spacing: 18) {
                        Button("再試行") { resolveOriginal(retryRoute) }.disabled(resolving)
                        Button(action: openWeb) { Label("Web版で開く", systemImage: "arrow.up.right") }
                    }.buttonStyle(.borderless)
                }.font(.subheadline)
            }
            if deleteFailed {
                Label("削除を確認できませんでした", systemImage: "exclamationmark.triangle")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
        .padding(EdgeInsets(top: 10, leading: 12, bottom: 4, trailing: 12))
        .nativeNoteBackground(detailAction)
        .listRowInsets(EdgeInsets())
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("native-peer-note:" + note.id)
        .onChange(of: envelope.note.renote.map(ObjectIdentifier.init)) { _ in liveOriginal = nil }
        .onChange(of: note.cw) { _ in expanded = false }
        .sheet(item: $intent, onDismiss: session.finishDraft) { action in
            NativePeerPostView(source: source, intent: action, external: external, session: session, generation: session.revision, posted: posted)
        }
        .sheet(item: $channelIntent, onDismiss: session.finishDraft) { action in
            NativePeerChannelRenoteView(source: source, intent: action, session: session, generation: session.revision, posted: posted)
        }
        .sheet(isPresented: $thread) { NativePeerThreadView(source: source, session: session, open: open, revoked: revoked) }
        .sheet(isPresented: $tools) { NativePeerActionsView(source: source, session: session) }
        .confirmationDialog("連携先の自分の投稿を削除しますか？", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("削除", role: .destructive) {
                let generation = session.revision
                guard let owner = session.accountID else { return }
                deleteFailed = false
                let api = session.api
                Task {
                    guard session.accepts(generation) else { return }
                    do {
                        try await api.deletePeerPost(envelope, owner: owner, id: deleteRequest)
                        if session.accepts(generation) { session.removePeerRow(envelope.note.channelRowID) }
                    } catch { if session.accepts(generation) { deleteFailed = true } }
                }
            }
        }
        .onChange(of: note.channelRowID) { _ in retryRoute = nil }
    }

    private func article(showChannel: Bool) -> some View {
        let author = note.inlineOriginal?.author ?? note.author
        let created = note.inlineOriginal == nil ? note.createdAt : note.inlineOriginal?.createdAt
        return HStack(alignment: .top, spacing: 10) {
            ClientAvatar(url: author.avatarUrl)
            VStack(alignment: .leading, spacing: 6) {
                NativeUserName(name: author.name ?? author.username, host: author.host, emojis: author.emojis ?? [:], session: session)
                HStack(spacing: 5) {
                    Text("@" + author.username + "@" + author.host).lineLimit(1).truncationMode(.middle)
                    if !detailed, let created {
                        Text("·")
                        NativeTime(created)
                    }
                }.font(.caption).foregroundStyle(.secondary)
                if showChannel, let destination = envelope.channelDestination {
                    NativeChannelBadge(destination: destination, isRenote: note.renoteId != nil || note.gridspaceQuote != nil, open: open)
                }
                if let cw = note.cw { Text(cw); Button(expanded ? "閉じる" : "内容を表示") { expanded.toggle() }.buttonStyle(.borderless) }
                if note.cw == nil || expanded {
                    NativePeerContent(note: note, channel: source.channel, origin: origin, session: session, open: open, revoked: revoked, update: apply, openDetail: detailAction)
                }
                if detailed, let created { NativeTime(created, mode: .detail).font(.caption) }
                // When only a read-only snapshot is available, don't send the
                // original's actions to the wrapper ID. Its menu remains above.
                if note.inlineOriginal == nil {
                    NativePeerReactions(note: note, channel: source.channel, origin: origin, session: session,
                                        update: apply, expanded: note.cw == nil || expanded, actions: actions)
                }
            }.frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func actions(_ reacting: Bool, react: @escaping () -> Void) -> some View {
        HStack(spacing: 8) {
            Button { begin(.reply) } label: { NativeNoteActionLabel(symbol: "arrowshape.turn.up.left", web: webReply) }
                .accessibilityLabel(webReply ? "Web版で返信" : "返信").accessibilityIdentifier("native-peer-reply:" + note.id)
            Menu {
                if source.canRenote && (source.original || source.reference != nil) {
                    Button { session.quickRenote(.peer(source), posted: posted, resume: { begin(.renote) }) } label: {
                        Label("チャンネル内でリノート", systemImage: "arrow.2.squarepath")
                    }
                    Button { begin(.quote) } label: { Label("チャンネル内で引用リノート", systemImage: "quote.opening") }
                }
                if source.allowsExternal, source.reference != nil {
                    Button("別のチャンネルにリノート") { channelIntent = .renote }
                    Button("別のチャンネルに引用リノート") { channelIntent = .quote }
                }
                if source.allowsExternal || source.isPublicCopy {
                    Button("通常の投稿先へリノート") { begin(.renote, outside: true) }
                    Button("通常の投稿先へ引用リノート") { begin(.quote, outside: true) }
                }
                Button("Web版で確認", action: openWeb)
            } label: { NativeNoteActionLabel(symbol: "repeat") }
                .accessibilityLabel("リノート・引用").accessibilityIdentifier("native-peer-renote:" + note.id)
            Button(action: react) {
                if reacting { ProgressView().frame(width: 44, height: 44) }
                else { NativeNoteActionLabel(symbol: "plus") }
            }.accessibilityLabel("リアクション").accessibilityIdentifier("native-peer-reaction:" + note.id)
                .disabled(reacting || !session.active)
            if resolving { ProgressView() }
            noteMenu
        }.buttonStyle(.borderless).foregroundStyle(.secondary).disabled(resolving)
    }

    private var noteMenu: some View {
        Menu {
            if !inThread {
                if nativeThread { Button("会話とノートの詳細") { thread = true } }
                else { Button(action: openWeb) { Label("Web版で会話とノートの詳細", systemImage: "arrow.up.right") } }
            }
            if source.isPublicCopy {
                Button("ぐりすぺで元ノートを開く") { resolveOriginal { .note($0) } }
            }
            if source.supportsLinkedMenu { Button("連携先で保存・ミュート・通報") { tools = true } }
            Button("リンクをコピー") { UIPasteboard.general.url = source.url }
            if let text = note.text { Button("本文をコピー") {
                    UIPasteboard.general.setItems([["public.utf8-plain-text": text]], options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(60)])
                } }
            ShareLink(item: source.url)
            Button("Web版で操作", action: openWeb)
            if envelope.canDelete(owner: session.accountID) {
                Button(note.id == envelope.note.id ? "自分の投稿を削除" : "自分のリノートを取り消す", role: .destructive) { confirmDelete = true }
            }
        } label: { NativeNoteActionLabel(symbol: "ellipsis") }
            .accessibilityLabel("ノートのメニュー").accessibilityIdentifier("native-peer-menu:" + note.id)
    }

    private func begin(_ action: NativePeerIntent, outside: Bool = false) {
        guard source.canPost else { openWeb(); return }
        external = outside
        if source.isPublicCopy && (outside || action == .reply) {
            resolveOriginal { action == .reply ? .reply($0) : .renote($0) }
        } else if action == .reply && webReply { openWeb() }
        else { intent = action }
    }

    private func resolveOriginal(_ route: @escaping (String) -> ClientRoute) {
        guard !resolving else { return }
        resolving = true
        let generation = session.revision
        let api = session.api
        let selected = source
        Task {
            defer { resolving = false }
            do {
                let id = try await api.resolvePeer(selected)
                guard session.accepts(generation), note.id == selected.note.id, note.uri == selected.note.uri else { return }
                retryRoute = nil
                open(route(id))
            } catch {
                if session.accepts(generation), note.id == selected.note.id, note.uri == selected.note.uri { retryRoute = route }
            }
        }
    }
}
