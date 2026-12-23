// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI

@MainActor
final class NativeNoteRequest: ObservableObject {
    @Published private(set) var busy = false
    @Published private(set) var error: String?

    func perform<Value: Sendable>(_ session: NativeClientSession,
                                  _ operation: @MainActor (NativeAPI) async throws -> Value) async -> Value? {
        let generation = session.revision
        guard !busy, session.accepts(generation), !Task.isCancelled else { return nil }
        busy = true
        error = nil
        defer { busy = false }
        do {
            let result = try await operation(session.api)
            guard session.accepts(generation), !Task.isCancelled else { return nil }
            return result
        } catch {
            guard session.accepts(generation), !Task.isCancelled else { return nil }
            if await session.invalidateIfUnauthorized(error, generation: generation) { return nil }
            switch error {
            case NativeNoteActionError.changed: self.error = "別の端末で設定が変更されました。再読み込みしてください。"
            case NativeNoteActionError.invalidReport: self.error = "通報理由を入力し、リンクを含めて2048文字以内にしてください。"
            case ClientAPIError.rejected(_, "PIN_LIMIT_EXCEEDED"): self.error = "ピン留めの上限に達しました。"
            case ClientAPIError.rejected(403, _): self.error = "この操作の権限がありません。以前のログインをお使いの場合は再ログインしてください。"
            default: self.error = NativeClientSession.explain(error)
            }
            return nil
        }
    }
}

extension ClientNote {
    func localNoteURL(origin: ServerOrigin) -> URL {
        origin.url.appendingPathComponent("notes").appendingPathComponent(id)
    }

    var needsWebComposer: Bool {
        (includeDefault == false && channelId == nil) || (multiNoteKind != nil && includeDefault != true) ||
        (channel != nil && channel?.id != channelId) ||
        (channelId != nil && visibility != "public") ||
        !["public", "home", "followers", "specified"].contains(visibility)
    }

    var supportsNativeRedraft: Bool {
        isHidden != true && replyId == nil && renoteId == nil && renote == nil &&
        channelId == nil && channel == nil && includeDefault != false &&
        multiNoteKind == nil && channelPlacementsUnavailable != true && gridspaceQuote == nil && uri == nil && user.host == nil &&
        (channelPlacements ?? []).isEmpty && ["public", "home", "followers"].contains(visibility)
    }

    func embedCode(origin: ServerOrigin) -> String? {
        guard isHidden != true, url == nil, uri == nil, user.host == nil,
              ["public", "home"].contains(visibility), ClientFeedTab.validChannelID(id) else { return nil }
        let frame = origin.url.appendingPathComponent("embed/notes").appendingPathComponent(id)
        let script = origin.url.appendingPathComponent("embed.js")
        return """
        <iframe src="\(frame.absoluteString)" data-misskey-embed-id="v1_\(UUID().uuidString)" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" style="border:none;width:100%;max-width:500px;height:300px;color-scheme:light dark;"></iframe>
        <script defer src="\(script.absoluteString)"></script>
        """
    }
}

struct NativeNoteActionsButton: View {
    let note: ClientNote
    @ObservedObject var session: NativeClientSession
    let open: (ClientRoute) -> Void
    private struct Presentation: Identifiable { let id: UUID }
    @State private var presentation: Presentation?
    @State private var pendingRoute: (revision: UUID, route: ClientRoute)?

    var body: some View {
        Button { presentation = Presentation(id: session.revision) } label: {
            NativeNoteActionLabel(symbol: "ellipsis")
        }
        .accessibilityLabel("ノートの操作").accessibilityIdentifier("native-note-actions:" + note.id)
        .sheet(item: $presentation, onDismiss: {
            defer { pendingRoute = nil }
            if let pendingRoute, session.accepts(pendingRoute.revision) { open(pendingRoute.route) }
        }) { item in
            if session.accepts(item.id), note.isHidden != true {
                NativeNoteActions(outer: note, session: session) { route in
                    pendingRoute = route.map { (item.id, $0) }
                    presentation = nil
                }
                .presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
            }
        }
        .onChange(of: session.revision) { _ in presentation = nil; pendingRoute = nil }
        .onChange(of: note.isHidden) { if $0 == true { presentation = nil; pendingRoute = nil } }
    }
}

