// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI
import UniformTypeIdentifiers

struct NativeComposerView: View {
    @ObservedObject var session: NativeClientSession
    let replyId: String?
    let renoteId: String?
    let initialChannel: NativePostDestinations.Channel?
    let openHistory: () -> Void
    let redraft: ClientNote?

    init(session: NativeClientSession, replyId: String?, renoteId: String?, initialChannel: NativePostDestinations.Channel? = nil,
         openHistory: @escaping () -> Void, redraft: ClientNote? = nil) {
        self.session = session
        self.replyId = replyId
        self.renoteId = renoteId
        self.openHistory = openHistory
        self.redraft = redraft
        let channel = replyId == nil && renoteId == nil && redraft == nil ? initialChannel : nil
        self.initialChannel = channel
        _destinations = State(initialValue: .initial(channel: channel))
    }

    @State private var options = NativeComposeOptions()
    @State private var showOptions = false
    @State private var showServerDrafts = false
    @State private var confirmsRedraft = false
    @Environment(\.dismiss) private var dismiss
    @StateObject private var attachments = NativeAttachments(files: NativeAttachmentFiles(testing: AppSession.isTesting))
    @State private var photoPanel = false
    @FocusState private var editingCW: Bool
    @State private var camera = false
    @State private var picker: NativeAttachmentPickerKind?
    @State private var editingAttachment: NativeAttachmentDraft?
    @State private var draggedAttachment: UUID?
    @State private var emojiPicker = false
    @State private var emojiLease: UUID?
    @StateObject private var textState = NativeComposerTextState()
    @State private var retryAttachment: UUID?
    @State private var checkingFiles = false
    @State private var sendRequest: UUID?
    @State private var unreadableDraft = false
    @State private var text = ""
    @State private var cw = ""
    @State private var useCW = false
    @State private var visibility = "public"
    @State private var destinations: NativePostDestinations
    @State private var showDestinations = false
    @State private var pendingPostID: UUID?
    @State private var sending = false
    @State private var uncertain = false
    @State private var error: String?
    @State private var lastSaved: NativeDraft?
    private var draft: NativeDraft {
        NativeDraft(text: text, cw: cw, useCW: useCW, visibility: visibility,
                    outcomeUnknown: uncertain || sending, attachments: attachments.entries,
                    destinations: destinations, requestID: pendingPostID, options: options)
    }
    @State private var replyTarget: ClientNote?
    @State private var preparingReply = false
    @State private var draftOwner: String?
    @State private var confirmsRetry = false
    @State private var editLease = UUID()
    private var drafts: NativeDraftStore { NativeDraftStore.current().scoped(to: initialChannel) }
    private var busy: Bool { sending || checkingFiles || attachments.busy }
    private var targetID: String? { replyId ?? renoteId }
    private var allowedVisibilities: [String] {
        if renoteId != nil { return replyTarget?.reshareVisibilities(viewer: session.accountID ?? "") ?? [] }
        if let target = replyTarget, target.isLocalConversation { return [target.visibility] }
        if replyTarget?.channelId != nil { return ["public"] }
        if replyTarget?.visibility == "specified" { return ["specified"] }
        if replyTarget?.visibility == "followers" { return ["followers", "specified"] }
        if replyTarget?.visibility == "home" { return ["home", "followers", "specified"] }
        return ["public", "home", "followers", "specified"]
    }
    private var forceLocal: Bool { replyTarget?.channelId != nil || replyTarget?.localOnly == true || !destinations.includeDefault }
    private var requiredRecipient: ClientUser? {
        guard visibility == "specified", let user = replyTarget?.user, user.id != session.user?.id else { return nil }
        return user
    }
    private var hasDraft: Bool {
        !text.isEmpty || !attachments.entries.isEmpty || useCW || !cw.isEmpty || options != .init() ||
            (!destinations.channels.isEmpty && destinations != .initial(channel: initialChannel)) || uncertain
    }
    private var serverDraftSupported: Bool {
        replyTarget?.isLocalConversation != true && destinations.channels.isEmpty && options.delivery != .noRelay &&
            !options.noExtractMentions && !options.noExtractHashtags && !options.noExtractEmojis
    }
    private var renoteDefault: String? {
        guard renoteId != nil else { return nil }
        return replyTarget?.channelId == nil ? "通常の投稿先" : "元のチャンネル"
    }
    private var destinationLabel: String {
        if renoteId != nil && destinations.channels.isEmpty { return "チャンネルにリノート・引用" }
        return destinations.summary.isEmpty ? "投稿先を選択" : destinations.summary
    }
    private var settingsIssue: String? {
        if renoteId != nil, !destinations.channels.isEmpty,
           !["public", "home"].contains(visibility) || replyTarget?.canRenoteToChannel != true || destinations.channels.count != 1 || destinations.includeDefault {
            return "このノートを選択したチャンネルにリノートできません。投稿先を確認してください。"
        }
        if let issue = options.issue(visibility: visibility) { return issue }
        if useCW && (cw.isEmpty || cw.unicodeScalars.count > 100) { return "内容の警告を1〜100文字で入力してください。" }
        if options.scheduledAt != nil && !serverDraftSupported { return "予約投稿ではマルチ投稿、リレー除外、自動抽出の無効化は使えません。" }
        if visibility == "specified" && !destinations.channels.isEmpty { return "ダイレクトとチャンネルは併用できません。" }
        if let user = requiredRecipient, !options.recipients.contains(where: { $0.id == user.id }) { return "返信先を宛先に含めてください。" }
        return nil
    }
    private var canSend: Bool {
        guard !photoPanel, settingsIssue == nil, destinations.issue(visibility: visibility) == nil, !busy, !uncertain, !preparingReply,
              !attachments.entries.contains(where: \.outcomeUnknown), targetID == nil || replyTarget != nil,
              allowedVisibilities.contains(visibility), session.signedIn, let id = session.user?.id, id == draftOwner else { return false }
        return renoteId != nil || !options.content(text).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
            !attachments.entries.isEmpty || options.pollEnabled
    }
    private var maximumFileBytes: Int {
        let megabytes = session.user?.policies?.maxFileSizeMb ?? 30
        return megabytes > 0 && megabytes <= Int.max / (1024 * 1024) ? megabytes * 1024 * 1024 : 0
    }
    var body: some View {
        composerForm
            .safeAreaInset(edge: .top) {
                if let error {
                    Text(error).font(.callout).foregroundStyle(.red)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(12).background(.bar)
                        .accessibilityIdentifier("native-compose-error")
                }
            }
            .sheet(isPresented: $showOptions) {
                NativeComposeOptionsView(session: session, options: $options, direct: visibility == "specified",
                    forceLocal: forceLocal, requiredRecipient: requiredRecipient,
                    originalRecipientIDs: replyTarget?.visibleUserIds ?? [], schedulingAvailable: destinations.channels.isEmpty)
            }
            .sheet(isPresented: $showServerDrafts) {
                NativeServerDraftsView(session: session, replyID: replyId, renoteID: renoteId,
                    channelID: replyTarget?.channelId, canLoad: !hasDraft && destinations.channels.isEmpty && !busy && (targetID == nil || replyTarget != nil)) { draft in
                    guard !hasDraft, destinations.channels.isEmpty, !busy, session.active, session.user?.id == draftOwner, allowedVisibilities.contains(draft.visibility) else { return false }
                    applyDraft(draft); saveDraft()
                    return !unreadableDraft
                }
            }
            .confirmationDialog("元のノートを削除して編集しますか？", isPresented: $confirmsRedraft, titleVisibility: .visible) {
                Button("削除して編集", role: .destructive) { Task { await startRedraft() } }
                Button("キャンセル", role: .cancel) { dismiss() }
            } message: { Text("下書きに保存してから元のノートを削除します。リアクション、投票結果、元のURLは引き継げません。") }
            .sheet(isPresented: $showDestinations) {
                NativeDestinationPicker(session: session, selection: $destinations, visibility: visibility, renoteDefault: renoteDefault)
            }
            .sheet(isPresented: $emojiPicker) {
                NativeEmojiPicker(session: session) { choice in
                    guard emojiLease == editLease, session.active, session.user?.id == draftOwner, !busy, !uncertain else { return }
                    if let updated = textState.insert(choice.value, expectedText: text) { text = updated; saveDraft() }
                }
            }
            .fullScreenCover(isPresented: $camera) {
                NativeCameraView { capture in
                    camera = false
                    guard let capture, session.active, session.user?.id == draftOwner else { return }
                    attachments.importCapture(capture, maximum: maximumFileBytes, persist: saveDraft)
                }
            }
            .sheet(item: $picker, onDismiss: { Task { await prepareReply() } }, content: pickerContent)
            .sheet(item: $editingAttachment) { entry in
                NativeAttachmentEditor(entry: attachments.binding(for: entry), editable: !busy && !uncertain && entry.driveID == nil && !entry.outcomeUnknown)
            }
            .alert("保存した下書きを読み込めません", isPresented: $unreadableDraft) {
                Button("閉じる", role: .cancel) { dismiss() }
                Button("記録を削除して新規作成", role: .destructive) {
                    if let id = draftOwner { drafts.remove(origin: session.origin, account: id, reply: replyId, renote: renoteId) }
                    error = nil
                }
            } message: { Text("記録は上書きせず保持しています。削除すると、この下書きと未送信の原本を復元できなくなります。") }
            .onChange(of: attachments.entries) { _ in saveDraft() }
            .onChange(of: session.active) { active in if !active {
                showOptions = false; showServerDrafts = false; showDestinations = false; editLease = UUID(); emojiLease = nil; emojiPicker = false; textState.clear(); camera = false; picker = nil; editingAttachment = nil; draggedAttachment = nil; attachments.cancel(); checkingFiles = false; sendRequest = nil; replyTarget = nil
                if sending { sending = false; uncertain = true; saveDraft() }
            } }
            .confirmationDialog("ドライブで未送信を確認しましたか？", isPresented: Binding(get: { retryAttachment != nil }, set: { if !$0 { retryAttachment = nil } }), titleVisibility: .visible) {
                Button("未送信を確認して再試行を許可") {
                    if let id = retryAttachment, let index = attachments.entries.firstIndex(where: { $0.id == id }) { attachments.entries[index].outcomeUnknown = false; saveDraft() }
                    retryAttachment = nil
                }
                Button("戻る", role: .cancel) { retryAttachment = nil }
            }
    }
    private var composerForm: some View {
        ScrollView {
            HStack(alignment: .top, spacing: 12) {
                ClientAvatar(url: session.user?.avatarUrl, size: 40)
                VStack(alignment: .leading, spacing: 14) {
                    HStack {
                        if let user = session.user { NativeUserName(user: user, session: session) }
                        Spacer(minLength: 8)
                        if replyTarget?.isLocalConversation == true { Label("元の会話内のみ", systemImage: "lock").font(.caption) }
                        else if replyTarget?.channelId != nil { Label("チャンネル内", systemImage: "number").font(.caption) }
                        else if destinations.includeDefault { visibilityMenu.disabled(busy || uncertain || preparingReply) }
                        else { Label("チャンネルのみ", systemImage: "number").font(.caption).foregroundStyle(ClientStyle.accent) }
                    }
                    if targetID == nil || (renoteId != nil && (replyTarget?.canRenoteToChannel == true || !destinations.channels.isEmpty)) {
                        Button {
                            textState.view?.resignFirstResponder(); showDestinations = true
                        } label: {
                            HStack {
                                Image(systemName: "square.stack")
                                Text(destinationLabel)
                                    .multilineTextAlignment(.leading)
                                Spacer()
                                Image(systemName: "chevron.right")
                            }.font(.subheadline).padding(12)
                                .background(Color(uiColor: .secondarySystemBackground), in: RoundedRectangle(cornerRadius: 12))
                        }.disabled(busy || uncertain || preparingReply || draftOwner == nil)
                            .accessibilityLabel(destinationLabel).accessibilityIdentifier("native-compose-destinations")
                        if let issue = destinations.issue(visibility: visibility) { Text(issue).font(.caption).foregroundStyle(.orange) }
                    }
                    if let target = replyTarget {
                        Text(target.user.handle + (renoteId == nil ? " への返信" : " を引用"))
                            .font(.subheadline).foregroundStyle(ClientStyle.accent)
                        if renoteId != nil {
                            Text(verbatim: target.cw ?? target.text ?? "添付・投票のあるノート")
                                .font(.subheadline).foregroundStyle(.secondary).lineLimit(3)
                                .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                                .background(Color(uiColor: .secondarySystemBackground), in: RoundedRectangle(cornerRadius: 14))
                        }
                    }
                    if preparingReply { ProgressView("対象のノートを確認中") }
                    composeSettings
                    if useCW {
                        HStack(alignment: .top) {
                            Image(systemName: "eye.slash").foregroundStyle(ClientStyle.accent).padding(.top, 12)
                            TextField("内容の警告", text: $cw, axis: .vertical).focused($editingCW)
                                .padding(.vertical, 10).accessibilityIdentifier("native-compose-cw").disabled(busy || uncertain)
                            Button { useCW = false } label: { Image(systemName: "xmark.circle.fill") }
                                .accessibilityLabel("内容の警告を外す").padding(.top, 12).disabled(busy || uncertain)
                        }.font(.subheadline)
                        Divider()
                    }
                    ZStack(alignment: .topLeading) {
                        if text.isEmpty { Text(replyId != nil ? "返信を書く" : renoteId != nil ? "コメントを追加（空欄ならリノート）" : "本文を入力")
                            .font(.system(size: 20)).foregroundStyle(.tertiary).padding(.top, 10).allowsHitTesting(false) }
                        NativeComposerText(text: $text, state: textState, minimumHeight: attachments.entries.isEmpty ? 150 : 44)
                            .frame(minHeight: attachments.entries.isEmpty ? 150 : 44).disabled(busy || uncertain)
                    }
                    if !attachments.entries.isEmpty { attachmentGallery }
                    attachmentStatus
                    if uncertain {
                        VStack(alignment: .leading, spacing: 12) {
                            Button("投稿履歴を確認する", action: openHistory)
                            Button("サーバー下書き・予約一覧") { showServerDrafts = true }
                            if let id = pendingPostID {
                                Button("チャンネル投稿の結果を確認") { Task { await checkPost(id) } }.disabled(busy)
                            } else {
                                Button("未投稿であることを確認して編集を再開") { confirmsRetry = true }
                            }
                        }.font(.subheadline)
                    }
                }
            }.padding(.horizontal, 16).padding(.top, 18).padding(.bottom, 28)
        }
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom, spacing: 0) { if !photoPanel { composerTools } }
        .modifier(NativePhotoSheet(presented: $photoPanel, limit: 16 - attachments.entries.count, albums: {
            if session.active, !busy, !uncertain { picker = .photos }
        }) { sources in
            guard !busy, !uncertain, session.active, let owner = draftOwner, session.user?.id == owner else { return }
            attachments.importPhotos(sources, maximum: maximumFileBytes, persist: saveDraft)
        })
        .animation(.easeInOut(duration: 0.25), value: photoPanel)
        .background(Color(uiColor: .systemBackground))
        .disabled(sending || !session.active || unreadableDraft || (redraft != nil && draftOwner == nil))
        .navigationTitle(renoteId != nil ? "リノート・引用" : replyId == nil ? "投稿" : "返信")
        .navigationBarTitleDisplayMode(.inline)
        .interactiveDismissDisabled(busy || unreadableDraft || (hasDraft && lastSaved != draft))
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("閉じる") {
                    if hasDraft, draftOwner != nil {
                        saveDraft()
                        guard !unreadableDraft, lastSaved == draft else { return }
                    }
                    dismiss()
                }.disabled(busy)
            }
            ToolbarItem(placement: .confirmationAction) { Button(sending || checkingFiles ? "送信中…" : options.scheduledAt == nil ? "投稿" : "予約") {
                textState.view?.resignFirstResponder()
                let lease = editLease
                Task { await send(expectedLease: lease) }
            }.buttonStyle(.borderedProminent).buttonBorderShape(.capsule).tint(ClientStyle.accent)
                .disabled(!canSend).accessibilityIdentifier("native-compose-send") }
        }
        .task(id: session.revision) { await prepareReply() }
        .task(id: session.user?.id) { restoreDraft() }
        .onDisappear { editLease = UUID(); sendRequest = nil; replyTarget = nil; if picker == nil { attachments.cancel() } }
        .onChange(of: text) { _ in saveDraft() }
        .onChange(of: cw) { _ in saveDraft() }
        .onChange(of: useCW) { _ in saveDraft() }
        .onChange(of: destinations) { _ in saveDraft() }
        .onChange(of: visibility) { scope in
            if scope == "specified" { options.delivery = .federated }
            ensureRecipient(); saveDraft()
        }
        .onChange(of: options) { _ in saveDraft() }
        .onChange(of: uncertain) { _ in saveDraft() }
        .confirmationDialog("同じ投稿が送信済みでないことを確認しましたか？", isPresented: $confirmsRetry, titleVisibility: .visible) {
            Button("未投稿を確認した") { pendingPostID = nil; uncertain = false; error = nil }
            Button("戻る", role: .cancel) {}
        }
    }
    private func openOptions() {
        textState.view?.resignFirstResponder(); showOptions = true
    }
    @ViewBuilder private var composeSettings: some View {
        if visibility == "specified" || forceLocal || options != .init() {
            Button(action: openOptions) {
                VStack(alignment: .leading, spacing: 7) {
                    if visibility == "specified" {
                        Label(options.recipients.isEmpty ? "宛先を追加" : options.recipients.map(\.handle).joined(separator: "、"), systemImage: "person.crop.circle.badge.plus")
                    }
                    if forceLocal || (visibility != "specified" && options.delivery != .federated) {
                        Label(forceLocal ? "連合なし" : options.delivery.rawValue, systemImage: "network")
                    }
                    if options.reactions != .all { Label(options.reactions.title, systemImage: "heart") }
                    if options.pollEnabled { Label(options.cleanedChoices.joined(separator: " / "), systemImage: "chart.bar").lineLimit(3) }
                    if !options.tags.isEmpty { Text(verbatim: options.tags) }
                    if let date = options.scheduledAt { Label(date.formatted(), systemImage: "calendar") }
                    if options.noExtractMentions || options.noExtractHashtags || options.noExtractEmojis {
                        Label("自動抽出を制限中", systemImage: "text.magnifyingglass")
                    }
                }.font(.subheadline)
            }.disabled(busy || uncertain)
        }
        if let issue = settingsIssue { Text(issue).font(.caption).foregroundStyle(.orange) }
    }
    private var visibilityMenu: some View {
        Menu {
            Picker("公開範囲", selection: $visibility) {
                if allowedVisibilities.contains("public") { Text("パブリック").tag("public") }
                if allowedVisibilities.contains("home") { Text("ホーム").tag("home") }
                if allowedVisibilities.contains("specified") { Text("ダイレクト").tag("specified") }
                if allowedVisibilities.contains("followers") { Text("フォロワー").tag("followers") }
            }
        } label: {
            Label(visibility == "specified" ? "ダイレクト" : visibility == "public" ? "パブリック" : visibility == "home" ? "ホーム" : "フォロワー",
                  systemImage: visibility == "specified" ? "envelope" : visibility == "followers" ? "person.2" : visibility == "home" ? "house" : "globe.asia.australia")
                .font(.caption.weight(.semibold)).padding(.horizontal, 10).padding(.vertical, 6)
                .overlay(Capsule().stroke(ClientStyle.accent.opacity(0.4)))
        }.foregroundStyle(ClientStyle.accent).accessibilityIdentifier("native-compose-visibility")
    }

    private var composerTools: some View {
        VStack(spacing: 0) {
            Divider()
            HStack(spacing: 6) {
                Button {
                    editingCW = false
                    textState.view?.resignFirstResponder()
                    photoPanel = true
                } label: { Image(systemName: "photo") }
                    .accessibilityLabel("写真・動画を選ぶ").accessibilityIdentifier("native-compose-photos")
                    .disabled(busy || uncertain || attachments.entries.count >= 16)
                Button {
                    if textState.prepareEmoji(expectedText: text) { emojiLease = editLease; emojiPicker = true }
                } label: { Image(systemName: "face.smiling") }
                    .accessibilityLabel("絵文字").accessibilityIdentifier("native-compose-emoji").disabled(busy || uncertain)
                Button(action: openOptions) { Image(systemName: "slider.horizontal.3") }
                    .accessibilityLabel("投票・配信・リアクション設定").accessibilityIdentifier("native-compose-options")
                    .disabled(busy || uncertain || draftOwner == nil || preparingReply)
                Menu {
                    Button("カメラで撮影", systemImage: "camera") { textState.view?.resignFirstResponder(); camera = true }
                        .disabled(attachments.entries.count >= 16)
                    Button("ファイルを選ぶ", systemImage: "doc") { textState.view?.resignFirstResponder(); picker = .files }
                        .disabled(attachments.entries.count >= 16)
                    Button("ドライブから選ぶ", systemImage: "externaldrive") { textState.view?.resignFirstResponder(); picker = .drive }
                        .disabled(attachments.entries.count >= 16)
                    Toggle("内容の警告（CW）", isOn: $useCW).accessibilityIdentifier("native-compose-cw-enabled")
                    Button("投票・配信・予約の設定", systemImage: "chart.bar", action: openOptions)
                    Button("サーバー下書きに保存", systemImage: "icloud.and.arrow.up") {
                        let lease = editLease; Task { await send(expectedLease: lease, draftOnly: true) }
                    }.disabled(!serverDraftSupported || !canSend)
                    Button("サーバー下書き・予約一覧", systemImage: "tray") { showServerDrafts = true }
                    #if DEBUG
                    if AppSession.isTesting, LocalParityServer.current != nil {
                        Button("合成添付を選ぶ") { syntheticAttachment() }.accessibilityIdentifier("native-synthetic-attachment")
                    }
                    #endif
                } label: { Image(systemName: "ellipsis.circle") }
                    .accessibilityLabel("投稿のオプション").accessibilityIdentifier("native-add-attachment")
                    .disabled(busy || uncertain)
                Spacer()
                if !attachments.entries.isEmpty { Text("\(attachments.entries.count)/16").font(.caption).foregroundStyle(.secondary) }
                Text("\(text.count)").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                    .accessibilityLabel("本文\(text.count)文字").padding(.leading, 8)
            }.font(.system(size: 22)).buttonStyle(ComposerToolButtonStyle())
                .foregroundStyle(ClientStyle.accent).padding(.horizontal, 12).padding(.vertical, 6)
        }.background(.bar)
    }

    private var attachmentGallery: some View {
        NativeAttachmentStrip(count: attachments.entries.count) {
            HStack(spacing: 10) {
                ForEach(attachments.entries) { entry in
                    NativeAttachmentCard(entry: entry, index: (attachments.entries.firstIndex(where: { $0.id == entry.id }) ?? 0) + 1,
                        files: attachments.files, session: session, editable: !busy && !uncertain,
                        edit: { editingAttachment = entry }, remove: { attachments.remove(entry.id, persist: saveDraft) },
                        earlier: { moveAttachment(entry.id, by: -1) }, later: { moveAttachment(entry.id, by: 1) })
                        .onDrag {
                            guard !busy, !uncertain else { return NSItemProvider() }
                            draggedAttachment = entry.id
                            let provider = NSItemProvider()
                            provider.registerDataRepresentation(forTypeIdentifier: UTType.text.identifier, visibility: .ownProcess) { completion in
                                completion(Data(entry.id.uuidString.utf8), nil); return nil
                            }
                            return provider
                        }
                        .onDrop(of: [UTType.text], delegate: ComposerAttachmentDrop(target: entry.id, dragged: $draggedAttachment, move: reorderAttachment))
                }
            }.padding(.vertical, 2)
        }
    }
    @ViewBuilder private var attachmentStatus: some View {
        if let status = attachments.status {
            HStack(spacing: 8) { ProgressView(); Text(status).font(.caption); Spacer()
                Button("中止") { attachments.cancel(); saveDraft() }.font(.caption)
            }
        }
        if let error = attachments.error { Text(error).font(.caption).foregroundStyle(.red) }
        ForEach(attachments.entries.filter(\.outcomeUnknown)) { entry in
            Button("「\(entry.name)」のアップロード結果を確認した") { retryAttachment = entry.id }.font(.caption)
        }
    }
    private func reorderAttachment(_ source: UUID, _ target: UUID) {
        guard !busy, !uncertain, session.active, session.user?.id == draftOwner,
              let from = attachments.entries.firstIndex(where: { $0.id == source }),
              let to = attachments.entries.firstIndex(where: { $0.id == target }), from != to else { return }
        let moved = attachments.entries.remove(at: from); attachments.entries.insert(moved, at: to); saveDraft()
    }
    @ViewBuilder private func pickerContent(_ kind: NativeAttachmentPickerKind) -> some View {
        switch kind {
        case .photos:
            NativePhotoPicker(limit: 16 - attachments.entries.count) { providers in
                picker = nil
                guard session.active, session.user?.id == draftOwner else { return }
                if !providers.isEmpty { attachments.importPhotos(providers.map(PhotoSource.provider), maximum: maximumFileBytes, persist: saveDraft) }
            }.presentationDetents([.large]).presentationDragIndicator(.visible)
        case .files:
            NativeFilePicker { urls in
                picker = nil
                guard session.active, session.user?.id == draftOwner else { return }
                if !urls.isEmpty { attachments.importURLs(urls, maximum: maximumFileBytes, persist: saveDraft) }
            }
        case .drive:
            NativeDrivePicker(session: session) { file in attachments.addDriveFile(file, persist: saveDraft) }
        }
    }
    private func moveAttachment(_ id: UUID, by offset: Int) {
        guard !busy, let index = attachments.entries.firstIndex(where: { $0.id == id }), attachments.entries.indices.contains(index + offset) else { return }
        attachments.entries.swapAt(index, index + offset); saveDraft()
    }
    #if DEBUG
    private func syntheticAttachment() {
        guard AppSession.isTesting, LocalParityServer.current != nil else { return }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("Synthetic-native-attachment.txt")
        do {
            try Data("Synthetic native attachment bytes\n".utf8).write(to: url, options: [.atomic, .completeFileProtection])
            attachments.importURLs([url], maximum: maximumFileBytes, persist: saveDraft)
        } catch { attachments.error = NativeAttachments.explain(error) }
    }
    #endif
    private func restoreDraft() {
        guard draftOwner == nil, let id = session.user?.id else { return }
        if redraft != nil {
            guard !drafts.contains(origin: session.origin, account: id, reply: replyId, renote: renoteId) else {
                error = "編集中の下書きがあります。先に通常の投稿画面で整理してください。元のノートは削除していません。"; return
            }
            confirmsRedraft = true
            return
        }
        session.beginDraft()
        draftOwner = id
        guard let draft = drafts.read(origin: session.origin, account: id, reply: replyId, renote: renoteId) else {
            if drafts.contains(origin: session.origin, account: id, reply: replyId, renote: renoteId) { unreadableDraft = true }
            return
        }
        applyDraft(draft)
        if hasDraft { saveDraft() }
    }
    private func applyDraft(_ draft: NativeDraft) {
        options = draft.options
        text = draft.text; cw = draft.cw; useCW = draft.useCW; visibility = draft.visibility; uncertain = draft.outcomeUnknown
        if replyTarget != nil, !allowedVisibilities.contains(visibility) { visibility = allowedVisibilities.first ?? "followers" }
        if replyId == nil { destinations = draft.destinations; pendingPostID = draft.requestID }
        attachments.entries = draft.attachments
        ensureRecipient()
        if uncertain { error = "前回の送信結果を確認してください。自動では再送しません。" }
    }
    private func saveDraft() {
        guard let id = draftOwner, !unreadableDraft else { return }
        session.editingDraft = nil
        if !hasDraft, !sending {
            lastSaved = nil
            drafts.remove(origin: session.origin, account: id, reply: replyId, renote: renoteId)
            return
        }
        let snapshot = draft
        guard drafts.write(snapshot, origin: session.origin, account: id, reply: replyId, renote: renoteId) else {
            lastSaved = nil
            unreadableDraft = true
            return
        }
        lastSaved = snapshot
        session.editingDraft = NativeSavedDraft(store: drafts, origin: session.origin, owner: id,
                                               reply: replyId, renote: renoteId, snapshot: snapshot)
    }
    private func removeDraft() {
        session.editingDraft = nil
        lastSaved = nil
        let ids = attachments.entries.map(\.id)
        attachments.cancel(); attachments.entries = []
        Task { await attachments.files.remove(ids) }
        if let id = draftOwner { drafts.remove(origin: session.origin, account: id, reply: replyId, renote: renoteId) }
        draftOwner = nil
    }
    private func ensureRecipient() {
        guard let user = requiredRecipient, !options.recipients.contains(where: { $0.id == user.id }) else { return }
        options.recipients.insert(.init(id: user.id, handle: user.handle), at: 0)
    }
    private func startRedraft() async {
        guard let redraft, let id = session.user?.id, session.active, !busy, draftOwner == nil, targetID == nil else { return }
        checkingFiles = true
        let lease = editLease, generation = session.revision
        defer { if lease == editLease { checkingFiles = false } }
        do {
            let fresh = try await session.api.note(redraft.id)
            guard lease == editLease, session.accepts(generation), session.user?.id == id,
                  fresh.id == redraft.id, fresh.visibility == redraft.visibility, fresh.text == redraft.text,
                  fresh.cw == redraft.cw, fresh.files?.map(\.id) == redraft.files?.map(\.id),
                  let draft = NativeDraft(redrafting: fresh, owner: id) else {
                error = "元の投稿を安全に下書きへ移せないため、削除を中止しました。"; return
            }
            for file in fresh.files ?? [] {
                _ = try await session.api.ownFile(file.id, owner: id)
                guard lease == editLease, session.accepts(generation), session.user?.id == id else { return }
            }
            guard !drafts.contains(origin: session.origin, account: id, reply: nil),
                  drafts.write(draft, origin: session.origin, account: id, reply: nil) else {
                error = "元の投稿を安全に下書きへ移せないため、削除を中止しました。"; return
            }
            session.beginDraft()
            draftOwner = id; applyDraft(draft); saveDraft()
            do { try await session.api.deleteNote(fresh.id) }
            catch {
                if session.accepts(generation) { self.error = "削除を確認できません。下書きは保存しました。投稿履歴で元のノートを確認してください。"; uncertain = true }
                return
            }
            if session.accepts(generation) { session.removeNote(fresh.id) }
        } catch { if session.accepts(generation) { self.error = "元のノートを読み込めません。削除はしていません。" } }
    }
    private func prepareReply() async {
        replyTarget = nil
        guard let targetID, session.active else { return }
        let generation = session.revision
        let lease = editLease
        preparingReply = true
        do {
            let target = try await session.api.note(targetID)
            guard lease == editLease, session.accepts(generation), !Task.isCancelled else { return }
            guard target.id == targetID, target.isHidden != true,
                  renoteId != nil ? !target.reshareVisibilities(viewer: session.accountID ?? "").isEmpty : ["public", "home", "followers", "specified"].contains(target.visibility) else {
                error = "このノートへの操作はまだ対応していません。"; preparingReply = false; return
            }
            guard (target.channel == nil || target.channel?.id == target.channelId),
                  !target.needsWebComposer || (replyId != nil && target.isLocalConversation),
                  target.channelId == nil || target.visibility == "public" else {
                error = "チャンネルを確認できないため、送信できません。"; preparingReply = false; return
            }
            replyTarget = target
            if !allowedVisibilities.contains(visibility) { visibility = allowedVisibilities.first ?? "followers" }
            ensureRecipient()
        } catch { if lease == editLease, session.accepts(generation), !Task.isCancelled { self.error = NativeClientSession.explain(error) } }
        if lease == editLease, session.accepts(generation) { preparingReply = false }
    }
    private func checkPost(_ id: UUID) async {
        guard !busy, uncertain, let owner = draftOwner, session.user?.id == owner else { return }
        let revision = session.revision
        checkingFiles = true
        defer { if session.accepts(revision) { checkingFiles = false } }
        do {
            let receipt = try await session.api.postStatus(id)
            guard session.accepts(revision), pendingPostID == id, session.user?.id == owner else { return }
            switch receipt.status {
            case "created":
                guard let note = receipt.createdNote, note.user.id == owner, note.renoteId == renoteId,
                      note.includeDefault == destinations.includeDefault else { throw ClientAPIError.invalidResponse }
                removeDraft(); session.didPost(note, generation: revision); dismiss()
            case "deleted":
                pendingPostID = nil; uncertain = false; error = "投稿済みですが削除されています。"
            case "missing":
                error = "送信記録が見つかりません。投稿履歴を確認してから編集を再開してください。"
                confirmsRetry = true
            default: throw ClientAPIError.invalidResponse
            }
        } catch {
            if session.accepts(revision) { self.error = "投稿結果を確認できませんでした。時間をおいて再度確認してください。" }
        }
    }
    private func send(expectedLease: UUID, draftOnly: Bool = false) async {
        let saveOnServer = draftOnly || options.scheduledAt != nil
        guard canSend, !saveOnServer || serverDraftSupported else { return }
        guard expectedLease == editLease, !busy, !attachments.entries.contains(where: \.outcomeUnknown), !uncertain, !session.authenticating, session.signedIn, session.active,
              let owner = draftOwner, session.user?.id == owner, targetID == nil || replyTarget != nil else { return }
        error = nil
        let generation = session.revision
        let api = session.api
        let request = UUID(); sendRequest = request
        checkingFiles = true
        do {
            if destinations.usesPlacements(renoteID: renoteId) {
                let supported = try await api.supportsPostDestinations(peer: destinations.channels.contains { $0.peer != nil })
                guard sendRequest == request, session.accepts(generation) else { return }
                guard supported else {
                    checkingFiles = false; error = "サーバーで選択したチャンネルへの投稿が有効になっていません。"; return
                }
            }
            if let targetID {
                let fresh = try await api.note(targetID)
                guard sendRequest == request, session.accepts(generation) else { return }
                guard let original = replyTarget, fresh.id == targetID, fresh.hasSamePostingScope(as: original),
                      renoteId != nil ? fresh.reshareVisibilities(viewer: owner).contains(visibility) : ["public", "home", "followers", "specified"].contains(fresh.visibility),
                      destinations.channels.isEmpty || (renoteId != nil && fresh.canRenoteToChannel) else {
                    replyTarget = nil; checkingFiles = false
                    error = "対象の公開範囲や状態が変わったため、送信を止めました。画面を開き直して確認してください。"; return
                }
                replyTarget = fresh
            }
            let uploaded = await attachments.uploadAndWait(using: api,
                accepts: { session.accepts(generation) && editLease == expectedLease && sendRequest == request && !unreadableDraft }, persist: saveDraft)
            guard sendRequest == request, expectedLease == editLease, session.accepts(generation) else { return }
            guard uploaded else { checkingFiles = false; return }
            for (index, entry) in attachments.entries.enumerated() {
                guard let id = entry.driveID else { checkingFiles = false; return }
                let file = try await api.ownFile(id, owner: owner)
                guard sendRequest == request, session.accepts(generation) else { return }
                if file.name != entry.name || (file.comment ?? "") != entry.comment || file.isSensitive != entry.sensitive {
                    attachments.entries[index].name = file.name; attachments.entries[index].comment = file.comment ?? ""
                    attachments.entries[index].sensitive = file.isSensitive
                    saveDraft(); checkingFiles = false
                    error = "ドライブ上の添付情報が変わったため、投稿を止めました。名前・説明・センシティブ指定を確認してください。"
                    return
                }
            }
            guard sendRequest == request else { return }
            guard session.accepts(generation), session.user?.id == owner else { checkingFiles = false; return }
        } catch {
            guard sendRequest == request else { return }
            checkingFiles = false; self.error = "対象のノートや添付の利用可否を確認できませんでした。公開範囲とログイン権限を確認してください。"; return
        }
        guard settingsIssue == nil else { checkingFiles = false; return }
        let ids = attachments.entries.compactMap(\.driveID)
        pendingPostID = destinations.usesPlacements(renoteID: renoteId) ? (pendingPostID ?? UUID()) : nil
        checkingFiles = false; sending = true; saveDraft()
        guard !unreadableDraft else { sending = false; return }
        do {
            if saveOnServer {
                try await api.saveComposeDraft(text: text, cw: useCW ? cw : nil, visibility: visibility, replyID: replyId,
                    renoteID: renoteId, channelID: replyTarget?.channelId, fileIDs: ids, options: options,
                    forceLocal: forceLocal, owner: owner, schedule: !draftOnly)
                guard sendRequest == request, expectedLease == editLease, session.accepts(generation) else { return }
                sending = false; removeDraft(); dismiss(); return
            }
            let created = try await api.create(text: text, cw: useCW ? cw : nil, visibility: visibility, replyId: replyId, fileIDs: ids, renoteId: renoteId, localOnly: forceLocal, destinations: destinations, requestID: pendingPostID, options: options, channelID: destinations.channels.isEmpty ? replyTarget?.channelId : nil, conversationReply: replyTarget?.isLocalConversation == true)
            guard created.user.id == owner else { throw ClientAPIError.invalidResponse }
            guard sendRequest == request, expectedLease == editLease, session.accepts(generation) else { return }
            sending = false; removeDraft(); session.didPost(created, generation: generation); dismiss()
        } catch {
            guard sendRequest == request, expectedLease == editLease, session.accepts(generation) else { return }
            sending = false
            _ = await session.invalidateIfUnauthorized(error, generation: generation)
            if case ClientAPIError.rejected(let status, let code) = error, (400..<500).contains(status), status != 408 {
                pendingPostID = nil
                self.error = code == "INVALID_NOTE_PLACEMENT" ? "選んだ投稿先の組み合わせや公開範囲を確認してください。" : NativeClientSession.explain(error)
            }
            else {
                uncertain = true
                self.error = saveOnServer ? "保存結果が不明です。サーバー下書き・予約一覧を確認してください。" : "送信結果を確認できませんでした。自動では再送しません。投稿履歴を確認してください。"
            }
            saveDraft()
        }
    }
}
