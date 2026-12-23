// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import AVFoundation
import Foundation
import Photos
import UniformTypeIdentifiers

/// Photos providers may invoke their callback again when NSProgress is cancelled.
/// Claim the continuation before copying, and cancel only a still-pending load.
final class PhotoSelectionOperation: @unchecked Sendable {
    private let lock = NSLock()
    private var continuation: CheckedContinuation<URL, Error>?
    private var progress: Progress?

    init(_ continuation: CheckedContinuation<URL, Error>) { self.continuation = continuation }

    func attach(_ progress: Progress) {
        lock.lock()
        if continuation != nil { self.progress = progress }
        lock.unlock()
    }

    private func take() -> (CheckedContinuation<URL, Error>, Progress?)? {
        lock.lock()
        defer { lock.unlock() }
        guard let continuation else { return nil }
        let progress = self.progress
        self.continuation = nil
        self.progress = nil
        return (continuation, progress)
    }

    func complete(source: URL?, error: Error?, area: UploadStagingArea, suggestedName: String?, maximumFileBytes: Int? = nil) {
        guard let (continuation, progress) = take() else { return }
        // Keep the progress alive until outside the lock and through the copy.
        defer { withExtendedLifetime(progress) { } }
        guard let source else {
            continuation.resume(throwing: error ?? CocoaError(.fileReadUnknown))
            return
        }
        do { continuation.resume(returning: try area.copy(source, suggestedName: suggestedName, maximumFileBytes: maximumFileBytes)) }
        catch { continuation.resume(throwing: error) }
    }

    func cancel() {
        guard let (continuation, progress) = take() else { return }
        continuation.resume(throwing: CancellationError())
        progress?.cancel()
    }
}

enum PhotoSource {
    case provider(NSItemProvider)
    case asset(PHAsset)
}

@MainActor
enum PhotoSelectionLoader {
    /// Sequential loads preserve the picker's order and bound simultaneous iCloud
    /// retrievals. Copy within each provider callback, before its URL expires.
    static func load(_ providers: [NSItemProvider], into area: UploadStagingArea,
                     maximumFileBytes: Int? = nil,
                     shouldContinue: () -> Bool, onProgress: (PhotoSelectionOperation) -> Void) async throws -> [URL] {
        try await loadSelection(providers.map(PhotoSource.provider), into: area, maximumFileBytes: maximumFileBytes,
                                shouldContinue: shouldContinue, onProgress: onProgress)
    }

    static func loadSelection(_ sources: [PhotoSource], into area: UploadStagingArea, maximumFileBytes: Int?,
                              shouldContinue: () -> Bool, onProgress: (PhotoSelectionOperation) -> Void) async throws -> [URL] {
        var urls: [URL] = []
        for source in sources {
            try Task.checkCancellation()
            guard shouldContinue() else { throw UploadStagingArea.StagingError.cancelled }
            let url: URL = try await withCheckedThrowingContinuation { continuation in
                let operation = PhotoSelectionOperation(continuation)
                switch source {
                case .provider(let provider):
                    guard let type = provider.registeredTypeIdentifiers.first(where: {
                        guard let type = UTType($0) else { return false }
                        return type.conforms(to: .image) || type.conforms(to: .movie)
                    }) else { continuation.resume(throwing: CocoaError(.fileReadUnknown)); return }
                    let suggestedName = provider.suggestedName
                    let progress = provider.loadFileRepresentation(forTypeIdentifier: type) { url, error in
                        operation.complete(source: url, error: error, area: area, suggestedName: suggestedName, maximumFileBytes: maximumFileBytes)
                    }
                    operation.attach(progress)
                case .asset(let asset):
                    // Request the rendered version, never the pre-edit original of a cropped photo.
                    let options = PHContentEditingInputRequestOptions()
                    options.isNetworkAccessAllowed = true
                    options.canHandleAdjustmentData = { _ in false }
                    let request = asset.requestContentEditingInput(with: options) { @Sendable input, _ in
                        // PhotoKit calls back on a serial queue. Copy while it owns the temporary URL.
                        let url = input?.mediaType == .video ? (input?.audiovisualAsset as? AVURLAsset)?.url : input?.fullSizeImageURL
                        withExtendedLifetime(input) {
                            operation.complete(source: url, error: NativeAttachmentError.photoLibraryUnavailable, area: area,
                                               suggestedName: nil, maximumFileBytes: maximumFileBytes)
                        }
                    }
                    let progress = Progress(totalUnitCount: 1)
                    progress.cancellationHandler = { asset.cancelContentEditingInputRequest(request) }
                    operation.attach(progress)
                }
                onProgress(operation)
            }
            urls.append(url)
        }
        guard shouldContinue() else { throw UploadStagingArea.StagingError.cancelled }
        return urls
    }
}
