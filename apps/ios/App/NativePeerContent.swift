// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import AVKit
import GridSpaceCore
import SwiftUI

extension ClientPeerChannelNote {
    // A visible original may be safe to display even when original(in:peer:)
    // cannot authorize forwarding actions across channels.
    var inlineOriginal: Quote? {
        guard let renoteId, let renote, renoteUnavailable != true,
              renote.id == nil || renote.id == renoteId, text == nil, cw == nil,
              replyId == nil, files.isEmpty, poll == nil else { return nil }
        return renote
    }

    var renoteReference: String? {
        guard let gridspaceQuote, !gridspaceQuote.isEmpty, text?.isEmpty != false,
              cw == nil, replyId == nil, files.isEmpty, poll == nil,
              renote == nil, renoteId == nil else { return nil }
        return gridspaceQuote
    }
}

/// The timeline row owns the outer CW. Quoted files and polls have their own
/// disclosure state, as in MkGridspacePrivateNote.
struct NativePeerContent: View {
    let note: ClientPeerChannelNote
    let channel: String
    let origin: String
    @ObservedObject var session: NativeClientSession
    let open: (ClientRoute) -> Void
    let revoked: () -> Void
    let update: (ClientPeerChannelNote) -> Void
    let openDetail: (() -> Void)?
    @Environment(\.openURL) private var openURL
    @State private var showQuote = false
    @State private var showQuoteFiles = false
    @State private var showQuotePoll = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let text = note.text, !text.isEmpty {
                rendered(text, author: note.author, emojis: note.emojis)
            }
            if note.renoteUnavailable == true {
                Label("引用元を表示できません", systemImage: "lock").font(.caption).foregroundStyle(.secondary)
            } else if let quote = note.renote {
                quoted(quote)
            } else if note.renoteId != nil {
                Button("引用元をWeb版で確認") { openURL.openWeb(note.webURL(local: session.origin, channel: channel), on: session.origin) }
            }
            reference(note.gridspaceQuote)
            if !note.files.isEmpty { attachments(note.files, quoted: false) }
            if let poll = note.poll { results(poll, quoted: false) }
        }
        .buttonStyle(.borderless)
        .environment(\.nativeVisualMemory, nil)
        .onChange(of: note.renote?.cw) { _ in resetQuote() }
        .onChange(of: note.renoteId) { _ in resetQuote() }
    }

    private func resetQuote() {
        showQuote = false
        showQuoteFiles = false
        showQuotePoll = false
    }

    private func rendered(_ text: String, author: ClientPeerChannelNote.Author, emojis: [String: String]?) -> some View {
        NativeMFMText(text: text, origin: session.origin, authorHost: author.host, emojis: emojis ?? [:],
                      linkPreviews: session.visuals.linkPreviews, openDetail: openDetail, openLink: { open(.link($0)) })
    }

    @ViewBuilder private func reference(_ value: String?) -> some View {
        if let value, !value.isEmpty {
            NativeGridspaceQuotePreview(value: value, session: session, open: open, web: { openURL.openWeb(note.webURL(local: session.origin, channel: channel), on: session.origin) })
        }
    }

    private func quoted(_ quote: ClientPeerChannelNote.Quote) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if note.inlineOriginal == nil {
                HStack(spacing: 5) {
                    Image(systemName: "arrow.2.squarepath")
                    NativeUserName(name: quote.author.name ?? quote.author.username, host: quote.author.host,
                                   emojis: quote.author.emojis ?? [:], session: session, style: .caption1)
                }.font(.caption)
            }
            if let cw = quote.cw {
                rendered(cw, author: quote.author, emojis: quote.emojis)
                Button(showQuote ? "閉じる" : note.inlineOriginal == nil ? "引用を表示" : "内容を表示") {
                    if showQuote { resetQuote() } else { showQuote = true }
                }
            }
            if quote.cw == nil || showQuote {
                if let text = quote.text, !text.isEmpty { rendered(text, author: quote.author, emojis: quote.emojis) }
                reference(quote.gridspaceQuote)
                if let files = quote.files, !files.isEmpty {
                    DisclosureGroup("添付ファイル（\(files.count)）", isExpanded: $showQuoteFiles) {
                        if showQuoteFiles { attachments(files, quoted: true) }
                    }
                }
                if let poll = quote.poll {
                    DisclosureGroup("アンケート", isExpanded: $showQuotePoll) {
                        if showQuotePoll { results(poll, quoted: true) }
                    }
                }
            }
        }
        .padding(note.inlineOriginal == nil ? 10 : 0).frame(maxWidth: .infinity, alignment: .leading)
        .overlay { if note.inlineOriginal == nil { RoundedRectangle(cornerRadius: 12).stroke(.quaternary) } }
    }

    private func attachments(_ files: [ClientPeerChannelNote.File], quoted: Bool) -> some View {
        GeometryReader { bounds in
            NativeAttachmentStrip(count: files.count, showsIndicators: true) {
                LazyHStack(spacing: 8) {
                    ForEach(Array(files.enumerated()), id: \.element.id) { index, file in
                        Group {
                            if let source = NativePeerFile(note: note, channel: channel, origin: origin, quoted: quoted, fileID: file.id) {
                                NativePeerFileCard(source: source, session: session, web: { openURL.openWeb(note.webURL(local: session.origin, channel: channel), on: session.origin) }, revoked: revoked)
                                    .id([source.noteID, file.id, String(file.isSensitive), session.revision.uuidString])
                            } else {
                                Button("添付をWeb版で確認") { openURL.openWeb(note.webURL(local: session.origin, channel: channel), on: session.origin) }
                            }
                        }
                        .frame(width: max(1, bounds.size.width * (files.count == 1 ? 1 : 0.88)), height: bounds.size.height - 8)
                        .background(.quaternary, in: RoundedRectangle(cornerRadius: 12))
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                        .overlay(alignment: .topTrailing) {
                            if files.count > 1 {
                                Text("\(index + 1)/\(files.count)").font(.caption2.monospacedDigit()).foregroundStyle(.white)
                                    .padding(.horizontal, 7).padding(.vertical, 3).background(.black.opacity(0.65), in: Capsule()).padding(6)
                            }
                        }
                    }
                }
            }
        }.frame(height: 216)
    }

    private func results(_ poll: ClientPoll, quoted: Bool) -> some View {
        let quote = quoted ? note.renote : nil
        let target = NativePeerVoteTarget(note, channel: channel, origin: origin, quoted: quoted)
        return NativePeerPollView(initial: poll, target: target, author: quote?.author ?? note.author,
                                  emojis: quoted ? quote?.emojis : note.emojis,
                                  session: session, open: open, web: { openURL.openWeb(note.webURL(local: session.origin, channel: channel), on: session.origin) },
                                  update: { if !quoted { update($0) } })
            .id(target)
    }
}

