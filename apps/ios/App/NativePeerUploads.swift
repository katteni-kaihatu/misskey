// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import GridSpaceCore
import SwiftUI

/// A linked Drive file ID is valid only for the actor and route checked by prepare.
struct NativePeerUploadTarget: Equatable, Sendable {
    static let maximumBytes = 16 * 1024 * 1024
    let local: ServerOrigin
    let peer: ServerOrigin
    let actor: String
    private let channel: String?
    private let conversation: String?
    private let note: String

    init(source: NativePeerSource, owner: String, expectedActor: String, receipt: NativePeerReceipt, destination: NativePostDestinations.Channel? = nil) throws {
        guard source.canPost, source.needsDelegation, receipt.canReply, receipt.canAttach, receipt.localOnly,
              receipt.visibility == "public", !expectedActor.isEmpty, expectedActor.utf8.count <= 512,
              receipt.account.uri == expectedActor, let url = URL(string: expectedActor),
              let host = try? ServerOrigin(receipt.account.host), host.contains(url),
              host == source.local, url == source.local.url.appendingPathComponent("users/" + owner),
              ClientFeedTab.validPeerID(url.lastPathComponent),
              expectedActor == host.url.appendingPathComponent("users/" + url.lastPathComponent).absoluteString else {
            throw ClientAPIError.invalidResponse
        }
        local = source.local; peer = source.peer; actor = expectedActor; note = source.note.id
        if let destination {
            guard source.original, destination.peer != nil, source.permitsDestination(destination) else {
                throw ClientAPIError.invalidResponse
            }
            channel = destination.channelID; conversation = nil
        } else if source.original {
            channel = source.channel; conversation = nil
        } else {
            guard let target = source.note.conversationTarget, target.utf8.count <= 1024,
                  target == source.peer.url.appendingPathComponent("notes/" + note).absoluteString else {
                throw ClientAPIError.invalidResponse
            }
            channel = nil; conversation = target
        }
    }
    var fields: [(String, String)] {
        var values = [("expectedActorUri", actor)]
        if let channel { values.append(("channelId", channel)) }
        if let conversation { values += [("noteId", note), ("conversationUri", conversation)] }
        return values
    }
    func validate(_ entry: NativeAttachmentDraft) throws {
        guard entry.driveID == nil, entry.byteCount > 0 else { throw NativeAttachmentError.invalidFile }
        guard entry.byteCount <= Self.maximumBytes else { throw NativeAttachmentError.tooLarge }
        guard (1...200).contains(entry.name.unicodeScalars.count), entry.comment.unicodeScalars.count <= 500 else {
            throw NativeAttachmentError.metadataTooLong
        }
    }
}

@MainActor
final class NativePeerUploads: ObservableObject {
    /// Keep the imported local file for its thumbnail. A peer ID must never be
    /// passed to the local drive/files/show endpoint, even if IDs collide.
    private struct Uploaded {
        let target: NativePeerUploadTarget?
        let owner: String
        let entry: NativeAttachmentDraft
        let fileID: String
    }
    private var previous: [UUID: Uploaded] = [:]
    @Published private(set) var pending = Set<UUID>()
    @Published private(set) var progress: String?
    func isUploaded(_ entry: NativeAttachmentDraft) -> Bool { previous[entry.id] != nil || entry.driveID != nil }
    func unresolved(_ entries: [NativeAttachmentDraft]) -> Bool { entries.contains { pending.contains($0.id) } }

    func transfer(_ entries: [NativeAttachmentDraft], files: NativeAttachmentFiles, api: NativeAPI,
                  owner: String, target: NativePeerUploadTarget?, accepts: () -> Bool) async throws -> [String] {
        guard progress == nil, entries.count <= 16, !unresolved(entries), accepts() else { throw ClientAPIError.invalidResponse }
        if let target { for entry in entries { try target.validate(entry) } }
        defer { progress = nil }
        var ids: [String] = []
        for (index, entry) in entries.enumerated() {
            guard accepts(), !Task.isCancelled else { throw CancellationError() }
            progress = "添付を確認中  \(index + 1)/\(entries.count)"
            let fileID: String
            if let uploaded = previous[entry.id] {
                guard uploaded.entry == entry, uploaded.owner == owner, uploaded.target == target else { throw ClientAPIError.invalidResponse }
                fileID = uploaded.fileID
            } else if let driveID = entry.driveID {
                guard target == nil else { throw ClientAPIError.invalidResponse }
                fileID = driveID
            } else {
                let url = await files.url(entry.id)
                guard accepts(), !Task.isCancelled else { throw CancellationError() }
                progress = "アップロード中  \(index + 1)/\(entries.count)"
                pending.insert(entry.id)
                do {
                    if let target {
                        fileID = try await api.uploadPeer(source: url, entry: entry, target: target)
                    } else {
                        fileID = try await api.upload(source: url, entry: entry).id
                    }
                    guard accepts(), !Task.isCancelled else { throw CancellationError() }
                    previous[entry.id] = Uploaded(target: target, owner: owner, entry: entry, fileID: fileID)
                    pending.remove(entry.id)
                } catch {
                    if error is NativeAttachmentError { pending.remove(entry.id) }
                    if case ClientAPIError.rejected(let status, let code) = error,
                       (400..<500).contains(status), status != 408, code != "GRIDSPACE_ACTION_UNAVAILABLE" {
                        pending.remove(entry.id)
                    }
                    throw error
                }
            }
            if target == nil {
                let file = try await api.ownFile(fileID, owner: owner)
                guard file.isSensitive == entry.sensitive, (file.comment ?? "") == entry.comment else {
                    throw ClientAPIError.invalidResponse
                }
            }
            guard !ids.contains(fileID) else { throw ClientAPIError.invalidResponse }
            ids.append(fileID)
        }
        guard accepts(), !Task.isCancelled else { throw CancellationError() }
        return ids
    }
}
