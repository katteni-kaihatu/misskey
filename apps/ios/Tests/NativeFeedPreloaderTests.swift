// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import XCTest
@testable import GridSpace

@MainActor
final class NativeFeedPreloaderTests: XCTestCase {
    private let tabs: [ClientFeedTab] = [.timeline(.home), .timeline(.local), .timeline(.global),
        .channel(id: "music", name: "Music"), .peerChannel(origin: "https://peer.example/", id: "music", name: "Peer")]

    func testOnlyImmediateNeighborsLoadAndSelectionReusesTheFirstPage() async {
        let api = PreloadAPI(), loader = NativeFeedPreloader()
        loader.prepare(tabs: tabs, selected: "global", api: api) { _ in false }
        loader.prepare(tabs: tabs, selected: "global", api: api) { _ in false }
        for _ in 0..<100 {
            if await api.calls.count >= 2 { break }
            try? await Task.sleep(for: .milliseconds(10))
        }
        let beforeSelection = await api.calls
        XCTAssertEqual(beforeSelection.sorted(), ["channel:music", "local"])
        let local = NativeTimelineModel(), channel = NativeTimelineModel()
        await local.load(feed: tabs[1], reset: true, api: api, preloader: loader, accepts: { true })
        await channel.load(feed: tabs[3], reset: true, api: api, preloader: loader, accepts: { true })
        XCTAssertEqual(local.notes.first?.id, "local")
        XCTAssertEqual(channel.notes.first?.id, "music")
        let calls = await api.calls
        XCTAssertEqual(calls.sorted(), ["channel:music", "local"])
        await channel.load(feed: tabs[3], reset: true, api: api, accepts: { true })
        let refreshed = await api.calls
        XCTAssertEqual(refreshed.count, 3)
    }

    func testReorderingAndSessionInvalidationDiscardSpeculativePages() async {
        let api = PreloadAPI(), loader = NativeFeedPreloader()
        loader.prepare(tabs: tabs, selected: "local", api: api) { _ in false }
        loader.prepare(tabs: tabs, selected: "channel:music", api: api) { _ in false }
        let removed = await loader.take("home")
        XCTAssertNil(removed)
        loader.clear()
        for tab in tabs {
            let stale = await loader.take(tab.id)
            XCTAssertNil(stale)
        }
    }

    func testRetainedFeedIsSkippedAndPeerCursorRemainsSeparateFromLocalID() async {
        let api = PreloadAPI(), loader = NativeFeedPreloader()
        loader.prepare(tabs: tabs, selected: "channel:music", api: api) { $0 == "global" }
        let model = NativePeerChannelModel()
        await model.load(id: "music", origin: "https://peer.example", reset: true, api: api, preloader: loader, accepts: { true })
        XCTAssertEqual(model.cursor, "opaque")
        let calls = await api.calls
        XCTAssertEqual(calls, ["peer:music"])
    }

    func testExpiredPeerAuthorizationForcesAnOrdinaryReadOnSelection() async {
        let api = PreloadAPI(lease: 0), loader = NativeFeedPreloader()
        loader.prepare(tabs: tabs, selected: "channel:music", api: api) { $0 == "global" }
        let model = NativePeerChannelModel()
        await model.load(id: "music", origin: "https://peer.example", reset: true, api: api, preloader: loader, accepts: { true })
        let calls = await api.calls
        XCTAssertEqual(calls, ["peer:music", "peer:music"])
    }
}

private actor PreloadAPI: NativeTimelineAPI, NativePeerChannelAPI {
    var calls: [String] = []
    let lease: Int
    init(lease: Int = 60000) { self.lease = lease }

    func timeline(_ kind: ClientTimeline, until: String?) throws -> [ClientNote] {
        calls.append(kind.rawValue)
        return try notes(kind.rawValue)
    }
    func channelTimeline(_ id: String, until: String?) throws -> [ClientNote] {
        calls.append("channel:" + id)
        return try notes(id)
    }
    private func notes(_ id: String) throws -> [ClientNote] {
        let json = #"[{"id":"\#(id)","createdAt":"2026-11-16T00:00:00Z","visibility":"public","user":{"id":"user","username":"test"}}]"#
        return try JSONDecoder().decode([ClientNote].self, from: Data(json.utf8))
    }
    func peerChannelNotes(_ id: String, expectedOrigin: String, cursor: String?, validating: [String]?) throws -> ClientPeerChannelNotePage {
        calls.append("peer:" + id)
        let json = #"{"notes":[],"cursor":"opaque","observedAt":"2026-11-16T00:00:00Z","validForMs":\#(lease)}"#
        return try JSONDecoder().decode(ClientPeerChannelNotePage.self, from: Data(json.utf8))
    }
}
