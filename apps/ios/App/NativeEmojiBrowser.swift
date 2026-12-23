// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI
import UIKit

/// Recents and the complete catalog share a scroll position and an artwork cache.
struct NativeEmojiBrowser: UIViewRepresentable {
    let items: [ClientCustomEmoji]
    let recents: [NativeEmojiChoice]
    let categories: [String]
    @Binding var category: String
    @Binding var showSensitive: Bool
    let cellSize: CGFloat
    let target: ClientNote?
    let roles: Set<String>
    let currents: [String]
    let enabled: Bool
    let ready: Bool
    let choose: (NativeEmojiChoice) -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var phase

    func makeUIView(context: Context) -> EmojiCollection { EmojiCollection(self) }
    func updateUIView(_ view: EmojiCollection, context: Context) {
        view.update(self, animate: phase == .active && !reduceMotion)
    }
    static func dismantleUIView(_ view: EmojiCollection, coordinator: ()) { view.stop() }
}

private struct EmojiHeader: View {
    let recent: Bool
    let categories: [String]
    @Binding var category: String
    @Binding var showSensitive: Bool

    var body: some View {
        HStack(spacing: 8) {
            Text(recent ? "最近" : "カスタム")
                .font(.subheadline.weight(.semibold)).accessibilityAddTraits(.isHeader)
                .fixedSize()
            Spacer(minLength: 0)
            if !recent {
                Picker("カテゴリ", selection: $category) {
                    Text("すべてのカテゴリ").tag("")
                    ForEach(categories, id: \.self) { Text($0).tag($0) }
                }.accessibilityIdentifier("native-emoji-category")
                Toggle(isOn: $showSensitive) { Image(systemName: "eye.slash").accessibilityLabel("センシティブな絵文字を表示") }
                    .toggleStyle(.button).accessibilityIdentifier("native-emoji-sensitive")
            }
        }.font(.subheadline).lineLimit(1).tint(ClientStyle.accent)
    }
}

private final class EmojiSectionView: UICollectionReusableView {
    func display<Content: View>(_ content: Content) {
        let configuration = UIHostingConfiguration { content }.margins(.horizontal, 16).margins(.vertical, 0)
        if let hosted = subviews.first as? UIContentView, hosted.supports(configuration) {
            hosted.configuration = configuration
        } else {
            subviews.forEach { $0.removeFromSuperview() }
            let hosted = configuration.makeContentView()
            hosted.frame = bounds
            hosted.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            addSubview(hosted)
        }
    }
}

@MainActor
private final class EmojiTile: UICollectionViewCell {
    private let icon = UIImageView()
    private let glyph = UILabel()
    private let check = UIImageView(image: UIImage(systemName: "checkmark.circle.fill"))
    private let lock = UIImageView(image: UIImage(systemName: "lock.fill"))
    private static let placeholder = UIImage(systemName: "face.smiling")
    private(set) var url: URL?
    private var frames: NativeEmojiFrames?
    private var poster: UIImage?
    private var frameTask: Task<Void, Never>?
    private var index = 0
    private var start: CFTimeInterval = 0

