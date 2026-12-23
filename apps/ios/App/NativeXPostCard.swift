// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI

struct NativeXPostPreviews: View {
    let links: [NativeXPostLink]
    let origin: ServerOrigin
    let store: NativeLinkPreviewStore
    let open: (URL) -> Void
    @State private var width: CGFloat = 0
    @Namespace private var viewport

    var body: some View {
        if links.count == 1, let link = links.first {
            NativeXPostCard(link: link, origin: origin, store: store, open: open).id(link)
        } else {
            Group {
                if #available(iOS 17, *) {
                    ScrollView(.horizontal, showsIndicators: false) {
                        strip.scrollTargetLayout()
                    }.scrollTargetBehavior(.viewAligned)
                } else {
                    ScrollView(.horizontal, showsIndicators: false) { strip }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .coordinateSpace(name: viewport)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .accessibilityIdentifier("native-x-strip")
        }
    }

    // Use the intrinsic height of the tallest loaded card, including after
    // expanding text. Measure inside the note so quoted posts fit as well.
    private var strip: some View {
        HStack(alignment: .top, spacing: 0) {
            ForEach(links) { link in
                NativeXPostCard(link: link, origin: origin, store: store, open: open,
                                viewport: viewport, viewportWidth: width)
            }
        }.padding(.vertical, 1)
    }
}

private struct NativeXPostCard: View {
    let link: NativeXPostLink
    let origin: ServerOrigin
    let store: NativeLinkPreviewStore
    let open: (URL) -> Void
    var viewport: Namespace.ID?
    var viewportWidth: CGFloat = 0
    private enum Position { case visible, nearby, distant }
    @State private var position = Position.distant
    @State private var unavailable = false
    @State private var post: NativeXPost?
    @State private var photo: NativeXPost.Media?
    @State private var expanded = false
    private var cardWidth: CGFloat? {
        guard viewport != nil else { return nil }
        return unavailable ? 0 : max(1, min(380, viewportWidth * 0.88))
    }
    private var shouldLoad: Bool { viewport == nil || position != .distant }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let post {
                content(post)
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color(uiColor: .secondarySystemGroupedBackground).opacity(0.5), in: RoundedRectangle(cornerRadius: 15))
                    .overlay(RoundedRectangle(cornerRadius: 15).stroke(.quaternary))
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("native-x-card:" + link.id)
            } else if viewport != nil && !unavailable {
                Color.clear.frame(height: 90).overlay {
                    if shouldLoad { ProgressView() }
                }
            }
        }
        .frame(width: cardWidth)
        .padding(.trailing, viewport == nil || unavailable ? 0 : 10)
        .fixedSize(horizontal: false, vertical: true)
        .onGeometryChange(for: Position.self) { proxy in
            guard let viewport, viewportWidth > 0 else { return .distant }
            let frame = proxy.frame(in: .named(viewport))
            if frame.midX >= 0 && frame.midX <= viewportWidth { return .visible }
            if frame.maxX > -viewportWidth && frame.minX < 2 * viewportWidth { return .nearby }
            return .distant
        } action: { value in
            position = value
        }
        .task(id: shouldLoad) {
            guard shouldLoad, post == nil, !unavailable else { return }
            let result = await store.post(link, origin: origin)
            guard !Task.isCancelled else { return }
            post = result
            unavailable = result == nil
        }
        .onDisappear { photo = nil }
        .sheet(item: $photo) { attachment in
            NavigationStack {
                NativeRemoteImage(url: attachment.image, fill: false)
                    .accessibilityLabel(attachment.alt.isEmpty ? "Xの画像" : attachment.alt)
                    .navigationTitle("Xの画像").navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) { Button("閉じる") { photo = nil } }
                    }
                    .safeAreaInset(edge: .bottom) {
                        if !attachment.alt.isEmpty {
                            ScrollView { Text(verbatim: attachment.alt).font(.footnote).textSelection(.enabled).padding() }
                                .frame(maxHeight: 120)
                        }
                    }
            }
        }
    }

    @ViewBuilder private func content(_ post: NativeXPost) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(spacing: 9) {
                Button { open(post.profile) } label: {
                    HStack(spacing: 9) {
                        NativeRemoteImage(url: post.avatar, fill: true, placeholder: "person.fill")
                            .frame(width: 36, height: 36).clipShape(Circle()).accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(verbatim: post.name).font(.subheadline.weight(.semibold))
                            Text(verbatim: "@" + post.handle).font(.caption).foregroundStyle(.secondary)
                        }.lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
                Button { open(post.url) } label: {
                    Text("𝕏").font(.title2.weight(.medium))
                }.accessibilityLabel("Xで投稿を開く")
            }
            if let text = post.text, !text.isEmpty {
                let fold = text.count > 200 || text.filter({ $0 == "\n" }).count >= 10
                Text(verbatim: text).font(.subheadline).lineSpacing(2)
                    .lineLimit(fold && !expanded ? 10 : nil)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
                if fold {
                    Button(expanded ? "折りたたむ" : "続きを読む") { expanded.toggle() }
                        .font(.caption).foregroundStyle(ClientStyle.accent)
                }
            }
            if !post.sensitive && !post.media.isEmpty {
                mediaGrid(post)
            }
            HStack {
                Button { open(post.url) } label: {
                    HStack(spacing: 4) {
                        if let date = post.date {
                            Text(date, format: .dateTime.year().month().day().hour().minute())
                        } else { Text("Xで開く") }
                        Image(systemName: "arrow.up.right")
                    }
                }
                Spacer(minLength: 0)
                if post.sensitive {
                    Label("センシティブ", systemImage: "eye.slash")
                }
            }.font(.caption).foregroundStyle(.secondary)
        }
    }

    private func mediaGrid(_ post: NativeXPost) -> some View {
        Color.clear.aspectRatio(16 / 9, contentMode: .fit)
            .overlay {
                HStack(spacing: 2) {
                    if post.media.count == 3 {
                        tile(post.media[0])
                        VStack(spacing: 2) { ForEach(post.media.dropFirst()) { tile($0) } }
                    } else if post.media.count == 4 {
                        VStack(spacing: 2) { tile(post.media[0]); tile(post.media[2]) }
                        VStack(spacing: 2) { tile(post.media[1]); tile(post.media[3]) }
                    } else {
                        ForEach(post.media) { tile($0) }
                    }
                }
            }.clipShape(RoundedRectangle(cornerRadius: 10))
    }

    @ViewBuilder private func tile(_ item: NativeXPost.Media) -> some View {
        let id = "native-x-media:\(link.id):\(item.id)"
        if let url = item.video {
            NativeInlineVideo(source: .remote(url), label: item.alt.isEmpty ? "Xの動画" : item.alt,
                              poster: item.image, identifier: id, duration: item.duration) {
                open(post?.url ?? link.url)
            }.id(url)
        } else {
            Button { photo = item } label: {
                GeometryReader { bounds in
                    NativeRemoteImage(url: item.image, fill: true, pixelLimit: 900)
                        .frame(width: bounds.size.width, height: bounds.size.height).clipped()
                        .contentShape(Rectangle())
                }
            }
            .accessibilityLabel(item.alt.isEmpty ? "画像を拡大" : "画像を拡大、" + item.alt)
            .accessibilityIdentifier(id)
        }
    }
}
