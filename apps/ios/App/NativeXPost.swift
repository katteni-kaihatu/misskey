// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import Foundation
import GridSpaceCore

/// Keep status IDs as strings. Match the fork's server/web/x-post-preview.ts
/// and never send a URL's tracking parameters or fragment to the preview API.
struct NativeXPostLink: Identifiable, Hashable, Sendable {
    let id: String
    let url: URL
    private static let hosts: Set<String> = ["x.com", "twitter.com", "mobile.x.com", "www.x.com", "mobile.twitter.com", "www.twitter.com"]
    private static let path = try! NSRegularExpression(pattern: #"^/(?:[A-Za-z0-9_]+|i/web)/status(?:es)?/([0-9]{1,20})(?:/(?:photo|video)/[0-9]+)?/?$"#)

    init?(_ value: String) {
        guard var parts = URLComponents(string: value), let scheme = parts.scheme?.lowercased(),
              scheme == "https" || scheme == "http", parts.user == nil, parts.password == nil,
              parts.port == nil || parts.port == (scheme == "https" ? 443 : 80),
              let host = parts.percentEncodedHost?.lowercased(), Self.hosts.contains(host) else { return nil }
        let path = parts.percentEncodedPath
        guard let match = Self.path.firstMatch(in: path, range: NSRange(path.startIndex..., in: path)),
              let range = Range(match.range(at: 1), in: path) else { return nil }
        id = String(path[range])
        parts.scheme = "https"
        parts.host = host
        parts.port = nil
        parts.query = nil
        parts.fragment = nil
        guard let url = parts.url else { return nil }
        self.url = url
    }

    func request(on origin: ServerOrigin) -> URL {
        origin.url.appendingPathComponent("url").appending(queryItems: [
            URLQueryItem(name: "url", value: url.absoluteString),
            URLQueryItem(name: "lang", value: "ja-JP"),
            URLQueryItem(name: "xpost", value: "2"),
        ])
    }
}

struct NativeXPost: Sendable {
    struct Media: Identifiable, Sendable {
        let id: Int
        let image: URL
        let video: URL?
        let duration: Int?
        let alt: String
    }
    let url: URL
    let profile: URL
    let name: String
    let handle: String
    let date: Date?
    let text: String?
    let sensitive: Bool
    let avatar: URL?
    let media: [Media]

    private struct Summary: Decodable {
        struct Post: Decodable {
            struct Item: Decodable {
                let image: String?
                let video: String?
                let duration: Int?
                let alt: String?
            }
            let handle: String
            let createdAt: Double?
            let media: [Item]
        }
        let url: String
        let title: String?
        let description: String?
        let icon: String?
        let sensitive: Bool
        let xPost: Post
    }

    static func decode(_ data: Data, link: NativeXPostLink, origin: ServerOrigin) throws -> NativeXPost {
        let summary = try JSONDecoder().decode(Summary.self, from: data)
        let post = summary.xPost
        guard post.handle.range(of: #"^[a-zA-Z0-9_]{1,15}$"#, options: .regularExpression) != nil,
              let profile = URL(string: "https://x.com/" + post.handle),
              let canonical = URL(string: summary.url),
              summary.url == "https://x.com/\(post.handle)/status/\(link.id)" else {
            throw ClientAPIError.invalidResponse
        }

        // Only use the image proxy and the video redirect issued by this
        // Misskey server. A summary must not inject an arbitrary player URL.
        func proxy(_ value: String?) -> URL? {
            guard let value, let url = origin.resolve(value),
                  url.path == "/proxy/preview.webp" else { return nil }
            return url
        }
        let media = summary.sensitive ? [] : post.media.prefix(4).enumerated().compactMap { index, item -> Media? in
            guard let image = proxy(item.image) else { return nil }
            let video = item.video.flatMap { path -> URL? in
                guard let url = origin.resolve(path), url.path == "/url",
                      let args = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems,
                      args.count == 2, args.contains(URLQueryItem(name: "url", value: summary.url)),
                      args.contains(URLQueryItem(name: "xVideo", value: String(index))) else { return nil }
                return url
            }
            return Media(id: index, image: image, video: video, duration: item.duration, alt: item.alt ?? "")
        }
        let text = summary.description?.trimmingCharacters(in: .whitespacesAndNewlines)
        guard text?.isEmpty == false || !media.isEmpty || summary.sensitive else { throw ClientAPIError.invalidResponse }
        return NativeXPost(url: canonical, profile: profile, name: summary.title ?? post.handle, handle: post.handle,
                           date: post.createdAt.map { Date(timeIntervalSince1970: $0 / 1000) },
                           text: text, sensitive: summary.sensitive, avatar: proxy(summary.icon), media: media)
    }
}