private struct NativeNoteActions: View {
    let outer: ClientNote
    @ObservedObject var session: NativeClientSession
    let finish: (ClientRoute?) -> Void
    @StateObject private var request = NativeNoteRequest()
    @State private var state: NativeNoteState?
    @State private var profilePinned: Bool?
    @State private var authorMuted: Bool?
    @State private var channels: [NativeChannelPins] = []
    @State private var web = false
    @State private var translator = false
    @State private var translation: String?
    @State private var confirmMute = false
    private var note: ClientNote { outer.reshareTarget ?? outer }
    private var owned: Bool { session.accountID == note.user.id }
    private var link: URL { note.localNoteURL(origin: session.origin) }
    private var canonical: String { note.uri ?? link.absoluteString }

    var body: some View {
        NavigationStack {
            List {
                if let error = request.error { ClientErrorRow(message: error) { Task { await load() } } }
                if request.busy { ProgressView() }
                if session.signedIn {
                    saveSection
                    muteSection
                }
                shareSection
                Section {
                    Button { finish(.profile(note.user.id)) } label: { Label("投稿者のプロフィール", systemImage: "person") }
                    if session.signedIn, !owned {
                        NavigationLink { NativeNoteReport(note: note, session: session, done: { finish(nil) }) } label: {
                            Label("このノートを通報", systemImage: "flag")
                        }
                    }
                    if state?.gridspaceDeleteTarget != nil {
                        Button("連携先のノートをWeb版で管理") { web = true }
                    } else if note.multiNoteKind != nil || note.channelPlacements?.isEmpty == false || note.channelPlacementsUnavailable == true {
                        NavigationLink("投稿先の管理・再試行") { NativePlacementManagement(note: note, session: session) }
                    } else {
                        Button("Web版で詳しく見る") { web = true }
                    }
                }
                if let owner = session.accountID, owner == outer.user.id {
                    Section(outer.isPureRenote ? "自分のリノート" : "自分のノート") {
                        if outer.supportsNativeRedraft {
                            Button("削除して編集") { finish(.redraft(outer)) }.accessibilityIdentifier("native-note-redraft")
                        } else if !outer.isPureRenote {
                            Button("Web版で削除・編集を開く") { web = true }
                        }
                        NativeNoteDeleteControl(noteID: outer.id, owner: owner, session: session,
                            deleted: { finish(nil); session.refreshContent() },
                            unavailable: { finish(nil); session.refreshContent() })
                    }
                }
            }
            .navigationTitle(note.user.handle).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("閉じる") { finish(nil) } } }
            .sheet(isPresented: $web) { NativeNoteWebView(origin: session.origin, url: link) }
            .task { await load() }
        }
    }

    @ViewBuilder private var saveSection: some View {
        Section {
            if let state {
                Button { toggleFavorite(!state.isFavorited) } label: {
                    Label(state.isFavorited ? "お気に入りから外す" : "お気に入りに追加", systemImage: state.isFavorited ? "star.fill" : "star")
                }.accessibilityIdentifier("native-note-favorite")
            }
            NavigationLink {
                NativeClipPicker(session: session, note: note) { _ in finish(nil) }
            } label: { Label("クリップに追加", systemImage: "paperclip") }
            if let profilePinned {
                Button { pinProfile(!profilePinned) } label: {
                    Label(profilePinned ? "プロフィールのピン留めを解除" : "プロフィールにピン留め", systemImage: profilePinned ? "pin.slash" : "pin")
                }
            }
            ForEach(channels, id: \.id) { channel in
                if let pins = channel.pinnedNoteUris {
                    let pinned = pins.contains(canonical)
                    Button(pinned ? "「\(channel.name)」のピン留めを解除" : "「\(channel.name)」にピン留め") {
                        pinChannel(!pinned, id: channel.id)
                    }
                }
            }
        }.disabled(request.busy)
    }

    @ViewBuilder private var muteSection: some View {
        Section {
            if let state {
                Button { toggleThread(!state.isMutedThread) } label: {
                    Label(state.isMutedThread ? "スレッドのミュートを解除" : "スレッドをミュート", systemImage: "bell.slash")
                }.accessibilityIdentifier("native-note-thread-mute")
            }
            NavigationLink { NativeWordMuteSettings(session: session) } label: {
                Label("ワードミュート", systemImage: "text.badge.minus")
            }
            if let authorMuted {
                Button(authorMuted ? "投稿者のミュートを解除" : "投稿者をミュート") { confirmMute = true }
                    .confirmationDialog(note.user.handle, isPresented: $confirmMute, titleVisibility: .visible) {
                        Button(authorMuted ? "ミュートを解除" : "ミュート") { muteAuthor(!authorMuted) }
                    }
            }
        }.disabled(request.busy)
    }

    @ViewBuilder private var shareSection: some View {
        Section {
            ShareLink(item: link) { Label("リンクを共有", systemImage: "square.and.arrow.up") }
            Button { copy(link.absoluteString) } label: { Label("リンクをコピー", systemImage: "link") }
            if let text = note.text, !text.isEmpty {
                Button { copy(text) } label: { Label("本文をコピー", systemImage: "doc.on.doc") }
                if session.signedIn {
                    Button { translator = true } label: { Label("日本語に翻訳", systemImage: "character.book.closed") }
                        .disabled(request.busy)
                        .confirmationDialog("サーバーの翻訳サービスに本文を送りますか？", isPresented: $translator, titleVisibility: .visible) {
                            Button("翻訳") { Task { translation = await request.perform(session) { try await $0.translateNote(note.id) } } }
                        }
                    if let translation { Text(translation).textSelection(.enabled) }
                }
            }
            if let remote = MFMLinks.external(note.url ?? note.uri ?? ""), remote != link {
                Button("リモートのリンクをコピー") { copy(remote.absoluteString) }
                Button("リモートで開く") { finish(.link(remote)) }
            }
            Button("ノートIDをコピー") { copy(note.id) }
            if let embed = note.embedCode(origin: session.origin) {
                Button("埋め込みコードをコピー") { copy(embed) }
            }
        }
    }

    private func load() async {
        guard session.signedIn else { return }
        state = await request.perform(session) { try await $0.noteState(note.id) }
        guard state != nil else { return }
        if owned {
            profilePinned = await request.perform(session) { try await $0.profilePins().contains(note.id) }
        } else {
            authorMuted = await request.perform(session) { try await $0.authorMuted(note.user.id) }
        }
        var ids = Set((note.channelPlacements ?? []).filter {
            $0.state == "active" && (try? ServerOrigin($0.origin)) == session.origin
        }.map(\.channelId))
        if let id = note.channelId ?? note.channel?.id { ids.insert(id) }
        var loaded: [NativeChannelPins] = []
        for id in ids.sorted() {
            if let channel = await request.perform(session, { try await $0.channelPins(id) }), channel.pinnedNoteUris != nil {
                loaded.append(channel)
            }
        }
        channels = loaded
    }

    private func toggleFavorite(_ enabled: Bool) {
        Task {
            if let _ = await request.perform(session, { try await $0.setFavorite(enabled, note: note.id) }) {
                state?.isFavorited = enabled
                if !enabled { NotificationCenter.default.post(name: .nativeFavoriteRemoved, object: session, userInfo: ["id": note.id]) }
            }
        }
    }

    private func toggleThread(_ enabled: Bool) {
        Task {
            if let _ = await request.perform(session, { try await $0.setThreadMute(enabled, note: note.id) }) {
                state?.isMutedThread = enabled
            }
        }
    }

    private func pinProfile(_ enabled: Bool) {
        Task {
            if let _ = await request.perform(session, { try await $0.setProfilePin(enabled, note: note.id) }) {
                profilePinned = enabled
            }
        }
    }

    private func pinChannel(_ enabled: Bool, id: String) {
        Task {
            if let _ = await request.perform(session, { try await $0.setChannelPin(enabled, channel: id, uri: canonical) }) {
                await load()
            }
        }
    }

    private func muteAuthor(_ enabled: Bool) {
        Task {
            if let _ = await request.perform(session, { try await $0.setAuthorMute(enabled, user: note.user.id) }) {
                finish(nil)
                session.refreshContent()
            }
        }
    }

    private func copy(_ text: String) {
        UIPasteboard.general.string = text
        finish(nil)
    }
}
