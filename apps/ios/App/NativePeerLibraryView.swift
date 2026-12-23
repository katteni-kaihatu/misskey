// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI
import UniformTypeIdentifiers

enum NativePeerLibraryMode: String, CaseIterable, Sendable {
    case search, mentions, direct, favorites
    var title: String {
        switch self {
        case .search: return "検索"
        case .mentions: return "メンション"
        case .direct: return "ダイレクト"
        case .favorites: return "お気に入り"
        }
    }
}

struct NativePeerLibraryQuery: Equatable, Sendable {
    let mode: NativePeerLibraryMode
    let query: String?

    init?(_ mode: NativePeerLibraryMode, text: String = "") {
        let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard mode != .search || (1...200).contains(value.unicodeScalars.count) else { return nil }
        self.mode = mode
        query = mode == .search ? value : nil
    }

    func accepts(_ note: ClientPeerChannelNote, peer: ServerOrigin) -> Bool {
        guard (try? ServerOrigin(note.origin)) == peer, ClientFeedTab.validPeerID(note.id),
              ["public", "home", "followers", "specified"].contains(note.visibility),
              mode != .direct || (note.visibility == "specified" && note.channelId == nil && note.conversationTarget == nil),
              note.channelId.map(ClientFeedTab.validPeerID) ?? true,
              note.channel == nil || note.channel?.id == note.channelId,
              note.conversationTarget == nil || note.isDedicated(on: peer) else { return false }
        return true
    }
}

extension ClientPeerChannelNote {
    /// Keep peer IDs in the linked reader, including channel-less private notes.
    func libraryURL(local: ServerOrigin) -> URL? {
        guard let peer = try? ServerOrigin(origin), peer != local, ClientFeedTab.validPeerID(id) else { return nil }
        var url = URLComponents(url: local.url.appendingPathComponent("gridspace/private"), resolvingAgainstBaseURL: false)
        var items = [URLQueryItem(name: "noteId", value: id)]
        if let conversationTarget {
            guard isDedicated(on: peer) else { return nil }
            items.append(.init(name: "conversationUri", value: conversationTarget))
        } else if let channelId {
            guard ClientFeedTab.validPeerID(channelId) else { return nil }
            items.append(.init(name: "channelId", value: channelId))
        }
        url?.queryItems = items
        return url?.url
    }
}

protocol NativePeerLibraryAPI: Sendable {
    func libraryPeer() async throws -> ServerOrigin
    func libraryPage(_ query: NativePeerLibraryQuery, peer: ServerOrigin, cursor: String?,
                     validating: [String]?) async throws -> ClientPeerChannelNotePage
}

extension NativeAPI: NativePeerLibraryAPI {
    func libraryPeer() async throws -> ServerOrigin {
        struct Info: Decodable { let enabled: Bool; let origins: [String] }
        let info: Info = try await request("gridspace/search-info", [:], useToken: false)
        let origins = try info.origins.map { try ServerOrigin($0) }
        guard info.enabled, origins.count == 2, origins.contains(origin),
              let peer = origins.first(where: { $0 != origin }) else { throw ClientAPIError.invalidResponse }
        return peer
    }

    func libraryPage(_ query: NativePeerLibraryQuery, peer: ServerOrigin, cursor: String?,
                     validating: [String]?) async throws -> ClientPeerChannelNotePage {
        guard peer != origin, cursor.map({ !$0.isEmpty && $0.utf8.count <= 4096 }) ?? true else {
            throw ClientAPIError.invalidResponse
        }
        var body: [String: Any] = ["mode": query.mode.rawValue, "limit": 20]
        if let text = query.query { body["query"] = text }
        if let ids = validating {
            guard cursor == nil, (1...100).contains(ids.count), Set(ids).count == ids.count,
                  ids.allSatisfy(ClientFeedTab.validPeerID) else { throw ClientAPIError.invalidResponse }
            body["mode"] = "validate"
            body["contextMode"] = query.mode.rawValue
            body["ids"] = ids
        } else if let cursor { body["cursor"] = cursor }

        try Task.checkCancellation()
        let page: ClientPeerChannelNotePage = try await request("gridspace/private-notes", body, requiresAccount: true)
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard page.notes.count <= (validating?.count ?? 20), Set(page.notes.map(\.id)).count == page.notes.count,
              page.cursor.map({ !$0.isEmpty && $0.utf8.count <= 4096 && $0 != cursor }) ?? true,
              fractional.date(from: page.observedAt) != nil || ISO8601DateFormatter().date(from: page.observedAt) != nil,
              page.notes.allSatisfy({ query.accepts($0, peer: peer) && (validating?.contains($0.id) ?? true) })
        else { throw ClientAPIError.invalidResponse }
        return page
    }
}

