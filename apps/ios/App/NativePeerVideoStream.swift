// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import AVFoundation
import GridSpaceCore
import UniformTypeIdentifiers

struct NativeVideoChunk: Sendable {
    static let length = 2 * 1024 * 1024
    struct Response: Decodable {
        let offset: Int
        let total: Int
        let type: String
        let data: String
    }
    let offset: Int
    let total: Int
    let bytes: Data

    init(_ reply: Response, offset: Int, file: NativePeerFile) throws {
        guard offset >= 0, reply.offset == offset, reply.total > offset,
              reply.total <= 5 * 1024 * 1024 * 1024,
              (file.file.size ?? 0) == 0 || file.file.size == reply.total,
              let expected = file.videoMime,
              NativeVideo.mime(reply.type, name: "", url: nil) == expected else { throw ClientAPIError.invalidResponse }
        let count = min(Self.length, reply.total - offset)
        guard reply.data.utf8.count == ((count + 2) / 3) * 4,
              let data = Data(base64Encoded: reply.data), data.count == count else { throw ClientAPIError.invalidResponse }
        self.offset = offset
        total = reply.total
        bytes = data
    }
}

extension NativeAPI {
    func peerVideo(_ source: NativePeerFile, offset: Int) async throws -> NativeVideoChunk {
        guard source.peer != origin, source.requiresVideoStream, offset >= 0,
              offset % NativeVideoChunk.length == 0 else { throw ClientAPIError.invalidResponse }
        var parameters: [String: Any] = source.parameters
        parameters["offset"] = offset
        parameters["length"] = NativeVideoChunk.length
        let reply: NativeVideoChunk.Response = try await request("gridspace/private-video", parameters, requiresAccount: true)
        try Task.checkCancellation()
        return try NativeVideoChunk(reply, offset: offset, file: source)
    }
}

/// AVFoundation can ask for the end of an MP4 before the first frame, or
/// cancel a sequential read on seek. Share aligned reads with a two-block
/// memory cache. No private URL, bearer credential or file goes to AVPlayer.
@MainActor
final class NativePeerVideoStream: NSObject, @preconcurrency AVAssetResourceLoaderDelegate {
    private let contentType: UTType
    private let fetch: @Sendable (Int) async throws -> NativeVideoChunk
    private let revoked: () -> Void
    private var total: Int?
    private var cache: [NativeVideoChunk] = []
    private var pending: [Int: Task<NativeVideoChunk, Error>] = [:]
    private var requests: [ObjectIdentifier: Task<Void, Never>] = [:]
    private var invalid = false

    init(file: NativePeerFile, fetch: @escaping @Sendable (Int) async throws -> NativeVideoChunk,
         revoked: @escaping () -> Void) throws {
        guard file.requiresVideoStream, let mime = file.videoMime,
              let type = UTType(mimeType: mime), type.conforms(to: .movie) else { throw ClientAPIError.invalidResponse }
        contentType = type
        self.fetch = fetch
        self.revoked = revoked
    }

    func asset() -> AVURLAsset {
        let url = URL(string: "gridspace-media://stream/video")!.appendingPathExtension(for: contentType)
        let asset = AVURLAsset(url: url, options: [AVURLAssetReferenceRestrictionsKey: AVAssetReferenceRestrictions.forbidAll.rawValue])
        asset.resourceLoader.setDelegate(self, queue: .main)
        return asset
    }

    func invalidate() {
        invalid = true
        for task in requests.values { task.cancel() }
        for task in pending.values { task.cancel() }
        requests.removeAll()
        pending.removeAll()
        cache.removeAll()
    }

    func chunk(at position: Int) async throws -> NativeVideoChunk {
        guard !invalid, position >= 0, position < (total ?? Int.max) else { throw ClientAPIError.invalidResponse }
        let offset = position - position % NativeVideoChunk.length
        if let hit = cache.first(where: { $0.offset == offset }) { return hit }
        if let task = pending[offset] { return try await task.value }
        let task = Task { [fetch] in
            let block = try await fetch(offset)
            try Task.checkCancellation()
            guard !invalid, block.offset == offset, total == nil || total == block.total else { throw ClientAPIError.invalidResponse }
            total = block.total
            if cache.count == 2 { cache.removeFirst() }
            cache.append(block)
            return block
        }
        pending[offset] = task
        defer { pending.removeValue(forKey: offset) }
        return try await task.value
    }

    func resourceLoader(_ resourceLoader: AVAssetResourceLoader, shouldWaitForLoadingOfRequestedResource request: AVAssetResourceLoadingRequest) -> Bool {
        guard !invalid else { return false }
        let key = ObjectIdentifier(request)
        requests[key] = Task {
            defer { requests.removeValue(forKey: key) }
            do {
                if total == nil { _ = try await chunk(at: 0) }
                try Task.checkCancellation()
                guard let total, !request.isCancelled else { return }
                if let info = request.contentInformationRequest {
                    info.contentType = contentType.identifier
                    info.contentLength = Int64(total)
                    info.isByteRangeAccessSupported = true
                }
                if let data = request.dataRequest {
                    let start = Int(data.requestedOffset)
                    guard start >= 0, start <= total, data.requestedLength >= 0 else { throw ClientAPIError.invalidResponse }
                    let end = data.requestsAllDataToEndOfResource ? total : start + min(total - start, data.requestedLength)
                    var position = Int(data.currentOffset)
                    guard position >= start, position <= end else { throw ClientAPIError.invalidResponse }
                    while position < end {
                        let block = try await chunk(at: position)
                        try Task.checkCancellation()
                        guard !request.isCancelled else { return }
                        let lower = position - block.offset
                        let upper = min(block.bytes.count, end - block.offset)
                        guard upper > lower else { throw ClientAPIError.invalidResponse }
                        data.respond(with: block.bytes.subdata(in: lower..<upper))
                        position = block.offset + upper
                    }
                }
                request.finishLoading()
            } catch {
                guard !invalid else { return }
                if !request.isCancelled { request.finishLoading(with: error) }
                if NativePeerFile.revoked(error) { invalidate(); revoked() }
            }
        }
        return true
    }

    func resourceLoader(_ resourceLoader: AVAssetResourceLoader, didCancel request: AVAssetResourceLoadingRequest) {
        requests.removeValue(forKey: ObjectIdentifier(request))?.cancel()
    }
}
