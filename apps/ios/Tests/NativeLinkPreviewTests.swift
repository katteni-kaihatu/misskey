// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import XCTest
@testable import GridSpace

@MainActor
final class NativeLinkPreviewTests: XCTestCase {
    private let origin = try! ServerOrigin("https://local.example")

    func testExtractOnlyVisiblePagesAndSeparateVideosAndX() async throws {
        let nodes = try await MFMParser.shared.parse("""
        $[blur https://hidden.example/]
        ?[silent](https://silent.example/)
        [photo](https://album.example/sunset#top)
        https://album.example/sunset
        https://x.com/demo/status/42
        https://cdn.example/clip.MP4?key=123
        """)
        let result = NativeMFMRenderer(origin: origin, authorHost: nil, emojis: [:], fontSize: 17, revealed: []).render(nodes)
        XCTAssertEqual(result.xLinks.map(\.id), ["42"])
        XCTAssertEqual(result.pageLinks.map { $0.id.absoluteString }, ["https://album.example/sunset", "https://cdn.example/clip.MP4?key=123"])
        XCTAssertEqual(result.pageLinks.map(\.isVideo), [false, true])
        XCTAssertNil(result.pageLinks.last?.request(on: origin))
        let request = try XCTUnwrap(result.pageLinks.first?.request(on: origin))
        XCTAssertTrue(origin.contains(request))
        XCTAssertEqual(request.path, "/url")
        XCTAssertEqual(URLComponents(url: request, resolvingAgainstBaseURL: false)?.queryItems, [
            .init(name: "url", value: "https://album.example/sunset"), .init(name: "lang", value: "ja-JP")
        ])
    }

    func testNoSecretsOrPrivateLinksToPreviewService() async {
        for value in ["file:///path", "https://a:b@example.org/", "https://example.org/?access_token=secret",
                      "https://example.org/gridspace/private?noteId=abc", "https://example.org/miauth/session"] {
            XCTAssertNil(NativePageLink(value)?.request(on: origin))
        }
    }

    func testPageImagesMustBeProxiedAndNotSensitive() async throws {
        let data = Data(#"{"title":" Title ","sitename":"Site","description":"Details","thumbnail":"/proxy/preview.webp?url=1","icon":"https://other.example/proxy/preview.webp","sensitive":false}"#.utf8)
        let page = try NativePagePreview(data, origin: origin)
        XCTAssertEqual(page.title, "Title")
        XCTAssertEqual(page.site, "Site")
        XCTAssertEqual(page.description, "Details")
        XCTAssertEqual(page.thumbnail?.host, "local.example")
        XCTAssertNil(page.icon)
        let hidden = Data(#"{"title":"Title","thumbnail":"/proxy/preview.webp","sensitive":true}"#.utf8)
        XCTAssertNil(try NativePagePreview(hidden, origin: origin).thumbnail)
        XCTAssertThrowsError(try NativePagePreview(Data("{}".utf8), origin: origin))
    }

    func testMP4Detection() async {
        XCTAssertEqual(NativeVideo.mime("VIDEO/MP4; codecs=avc1", name: "file", url: nil), "video/mp4")
        XCTAssertEqual(NativeVideo.mime("application/octet-stream", name: "file.MP4", url: nil), "video/mp4")
        XCTAssertEqual(NativeVideo.mime(nil, name: "file", url: "https://cdn.example/movie.mp4?width=360"), "video/mp4")
        XCTAssertNil(NativeVideo.mime("image/gif", name: "clip.mp4", url: nil))
        XCTAssertNil(NativeVideo.mime(nil, name: "clip.mp4.txt", url: nil))
    }
}
