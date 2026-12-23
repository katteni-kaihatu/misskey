// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI

struct NativeNoteClipsSection: View {
    let noteID: String
    @ObservedObject var session: NativeClientSession
    @StateObject private var request = NativeNoteRequest()
    @State private var result: NativeNoteClips?
    @Environment(\.openURL) private var openURL

    var body: some View {
        Section {
            Button("このノートを含む公開クリップ") { Task { await load() } }
                .disabled(request.busy)
            if request.busy { ProgressView() }
            if let result {
                ForEach(result.clips) { item in
                    Button { openURL.openWeb(item.url(origin: session.origin), on: session.origin) } label: {
                        VStack(alignment: .leading) {
                            Text(item.clip.name)
                            Text(item.user.handle).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
                if result.partial { Text("連携先のクリップを取得できませんでした。もう一度お試しください。").foregroundStyle(.secondary) }
                else if result.clips.isEmpty { Text("公開クリップはありません").foregroundStyle(.secondary) }
            }
            if let error = request.error { Text(error).foregroundStyle(.secondary) }
        }
    }

    private func load() async {
        result = await request.perform(session) { try await $0.noteClips(noteID) }
    }
}

struct NativeSavedNotesView: View {
    @ObservedObject var session: NativeClientSession
    let open: (ClientRoute) -> Void
    @State private var clip: NativeClip?
    @State private var choosing = false
    @Environment(\.openURL) private var openURL

    private func collectionLink(_ collection: NativeNoteCollection, icon: String) -> some View {
        NavigationLink {
            List {
                NativeNoteCollectionSection(collection: collection, session: session, open: open).id(session.revision)
            }
            .navigationTitle(collection.title)
            .navigationBarTitleDisplayMode(.inline)
        } label: { Label(collection.title, systemImage: icon) }
    }

    var body: some View {
        List {
            Section {
                Button { choosing = true } label: { Label("クリップを選択", systemImage: "paperclip") }
                if clip != nil { Button("お気に入りに戻る") { clip = nil } }
                Button("クリップをWeb版で管理") { openURL.openWeb(session.origin.url.appendingPathComponent(clip.map { "clips/" + $0.id } ?? "my/clips"), on: session.origin) }
                NavigationLink("ワードミュート設定") { NativeWordMuteSettings(session: session) }
            }
            Section("ノートを探す") {
                NavigationLink {
                    NativePeerLibraryView(session: session, open: open)
                } label: { Label("連携先のノート", systemImage: "link") }
                collectionLink(.mentions, icon: "at")
                collectionLink(.featured, icon: "flame")
                collectionLink(.polls, icon: "chart.bar")
                collectionLink(.hybrid, icon: "person.2")
                NavigationLink {
                    NativeMoreFeedsView(session: session, open: open)
                } label: { Label("リスト・アンテナ・その他のタイムライン", systemImage: "list.bullet") }
            }
            NativeNoteCollectionSection(collection: clip.map(NativeNoteCollection.clip) ?? .favorites, session: session, open: open)
                .id((clip?.id ?? "favorites") + session.revision.uuidString)
        }
        .navigationTitle(clip?.name ?? "お気に入り")
        .navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $choosing) {
            NavigationStack {
                NativeClipPicker(session: session, note: nil) { chosen in clip = chosen; choosing = false }
                    .toolbar { ToolbarItem(placement: .cancellationAction) { Button("閉じる") { choosing = false } } }
            }
        }
        .onChange(of: session.revision) { _ in clip = nil; choosing = false }
    }
}

struct NativeNoteCollectionSection: View {
    let collection: NativeNoteCollection
    @ObservedObject var session: NativeClientSession
    let open: (ClientRoute) -> Void
    @State private var notes: [ClientNote] = []
    @State private var cursor: String?
    @State private var ready = false
    @StateObject private var request = NativeNoteRequest()

    var body: some View {
        Section {
            ForEach(notes) { note in
                NativeNoteRow(note: note, session: session, open: open)
                    .swipeActions(allowsFullSwipe: false) {
                        switch collection {
                        case .favorites: Button("お気に入りを解除", role: .destructive) { remove(note) }
                        case .clip: Button("クリップから外す", role: .destructive) { remove(note) }
                        case .renotes, .featured, .mentions, .polls, .hybrid: EmptyView()
                        }
                    }
            }
            if let error = request.error {
                ClientErrorRow(message: error) { Task { await load(reset: true) } }
            } else if request.busy || !ready {
                ProgressView()
            } else if ready, notes.isEmpty {
                Text("ノートはありません").foregroundStyle(.secondary)
            } else if cursor != nil {
                Button("もっと見る") { Task { await load(reset: false) } }
            }
        } header: {
            HStack {
                Text(collection.title)
                Spacer()
                Button { Task { await load(reset: true) } } label: { Image(systemName: "arrow.clockwise") }
                    .accessibilityLabel("一覧を更新").disabled(request.busy)
            }
        }
        .task(id: session.revision) { if !ready { await load(reset: true) } }
        .onReceive(NotificationCenter.default.publisher(for: .nativeFavoriteRemoved, object: session)) { event in
            if case .favorites = collection, let id = event.userInfo?["id"] as? String { notes.removeAll { $0.id == id } }
        }
        .onReceive(NotificationCenter.default.publisher(for: .nativeClipNoteRemoved, object: session)) { event in
            if case .clip(let clip) = collection, let id = event.userInfo?["id"] as? String, event.userInfo?["clip"] as? String == clip.id {
                notes.removeAll { $0.id == id }
            }
        }
    }

    private func load(reset: Bool) async {
        let until = reset ? nil : cursor
        if let page = await request.perform(session, { try await $0.collectionNotes(collection, until: until) }) {
            notes = appendClientNotes(page.notes, to: reset ? [] : notes)
            cursor = page.cursor
            ready = true
        }
    }

    private func remove(_ note: ClientNote) {
        Task {
            let removed = await request.perform(session) { api in
                switch collection {
                case .favorites: try await api.setFavorite(false, note: note.id)
                case .clip(let clip): try await api.setClipped(false, note: note.id, clip: clip.id)
                case .renotes, .featured, .mentions, .polls, .hybrid: return false
                }
                return true
            }
            if removed == true { notes.removeAll { $0.id == note.id } }
        }
    }
}

extension Notification.Name {
    static let nativeFavoriteRemoved = Notification.Name("nativeFavoriteRemoved")
    static let nativeClipNoteRemoved = Notification.Name("nativeClipNoteRemoved")
}

/// With a note, choose a destination. Without one, browse saved clips.
struct NativeClipPicker: View {
    @ObservedObject var session: NativeClientSession
    let note: ClientNote?
    let chosen: (NativeClip) -> Void
    @StateObject private var request = NativeNoteRequest()
    @State private var clips: [NativeClip] = []
    @State private var cursor: String?
    @State private var name = ""
    @State private var description = ""
    @State private var isPublic = false
    @State private var existing: NativeClip?
    @State private var ready = false

    var body: some View {
        List {
            Section("新しいクリップ") {
                TextField("クリップ名", text: $name)
                TextField("説明（任意）", text: $description, axis: .vertical).lineLimit(1...4)
                Toggle("公開クリップにする", isOn: $isPublic)
                Button(note == nil ? "作成" : "作成して追加") { create() }
                    .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || name.utf16.count > 100 || description.utf16.count > 2048)
            }
            Section("自分のクリップ") {
                ForEach(clips) { clip in
                    Button { select(clip) } label: {
                        Label(clip.name, systemImage: clip.isPublic ? "globe" : "lock")
                    }
                    .accessibilityValue(clip.isPublic ? "公開クリップ" : "非公開クリップ")
                }
                if ready, clips.isEmpty { Text("クリップはありません").foregroundStyle(.secondary) }
                if cursor != nil { Button("もっと見る") { Task { await load() } } }
            }
            if request.busy { ProgressView() }
            if let error = request.error { ClientErrorRow(message: error) { Task { await load() } } }
        }
        .navigationTitle(note == nil ? "クリップ" : "クリップに追加")
        .disabled(request.busy)
        .task { if !ready { await load() } }
        .safeAreaInset(edge: .bottom) {
            if let existing {
                NativeActionNotice(text: "「\(existing.name)」に追加済みです", action: "外す") {
                    select(existing, add: false)
                }
                .disabled(request.busy)
                .task(id: existing.id) {
                    do { try await Task.sleep(for: .seconds(7)) } catch { return }
                    if self.existing?.id == existing.id { self.existing = nil }
                }
            }
        }
    }

    private func load() async {
        if let page = await request.perform(session, { try await $0.ownClips(until: cursor) }) {
            var ids = Set(clips.map(\.id))
            clips += page.filter { ids.insert($0.id).inserted }
            cursor = page.count == 30 && page.last?.id != cursor ? page.last?.id : nil
            ready = true
        }
    }

    private func create() {
        let title = name.trimmingCharacters(in: .whitespacesAndNewlines)
        Task {
            if let clip = await request.perform(session, { try await $0.createClip(name: title, description: description, isPublic: isPublic) }) {
                name = ""
                description = ""
                isPublic = false
                clips.insert(clip, at: 0)
                select(clip)
            }
        }
    }

    private func select(_ clip: NativeClip, add: Bool = true) {
        guard let note else { chosen(clip); return }
        existing = nil
        Task {
            let result = await request.perform(session) { api in
                do { try await api.setClipped(add, note: note.id, clip: clip.id); return true }
                catch ClientAPIError.rejected(_, "ALREADY_CLIPPED") where add { return false }
            }
            guard let result else { return }
            guard result else { existing = clip; return }
            if !add {
                NotificationCenter.default.post(name: .nativeClipNoteRemoved, object: session, userInfo: ["id": note.id, "clip": clip.id])
            }
            chosen(clip)
        }
    }
}
