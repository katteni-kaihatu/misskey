// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import Foundation

/// Only the first page is speculative. Opening a tab takes ownership of its
/// request, including a request still in flight. No off-screen subscriptions.
@MainActor
final class NativeFeedPreloader {
    enum Head: Sendable {
        case timeline([ClientNote])
        case peer(ClientPeerChannelNotePage)
    }

    private struct Entry {
        let read: Task<Head?, Never>
        let expiry: Task<Void, Never>
        let started: ContinuousClock.Instant
        let lifetime: Duration
    }
    private var entries: [String: Entry] = [:]
    func prepare(tabs: [ClientFeedTab], selected: String, api: any NativeTimelineAPI & NativePeerChannelAPI,
                 alreadyLoaded: (String) -> Bool) {
        guard let index = tabs.firstIndex(where: { $0.id == selected }) else { clear(); return }
        let neighbors = [index - 1, index + 1].compactMap { tabs.indices.contains($0) ? tabs[$0] : nil }
        for id in Array(entries.keys) where id != selected && !neighbors.contains(where: { $0.id == id }) {
            discard(id)
        }

        for feed in neighbors where entries[feed.id] == nil && !alreadyLoaded(feed.id) {
            let started = ContinuousClock.now
            let lifetime: Duration
            if case .peerChannel = feed { lifetime = .seconds(15) } else { lifetime = .seconds(60) }
            let read = Task<Head?, Never>(priority: .utility) {
                do {
                    try Task.checkCancellation()
                    switch feed {
                    case .timeline(let kind): return .timeline(try await api.timeline(kind, until: nil))
                    case .channel(let id, _): return .timeline(try await api.channelTimeline(id, until: nil))
                    case .peerChannel(let origin, let id, _):
                        return .peer(try await api.peerChannelNotes(id, expectedOrigin: origin, cursor: nil, validating: nil))
                    }
                } catch {
                    // A speculative failure must not sign out the user or replace a visible error.
                    return nil
                }
            }
            let expiry = Task { [weak self] in
                do { try await Task.sleep(for: lifetime) } catch { return }
                self?.discard(feed.id)
            }
            entries[feed.id] = Entry(read: read, expiry: expiry, started: started, lifetime: lifetime)
        }
    }

    func take(_ id: String) async -> Head? {
        guard let entry = entries.removeValue(forKey: id) else { return nil }
        entry.expiry.cancel()
        let page = await withTaskCancellationHandler {
            await entry.read.value
        } onCancel: { entry.read.cancel() }
        let age = entry.started.duration(to: .now)
        guard !Task.isCancelled, age < entry.lifetime else { return nil }
        if case .peer(let peer) = page, let validForMs = peer.validForMs, age >= .milliseconds(validForMs) {
            return nil
        }
        return page
    }

    private func discard(_ id: String) {
        guard let entry = entries.removeValue(forKey: id) else { return }
        entry.read.cancel()
        entry.expiry.cancel()
    }

    func clear() {
        for id in Array(entries.keys) { discard(id) }
    }
}
