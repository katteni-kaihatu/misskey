// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI

struct NativeFeedStore {
    let defaults: UserDefaults
    init(defaults: UserDefaults = .standard) { self.defaults = defaults }
    @MainActor static func current() -> Self {
        if AppSession.isTesting {
            let scope = ProcessInfo.processInfo.environment["GRIDSPACE_FEED_TEST_STORE"] ?? "unit"
            return Self(defaults: UserDefaults(suiteName: "GridSpaceFeedTests." + scope)!)
        }
        return Self()
    }
    private func key(origin: ServerOrigin, account: String?) -> String {
        let scope = try! JSONEncoder().encode([origin.url.absoluteString, account] as [String?])
        return "gridspace.feedTabs.v1." + scope.base64EncodedString()
    }
    func read(origin: ServerOrigin, account: String?) -> [ClientFeedTab] {
        guard let data = defaults.data(forKey: key(origin: origin, account: account)), data.count < 64 * 1024,
              let tabs = try? JSONDecoder().decode([ClientFeedTab].self, from: data) else { return ClientFeedTab.defaults(signedIn: account != nil) }
        return ClientFeedTab.normalized(tabs)
    }
    func write(_ tabs: [ClientFeedTab], origin: ServerOrigin, account: String?) {
        guard let data = try? JSONEncoder().encode(ClientFeedTab.normalized(tabs)) else { return }
        defaults.set(data, forKey: key(origin: origin, account: account))
    }
}

@MainActor
final class NativeFeedPreferences: ObservableObject {
    @Published private(set) var tabs = ClientFeedTab.defaults(signedIn: false)
    private let store: NativeFeedStore
    private var scope: (ServerOrigin, String?)?
    init(store: NativeFeedStore) { self.store = store }
    func activate(origin: ServerOrigin, account: String?) {
        if let scope, scope.0 == origin, scope.1 == account { return }
        scope = (origin, account); tabs = store.read(origin: origin, account: account)
        #if DEBUG
        if NativeTimelineFixture.enabled, ProcessInfo.processInfo.arguments.contains("--native-many-feed-tabs") {
            tabs = NativeTimelineFixture.manyTabs
        } else if NativeComposerFixture.enabled, account != nil,
                  ProcessInfo.processInfo.arguments.contains("--native-saved-peer-tab") {
            // The composer reads saved destinations directly from the isolated test store.
            replace([.timeline(.home), .timeline(.local),
                     .peerChannel(origin: "https://peer.ios.test/", id: "collision1", name: "Synthetic peer music")])
        }
        #endif
    }
    func replace(_ value: [ClientFeedTab]) {
        guard let scope else { return }
        tabs = ClientFeedTab.normalized(value)
        store.write(tabs, origin: scope.0, account: scope.1)
    }
    @discardableResult func add(_ tab: ClientFeedTab) -> Bool {
        guard scope != nil, tabs.count < 20, ClientFeedTab.normalized([tab]).first?.id == tab.id, !tabs.contains(where: { $0.id == tab.id }) else { return false }
        replace(tabs + [tab]); return true
    }
    func toggleChannel(_ tab: ClientFeedTab) -> Bool {
        guard tab.isChannel, scope != nil else { return false }
        if tabs.contains(where: { $0.id == tab.id }) {
            replace(tabs.filter { $0.id != tab.id })
            return true
        }
        return add(tab)
    }
    func moveChannel(_ id: String, to target: String) {
        let updated = tabs.movingChannel(id, to: target)
        if updated != tabs { replace(updated) }
    }
    func visible(signedIn: Bool) -> [ClientFeedTab] {
        let values = tabs.filter { signedIn || $0 != .timeline(.home) }
        return values.isEmpty ? [.timeline(.local)] : values
    }
}

extension Array where Element == ClientFeedTab {
    /// The destination is a slot in the original ordering, in either direction.
    func movingChannel(_ id: String, to target: String) -> Self {
        guard id != target, let from = firstIndex(where: { $0.id == id }), self[from].isChannel,
              let to = firstIndex(where: { $0.id == target }) else { return self }
        var result = self
        result.insert(result.remove(at: from), at: to)
        return result
    }
}

extension ClientFeedTab {
    var isChannel: Bool {
        switch self {
        case .channel, .peerChannel: true
        case .timeline: false
        }
    }
}

struct NativeChannelStar: View {
    let tab: ClientFeedTab
    @ObservedObject var preferences: NativeFeedPreferences
    let session: NativeClientSession

    var body: some View {
        let saved = preferences.tabs.contains { $0.id == tab.id }
        Button {
            preferences.activate(origin: session.origin, account: session.accountID)
            if !preferences.toggleChannel(tab) {
                session.message = "タブは20個までです。ほかのチャンネルの星を外すと追加できます。"
            }
        } label: {
            Image(systemName: saved ? "star.fill" : "star")
                .font(.body.weight(.medium))
                .foregroundStyle(saved ? Color.orange : Color.secondary)
                .frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(session.signedIn && session.accountID == nil)
        .accessibilityLabel(tab.title + (saved ? "をタブから外す" : "をタブに追加"))
        .accessibilityAddTraits(saved ? .isSelected : [])
        .accessibilityIdentifier("native-channel-star:" + tab.id)
    }
}
