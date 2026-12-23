// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import XCTest
@testable import GridSpace

@MainActor
final class NativeXPostTests: XCTestCase {
    private let canonical = "https://x.com/demo/status/42"
    private let origin = try! ServerOrigin("https://synthetic.example")

    func testSupportedStatusLinksAndPreviewRequest() throws {
        let id = "98765432109876543210"
        for path in ["mobile.twitter.com/i/web/status/", "www.x.com/a_1/statuses/", "twitter.com/i/status/"] {
            let link = try XCTUnwrap(NativeXPostLink("http://" + path + id + "/video/1?s=20#fragment"))
            XCTAssertEqual(link.id, id)
            let request = link.request(on: origin)
            XCTAssertTrue(origin.contains(request))
            XCTAssertEqual(request.path, "/url")
            XCTAssertEqual(URLComponents(url: request, resolvingAgainstBaseURL: false)?.queryItems, [
                .init(name: "url", value: "https://" + path + id + "/video/1"),
                .init(name: "lang", value: "ja-JP"), .init(name: "xpost", value: "2")
            ])
        }
        for host in ["x.com.fake.test", "x.com:8080", "example@twitter.com", "other.example", "x.com@other.example"] {
            XCTAssertNil(NativeXPostLink("https://" + host + "/demo/status/42"))
        }
        for value in [canonical + "a", canonical + id, canonical + "/likes", "https://x.com/demo", "ftp://x.com/demo/status/42"] {
            XCTAssertNil(NativeXPostLink(value))
        }
    }

    func testOnlyVisibleNonSilentMFMLinksAreEmbeddedOnce() async throws {
        let text = """
        $[blur https://x.com/demo/status/1]
        ?[silent](https://x.com/demo/status/2)
        `https://x.com/demo/status/3`
        [visible](https://twitter.com/demo/status/42)
        https://x.com/demo/status/42?s=20
        """
        let nodes = try await MFMParser.shared.parse(text)
        func render(_ revealed: Set<String>) -> [String] {
            NativeMFMRenderer(origin: origin, authorHost: nil, emojis: [:], fontSize: 17, revealed: revealed)
                .render(nodes).xLinks.map(\.id)
        }
        XCTAssertEqual(render([]), ["42"])
        XCTAssertEqual(render(["/0"]), ["1", "42"])
    }

    private func summary(sensitive: Bool = false) throws -> Data {
        let items: [[String: Any]] = [
            ["image": "/proxy/preview.webp?static=1", "duration": 141, "alt": "clip",
             "video": "/url?url=https%3A%2F%2Fx.com%2Fdemo%2Fstatus%2F42&xVideo=0"],
            ["image": "/proxy/preview.webp", "video": "https://other.example/video.mp4"],
            ["image": "/proxy/preview.webp", "video": "/url?url=https://x.com/demo/status/1&xVideo=2"],
            ["image": "https://other.example/proxy/preview.webp"],
        ]
        let post: [String: Any] = ["handle": "demo", "createdAt": 1234000, "media": items]
        return try JSONSerialization.data(withJSONObject: [
            "url": canonical, "title": "Demo", "description": "Post", "sensitive": sensitive, "xPost": post
        ] as [String: Any])
    }

    func testOnlyMatchingServerMediaAndNoSensitiveMedia() throws {
        let link = try XCTUnwrap(NativeXPostLink(canonical))
        let post = try NativeXPost.decode(summary(), link: link, origin: origin)
        XCTAssertEqual(post.date?.timeIntervalSince1970, 1234)
        XCTAssertEqual(post.media.count, 3)
        let video = try XCTUnwrap(post.media.first)
        XCTAssertEqual(video.duration, 141)
        XCTAssertEqual(video.alt, "clip")
        XCTAssertTrue(origin.contains(try XCTUnwrap(video.video)))
        XCTAssertTrue(post.media.dropFirst().allSatisfy { $0.video == nil })
        let hidden = try NativeXPost.decode(summary(sensitive: true), link: link, origin: origin)
        XCTAssertTrue(hidden.sensitive)
        XCTAssertTrue(hidden.media.isEmpty)
        let other = try XCTUnwrap(NativeXPostLink(canonical + "1"))
        XCTAssertThrowsError(try NativeXPost.decode(summary(), link: other, origin: origin))
        XCTAssertThrowsError(try NativeXPost.decode(Data("{}".utf8), link: link, origin: origin))
    }

    func testConcurrentRequestsShareWorkAndClearDropsBothKindsOfCache() async throws {
        actor Counter {
            var count = 0
            func request() { count += 1 }
        }
        let counter = Counter()
        let data = try summary()
        let store = NativeLinkPreviewStore { _ in
            await counter.request()
            try await Task.sleep(nanoseconds: 10_000_000)
            return data
        }
        let link = try XCTUnwrap(NativeXPostLink(canonical))
        let missing = try XCTUnwrap(NativeXPostLink(canonical + "1"))
        let server = origin
        async let first = store.post(link, origin: server)
        async let second = store.post(link, origin: server)
        let values = await [first, second]
        XCTAssertEqual(values.compactMap { $0?.handle }, ["demo", "demo"])
        _ = await store.post(link, origin: server)
        for _ in 0..<2 {
            let result = await store.post(missing, origin: server)
            XCTAssertNil(result)
        }
        let initial = await counter.count
        XCTAssertEqual(initial, 2)
        store.clear()
        _ = await store.post(link, origin: server)
        _ = await store.post(missing, origin: server)
        let total = await counter.count
        XCTAssertEqual(total, 4)
    }
}
