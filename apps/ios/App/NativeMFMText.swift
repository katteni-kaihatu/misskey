// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI
import UIKit
import ImageIO

/// No WebView per note. Only the trusted MFM parser runs JavaScript; all visible
/// text, selection, links and animated emoji are native UIKit content.
struct NativeMFMText: View {
    let text: String
    let origin: ServerOrigin
    let authorHost: String?
    let emojis: [String: String]
    var linkPreviews: NativeLinkPreviewStore? = nil
    var openDetail: (() -> Void)? = nil
    let openLink: (URL) -> Void
    @State private var nodes: [MFMNode]?
    @State private var nodeKey: String?
    @Environment(\.scenePhase) private var scene
    @Environment(\.nativeVisualMemory) private var visuals
    @Environment(\.nativeVisualGeneration) private var generation
    @State private var failed = false
    @State private var revealed = Set<String>()
    @State private var layoutRevision = 0
    @StateObject private var rendering = NativeMFMRenderCache()
    @ScaledMetric(relativeTo: .body) private var fontSize = 17
    private var key: String { generation.uuidString + text }
    private var parsed: [MFMNode]? { (nodeKey == key ? nodes : nil) ?? visuals?.nodes(text) }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let nodes = parsed {
                if nodes.allSatisfy({ ["text", "unicodeEmoji"].contains($0.type) }) {
                    plainText
                } else {
                    let renderer = NativeMFMRenderer(origin: origin, authorHost: authorHost, emojis: emojis,
                                                     fontSize: fontSize, revealed: nodeKey == key ? revealed : [])
                    let rendered = rendering.value(nodes, renderer: renderer, generation: generation)
                    if rendered.blocks.isEmpty {
                        label(rendered.text)
                    } else {
                        ForEach(rendered.blocks.indices, id: \.self) { index in
                            switch rendered.blocks[index] {
                            case .text(let part): label(part)
                            case .search(let query): NativeMFMSearch(initial: query, open: follow).id(query)
                            }
                        }.id(key)
                    }
                    if let linkPreviews, !rendered.xLinks.isEmpty {
                        NativeXPostPreviews(links: rendered.xLinks, origin: origin, store: linkPreviews, open: openLink)
                            .id(generation)
                    }
                    if let linkPreviews, !rendered.pageLinks.isEmpty {
                        NativePageCards(links: rendered.pageLinks, origin: origin, store: linkPreviews, open: openLink)
                            .id(generation)
                    }
                    if rendered.needsWeb {
                        Text("一部の装飾は静止した文字として表示しています").font(.caption2).foregroundStyle(.secondary)
                    }
                }
            } else if failed {
                if text.contains("$[blur") { Text("本文を表示できません").foregroundStyle(.secondary) }
                else { plainText }
            } else {
                if text.contains("$[blur") { Text(" ").frame(maxWidth: .infinity, alignment: .leading) }
                else { plainText }
            }
        }
        .contextMenu { Button("本文の原文をコピー") { UIPasteboard.general.string = text } }
        .task(id: key) {
            let token = visuals?.generation, activeKey = key
            if nodeKey != activeKey { revealed = [] }
            if let cached = visuals?.nodes(text) { nodes = cached; nodeKey = key; return }
            failed = false
            do {
                let parsed = try await MFMParser.shared.parse(text)
                guard !Task.isCancelled, visuals?.generation == token else { return }
                nodes = parsed
                nodeKey = activeKey; visuals?.store(parsed, text: text)
            } catch { if !Task.isCancelled { failed = true } }
        }
        .onChange(of: scene) { if $0 == .background, !revealed.isEmpty { revealed = [] } }
        .onDisappear { nodes = nil; rendering.clear() } // Parsed nodes return synchronously from the session cache.
    }

    @ViewBuilder private var plainText: some View {
        let value = Text(verbatim: text.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n"))
            .textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
        if let openDetail {
            value.contentShape(Rectangle()).onTapGesture(perform: openDetail)
        } else { value }
    }

    private func label(_ text: NSAttributedString) -> some View {
        NativeMFMLabel(text: text, layoutRevision: layoutRevision, open: follow, openDetail: openDetail,
                       resized: { layoutRevision &+= 1 })
    }

    private func follow(_ url: URL) {
        if url.scheme == "gridspace-mfm" {
            if url.host == "reveal" { revealed.insert(url.path) }
        } else if MFMLinks.external(url.absoluteString) != nil { openLink(url) }
    }
}

