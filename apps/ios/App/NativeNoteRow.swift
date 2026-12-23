// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI

struct NativeChannelDestination {
    let label: String
    let feed: ClientFeedTab?

    init(id: String, name: String?, origin: ServerOrigin?, local: ServerOrigin, state: String = "active") {
        let trimmed = name?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let title = trimmed.isEmpty ? id : trimmed
        let suffix = state == "active" ? "" : state == "pending" ? "・反映中" : "・未反映"
        let prefix = title.hasPrefix("#") || title.hasPrefix("＃") ? "" : "#"
        label = prefix + title + (origin == local ? "" : "（連携先）") + suffix
        guard state == "active", let origin else { feed = nil; return }
        if origin == local {
            feed = ClientFeedTab.validChannelID(id) ? .channel(id: id, name: title) : nil
        } else {
            feed = ClientFeedTab.validPeerID(id) ? .peerChannel(origin: origin.url.absoluteString, id: id, name: title) : nil
        }
    }
}

extension ClientNote {
    // The outer note owns the destination. The quoted note may be from another channel.
    func channelDestinations(local: ServerOrigin) -> [NativeChannelDestination] {
        guard isHidden != true else { return [] }
        if let channelId {
            let name = channel?.id == channelId ? channel?.name : nil
            return [.init(id: channelId, name: name, origin: local, local: local)]
        }
        return (channelPlacements ?? []).compactMap { item in
            guard item.state != "removed" else { return nil }
            return .init(id: item.channelId, name: item.name, origin: try? ServerOrigin(item.origin),
                         local: local, state: item.state)
        }
    }
}

struct NativeChannelBadge: View {
    let destination: NativeChannelDestination
    let isRenote: Bool
    let open: (ClientRoute) -> Void

    var body: some View {
        if let feed = destination.feed {
            Button { open(.channel(feed)) } label: { badge }
                .buttonStyle(.plain)
                .accessibilityLabel((isRenote ? "リノート先 " : "チャンネル ") + destination.label)
                .accessibilityHint("チャンネルを開く")
                .accessibilityIdentifier(isRenote ? "native-renote-destination" : "native-post-channel")
        } else {
            badge
        }
    }

    private var badge: some View {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
            if isRenote { Image(systemName: "tv").accessibilityHidden(true) }
            Text(verbatim: (isRenote ? "宛先  " : "") + destination.label).fixedSize(horizontal: false, vertical: true)
            if destination.feed != nil {
                Image(systemName: "chevron.right").font(.caption2.bold()).accessibilityHidden(true)
            }
        }
        .font(.caption.weight(.semibold))
        .foregroundStyle(ClientStyle.accent)
        .padding(.horizontal, 8).padding(.vertical, 6)
        .background(ClientStyle.accent.opacity(0.12), in: RoundedRectangle(cornerRadius: 8))
        .contentShape(Rectangle())
    }
}

enum NativeNoteMute {
    case none, soft, hard

    static func match(_ note: ClientPeerChannelNote, account: ClientUser?, local: ServerOrigin) -> Self {
        guard let account, account.mutedWords?.isEmpty == false || account.hardMutedWords?.isEmpty == false else { return .none }
        let own = local.url.appendingPathComponent("users/" + account.id).absoluteString
        var entries = [(note.author.uri, note.cw, note.text)]
        if let quote = note.renote { entries.append((quote.author.uri, quote.cw, quote.text)) }
        var result = Self.none
        for (author, warning, body) in entries where author != own {
            let text = ((warning ?? "") + "\n" + (body ?? "")).trimmingCharacters(in: .whitespacesAndNewlines)
            if account.hardMutedWords?.contains(where: { $0.matches(text) }) == true { return .hard }
            if account.mutedWords?.contains(where: { $0.matches(text) }) == true { result = .soft }
        }
        return result
    }

