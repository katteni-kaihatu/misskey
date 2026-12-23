// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI

enum NativePeerReactionKey {
    /// A local shortcode on a peer note belongs to that peer. Preserve the
    /// exact raw key on removal, and keep picker choices local to the user.
    static func adding(_ value: String, source: ServerOrigin) -> String {
        guard let name = ClientEmojiSearch.localName(value), !name.isEmpty,
              name.range(of: #"^[a-zA-Z0-9_+-]+$"#, options: .regularExpression) != nil else { return value }
        return ":" + name + "@" + source.host + ":"
    }
}

struct NativePeerReactions<Actions: View>: View {
    let note: ClientPeerChannelNote
    let channel: String
    let origin: String
    @ObservedObject var session: NativeClientSession
    let update: (ClientPeerChannelNote) -> Void
    let expanded: Bool
    @ViewBuilder let actions: (Bool, @escaping () -> Void) -> Actions
    @State private var busy = false
    @State private var picker = false
    @State private var actorURI: String?
    @State private var error: String?
    @State private var needsLogin = false
    @State private var lease = UUID()

    @State private var web = false

    var body: some View {
        VStack(alignment: .leading) {
            if expanded, let counts = note.reactions, !counts.isEmpty {
                NativeReactionButtons(counts: counts) { value, count in
                    let own = note.ownReactions.contains { ClientEmojiSearch.equivalent($0, value) }
                    let actors = note.reactors(for: value)
                    Button { perform(value, fromChip: true) } label: {
                        NativeReactionBadge(selected: own) {
                            if let peer = try? ServerOrigin(origin) {
                                NativeReactionIcon(value: value, origin: peer, urls: note.reactionEmojis)
                            }
                            if actors.isEmpty {
                                Text(count, format: .number).font(.subheadline)
                                    .foregroundStyle(own ? ClientStyle.accent : Color.secondary)
                            } else {
                                HStack(spacing: 2) {
                                    ForEach(actors, id: \.uri) { actor in
                                        NativeRemoteImage(url: clientImageURL(actor.avatarUrl), fill: true, placeholder: "person.fill")
                                            .frame(width: 14, height: 14).clipShape(Circle()).accessibilityHidden(true)
                                    }
                                }
                            }
                        }
                    }
                    .accessibilityLabel(value + "、" + String(count) + "件")
                    .accessibilityValue(actors.map { "@" + $0.username + "@" + $0.host }.joined(separator: "、"))
                    .accessibilityAddTraits(own ? .isSelected : [])
                    .accessibilityIdentifier("native-peer-chip:" + note.id + ":" + value)
                }.disabled(busy || !session.active)
            }
            actions(busy) { perform(nil) }
            if let error {
                Text(error).font(.caption).foregroundStyle(.secondary)
                if needsLogin { Button("ログインを更新") { Task { await session.signIn() } } }
                Button("Web版でノートを開く") { web = true }
            }
        }
        .buttonStyle(.borderless)
        .sheet(isPresented: $picker) {
            NativeEmojiPicker(session: session, currents: note.ownReactions, choose: { choice in
                perform(choice.value, expected: actorURI)
            }, remove: { value in perform(value, expected: actorURI, removeOnly: true) })
        }
        .sheet(isPresented: $web) { NativeNoteWebView(origin: session.origin, url: note.webURL(local: session.origin, channel: channel)) }
        .onDisappear { lease = UUID(); busy = false; picker = false; actorURI = nil }
    }

    private func perform(_ value: String?, expected: String? = nil, removeOnly: Bool = false, fromChip: Bool = false) {
        guard !busy, session.active, session.signedIn, let peer = try? ServerOrigin(origin) else { return }
        let generation = session.revision, current = lease, api = session.api
        busy = true; error = nil; needsLogin = false
        Task { @MainActor in
            defer { if current == lease { busy = false } }
            do {
                let info = try await api.peerReaction(note, channel: channel, peer: peer, actor: expected)
                guard current == lease, session.accepts(generation) else { return }
                update(info.note)
                guard info.canInteract else { error = "このノートにはリアクションできません。連携設定をご確認ください。"; return }
                guard let value else { actorURI = info.account.uri; picker = true; return }
                let own = info.note.ownReactions.first { ClientEmojiSearch.equivalent($0, value) }
                guard !removeOnly || own != nil else { return }
                let added = fromChip ? NativePeerReactionKey.adding(value, source: peer) : value
                let result = try await api.peerReaction(info.note, channel: channel, peer: peer,
                    actor: info.account.uri, value: own ?? added, removing: own != nil)
                guard current == lease, session.accepts(generation) else { return }
                update(result.note)
            } catch {
                guard current == lease, session.accepts(generation) else { return }
                switch error {
                case ClientAPIError.rejected(_, "PERMISSION_DENIED"), ClientAPIError.notAuthenticated:
                    needsLogin = true
                    self.error = "連携先でリアクションするにはログインを更新してください。"
                case ClientAPIError.rejected(_, "GRIDSPACE_ACTION_UNAVAILABLE"):
                    needsLogin = true
                    self.error = "連携先の操作権限とログイン状態をご確認ください。"
                case ClientAPIError.rejected(_, "ACCESS_DENIED"):
                    self.error = "このサーバーはアプリからのリアクションに未対応です。"
                default:
                    self.error = "リアクションを確認できませんでした。更新して連携状態をご確認ください。"
                }
            }
        }
    }
}
