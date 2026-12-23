// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI
import ImageIO

protocol NativeEmojiAPI: Sendable {
    func emojis() async throws -> [ClientCustomEmoji]
    func emoji(_ name: String) async throws -> ClientCustomEmoji
    func note(_ id: String) async throws -> ClientNote
    func account() async throws -> ClientUser
    func react(note: String, reaction: String, extended: Bool) async throws
    func removeReaction(note: String, reaction: String?, extended: Bool) async throws
    func reactionUsers(note: String, reaction: String, extended: Bool) async throws -> [ClientUser]
}

extension NativeEmojiAPI {
    func reactionUsers(note: String, reaction: String, extended: Bool) async throws -> [ClientUser] { [] }
}

struct NativeEmojiChoice: Identifiable, Equatable {
    let value: String
    let custom: ClientCustomEmoji?
    enum Intent { case add, remove }
    var intent: Intent? = nil
    var id: String { value }
}

/// Public catalogs are shared; note/role previews remain sheet-local.
struct NativeEmojiPicker: View {
    @ObservedObject var session: NativeClientSession
    var noteID: String? = nil
    var currents: [String] = []
    let choose: (NativeEmojiChoice) -> Void
    var remove: ((String) -> Void)? = nil
    var expandSearch: (() -> Void)? = nil
    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var catalog: NativeEmojiCatalog
    private var custom: [ClientCustomEmoji] { catalog.items }
    @State private var query = ""
    @State private var category = ""
    @State private var recent: [String] = []
    @State private var target: ClientNote?
    @State private var roles = Set<String>()
    @State private var error: String?
    @State private var showSensitive = false
    @State private var revision: UUID?
    init(session: NativeClientSession, noteID: String? = nil, currents: [String] = [], initialNote: ClientNote? = nil, choose: @escaping (NativeEmojiChoice) -> Void,
         remove: ((String) -> Void)? = nil, expandSearch: (() -> Void)? = nil) {
        self.session = session; self.noteID = noteID; self.currents = currents; self.choose = choose
        self.remove = remove; self.expandSearch = expandSearch; catalog = session.emojiCatalog
        _target = State(initialValue: initialNote?.id == noteID && initialNote?.isHidden != true ? initialNote : nil)
        _roles = State(initialValue: Set((session.user?.roles ?? []).map(\.id)))
        _revision = State(initialValue: session.revision)
    }
    private var preferences: UserDefaults {
        let scope = ProcessInfo.processInfo.environment["GRIDSPACE_COMPOSER_TEST_STORE"] ?? "unit"
        return AppSession.isTesting ? UserDefaults(suiteName: "gridspace-emoji-tests." + scope)! : .standard
    }
    private var recentKey: String {
        let scope = (try? JSONEncoder().encode([session.origin.url.absoluteString, session.accountID ?? "anonymous"])) ?? Data()
        return "native-emoji-recent:" + scope.base64EncodedString()
    }
    // The compact sheet scales down slightly on iPhone.
    private let cellSize: CGFloat = 46
    private func selected(_ value: String) -> Bool { currents.contains { ClientEmojiSearch.equivalent($0, value) } }

