// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI

/// A peer vote must use gridspace/private-action. The same note ID can
/// identify a different poll on the viewer's local server.
struct NativePeerVoteTarget: Hashable, Sendable {
    let id: String
    let peer: ServerOrigin
    let channel: String
    let primary: String?
    let conversation: String?

    init?(_ note: ClientPeerChannelNote, channel: String, origin: String, quoted: Bool = false) {
        guard let peer = try? ServerOrigin(origin), ClientFeedTab.validPeerID(channel),
              ClientFeedTab.validPeerID(note.id),
              note.belongs(to: channel, on: peer) || note.isDedicated(on: peer) else { return nil }
        self.peer = peer
        self.channel = channel
        if quoted {
            guard note.renoteUnavailable != true, let quote = note.renote,
                  let id = quote.id, ClientFeedTab.validPeerID(id), id == note.renoteId,
                  let source = quote.origin, (try? ServerOrigin(source)) == peer,
                  quote.poll != nil else { return nil }
            self.id = id
            primary = quote.channelId
            conversation = quote.conversationTarget
            guard primary == channel || conversation != nil else { return nil }
        } else {
            guard note.poll != nil else { return nil }
            id = note.id
            primary = note.channelId
            conversation = note.conversationTarget
        }
        guard primary == channel || conversation != nil else { return nil }
        if let conversation {
            guard primary == nil, conversation == peer.url.appendingPathComponent("notes/" + id).absoluteString else { return nil }
        }
    }

    func matches(_ note: ClientPeerChannelNote) -> Bool {
        guard note.id == id, note.channelId == primary, note.conversationTarget == conversation,
              note.poll != nil else { return false }
        return conversation == nil ? note.belongs(to: channel, on: peer) : note.isDedicated(on: peer)
    }
}

extension NativeAPI {
    func peerPoll(_ target: NativePeerVoteTarget, vote: (prepared: PeerAction, choice: Int)? = nil) async throws -> PeerAction {
        guard target.peer != origin else { throw ClientAPIError.invalidResponse }
        var body: [String: Any] = ["noteId": target.id, "action": "prepare"]
        if let uri = target.conversation { body["conversationUri"] = uri }
        else { body["channelId"] = target.channel }
        if let (prepared, choice) = vote {
            guard prepared.canInteract, target.matches(prepared.note), (0...100).contains(choice),
                  prepared.note.poll?.canVote(choice, at: Date()) == true,
                  !prepared.account.uri.isEmpty, prepared.account.uri.utf8.count <= 512 else {
                throw ClientAPIError.invalidResponse
            }
            body["action"] = "vote"
            body["expectedActorUri"] = prepared.account.uri
            body["choice"] = choice
        }
        try Task.checkCancellation()
        let response: PeerAction = try await request("gridspace/private-action", body, requiresAccount: true)
        guard target.matches(response.note), !response.account.uri.isEmpty, response.account.uri.utf8.count <= 512 else {
            throw ClientAPIError.invalidResponse
        }
        if let (prepared, choice) = vote {
            guard response.account.uri == prepared.account.uri,
                  let poll = response.note.poll, poll.choices.indices.contains(choice),
                  poll.choices[choice].text == prepared.note.poll?.choices[choice].text,
                  poll.choices[choice].isVoted == true else { throw ClientAPIError.invalidResponse }
        }
        return response
    }
}

struct NativePeerPollView: View {
    let initial: ClientPoll
    let target: NativePeerVoteTarget?
    let author: ClientPeerChannelNote.Author
    let emojis: [String: String]?
    @ObservedObject var session: NativeClientSession
    let open: (ClientRoute) -> Void
    let web: () -> Void
    let update: (ClientPeerChannelNote) -> Void
    @State private var latest: ClientPoll?
    @State private var showResults = false
    @State private var selected: Int?
    @State private var busy = false
    @State private var unknown = false
    @State private var error: String?
    @State private var lease = UUID()
    private var poll: ClientPoll { latest ?? initial }