    static func match(_ note: ClientNote, account: ClientUser?) -> Self {
        guard let account, note.isHidden != true,
              account.mutedWords?.isEmpty == false || account.hardMutedWords?.isEmpty == false else { return .none }
        var result = Self.none
        for entry in [note, note.renote].compactMap({ $0 }) where entry.user.id != account.id && entry.isHidden != true {
            let text = ((entry.cw ?? "") + "\n" + (entry.text ?? "")).trimmingCharacters(in: .whitespacesAndNewlines)
            if account.hardMutedWords?.contains(where: { $0.matches(text) }) == true { return .hard }
            if account.mutedWords?.contains(where: { $0.matches(text) }) == true { result = .soft }
        }
        return result
    }
}

extension ClientNote {
    // The fork also represents a channel RN as an authorized reference URL.
    var isReferenceRenote: Bool {
        gridspaceQuote?.isEmpty == false && text?.isEmpty != false && cw == nil &&
            (files ?? []).isEmpty && poll == nil && replyId == nil && renote == nil && renoteId == nil
    }
}

struct NativeRenoteAttribution<Name: View>: View {
    let avatar: String?
    @ViewBuilder let name: () -> Name
    var body: some View {
        HStack(spacing: 5) {
            ClientAvatar(url: avatar, size: 23)
            Image(systemName: "repeat").font(.caption.weight(.semibold))
            name()
            Text("がリノート").font(.caption.weight(.semibold)).fixedSize()
        }
        .foregroundStyle(ClientStyle.accent)
        .contentShape(Rectangle())
    }
}

private struct NativeUnavailableOriginal: View {
    var body: some View {
        Label("元のノートを表示できません", systemImage: "lock").foregroundStyle(.secondary)
    }
}

// Keep the original's deletion and visibility changes separate from the RN's
// identity, channel destinations, menu, and timestamp.
private struct NativeRenoteOriginal<Article: View>: View {
    let note: ClientNote
    @ObservedObject var model: NativeReactionModel
    @ViewBuilder let article: (ClientNote) -> Article
    var body: some View {
        let source = model.note ?? note
        if source.id == note.id, source.isHidden != true, !source.isPureRenote {
            article(source)
        } else {
            NativeUnavailableOriginal()
        }
    }
}

extension View {
    // Only uncovered parts of the row are tappable here. A gesture on the
    // parent would also fire when tapping controls, attachments or previews.
    func nativeNoteBackground(_ action: (() -> Void)?) -> some View {
        background {
            if let action {
                Color.clear.contentShape(Rectangle()).onTapGesture(perform: action)
                    .accessibilityHidden(true)
            }
        }
    }
}

