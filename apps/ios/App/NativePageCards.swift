// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI

struct NativePageCards: View {
    let links: [NativePageLink]
    let origin: ServerOrigin
    let store: NativeLinkPreviewStore
    let open: (URL) -> Void
    @State private var pages: [URL: NativePagePreview] = [:]
    @State private var width: CGFloat = 0

    var body: some View {
        let visible = links.filter { $0.isVideo || pages[$0.id] != nil }
        VStack(spacing: 0) {
            if visible.count == 1, let link = visible.first {
                card(link).id(link)
            } else if visible.count > 1 {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(alignment: .top, spacing: 8) {
                        ForEach(visible) { link in
                            card(link).frame(width: min(380, max(1, width * 0.88)))
                        }
                    }
                }
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
                .accessibilityIdentifier("native-page-strip")
            }
        }
        .task(id: links) {
            await withTaskGroup(of: (URL, NativePagePreview?).self) { group in
                for link in links where !link.isVideo {
                    group.addTask { [store, origin] in (link.id, await store.page(link, origin: origin)) }
                }
                for await (id, page) in group {
                    guard !Task.isCancelled else { return }
                    pages[id] = page
                }
            }
        }
    }

    @ViewBuilder private func card(_ link: NativePageLink) -> some View {
        if link.isVideo {
            NativeInlineVideo(source: .remote(link.url), label: link.url.lastPathComponent) { open(link.url) }
                .frame(height: 190)
        } else if let page = pages[link.id] {
            Button { open(link.url) } label: {
                HStack(spacing: 12) {
                    if let url = page.thumbnail {
                        NativeRemoteImage(url: url, fill: true, pixelLimit: 300)
                            .frame(width: 86, height: 98).clipped()
                    }
                    VStack(alignment: .leading, spacing: 5) {
                        if let title = page.title {
                            Text(verbatim: title).font(.subheadline.weight(.semibold)).lineLimit(2)
                        }
                        if let description = page.description, description != page.title {
                            Text(verbatim: description).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                        }
                        HStack(spacing: 4) {
                            if let icon = page.icon {
                                NativeRemoteImage(url: icon, fill: false, placeholder: "globe", pixelLimit: 48)
                                    .frame(width: 14, height: 14).clipped()
                            }
                            Text(verbatim: page.site ?? link.url.host ?? "").lineLimit(1)
                            Image(systemName: "arrow.up.right")
                        }.font(.caption2).foregroundStyle(.secondary)
                    }
                    .padding(.vertical, 9).padding(.trailing, 10)
                    .padding(.leading, page.thumbnail == nil ? 12 : 0)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .background(Color(uiColor: .secondarySystemGroupedBackground).opacity(0.55))
                .clipShape(RoundedRectangle(cornerRadius: 12))
                .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(.quaternary))
                .contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityIdentifier("native-page-card")
        }
    }
}
