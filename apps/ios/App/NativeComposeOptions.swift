// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI

struct NativeComposeOptions: Codable, Equatable, Sendable {
    enum Delivery: String, Codable, CaseIterable, Sendable {
        case federated = "通常の連合"
        case noRelay = "リレーに配信しない"
        case local = "連合なし"
    }
    enum Reactions: String, Codable, CaseIterable, Sendable {
        case all, likeOnly, likeOnlyForRemote, nonSensitiveOnly, nonSensitiveOnlyForLocalLikeOnlyForRemote

        var title: String {
            switch self {
            case .all: "すべて"
            case .likeOnly: "いいねのみ"
            case .likeOnlyForRemote: "リモートはいいねのみ"
            case .nonSensitiveOnly: "センシティブな絵文字を除く"
            case .nonSensitiveOnlyForLocalLikeOnlyForRemote: "センシティブを除き、リモートはいいねのみ"
            }
        }
    }
    struct Recipient: Codable, Equatable, Identifiable, Sendable {
        let id: String
        let handle: String
    }
    var delivery = Delivery.federated
    var reactions = Reactions.all
    var recipients: [Recipient] = []
    var pollEnabled = false
    var choices = ["", ""]
    var multiple = false
    var expiresAt: Date?
    var scheduledAt: Date?
    var hashtags = ""
    var noExtractMentions = false
    var noExtractHashtags = false
    var noExtractEmojis = false

    var cleanedChoices: [String] { choices.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) } }
    var tags: String {
        hashtags.split(whereSeparator: { $0.isWhitespace }).map { $0.hasPrefix("#") ? String($0) : "#" + $0 }.joined(separator: " ")
    }
    func content(_ text: String) -> String {
        guard !tags.isEmpty else { return text }
        return text.isEmpty || text.hasSuffix("\n") ? text + tags : text + "\n" + tags
    }

    func issue(visibility: String, now: Date = Date()) -> String? {
        if visibility == "specified" {
            if recipients.isEmpty || recipients.contains(where: { $0.id.isEmpty }) ||
                Set(recipients.map(\.id)).count != recipients.count { return "ダイレクトの宛先を確認してください。" }
        }
        if pollEnabled {
            guard (2...10).contains(choices.count), cleanedChoices.allSatisfy({ (1...50).contains($0.unicodeScalars.count) })
                else { return "投票には1〜50文字の選択肢を2〜10個入力してください。" }
            if Set(cleanedChoices).count != choices.count { return "投票の選択肢が重複しています。" }
            if let expiresAt, expiresAt <= (scheduledAt ?? now) { return "投票の締切は投稿より後にしてください。" }
        }
        if let scheduledAt, scheduledAt <= now { return "予約日時を未来に設定してください。" }
        return nil
    }

    func parameters(visibility: String, forceLocal: Bool, now: Date = Date()) throws -> [String: Any] {
        guard issue(visibility: visibility, now: now) == nil else { throw ClientAPIError.invalidResponse }
        var body: [String: Any] = [:]
        if visibility == "specified" { body["visibleUserIds"] = recipients.map(\.id) }
        if forceLocal || (delivery == .local && visibility != "specified") { body["localOnly"] = true }
        else if delivery == .noRelay && visibility != "specified" { body["noRelay"] = true }
        if reactions != .all { body["reactionAcceptance"] = reactions.rawValue }
        if noExtractMentions { body["noExtractMentions"] = true }
        if noExtractHashtags { body["noExtractHashtags"] = true }
        if noExtractEmojis { body["noExtractEmojis"] = true }
        if pollEnabled {
            var poll: [String: Any] = ["choices": cleanedChoices, "multiple": multiple]
            if let expiresAt { poll["expiresAt"] = Int(expiresAt.timeIntervalSince1970 * 1000) }
            body["poll"] = poll
        }
        return body
    }
}

struct NativeComposeOptionsView: View {
    @ObservedObject var session: NativeClientSession
    @Binding var options: NativeComposeOptions
    let direct: Bool
    let forceLocal: Bool
    let requiredRecipient: ClientUser?
    let originalRecipientIDs: [String]
    let schedulingAvailable: Bool
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var status: String?
    @State private var candidate: ClientUser?
    @State private var searching = false

