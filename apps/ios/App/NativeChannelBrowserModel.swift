// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI

protocol NativeChannelAPI: Sendable {
    func channels(query: String, until: String?) async throws -> [ClientChannel]
    func peerChannels(query: String, before: String?) async throws -> ClientPeerChannelPage
}
extension NativeChannelAPI {
    func peerChannels(query: String, before: String?) async throws -> ClientPeerChannelPage { throw ClientAPIError.notAuthenticated }
}

@MainActor
final class NativeChannelBrowserModel: ObservableObject {
    @Published private(set) var channels: [ClientChannel] = []
    @Published private(set) var loading = false
    @Published private(set) var error: String?
    @Published private(set) var hasMore = false
    private var requestID = UUID()
    private var cursor: String?
    @Published private(set) var peerChannels: [ClientPeerChannelChoice] = []
    @Published private(set) var peerLoading = false
    @Published private(set) var peerError: String?
    @Published private(set) var peerNeedsLogin = false
    @Published private(set) var peerHasMore = false
    private var peerCursor: String?
    private var peerOrigin: String?
    private var peerRequestID = UUID()
    private var searchID = UUID()
    private var loadedAt: ContinuousClock.Instant?
    var recentlyLoaded: Bool {
        guard let loadedAt, error == nil, peerError == nil else { return false }
        return loadedAt.duration(to: .now) < .seconds(60)
    }
    private func clearPeer() { peerRequestID = UUID(); peerChannels = []; peerCursor = nil; peerOrigin = nil; peerLoading = false; peerError = nil; peerHasMore = false; peerNeedsLogin = false }
    func clear() { loadedAt = nil; searchID = UUID(); clearPeer(); requestID = UUID(); channels = []; cursor = nil; loading = false; error = nil; hasMore = false }
    func load(query: String, reset: Bool, includePeer: Bool = false, api: any NativeChannelAPI, accepts: () -> Bool) async {
        guard accepts(), !Task.isCancelled else { return }
        if reset { loadedAt = nil; searchID = UUID(); clearPeer() }
        let search = searchID
        await loadLocal(query: query, reset: reset, api: api, accepts: accepts)
        guard search == searchID, accepts(), !Task.isCancelled else { return }
        if includePeer { await loadPeer(query: query, reset: reset, api: api, accepts: accepts) }
        if reset, query.isEmpty, search == searchID, accepts(), !Task.isCancelled { loadedAt = .now }
    }
    func loadPeer(query: String, reset: Bool, api: any NativeChannelAPI, accepts: () -> Bool) async {
        guard accepts(), !Task.isCancelled, !peerLoading, reset || (peerHasMore && peerError == nil) else { return }
        let request = UUID(); peerRequestID = request; peerLoading = true; peerError = nil
        defer { if request == peerRequestID { peerLoading = false } }
        do {
            let page = try await api.peerChannels(query: query, before: reset ? nil : peerCursor)
            guard request == peerRequestID, accepts(), !Task.isCancelled else { return }
            let origin = try ServerOrigin(page.origin).url.absoluteString
            guard reset || (origin == peerOrigin && (page.next == nil || page.next != peerCursor)) else { throw ClientAPIError.invalidResponse }
            let previous = reset ? [] : peerChannels
            var seen = Set(previous.map(\.id))
            peerChannels = previous + page.channels.map { ClientPeerChannelChoice(origin: origin, channel: $0) }.filter { seen.insert($0.id).inserted }
            peerCursor = page.next; peerHasMore = page.next != nil; peerOrigin = origin; peerNeedsLogin = false
        } catch {
            guard request == peerRequestID, accepts(), !Task.isCancelled else { return }
            peerChannels = []; peerCursor = nil; peerHasMore = false
            peerNeedsLogin = error as? ClientAPIError == .notAuthenticated
            if case ClientAPIError.rejected(let status, let code) = error { peerNeedsLogin = status == 401 || (status == 403 && code == "PERMISSION_DENIED") }
            peerError = peerNeedsLogin ? "れぞらぶのチャンネルを取得するには、連携先の読取権限でログインを更新してください。" : "連携先のチャンネルを取得できませんでした。"
        }
    }
    private func loadLocal(query: String, reset: Bool, api: any NativeChannelAPI, accepts: () -> Bool) async {
        guard accepts(), !Task.isCancelled, reset || (!loading && hasMore) else { return }
        let request = UUID(); requestID = request; loading = true; error = nil
        if reset { channels = []; cursor = nil; hasMore = false }
        defer { if requestID == request { loading = false } }
        do {
            let page = try await api.channels(query: query, until: cursor)
            guard requestID == request, accepts(), !Task.isCancelled else { return }
            let last = page.last?.id
            hasMore = page.count >= 30 && last != cursor
            cursor = last
            var seen = Set(channels.map(\.id))
            channels += page.filter { seen.insert($0.id).inserted }
        } catch {
            guard requestID == request, accepts(), !Task.isCancelled else { return }
            if error is CancellationError || (error as? URLError)?.code == .cancelled { return }
            self.error = NativeClientSession.explain(error)
        }
    }
}
