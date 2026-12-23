// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import Foundation
import GridSpaceCore

/// Only the user's own editor fields. Never store fetched reply/quote bodies.
struct NativeDraft: Codable, Equatable {
    var text = ""
    var cw = ""
    var useCW = false
    var visibility = "public"
    var outcomeUnknown = false
    var destinations = NativePostDestinations()
    var requestID: UUID?
    var options = NativeComposeOptions()
    var attachments: [NativeAttachmentDraft] = []

    // Drafts written before native attachments remain readable.
    enum CodingKeys: String, CodingKey { case text, cw, useCW, visibility, outcomeUnknown, attachments, destinations, requestID, options }
    init(text: String = "", cw: String = "", useCW: Bool = false, visibility: String = "public", outcomeUnknown: Bool = false, attachments: [NativeAttachmentDraft] = [], destinations: NativePostDestinations = .init(), requestID: UUID? = nil, options: NativeComposeOptions = .init()) {
        self.text = text; self.cw = cw; self.useCW = useCW; self.visibility = visibility
        self.outcomeUnknown = outcomeUnknown; self.attachments = attachments
        self.destinations = destinations; self.requestID = requestID; self.options = options
    }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        text = try c.decode(String.self, forKey: .text); cw = try c.decode(String.self, forKey: .cw)
        useCW = try c.decode(Bool.self, forKey: .useCW); visibility = try c.decode(String.self, forKey: .visibility)
        outcomeUnknown = try c.decode(Bool.self, forKey: .outcomeUnknown)
        destinations = try c.decodeIfPresent(NativePostDestinations.self, forKey: .destinations) ?? .init()
        requestID = try c.decodeIfPresent(UUID.self, forKey: .requestID)
        options = try c.decodeIfPresent(NativeComposeOptions.self, forKey: .options) ?? .init()
        attachments = try c.decodeIfPresent([NativeAttachmentDraft].self, forKey: .attachments) ?? []
    }
}

/// A discard action belongs to the exact account, destination and version
/// that was saved before the composer closed.
struct NativeSavedDraft: Identifiable {
    let id = UUID()
    let store: NativeDraftStore
    let origin: ServerOrigin
    let owner: String
    let reply: String?
    var renote: String? = nil
    let snapshot: NativeDraft
    var isCurrent: Bool {
        store.read(origin: origin, account: owner, reply: reply, renote: renote) == snapshot
    }
    @MainActor func discard() -> Bool {
        guard isCurrent else { return false }
        store.remove(origin: origin, account: owner, reply: reply, renote: renote)
        if !snapshot.attachments.isEmpty, let keep = store.attachmentIDs() {
            let ids = snapshot.attachments.map(\.id).filter { !keep.contains($0) }
            let files = NativeAttachmentFiles(testing: AppSession.isTesting)
            Task { await files.remove(ids) }
        }
        return true
    }
}

struct NativeDraftStore {
    let defaults: UserDefaults
    private var channelScope: String?
    init(defaults: UserDefaults = .standard) { self.defaults = defaults }

    // Keep the entry point stable even if the user edits the list of destinations.
    func scoped(to channel: NativePostDestinations.Channel?) -> Self {
        var store = self
        store.channelScope = channel?.id
        return store
    }
    @MainActor static func current() -> NativeDraftStore {
        #if DEBUG
        if AppSession.isTesting {
            let scope = LocalParityServer.current?.storeID.uuidString ?? (NativeComposerFixture.enabled ? ProcessInfo.processInfo.environment["GRIDSPACE_COMPOSER_TEST_STORE"] ?? "composer" : "unit")
            return NativeDraftStore(defaults: UserDefaults(suiteName: "GridSpaceNativeDraftUITests." + scope)!)
        }
        #endif
        return NativeDraftStore()
    }
    private func key(origin: ServerOrigin, account: String, reply: String?, renote: String?) -> String {
        var components = [origin.url.absoluteString, account, reply ?? ""]
        if let renote { components.append(renote) }
        if let channelScope { components += ["channel-v1", channelScope] }
        let scope = try! JSONEncoder().encode(components)
        return "gridspace.nativeDraft.v1." + scope.base64EncodedString()
    }
    func read(origin: ServerOrigin, account: String, reply: String?, renote: String? = nil) -> NativeDraft? {
        guard let data = defaults.data(forKey: key(origin: origin, account: account, reply: reply, renote: renote)),
              let draft = try? JSONDecoder().decode(NativeDraft.self, from: data),
              ["public", "home", "followers", "specified"].contains(draft.visibility) else { return nil }
        return draft
    }
    func contains(origin: ServerOrigin, account: String, reply: String?, renote: String? = nil) -> Bool {
        defaults.object(forKey: key(origin: origin, account: account, reply: reply, renote: renote)) != nil
    }
    @discardableResult func write(_ draft: NativeDraft, origin: ServerOrigin, account: String, reply: String?, renote: String? = nil) -> Bool {
        // A newer or damaged record must not silently become a blank draft.
        if contains(origin: origin, account: account, reply: reply, renote: renote), read(origin: origin, account: account, reply: reply, renote: renote) == nil { return false }
        guard let data = try? JSONEncoder().encode(draft) else { return false }
        defaults.set(data, forKey: key(origin: origin, account: account, reply: reply, renote: renote))
        return true
    }
    func remove(origin: ServerOrigin, account: String, reply: String?, renote: String? = nil) {
        defaults.removeObject(forKey: key(origin: origin, account: account, reply: reply, renote: renote))
    }
    func attachmentIDs() -> Set<UUID>? {
        var ids = Set<UUID>()
        for (key, value) in defaults.dictionaryRepresentation() where key.hasPrefix("gridspace.nativeDraft.v1.") {
            guard let data = value as? Data, let draft = try? JSONDecoder().decode(NativeDraft.self, from: data) else { return nil }
            ids.formUnion(draft.attachments.map(\.id))
        }
        return ids
    }
}

/// The peer's target and the prepared actor are part of the draft identity.
/// Never copy a fetched note body, credentials, or peer Drive IDs into the draft.
struct NativePeerDraftScope {
    let origin: ServerOrigin
    let owner: String
    let key: String

    init(source: NativePeerSource, owner: String, actor: String, intent: NativePeerIntent, external: Bool, destination: NativePostDestinations.Channel? = nil) {
        self.origin = source.local
        self.owner = owner
        var components = [source.peer.url.absoluteString, source.channel, source.note.id, source.note.uri ?? "",
                          source.note.conversationTarget ?? "", source.note.author.uri ?? "", actor,
                          intent.rawValue, external ? "external" : "channel"]
        if let destination { components.append(destination.id) }
        key = "peer-v1:" + (try! JSONEncoder().encode(components)).base64EncodedString()
    }

    func read(_ store: NativeDraftStore) throws -> NativeDraft? {
        guard store.contains(origin: origin, account: owner, reply: key) else { return nil }
        guard let draft = store.read(origin: origin, account: owner, reply: key),
              ["home", "followers"].contains(draft.visibility),
              !draft.outcomeUnknown || draft.requestID != nil else { throw ClientAPIError.invalidResponse }
        return draft
    }
    @discardableResult func write(_ draft: NativeDraft, to store: NativeDraftStore) -> Bool {
        store.write(draft, origin: origin, account: owner, reply: key)
    }
    func remove(_ store: NativeDraftStore) {
        store.remove(origin: origin, account: owner, reply: key)
    }
}