    override init(frame: CGRect) {
        super.init(frame: frame)
        icon.contentMode = .scaleAspectFit
        icon.tintColor = .tertiaryLabel
        check.tintColor = UIColor(ClientStyle.accent)
        lock.tintColor = .secondaryLabel
        for image in [icon, check, lock] { contentView.addSubview(image) }
        glyph.font = .systemFont(ofSize: 30)
        glyph.textAlignment = .center
        contentView.addSubview(glyph)
        contentView.sendSubviewToBack(glyph)
        isAccessibilityElement = true
    }
    required init?(coder: NSCoder) { fatalError() }
    override func layoutSubviews() {
        super.layoutSubviews()
        glyph.frame = bounds
        icon.frame = CGRect(x: bounds.midX - 16, y: bounds.midY - 16, width: 32, height: 32).integral
        check.frame = CGRect(x: bounds.width - 14, y: 0, width: 14, height: 14)
        lock.frame = CGRect(x: bounds.width - 12, y: bounds.height - 14, width: 11, height: 13)
    }
    override var isHighlighted: Bool { didSet { icon.alpha = isHighlighted ? 0.5 : 1 } }
    func configure(_ choice: NativeEmojiChoice, recent: Bool, browser: NativeEmojiBrowser, checked: Bool) {
        reset()
        let emoji = choice.custom
        url = emoji.flatMap { clientImageURL($0.url) }
        icon.isHidden = emoji == nil
        glyph.text = emoji == nil ? choice.value : nil
        var reason = browser.target.flatMap { emoji?.restriction(note: $0, roles: browser.roles) }
        if emoji == nil, browser.target?.acceptsOnlyLike == true, !ClientEmojiSearch.equivalent(choice.value, "❤") {
            reason = "このノートはいいねのみ受け付けます"
        }
        let enabled = browser.enabled && (checked || reason == nil)
        check.isHidden = !checked
        lock.isHidden = reason == nil
        contentView.alpha = enabled ? 1 : 0.45
        accessibilityIdentifier = (recent ? "native-emoji-recent:" : "native-emoji:") + (emoji?.name ?? choice.value)
        accessibilityLabel = choice.value + (reason.map { "、" + $0 } ?? "")
        accessibilityTraits = [.button]
        if checked { accessibilityTraits.insert(.selected) }
        if !enabled { accessibilityTraits.insert(.notEnabled) }
    }
    func reset() {
        frameTask?.cancel()
        frameTask = nil
        frames = nil
        url = nil
        poster = nil
        icon.image = Self.placeholder
        index = 0
    }
    override func prepareForReuse() { super.prepareForReuse(); reset() }
    func show(_ frames: NativeEmojiFrames, poster: UIImage) {
        self.poster = poster
        icon.image = poster
        self.frames = frames.frameCount > 1 ? frames : nil
        start = CACurrentMediaTime()
        index = 0
    }
    func freeze() {
        frameTask?.cancel()
        frameTask = nil
        if let poster { icon.image = poster }
        index = 0
    }
    func advance(_ now: CFTimeInterval) {
        guard let frames, frameTask == nil else { return }
        let next = frames.index(at: now - start)
        guard next != index else { return }
        if let image = frames.cachedImage(at: next) {
            icon.image = image
            index = next
        } else {
            frameTask = Task { [weak self] in
                let image = await frames.preparedImage(at: next)
                guard !Task.isCancelled, let self, self.frames === frames else { return }
                self.frameTask = nil
                if let image { self.icon.image = image; self.index = next }
            }
        }
    }
}

@MainActor
final class EmojiCollection: UICollectionView, UICollectionViewDataSource, UICollectionViewDelegateFlowLayout, UICollectionViewDataSourcePrefetching {
    private var browser: NativeEmojiBrowser
    private let flow = UICollectionViewFlowLayout()
    private var previousWidth: CGFloat = 0
    private var columns = 8
    private var selectedNames = Set<String>()
    private var category: String
    private var showSensitive: Bool
    private let cache = NSCache<NSURL, NativeEmojiFrames>()
    private var visible: [IndexPath: EmojiTile] = [:]
    private var waiting: [IndexPath: URL] = [:]
    private var ahead: [IndexPath: URL] = [:]
    private var loading: [URL: Task<Void, Never>] = [:]
    private var clock: Timer?
    private var lastScroll: CFTimeInterval = 0
    private var animate = false

