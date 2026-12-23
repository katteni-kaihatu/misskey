// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI

struct NativePeerChannelRenoteView: View {
    let source: NativePeerSource
    let intent: NativePeerIntent
    @ObservedObject var session: NativeClientSession
    let generation: UUID
    let posted: () -> Void
    @State private var destination: NativePostDestinations.Channel?
    @State private var destinationNotice: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        Group {
            if let destination {
                NativePeerPostView(source: source, intent: intent, external: false, session: session,
                                   generation: generation, posted: posted, destination: destination)
            } else {
                NativeDestinationPicker(session: session, selection: .constant(.init(includeDefault: false)),
                                        visibility: "public", chooseChannel: { item in
                    guard source.permitsDestination(item), item.peer == nil || item.channelID != source.channel else {
                        destinationNotice = "元のチャンネルとは別の投稿先を選んでください。"
                        return
                    }
                    destination = item
                })
                .nativeNotice($destinationNotice)
            }
        }
        .onChange(of: session.revision) { _ in dismiss() }
    }
}

struct NativePeerPostView: View {
    let source: NativePeerSource
    let intent: NativePeerIntent
    let external: Bool
    @ObservedObject var session: NativeClientSession
    let generation: UUID
    let posted: () -> Void
    var destination: NativePostDestinations.Channel? = nil
    @Environment(\.dismiss) private var dismiss
    @State private var receipt: NativePeerReceipt?
    @State private var text = ""
    @State private var cw = ""
    @State private var useCW = false
    @State private var visibility = "home"
    @State private var options = NativeComposeOptions()
    @State private var busy = false
    @State private var uncertain = false
    @State private var error: String?
    @State private var login = false
    @Environment(\.openURL) private var openURL
    @State private var emoji = false
    @State private var requestID = UUID()
    @StateObject private var attachments = NativeAttachments(files: NativeAttachmentFiles(testing: AppSession.isTesting))
    @StateObject private var uploads = NativePeerUploads()
    @State private var photoPanel = false
    @FocusState private var editingText: Bool
    @State private var camera = false
    @State private var picker: NativeAttachmentPickerKind?
    @State private var editing: NativeAttachmentDraft?
    @State private var sentIDs: [String] = []
    @State private var closed = false
    @State private var scope: NativePeerDraftScope?
    @State private var lastSaved: NativeDraft?
    private var drafts: NativeDraftStore { .current() }
    private var draft: NativeDraft {
        var entries = attachments.entries
        for index in entries.indices where uploads.pending.contains(entries[index].id) ||
            (entries[index].driveID == nil && uploads.isUploaded(entries[index])) {
            // A peer Drive upload must never be retried silently on reopening.
            entries[index].outcomeUnknown = true
        }
        return NativeDraft(text: text, cw: cw, useCW: useCW, visibility: visibility,
                           outcomeUnknown: uncertain, attachments: entries, requestID: requestID, options: options)
    }
    private var hasDraft: Bool {
        !text.isEmpty || !cw.isEmpty || useCW || !attachments.entries.isEmpty || uncertain ||
            options != NativeComposeOptions() || visibility != "home"
    }
    private var canAttach: Bool {
        if !delegated { return true }
        guard let owner = session.accountID, let receipt else { return false }
        return receipt.canReply && receipt.canAttach && receipt.account.uri == source.local.url.appendingPathComponent("users/" + owner).absoluteString
    }
    private var maxBytes: Int {
        if delegated { return NativePeerUploadTarget.maximumBytes }
        let megabytes = session.user?.policies?.maxFileSizeMb ?? 30
        return megabytes > 0 && megabytes <= Int.max / 1048576 ? megabytes * 1048576 : 0
    }
    private var active: Bool { !closed && session.accepts(generation) && session.accountID != nil && session.origin == source.local }
    private var locked: Bool { busy || uncertain || scope == nil || attachments.busy || !active }
    private var delegated: Bool {
        if let destination { return source.original && destination.peer != nil }
        return !external && (source.original || intent == .reply)
    }
    private var maxLength: Int { receipt?.maxTextLength ?? 3000 }
    private var valid: Bool {
        !photoPanel && !locked && (!delegated || receipt?.canReply == true) && !uploads.unresolved(attachments.entries) && !attachments.entries.contains(where: \.outcomeUnknown) &&
        (attachments.entries.isEmpty || (intent != .renote && canAttach)) &&
        (intent == .renote || !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || options.pollEnabled || !attachments.entries.isEmpty) &&
        text.unicodeScalars.count <= maxLength && (!useCW || cw.unicodeScalars.count <= 100) && options.issue(visibility: "public") == nil
    }
    var body: some View {
        NavigationStack {
            Form {
                Section("投稿先") {
                    if external {
                        Label("通常の投稿先 · 連合なし", systemImage: "house")
                        Picker("公開範囲", selection: $visibility) {
                            Text("ホーム").tag("home")
                            Text("フォロワー").tag("followers")
                        }
                    } else {
                        Label(destination?.label ?? source.name, systemImage: "number")
                        Text(intent == .reply && !source.original ? "元のマルチチャンネル投稿と同じ会話に返信します。" : "このチャンネル内に投稿します。").font(.caption)
                    }
                    if let account = receipt?.account {
                        Text("投稿名義  @" + account.username + "@" + account.host)
                    } else if !delegated, let user = session.user {
                        Text("投稿名義  " + user.handle + " · " + source.local.authority)
                    } else if busy { ProgressView("投稿名義を確認中") }
                }
                Section("対象のノート") {
                    Text("@" + source.note.author.username + "@" + source.note.author.host).font(.caption)
                    Text(source.note.cw ?? source.note.text ?? "添付・投票").lineLimit(4)
                }
                if intent != .renote {
                    Section {
                        Toggle("内容を隠す", isOn: $useCW)
                        if useCW { TextField("注釈", text: $cw).focused($editingText) }
                        TextEditor(text: $text).focused($editingText).frame(minHeight: 100).accessibilityIdentifier("native-peer-post-text")
                            .overlay(alignment: .topLeading) {
                                if text.isEmpty {
                                    Text(intent == .reply ? "返信を書く" : "コメントを追加")
                                        .foregroundStyle(.secondary).padding(.top, 8).padding(.leading, 5).allowsHitTesting(false)
                                }
                            }
                        HStack {
                            Button { emoji = true } label: { Label("絵文字", systemImage: "face.smiling") }
                            if canAttach { attachmentMenu }
                            Spacer()
                            Text("\(text.unicodeScalars.count) / \(maxLength)").font(.caption).foregroundStyle(.secondary)
                        }.buttonStyle(.borderless)
                        if !attachments.entries.isEmpty { attachmentStrip }
                        if attachments.entries.contains(where: \.outcomeUnknown) {
                            Text("送信済みの可能性がある添付があります。ドライブを確認し、該当する添付を外してから選び直してください。").font(.caption)
                        }
                        if delegated, receipt != nil {
                            if canAttach {
                                Text("連携先の添付は1件16 MBまで、最大16件です。").font(.caption).foregroundStyle(.secondary)
                            } else {
                                Text("この投稿名義では添付できません。").font(.caption)
                                Button("Web版で確認") { openURL.openWeb(source.url, on: session.origin) }
                            }
                        }
                        if let status = attachments.status ?? uploads.progress {
                            HStack { ProgressView(); Text(status).font(.caption) }
                        }
                        if let issue = attachments.error {
                            Text(issue).font(.caption).foregroundStyle(.red)
                            Button("Web版で確認") { openURL.openWeb(source.url, on: session.origin) }
                        }
                    }
                    NativeComposePollEditor(options: $options)
                    if let issue = options.issue(visibility: "public") { Text(issue).font(.caption).foregroundStyle(.secondary) }
                }
            }
            .disabled(locked)
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if !photoPanel, error != nil {
                    VStack {
                        if let error { Text(error).font(.callout).foregroundStyle(.secondary) }
                        if login { Button("権限を更新してログイン") { close(); Task { await session.signIn() } } }
                        if uncertain && !external { Button("送信結果を確認") { Task { await send(status: true) } }.disabled(busy) }
                        Button("Web版でノートを開く") { openURL.openWeb(source.url, on: session.origin) }.font(.callout)
                    }.padding(10).frame(maxWidth: .infinity).background(.regularMaterial)
                }
            }
            .modifier(NativePhotoSheet(presented: $photoPanel, limit: 16 - attachments.entries.count, albums: {
                if !locked, canAttach { picker = .photos }
            }) { sources in
                guard !locked, canAttach else { return }
                attachments.importPhotos(sources, maximum: maxBytes, persist: {})
            })
            .animation(.easeInOut(duration: 0.25), value: photoPanel)
            .navigationTitle(intent.rawValue)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("閉じる") {
                        if hasDraft, scope != nil {
                            saveDraft()
                            guard lastSaved == draft else { return }
                        }
                        close()
                    }.disabled(busy || attachments.busy)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("送信") { Task { await send() } }.disabled(!valid).accessibilityIdentifier("native-peer-send")
                }
            }
            .interactiveDismissDisabled(busy || attachments.busy || (hasDraft && lastSaved != draft))
            .onChange(of: draft) { _ in if !busy { saveDraft() } }
            .onChange(of: session.revision) { _ in close() }
            .onDisappear {
                if !camera && picker == nil && editing == nil && !emoji { cleanup() }
            }
            .task { await prepare() }
            .fullScreenCover(isPresented: $camera) {
                NativeCameraView { capture in
                    camera = false
                    guard let capture, !locked, canAttach else { return }
                    attachments.importCapture(capture, maximum: maxBytes, persist: saveDraft)
                }
            }
            .sheet(item: $picker, content: pickerContent)
            .sheet(item: $editing) { entry in
                NativeAttachmentEditor(entry: attachments.binding(for: entry),
                    editable: !locked && !uploads.isUploaded(entry) && !uploads.pending.contains(entry.id))
            }
            .sheet(isPresented: $emoji) {
                NativeEmojiPicker(session: session, noteID: nil, currents: [], choose: { choice in
                    text += choice.value; emoji = false
                }, remove: { _ in })
            }
        }
    }

    private var attachmentMenu: some View {
        Menu {
            Button("カメラで撮影", systemImage: "camera") { camera = true }
            Button("写真・動画", systemImage: "photo") {
                editingText = false
                photoPanel = true
            }
            Button("ファイル", systemImage: "doc") { picker = .files }
            if !delegated { Button("ドライブ", systemImage: "externaldrive") { picker = .drive } }
        } label: { Label("添付", systemImage: "paperclip") }
            .disabled(photoPanel || attachments.entries.count >= 16).accessibilityIdentifier("native-peer-attachments")
    }

    private var attachmentStrip: some View {
        NativeAttachmentStrip(count: attachments.entries.count) {
            HStack(spacing: 10) {
                ForEach(attachments.entries) { entry in
                    NativeAttachmentCard(entry: entry, index: (attachments.entries.firstIndex(of: entry) ?? 0) + 1,
                        files: attachments.files, session: session, editable: !locked,
                        edit: { editing = entry }, remove: {
                            attachments.remove(entry.id, persist: {})
                            if !uploads.unresolved(attachments.entries) { error = nil }
                        }, earlier: { move(entry, offset: -1) }, later: { move(entry, offset: 1) })
                }
            }
        }
    }

    private func move(_ entry: NativeAttachmentDraft, offset: Int) {
        guard !locked, let i = attachments.entries.firstIndex(of: entry), attachments.entries.indices.contains(i + offset) else { return }
        attachments.entries.swapAt(i, i + offset)
    }

    @ViewBuilder private func pickerContent(_ kind: NativeAttachmentPickerKind) -> some View {
        switch kind {
        case .photos:
            NativePhotoPicker(limit: 16 - attachments.entries.count) { providers in
                picker = nil
                guard !locked, canAttach, !providers.isEmpty else { return }
                attachments.importPhotos(providers.map(PhotoSource.provider), maximum: maxBytes, persist: {})
            }
        case .files:
            NativeFilePicker { urls in
                picker = nil
                guard !locked, canAttach, !urls.isEmpty else { return }
                attachments.importURLs(urls, maximum: maxBytes, persist: {})
            }
        case .drive:
            NativeDrivePicker(session: session, browsing: false) { file in
                picker = nil
                guard !locked, !delegated else { return }
                attachments.addDriveFile(file, persist: {})
            }
        }
    }

    private func saveDraft() {
        guard let scope, active else { return }
        session.editingDraft = nil
        guard hasDraft else { lastSaved = nil; scope.remove(drafts); return }
        let snapshot = draft
        guard scope.write(snapshot, to: drafts) else {
            lastSaved = nil
            error = "端末の下書きを保存できませんでした。"
            return
        }
        lastSaved = snapshot
        session.editingDraft = NativeSavedDraft(store: drafts, origin: scope.origin, owner: scope.owner,
                                               reply: scope.key, snapshot: snapshot)
    }

    private func close(discard: Bool = false) {
        guard !closed else { return }
        if discard {
            session.editingDraft = nil
            scope?.remove(drafts)
            let ids = attachments.entries.map(\.id), files = attachments.files
            Task { await files.remove(ids) }
        }
        cleanup()
        dismiss()
    }

    private func cleanup() {
        guard !closed else { return }
        closed = true
        camera = false; picker = nil; editing = nil
        attachments.cancel()
    }

    private func restore(actor: String) throws {
        guard let owner = session.accountID, active, scope == nil else { return }
        let key = NativePeerDraftScope(source: source, owner: owner, actor: actor, intent: intent, external: external, destination: destination)
        if let saved = try key.read(drafts) {
            text = saved.text; cw = saved.cw; useCW = saved.useCW
            visibility = saved.visibility; options = saved.options
            attachments.entries = saved.attachments
            requestID = saved.requestID ?? UUID()
            uncertain = saved.outcomeUnknown
            if uncertain { error = "送信結果が不明です。再投稿する前に投稿先をご確認ください。" }
        }
        scope = key
        if hasDraft { saveDraft() }
    }

    private func prepare() async {
        guard active, scope == nil else { return }
        session.beginDraft()
        busy = true
        defer { busy = false }
        do {
            if !delegated {
                try restore(actor: source.local.url.absoluteString)
                return
            }
            let info = try await session.api.delegatedPost(source, intent: intent, destination: destination)
            guard session.accepts(generation) else { return }
            receipt = info
            try restore(actor: info.account.uri)
            if !info.canReply { error = "この名義では投稿できません。連携先の書き込み権限をご確認ください。" }
        } catch { failed(error, sending: false) }
    }

    private func failed(_ failure: Error, sending: Bool) {
        if case ClientAPIError.rejected(let status, let code) = failure, status < 500, status != 408 {
            login = status == 401 || code == "PERMISSION_DENIED"
            error = login ? "この操作にはログイン権限の更新が必要です。" : "投稿先または投稿名義を確認できませんでした。Web版でも確認できます。"
        } else if sending {
            uncertain = true
            error = "送信結果が不明です。再投稿する前に投稿先をご確認ください。"
        } else { error = "投稿先を確認できませんでした。Web版でも確認できます。" }
    }

    private func resolveFiles(api: NativeAPI, owner: String) async throws -> [String] {
        guard !attachments.entries.isEmpty else { return [] }
        var target: NativePeerUploadTarget?
        if delegated {
            guard let actor = receipt?.account.uri else { throw ClientAPIError.invalidResponse }
            let fresh = try await api.delegatedPost(source, intent: intent, destination: destination)
            guard active, session.accountID == owner, fresh.maxTextLength >= text.unicodeScalars.count else {
                throw ClientAPIError.invalidResponse
            }
            target = try NativePeerUploadTarget(source: source, owner: owner, expectedActor: actor, receipt: fresh, destination: destination)
        }
        return try await uploads.transfer(attachments.entries, files: attachments.files, api: api, owner: owner,
            target: target, accepts: { active && session.accountID == owner })
    }

    private func send(status: Bool = false) async {
        guard active, let owner = session.accountID, !busy, status ? uncertain : valid else { return }
        busy = true
        defer { busy = false }
        let api = session.api
        if !status {
            do {
                var uploading = draft
                for i in uploading.attachments.indices where uploading.attachments[i].driveID == nil {
                    uploading.attachments[i].outcomeUnknown = true
                }
                guard let scope, scope.write(uploading, to: drafts) else {
                    error = "端末の下書きを保存できませんでした。送信していません。"
                    return
                }
                sentIDs = try await resolveFiles(api: api, owner: owner)
                guard active, session.accountID == owner, !Task.isCancelled else { return }
                guard options.issue(visibility: "public") == nil else { return }
            } catch {
                guard active else { return }
                saveDraft()
                if case ClientAPIError.rejected(let status, let code) = error {
                    login = status == 401 || status == 403 || code == "PERMISSION_DENIED"
                }
                if uploads.unresolved(attachments.entries) {
                    let index = attachments.entries.firstIndex { uploads.pending.contains($0.id) } ?? 0
                    self.error = "添付\(index + 1)のアップロード結果が不明です。ノートは送信していません。ドライブを確認し、この添付を外してください。"
                } else if let local = error as? NativeAttachmentError {
                    self.error = local.message
                } else {
                    self.error = login ? "添付にはログイン権限の更新が必要です。" : "投稿名義、添付権限またはファイルを確認できません。ノートは送信していません。"
                }
                return
            }
        }
        if !status {
            var pending = draft
            pending.outcomeUnknown = true
            guard scope?.write(pending, to: drafts) == true else {
                error = "送信状態を保存できませんでした。送信していません。"
                return
            }
        }
        do {
            var poll = status ? nil : try options.parameters(visibility: "public", forceLocal: true)["poll"] as? [String: Any]
            if delegated {
                guard let actor = receipt?.account.uri else { return }
                if poll != nil && poll?["expiresAt"] == nil { poll?["expiresAt"] = NSNull() }
                let result = try await api.delegatedPost(source, intent: intent, destination: destination, actor: actor, requestID: requestID,
                    status: status, text: text, cw: useCW ? cw : nil, poll: poll, fileIDs: sentIDs)
                guard let id = result.createdNoteId, ClientFeedTab.validPeerID(id) else { throw ClientAPIError.invalidResponse }
            } else {
                let created: ClientNote
                if status {
                    guard !external, let note = try await api.postStatus(requestID).createdNote, note.includeDefault == false else { throw ClientAPIError.invalidResponse }
                    created = note
                } else {
                    created = try await api.referencePost(source, external: external, visibility: visibility, requestID: requestID, destination: destination,
                        text: text, cw: useCW ? cw : nil, poll: poll, fileIDs: sentIDs)
                }
                guard session.accepts(generation), created.user.id == session.accountID else { throw ClientAPIError.invalidResponse }
                session.didPost(created, generation: generation)
            }
            guard session.accepts(generation) else { return }
            close(discard: true)
            posted()
        } catch {
            failed(error, sending: true)
            saveDraft()
        }
    }
}
