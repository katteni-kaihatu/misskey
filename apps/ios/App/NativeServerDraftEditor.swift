// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI

private func draftValue<T>(_ value: T?) -> Any {
    if let value { return value }
    return NSNull()
}

extension NativeServerDraft.Poll {
    var deadline: Int? {
        guard let raw = expiresAt else { return nil }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let date = formatter.date(from: raw) ?? ISO8601DateFormatter().date(from: raw) else { return nil }
        return Int((date.timeIntervalSince1970 * 1000).rounded())
    }
    var supported: Bool {
        (expiresAt == nil || deadline != nil) && (expiredAfter == nil || (expiredAfter ?? 0) > 0) &&
            choices.count <= 10 && Set(choices).count == choices.count &&
            choices.allSatisfy { (1...50).contains($0.unicodeScalars.count) }
    }
    var fields: [String: Any] {
        ["choices": choices, "multiple": multiple, "expiresAt": draftValue(deadline), "expiredAfter": draftValue(expiredAfter)]
    }
}

extension NativeServerDraft {
    var supportsUpdate: Bool {
        guard !id.isEmpty, !userId.isEmpty, includeDefault == nil, channelIds == nil, channelTargets == nil, noRelay != true,
              ["public", "home", "followers", "specified"].contains(visibility), poll?.supported != false,
              !isActuallyScheduled || scheduledAt != nil, visibility != "specified" || visibleUserIds?.isEmpty == false,
              fileIds.count <= 16, files.map(\.id) == fileIds, Set(fileIds).count == fileIds.count,
              files.allSatisfy({ $0.userId == nil || $0.userId == userId }),
              gridspaceQuote == nil || (localOnly && replyId == nil && renoteId == nil) else { return false }
        if let reactionAcceptance {
            guard let reaction = NativeComposeOptions.Reactions(rawValue: reactionAcceptance), reaction != .all else { return false }
        }
        return true
    }

    /// Compare writable fields and attachment metadata. File preview URLs can
    /// change between reads without changing the draft.
    func sameContext(as other: NativeServerDraft) -> Bool {
        guard supportsUpdate, other.supportsUpdate, id == other.id, userId == other.userId, replyId == other.replyId,
              renoteId == other.renoteId, gridspaceQuote == other.gridspaceQuote, channelId == other.channelId,
              visibility == other.visibility, (visibleUserIds ?? []) == (other.visibleUserIds ?? []),
              localOnly == other.localOnly, reactionAcceptance == other.reactionAcceptance,
              fileIds == other.fileIds, poll == other.poll else { return false }
        return zip(files, other.files).allSatisfy { lhs, rhs in
            lhs.name == rhs.name && lhs.type == rhs.type && lhs.comment == rhs.comment &&
            lhs.isSensitive == rhs.isSensitive && lhs.size == rhs.size && lhs.userId == rhs.userId
        }
    }
}

struct NativeServerDraftEdit: Sendable {
    let original: NativeServerDraft
    var text: String
    var cw: String
    var hashtag: String
    var scheduled: Bool
    var date: Date
    init(_ original: NativeServerDraft) {
        self.original = original
        text = original.text ?? ""
        cw = original.cw ?? ""
        hashtag = original.hashtag ?? ""
        scheduled = original.isActuallyScheduled
        date = original.date ?? Date().addingTimeInterval(3600)
    }
    var scheduledAt: Int? {
        if !scheduled { return original.isActuallyScheduled ? nil : original.scheduledAt }
        if date == original.date { return original.scheduledAt }
        return Int((date.timeIntervalSince1970 * 1000).rounded())
    }
    private var newText: String? { text == (original.text ?? "") ? original.text : text }
    private var newCW: String? { cw.isEmpty ? nil : cw }
    private var newTag: String? { hashtag == (original.hashtag ?? "") ? original.hashtag : hashtag.isEmpty ? nil : hashtag }
    var changed: Bool {
        original.text != newText || original.cw != newCW || original.hashtag != newTag ||
            original.isActuallyScheduled != scheduled || original.scheduledAt != scheduledAt
    }