struct NativeMFMRenderResult {
    enum Block {
        case text(NSAttributedString)
        case search(String)
    }
    let text: NSAttributedString
    /// Only split notes containing interactive blocks. Plain MFM stays in one text view.
    let blocks: [Block]
    let needsWeb: Bool
    let hasEmoji: Bool
    let xLinks: [NativeXPostLink]
    let pageLinks: [NativePageLink]
}

/// Retain one immutable rendering for this mounted text body. Image completion
/// requests another size pass, but must not create fresh attachment identities:
/// that makes updateUIView reload images and request yet another size pass.
@MainActor
final class NativeMFMRenderCache: ObservableObject {
    private struct Input: Equatable {
        let nodes: [MFMNode]
        let origin: ServerOrigin
        let authorHost: String?
        let emojis: [String: String]
        let fontSize: CGFloat
        let revealed: Set<String>
        let generation: UUID
    }
    private var input: Input?
    private var rendered: NativeMFMRenderResult?
    func value(_ nodes: [MFMNode], renderer: NativeMFMRenderer, generation: UUID) -> NativeMFMRenderResult {
        let next = Input(nodes: nodes, origin: renderer.origin, authorHost: renderer.authorHost, emojis: renderer.emojis,
                         fontSize: renderer.fontSize, revealed: renderer.revealed, generation: generation)
        if input == next, let rendered { return rendered }
        let result = renderer.render(nodes)
        input = next; rendered = result
        return result
    }
    func clear() { input = nil; rendered = nil }
}

@MainActor
struct NativeMFMRenderer {
    static let emojiKey = NSAttributedString.Key("GridSpaceMFMEmoji")
    static let emojiAltKey = NSAttributedString.Key("GridSpaceMFMEmojiAlt")
    let origin: ServerOrigin
    let authorHost: String?
    let emojis: [String: String]
    let fontSize: CGFloat
    let revealed: Set<String>

    static func resolveEmoji(in text: NSMutableAttributedString, url: URL, image: (data: Data, poster: UIImage)?) {
        let fullRange = NSRange(location: 0, length: text.length)
        // Adjacent identical URLs can form one run, but each glyph must keep
        // its own attachment, bounds, link and alternate text.
        text.enumerateAttribute(emojiKey, in: fullRange, options: .reverse) { value, range, _ in
            guard value as? URL == url else { return }
            for index in (range.location..<NSMaxRange(range)).reversed() {
                guard let original = text.attribute(.attachment, at: index, effectiveRange: nil) as? NSTextAttachment else { continue }
                let glyph = NSRange(location: index, length: 1)
                text.removeAttribute(emojiKey, range: glyph)
                if let image {
                    let attachment = NativeEmojiAttachment(data: image.data, poster: image.poster)
                    attachment.bounds = original.bounds
                    text.addAttribute(.attachment, value: attachment, range: glyph)
                } else if !(original is NativeEmojiAttachment),
                          let name = text.attribute(emojiAltKey, at: index, effectiveRange: nil) as? String {
                    text.removeAttribute(.attachment, range: glyph)
                    text.removeAttribute(emojiAltKey, range: glyph)
                    text.replaceCharacters(in: glyph, with: name)
                }
            }
        }
    }

