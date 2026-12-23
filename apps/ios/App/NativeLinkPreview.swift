// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import Foundation
import GridSpaceCore

struct NativePageLink: Hashable, Sendable, Identifiable {
    let url: URL
    let id: URL
    var isVideo: Bool { url.scheme?.lowercased() == "https" && url.pathExtension.lowercased() == "mp4" }

    init?(_ value: String) {
        guard value.utf8.count <= 4096, let url = MFMLinks.external(value),
              var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        parts.fragment = nil
        guard let target = parts.url else { return nil }
        self.url = url
        id = target
    }

    func request(on origin: ServerOrigin) -> URL? {
        // Never unfurl direct video, private routes or credential-bearing URLs.
        guard !isVideo, !["/gridspace/private", "/miauth", "/auth"].contains(where: { id.path == $0 || id.path.hasPrefix($0 + "/") }),
              let parts = URLComponents(url: id, resolvingAgainstBaseURL: false),
              !(parts.queryItems ?? []).contains(where: { ["i", "token", "access_token", "signature", "x-amz-signature"].contains($0.name.lowercased()) })
        else { return nil }
        return origin.url.appendingPathComponent("url").appending(queryItems: [
            URLQueryItem(name: "url", value: id.absoluteString), URLQueryItem(name: "lang", value: "ja-JP")
        ])
    }
}

struct NativePagePreview: Sendable {
    let title: String?
    let description: String?
    let site: String?
    let thumbnail: URL?
    let icon: URL?

    private struct Summary: Decodable {
        let title, description, sitename, thumbnail, icon: String?
        let sensitive: Bool?
    }

    init(_ data: Data, origin: ServerOrigin) throws {
        let summary = try JSONDecoder().decode(Summary.self, from: data)
        func text(_ value: String?, limit: Int) -> String? {
            guard let value = value?.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty else { return nil }
            return String(value.prefix(limit))
        }
        func proxy(_ path: String?) -> URL? {
            guard summary.sensitive == false, let path, let url = origin.resolve(path),
                  url.path == "/proxy/preview.webp" else { return nil }
            return url
        }
        title = text(summary.title, limit: 200)
        description = text(summary.description, limit: 360)
        site = text(summary.sitename, limit: 100)
        thumbnail = proxy(summary.thumbnail)
        icon = proxy(summary.icon)
        guard title != nil || description != nil || thumbnail != nil else { throw ClientAPIError.invalidResponse }
    }
}

/// Anonymous requests only. Discard previews and in-flight work with the
/// current session's in-memory note images.
@MainActor
final class NativeLinkPreviewStore {
    private enum Preview: Sendable {
        case x(NativeXPost)
        case page(NativePagePreview)
    }
    private static let transport = NativeImageTransport(maximumBytes: 512 * 1024, allowRedirects: false)
    private struct Entry {
        let value: Preview?
        let expires: Date
    }
    private struct Pending {
        let id = UUID()
        let task: Task<Preview?, Never>
    }
    private var entries: [URL: Entry] = [:]
    private var pending: [URL: Pending] = [:]
    private let fetch: @Sendable (URL) async throws -> Data
    init(fetch: (@Sendable (URL) async throws -> Data)? = nil) {
        let transport = Self.transport
        self.fetch = fetch ?? { url in
            let response = try await transport.data(url)
            guard response.status == 200 else { throw ClientAPIError.invalidResponse }
            return response.data
        }
    }

    func post(_ link: NativeXPostLink, origin: ServerOrigin) async -> NativeXPost? {
        let result = await preview(link.request(on: origin)) { data in
            .x(try NativeXPost.decode(data, link: link, origin: origin))
        }
        guard case .x(let post) = result else { return nil }
        return post
    }

    func page(_ link: NativePageLink, origin: ServerOrigin) async -> NativePagePreview? {
        guard let request = link.request(on: origin) else { return nil }
        let result = await preview(request) { data in
            .page(try NativePagePreview(data, origin: origin))
        }
        guard case .page(let page) = result else { return nil }
        return page
    }

    private func preview(_ url: URL, decode: @escaping @Sendable (Data) throws -> Preview) async -> Preview? {
        if let entry = entries[url], entry.expires > Date() { return entry.value }
        if let current = pending[url] {
            let value = await current.task.value
            return current.task.isCancelled ? nil : value
        }
        let fetch = fetch
        let work = Pending(task: Task.detached(priority: .utility) {
            guard let data = try? await fetch(url), !Task.isCancelled else { return nil }
            return try? decode(data)
        })
        pending[url] = work
        let value = await work.task.value
        guard pending[url]?.id == work.id else { return nil }
        pending[url] = nil
        if entries.count >= 128, let oldest = entries.min(by: { $0.value.expires < $1.value.expires }) { entries[oldest.key] = nil }
        entries[url] = Entry(value: value, expires: Date().addingTimeInterval(value == nil ? 30 : 300))
        return value
    }

    func clear() {
        for work in pending.values { work.task.cancel() }
        pending.removeAll()
        entries.removeAll()
    }
}
