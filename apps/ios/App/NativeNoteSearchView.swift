// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI

struct NativeNoteSearch: Equatable, Sendable {
    enum Scope: String, CaseIterable, Sendable {
        case text = "本文", local = "ローカル", community = "ぐりすぺ・れぞらぶ", server = "サーバー指定"
        case author = "投稿者指定", channel = "チャンネル指定", tags = "ハッシュタグ"
    }
    var scope = Scope.text
    var query = ""
    var author = ""
    var server = ""
    var channelID = ""
    var channelName = ""
    var start: Date?
    var end: Date?
    var withFiles = false
    var withPoll = false
    var withReplies = false
    var withRenotes = false

    var text: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }
    var tagGroups: [[String]] {
        text.components(separatedBy: "|").map { group in
            group.split(whereSeparator: { $0.isWhitespace }).map { tag in
                String(tag.hasPrefix("#") ? tag.dropFirst() : tag)
            }
        }
    }
    var issue: String? {
        if let start, let end, start >= end { return "終了日時は開始日時より後にしてください。" }
        if text.isEmpty { return "検索語を入力してください。" }
        switch scope {
        case .tags:
            guard tagGroups.allSatisfy({ !$0.isEmpty && $0.allSatisfy { (1...128).contains($0.unicodeScalars.count) } }) else {
                return "タグを1〜128文字で入力してください。"
            }
        case .author:
            if author.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "投稿者を指定してください。" }
        case .server:
            if (try? ServerOrigin(server)) == nil { return "サーバー名を入力してください。" }
        case .channel:
            if !ClientFeedTab.validChannelID(channelID) { return "チャンネルを選択してください。" }
        case .community:
            if text.unicodeScalars.count > 200 { return "連携先を含む検索は200文字以内です。" }
        default: break
        }
        return nil
    }
    var endpoint: String {
        switch scope {
        case .community: "gridspace/search"
        case .tags: "notes/search-by-tag"
        default: "notes/search"
        }
    }

    func parameters(origin: ServerOrigin, user: ClientUser?, cursor: String?) throws -> [String: Any] {
        guard issue == nil else { throw ClientAPIError.invalidResponse }
        var body: [String: Any] = ["limit": 20]
        if let cursor { body[scope == .community ? "cursor" : "untilId"] = cursor }
        if scope == .tags {
            body["query"] = tagGroups
            if withFiles { body["withFiles"] = true }
            if withPoll { body["poll"] = true }
            if withReplies { body["reply"] = true }
            if withRenotes { body["renote"] = true }
            if let start { body["sinceDate"] = Int(start.timeIntervalSince1970 * 1000) }
            if let end, cursor == nil { body["untilDate"] = Int(end.timeIntervalSince1970 * 1000) }
            return body
        }
        body["query"] = text
        if let start { body["rangeStartAt"] = Int(start.timeIntervalSince1970 * 1000) }
        if let end { body["rangeEndAt"] = Int(end.timeIntervalSince1970 * 1000) }
        switch scope {
        case .community: body["kind"] = "notes"
        case .channel: body["channelId"] = channelID
        case .local: body["host"] = "."
        case .server:
            let remote = try ServerOrigin(server)
            body["host"] = remote == origin ? "." : remote.authority
        case .author:
            guard let user else { throw ClientAPIError.invalidResponse }
            body["host"] = user.host ?? "."
            body["userId"] = user.id
        default: break
        }
        return body
    }
}

private struct NativeSearchPage: Decodable, Sendable {
    let notes: [ClientNote]
    let cursor: String?
    let peerAvailable: Bool
}

extension NativeAPI {
    fileprivate func findNotes(_ search: NativeNoteSearch, cursor: String?) async throws -> NativeSearchPage {
        var author: ClientUser?
        if search.scope == .author {
            let value = search.author.trimmingCharacters(in: .whitespacesAndNewlines)
            let parts = (value.hasPrefix("@") ? String(value.dropFirst()) : value).split(separator: "@", omittingEmptySubsequences: false)
            guard (1...2).contains(parts.count), !parts.contains(where: \.isEmpty) else { throw ClientAPIError.invalidResponse }
            let host = parts.count == 2 ? try ServerOrigin(String(parts[1])) : nil
            author = try await user(username: String(parts[0]), host: host == origin ? nil : host?.authority)
        }
        let body = try search.parameters(origin: origin, user: author, cursor: cursor)
        let page: NativeSearchPage
        if search.scope == .community {
            page = try await request(search.endpoint, body)
        } else {
            let notes: [ClientNote] = try await request(search.endpoint, body)
            page = NativeSearchPage(notes: notes, cursor: notes.count == 20 ? notes.last?.id : nil, peerAvailable: true)
        }
        return NativeSearchPage(notes: try await prepareLiveNotes(page.notes),
            cursor: page.cursor == cursor ? nil : page.cursor, peerAvailable: page.peerAvailable)
    }
}