struct NativeNoteRow: View {
    let note: ClientNote
    @ObservedObject var session: NativeClientSession
    let open: (ClientRoute) -> Void
    @StateObject private var reaction: NativeReactionModel
    @State private var reactionWatch: UUID?
    @State private var revealed = false
    @Environment(\.openURL) private var openURL
    @State private var placementTarget: ClientNote?
    @State private var quickChannelTarget: ClientNote?
    private var displayed: ClientNote { reaction.note ?? note }
    private let detailed: Bool
    init(note: ClientNote, session: NativeClientSession, open: @escaping (ClientRoute) -> Void, detailed: Bool = false) {
        self.detailed = detailed
        self.note = note; self.session = session; self.open = open
        _reaction = StateObject(wrappedValue: session.reactionModel(note.id))
    }
    var body: some View {
        content
            .onAppear { watchReactions() }
            .onDisappear { stopWatchingReactions() }
            .onChange(of: session.revision) { _ in revealed = false; placementTarget = nil; quickChannelTarget = nil; stopWatchingReactions(); watchReactions() }
            .onChange(of: reaction.note?.isHidden) { hidden in if hidden == true { placementTarget = nil; quickChannelTarget = nil; stopWatchingReactions() } }
            .sheet(item: $placementTarget) { target in
                NativePlacementPostView(note: target, session: session, generation: session.revision)
            }
            .sheet(item: $quickChannelTarget) { target in
                NativeDestinationPicker(session: session, selection: .constant(.init(includeDefault: false)),
                    visibility: target.visibility, immediateRenote: true, chooseChannel: { destination in
                        guard quickChannelTarget?.id == target.id else { return }
                        quickChannelTarget = nil
                        session.quickRenote(.note(target, destination))
                    })
            }
            .task(id: session.revision.uuidString + String(describing: ObjectIdentifier(note))) {
                guard !Task.isCancelled, session.active else { return }
                reaction.receive(note)
                // Feeds are hydrated in batches; notification envelopes may
                // still contain raw notes. Resolve them once when visible.
                if displayed.isHidden != true, !displayed.isPureRenote,
                   displayed.supportsExtendedReactions, displayed.reactionStateComplete == nil {
                    let generation = session.revision
                    await reaction.refresh(id: displayed.id, api: session.api, accepts: { session.accepts(generation) })
                }
            }
    }
    private func watchReactions() {
        guard reactionWatch == nil, displayed.isHidden != true else { return }
        reactionWatch = session.observeReactions(note.id, model: reaction)
    }
    private func stopWatchingReactions() {
        if let reactionWatch { session.stopObservingReactions(note.id, token: reactionWatch) }
        reactionWatch = nil
    }
    @ViewBuilder private var content: some View {
        let mute = NativeNoteMute.match(displayed, account: session.user)
        if session.isRemoved(displayed) {
            EmptyView()
        } else if displayed.isHidden == true {
            Label("このノートは表示できません", systemImage: "lock").foregroundStyle(.secondary)
        } else if mute == .hard {
            Label("ワードミュート中", systemImage: "eye.slash").foregroundStyle(.secondary)
        } else if mute == .soft, !revealed {
            Button { revealed = true } label: {
                Label("ミュートしたノートを表示", systemImage: "eye.slash")
            }.buttonStyle(.borderless)
        } else {
            VStack(alignment: .leading, spacing: 5) {
                if displayed.isPureRenote || displayed.isReferenceRenote {
                    renoteHeader
                    channelBadges(displayed, renote: true)
                }
                if displayed.isPureRenote {
                    if let original = displayed.reshareTarget {
                        NativeRenoteOriginal(note: original, model: session.reactionModel(original.id)) { source in
                            article(source)
                        }.id(original.id)
                    } else {
                        NativeUnavailableOriginal()
                    }
                } else if displayed.isReferenceRenote, let value = displayed.gridspaceQuote {
                    NativeGridspaceQuotePreview(value: value, session: session, open: open,
                                                web: { openURL.openWeb(displayed.localNoteURL(origin: session.origin), on: session.origin) }, fullNote: true)
                        .accessibilityIdentifier("native-note-linked-quote:" + displayed.id)
                } else {
                    article(displayed)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, 8).padding(.horizontal, 12)
            .nativeNoteBackground(detailAction(displayed.reshareTarget))
            .listRowInsets(EdgeInsets())
        }
    }

    private func detailAction(_ target: ClientNote?) -> (() -> Void)? {
        guard let target, !(detailed && target.id == displayed.id),
              target.isHidden != true, !session.isRemoved(target) else { return nil }
        return { open(.note(target.id)) }
    }

    private var renoteHeader: some View {
        HStack(spacing: 6) {
            Button { open(.profile(displayed.user.id)) } label: {
                NativeRenoteAttribution(avatar: displayed.user.avatarUrl) {
                    NativeUserName(user: displayed.user, session: session, style: .caption1)
                }
            }
            .accessibilityLabel(displayed.user.displayName + "がリノート")
            .accessibilityIdentifier("native-renote-by:" + displayed.id)
            Spacer(minLength: 0)
            Button { open(.note(displayed.id)) } label: {
                HStack(spacing: 4) {
                    NativeTime(displayed.createdAt, mode: .renote)
                    if displayed.visibility != "public" { Image(systemName: visibilitySymbol(displayed.visibility)) }
                    if displayed.localOnly == true { Image(systemName: "antenna.radiowaves.left.and.right.slash") }
                }.font(.caption).frame(minWidth: 44, minHeight: 28, alignment: .trailing).contentShape(Rectangle())
            }
            .accessibilityLabel("リノートの詳細")
            .accessibilityIdentifier("native-note-detail:" + displayed.id)
            if displayed.isReferenceRenote || displayed.reshareTarget == nil {
                NativeNoteActionsButton(note: displayed, session: session, open: open)
            }
        }
        .buttonStyle(.plain)
        .foregroundStyle(ClientStyle.accent)
    }

    @ViewBuilder private func channelBadges(_ source: ClientNote, renote: Bool) -> some View {
        let destinations = source.channelDestinations(local: session.origin)
        if !destinations.isEmpty {
            NativeReactionFlow {
                ForEach(destinations.indices, id: \.self) { index in
                    NativeChannelBadge(destination: destinations[index], isRenote: renote, open: open)
                }
            }
        }
    }

    private func article(_ source: ClientNote) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Button { open(.profile(source.user.id)) } label: { ClientAvatar(url: source.user.avatarUrl) }
                .buttonStyle(.plain).accessibilityLabel(source.user.displayName + "のプロフィール")
            VStack(alignment: .leading, spacing: 4) {
                authorHeader(source)
                channelBadges(source, renote: source.renoteId != nil || source.renote != nil || source.gridspaceQuote != nil)
                NativeNoteBody(note: source, session: session, open: open, openDetail: detailAction(source), linkedQuoteWeb: { openURL.openWeb(source.localNoteURL(origin: session.origin), on: session.origin) })
                if let quoted = source.renote { quote(quoted) }
                if detailed {
                    NativeTime(source.createdAt, mode: .detail).font(.caption)
                        .accessibilityIdentifier("native-note-time-detail:" + source.id)
                }
                NativeNoteInteractions(note: source, wrapperID: displayed.id, session: session,
                                       reaction: source === displayed ? reaction : session.reactionModel(source.id),
                                       actions: actions)
                    .id(source.id)
            }
        }
    }

    private func authorHeader(_ source: ClientNote) -> some View {
        HStack(spacing: 4) {
            Button { open(.profile(source.user.id)) } label: {
                HStack(spacing: 4) {
                    NativeUserName(user: source.user, session: session).layoutPriority(1)
                    Text(source.user.handle).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                }.contentShape(Rectangle())
            }
            .accessibilityLabel(source.user.displayName + " " + source.user.handle)
            .accessibilityIdentifier("native-note-author:" + source.user.id)
            Spacer(minLength: 0)
            if detailed && source === displayed {
                if source.visibility != "public" { Image(systemName: visibilitySymbol(source.visibility)).foregroundStyle(.secondary) }
            } else {
                Button { open(.note(source.id)) } label: {
                    HStack(spacing: 4) {
                        NativeTime(source.createdAt)
                        if source.visibility != "public" { Image(systemName: visibilitySymbol(source.visibility)) }
                    }.font(.caption).foregroundStyle(.secondary)
                        .frame(minWidth: 44, minHeight: 28, alignment: .trailing).contentShape(Rectangle())
                }
                .layoutPriority(1)
                .accessibilityLabel("ノートの詳細")
                .accessibilityIdentifier("native-note-detail:" + source.id)
            }
        }.buttonStyle(.plain)
    }
    private func quote(_ renote: ClientNote) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if renote.isHidden == true || session.isRemoved(renote) { Label("この引用は表示できません", systemImage: "lock").foregroundStyle(.secondary) }
            else {
                Button { open(.note(renote.id)) } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "arrow.2.squarepath")
                        NativeUserName(user: renote.user, session: session, style: .caption1, bold: false, secondary: true)
                        Image(systemName: "chevron.right")
                    }.font(.caption).foregroundStyle(.secondary)
                }.buttonStyle(.plain).accessibilityLabel("引用元のノートを開く")
                NativeNoteBody(note: renote, session: session, open: open, openDetail: detailAction(renote))
            }
        }.padding(10)
        .nativeNoteBackground(detailAction(renote))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(.quaternary).allowsHitTesting(false))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("native-quote:" + renote.id)
    }

    private func renoteLabel(_ count: Int?) -> some View {
        NativeNoteActionLabel(symbol: "repeat", count: count)
    }

    @ViewBuilder private func renoteButton(_ count: Int?) -> some View {
        if !session.signedIn {
            Button { Task { await session.signIn() } } label: { renoteLabel(count) }
        } else if let target = displayed.reshareTarget {
            let sources = target.placementSources(local: session.origin)
            if !sources.isEmpty {
                Menu {
                    if let source = sources.first, sources.count == 1 {
                        Button { session.quickRenote(.placement(target, source)) } label: {
                            Label("チャンネル内でリノート", systemImage: "arrow.2.squarepath")
                        }
                    } else {
                        Menu {
                            ForEach(sources) { source in
                                Button(source.channel.label) { session.quickRenote(.placement(target, source)) }
                            }
                        } label: { Label("チャンネルにリノート", systemImage: "arrow.2.squarepath") }
                    }
                    Button { placementTarget = target } label: { Label("引用・投稿先を選択", systemImage: "quote.opening") }
                } label: { renoteLabel(count) }
            } else if target.needsWebComposer {
                Button { openWeb(target) } label: { NativeNoteActionLabel(symbol: "repeat", count: count, web: true) }
            } else if !target.reshareVisibilities(viewer: session.accountID ?? "").isEmpty {
                Menu {
                    Button { session.quickRenote(.note(target)) } label: {
                        Label(target.channelId == nil ? "リノート" : "チャンネル内でリノート", systemImage: "arrow.2.squarepath")
                    }
                    Button { open(.renote(target.id)) } label: { Label("引用", systemImage: "quote.opening") }
                    if target.canRenoteToChannel {
                        Divider()
                        Button { quickChannelTarget = target } label: {
                            Label(target.channelId == nil ? "チャンネルにリノート" : "別のチャンネルにリノート", systemImage: "number")
                        }
                    }
                } label: { renoteLabel(count) }
                .menuOrder(.fixed)
            } else {
                Button { session.message = "この公開範囲ではリノートできません。" } label: { renoteLabel(count) }
            }
        } else {
            Button { openWeb(displayed) } label: { NativeNoteActionLabel(symbol: "repeat", count: count, web: true) }
        }
    }

    private func openWeb(_ target: ClientNote) {
        openURL.openWeb(target.localNoteURL(origin: session.origin), on: session.origin)
    }

    private func actions(_ target: ClientNote, _ disabled: Bool, _ react: @escaping () -> Void) -> some View {
        let action = NativeReactionAction(note: target)
        let original = displayed.reshareTarget
        let webReply = original.map { $0.needsWebComposer && !$0.isLocalConversation } ?? true
        let webRenote = session.signedIn && (original.map { $0.needsWebComposer && $0.placementSources(local: session.origin).isEmpty } ?? true)
        return HStack(spacing: 8) {
            Button {
                if let original, !webReply { open(.reply(original.id)) }
                else { openWeb(original ?? displayed) }
            } label: { NativeNoteActionLabel(symbol: "arrowshape.turn.up.left", count: target.repliesCount, web: webReply) }
            .accessibilityLabel(webReply ? "Web版で返信" : "返信").accessibilityIdentifier("native-note-reply:" + displayed.id)
            renoteButton(target.renoteCount)
                .accessibilityLabel(webRenote ? "Web版でリノート・引用" : "リノート・引用").accessibilityIdentifier("native-note-renote:" + displayed.id)
            Button(action: react) {
                NativeNoteActionLabel(symbol: action.symbol, count: action.likeCount, tint: action.tint)
            }
            .disabled(disabled)
            .accessibilityLabel(action.label)
            .accessibilityIdentifier("native-note-reaction:" + displayed.id)
            NativeNoteActionsButton(note: displayed, session: session, open: open)
        }.foregroundStyle(.secondary).buttonStyle(.borderless)
    }
    private func visibilitySymbol(_ value: String) -> String {
        switch value { case "public": return "globe"; case "home": return "house"; case "followers": return "lock"; default: return "envelope" }
    }
}