    init(_ browser: NativeEmojiBrowser) {
        self.browser = browser
        category = browser.category
        showSensitive = browser.showSensitive
        selectedNames = Set(browser.currents.compactMap(ClientEmojiSearch.localName))
        super.init(frame: .zero, collectionViewLayout: flow)
        backgroundColor = .clear
        keyboardDismissMode = .interactive
        alwaysBounceVertical = true
        flow.minimumInteritemSpacing = 0
        flow.minimumLineSpacing = 0
        flow.sectionInset = UIEdgeInsets(top: 0, left: 6, bottom: 0, right: 6)
        cache.countLimit = 512
        cache.totalCostLimit = 8 * 1024 * 1024
        register(EmojiTile.self, forCellWithReuseIdentifier: "emoji")
        for kind in [UICollectionView.elementKindSectionHeader, UICollectionView.elementKindSectionFooter] {
            register(EmojiSectionView.self, forSupplementaryViewOfKind: kind, withReuseIdentifier: kind)
        }
        dataSource = self
        delegate = self
        prefetchDataSource = self
    }
    required init?(coder: NSCoder) { fatalError() }
    override func layoutSubviews() {
        if bounds.width != previousWidth {
            previousWidth = bounds.width
            let width = max(1, bounds.width - 12)
            let previousColumns = columns
            columns = max(1, Int(width / browser.cellSize))
            let scale = max(1, traitCollection.displayScale)
            flow.itemSize = CGSize(width: floor(width * scale / CGFloat(columns)) / scale, height: browser.cellSize)
            if previousColumns != columns { refreshCells() }
        }
        super.layoutSubviews()
    }
    func update(_ next: NativeEmojiBrowser, animate: Bool) {
        let changed = category != next.category || showSensitive != next.showSensitive
        let refresh = changed || browser.items != next.items || browser.recents != next.recents ||
            browser.target !== next.target || browser.roles != next.roles || browser.ready != next.ready ||
            browser.currents != next.currents || browser.enabled != next.enabled || browser.categories != next.categories
        category = next.category
        showSensitive = next.showSensitive
        selectedNames = Set(next.currents.compactMap(ClientEmojiSearch.localName))
        browser = next
        if self.animate != animate {
            self.animate = animate
            if !animate { visible.values.forEach { $0.freeze() } }
            updateClock()
        }
        if refresh {
            if changed { setContentOffset(.zero, animated: false) }
            refreshCells()
        }
    }
    private func refreshCells() {
        waiting.removeAll()
        ahead.removeAll()
        visible.removeAll()
        reloadData()
    }
    func stop() {
        clock?.invalidate()
        clock = nil
        for task in loading.values { task.cancel() }
        loading.removeAll()
        waiting.removeAll()
        ahead.removeAll()
        visible.values.forEach { $0.reset() }
        visible.removeAll()
    }
    func numberOfSections(in collectionView: UICollectionView) -> Int { 2 }
    func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int {
        section == 0 ? min(browser.recents.count, columns * 3) : browser.items.count
    }
    func collectionView(_ collectionView: UICollectionView, layout: UICollectionViewLayout, referenceSizeForHeaderInSection section: Int) -> CGSize {
        CGSize(width: bounds.width, height: section == 0 ? (browser.recents.isEmpty ? 0 : 26) : 44)
    }
    func collectionView(_ collectionView: UICollectionView, layout: UICollectionViewLayout, referenceSizeForFooterInSection section: Int) -> CGSize {
        CGSize(width: bounds.width, height: section == 1 && browser.ready ? 68 : 0)
    }
    func collectionView(_ collectionView: UICollectionView, viewForSupplementaryElementOfKind kind: String, at path: IndexPath) -> UICollectionReusableView {
        let view = dequeueReusableSupplementaryView(ofKind: kind, withReuseIdentifier: kind, for: path) as! EmojiSectionView
        if kind == UICollectionView.elementKindSectionHeader {
            view.display(EmojiHeader(recent: path.section == 0, categories: browser.categories, category: browser.$category, showSensitive: browser.$showSensitive))
        } else {
            let caption = browser.items.isEmpty ? "該当する絵文字はありません" : "鍵付きの絵文字はこのノートへの利用を確認できません。アニメーションは「視差効果を減らす」設定に従います。"
            view.display(Text(caption).font(.caption).foregroundStyle(.secondary))
        }
        return view
    }
    private func choice(at path: IndexPath) -> NativeEmojiChoice {
        if path.section == 0 { return browser.recents[path.item] }
        let emoji = browser.items[path.item]
        return NativeEmojiChoice(value: emoji.shortcode, custom: emoji)
    }
    func collectionView(_ collectionView: UICollectionView, cellForItemAt indexPath: IndexPath) -> UICollectionViewCell {
        let cell = dequeueReusableCell(withReuseIdentifier: "emoji", for: indexPath) as! EmojiTile
        let item = choice(at: indexPath)
        let checked = item.custom.map { selectedNames.contains($0.name) } ??
            browser.currents.contains { ClientEmojiSearch.equivalent($0, item.value) }
        cell.configure(item, recent: indexPath.section == 0, browser: browser, checked: checked)
        return cell
    }
    func collectionView(_ collectionView: UICollectionView, shouldSelectItemAt indexPath: IndexPath) -> Bool {
        guard let cell = visible[indexPath] else { return false }
        return !cell.accessibilityTraits.contains(.notEnabled)
    }
    func collectionView(_ collectionView: UICollectionView, didSelectItemAt indexPath: IndexPath) {
        deselectItem(at: indexPath, animated: false)
        guard indexPath.item < self.collectionView(self, numberOfItemsInSection: indexPath.section) else { return }
        browser.choose(choice(at: indexPath))
    }
    func collectionView(_ collectionView: UICollectionView, willDisplay cell: UICollectionViewCell, forItemAt path: IndexPath) {
        guard let tile = cell as? EmojiTile else { return }
        visible[path] = tile
        guard let url = tile.url else { return }
        ahead[path] = nil
        if let frames = cache.object(forKey: url as NSURL), let image = frames.cachedImage(at: 0) {
            tile.show(frames, poster: image)
        } else {
            waiting[path] = url
            pump()
        }
    }
    func collectionView(_ collectionView: UICollectionView, didEndDisplaying cell: UICollectionViewCell, forItemAt path: IndexPath) {
        guard visible[path] === cell else { return }
        visible[path]?.freeze()
        visible[path] = nil
        waiting[path] = nil
    }
    func collectionView(_ collectionView: UICollectionView, prefetchItemsAt paths: [IndexPath]) {
        for path in paths where path.section == 1 && browser.items.indices.contains(path.item) && visible[path] == nil {
            guard let url = clientImageURL(browser.items[path.item].url),
                  cache.object(forKey: url as NSURL)?.cachedImage(at: 0) == nil else { continue }
            ahead[path] = url
        }
        pump()
    }
    func collectionView(_ collectionView: UICollectionView, cancelPrefetchingForItemsAt paths: [IndexPath]) {
        for path in paths { ahead[path] = nil }
    }

