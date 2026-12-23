// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI

struct NativePlacementSource: Identifiable, Equatable, Sendable {
    let reference: String
    let channel: NativePostDestinations.Channel
    let sensitive: Bool
    var id: String { reference }

    func permits(_ scope: NativePostDestinations, visibility: String) -> Bool {
        if scope.includeDefault {
            return channel.allowsExternal == true && scope.channels.isEmpty &&
                (["home", "followers"].contains(visibility) || (visibility == "public" && !sensitive))
        }
        return scope.channels.count == 1 && visibility == "public" &&
            (scope.channels.first?.id == channel.id || channel.allowsExternal == true)
    }
}

extension ClientNote {
    var isLocalConversation: Bool {
        guard let multiNoteKind else { return false }
        return ["root", "conversation-reply"].contains(multiNoteKind) &&
            includeDefault == false && localOnly == true && uri == nil && channel == nil && channelId == nil &&
            isHidden != true && ["public", "home"].contains(visibility)
    }

    func placementSources(local: ServerOrigin) -> [NativePlacementSource] {
        guard isLocalConversation, multiNoteKind == "root", channelPlacementsUnavailable != true,
              ClientFeedTab.validPeerID(id), !isPureRenote,
              gridspaceQuote == nil || text != nil || cw != nil || poll != nil || files?.isEmpty == false else { return [] }
        let canonical = localNoteURL(origin: local).absoluteString
        return (channelPlacements ?? []).compactMap { item in
            guard item.state == "active", item.isArchived == false, item.canonicalUri == canonical,
                  let site = try? ServerOrigin(item.origin), ClientFeedTab.validPeerID(item.channelId),
                  let owner = ("https://" + site.authority).addingPercentEncoding(
                    withAllowedCharacters: .alphanumerics.union(.init(charactersIn: "-._~"))) else { return nil }
            let reference = canonical + "?gridspaceChannelOrigin=" + owner + "&gridspaceChannelId=" + item.channelId
            let channel = NativePostDestinations.Channel(peer: site == local ? nil : site.url.absoluteString,
                channelID: item.channelId, name: item.name ?? item.channelId, allowsExternal: item.allowRenoteToExternal)
            return NativePlacementSource(reference: reference, channel: channel, sensitive: visibility == "home" || item.isSensitive == true)
        }
    }
}

extension NativeAPI {
    func placementPost(source: NativePlacementSource, destinations: NativePostDestinations, requestID: UUID,
                       visibility: String, text: String, cw: String?, options: NativeComposeOptions, files: [String]) async throws -> ClientNote {
        guard source.permits(destinations, visibility: visibility), options.scheduledAt == nil else { throw ClientAPIError.invalidResponse }
        var body = try options.parameters(visibility: visibility, forceLocal: true)
        body["gridspaceQuote"] = source.reference
        body["visibility"] = visibility
        if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { body["text"] = text }
        if !files.isEmpty { body["fileIds"] = files }
        body["cw"] = cw
        if !destinations.includeDefault {
            body.merge(try destinations.parameters(local: origin, requestID: requestID)) { current, _ in current }
        }
        struct Result: Decodable { let createdNote: ClientNote }
        let result: Result = try await request("notes/create", body, requiresAccount: true)
        let note = result.createdNote
        guard note.localOnly == true, note.gridspaceQuote == source.reference, note.includeDefault == destinations.includeDefault,
              note.visibility == visibility || (visibility == "public" && note.visibility == "home"),
              destinations.includeDefault || note.multiNoteKind == "root" else { throw ClientAPIError.invalidResponse }
        return note
    }
}

struct NativePlacementPostView: View {
    let note: ClientNote
    @ObservedObject var session: NativeClientSession
    let generation: UUID
    @Environment(\.dismiss) private var dismiss
    @State private var sourceID: String?
    @State private var external = false
    @State private var visibility = "home"
    @State private var destination = NativePostDestinations(includeDefault: false)
    @State private var chooseDestination = false
    @State private var quote = false
    @State private var text = ""
    @State private var cw = ""
    @State private var useCW = false
    @State private var files: [ClientFile] = []
    @State private var options = NativeComposeOptions()
    @State private var drive = false
    @State private var emoji = false
    @State private var web = false
    @State private var busy = false
    @State private var uncertain = false
    @State private var error: String?
    @State private var requestID = UUID()