private struct NativePeerFileCard: View {
    let source: NativePeerFile
    @ObservedObject var session: NativeClientSession
    let web: () -> Void
    let revoked: () -> Void
    @State private var revealed = false
    @State private var preview: CGImage?
    @State private var failed = false
    @State private var showMedia = false

    var body: some View {
        ZStack {
            if let preview {
                Button { showMedia = true } label: {
                    Image(decorative: preview, scale: 1).resizable().scaledToFit().frame(maxWidth: .infinity, maxHeight: .infinity)
                }.buttonStyle(.plain).accessibilityLabel(source.file.comment ?? source.file.name)
                    .accessibilityIdentifier("native-peer-preview:" + source.file.id)
                if source.file.isSensitive {
                    Button { reset() } label: { Image(systemName: "eye.slash").padding(10).background(.regularMaterial, in: Circle()) }
                        .accessibilityLabel("添付を隠す").frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).padding(5)
                }
            } else if source.file.isSensitive && !revealed {
                Button { reveal() } label: { Label("センシティブな添付を表示", systemImage: "eye.slash") }
            } else if failed || !source.canPreview || (!source.dedicated && !source.allowsDownload && !source.requiresVideoStream) {
                VStack {
                    Text(verbatim: source.file.name).lineLimit(2)
                    if failed { Button("再読み込み") { failed = false; revealed = true } }
                    Button("添付をWeb版で確認", action: web)
                }
            } else if source.isVideo {
                NativeInlineVideo(source: .peer(source, session, revoked: revoked), label: source.file.name,
                                  poster: source.thumbnail, fallback: web)
            } else if source.isImage && (source.automatic || revealed) {
                ProgressView("画像を読み込み中")
                    .task { await load() }
            } else {
                VStack {
                    Text(verbatim: source.file.name).lineLimit(2)
                    Button { reveal() } label: {
                        Label(source.isImage ? "画像を表示" : source.isAudio ? "音声を再生" : "動画を再生",
                              systemImage: source.isImage ? "photo" : "play.circle")
                    }
                }
            }
        }
        .font(.subheadline)
        .sheet(isPresented: $showMedia, onDismiss: { if !source.isImage { revealed = false } }) {
            NativePeerMedia(source: source, session: session, revoked: revoked)
        }
        .onDisappear { reset() }
    }

    private func reveal() {
        revealed = true
        if source.isAudio { showMedia = true }
    }
    private func reset() {
        preview = nil
        revealed = false
        failed = false
        showMedia = false
    }
    private func load() async {
        let generation = session.revision
        guard session.accepts(generation), session.signedIn else { return }
        do {
            let image = try await source.image(api: session.api, preview: true)
            guard !Task.isCancelled, session.accepts(generation) else { return }
            preview = image
        } catch {
            guard !Task.isCancelled, session.accepts(generation) else { return }
            if NativePeerFile.revoked(error) { reset(); revoked(); return }
            failed = true
        }
    }
}

