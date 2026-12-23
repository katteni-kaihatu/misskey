// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI

extension NativeAttachmentDraft {
    init(driveFile: ClientFile) {
        self.init(name: driveFile.name, comment: driveFile.comment ?? "", sensitive: driveFile.isSensitive,
                  byteCount: driveFile.size ?? 0, mimeType: driveFile.type, driveID: driveFile.id)
    }
}

extension NativeDraft {
    init?(redrafting note: ClientNote, owner: String) {
        guard note.user.id == owner, note.supportsNativeRedraft,
              let reactions = NativeComposeOptions.Reactions(rawValue: note.reactionAcceptance ?? "all") else { return nil }
        var settings = NativeComposeOptions()
        settings.delivery = note.localOnly == true ? .local : note.noRelay == true ? .noRelay : .federated
        settings.reactions = reactions
        if let poll = note.poll {
            settings.pollEnabled = true
            settings.choices = poll.choices.map(\.text)
            settings.multiple = poll.multiple
            settings.expiresAt = poll.expiration
        }
        let files = (note.files ?? []).map(NativeAttachmentDraft.init(driveFile:))
        guard !(note.text ?? "").isEmpty || !files.isEmpty || settings.pollEnabled else { return nil }
        self.init(text: note.text ?? "", cw: note.cw ?? "", useCW: note.cw != nil,
                  visibility: note.visibility, attachments: files, options: settings)
    }
}

struct NativeServerDraft: Decodable, Identifiable, Sendable {
    struct Poll: Decodable, Equatable, Sendable {
        let choices: [String]
        let multiple: Bool
        let expiresAt: String?
        let expiredAfter: Int?

        private enum CodingKeys: String, CodingKey { case choices, multiple, expiresAt, expiredAfter }
        init(from decoder: Decoder) throws {
            let values = try decoder.container(keyedBy: CodingKeys.self)
            choices = try values.decode([String].self, forKey: .choices)
            multiple = try values.decode(Bool.self, forKey: .multiple)
            expiresAt = try values.decodeIfPresent(String.self, forKey: .expiresAt)
            // Postgres bigint may be serialized as a decimal string.
            if let string = try? values.decode(String.self, forKey: .expiredAfter), let duration = Int(string) {
                expiredAfter = duration
            } else {
                expiredAfter = try values.decodeIfPresent(Int.self, forKey: .expiredAfter)
            }
        }
    }
    struct ChannelTarget: Decodable, Sendable {}
    let includeDefault: Bool?
    let channelIds: [String]?
    let channelTargets: [ChannelTarget]?
    let noRelay: Bool?
    let id: String
    let userId: String
    let text: String?
    let cw: String?
    let hashtag: String?
    let replyId: String?
    let renoteId: String?
    let channelId: String?
    let gridspaceQuote: String?
    let visibility: String
    let visibleUserIds: [String]?
    let reactionAcceptance: String?
    let localOnly: Bool
    let fileIds: [String]
    let files: [ClientFile]
    let poll: Poll?
    let scheduledAt: Int?
    let isActuallyScheduled: Bool

    var date: Date? { scheduledAt.map { Date(timeIntervalSince1970: Double($0) / 1000) } }
    func canCopy(reply: String?, renote: String?, channel: String?) -> Bool {
        !isActuallyScheduled && supportsUpdate && gridspaceQuote == nil && replyId == reply && renoteId == renote &&
            channelId == channel && files.map(\.id) == fileIds && poll?.expiredAfter == nil
    }
}

extension NativeAPI {
    func saveComposeDraft(text: String, cw: String?, visibility: String, replyID: String?, renoteID: String?,
                          channelID: String?, fileIDs: [String], options: NativeComposeOptions,
                          forceLocal: Bool, owner: String, schedule: Bool) async throws {
        struct Result: Decodable { let createdDraft: NativeServerDraft }
        guard !schedule || options.scheduledAt != nil, options.delivery != .noRelay, !options.noExtractEmojis,
              !options.noExtractHashtags, !options.noExtractMentions else { throw ClientAPIError.invalidResponse }
        var body = try options.parameters(visibility: visibility, forceLocal: forceLocal)
        body["text"] = options.content(text)
        body["visibility"] = visibility
        body["isActuallyScheduled"] = schedule
        body["fileIds"] = fileIDs
        if let cw { body["cw"] = cw }
        if let replyID { body["replyId"] = replyID }
        if let renoteID { body["renoteId"] = renoteID }
        if let channelID { body["channelId"] = channelID }
        if let date = options.scheduledAt { body["scheduledAt"] = Int(date.timeIntervalSince1970 * 1000) }
        let result: Result = try await request("notes/drafts/create", body, requiresAccount: true)
        let draft = result.createdDraft
        guard draft.userId == owner, draft.replyId == replyID, draft.renoteId == renoteID, draft.channelId == channelID,
              draft.visibility == visibility, draft.isActuallyScheduled == schedule else { throw ClientAPIError.invalidResponse }
    }
    func serverDrafts(until: String?) async throws -> [NativeServerDraft] {
        var body: [String: Any] = ["limit": 30]
        if let until { body["untilId"] = until }
        return try await request("notes/drafts/list", body, requiresAccount: true)
    }
    func deleteServerDraft(_ id: String) async throws {
        struct Response: Decodable {}
        let _: Response = try await request("notes/drafts/delete", ["draftId": id], requiresAccount: true)
    }
    func copyServerDraft(_ item: NativeServerDraft) async throws -> NativeDraft {
        guard let reactions = NativeComposeOptions.Reactions(rawValue: item.reactionAcceptance ?? "all") else {
            throw ClientAPIError.invalidResponse
        }
        var settings = NativeComposeOptions()
        settings.delivery = item.localOnly ? .local : .federated
        settings.hashtags = item.hashtag ?? ""
        settings.reactions = reactions
        settings.scheduledAt = item.date
        if let poll = item.poll {
            settings.pollEnabled = true
            settings.multiple = poll.multiple
            settings.choices = poll.choices
            if let raw = poll.expiresAt {
                let formatter = ISO8601DateFormatter()
                formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
                guard let expiry = formatter.date(from: raw) ?? ISO8601DateFormatter().date(from: raw) else { throw ClientAPIError.invalidResponse }
                settings.expiresAt = expiry
            }
        }
        if item.visibility == "specified" {
            let users = try await composeRecipients(item.visibleUserIds ?? [])
            settings.recipients = users.map { .init(id: $0.id, handle: $0.handle) }
        }
        return NativeDraft(text: item.text ?? "", cw: item.cw ?? "", useCW: item.cw != nil, visibility: item.visibility,
                           attachments: item.files.map(NativeAttachmentDraft.init(driveFile:)), options: settings)
    }
}