    var body: some View {
        NavigationStack {
            Form {
                if direct { recipients }
                NativeComposePollEditor(options: $options)
                Section("公開設定") {
                    if forceLocal { Label("連合なし", systemImage: "house") }
                    else if !direct {
                        Picker("配信", selection: $options.delivery) {
                            ForEach(NativeComposeOptions.Delivery.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                        }
                        if options.delivery == .noRelay {
                            Text("通常の連合は維持し、リレーへの直接配信だけを止めます。").font(.footnote)
                        }
                    }
                    Picker("リアクションの受付", selection: $options.reactions) {
                        ForEach(NativeComposeOptions.Reactions.allCases, id: \.self) { Text($0.title).tag($0) }
                    }
                }
                Section("ハッシュタグ") {
                    TextField("スペース区切りで入力", text: $options.hashtags)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                }
                if schedulingAvailable || options.scheduledAt != nil {
                    Section {
                        Toggle("予約投稿", isOn: optionalDate($options.scheduledAt, after: Date()))
                        if options.scheduledAt != nil {
                            DatePicker("投稿日時", selection: dateValue($options.scheduledAt), in: Date()...)
                        }
                    }
                }
                DisclosureGroup("自動抽出を無効にする") {
                    Toggle("メンション", isOn: $options.noExtractMentions)
                    Toggle("ハッシュタグ", isOn: $options.noExtractHashtags)
                    Toggle("カスタム絵文字", isOn: $options.noExtractEmojis)
                }
                if let issue = options.issue(visibility: direct ? "specified" : "public") { Text(issue).foregroundStyle(.orange) }
            }
            .navigationTitle("投稿の設定").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("完了") { dismiss() } } }
        }
    }
    private var otherRecipients: [String] {
        originalRecipientIDs.filter { id in
            id != session.user?.id && !options.recipients.contains(where: { $0.id == id })
        }
    }
    private var recipients: some View {
        Section("ダイレクトの宛先") {
            ForEach(options.recipients) { user in
                HStack {
                    Text(verbatim: user.handle)
                    Spacer()
                    if requiredRecipient?.id != user.id {
                        Button(role: .destructive) { options.recipients.removeAll { $0.id == user.id } } label: {
                            Image(systemName: "minus.circle")
                        }.buttonStyle(.borderless).accessibilityLabel("宛先から外す")
                    }
                }
            }
            if !otherRecipients.isEmpty {
                Button("元の宛先も追加（\(otherRecipients.count)人）") { Task { await addOriginalRecipients() } }.disabled(searching)
            }
            HStack {
                TextField("@ユーザー名 または @user@host", text: $query)
                    .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.emailAddress)
                    .onChange(of: query) { _ in candidate = nil; status = nil }
                Button("検索") { Task { await lookup() } }.buttonStyle(.borderless).disabled(searching || query.isEmpty)
            }
            if let candidate {
                Button("\(candidate.handle) を追加") {
                    options.recipients.append(.init(id: candidate.id, handle: candidate.handle))
                    query = ""; self.candidate = nil
                }.disabled(options.recipients.contains { $0.id == candidate.id })
            }
            if let status { Text(status).foregroundStyle(.secondary) }
        }
    }
    private func addOriginalRecipients() async {
        let ids = otherRecipients, generation = session.revision
        guard !ids.isEmpty, session.active, !searching else { return }
        status = nil; searching = true
        defer { searching = false }
        do {
            let recipients = try await session.api.composeRecipients(ids)
            guard session.accepts(generation), ids == otherRecipients, !Task.isCancelled else { return }
            guard !forceLocal || recipients.allSatisfy({ $0.host == nil }) else {
                status = "連合なしのため、リモートのユーザーは追加できません。"; return
            }
            options.recipients += recipients.map { .init(id: $0.id, handle: $0.handle) }
        } catch { if session.accepts(generation) { status = "元の宛先を確認できませんでした。" } }
    }
    private func lookup() async {
        let input = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let pieces = (input.hasPrefix("@") ? String(input.dropFirst()) : input).split(separator: "@", omittingEmptySubsequences: false)
        guard (1...2).contains(pieces.count), !pieces.contains(where: \.isEmpty) else { status = "ユーザー名を確認してください。"; return }
        let revision = session.revision, original = query
        searching = true; status = nil; candidate = nil
        defer { searching = false }
        do {
            let user = try await session.api.user(username: String(pieces[0]), host: pieces.count == 2 ? String(pieces[1]) : nil)
            guard session.accepts(revision), query == original else { return }
            if forceLocal && user.host != nil { status = "連合なしのため、ローカルのユーザーを選んでください。" }
            else { candidate = user }
        } catch { if query == original { status = "ユーザーが見つかりません。名前とサーバー名を確認してください。" } }
    }
}

struct NativeComposePollEditor: View {
    @Binding var options: NativeComposeOptions
    var body: some View {
        Section {
            Toggle("投票をつける", isOn: $options.pollEnabled).accessibilityIdentifier("native-compose-poll")
            if options.pollEnabled {
                ForEach(options.choices.indices, id: \.self) { i in
                    HStack {
                        TextField("選択肢 \(i + 1)", text: Binding(get: {
                            options.choices.indices.contains(i) ? options.choices[i] : ""
                        }, set: { if options.choices.indices.contains(i) { options.choices[i] = $0 } }))
                        if options.choices.count > 2 {
                            Button(role: .destructive) { options.choices.remove(at: i) } label: {
                                Image(systemName: "minus.circle")
                            }.buttonStyle(.borderless).accessibilityLabel("選択肢を削除")
                        }
                    }
                }
                if options.choices.count < 10 { Button("選択肢を追加") { options.choices.append("") } }
                Toggle("複数回答", isOn: $options.multiple)
                Toggle("締切を設定", isOn: optionalDate($options.expiresAt, after: options.scheduledAt ?? Date()))
                if options.expiresAt != nil {
                    DatePicker("締切", selection: dateValue($options.expiresAt), in: (options.scheduledAt ?? Date())...)
                }
            }
        }
    }
}

private func optionalDate(_ binding: Binding<Date?>, after start: Date) -> Binding<Bool> {
    Binding(get: { binding.wrappedValue != nil }, set: { binding.wrappedValue = $0 ? start.addingTimeInterval(3600) : nil })
}
private func dateValue(_ binding: Binding<Date?>) -> Binding<Date> {
    Binding(get: { binding.wrappedValue ?? Date() }, set: { binding.wrappedValue = $0 })
}

extension NativeAPI {
    func composeRecipients(_ ids: [String]) async throws -> [ClientUser] {
        if ids.isEmpty { return [] }
        let users: [ClientUser] = try await request("users/show", ["userIds": ids], requiresAccount: true)
        guard users.map(\.id) == ids else { throw ClientAPIError.invalidResponse }
        return users
    }
}
