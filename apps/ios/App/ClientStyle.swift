// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import SwiftUI
import UniformTypeIdentifiers
import GridSpaceCore

enum ClientStyle {
    static let accent = Color(red: 0.11, green: 0.61, blue: 0.94)
}

struct ClientFeedTabs: View {
    @Binding var selection: String
    let tabs: [ClientFeedTab]
    let reselect: () -> Void
    let showList: () -> Void
    let move: (String, String) -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.layoutDirection) private var direction
    @State private var source: String?
    @State private var target: String?

    private var displayed: [ClientFeedTab] {
        guard let source, let target else { return tabs }
        return tabs.movingChannel(source, to: target)
    }

    var body: some View {
        GeometryReader { geometry in
            let width = max(90, (geometry.size.width - 44) / CGFloat(min(3, max(1, tabs.count))))
            HStack(spacing: 0) {
                ScrollViewReader { proxy in
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 0) {
                            ForEach(displayed) { tab in
                                tabButton(tab, width: width).id(tab.id)
                            }
                        }
                        .frame(height: 52)
                        .contentShape(Rectangle())
                        .animation(reduceMotion ? nil : .easeInOut(duration: 0.16), value: target)
                        .onDrop(of: [ChannelTabDrop.type], delegate: ChannelTabDrop(
                            tabs: tabs, width: width, rtl: direction == .rightToLeft,
                            source: $source, target: $target, move: move))
                    }
                    .modifier(FeedTabScrollEdges())
                    .onChange(of: selection) { value in
                        withAnimation(.easeInOut(duration: 0.22)) { proxy.scrollTo(value, anchor: .center) }
                    }
                    .onChange(of: tabs) { _ in source = nil; target = nil }
                    .onDisappear { source = nil; target = nil }
                }
                Button(action: showList) {
                    Image(systemName: "list.bullet").frame(width: 44, height: 50).contentShape(Rectangle())
                }
                .buttonStyle(.plain).accessibilityLabel("チャンネル一覧を開く").accessibilityIdentifier("native-feed-list-open")
            }
        }.frame(height: 52).background(.bar).overlay(alignment: .bottom) { Divider() }
        .contentShape(Rectangle())
        .simultaneousGesture(DragGesture(minimumDistance: 14).onEnded { drag in
            let delta = drag.translation
            guard target == nil, delta.height > 30, delta.height > abs(delta.width) * 1.3 else { return }
            showList()
        })
    }

    @ViewBuilder private func tabButton(_ tab: ClientFeedTab, width: CGFloat) -> some View {
        let selected = selection == tab.id
        let button = Button {
            if selected { reselect() }
            else { withAnimation(.easeInOut(duration: 0.22)) { selection = tab.id } }
        } label: {
            VStack(spacing: 13) {
                Text(tab.title).lineLimit(1)
                    .font(.subheadline.weight(selected ? .bold : .medium))
                    .foregroundStyle(selected ? .primary : .secondary)
                Capsule().fill(selected ? ClientStyle.accent : .clear).frame(width: 42, height: 4)
            }
            .frame(width: width).padding(.top, 14).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityAction(named: "タブ一覧を開く", showList)
        .accessibilityIdentifier("native-feed-tab:" + tab.id)

        if tab.isChannel, let index = tabs.firstIndex(where: { $0.id == tab.id }) {
            button
                .onDrag {
                    source = tab.id
                    let item = NSItemProvider()
                    // The drag is local to the app. Never export channel names or IDs.
                    item.registerDataRepresentation(forTypeIdentifier: ChannelTabDrop.type.identifier,
                                                    visibility: .ownProcess) { complete in
                        complete(Data(), nil)
                        return nil
                    }
                    return item
                } preview: {
                    Label(tab.title, systemImage: "star.fill").lineLimit(1)
                        .font(.subheadline.weight(.semibold)).padding(12)
                        .background(.regularMaterial, in: Capsule())
                }
                .accessibilityActions {
                    if index > 0 { Button("前に移動") { move(tab.id, tabs[index - 1].id) } }
                    if index + 1 < tabs.count { Button("後ろに移動") { move(tab.id, tabs[index + 1].id) } }
                }
        } else {
            button
        }
    }
}

/// The horizontal scroller ends before the list button. Let the full-width
/// bar draw the header instead of shading just the scrollable portion.
private struct FeedTabScrollEdges: ViewModifier {
    @ViewBuilder func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.scrollEdgeEffectHidden(true, for: .top)
        } else {
            content
        }
    }
}

/// Preview the new order only in the strip. The pager and saved order change once on release.
private struct ChannelTabDrop: DropDelegate {
    static let type = UTType(exportedAs: "dev.gridspace.ios.channel-tab")
    let tabs: [ClientFeedTab]
    let width: CGFloat
    let rtl: Bool
    @Binding var source: String?
    @Binding var target: String?
    let move: (String, String) -> Void

    private func destination(_ info: DropInfo) -> String {
        let slot = min(tabs.count - 1, max(0, Int(info.location.x / width)))
        return tabs[rtl ? tabs.count - 1 - slot : slot].id
    }

    func dropUpdated(info: DropInfo) -> DropProposal? {
        guard source != nil else { return DropProposal(operation: .cancel) }
        let next = destination(info)
        if target != next { target = next }
        return DropProposal(operation: .move)
    }

    func dropExited(info: DropInfo) { target = nil }

    func performDrop(info: DropInfo) -> Bool {
        guard let source else { return false }
        let destination = destination(info)
        target = nil
        self.source = nil
        move(source, destination)
        return true
    }
}