    // Bound the number of outstanding transfers and decodes. A fast flick
    // discards queued rows instead of flooding the transport with stale work.
    private func pump() {
        while loading.count < 6 {
            guard let (path, url) = waiting.first ?? ahead.first else { return }
            waiting[path] = nil
            ahead[path] = nil
            guard loading[url] == nil else { continue }
            let cached = cache.object(forKey: url as NSURL)
            if let cached, let image = cached.cachedImage(at: 0) {
                if let tile = visible[path], tile.url == url { tile.show(cached, poster: image) }
                continue
            }
            loading[url] = Task { [weak self] in
                let data = cached == nil ? try? await NativeAssetCache.shared.data(for: url) : nil
                guard !Task.isCancelled else { return }
                var frames = cached
                if let data {
                    frames = await Task.detached(priority: .userInitiated) { NativeEmojiFrames(data) }.value
                }
                let image = await frames?.preparedImage(at: 0)
                guard !Task.isCancelled, let self else { return }
                self.loading[url] = nil
                if let frames, let image {
                    if let data { self.cache.setObject(frames, forKey: url as NSURL, cost: data.count + 1024) }
                    for tile in self.visible.values where tile.url == url { tile.show(frames, poster: image) }
                }
                self.pump()
            }
        }
    }
    func scrollViewDidScroll(_ scrollView: UIScrollView) { lastScroll = CACurrentMediaTime() }
    private func updateClock() {
        clock?.invalidate()
        clock = nil
        guard animate else { return }
        // One clock for the entire picker, paused during tracking and inertia.
        clock = Timer.scheduledTimer(withTimeInterval: 1.0 / 30, repeats: true) { [weak self] timer in
            guard let self else { timer.invalidate(); return }
            MainActor.assumeIsolated {
                let now = CACurrentMediaTime()
                guard self.window != nil, !self.isDragging, !self.isDecelerating, now - self.lastScroll > 0.12 else { return }
                for tile in self.visible.values { tile.advance(now) }
            }
        }
    }
}