    func render(_ nodes: [MFMNode]) -> NativeMFMRenderResult {
        let output = NSMutableAttributedString(string: "")
        var blocks: [NativeMFMRenderResult.Block] = []
        var textStart = 0
        func finishText() {
            guard output.length > textStart else { return }
            blocks.append(.text(output.attributedSubstring(from: NSRange(location: textStart, length: output.length - textStart))))
        }
        var needsWeb = false
        var hasEmoji = false
        var xLinks: [NativeXPostLink] = []
        var pageLinks: [NativePageLink] = []
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineBreakMode = .byWordWrapping
        paragraph.lineSpacing = 2
        let base: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: fontSize), .foregroundColor: UIColor.label, .paragraphStyle: paragraph]

        func append(_ value: String, _ attributes: [NSAttributedString.Key: Any]) { output.append(NSAttributedString(string: value, attributes: attributes)) }
        func font(_ attributes: [NSAttributedString.Key: Any]) -> UIFont { attributes[.font] as? UIFont ?? UIFont.systemFont(ofSize: fontSize) }
        func linked(_ attributes: [NSAttributedString.Key: Any], _ url: URL?) -> [NSAttributedString.Key: Any] {
            var result = attributes
            if let url { result[.link] = url; result[.foregroundColor] = UIColor.link }
            return result
        }
        func color(_ input: String?) -> UIColor? {
            let candidate = input ?? "f00"
            let value = (3...6).contains(candidate.count) && candidate.unicodeScalars.allSatisfy({ CharacterSet(charactersIn: "0123456789abcdefABCDEF").contains($0) }) ? candidate : "f00"
            // The Web renderer admits 3–6 hex digits; CSS ignores five digits.
            guard value.count != 5 else { return nil }
            let expanded = value.count <= 4 ? value.map { "\($0)\($0)" }.joined() : value
            guard let number = UInt64(expanded, radix: 16) else { return .red }
            let alpha = expanded.count == 8 ? CGFloat(number & 255) / 255 : 1
            let rgb = expanded.count == 8 ? number >> 8 : number
            return UIColor(red: CGFloat((rgb >> 16) & 255) / 255, green: CGFloat((rgb >> 8) & 255) / 255, blue: CGFloat(rgb & 255) / 255, alpha: alpha)
        }
        func walk(_ children: [MFMNode], _ attributes: [NSAttributedString.Key: Any], _ parent: String) {
            for (index, node) in children.enumerated() {
                let path = parent + "/" + String(index)
                let props = node.props
                var style = attributes
                var descend = true
                switch node.type {
                case "text": append((props?.text ?? "").replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n"), style); descend = false
                case "unicodeEmoji": append(props?.emoji ?? "", style); descend = false
                case "bold", "italic":
                    let current = font(style)
                    let traits: UIFontDescriptor.SymbolicTraits = node.type == "bold" ? .traitBold : .traitItalic
                    if let descriptor = current.fontDescriptor.withSymbolicTraits(current.fontDescriptor.symbolicTraits.union(traits)) {
                        style[.font] = UIFont(descriptor: descriptor, size: current.pointSize)
                    }
                case "strike": style[.strikethroughStyle] = NSUnderlineStyle.single.rawValue
                case "small": style[.font] = font(style).withSize(font(style).pointSize * 0.8); style[.foregroundColor] = UIColor.secondaryLabel
                case "plain": break
                case "inlineCode", "blockCode":
                    style[.font] = UIFont.monospacedSystemFont(ofSize: font(style).pointSize * 0.9, weight: .regular)
                    style[.backgroundColor] = UIColor.secondarySystemBackground
                    if node.type == "blockCode", output.length > 0, !output.string.hasSuffix("\n") { append("\n", attributes) }
                    append(props?.code ?? "", style)
                    if node.type == "blockCode" { append("\n", attributes) }
                    descend = false
                case "quote", "center":
                    if output.length > 0, !output.string.hasSuffix("\n") { append("\n", attributes) }
                    let paragraph = (style[.paragraphStyle] as? NSParagraphStyle)?.mutableCopy() as? NSMutableParagraphStyle ?? NSMutableParagraphStyle()
                    if node.type == "center" { paragraph.alignment = .center }
                    else { paragraph.headIndent += 14; paragraph.firstLineHeadIndent = paragraph.headIndent; style[.foregroundColor] = UIColor.secondaryLabel }
                    style[.paragraphStyle] = paragraph
                    walk(node.children ?? [], style, path)
                    append("\n", style); descend = false
                case "url", "link":
                    if props?.silent != true, let raw = props?.url {
                        if let post = NativeXPostLink(raw) {
                            if !xLinks.contains(where: { $0.id == post.id }) { xLinks.append(post) }
                        } else if pageLinks.count < 5, let link = NativePageLink(raw),
                                  !pageLinks.contains(where: { $0.id == link.id }) {
                            pageLinks.append(link)
                        }
                    }
                    style = linked(style, props?.url.flatMap(MFMLinks.external))
                    if node.type == "url" { append(props?.url ?? "", style); descend = false }
                case "mention":
                    let name = props?.username ?? ""
                    append("@" + name + ((props?.host ?? authorHost).map { "@" + $0 } ?? ""), linked(style, MFMLinks.mention(origin: origin, username: name, host: props?.host, authorHost: authorHost)))
                    descend = false
                case "hashtag":
                    let tag = props?.hashtag ?? ""
                    append("#" + tag, linked(style, MFMLinks.hashtag(origin: origin, tag: tag))); descend = false
                case "search":
                    descend = false
                    if let query = props?.query {
                        finishText()
                        blocks.append(.search(query))
                        append(props?.content ?? query, style)
                        textStart = output.length
                    } else { append(props?.content ?? "", style) }
                case "emojiCode":
                    let name = props?.name ?? ""
                    if let url = MFMLinks.emoji(origin: origin, name: name, authorHost: authorHost, urls: emojis) {
                        style[Self.emojiKey] = url; style[Self.emojiAltKey] = ":" + name + ":"; hasEmoji = true
                        let attachment: NSTextAttachment
                        if let data = NativeEmojiMemory.shared.data(url), let poster = NativeEmojiFrames(data)?.image(at: 0) {
                            attachment = NativeEmojiAttachment(data: data, poster: poster)
                        } else { attachment = NSTextAttachment(); attachment.image = UIImage(systemName: "face.smiling") }
                        let font = font(style), height = font.lineHeight * 1.2
                        attachment.bounds = CGRect(x: 0, y: font.descender, width: height, height: height)
                        let replacement = NSMutableAttributedString(attachment: attachment)
                        replacement.addAttributes(style, range: NSRange(location: 0, length: replacement.length))
                        output.append(replacement); descend = false; continue
                    }
                    append(":" + name + ":", style); descend = false
                case "mathInline", "mathBlock":
                    needsWeb = true
                    append(props?.formula ?? props?.code ?? "［数式］", style)
                    descend = false
                case "fn":
                    switch props?.name {
                    case "blur":
                        if !revealed.contains(path) {
                            append("［ぼかした内容を表示］", linked(style, URL(string: "gridspace-mfm://reveal" + path)))
                            descend = false
                        }
                    case "fg": if let color = color(props?.args?["color"]?.text) { style[.foregroundColor] = color }
                    case "bg": if let color = color(props?.args?["color"]?.text) { style[.backgroundColor] = color }
                    case "font":
                        let args = props?.args ?? [:]
                        if args["monospace"] != nil { style[.font] = UIFont.monospacedSystemFont(ofSize: font(style).pointSize, weight: .regular) }
                        else if args["serif"] != nil, let descriptor = font(style).fontDescriptor.withDesign(.serif) { style[.font] = UIFont(descriptor: descriptor, size: font(style).pointSize) }
                        else { needsWeb = true }
                    case "x2", "x3", "x4":
                        // Preserve layout bounds; the original Web transform remains available.
                        needsWeb = true
                        let factor: CGFloat = props?.name == "x2" ? 1.5 : props?.name == "x3" ? 1.8 : 2
                        style[.font] = font(style).withSize(min(font(style).pointSize * factor, fontSize * 3))
                    default: needsWeb = true
                    }
                default: needsWeb = true; append("［未対応の装飾］", style); descend = false
                }
                if descend { walk(node.children ?? [], style, path) }
            }
        }
        walk(nodes, base, "")
        if !blocks.isEmpty { finishText() }
        return NativeMFMRenderResult(text: output, blocks: blocks, needsWeb: needsWeb, hasEmoji: hasEmoji, xLinks: xLinks, pageLinks: pageLinks)
    }
}

