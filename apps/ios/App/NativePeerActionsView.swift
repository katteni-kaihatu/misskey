// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI

struct NativePeerMenuState: Decodable, Sendable {
    struct Clip: Decodable, Identifiable, Sendable { let id: String; let name: String }
    struct Translation: Decodable, Sendable { let text: String }
    let actorUri: String
    let canWrite: Bool
    let isOwn: Bool
    let isFavorited: Bool
    let isMutedThread: Bool
    let clips: [Clip]
    let translation: Translation?
    let clipError: String?
}

enum NativePeerMenuAction: String {
    case state, favorite, unfavorite, clips, translate, report
    case mute = "mute-thread", unmute = "unmute-thread"
    case create = "clip-create", add = "clip-add", remove = "clip-remove"
}

extension NativeAPI {
    func peerMenu(_ source: NativePeerSource, _ action: NativePeerMenuAction, previous: NativePeerMenuState?,
                  value: String = "") async throws -> NativePeerMenuState {
        guard source.local == origin, source.peer != origin, source.supportsLinkedMenu,
              ClientFeedTab.validPeerID(source.note.id), ClientFeedTab.validPeerID(source.channel) else { throw ClientAPIError.invalidResponse }
        var body: [String: Any] = ["action": action.rawValue, "channelId": source.channel, "noteId": source.note.id]
        let expectedActor: String
        if action == .state {
            let prepared = try await peerReaction(source.note, channel: source.channel, peer: source.peer)
            guard prepared.note.uri == source.note.uri, prepared.note.author.uri == source.note.author.uri else {
                throw ClientAPIError.invalidResponse
            }
            expectedActor = prepared.account.uri
        } else {
            guard let previous, previous.canWrite else { throw ClientAPIError.notAuthenticated }
            expectedActor = previous.actorUri
        }
        guard let actor = URL(string: expectedActor), source.peer.contains(actor),
              ClientFeedTab.validPeerID(actor.lastPathComponent),
              expectedActor == source.peer.url.appendingPathComponent("users/" + actor.lastPathComponent).absoluteString else {
            throw ClientAPIError.notAuthenticated
        }
        if (action == .create || action == .add) && source.note.canQuoteOutside != true {
            throw ClientAPIError.invalidResponse
        }
        try Task.checkCancellation()
        body["expectedActorUri"] = expectedActor
        switch action {
        case .translate: body["targetLang"] = "ja"
        case .report:
            guard previous?.isOwn == false, (1...1800).contains(value.utf16.count) else { throw ClientAPIError.invalidResponse }
            body["comment"] = value
        case .create:
            guard (1...100).contains(value.utf16.count) else { throw ClientAPIError.invalidResponse }
            body["name"] = value
            body["isPublic"] = false
        case .add, .remove:
            guard ClientFeedTab.validPeerID(value), previous?.clips.contains(where: { $0.id == value }) == true else { throw ClientAPIError.invalidResponse }
            body["clipId"] = value
        default: break
        }
        let result: NativePeerMenuState = try await request("gridspace/note-menu", body, requiresAccount: true)
        guard result.actorUri == expectedActor,
              Set(result.clips.map(\.id)).count == result.clips.count else { throw ClientAPIError.invalidResponse }
        return result
    }
}