struct NativeServerDraftsView: View {
    @ObservedObject var session: NativeClientSession
    let replyID: String?
    let renoteID: String?
    let channelID: String?
    let canLoad: Bool
    let apply: (NativeDraft) -> Bool
    @Environment(\.dismiss) private var dismiss
    @State private var items: [NativeServerDraft] = []
    @State private var pendingDelete: NativeServerDraft?
    @State private var editing: NativeServerDraft?
    @State private var busy = false
    @State private var hasMore = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                if let error { Text(error).foregroundStyle(.red) }
                if !canLoad { Text("下書きを読み込むには編集中の内容を空にしてください。").font(.footnote) }
                if !busy && items.isEmpty && error == nil { Text("下書き・予約はありません。") }
                ForEach(items) { item in
                    VStack(alignment: .leading, spacing: 8) {
                        if item.isActuallyScheduled, let date = item.date {
                            Label(date.formatted(), systemImage: "calendar").foregroundStyle(ClientStyle.accent)
                        }
                        Text(verbatim: item.cw ?? item.text ?? "添付・投票のみ").lineLimit(3)
                        HStack {
                            if item.supportsUpdate {
                                Button(item.isActuallyScheduled ? "予約を変更" : "編集") { editing = item }
                                    .accessibilityIdentifier("native-server-draft-edit-" + item.id)
                            } else {
                                Text("Web版で編集").font(.caption)
                            }
                            if !item.isActuallyScheduled {
                                if item.canCopy(reply: replyID, renote: renoteID, channel: channelID) {
                                    Button("コピーして編集") { Task { await perform(item, delete: false) } }.disabled(!canLoad)
                                }
                            }
                            Spacer()
                            Button(item.isActuallyScheduled ? "予約を削除" : "削除", role: .destructive) { pendingDelete = item }
                        }.buttonStyle(.borderless)
                    }
                }
                if busy { ProgressView() }
                if hasMore { Button("さらに読み込む") { Task { await load(until: items.last?.id) } } }
            }
            .disabled(busy)
            .navigationTitle("下書き・予約").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("閉じる") { dismiss() } } }
            .task(id: session.revision) {
                editing = nil; pendingDelete = nil; items = []
                await load(until: nil)
            }
            .sheet(item: $editing) { draft in
                NativeServerDraftEditor(session: session, original: draft) { saved in
                    guard let index = items.firstIndex(where: { $0.id == draft.id && $0.userId == draft.userId }) else { return }
                    items[index] = saved
                }
            }
            .refreshable { await load(until: nil) }
            .confirmationDialog("サーバーから削除しますか？", isPresented: Binding(get: { pendingDelete != nil },
                set: { if !$0 { pendingDelete = nil } }), titleVisibility: .visible, presenting: pendingDelete) { item in
                Button("削除", role: .destructive) { Task { await perform(item, delete: true) } }
                Button("キャンセル", role: .cancel) {}
            }
        }
    }
    private func load(until: String?) async {
        guard !busy, let owner = session.user?.id else { return }
        let revision = session.revision
        busy = true; error = nil
        defer { busy = false }
        do {
            let page = try await session.api.serverDrafts(until: until)
            guard session.accepts(revision), session.user?.id == owner, page.allSatisfy({ $0.userId == owner }) else { return }
            if until == nil { items = [] }
            items += page.filter { item in !items.contains { $0.id == item.id } }
            hasMore = page.count == 30 && page.last?.id != until
        } catch { if session.accepts(revision) { self.error = NativeClientSession.explain(error) } }
    }
    private func perform(_ item: NativeServerDraft, delete: Bool) async {
        guard !busy, session.active, item.userId == session.user?.id else { return }
        let revision = session.revision
        busy = true; error = nil
        defer { busy = false }
        do {
            if delete {
                try await session.api.deleteServerDraft(item.id)
                if session.accepts(revision) { items.removeAll { $0.id == item.id } }
            } else {
                guard canLoad, item.canCopy(reply: replyID, renote: renoteID, channel: channelID) else { return }
                let draft = try await session.api.copyServerDraft(item)
                guard session.accepts(revision), item.userId == session.user?.id else { return }
                if apply(draft) { dismiss() } else { error = "この投稿先には読み込めません。" }
            }
        } catch { if session.accepts(revision) { self.error = NativeClientSession.explain(error) } }
    }
}