/// Misskey's MkGoogle renders a search node as an editable, explicit Google
/// search. Never send note text to the provider when merely viewing a note.
struct NativeMFMSearch: View {
    let initial: String
    let open: (URL) -> Void
    @State private var query: String
    @FocusState private var focused: Bool

    init(initial: String, open: @escaping (URL) -> Void) {
        self.initial = initial
        self.open = open
        _query = State(initialValue: initial)
    }

    static func url(for query: String) -> URL? {
        var components = URLComponents(string: "https://www.google.com/search")!
        components.queryItems = [URLQueryItem(name: "q", value: query)]
        // Form-style query decoding treats a literal plus as a space.
        components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        return components.url
    }

    private func submit() {
        guard let url = Self.url(for: query) else { return }
        focused = false
        open(url)
    }

    var body: some View {
        HStack(spacing: 0) {
            TextField(initial, text: $query)
                .textInputAutocapitalization(.never).autocorrectionDisabled()
                .focused($focused).submitLabel(.search).onSubmit(submit)
                .textFieldStyle(.plain).padding(.horizontal, 12).frame(maxWidth: .infinity, minHeight: 44)
                .accessibilityLabel("検索キーワード").accessibilityIdentifier("native-mfm-query")
            Button(action: submit) {
                HStack(spacing: 5) {
                    Image(systemName: "magnifyingglass")
                    Text("検索")
                }.font(.subheadline.weight(.semibold)).fixedSize()
                    .padding(.horizontal, 14).frame(minHeight: 44)
                    .background(ClientStyle.accent.opacity(0.13))
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain).foregroundStyle(ClientStyle.accent)
            .accessibilityLabel("Googleで検索").accessibilityIdentifier("native-mfm-search")
        }
        .clipShape(RoundedRectangle(cornerRadius: 9))
        .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(focused ? ClientStyle.accent : Color(uiColor: .separator)).allowsHitTesting(false))
        .padding(.vertical, 2)
    }
}

