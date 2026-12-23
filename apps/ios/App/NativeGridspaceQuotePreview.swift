// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI

/// Resolve only through the viewer's server. A /gridspace/private link
/// lives on the viewing server, while its note ID belongs to the other one.
struct NativeGridspaceQuote: Decodable, Sendable {
    let note: ClientPeerChannelNote?
    let localNote: ClientNote?

    func authorized(for url: URL, local: ServerOrigin) -> Bool {
        guard (note == nil) != (localNote == nil), localNote?.isHidden != true,
              let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              url.scheme == "https", url.user == nil, url.password == nil, url.fragment == nil,
              let items = parts.queryItems, Set(items.map(\.name)).count == items.count,
              let id = note?.id ?? localNote?.id, ClientFeedTab.validPeerID(id) else { return false }
        if let note {
            guard let peer = try? ServerOrigin(note.origin), peer != local else { return false }
        }
        if parts.path == "/gridspace/private" {
            let channel = items.first { $0.name == "channelId" }?.value
            guard items.allSatisfy({ $0.name == "noteId" || $0.name == "channelId" }),
                  items.first(where: { $0.name == "noteId" })?.value == id,
                  let channel, ClientFeedTab.validPeerID(channel) else { return false }
            if let note {
                return local.contains(url) && note.channelId == channel && note.canQuoteOutside == true
            }
            return !local.contains(url) && localNote?.channelId == channel &&
                localNote?.channel?.id == channel && localNote?.channel?.allowRenoteToExternal == true
        }

        guard parts.path == "/notes/" + id, items.count == 2,
              let channel = items.first(where: { $0.name == "gridspaceChannelId" })?.value,
              ClientFeedTab.validPeerID(channel),
              let owner = items.first(where: { $0.name == "gridspaceChannelOrigin" })?.value,
              let origin = try? ServerOrigin(owner), "https://" + origin.authority == owner else { return false }
        var canonical = parts
        canonical.query = nil
        guard let uri = canonical.url?.absoluteString else { return false }
        if let note {
            guard let peer = try? ServerOrigin(note.origin), peer.contains(url), note.uri == uri,
                  note.multiNoteKind == "root", note.channelPlacementsUnavailable != true else { return false }
            return note.channelPlacements?.contains {
                $0.state == "active" && $0.origin == owner && $0.channelId == channel &&
                    $0.canonicalUri == uri && $0.isArchived == false
            } == true
        }
        guard let value = localNote, local.contains(url), value.multiNoteKind == "root",
              value.channelPlacementsUnavailable != true, value.uri == nil || value.uri == uri else { return false }
        return value.channelPlacements?.contains {
            $0.state == "active" && $0.origin == owner && $0.channelId == channel &&
                $0.canonicalUri == uri && $0.isArchived == false
        } == true
    }

    func muted(by account: ClientUser?) -> Bool {
        if let localNote { return NativeNoteMute.match(localNote, account: account) != .none }
        guard let note, let account else { return false }
        let values = [(note.cw, note.text), (note.renote?.cw, note.renote?.text)]
        return values.contains { cw, text in
            let source = ((cw ?? "") + "\n" + (text ?? "")).trimmingCharacters(in: .whitespacesAndNewlines)
            return account.hardMutedWords?.contains { $0.matches(source) } == true ||
                account.mutedWords?.contains { $0.matches(source) } == true
        }
    }
}

extension NativeAPI {
    func linkedQuote(_ value: String) async throws -> NativeGridspaceQuote {
        guard value.utf8.count <= 2048, let url = MFMLinks.external(value), url.scheme == "https",
              url.path == "/gridspace/private" || url.path.hasPrefix("/notes/") else {
            throw ClientAPIError.invalidResponse
        }
        let result: NativeGridspaceQuote = try await request("gridspace/note-link", ["url": value], requiresAccount: true)
        guard result.authorized(for: url, local: origin) else { throw ClientAPIError.invalidResponse }
        return result
    }
}