    var body: some View {
        let results = ClientEmojiPickerSearch(query, custom: custom, showSensitive: showSensitive)
        NavigationStack {
            VStack(spacing: 0) {
                searchField
                if let error = error ?? (custom.isEmpty ? catalog.error : nil) {
                    ClientErrorRow(message: error) { Task { await load() } }.padding()
                }
                if let results {
                    ScrollView { searchResults(results) }
                        .buttonStyle(.plain)
                        .scrollDismissesKeyboard(.interactively)
                        .id(query.trimmingCharacters(in: .whitespacesAndNewlines))
                } else {
                    catalogBrowser
                }
                if target?.acceptsOnlyLike == true {
                    Button("❤ いいね") { select(NativeEmojiChoice(value: "❤", custom: nil)) }.buttonStyle(.bordered).padding()
                }
            }
            .navigationTitle("絵文字").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("閉じる") { dismiss() }.keyboardShortcut(.cancelAction) }
                if !currents.isEmpty, let remove {
                    ToolbarItem(placement: .confirmationAction) {
                        if currents.count == 1 {
                            Button("解除") { guard valid else { return }; dismiss(); remove(currents[0]) }.accessibilityIdentifier("native-emoji-remove")
                        } else {
                            Menu("解除") {
                                ForEach(currents, id: \.self) { value in Button(value) { guard valid else { return }; dismiss(); remove(value) }.accessibilityIdentifier("native-emoji-remove:" + value) }
                            }.accessibilityIdentifier("native-emoji-remove")
                        }
                    }
                }
            }
        }.tint(ClientStyle.accent)
        .task { await load() }
        .onChange(of: session.revision) { _ in dismiss() }
        .onChange(of: session.active) { active in if !active { dismiss() } }
        .onDisappear { target = nil; roles = []; revision = nil }
    }
    private var sensitiveToggle: some View {
        Toggle(isOn: $showSensitive) { Image(systemName: "eye.slash").accessibilityLabel("センシティブな絵文字を表示") }
            .toggleStyle(.button).accessibilityIdentifier("native-emoji-sensitive")
    }

    @ViewBuilder private func searchResults(_ results: ClientEmojiPickerSearch) -> some View {
        if !results.custom.isEmpty { customGrid(results.custom) }
        if !results.unicode.isEmpty { unicodeGrid(results.unicode) }
        if results.custom.isEmpty && results.unicode.isEmpty && (catalog.ready || catalog.error != nil) { emptyResults }
    }

    private var catalogBrowser: some View {
        NativeEmojiBrowser(items: catalog.browse(category: category, showSensitive: showSensitive),
                           recents: NativeEmojiRecents.choices(recent, custom: custom, showSensitive: showSensitive),
                           categories: catalog.categories, category: $category, showSensitive: $showSensitive,
                           cellSize: cellSize, target: target, roles: roles, currents: currents,
                           enabled: noteID == nil || target != nil, ready: catalog.ready) { choice in
            select(choice)
        }
    }

    private var emptyResults: some View {
        Text("該当する絵文字はありません").foregroundStyle(.secondary).padding()
    }
    private func emojiGrid<Content: View>(@ViewBuilder content: () -> Content) -> some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: cellSize), spacing: 0)], spacing: 0, content: content)
            .padding(.horizontal, 6)
    }
    private func customGrid(_ items: [ClientCustomEmoji]) -> some View {
        emojiGrid {
            ForEach(items) { customButton($0) }
        }
    }
    private func unicodeGrid(_ items: [ClientUnicodeEmoji]) -> some View {
        emojiGrid {
            ForEach(items) { unicodeButton($0) }
        }
    }

    private func customButton(_ emoji: ClientCustomEmoji) -> some View {
        let reason = target.flatMap { emoji.restriction(note: $0, roles: roles) }
        return Button { select(NativeEmojiChoice(value: emoji.shortcode, custom: emoji)) } label: {
            NativeEmojiImage(url: clientImageURL(emoji.url))
                .frame(width: 32, height: 32)
                .frame(maxWidth: .infinity, minHeight: cellSize)
                .contentShape(Rectangle())
                .overlay(alignment: .bottomTrailing) {
                    if reason != nil {
                        Image(systemName: "lock.fill").font(.system(size: 10))
                            .frame(width: 15, height: 15)
                            .background(.regularMaterial, in: Circle())
                            .accessibilityHidden(true)
                    }
                }
        }.overlay(alignment: .topTrailing) { if selected(emoji.shortcode) { Image(systemName: "checkmark.circle.fill").font(.caption).foregroundStyle(ClientStyle.accent).accessibilityHidden(true) } }
            .disabled((reason != nil && !selected(emoji.shortcode)) || (noteID != nil && target == nil))
            .accessibilityLabel(emoji.shortcode + (reason.map { "、" + $0 } ?? ""))
            .accessibilityIdentifier("native-emoji:" + emoji.name)
    }
    private func unicodeButton(_ emoji: ClientUnicodeEmoji) -> some View {
        Button { select(NativeEmojiChoice(value: emoji.char, custom: nil)) } label: {
            Text(emoji.char).font(.system(size: 30)).frame(maxWidth: .infinity, minHeight: cellSize).contentShape(Rectangle())
        }.overlay(alignment: .topTrailing) { if selected(emoji.char) { Image(systemName: "checkmark.circle.fill").font(.caption).foregroundStyle(ClientStyle.accent).accessibilityHidden(true) } }
            .disabled(noteID != nil && (target == nil || (target?.acceptsOnlyLike == true && !ClientEmojiSearch.equivalent(emoji.char, "❤") && !selected(emoji.char))))
            .accessibilityLabel(emoji.char + "、" + (emoji.keywords.first ?? emoji.name)).accessibilityIdentifier("native-emoji:" + emoji.char)
    }
    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
            EmojiSearchInput(text: $query, onFocus: expandSearch, submit: submit)
            if !query.isEmpty && catalog.hasSensitive { sensitiveToggle }
            if !query.isEmpty {
                Button { query = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary).frame(width: 44, height: 44) }
                    .accessibilityLabel("検索をクリア")
            }
        }.padding(.leading, 12).padding(.trailing, query.isEmpty ? 12 : 0).frame(height: 44)
            .background(Color(uiColor: .secondarySystemBackground), in: RoundedRectangle(cornerRadius: 12))
            .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 10)
    }
    private func submit(_ text: String, pasted: Bool) -> Bool {
        if pasted && text != text.trimmingCharacters(in: .whitespacesAndNewlines) { return false }
        guard let results = ClientEmojiPickerSearch(text, custom: custom, showSensitive: showSensitive),
              let choice = pasted ? results.exact : results.selection else { return false }
        switch choice {
        case .custom(let emoji): return select(NativeEmojiChoice(value: emoji.shortcode, custom: emoji))
        case .unicode(let emoji): return select(NativeEmojiChoice(value: emoji.char, custom: nil))
        }
    }

    private var valid: Bool { revision.map { session.accepts($0) } == true && !session.authenticating }
    @discardableResult private func select(_ choice: NativeEmojiChoice) -> Bool {
        guard valid, noteID == nil || target != nil else { return false }
        var choice = choice
        if let target {
            choice.intent = selected(choice.value) ? .remove : .add
            if choice.intent != .remove, target.acceptsOnlyLike, !ClientEmojiSearch.equivalent(choice.value, "❤") { return false }
            if choice.intent != .remove, let custom = choice.custom, custom.restriction(note: target, roles: roles) != nil { return false }
        }
        recent.removeAll { ClientEmojiSearch.equivalent($0, choice.value) }; recent.insert(choice.value, at: 0)
        recent = Array(recent.prefix(32)); preferences.set(recent, forKey: recentKey)
        dismiss(); choose(choice)
        return true
    }
    private func load() async {
        let generation = session.revision
        revision = generation; error = nil
        recent = Array((preferences.stringArray(forKey: recentKey) ?? []).prefix(32))
        do {
            async let catalog: Void = session.loadEmojiCatalog()
            if let noteID {
                let note = try await session.api.note(noteID)
                let account = try await session.api.account()
                guard session.accepts(generation), !Task.isCancelled else { return }
                guard note.id == noteID, note.isHidden != true, !note.isPureRenote, account.id == session.accountID,
                      !note.supportsExtendedReactions || note.reactionStateComplete == true else { throw ClientAPIError.invalidResponse }
                target = note; roles = Set((account.roles ?? []).map(\.id))
            }
            await catalog
            guard session.accepts(generation), !Task.isCancelled else { return }
        } catch {
            guard session.accepts(generation), !Task.isCancelled else { return }
            if noteID != nil { target = nil; roles = [] }
            self.error = NativeClientSession.explain(error)
        }
    }
}