    func issue(now: Date = Date()) -> String? {
        let current = Int(now.timeIntervalSince1970 * 1000)
        if !original.supportsUpdate { return "この下書きはWeb版で編集してください。" }
        if original.isActuallyScheduled, (original.scheduledAt ?? 0) <= current { return "予約時刻を過ぎました。投稿履歴を確認してください。" }
        if text.unicodeScalars.count > 3000 || cw.unicodeScalars.count > 100 || hashtag.unicodeScalars.count > 128 {
            return "本文は3000文字、CWは100文字、ハッシュタグは128文字以内で入力してください。"
        }
        if scheduled {
            if (scheduledAt ?? 0) <= current { return "予約日時を未来に設定してください。" }
            if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, original.fileIds.isEmpty,
               original.renoteId == nil, original.gridspaceQuote == nil, original.poll == nil { return "予約するには本文を入力してください。" }
            if let poll = original.poll, poll.choices.count < 2 { return "投票の選択肢が不足しています。Web版で修正してください。" }
        }
        if let deadline = original.poll?.deadline, deadline <= (scheduled ? scheduledAt ?? current : current) {
            return "投票の締切前に投稿できる日時を選択してください。"
        }
        return nil
    }

    func matches(_ draft: NativeServerDraft) -> Bool {
        original.sameContext(as: draft) && draft.text == newText && draft.cw == newCW && draft.hashtag == newTag &&
            draft.scheduledAt == scheduledAt && draft.isActuallyScheduled == scheduled
    }

    func parameters(fresh: NativeServerDraft, now: Date = Date()) throws -> [String: Any] {
        guard NativeServerDraftEdit(original).matches(fresh) else { throw NativeDraftEditFailure.conflict }
        guard changed, issue(now: now) == nil else { throw NativeDraftEditFailure.invalid }
        // notes/drafts/update resets absent timestamps. Send the complete
        // original delivery and poll configuration even for text-only edits.
        return ["draftId": original.id, "text": draftValue(newText), "cw": draftValue(newCW), "hashtag": draftValue(newTag),
                "visibility": original.visibility, "localOnly": original.localOnly, "visibleUserIds": original.visibleUserIds ?? [],
                "reactionAcceptance": draftValue(original.reactionAcceptance), "replyId": draftValue(original.replyId),
                "renoteId": draftValue(original.renoteId), "channelId": draftValue(original.channelId),
                "gridspaceQuote": draftValue(original.gridspaceQuote), "fileIds": original.fileIds,
                "poll": draftValue(original.poll?.fields), "isActuallyScheduled": scheduled, "scheduledAt": draftValue(scheduledAt)]
    }
}

enum NativeDraftEditFailure: Error, Equatable { case conflict, invalid, unknown }

extension NativeAPI {
    /// The draft API has no show endpoint. Compare a fresh page from list,
    /// including drafts that moved to an older page while editing.
    func currentServerDraft(_ item: NativeServerDraft) async throws -> NativeServerDraft {
        var until: String?
        var seen = Set<String>()
        while true {
            try Task.checkCancellation()
            let page = try await serverDrafts(until: until)
            guard page.allSatisfy({ $0.userId == item.userId }), Set(page.map(\.id)).count == page.count else {
                throw NativeDraftEditFailure.conflict
            }
            if let fresh = page.first(where: { $0.id == item.id }) { return fresh }
            guard page.count == 30, let cursor = page.last?.id, seen.insert(cursor).inserted else { throw NativeDraftEditFailure.conflict }
            until = cursor
        }
    }

    func updateServerDraft(_ edit: NativeServerDraftEdit, fresh: NativeServerDraft) async throws -> NativeServerDraft {
        struct Result: Decodable { let updatedDraft: NativeServerDraft }
        try Task.checkCancellation()
        let body = try edit.parameters(fresh: fresh)
        do {
            let result: Result = try await request("notes/drafts/update", body, requiresAccount: true)
            guard edit.matches(result.updatedDraft) else { throw NativeDraftEditFailure.unknown }
            return result.updatedDraft
        } catch {
            if case ClientAPIError.rejected(let status, _) = error, (400..<500).contains(status), status != 408 { throw error }
            throw NativeDraftEditFailure.unknown
        }
    }
}

struct NativeServerDraftEditor: View {
    @ObservedObject var session: NativeClientSession
    let saved: (NativeServerDraft) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var edit: NativeServerDraftEdit
    @State private var busy = false
    @State private var confirmSchedule = false
    @State private var locked = false
    @State private var error: String?
    @State private var recipients: [ClientUser] = []
    private var item: NativeServerDraft { edit.original }

    init(session: NativeClientSession, original: NativeServerDraft, saved: @escaping (NativeServerDraft) -> Void) {
        self.session = session; self.saved = saved
        _edit = State(initialValue: NativeServerDraftEdit(original))
    }

    private var scheduleAction: String {
        if edit.scheduled { return item.isActuallyScheduled ? "予約を変更" : "投稿を予約" }
        return "予約を解除して下書きに戻す"
    }