private struct NativePeerMedia: View {
    let source: NativePeerFile
    @ObservedObject var session: NativeClientSession
    let revoked: () -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @State private var image: CGImage?
    @State private var failed = false
    @State private var scale: CGFloat = 1
    @GestureState private var zoom: CGFloat = 1

    var body: some View {
        NavigationStack {
            VStack(spacing: 12) {
                if failed {
                    Label("この添付を表示できません", systemImage: "exclamationmark.circle")
                } else if let image {
                    GeometryReader { bounds in
                        Image(decorative: image, scale: 1).resizable().scaledToFit()
                            .frame(width: bounds.size.width, height: bounds.size.height)
                            .scaleEffect(min(5, max(1, scale * zoom)))
                            .gesture(MagnificationGesture().updating($zoom) { value, state, _ in state = value }
                                .onEnded { scale = min(5, max(1, scale * $0)) })
                            .onTapGesture(count: 2) { scale = scale > 1 ? 1 : 2 }
                            .clipped()
                            .accessibilityElement(children: .ignore)
                            .accessibilityLabel(source.file.comment ?? source.file.name)
                            .accessibilityAddTraits(.isImage)
                            .accessibilityIdentifier("native-peer-full:" + source.file.id)
                    }
                } else if source.isAudio {
                    NativeVideoPlayback(source: .peer(source, session, revoked: { close(); revoked() })) { failed = true }
                } else {
                    ProgressView()
                }
                if let comment = source.file.comment, !comment.isEmpty {
                    Text(verbatim: comment).textSelection(.enabled).padding(.horizontal)
                }
                if let size = source.file.size, size > 0 {
                    Text(ByteCountFormatter.string(fromByteCount: Int64(size), countStyle: .file)).font(.caption)
                }
            }
            .padding(.bottom)
            .navigationTitle(source.file.name).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("閉じる") { dismiss() } } }
        }
        .onChange(of: scenePhase) { if $0 == .background && source.isImage { clear() } }
        .task(id: scenePhase == .background) {
            if source.isImage && scenePhase != .background { await load() }
        }
        .onChange(of: session.revision) { _ in close() }
        .onDisappear { clear() }
    }

    private func load() async {
        let generation = session.revision
        guard session.signedIn, session.accepts(generation) else { close(); return }
        do {
            let value = try await source.image(api: session.api, preview: false)
            guard !Task.isCancelled, session.accepts(generation) else { return }
            failed = false
            image = value
        } catch {
            guard !Task.isCancelled, session.accepts(generation) else { return }
            if NativePeerFile.revoked(error) { close(); revoked(); return }
            failed = true
        }
    }
    private func clear() { image = nil }
    private func close() { clear(); dismiss() }
}