struct NativeNoteActionLabel: View {
    let symbol: String
    var count: Int? = nil
    var tint: Color = .secondary
    var web = false
    var body: some View {
        HStack(spacing: 5) {
            if symbol == "arrowshape.turn.up.left" {
                // The Web reply glyph is an open, hooked arrow.
                Path { path in
                    path.move(to: CGPoint(x: 7, y: 4))
                    path.addLine(to: CGPoint(x: 2.5, y: 8.5))
                    path.addLine(to: CGPoint(x: 7, y: 13))
                    path.move(to: CGPoint(x: 2.5, y: 8.5))
                    path.addLine(to: CGPoint(x: 13, y: 8.5))
                    path.addCurve(to: CGPoint(x: 13, y: 17),
                                  control1: CGPoint(x: 18.5, y: 8.5), control2: CGPoint(x: 18.5, y: 17))
                    path.addLine(to: CGPoint(x: 11, y: 17))
                }
                .stroke(style: StrokeStyle(lineWidth: 1.9, lineCap: .round, lineJoin: .round))
                .frame(width: 20, height: 20)
                .flipsForRightToLeftLayoutDirection(true)
            } else {
                Image(systemName: symbol).font(.system(size: 17, weight: .medium))
            }
            if let count, count > 0 {
                Text(count, format: .number.notation(.compactName)).font(.caption).lineLimit(1)
            }
        }
        .foregroundStyle(tint)
        .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
        .overlay(alignment: .topTrailing) {
            if web { Image(systemName: "arrow.up.right").font(.system(size: 10, weight: .bold)).padding(.top, 3) }
        }
    }
}