struct NativeGridspaceQuotePreview: View {
    let value: String
    @ObservedObject var session: NativeClientSession
    let open: (ClientRoute) -> Void
    let web: () -> Void
    var fullNote = false
    @State private var refreshID = UUID()
    @State private var expansionKey: [String] = []
    @State private var result: NativeGridspaceQuote?
    @State private var expanded = false
    @State private var failed = false
    @Environment(\.scenePhase) private var scene

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let result {
                if result.muted(by: session.user) {
                    Label("ワードミュート中", systemImage: "eye.slash").foregroundStyle(.secondary)
                } else if fullNote, let local = result.localNote, !local.isReferenceRenote {
                    NativeNoteRow(note: local, session: session, open: open).id(local.id)
                } else if fullNote, let peer = result.note, let source = peerSource(peer) {
                    NativePeerChannelRow(envelope: source, session: session, open: open,
                        update: updatePeer, revoked: { clear(); failed = true }, posted: { refreshID = UUID() })
                        .id(peer.id)
                } else if let note = result.note {
                    preview(name: note.author.name ?? note.author.username, host: note.author.host,
                            authorEmoji: note.author.emojis, cw: note.cw, text: note.text, emojis: note.emojis,
                            files: note.files.count, poll: note.poll != nil)
                } else if let local = result.localNote {
                    preview(name: local.user.displayName, host: local.user.host, authorEmoji: local.user.emojis,
                            cw: local.cw, text: local.text, emojis: local.emojis, files: local.files?.count ?? 0,
                            poll: local.poll != nil)
                }
            } else if !failed && session.active && session.signedIn {
                ProgressView(fullNote ? "元のノートを確認中" : "引用元を確認中")
            }
            if !fullNote || !hasFullNote {
                Button(action: web) {
                    Label(fullNote ? "元のノートをWeb版で確認" : "引用元をWeb版で確認", systemImage: "quote.bubble")
                }.buttonStyle(.borderless).font(.caption)
            }
        }
        .padding(fullNote ? 0 : 10).frame(maxWidth: .infinity, alignment: .leading)
        .overlay { if !fullNote { RoundedRectangle(cornerRadius: 12).stroke(.quaternary) } }
        .environment(\.nativeVisualMemory, nil)
        .task(id: [value, refreshID.uuidString, session.revision.uuidString, String(session.active && scene != .background)]) { await refresh() }
        .onDisappear { result = nil }
    }

    private var hasFullNote: Bool {
        if let local = result?.localNote { return !local.isReferenceRenote }
        return result?.note.flatMap(peerSource) != nil
    }

    private func peerSource(_ note: ClientPeerChannelNote) -> NativePeerSource? {
        // Do not follow another reference from an already resolved preview.
        guard note.renoteReference == nil, let peer = try? ServerOrigin(note.origin),
              let items = URLComponents(string: value)?.queryItems,
              let channel = items.first(where: { $0.name == "channelId" || $0.name == "gridspaceChannelId" })?.value,
              note.belongs(to: channel, on: peer) else { return nil }
        let name = note.channel?.name ?? note.channelPlacements?.first { $0.channelId == channel && $0.state == "active" }?.name
        return NativePeerSource(note: note, channel: channel, peer: peer, local: session.origin, name: name ?? channel)
    }

    private func updatePeer(_ note: ClientPeerChannelNote) {
        let next = NativeGridspaceQuote(note: note, localNote: nil)
        guard session.active, result?.note?.id == note.id, let url = URL(string: value),
              next.authorized(for: url, local: session.origin) else { clear(); failed = true; return }
        result = next
    }

    private func preview(name: String, host: String?, authorEmoji: [String: String]?,
                         cw: String?, text: String?, emojis: [String: String]?, files: Int, poll: Bool) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            NativeUserName(name: name, host: host, emojis: authorEmoji ?? [:], session: session, style: .caption1)
            if let cw {
                Text(verbatim: cw)
                Button(expanded ? "閉じる" : "引用を表示") { expanded.toggle() }.buttonStyle(.borderless)
            }
            if cw == nil || expanded {
                if let text, !text.isEmpty {
                    NativeMFMText(text: text, origin: session.origin, authorHost: host, emojis: emojis ?? [:],
                                  linkPreviews: session.visuals.linkPreviews, openLink: { open(.link($0)) })
                }
                if files > 0 { Label("添付ファイル（\(files)）", systemImage: "paperclip").font(.caption) }
                if poll { Label("アンケート", systemImage: "chart.bar").font(.caption) }
            }
        }
    }

    private func clear() { result = nil; expanded = false; failed = false }
    private func refresh() async {
        result = nil
        failed = false
        let revision = session.revision
        while session.accepts(revision) && session.signedIn && scene != .background && !Task.isCancelled {
            do {
                let current = try await session.api.linkedQuote(value)
                guard session.accepts(revision), !Task.isCancelled else { return }
                let key = [revision.uuidString, value, current.note?.cw ?? "", current.localNote?.cw ?? ""]
                if key != expansionKey { expanded = false; expansionKey = key }
                result = current
            } catch {
                guard !Task.isCancelled, session.accepts(revision) else { return }
                clear()
                failed = true
                return
            }
            do { try await Task.sleep(nanoseconds: 15_000_000_000) } catch { return }
        }
    }
}