@MainActor
final class NativePeerLibraryModel: ObservableObject {
    @Published private(set) var notes: [ClientPeerChannelNote] = []
    @Published private(set) var peer: ServerOrigin?
    @Published private(set) var busy = false
    @Published private(set) var error: String?
    @Published private(set) var needsLogin = false
    @Published private(set) var cursor: String?
    @Published private(set) var expires: ContinuousClock.Instant?
    private(set) var query: NativePeerLibraryQuery?
    private var lease = UUID()

    func clear() {
        lease = UUID()
        notes = []
        peer = nil
        busy = false
        error = nil
        needsLogin = false
        cursor = nil
        expires = nil
        query = nil
    }

    func updateChannelNote(_ result: ClientPeerChannelNote) {
        guard let peer, let query, let expires, expires > .now, query.accepts(result, peer: peer),
              let channel = result.channelId, let index = notes.firstIndex(where: { $0.id == result.id }),
              notes[index].channelId == channel, notes[index].uri == result.uri,
              notes[index].visibility == result.visibility, notes[index].author.uri == result.author.uri else { return }
        notes[index] = result
    }

    func revoke() { fail(ClientAPIError.notAuthenticated) }

    func expire(_ deadline: ContinuousClock.Instant) {
        guard expires == deadline, deadline <= .now else { return }
        clear()
        error = "閲覧権限の確認期限が切れました。もう一度取得してください。"
    }

    private func deadline(_ page: ClientPeerChannelNotePage, from start: ContinuousClock.Instant) throws -> ContinuousClock.Instant {
        let ms = min(page.validForMs ?? 60_000, 60_000)
        guard ms > 0 else { throw ClientAPIError.invalidResponse }
        let end = start.advanced(by: .milliseconds(ms))
        guard end > .now else { throw ClientAPIError.invalidResponse }
        return end
    }

    func load(_ filter: NativePeerLibraryQuery, more: Bool, api: any NativePeerLibraryAPI,
              accepts: @MainActor () -> Bool) async {
        guard accepts(), !Task.isCancelled else { return }
        if more {
            guard !busy, query == filter, cursor != nil else { return }
        } else {
            clear()
            query = filter
        }
        let id = lease
        busy = true
        defer { if id == lease { busy = false } }
        do {
            let site: ServerOrigin
            if let peer { site = peer } else { site = try await api.libraryPeer() }
            guard id == lease, accepts(), !Task.isCancelled else { return }
            let start = ContinuousClock.now
            let page = try await api.libraryPage(filter, peer: site, cursor: cursor, validating: nil)
            guard id == lease, accepts(), !Task.isCancelled else { return }
            let end = try deadline(page, from: start)
            // Reading an older page does not extend the prior rows' authorization.
            let expiration = min(expires ?? end, end)
            guard expiration > .now else { throw ClientAPIError.invalidResponse }
            var seen = Set(notes.map(\.id))
            peer = site
            notes += page.notes.filter { seen.insert($0.id).inserted }
            cursor = page.cursor
            expires = notes.isEmpty ? nil : expiration
        } catch {
            if id == lease, accepts(), !Task.isCancelled { fail(error) }
        }
    }

    func validate(api: any NativePeerLibraryAPI, accepts: @MainActor () -> Bool) async {
        guard !busy, let query, let peer, !notes.isEmpty, accepts(), !Task.isCancelled else { return }
        let id = lease
        busy = true
        defer { if id == lease { busy = false } }
        let ids = notes.map(\.id)
        do {
            var allowed = [String: ClientPeerChannelNote]()
            var expiry = ContinuousClock.now.advanced(by: .seconds(60))
            for index in stride(from: 0, to: ids.count, by: 100) {
                let batch = Array(ids[index..<min(index + 100, ids.count)])
                let start = ContinuousClock.now
                let page = try await api.libraryPage(query, peer: peer, cursor: nil, validating: batch)
                guard id == lease, accepts(), !Task.isCancelled else { return }
                expiry = min(expiry, try deadline(page, from: start))
                for note in page.notes where batch.contains(note.id) { allowed[note.id] = note }
            }
            guard expiry > .now, expires.map({ $0 > .now }) == true else { throw ClientAPIError.invalidResponse }
            notes = ids.compactMap { allowed[$0] }
            expires = notes.isEmpty ? nil : expiry
        } catch {
            if id == lease, accepts(), !Task.isCancelled { fail(error) }
        }
    }