enum NativeReactionAction: Equatable {
    case picker
    case remove(String)
    case like(count: Int, current: String?)

    init(note: ClientNote) {
        let own = note.ownReactions
        if note.acceptsOnlyLike {
            let total = (note.reactions ?? [:]).values.reduce(0) { $0 + min(max(0, $1), Int.max - $0) }
            self = .like(count: total, current: own.first)
        } else if !note.supportsExtendedReactions, let value = own.first {
            self = .remove(value)
        } else {
            self = .picker
        }
    }
    var symbol: String {
        switch self {
        case .picker: return "plus"
        case .remove: return "minus"
        case .like(_, let current): return current == nil ? "heart" : "heart.fill"
        }
    }
    var label: String {
        switch self {
        case .picker: return "リアクション"
        case .remove: return "リアクションを取り消す"
        case .like(_, let current): return current == nil ? "いいね" : "いいねを取り消す"
        }
    }
    var tint: Color {
        switch self {
        case .remove: return ClientStyle.accent
        case .like(_, .some): return .pink
        default: return .secondary
        }
    }
    var likeCount: Int? { if case .like(let count, _) = self { return count }; return nil }
    var choice: NativeEmojiChoice? {
        switch self {
        case .picker: return nil
        case .remove(let value), .like(_, .some(let value)):
            return NativeEmojiChoice(value: value, custom: nil, intent: .remove)
        case .like(_, nil):
            return NativeEmojiChoice(value: "❤", custom: nil, intent: .add)
        }
    }
}