private struct NativeMFMLabel: UIViewRepresentable {
    let text: NSAttributedString
    let layoutRevision: Int
    let open: (URL) -> Void
    let openDetail: (() -> Void)?
    let resized: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator() }
    func makeUIView(context: Context) -> UITextView {
        let view = NativeMFMTextView()
        view.isEditable = false; view.isSelectable = true; view.isScrollEnabled = false
        view.backgroundColor = .clear; view.textContainerInset = .zero; view.textContainer.lineFragmentPadding = 0
        view.dataDetectorTypes = []; view.delegate = context.coordinator
        let tap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.tapBody))
        tap.cancelsTouchesInView = false
        tap.delegate = context.coordinator
        view.addGestureRecognizer(tap)
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        return view
    }
    func updateUIView(_ view: UITextView, context: Context) {
        context.coordinator.open = open
        context.coordinator.openDetail = openDetail
        guard context.coordinator.original?.isEqual(to: text) != true else { return }
        context.coordinator.task?.cancel()
        context.coordinator.original = text
        let generation = UUID(); context.coordinator.generation = generation
        view.attributedText = text
        // Keep a text alternative even after replacing emoji names with images.
        view.accessibilityLabel = NativeMFMCopy.text(text)
        let coordinator = context.coordinator
        coordinator.task = Task { @MainActor [weak view, weak coordinator] in
            var urls: [URL] = []
            text.enumerateAttribute(NativeMFMRenderer.emojiKey, in: NSRange(location: 0, length: text.length)) { value, _, _ in
                if let url = value as? URL, !urls.contains(url), urls.count < 16 { urls.append(url) }
            }
            for url in urls {
                guard !Task.isCancelled, let view, let coordinator, coordinator.generation == generation else { return }
                let data = try? await NativeAssetCache.shared.data(for: url)
                guard !Task.isCancelled, coordinator.generation == generation else { return }
                let updated = NSMutableAttributedString(attributedString: view.attributedText)
                if let data, let poster = NativeEmojiFrames(data)?.image(at: 0) {
                    NativeEmojiMemory.shared.store(data, url: url)
                    NativeMFMRenderer.resolveEmoji(in: updated, url: url, image: (data, poster))
                } else {
                    NativeMFMRenderer.resolveEmoji(in: updated, url: url, image: nil)
                }
                view.attributedText = updated; view.invalidateIntrinsicContentSize(); resized()
            }
        }
    }
    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UITextView, context: Context) -> CGSize? {
        guard let width = proposal.width, width > 0 else { return nil }
        return uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
    }
    static func dismantleUIView(_ view: UITextView, coordinator: Coordinator) {
        coordinator.task?.cancel(); coordinator.task = nil; coordinator.original = nil; coordinator.open = nil; coordinator.openDetail = nil
        coordinator.generation = UUID(); view.attributedText = nil; view.accessibilityLabel = nil; view.delegate = nil
    }
    @MainActor final class Coordinator: NSObject, UITextViewDelegate, UIGestureRecognizerDelegate {
        var original: NSAttributedString?
        var task: Task<Void, Never>?
        var generation = UUID()
        var open: ((URL) -> Void)?
        var openDetail: (() -> Void)?

        @objc func tapBody() { openDetail?() }

        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
            guard openDetail != nil, let view = gestureRecognizer.view as? UITextView,
                  view.selectedRange.length == 0 else { return false }
            // Leave links (including MFM reveal actions) to UITextView. TextKit
            // returns the nearest glyph even in empty space after the last link.
            let point = touch.location(in: view).applying(CGAffineTransform(
                translationX: -view.textContainerInset.left, y: -view.textContainerInset.top))
            let layout = view.layoutManager
            let glyph = layout.glyphIndex(for: point, in: view.textContainer)
            guard glyph < layout.numberOfGlyphs else { return true }
            let index = layout.characterIndexForGlyph(at: glyph)
            guard index < view.textStorage.length,
                  view.textStorage.attribute(.link, at: index, effectiveRange: nil) != nil else { return true }
            return !layout.boundingRect(forGlyphRange: NSRange(location: glyph, length: 1), in: view.textContainer)
                .insetBy(dx: -4, dy: -4).contains(point)
        }

        func textView(_ textView: UITextView, shouldInteractWith URL: URL, in characterRange: NSRange, interaction: UITextItemInteraction) -> Bool {
            // Long-press previews must not make an automatic external request.
            if interaction == .invokeDefaultAction { open?(URL) }
            return false
        }
        deinit { task?.cancel() }
    }
}