    private func fail(_ failure: Error) {
        clear()
        switch failure {
        case ClientAPIError.notAuthenticated, ClientAPIError.rejected(401, _), ClientAPIError.rejected(403, _):
            needsLogin = true
            error = "連携先の閲覧権限を確認してください。"
        case ClientAPIError.rejected(_, "GRIDSPACE_PRIVATE_UNAVAILABLE"):
            needsLogin = true
            error = "連携先のデータを取得できません。アカウント連携と閲覧許可を確認してください。"
        case ClientAPIError.invalidResponse, is DecodingError:
            error = "連携先と取得したノートを確認できませんでした。"
        default: error = NativeClientSession.explain(failure)
        }
    }
}

struct NativePeerLibraryView: View {
    @ObservedObject var session: NativeClientSession
    let open: (ClientRoute) -> Void
    @Environment(\.scenePhase) private var scene
    @StateObject private var model = NativePeerLibraryModel()
    @State private var mode: NativePeerLibraryMode = .mentions
    @State private var draft = ""
    @State private var search = ""
    @State private var request = UUID()
    @State private var visible = false
    @State private var generation: UUID?

    private var filter: NativePeerLibraryQuery? { NativePeerLibraryQuery(mode, text: search) }
    private var active: Bool {
        visible && session.active && session.signedIn && generation == session.revision
    }

    var body: some View {
        List {
            Picker("種類", selection: $mode) {
                ForEach(NativePeerLibraryMode.allCases, id: \.self) { option in Text(option.title).tag(option) }
            }.pickerStyle(.segmented).accessibilityIdentifier("native-peer-library-mode")
            if mode == .search {
                HStack {
                    TextField("連携先のノートを検索", text: $draft)
                        .autocorrectionDisabled().textInputAutocapitalization(.never)
                        .submitLabel(.search).onSubmit { submit() }
                    Button("検索") { submit() }.disabled(NativePeerLibraryQuery(.search, text: draft) == nil)
                }
                if draft.unicodeScalars.count > 200 { Text("200文字以内で検索してください。").font(.caption) }
            }
            if !session.signedIn {
                Button("ログインして連携先を見る") { Task { await session.signIn() } }
            } else if active, let filter {
                if let error = model.error {
                    ClientErrorRow(message: error) { reload() }
                    if model.needsLogin {
                        Button("ログインを更新") { reset(); Task { await session.signIn() } }
                    }
                } else if model.query == filter, let peer = model.peer {
                    Section(peer.authority) {
                        ForEach(model.notes) { note in
                            if let channel = note.channelId, note.multiNoteKind == nil,
                               ["public", "home"].contains(note.visibility), note.belongs(to: channel, on: peer) {
                                let source = NativePeerSource(note: note, channel: channel, peer: peer,
                                                              local: session.origin, name: peer.authority + " / " + channel)
                                NativePeerChannelRow(envelope: source, session: session, open: open,
                                                     update: model.updateChannelNote, revoked: model.revoke, posted: reload)
                            } else {
                                NativePeerLibraryRow(note: note, session: session, open: open)
                            }
                        }
                        if model.notes.isEmpty, !model.busy { Text("ノートはありません").foregroundStyle(.secondary) }
                        if model.cursor != nil {
                            Button("もっと見る") {
                                let token = request
                                Task { await model.load(filter, more: true, api: session.api, accepts: { active && request == token }) }
                            }.disabled(model.busy)
                        }
                    }
                }
                if model.busy, model.notes.isEmpty { ProgressView("連携先を確認中") }
            }
        }
        .navigationTitle("連携先のノート").navigationBarTitleDisplayMode(.inline)
        .privacySensitive()
        .onAppear {
            visible = true
            if generation != session.revision { reset(); reload() }
            else {
                if let deadline = model.expires, deadline <= .now { model.expire(deadline) }
                request = UUID()
            }
        }
        .onDisappear { visible = false; request = UUID() }
        .onChange(of: scene == .background) { _ in request = UUID() }
        .onChange(of: session.revision) { _ in reset(); reload() }
        .onChange(of: session.active) { new in if new { reload() } else { reset() } }
        .onChange(of: mode) { _ in reset(); reload() }
        .onChange(of: draft) { value in if value.isEmpty, !search.isEmpty { reset() } }
        .refreshable { reload() }
        .task(id: request) { await monitor() }
        .task(id: model.expires) {
            guard let deadline = model.expires else { return }
            do { try await Task.sleep(until: deadline, clock: .continuous) } catch { return }
            model.expire(deadline)
        }
    }