    var body: some View {
        NavigationStack {
            Form {
                if let error { Text(error).foregroundStyle(.red) }
                Section("内容") {
                    TextField("内容の警告（CW）", text: $edit.cw, axis: .vertical)
                    TextEditor(text: $edit.text).frame(minHeight: 110).accessibilityLabel("本文")
                    TextField("ハッシュタグ", text: $edit.hashtag, axis: .vertical)
                }
                Section {
                    Toggle("予約投稿", isOn: $edit.scheduled)
                    if edit.scheduled { DatePicker("投稿日時", selection: $edit.date) }
                } footer: {
                    if item.isActuallyScheduled, let date = item.date {
                        Text("現在の予約日時は\(date.formatted())です。変更を保存するまでは元の予約が有効です。")
                    }
                }
                fixedSettings
                if let issue = edit.issue() { Text(issue).foregroundStyle(.orange) }
            }
            .disabled(busy || locked)
            .navigationTitle(item.isActuallyScheduled ? "予約を変更" : "下書きを編集")
            .navigationBarTitleDisplayMode(.inline)
            .interactiveDismissDisabled(busy || (edit.changed && !locked))
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("閉じる") { dismiss() }.disabled(busy) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("保存") {
                        if edit.scheduled || item.isActuallyScheduled { confirmSchedule = true }
                        else { Task { await update() } }
                    }.disabled(busy || locked || !edit.changed || edit.issue() != nil)
                }
            }
            .confirmationDialog("予約の変更を保存しますか？", isPresented: $confirmSchedule, titleVisibility: .visible) {
                Button(scheduleAction) { Task { await update() } }
                Button("キャンセル", role: .cancel) {}
            } message: {
                if edit.scheduled { Text("投稿日時  " + edit.date.formatted()) }
            }
            .task {
                guard item.visibility == "specified", let ids = item.visibleUserIds else { return }
                let revision = session.revision
                if let users = try? await session.api.composeRecipients(ids), session.accepts(revision) { recipients = users }
            }
        }
    }

    private var fixedSettings: some View {
        Section("そのまま引き継ぐ設定") {
            let titles = ["public": "パブリック", "home": "ホーム", "followers": "フォロワー", "specified": "ダイレクト"]
            Text(titles[item.visibility] ?? item.visibility)
            if item.localOnly { Label("連合なし", systemImage: "house") }
            if let id = item.channelId { Text("チャンネル  " + id) }
            if let id = item.replyId { Text("返信先  " + id) }
            if let id = item.renoteId { Text("リノート元  " + id) }
            if let quote = item.gridspaceQuote { Text(verbatim: "引用元  " + quote) }
            if item.visibility == "specified" {
                Text(verbatim: "宛先  " + (recipients.isEmpty ? (item.visibleUserIds ?? []) : recipients.map(\.handle)).joined(separator: "、"))
            }
            if let reactions = item.reactionAcceptance.flatMap(NativeComposeOptions.Reactions.init(rawValue:)) {
                Text("リアクション  " + reactions.title)
            }
            ForEach(item.files) { file in Label(file.name, systemImage: "paperclip") }
            if let poll = item.poll {
                Label(poll.choices.joined(separator: " / "), systemImage: "chart.bar")
                if let deadline = poll.deadline { Text("締切  " + Date(timeIntervalSince1970: Double(deadline) / 1000).formatted()) }
                if let duration = poll.expiredAfter { Text("締切は投稿から\(duration / 1000)秒後です。") }
            }
        }
        .font(.subheadline)
    }

    private func update() async {
        guard session.active, !busy, !locked, edit.changed, edit.issue() == nil, session.accountID == item.userId else { return }
        let revision = session.revision, api = session.api
        busy = true; error = nil
        defer { busy = false }
        do {
            let fresh = try await api.currentServerDraft(item)
            guard session.accepts(revision), session.accountID == item.userId, !Task.isCancelled else { return }
            let result = try await api.updateServerDraft(edit, fresh: fresh)
            guard session.accepts(revision) else { return }
            saved(result); dismiss()
        } catch {
            guard session.accepts(revision) else { return }
            switch error {
            case NativeDraftEditFailure.conflict:
                locked = true
                self.error = "下書きが変更または削除されたため保存を中止しました。閉じて一覧を更新してください。"
            case NativeDraftEditFailure.unknown:
                locked = true
                self.error = "保存結果を確認できません。自動再送はしていません。閉じて一覧を更新してください。"
            case NativeDraftEditFailure.invalid: self.error = edit.issue() ?? "入力内容を確認してください。"
            default: self.error = NativeClientSession.explain(error)
            }
        }
    }
}