    private var sources: [NativePlacementSource] { note.placementSources(local: session.origin) }
    private var source: NativePlacementSource? {
        if let sourceID { return sources.first { $0.id == sourceID } }
        return sources.count == 1 ? sources.first : nil
    }
    private var scope: NativePostDestinations {
        if external { return .init() }
        if !destination.channels.isEmpty { return destination }
        return .init(includeDefault: false, channels: source.map { [$0.channel] } ?? [])
    }
    private var audience: String { external ? visibility : "public" }
    private var valid: Bool {
        guard !busy, !uncertain, session.accepts(generation), session.accountID != nil,
              source?.permits(scope, visibility: audience) == true else { return false }
        if !quote { return true }
        return (!text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !files.isEmpty || options.pollEnabled) &&
            text.unicodeScalars.count <= 3000 && (!useCW || (1...100).contains(cw.unicodeScalars.count)) &&
            options.issue(visibility: audience) == nil
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("対象のノート") {
                    Text(note.user.handle).font(.caption)
                    Text(note.cw ?? note.text ?? "添付・投票").lineLimit(4)
                    if sources.count > 1 {
                        Picker("引用元チャンネル", selection: $sourceID) {
                            Text("選択してください").tag(String?.none)
                            ForEach(sources) { item in Text(item.channel.label).tag(Optional(item.id)) }
                        }.onChange(of: sourceID) { _ in
                            destination = .init(includeDefault: false)
                            visibility = "home"
                            external = false
                        }
                    }
                }
                if let source {
                    destinationSection(source)
                    Picker("投稿方法", selection: $quote) {
                        Text("リノート").tag(false)
                        Text("引用リノート").tag(true)
                    }.pickerStyle(.segmented)
                    if quote { quoteSection }
                }
            }
            .disabled(busy || uncertain)
            .navigationTitle("リノート・引用").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("閉じる") { dismiss() }.disabled(busy) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("送信") { Task { await send() } }.disabled(!valid).accessibilityIdentifier("native-placement-send")
                }
            }
            .interactiveDismissDisabled(busy)
            .safeAreaInset(edge: .bottom) {
                VStack(spacing: 8) {
                    if busy { ProgressView() }
                    if let error { Text(error).font(.callout).foregroundStyle(.secondary) }
                    if uncertain, !external { Button("送信結果を確認") { Task { await send(check: true) } }.disabled(busy) }
                    Button("Web版で開く") { web = true }.font(.callout)
                }.padding(10).frame(maxWidth: .infinity).background(.regularMaterial)
            }
            .sheet(isPresented: $web) { NativeNoteWebView(origin: session.origin, url: note.localNoteURL(origin: session.origin)) }
            .sheet(isPresented: $chooseDestination) {
                NativeDestinationPicker(session: session, selection: $destination, visibility: "public", renoteDefault: "元のチャンネル")
            }
            .sheet(isPresented: $drive) {
                NavigationStack {
                    NativeDrivePicker(session: session, browsing: false) { file in
                        if !files.contains(where: { $0.id == file.id }) { files.append(file) }
                        drive = false
                    }
                }
            }
            .sheet(isPresented: $emoji) {
                NativeEmojiPicker(session: session, noteID: nil, currents: [], choose: { choice in
                    text += choice.value; emoji = false
                }, remove: { _ in })
            }
        }
    }

    private func destinationSection(_ source: NativePlacementSource) -> some View {
        Section("投稿先 · 連合なし") {
            if source.channel.allowsExternal == true {
                Toggle("通常の投稿先に投稿", isOn: $external)
                if external {
                    Picker("公開範囲", selection: $visibility) {
                        if !source.sensitive { Text("パブリック").tag("public") }
                        Text("ホーム").tag("home")
                        Text("フォロワー").tag("followers")
                    }
                } else {
                    Button("別のチャンネルを選択") { chooseDestination = true }
                    if !destination.channels.isEmpty {
                        Button("元のチャンネルに戻す") { destination = .init(includeDefault: false) }
                    }
                    if !source.permits(scope, visibility: audience) {
                        Text("通常の投稿先を外して、チャンネルを1つ選択してください。").foregroundStyle(.orange)
                    }
                }
            }
            Text(scope.summary)
        }
    }

    @ViewBuilder private var quoteSection: some View {
        Section {
            Toggle("内容を隠す", isOn: $useCW)
            if useCW { TextField("注釈", text: $cw) }
            TextEditor(text: $text).frame(minHeight: 92).accessibilityIdentifier("native-placement-text")
            HStack {
                Button("絵文字") { emoji = true }
                Spacer()
                Button("ドライブ") { drive = true }.disabled(files.count >= 16)
            }.buttonStyle(.borderless)
            ForEach(files) { file in Button("添付を外す  " + file.name) { files.removeAll { $0.id == file.id } } }
        }
        NativeComposePollEditor(options: $options)
        if let issue = options.issue(visibility: audience) { Text(issue).foregroundStyle(.secondary) }
    }

    private func send(check: Bool = false) async {
        guard let source, session.accepts(generation), !busy, check ? uncertain && !external : valid else { return }
        let api = session.api
        busy = true
        error = nil
        var writing = false
        defer { busy = false }
        do {
            let created: ClientNote
            if check {
                guard let found = try await api.postStatus(requestID).createdNote, found.includeDefault == false,
                      found.localOnly == true, found.gridspaceQuote == source.reference else { throw ClientAPIError.invalidResponse }
                created = found
            } else {
                let fresh = try await api.note(note.id)
                guard session.accepts(generation), fresh.id == note.id, fresh.user.id == note.user.id,
                      fresh.placementSources(local: session.origin).contains(source) else {
                    error = "投稿元の状態が変わりました。ノートを開き直してください。"
                    return
                }
                writing = true
                created = try await api.placementPost(source: source, destinations: scope, requestID: requestID,
                    visibility: audience, text: quote ? text : "", cw: quote && useCW ? cw : nil,
                    options: quote ? options : .init(), files: quote ? files.map(\.id) : [])
            }
            guard session.accepts(generation), created.user.id == session.accountID else { throw ClientAPIError.invalidResponse }
            session.didPost(created, generation: generation)
            dismiss()
        } catch {
            guard session.accepts(generation) else { return }
            if await session.invalidateIfUnauthorized(error, generation: generation) { return }
            if case ClientAPIError.rejected(let status, _) = error, (400..<500).contains(status), status != 408, !check {
                requestID = UUID()
                self.error = NativeClientSession.explain(error)
            } else if writing || check {
                uncertain = true
                self.error = "送信結果が不明です。自動では再送しません。"
            } else { self.error = NativeClientSession.explain(error) }
        }
    }
}