struct NativePeerActionsView: View {
    let source: NativePeerSource
    @ObservedObject var session: NativeClientSession
    @Environment(\.dismiss) private var dismiss
    @StateObject private var request = NativeNoteRequest()
    @State private var state: NativePeerMenuState?
    @State private var confirmReport = false
    @Environment(\.openURL) private var openURL
    @State private var report = ""
    @State private var message: String?
    @State private var translation: String?
    @State private var showingClips = false
    var body: some View {
        NavigationStack {
            Form {
                Section(source.name) {
                    if let state {
                        Label("連携先のアカウントで操作", systemImage: "person.crop.circle")
                        Text(state.actorUri).font(.caption).foregroundStyle(.secondary)
                    }
                    if request.busy { ProgressView() }
                    if let error = request.error {
                        Text(error)
                        Button("状態を再取得") { run(.state) }
                    }
                    if let message { Text(message).foregroundStyle(.secondary) }
                }
                if let state {
                    if state.canWrite {
                        Section {
                            Button(state.isFavorited ? "お気に入りを解除" : "お気に入りに追加") { run(state.isFavorited ? .unfavorite : .favorite) }
                            Button(state.isMutedThread ? "スレッドのミュートを解除" : "スレッドをミュート") { run(state.isMutedThread ? .unmute : .mute) }
                        }
                        Button("クリップを選ぶ") { showingClips = true }
                            .accessibilityIdentifier("native-peer-clips")
                    }
                    Section {
                        Button("日本語に翻訳") { run(.translate) }.disabled(!state.canWrite)
                            .accessibilityIdentifier("native-peer-translate")
                        if let translation { Text(translation).textSelection(.enabled) }
                    }
                    if state.canWrite && !state.isOwn && !source.canDelete(owner: session.accountID) {
                        Section("連携先の管理者に通報") {
                            TextField("通報理由", text: $report, axis: .vertical).lineLimit(2...6)
                            Button("通報内容を確認", role: .destructive) { confirmReport = true }
                                .disabled(report.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || report.utf16.count > 1800)
                        }
                    }
                }
                Button("Web版でノートを開く") { openURL.openWeb(source.url, on: session.origin) }
            }
            .disabled(request.busy)
            .navigationTitle("連携先のノート")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("閉じる") { dismiss() } } }
            .sheet(isPresented: $showingClips) {
                if let state {
                    NativePeerClipPicker(source: source, session: session, initial: state)
                        .presentationDetents([.medium, .large])
                        .presentationDragIndicator(.visible)
                }
            }
            .alert("この投稿を通報しますか？", isPresented: $confirmReport) {
                Button("通報する", role: .destructive) { run(.report, value: report) }
                Button("キャンセル", role: .cancel) {}
            } message: { Text(report) }
            .task { await perform(.state) }
            .onChange(of: session.revision) { _ in dismiss() }
        }
    }
    private func run(_ action: NativePeerMenuAction, value: String = "") { Task { await perform(action, value: value) } }
    private func perform(_ action: NativePeerMenuAction, value: String = "") async {
        message = nil
        guard let result = await request.perform(session, { api in
            try await api.peerMenu(source, action, previous: action == .state ? nil : state, value: value)
        }) else { return }
        state = result
        switch action {
        case .report: report = ""; message = "通報しました。"
        case .translate: translation = result.translation?.text
        default: break
        }
    }
}

private struct NativePeerClipPicker: View {
    let source: NativePeerSource
    @ObservedObject var session: NativeClientSession
    let initial: NativePeerMenuState
    @Environment(\.dismiss) private var dismiss
    @StateObject private var request = NativeNoteRequest()
    @State private var listing: NativePeerMenuState?
    @State private var name = ""
    @State private var notice: String?
    // The API lists clips without membership. Only reflect acknowledged changes.
    @State private var membership: [String: Bool] = [:]
    private var canAdd: Bool { source.note.canQuoteOutside == true }
    private var title: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        NavigationStack {
            List {
                if let listing, listing.canWrite {
                    Section {
                        ForEach(listing.clips) { clip in
                            HStack {
                                Text(verbatim: clip.name)
                                Spacer()
                                if canAdd {
                                    if membership[clip.id] == true {
                                        Label("追加済み", systemImage: "checkmark").font(.caption)
                                    } else {
                                        Button("追加") { run(.add, clip.id) }
                                            .accessibilityLabel("「\(clip.name)」に追加")
                                    }
                                }
                                Button("外す", role: .destructive) { run(.remove, clip.id) }
                                    .disabled(membership[clip.id] == false)
                                    .accessibilityLabel("「\(clip.name)」から外す")
                            }.buttonStyle(.borderless)
                        }
                        if listing.clips.isEmpty { Text("クリップはありません").foregroundStyle(.secondary) }
                    } footer: {
                        if !canAdd { Text("このノートは外す操作のみ可能です。外すと再追加できません。") }
                    }
                    if canAdd {
                        Section {
                            TextField("新しい非公開クリップ名", text: $name)
                            Button("作成して追加") { run(.create, title) }
                                .disabled(title.isEmpty || title.utf16.count > 100)
                        }
                    }
                } else if listing != nil { Text("クリップを変更する権限がありません。") }
                if request.busy { ProgressView() }
            }
            .disabled(request.busy)
            .navigationTitle("連携先の非公開クリップ")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("閉じる") { dismiss() } } }
            .safeAreaInset(edge: .bottom) {
                if let error = request.error {
                    NativeActionNotice(text: error, action: "一覧を更新") { run(.clips) }
                }
            }
            .nativeNotice($notice)
            .task { await load() }
            .onChange(of: session.revision) { _ in dismiss() }
        }
    }

    private func load() async {
        listing = await request.perform(session) { try await $0.peerMenu(source, .clips, previous: initial) }
    }

    private func run(_ action: NativePeerMenuAction, _ value: String = "") {
        guard !request.busy else { return }
        notice = nil
        Task {
            if action == .clips { await load(); return }
            guard let listing, let result = await request.perform(session, { api in
                try await api.peerMenu(source, action, previous: listing, value: value)
            }) else { return }
            if let error = result.clipError {
                if error == "already-added" { membership[value] = true; notice = "追加済みです。" }
                else { notice = "クリップの上限に達しました。" }
            } else if action == .create {
                name = ""
                notice = "クリップを作成して追加しました。"
                await load()
            } else {
                membership[value] = action == .add
                notice = action == .add ? "クリップに追加しました。" : "クリップから外しました。"
            }
        }
    }
}