struct NativeEmojiImage: View {
    let url: URL?
    var reactionHeight: CGFloat? = nil
    @State private var data: Data?
    @State private var loadedURL: URL?
    private var displayed: Data? { (loadedURL == url ? data : nil) ?? url.flatMap { NativeEmojiMemory.shared.data($0) } }
    var body: some View {
        ZStack {
            if let data = displayed { NativeAnimatedEmoji(data: data, reactionHeight: reactionHeight) }
            else { Image(systemName: "face.smiling").foregroundStyle(.secondary).frame(width: reactionHeight, height: reactionHeight) }
        }.accessibilityHidden(true).task(id: url) {
            guard let url else { return }
            if let result = try? await NativeAssetCache.shared.data(for: url), !Task.isCancelled, NativeEmojiFrames(result) != nil {
                NativeEmojiMemory.shared.store(result, url: url); data = result; loadedURL = url
            }
        }
        .onDisappear { data = nil; loadedURL = nil }
    }
}

final class NativeEmojiTransport: NSObject, URLSessionDelegate, URLSessionTaskDelegate, Sendable {
    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge) async -> (URLSession.AuthChallengeDisposition, URLCredential?) {
        await evaluate(challenge)
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, didReceive challenge: URLAuthenticationChallenge) async -> (URLSession.AuthChallengeDisposition, URLCredential?) {
        await evaluate(challenge)
    }
    private func evaluate(_ challenge: URLAuthenticationChallenge) async -> (URLSession.AuthChallengeDisposition, URLCredential?) {
        #if DEBUG
        if let fixture = LocalParityServer.current, fixture.handles(challenge.protectionSpace) {
            if let credential = await fixture.evaluatedCredential(for: challenge.protectionSpace) { return (.useCredential, credential) }
            return (.cancelAuthenticationChallenge, nil)
        }
        #endif
        return (.performDefaultHandling, nil)
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest) async -> URLRequest? {
        guard clientImageURL(request.url?.absoluteString) != nil else { return nil }; return request
    }
}

