// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI

struct NativeNoteReport: View {
    let note: ClientNote
    @ObservedObject var session: NativeClientSession
    let done: () -> Void
    @StateObject private var request = NativeNoteRequest()
    @State private var reason = ""
    @State private var confirmation = false
    @State private var sent = false

    var body: some View {
        Form {
            Section("通報対象") {
                Text(note.user.handle)
                Text(note.localNoteURL(origin: session.origin).absoluteString)
                    .font(.caption).foregroundStyle(.secondary)
            }
            Section("通報理由") {
                TextField("問題の内容を入力", text: $reason, axis: .vertical).lineLimit(4...12)
            }
            Section {
                Button("管理者に通報", role: .destructive) { confirmation = true }
                    .disabled(reason.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || sent || request.busy)
                if request.busy { ProgressView() }
                if let error = request.error { Text(error).foregroundStyle(.secondary) }
            }
        }
        .navigationTitle("ノートの通報")
        .confirmationDialog("このノートのリンクと通報理由を管理者に送信しますか？",
                            isPresented: $confirmation, titleVisibility: .visible) {
            Button("送信", role: .destructive) {
                Task {
                    if let _ = await request.perform(session, { try await $0.reportNote(note, reason: reason) }) {
                        sent = true
                        done()
                        session.message = "通報を送信しました"
                    }
                }
            }
        }
    }
}

struct NativeWordMuteSettings: View {
    @ObservedObject var session: NativeClientSession
    @StateObject private var request = NativeNoteRequest()
    @State private var words: NativeMutedWords?
    @State private var hard = false
    @State private var input = ""
    @State private var deletion: Int?
    private var proposed: NativeMutedWord? {
        let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { return nil }
        if text.hasPrefix("/"), text.dropFirst().contains("/") { return .regex(text) }
        return .words(text.split(whereSeparator: \.isWhitespace).map(String.init))
    }

    var body: some View {
        List {
            Picker("ミュート方法", selection: $hard) {
                Text("ソフト").tag(false)
                Text("ハード").tag(true)
            }.pickerStyle(.segmented)
            if let words {
                Section {
                    TextField("単語または /正規表現/i", text: $input)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    Button("追加") {
                        if let proposed { update(words, list: words[hard] + [proposed]) }
                    }
                    .disabled(proposed == nil || proposed.map { words[hard].contains($0) } == true)
                } footer: {
                    Text("空白で区切ると、すべての語を含むノートが対象です。" + (hard ? "ハードは非表示にします。" : "ソフトは折りたたみます。"))
                }
                Section("登録済み") {
                    ForEach(words[hard].indices, id: \.self) { index in
                        HStack {
                            Text(words[hard][index].label)
                            Spacer()
                            Button(role: .destructive) { deletion = index } label: { Image(systemName: "trash") }
                                .accessibilityLabel("ミュートを解除")
                        }
                    }
                    if words[hard].isEmpty { Text("登録はありません").foregroundStyle(.secondary) }
                }
                .confirmationDialog("このワードのミュートを解除しますか？", isPresented: Binding(
                    get: { deletion != nil }, set: { if !$0 { deletion = nil } }), titleVisibility: .visible, presenting: deletion) { index in
                    Button("解除", role: .destructive) {
                        var list = words[hard]
                        guard list.indices.contains(index) else { return }
                        list.remove(at: index)
                        update(words, list: list)
                    }
                }
            }
            if let error = request.error { ClientErrorRow(message: error) { Task { await load() } } }
            if request.busy { ProgressView() }
        }
        .disabled(request.busy)
        .navigationTitle("ワードミュート")
        .task { await load() }
    }

    private func load() async {
        words = await request.perform(session) { try await $0.wordMutes() }
    }

    private func update(_ original: NativeMutedWords, list: [NativeMutedWord]) {
        let type = hard
        Task {
            if let _ = await request.perform(session, { try await $0.updateWordMutes(from: original, hard: type, words: list) }) {
                words?[type] = list
                input = ""
                await session.restore()
            }
        }
    }
}