    private func reset() {
        model.clear()
        generation = nil
        draft = ""
        search = ""
        request = UUID()
    }

    private func reload() {
        model.clear()
        generation = session.revision
        request = UUID()
    }

    private func submit() {
        guard NativePeerLibraryQuery(.search, text: draft) != nil else { return }
        search = draft
        reload()
    }

    private func monitor() async {
        guard active, scene != .background, !Task.isCancelled, let filter else { return }
        let token = request
        let api = session.api
        if model.query == filter, let deadline = model.expires, deadline > .now {
            await model.validate(api: api, accepts: { active && request == token })
        } else {
            await model.load(filter, more: false, api: api, accepts: { active && request == token })
        }
        while active, request == token, !Task.isCancelled, model.error == nil {
            do {
                try await Task.sleep(for: .seconds(15))
                // A pending "more" read must not suppress this validation cycle.
                while model.busy && active && request == token {
                    try await Task.sleep(for: .milliseconds(250))
                }
            } catch { return }
            guard active, request == token else { return }
            await model.validate(api: api, accepts: { active && request == token })
        }
    }
}

private struct NativePeerLibraryRow: View {
    let note: ClientPeerChannelNote
    @ObservedObject var session: NativeClientSession
    let open: (ClientRoute) -> Void
    @State private var expanded = false
    @State private var revealed = false

    private var visibility: String {
        if note.channelId != nil || note.conversationTarget != nil { return "チャンネル内" }
        switch note.visibility {
        case "public": return "パブリック"
        case "home": return "ホーム"
        case "followers": return "フォロワー"
        default: return "ダイレクト"
        }
    }
    private var detail: URL? { note.libraryURL(local: session.origin) }

    var body: some View {
        let mute = NativeNoteMute.match(note, account: session.user, local: session.origin)
        if mute == .hard {
            EmptyView()
        } else if !revealed, mute == .soft {
            Button("ミュートしたノートを表示") { revealed = true }
        } else {
            VStack(alignment: .leading, spacing: 8) {
                Text(verbatim: note.author.name ?? note.author.username).font(.headline)
                Text(verbatim: "@" + note.author.username + "@" + note.author.host).font(.caption).foregroundStyle(.secondary)
                HStack {
                    Label(visibility, systemImage: "lock")
                    NativeTime(note.createdAt)
                }.font(.caption).foregroundStyle(.secondary)
                if let cw = note.cw {
                    Text(verbatim: cw)
                    Button(expanded ? "閉じる" : "内容を表示") { expanded.toggle() }
                }
                if note.cw == nil || expanded {
                    if let text = note.text, !text.isEmpty { Text(verbatim: text) }
                    if note.renoteId != nil || note.gridspaceQuote != nil { Label("引用・リノート", systemImage: "arrow.2.squarepath") }
                    if !note.files.isEmpty { Label("添付ファイル \(note.files.count) 件", systemImage: "paperclip") }
                    if let poll = note.poll {
                        ForEach(poll.choices.indices, id: \.self) { i in
                            Text(verbatim: poll.choices[i].text + " · \(poll.choices[i].votes)票")
                        }
                    }
                    if let text = note.text, !text.isEmpty {
                        Button("本文をコピー") {
                            UIPasteboard.general.setItems([[UTType.utf8PlainText.identifier: text]],
                                options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(60)])
                        }
                    }
                }
                if let detail {
                    Button { open(.link(detail)) } label: { Label("ブラウザで詳細を見る", systemImage: "safari") }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .nativeNoteBackground(detail.map { url in { open(.link(url)) } })
            .buttonStyle(.borderless)
            .onChange(of: note.cw) { _ in expanded = false }
        }
    }
}