/// Use the text field's paste delegate so only an explicit paste can select
/// an exact emoji. IME updates and ordinary multi-character edits only search.
struct EmojiSearchInput: UIViewRepresentable {
    @Binding var text: String
    let onFocus: (() -> Void)?
    let submit: (String, Bool) -> Bool

    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeUIView(context: Context) -> UITextField {
        let field = UITextField()
        field.placeholder = "絵文字名・別名で検索"
        field.accessibilityLabel = field.placeholder
        field.accessibilityIdentifier = "native-emoji-search"
        field.autocapitalizationType = .none
        field.autocorrectionType = .no
        field.returnKeyType = .search
        field.enablesReturnKeyAutomatically = true
        field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        field.delegate = context.coordinator
        field.pasteDelegate = context.coordinator
        field.addTarget(context.coordinator, action: #selector(Coordinator.changed), for: .editingChanged)
        return field
    }
    func updateUIView(_ field: UITextField, context: Context) {
        context.coordinator.input = self
        if field.text != text { field.text = text }
    }
    final class Coordinator: NSObject, UITextFieldDelegate, UITextPasteDelegate {
        var input: EmojiSearchInput
        init(_ input: EmojiSearchInput) { self.input = input }
        @objc func changed(_ field: UITextField) { input.text = field.text ?? "" }
        func textFieldDidBeginEditing(_ textField: UITextField) { input.onFocus?() }
        func textFieldShouldReturn(_ textField: UITextField) -> Bool {
            guard textField.markedTextRange == nil else { return false }
            _ = input.submit(textField.text ?? "", false)
            return false
        }
        func textPasteConfigurationSupporting(_ supporting: UITextPasteConfigurationSupporting,
                                              performPasteOf attributedString: NSAttributedString,
                                              to textRange: UITextRange) -> UITextRange {
            guard let field = supporting as? UITextField else { return textRange }
            if field.markedTextRange == nil, input.submit(attributedString.string, true) { return textRange }
            field.replace(textRange, withText: attributedString.string)
            changed(field)
            return field.selectedTextRange ?? textRange
        }
    }
}