    var body: some View {
        let now = Date()
        let closed = poll.closed(at: now)
        let canVote = poll.choices.indices.contains { poll.canVote($0, at: now) }
        let show = showResults || closed || !canVote
        VStack(alignment: .leading, spacing: 7) {
            ForEach(Array(poll.choices.enumerated()), id: \.offset) { index, choice in
                HStack {
                    if choice.isVoted == true { Image(systemName: "checkmark.circle.fill").foregroundStyle(.tint) }
                    NativeMFMText(text: choice.text, origin: session.origin, authorHost: author.host,
                                  emojis: emojis ?? [:], openLink: { open(.link($0)) })
                    Spacer()
                    if show { Text("\(choice.votes)票").font(.caption.monospacedDigit()) }
                    if target != nil && poll.canVote(index, at: now) {
                        Button("投票") { selected = index }
                            .accessibilityLabel("「\(choice.text)」に投票")
                            .accessibilityIdentifier("native-peer-vote-\(index)")
                            .disabled(busy || unknown || !session.active)
                    }
                }.frame(minHeight: canVote ? 44 : 24)
                if show { ProgressView(value: Double(max(0, choice.votes)), total: Double(max(1, poll.totalVotes))) }
            }
            Text("計\(poll.totalVotes)票" + (poll.multiple ? "・複数回答可" : "")).font(.caption).foregroundStyle(.secondary)
            if closed { Text("投票終了").font(.caption) }
            else if let date = poll.expiration { Text("締切 \(date.formatted())").font(.caption) }
            if busy { ProgressView("投票を確認中") }
            if let error { Text(error).font(.caption).foregroundStyle(.secondary) }
            HStack {
                if canVote { Button(show ? "結果を隠す" : "結果を見る") { showResults.toggle() } }
                if target != nil { Button("結果を更新") { perform(nil) }.disabled(busy) }
                if target == nil || error != nil { Button("Web版で確認", action: web) }
            }.font(.caption)
        }
        .padding(.vertical, 4)
        .onChange(of: initial) { value in latest = value; selected = nil }
        .onDisappear { reset() }
        .onChange(of: session.revision) { _ in reset() }
        .confirmationDialog("この選択肢に投票しますか？", isPresented: Binding(
            get: { selected != nil }, set: { if !$0 { selected = nil } }), titleVisibility: .visible) {
            if let selected, poll.choices.indices.contains(selected) {
                Button("投票する") { perform(selected) }
            }
            Button("キャンセル", role: .cancel) {}
        } message: {
            if let selected, poll.choices.indices.contains(selected) { Text(verbatim: poll.choices[selected].text) }
        }
    }

    private func reset() {
        lease = UUID()
        latest = nil
        busy = false
        error = nil
        selected = nil
        unknown = false
        showResults = false
    }

    private func perform(_ choice: Int?) {
        guard let target, !busy, session.active, session.signedIn, choice == nil || !unknown else { return }
        let revision = session.revision, request = lease, api = session.api, original = poll
        busy = true
        error = nil
        Task { @MainActor in
            defer { if lease == request { busy = false } }
            var sending = false
            do {
                let prepared = try await api.peerPoll(target)
                guard lease == request, session.accepts(revision), let current = prepared.note.poll else { return }
                latest = current
                unknown = false
                update(prepared.note)
                guard let choice else { return }
                guard prepared.canInteract, current.canVote(choice, at: Date()), original.choices.indices.contains(choice),
                      current.choices[choice].text == original.choices[choice].text, current.multiple == original.multiple else {
                    error = "投票状態または操作権限が変わりました。"
                    return
                }
                sending = true
                let committed = try await api.peerPoll(target, vote: (prepared, choice))
                guard lease == request, session.accepts(revision) else { return }
                latest = committed.note.poll
                update(committed.note)
                if !current.multiple { showResults = true }
            } catch {
                guard lease == request, session.accepts(revision) else { return }
                if case ClientAPIError.rejected(let status, _) = error, (400..<500).contains(status), status != 408 {
                    self.error = "投票権限またはサーバーの対応状況を確認してください。"
                } else if sending {
                    unknown = true
                    self.error = "投票結果が不明です。再送せず結果を更新してください。"
                } else {
                    self.error = "投票の状態を確認できませんでした。"
                }
            }
        }
    }
}