struct NativeNoteSearchView: View {
    @ObservedObject var session: NativeClientSession
    let open: (ClientRoute) -> Void
    @State private var search: NativeNoteSearch
    @State private var results: [ClientNote] = []
    @State private var cursor: String?
    @State private var partial = false
    @State private var error: String?
    @State private var busy = false
    @State private var completed = false
    @State private var filters = false
    @State private var request = UUID()
    init(session: NativeClientSession, initialQuery: String = "", open: @escaping (ClientRoute) -> Void) {
        self.session = session; self.open = open
        _search = State(initialValue: NativeNoteSearch(scope: initialQuery.hasPrefix("#") ? .tags : .text, query: initialQuery))
    }
    var body: some View {
        List {
            HStack {
                Button { filters = true } label: {
                    Label(search.scope == .channel && !search.channelName.isEmpty ? search.channelName : search.scope.rawValue,
                          systemImage: "line.3.horizontal.decrease.circle")
                }.accessibilityLabel("検索条件 " + search.scope.rawValue)
                Spacer()
                Button("検索") { Task { await load() } }.disabled(busy || search.text.isEmpty)
            }.buttonStyle(.borderless)
            if search.scope == .tags {
                Text("複数のタグは空白で「すべて」、| で「いずれか」を検索します。").font(.caption).foregroundStyle(.secondary)
            } else if search.scope == .community {
                Text("連携先を含む通常ノートを検索します。").font(.caption).foregroundStyle(.secondary)
            }
            if !search.text.isEmpty, let issue = search.issue { Text(issue).foregroundStyle(.secondary) }
            if let error { ClientErrorRow(message: error) { Task { await load(next: cursor != nil) } } }
            if partial { ClientErrorRow(message: "連携先の結果を取得できませんでした。") { Task { await load() } } }
            ForEach(results) { note in NativeNoteRow(note: note, session: session, open: open) }
            if busy { ProgressView() }
            else if completed && results.isEmpty && error == nil && !partial { Text("該当するノートがありません。").foregroundStyle(.secondary) }
            if !busy && !partial && error == nil && cursor != nil {
                Button("さらに読み込む") { Task { await load(next: true) } }
            }
        }
        .listStyle(.plain)
        .searchable(text: $search.query, placement: .navigationBarDrawer(displayMode: .always), prompt: "ノートを検索")
        .onSubmit(of: .search) { Task { await load() } }
        .onChange(of: search) { _ in reset() }
        .onChange(of: session.revision) { _ in reset() }
        .task { if !search.text.isEmpty && !completed && !busy { await load() } }
        .onDisappear { request = UUID(); busy = false }
        .sheet(isPresented: $filters) {
            NativeSearchFilters(session: session, search: $search)
        }
    }
    private func reset() {
        request = UUID(); busy = false; results = []; cursor = nil; partial = false; error = nil; completed = false
    }
    private func load(next: Bool = false) async {
        guard session.active, search.issue == nil, !busy else { return }
        if !next { reset() }
        let revision = session.revision, id = UUID(), snapshot = search
        request = id; busy = true; error = nil
        defer { if request == id { busy = false } }
        do {
            let page = try await session.api.findNotes(snapshot, cursor: cursor)
            guard session.accepts(revision), request == id, snapshot == search else { return }
            results = appendClientNotes(page.notes, to: results)
            partial = !page.peerAvailable; cursor = page.cursor; completed = true
        } catch {
            guard session.accepts(revision), request == id, !(await session.invalidateIfUnauthorized(error, generation: revision)), request == id else { return }
            self.error = NativeClientSession.explain(error)
        }
    }
}

private struct NativeSearchFilters: View {
    @ObservedObject var session: NativeClientSession
    @Binding var search: NativeNoteSearch
    @Environment(\.dismiss) private var dismiss
    @StateObject private var channels = NativeChannelBrowserModel()
    @State private var input = ""
    var body: some View {
        NavigationStack {
            Form {
                Picker("検索範囲", selection: $search.scope) {
                    ForEach(NativeNoteSearch.Scope.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                }
                switch search.scope {
                case .server:
                    TextField("example.com", text: $search.server).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                case .author:
                    TextField("@ユーザー名 または @user@host", text: $search.author).textInputAutocapitalization(.never).autocorrectionDisabled()
                    if let me = session.user { Button("自分を指定") { search.author = me.handle } }
                case .tags:
                    Toggle("添付あり", isOn: $search.withFiles)
                    Toggle("投票あり", isOn: $search.withPoll)
                    Toggle("返信のみ", isOn: $search.withReplies)
                    Toggle("リノート・引用のみ", isOn: $search.withRenotes)
                case .channel: channelPicker
                default: EmptyView()
                }
                Section("投稿日時") {
                    datePicker("開始", value: $search.start)
                    datePicker("終了", value: $search.end)
                }
                Button("絞り込みをリセット") { search = NativeNoteSearch(query: search.query) }
            }
            .navigationTitle("検索条件").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("完了") { dismiss() } } }
            .onDisappear { channels.clear() }
        }
    }
    @ViewBuilder private var channelPicker: some View {
        if !search.channelName.isEmpty { Label(search.channelName, systemImage: "checkmark") }
        TextField("チャンネル名", text: $input)
            .onChange(of: input) { _ in channels.clear() }
            .onSubmit { Task { await fetch(reset: true) } }
        Button("チャンネルを探す") { Task { await fetch(reset: true) } }.disabled(channels.loading || input.isEmpty)
        if channels.loading { ProgressView() }
        if let error = channels.error { Text(error).foregroundStyle(.red) }
        ForEach(channels.channels) { channel in
            Button(channel.name) { search.channelID = channel.id; search.channelName = channel.name; channels.clear() }
        }
        if channels.hasMore { Button("さらに読み込む") { Task { await fetch(reset: false) } } }
    }
    private func fetch(reset: Bool) async {
        let revision = session.revision
        await channels.load(query: input, reset: reset, api: session.api, accepts: { session.accepts(revision) })
    }
    @ViewBuilder private func datePicker(_ label: String, value: Binding<Date?>) -> some View {
        Toggle(label + "日時", isOn: Binding(get: { value.wrappedValue != nil }, set: { value.wrappedValue = $0 ? Date() : nil }))
        if value.wrappedValue != nil {
            DatePicker(label, selection: Binding(get: { value.wrappedValue ?? Date() }, set: { value.wrappedValue = $0 }))
        }
    }
}
