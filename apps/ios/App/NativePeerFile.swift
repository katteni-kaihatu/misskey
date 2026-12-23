// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import AVFoundation
import GridSpaceCore
import ImageIO
import UniformTypeIdentifiers

/// Only a file belonging to an authorized snapshot can be requested. The peer's
/// IDs are scoped to the selected origin and must never go to drive/files/show.
struct NativePeerFile: Sendable {
    static let limit = 16 * 1024 * 1024
    private static let transport = NativeImageTransport(maximumBytes: limit)
    private static let images = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]
    let peer: ServerOrigin
    let noteID: String
    let channelID: String?
    let file: ClientPeerChannelNote.File
    let dedicated: Bool
    var isImage: Bool { Self.images.contains(file.type ?? "") }
    var videoMime: String? { NativeVideo.mime(file.type, name: file.name, url: file.url) }
    var isVideo: Bool { videoMime != nil }
    var isAudio: Bool { file.type?.hasPrefix("audio/") == true }
    var canPreview: Bool { isImage || isVideo || isAudio }
    // Misskey stores size = 0 for linked drive files. Enforce the actual
    // byte limit in the transport / proxy decoder, even without metadata.
    var allowsDownload: Bool { (0...Self.limit).contains(file.size ?? 0) }
    var requiresVideoStream: Bool {
        guard !dedicated, isVideo else { return false }
        let size = file.size ?? 0
        return size == 0 || size > Self.limit
    }
    var automatic: Bool {
        guard isImage, !file.isSensitive else { return false }
        return allowsDownload || ((file.size ?? 0) > Self.limit && thumbnail != nil)
    }
    var thumbnail: URL? { publicURL(file.thumbnailUrl) }
    var direct: URL? { publicURL(file.url) }

    private func publicURL(_ value: String?) -> URL? {
        guard dedicated, let url = clientImageURL(value), let host = url.host, !host.isEmpty else { return nil }
        return url
    }

    init?(note: ClientPeerChannelNote, channel: String, origin: String, quoted: Bool, fileID: String) {
        guard let peer = try? ServerOrigin(origin), ClientFeedTab.validPeerID(channel),
              ClientFeedTab.validPeerID(note.id), note.belongs(to: channel, on: peer) || note.isDedicated(on: peer),
              ClientFeedTab.validPeerID(fileID) else { return nil }
        self.peer = peer
        if quoted {
            guard note.renoteUnavailable != true, let quote = note.renote,
                  let id = quote.id, ClientFeedTab.validPeerID(id), id == note.renoteId,
                  let source = quote.origin, (try? ServerOrigin(source)) == peer,
                  quote.channelId == nil || quote.channelId == channel,
                  let item = quote.files?.first(where: { $0.id == fileID }) else { return nil }
            noteID = id
            channelID = quote.channelId
            file = item
            dedicated = quote.conversationTarget != nil && ["public", "home"].contains(quote.visibility)
        } else {
            guard let item = note.files.first(where: { $0.id == fileID }) else { return nil }
            noteID = note.id
            // Mixed posts may have no primary channel. Use the active placement.
            channelID = channel
            file = item
            dedicated = note.conversationTarget != nil && ["public", "home"].contains(note.visibility)
        }
    }

    var parameters: [String: String] {
        var values = ["noteId": noteID, "fileId": file.id]
        values["channelId"] = channelID
        return values
    }

    struct Response: Decodable {
        let data: String
        let type: String
    }

    func decode(_ response: Response) throws -> Data {
        guard canPreview, response.type == file.type || response.type == videoMime,
              response.data.utf8.count <= ((Self.limit + 2) / 3) * 4,
              let bytes = Data(base64Encoded: response.data), !bytes.isEmpty,
              bytes.count <= Self.limit else { throw ClientAPIError.invalidResponse }
        return bytes
    }

    static func revoked(_ error: Error) -> Bool {
        guard case ClientAPIError.rejected(_, let code) = error else { return false }
        return code == "AUTHORIZATION_REVOKED" || code == "LINK_REVOKED"
    }

    func image(api: NativeAPI, preview: Bool) async throws -> CGImage {
        guard isImage else { throw ClientAPIError.invalidResponse }
        let bytes: Data
        if dedicated {
            // Public media hosts must not receive MiAuth credentials or cookies.
            guard let url = preview ? (thumbnail ?? direct) : direct else { throw ClientAPIError.invalidResponse }
            let response = try await Self.transport.data(url)
            guard response.status == 200 else { throw ClientAPIError.invalidResponse }
            bytes = response.data
        } else {
            bytes = try await api.peerFile(self)
        }
        try Task.checkCancellation()
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: preview ? 900 : 3072
        ]
        guard let source = CGImageSourceCreateWithData(bytes as CFData, nil),
              let uti = CGImageSourceGetType(source), let mime = UTType(uti as String)?.preferredMIMEType,
              Self.images.contains(mime),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
            throw ClientAPIError.invalidResponse
        }
        return image
    }
}

extension NativeAPI {
    func peerFile(_ source: NativePeerFile) async throws -> Data {
        guard source.peer != origin, !source.dedicated, source.canPreview,
              source.allowsDownload else { throw ClientAPIError.invalidResponse }
        let reply: NativePeerFile.Response = try await request("gridspace/private-file", source.parameters, requiresAccount: true)
        try Task.checkCancellation()
        return try source.decode(reply)
    }
}

/// AVPlayer asks for byte ranges. Keep private audio/video in RAM even when
/// seeking and provide no backing URL, temporary file or persistent cache.
final class NativePeerPlayback: NSObject, AVAssetResourceLoaderDelegate {
    private let bytes: Data
    private let contentType: UTType
    init(data: Data, mime: String) throws {
        guard let type = UTType(mimeType: mime), type.conforms(to: .movie) || type.conforms(to: .audio) else {
            throw ClientAPIError.invalidResponse
        }
        bytes = data
        contentType = type
    }

    func asset() -> AVURLAsset {
        let url = URL(string: "gridspace-media://memory/attachment")!.appendingPathExtension(for: contentType)
        let asset = AVURLAsset(url: url, options: [AVURLAssetReferenceRestrictionsKey: AVAssetReferenceRestrictions.forbidAll.rawValue])
        asset.resourceLoader.setDelegate(self, queue: DispatchQueue(label: "GridSpace.peer-media"))
        return asset
    }

    func resourceLoader(_ resourceLoader: AVAssetResourceLoader, shouldWaitForLoadingOfRequestedResource request: AVAssetResourceLoadingRequest) -> Bool {
        if let info = request.contentInformationRequest {
            if let allowed = info.allowedContentTypes, !allowed.isEmpty, !allowed.contains(contentType.identifier) {
                request.finishLoading(with: URLError(.cannotDecodeContentData))
                return true
            }
            info.contentType = contentType.identifier
            info.contentLength = Int64(bytes.count)
            info.isByteRangeAccessSupported = true
        }
        if let data = request.dataRequest {
            let offset = data.currentOffset
            guard offset >= 0, offset <= bytes.count, data.requestedOffset >= 0,
                  data.requestedOffset <= offset, data.requestedLength >= 0 else {
                request.finishLoading(with: URLError(.badServerResponse))
                return true
            }
            let start = Int(offset)
            let consumed = start - Int(data.requestedOffset)
            let remaining = data.requestsAllDataToEndOfResource ? bytes.count - start : max(0, data.requestedLength - consumed)
            let length = min(bytes.count - start, remaining)
            data.respond(with: bytes.subdata(in: start..<(start + length)))
        }
        request.finishLoading()
        return true
    }
}