@MainActor
enum NativeMFMCopy {
    static func text(_ value: NSAttributedString) -> String {
        let copy = NSMutableAttributedString(attributedString: value)
        var replacements: [(NSRange, String)] = []
        value.enumerateAttribute(.attachment, in: NSRange(location: 0, length: value.length)) { attachment, range, _ in
            if attachment != nil, let name = value.attribute(NativeMFMRenderer.emojiAltKey, at: range.location, effectiveRange: nil) as? String { replacements.append((range, name)) }
        }
        for (range, name) in replacements.reversed() { copy.replaceCharacters(in: range, with: name) }
        return copy.string
    }
}

final class NativeMFMTextView: UITextView {
    private var emojiViews: [Int: NativeEmojiImageView] = [:]
    init() {
        // Use a single layout engine for glyph positions, selection and copy.
        let storage = NSTextStorage(), manager = NSLayoutManager()
        let container = NSTextContainer(size: .zero)
        container.widthTracksTextView = true
        storage.addLayoutManager(manager); manager.addTextContainer(container)
        super.init(frame: .zero, textContainer: container)
    }
    required init?(coder: NSCoder) { super.init(coder: coder) }
    override var attributedText: NSAttributedString! {
        didSet {
            if attributedText == nil || attributedText.length == 0 {
                for view in emojiViews.values { view.load(nil); view.removeFromSuperview() }
                emojiViews = [:]
            }
            setNeedsLayout()
        }
    }
    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.width > 0 else { return }
        layoutManager.ensureLayout(for: textContainer)
        var active = Set<Int>()
        textStorage.enumerateAttribute(.attachment, in: NSRange(location: 0, length: textStorage.length)) { value, range, _ in
            guard active.count < 64, let attachment = value as? NativeEmojiAttachment, attachment.isAnimated else { return }
            let glyph = layoutManager.glyphIndexForCharacter(at: range.location)
            guard glyph < layoutManager.numberOfGlyphs else { return }
            let line = layoutManager.lineFragmentRect(forGlyphAt: glyph, effectiveRange: nil)
            // TextKit already includes the attachment's descender offset
            // in its glyph location.
            let baseline = layoutManager.location(forGlyphAt: glyph)
            let box = attachment.bounds
            let frame = CGRect(x: textContainerInset.left + line.minX + baseline.x + box.minX,
                               y: textContainerInset.top + line.minY + baseline.y - box.height,
                               width: box.width, height: box.height)
            guard frame.width > 0, frame.height > 0 else { return }
            active.insert(range.location)
            let player = emojiViews[range.location] ?? NativeEmojiImageView(frame: frame)
            player.frame = frame; player.load(attachment.emojiData)
            if player.superview == nil { addSubview(player) }
            emojiViews[range.location] = player
        }
        for key in Array(emojiViews.keys) where !active.contains(key) {
            emojiViews[key]?.load(nil); emojiViews[key]?.removeFromSuperview(); emojiViews[key] = nil
        }
    }

    override func copy(_ sender: Any?) {
        guard selectedRange.length > 0, NSMaxRange(selectedRange) <= textStorage.length else { return }
        UIPasteboard.general.string = NativeMFMCopy.text(textStorage.attributedSubstring(from: selectedRange))
    }
}