/// A pure renote keeps the wrapper's menu and channel, but its reaction
/// controls share the original note's optimistic queue and live updates.
private struct NativeNoteInteractions<Actions: View>: View {
    let note: ClientNote
    let wrapperID: String
    @ObservedObject var session: NativeClientSession
    @ObservedObject var reaction: NativeReactionModel
    let actions: (ClientNote, Bool, @escaping () -> Void) -> Actions
    @State private var emojiPicker = false
    @State private var emojiDetent: PresentationDetent = .medium
    @State private var watch: UUID?
    private var displayed: ClientNote { reaction.note ?? note }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if displayed.isHidden != true {
                reactionChips
                actions(displayed, reaction.unknown, press)
                if !displayed.isPureRenote, displayed.supportsExtendedReactions, displayed.reactionStateComplete == false, !reaction.busy {
                    Button("リアクションを再取得") {
                        let generation = session.revision
                        Task { await reaction.refresh(id: note.id, api: session.api, accepts: { session.accepts(generation) }) }
                    }.font(.caption)
                }
                if let error = reaction.error {
                    Text(error).font(.caption).foregroundStyle(.secondary)
                    Button("状態を再取得") {
                        let generation = session.revision
                        Task { await reaction.refresh(id: note.id, api: session.api, accepts: { session.accepts(generation) }) }
                    }.font(.caption)
                }
            }
        }
        .task(id: session.revision) {
            guard wrapperID != note.id, session.active else { return }
            let generation = session.revision
            if let watch { session.stopObservingReactions(note.id, token: watch) }
            watch = session.observeReactions(note.id, model: reaction)
            if reaction.note == nil { reaction.receive(note) }
            if displayed.supportsExtendedReactions && displayed.reactionStateComplete == nil {
                await reaction.refresh(id: note.id, api: session.api, accepts: { session.accepts(generation) })
            }
        }
        .onDisappear {
            if let watch { session.stopObservingReactions(note.id, token: watch) }
            watch = nil
            emojiPicker = false
        }
        .sheet(isPresented: $emojiPicker) {
            NativeEmojiPicker(session: session, noteID: displayed.id, currents: displayed.ownReactions, initialNote: displayed,
                choose: { choice in react(choice) }, remove: { value in react(NativeEmojiChoice(value: value, custom: nil, intent: .remove)) },
                expandSearch: { withAnimation(.easeInOut(duration: 0.22)) { emojiDetent = .large } })
                .presentationDetents([.medium, .large], selection: $emojiDetent)
                .presentationDragIndicator(.visible)
        }
        .onChange(of: reaction.requiresSignIn) { needed in
            if needed {
                let generation = session.revision
                Task { _ = await session.invalidateIfUnauthorized(ClientAPIError.rejected(status: 401, code: "AUTHENTICATION_FAILED"), generation: generation) }
            }
        }
        .onChange(of: session.revision) { _ in emojiPicker = false }
    }

    private func press() {
        guard session.signedIn else { Task { await session.signIn() }; return }
        if let choice = NativeReactionAction(note: displayed).choice { react(choice) }
        else { showEmojiPicker() }
    }

    @ViewBuilder private var reactionChips: some View {
        if !displayed.acceptsOnlyLike, let reactions = displayed.reactions, !reactions.isEmpty {
            NativeReactionButtons(counts: reactions) { value, count in
                NativeReactionChip(note: displayed, value: value, count: count, version: reaction.version,
                    session: session, disabled: reaction.unknown, toggle: { reactToExisting(value) })
            }
        }
    }
    private func showEmojiPicker() {
        emojiDetent = .medium
        emojiPicker = true
    }
    private func reactToExisting(_ value: String) {
        guard session.signedIn else { Task { await session.signIn() }; return }
        if displayed.hasOwnReaction(value) { react(NativeEmojiChoice(value: value, custom: nil, intent: .remove)); return }
        // A remote custom emoji cannot be sent as an arbitrary local shortcode.
        if value.hasPrefix(":"), ClientEmojiSearch.localName(value) == nil { showEmojiPicker() }
        else { react(NativeEmojiChoice(value: value, custom: nil, intent: .add)) }
    }
    private func react(_ choice: NativeEmojiChoice?) {
        guard let owner = session.accountID, session.active, !session.authenticating else { return }
        let generation = session.revision, snapshot = displayed
        Task { await reaction.apply(choice, to: snapshot, owner: owner, api: session.api, accepts: { session.accepts(generation) }) }
    }
}
