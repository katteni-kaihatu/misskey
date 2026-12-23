// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

#if DEBUG
import Foundation
import GridSpaceCore

/// Offline compose QA. Neither synthetic authorization nor uploads leave this
/// explicitly selected session. This type is absent from Release builds.
final class NativeComposerFixture: URLProtocol, @unchecked Sendable {
    static let origin = try! ServerOrigin("https://composer.ios.test")
    // Owned two-color/two-frame image fixtures, generated with ImageIO/libvips.
    static let animatedGIF = Data(base64Encoded: "R0lGODdhEAAQAKIAAAAAAOYjLR5k6////wAAAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQFEAAEACwAAAAAEAAQAAADDxi63P4wykmrvTjrzbtfCQAh+QQFEAAEACwAAAAAEAAQAAADDyi63P4wykmrvTjrzbtfCQA7")!
    static let animatedWebP = Data(base64Encoded: "UklGRogAAABXRUJQVlA4WAoAAAACAAAADwAADwAAQU5JTQYAAAD/////AABBTk1GKgAAAAAAAAAAAA8AAA8AAKAAAAJWUDhMEQAAAC8PwAMAB9CRmrel/4GI6H8AAEFOTUYqAAAAAAAAAAAADwAADwAAoAAAAFZQOEwRAAAALw/AAwAHULJ6dL3/gYjofwAA")!
    static let session = "12345678-1234-4234-8234-123456789012"
    static var enabled: Bool { ["--ui-testing", "--native-client-fixture", "--native-composer-fixture"].allSatisfy(ProcessInfo.processInfo.arguments.contains) }
    private final class Store: @unchecked Sendable {
        let lock = NSLock()
        var files: [String: [String: Any]] = [:]
        var notes: [[String: Any]] = []
        var reactions: [String] = []
        var primaryReaction: String?
        var peerReactions: [String] = []
        var peerVoted = false
        var failedResolution = false
        var favorite = false
        var clipped = true
        var timelineReads: [String: Int] = [:]
        var notificationRead = false
        var livePhase = 0
        var liveOther: [String: Int] = [:]
    }
    private static let store = Store()
    static func noteEvents() -> NativeTimelineSubscription {
        guard ProcessInfo.processInfo.arguments.contains("--native-live-reactions-fixture") else { return NativeTimelineSubscription(events: AsyncThrowingStream { $0.finish() }, cancel: {}) }
        let events = AsyncThrowingStream<NativeTimelineEvent, Error> { continuation in
            let task = Task {
                do {
                    continuation.yield(.connected)
                    for phase in 1...4 {
                        try await Task.sleep(nanoseconds: 4_000_000_000)
                        setLivePhase(phase)
                        let packet: [String: Any] = ["type": "noteUpdated", "body": ["id": "synthetic-reaction-sheet", "type": "extendedReactionUpdated", "body": [:]]]
                        if let event = try NativeTimelineSocket.decode(JSONSerialization.data(withJSONObject: packet), id: "updates") { continuation.yield(event) }
                        if phase == 3 { continuation.yield(.emojiCatalogChanged) }
                    }
                    // Keep the fixture alive, like a quiet real connection.
                    try await Task.sleep(nanoseconds: 120_000_000_000)
                    continuation.finish()
                } catch { continuation.finish(throwing: error) }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
        return NativeTimelineSubscription(events: events, cancel: {})
    }
    private static func setLivePhase(_ phase: Int) {
        store.lock.lock(); defer { store.lock.unlock() }
        store.livePhase = phase
        store.liveOther = phase < 3 ? ["😂": 1] : phase == 3 ? ["😂": 1, "👍": 1] : ["👍": 1]
    }
    private let deliveryLock = NSRecursiveLock()
    private var stopped = false
    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == origin.host }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        var user: [String: Any] = ["id": "synthetic-composer", "username": "compose-fixture", "name": "Compose QA", "avatarUrl": originURL("synthetic-animated.gif"), "policies": ["maxFileSizeMb": 30]]
        if ProcessInfo.processInfo.arguments.contains("--native-name-emoji-fixture") {
            user["name"] = "Compose :synthetic_animation: QA"; user["emojis"] = ["synthetic_animation": originURL("synthetic-animated.gif")]
        }
        let singlePhoto = ProcessInfo.processInfo.arguments.contains("--native-single-peer-photo")
        let linkedImages = singlePhoto || ProcessInfo.processInfo.arguments.contains("--native-linked-images-fixture")
        let largeVideo = ProcessInfo.processInfo.arguments.contains("--native-large-video-fixture")
        let videoFixture = largeVideo || ProcessInfo.processInfo.arguments.contains("--native-video-fixture")
        let videoPadding = 20 * 1024 * 1024
        let videoData = ProcessInfo.processInfo.environment["GRIDSPACE_TEST_CLIP"].flatMap { Data(base64Encoded: $0) }
        let xStrip = ProcessInfo.processInfo.arguments.contains("--native-x-strip-fixture")
        let xPreview = xStrip || ProcessInfo.processInfo.arguments.contains("--native-x-preview-fixture")
        if request.url?.path == "/synthetic-animated.gif" || request.url?.path == "/synthetic-updated.webp"
            || ((xPreview || videoFixture) && request.url?.path == "/proxy/preview.webp") {
            let updated = request.url?.path == "/synthetic-updated.webp"
            client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil,
                headerFields: ["Content-Type": updated ? "image/webp" : "image/gif", "Cache-Control": "public, max-age=86400"])!, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: updated ? Self.animatedWebP : Self.animatedGIF); client?.urlProtocolDidFinishLoading(self); return
        }
        let data = Self.requestData(request)
        let body = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        Self.store.lock.lock(); defer { Self.store.lock.unlock() }
        var status = 200
        let result: Any
        let notificationFixture = ProcessInfo.processInfo.arguments.contains("--native-notifications-fixture")
        if notificationFixture { user["unreadNotificationsCount"] = Self.store.notificationRead ? 0 : 5 }
        let reactionFixture = ProcessInfo.processInfo.arguments.contains("--native-reaction-sheet-fixture")
        let avatarFixture = ProcessInfo.processInfo.arguments.contains("--native-reaction-avatars-fixture")
        func reactionCounts() -> [String: Int] {
            var counts = reactionFixture ? Dictionary(uniqueKeysWithValues: Self.store.reactions.map { ($0, 1) }) : [:]
            if avatarFixture { counts["👍", default: 0] += 2 }
            for (value, count) in Self.store.liveOther { counts[value, default: 0] += count }
            return counts
        }
        let referenceFixture = ProcessInfo.processInfo.arguments.contains("--native-referenced-rn-fixture")
        let reference = "https://composer.ios.test/gridspace/private?noteId=peerSource&channelId=source"
        func reactionNote(_ id: String = "synthetic-reaction-sheet") -> [String: Any] {
            if ProcessInfo.processInfo.arguments.contains("--native-channel-renote-fixture"),
               id == "channel-rn" || id == "peer-quote" {
                let original = reactionNote()
                var wrapper: [String: Any] = ["id": id, "createdAt": "2026-11-16T00:00:00Z", "visibility": "public",
                    "user": user, "localOnly": true, "includeDefault": false, "renoteId": "synthetic-reaction-sheet", "renote": original]
                if id == "channel-rn" {
                    wrapper["channelId"] = "collision1"
                    wrapper["channel"] = ["id": "collision1", "name": "ぐりすぺフィードバック"]
                } else {
                    wrapper["text"] = "引用コメント"
                    wrapper["multiNoteKind"] = "root"
                    wrapper["channelPlacements"] = [["origin": "https://peer.ios.test", "channelId": "collision1",
                        "state": "active", "name": "LLM 生成 AI 関連の話題"]]
                }
                return wrapper
            }
            if ProcessInfo.processInfo.arguments.contains("--native-pure-renote-fixture"), id == "synthetic-pure-renote" {
                return ["id": id, "createdAt": "2026-11-16T00:00:00Z", "visibility": "public", "user": user,
                        "renoteId": "synthetic-reaction-sheet", "renote": reactionNote(), "reactions": [String: Int]()]
            }
            var note: [String: Any] = ["id": id, "createdAt": "2026-11-16T00:00:00Z", "visibility": "public", "gridspaceReactions": true,
                "text": id == "synthetic-reaction-sheet" ? "Short synthetic note" : "Second synthetic note :synthetic_animation:", "user": user,
                "emojis": ["synthetic_animation": originURL("synthetic-animated.gif")],
                "reactions": reactionCounts()]
            if ProcessInfo.processInfo.arguments.contains("--native-time-fixture") {
                let age: TimeInterval = id == "now" ? 0 : id == "minutes" ? 425 : 5_460
                note["createdAt"] = ISO8601DateFormatter().string(from: Date().addingTimeInterval(-age))
                note["text"] = id == "now" ? "投稿したばかりのノート" : id == "minutes" ? "7分前のノート" : "1時間31分前のノート"
            }
            if ProcessInfo.processInfo.arguments.contains("--native-channel-renote-fixture"), id == "synthetic-reaction-sheet" {
                note["user"] = ["id": "source-author", "username": "original", "name": "元の投稿者"]
                note["text"] = "元のノートの本文"
                note["channelId"] = "source"
                note["channel"] = ["id": "source", "name": "元のチャンネル"]
            }
            if referenceFixture {
                note["gridspaceQuote"] = reference
                note["text"] = id == "synthetic-reaction-sheet" ? nil : "連携先のノートを引用"
            }
            if ProcessInfo.processInfo.arguments.contains("--native-link-open-fixture") {
                note["text"] = "[外部リンク](https://example.invalid/ios-test)"
            }
            if ProcessInfo.processInfo.arguments.contains("--native-like-only-fixture") {
                note["reactionAcceptance"] = "likeOnly"
            }
            if ProcessInfo.processInfo.arguments.contains("--native-single-reaction-fixture") {
                note["user"] = ["id": "remote", "username": "other", "host": "other.example"]
                note["gridspaceReactions"] = false
            }
            if ProcessInfo.processInfo.arguments.contains("--native-post-channels-fixture"), id == "synthetic-reaction-sheet" {
                note["multiNoteKind"] = "root"
                note["includeDefault"] = true
                note["channelPlacements"] = [
                    ["origin": "https://composer.ios.test", "channelId": "collision1", "name": "音楽", "state": "active"],
                    ["origin": "https://peer.ios.test", "channelId": "collision1", "name": "ゲーム", "state": "active"],
                    ["origin": "https://composer.ios.test", "channelId": "pending2", "name": "写真", "state": "pending"]
                ]
            }
            if ProcessInfo.processInfo.arguments.contains("--native-notice-fixture") {
                note["visibility"] = "specified"
            }
            if ProcessInfo.processInfo.arguments.contains("--quick-renote-fixture") {
                note["visibility"] = "home"
                note["localOnly"] = true
            }
            if let reaction = Self.store.primaryReaction { note["myReaction"] = reaction }
            return note
        }
        let path = request.url!.path
        let peerFixture = ProcessInfo.processInfo.arguments.contains("--native-peer-channels-fixture")
        let feedFavorites = peerFixture && ProcessInfo.processInfo.arguments.contains("--native-feed-favorites-fixture")
        let mixedOrigins = peerFixture && ProcessInfo.processInfo.arguments.contains("--native-peer-local-placement-fixture")
        let localPlacement: [String: Any] = [
            "id": "localNew", "createdAt": "2026-12-23T04:04:22Z", "visibility": "public", "localOnly": true,
            "multiNoteKind": "root", "includeDefault": false, "files": [], "text": "NEW LOCAL CHANNEL POST",
            "channelPlacements": [["origin": "https://peer.ios.test", "channelId": "collision1", "name": "#音楽",
                                   "state": "active", "canonicalUri": originURL("notes/localNew"), "isArchived": false] as [String: Any]],
        ]
        let crossChannel = peerFixture && ProcessInfo.processInfo.arguments.contains("--native-peer-change-channel-fixture")
        let peerMirror = peerFixture && ProcessInfo.processInfo.arguments.contains("--native-peer-mirror-fixture")
        let peerPoll = peerFixture && ProcessInfo.processInfo.arguments.contains("--native-peer-poll-fixture")
        func pollNote() -> [String: Any] {
            let voted = Self.store.peerVoted
            let choices: [[String: Any]] = [["text": "A", "votes": voted ? 1 : 0, "isVoted": voted],
                                           ["text": "B", "votes": 0, "isVoted": false]]
            return ["id": "peerNote0", "origin": "https://peer.ios.test", "createdAt": "2026-11-16T00:00:00Z",
                "text": "PEER CHANNEL NOTE peerNote0", "files": [], "visibility": "public", "localOnly": true,
                "channelId": "collision1", "author": ["username": "peer-author", "host": "peer.ios.test"],
                "poll": ["choices": choices, "multiple": false] as [String: Any]]
        }
        if referenceFixture && path == "/api/gridspace/note-link" && body["url"] as? String == reference {
            result = ["note": [
                "id": "peerSource", "origin": "https://peer.ios.test", "createdAt": "2026-11-16T00:00:00Z",
                "channelId": "source", "channel": ["id": "source", "name": "連携元"],
                "author": ["username": "peer", "host": "peer.ios.test", "name": "連携先の投稿者"],
                "canQuoteOutside": true, "text": "連携先の本文", "cw": "閲覧注意", "files": []
            ] as [String: Any]]
        } else if videoFixture && path == "/url", request.httpMethod == "GET",
                  request.value(forHTTPHeaderField: "Authorization") == nil, request.value(forHTTPHeaderField: "Cookie") == nil,
                  request.url?.query?.contains("xpost") == false {
            result = ["title": "海辺の散歩", "description": "水平線に沈む夕日を撮影しました。", "sitename": "風景アルバム",
                      "thumbnail": "/proxy/preview.webp", "sensitive": false] as [String: Any]
        } else if largeVideo && path == "/api/gridspace/private-video", let clip = videoData,
                  body["noteId"] as? String == "peerNote0", body["channelId"] as? String == "collision1",
                  body["fileId"] as? String == "clip1", let offset = body["offset"] as? Int,
                  let length = body["length"] as? Int, (1...2_097_152).contains(length),
                  offset >= 0, offset < clip.count + videoPadding,
                  let moov = clip.range(of: Data("moov".utf8)) {
            // Insert a free box before the final moov. Playback requires a
            // range beyond 16 MiB, without storing a large file in the repo.
            let total = clip.count + videoPadding
            let head = moov.lowerBound - 4
            var bytes = Data(count: min(length, total - offset))
            func copy(_ data: Data, at position: Int) {
                let start = max(offset, position)
                let end = min(offset + bytes.count, position + data.count)
                if end > start {
                    bytes.replaceSubrange((start - offset)..<(end - offset), with: data[(start - position)..<(end - position)])
                }
            }
            copy(clip.prefix(head), at: 0)
            copy(Data([1, 64, 0, 0]) + Data("free".utf8), at: head)
            copy(Data(clip.dropFirst(head)), at: head + videoPadding)
            result = ["type": "video/mp4", "data": bytes.base64EncodedString(), "total": total, "offset": offset] as [String: Any]
        } else if !largeVideo && videoFixture && path == "/api/gridspace/private-file",
                  body["noteId"] as? String == "peerNote0", body["channelId"] as? String == "collision1",
                  body["fileId"] as? String == "clip1", let clip = ProcessInfo.processInfo.environment["GRIDSPACE_TEST_CLIP"] {
            result = ["type": "video/mp4", "data": clip]
        } else if xPreview && path == "/url", request.httpMethod == "GET",
           request.value(forHTTPHeaderField: "Authorization") == nil, request.value(forHTTPHeaderField: "Cookie") == nil,
           request.url?.query?.contains("xpost=2") == true {
            let target = URLComponents(url: request.url!, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "url" }?.value
            let id = target?.split(separator: "/").last.map(String.init) ?? ""
            result = ["url": "https://x.com/demo/status/" + id, "title": "Demo", "description": xStrip ? "Post " + id : "Synthetic X preview",
                      "sensitive": false, "xPost": ["handle": "demo", "media": [["image": "/proxy/preview.webp", "alt": "Demo photo"]]] as [String: Any]]
        } else if reactionFixture && path == "/api/notes/translate",
                  body["noteId"] as? String == "synthetic-reaction-sheet", body["targetLang"] as? String == "ja" {
            result = ["text": "翻訳済みのテスト投稿"]
        } else if reactionFixture && path == "/api/clips/list" {
            result = [["id": "testClip", "name": "資料", "isPublic": false] as [String: Any]]
        } else if reactionFixture && ["/api/clips/add-note", "/api/clips/remove-note"].contains(path),
                  body["clipId"] as? String == "testClip", body["noteId"] as? String == "synthetic-reaction-sheet" {
            if path.hasSuffix("add-note") && Self.store.clipped {
                status = 400
                result = ["error": ["code": "ALREADY_CLIPPED"]]
            } else {
                Self.store.clipped = path.hasSuffix("add-note")
                result = [String: String]()
            }
        } else if reactionFixture && path == "/api/notes/state" {
            result = ["isFavorited": Self.store.favorite, "isMutedThread": false]
        } else if reactionFixture && ["/api/notes/favorites/create", "/api/notes/favorites/delete"].contains(path),
                  body["noteId"] as? String == "synthetic-reaction-sheet" {
            Self.store.favorite = path.hasSuffix("/create")
            result = [String: String]()
        } else if peerMirror && path == "/api/gridspace/private-action", body["action"] as? String == "prepare",
                  body["noteId"] as? String == "peerNote2", body["channelId"] as? String == "collision1" {
            result = ["account": ["uri": "https://peer.ios.test/users/actor1"], "canInteract": true,
                      "note": ["id": "peerNote2", "origin": "https://peer.ios.test", "uri": "https://peer.ios.test/notes/peerNote2", "createdAt": "2026-11-16T00:00:00Z",
                               "channelId": "collision1", "files": [], "visibility": "public",
                               "author": ["username": "peer-author", "host": "peer.ios.test"]] as [String: Any]] as [String: Any]
        } else if peerMirror && path == "/api/gridspace/note-menu",
                  body["channelId"] as? String == "collision1", body["noteId"] as? String == "peerNote2" {
            let actor = "https://peer.ios.test/users/actor1"
            let action = body["action"] as? String
            if let action, ["state", "favorite", "clips", "clip-add", "clip-remove"].contains(action),
               body["expectedActorUri"] as? String == actor {
                if action == "favorite" { Self.store.favorite = true }
                result = ["actorUri": actor, "canWrite": true, "isOwn": false, "isFavorited": Self.store.favorite,
                          "isMutedThread": false, "clips": action == "clips" ? [["id": "clip1", "name": "連携資料"]] : []] as [String: Any]
            } else { status = 400; result = ["error": ["code": "INVALID_ACTOR"]] }
        } else if peerMirror && path == "/api/gridspace/renote-target",
                  ProcessInfo.processInfo.arguments.contains("--native-original-retry-fixture"), !Self.store.failedResolution {
            Self.store.failedResolution = true
            status = 503
            result = ["error": ["code": "UNAVAILABLE"]]
        } else if peerMirror && ((path == "/api/gridspace/renote-target" && body["channelId"] as? String == "collision1"
                    && body["noteId"] as? String == "peerNote0") || (path == "/api/notes/show" && body["noteId"] as? String == "original9")) {
            result = ["id": "original9", "createdAt": "2026-11-16T00:00:00Z", "visibility": "public", "text": "ORIGINAL MIXED POST",
                      "user": user, "includeDefault": true, "multiNoteKind": "root"] as [String: Any]
        } else if peerFixture && path == "/api/gridspace/private-file" && linkedImages {
            if body["noteId"] as? String == "peerNote0", body["channelId"] as? String == "collision1",
               ["photo1", "photo2"].contains(body["fileId"] as? String ?? "") {
                result = ["type": "image/webp", "data": Self.animatedWebP.base64EncodedString()]
            } else { status = 400; result = ["error": ["code": "GRIDSPACE_PRIVATE_UNAVAILABLE"]] }
        } else if peerFixture && path == "/api/meta" {
            result = ["features": ["multiNote": true, "multiNotePeer": true]]
        } else if peerFixture && ["/api/gridspace/private-reply", "/api/gridspace/channel-post"].contains(path) {
            let actor = "https://peer.ios.test/users/actor"
            let prepare = body["action"] as? String == "prepare"
            let channel = path.hasSuffix("channel-post")
            let validChannel = crossChannel
                ? body["sourceChannelId"] as? String == "collision1" && body["channelId"] as? String == "second2"
                : body["channelId"] as? String == "collision1"
            let route = channel ? validChannel && body["renoteId"] as? String == "peerNote2"
                : body["conversationUri"] as? String == "https://peer.ios.test/notes/peerNote0" && body["noteId"] as? String == "peerNote0" && body["channelId"] == nil
            if route && (prepare || (body["expectedActorUri"] as? String == actor && body["requestId"] != nil)) {
                result = ["account": ["uri": actor, "username": "peer-actor", "host": "peer.ios.test"],
                          "visibility": "public", "localOnly": true, "canReply": true, "canAttach": false,
                          "maxTextLength": 3000, "createdNoteId": prepare ? NSNull() as Any : "posted"]
            } else { status = 400; result = ["error": ["code": "INVALID_PARAM"]] }
        } else if peerPoll && path == "/api/gridspace/private-action" {
            let actor = "https://composer.ios.test/users/synthetic"
            if body["noteId"] as? String == "peerNote0", body["channelId"] as? String == "collision1",
               body["action"] as? String == "prepare" || (body["action"] as? String == "vote" &&
                 body["expectedActorUri"] as? String == actor && body["choice"] as? Int == 0) {
                if body["action"] as? String == "vote" { Self.store.peerVoted = true }
                result = ["account": ["uri": actor], "canInteract": true, "note": pollNote()]
            } else { status = 400; result = ["error": ["code": "INVALID_PARAM"]] }
        } else if peerFixture && path == "/api/gridspace/private-action" {
            let actor = "https://peer.ios.test/users/actor"
            let action = body["action"] as? String
            if body["noteId"] as? String == "peerNote1", body["channelId"] as? String == "collision1",
               action == "prepare" || body["expectedActorUri"] as? String == actor {
                if let value = body["reaction"] as? String {
                    if action == "add-reaction" { Self.store.peerReactions = [value] }
                    if action == "remove-reaction" { Self.store.peerReactions.removeAll() }
                }
                result = ["canInteract": true, "account": ["uri": actor], "note": [
                    "id": "peerNote1", "origin": "https://peer.ios.test", "createdAt": "2026-11-16T00:00:00Z",
                    "channelId": NSNull(), "text": "PEER CHANNEL NOTE peerNote1", "files": [],
                    "channelPlacements": [["origin": "https://peer.ios.test", "channelId": "collision1", "state": "active"]],
                    "author": ["username": "peer-author", "host": "peer.ios.test", "name": "Synthetic peer author"],
                    "extendedReactions": true, "myReactions": Self.store.peerReactions,
                    "reactionPreviews": Self.store.peerReactions.map { ["reaction": $0, "account": [
                        "uri": actor, "username": "actor", "host": "peer.ios.test", "avatarUrl": originURL("synthetic-animated.gif")
                    ]] as [String: Any] },
                    "reactions": Dictionary(uniqueKeysWithValues: Self.store.peerReactions.map { ($0, 1) })
                ] as [String: Any]] as [String: Any]
            } else { status = 400; result = ["error": ["code": "GRIDSPACE_ACTION_UNAVAILABLE"]] }
        } else if peerFixture && path == "/api/channels/my-favorites" {
            result = feedFavorites ? [["id": "collision1", "name": "音楽"]] : []
        } else if feedFavorites && path == "/api/channels/search" {
            result = [["id": "collision1", "name": "音楽"], ["id": "other2", "name": "写真・動画"]]
        } else if feedFavorites && path == "/api/gridspace/channels" {
            var channels = [["id": "collision1", "name": "雑談"]]
            if body["list"] as? String == "search" {
                channels.append(["id": "second2", "name": "読書会"])
            }
            result = ["origin": "https://peer.ios.test", "channels": channels, "next": NSNull()]
        } else if peerFixture && ["/api/channels/search", "/api/gridspace/channels", "/api/gridspace/private-notes", "/api/channels/timeline"].contains(path) {
            let channel: [String: Any] = ["id": "collision1", "name": path == "/api/channels/search" ? "Synthetic local music" : "Synthetic peer music", "isSensitive": false, "isArchived": false]
            if path == "/api/channels/search" { result = [channel] }
            else if path == "/api/gridspace/channels" {
                if ProcessInfo.processInfo.arguments.contains("--native-peer-permission-fixture") {
                    status = 403; result = ["error": ["code": "PERMISSION_DENIED"]]
                } else {
                    var channels = [channel]
                    if crossChannel { channels.append(["id": "second2", "name": "Synthetic peer second", "isSensitive": false, "isArchived": false]) }
                    result = ["origin": "https://peer.ios.test", "channels": channels, "next": NSNull()]
                }
            } else if path == "/api/channels/timeline" {
                result = [["id": "localNote1", "createdAt": "2026-11-16T00:00:00Z", "visibility": "public", "channelId": "collision1", "text": "LOCAL CHANNEL NOTE", "user": user]]
            } else if body["mode"] as? String == "validate" && ProcessInfo.processInfo.arguments.contains("--native-peer-revocation-fixture") {
                status = 400; result = ["error": ["code": "GRIDSPACE_PRIVATE_UNAVAILABLE"]]
            } else {
                let mode = body["mode"] as? String
                let firstPage = mode == "channel" && body["cursor"] == nil
                let ids: [String]
                switch mode {
                case "validate": ids = body["ids"] as? [String] ?? []
                case "show": ids = [body["noteId"] as? String].compactMap { $0 }
                case "context": ids = []
                default: ids = firstPage ? (0..<10).map { "peerNote\($0)" } : ["peerNote10", "peerNote11"]
                }
                let rows = mixedOrigins && firstPage ? ["localNew"] + Array(ids.dropLast()) : ids
                let notes = rows.map { id -> [String: Any] in
                    if mixedOrigins && id == "localNew" {
                        var placed = localPlacement
                        placed["origin"] = "https://composer.ios.test"
                        placed["uri"] = originURL("notes/localNew")
                        placed["author"] = ["username": "author", "host": "composer.ios.test"]
                        return placed
                    }
                    var note: [String: Any] = ["id": id, "origin": "https://peer.ios.test", "createdAt": "2026-11-16T00:00:00Z", "text": "PEER CHANNEL NOTE " + id,
                     "channelId": "collision1", "files": [], "author": ["username": "peer-author", "host": "peer.ios.test", "name": "Synthetic peer author"]]
                    note["visibility"] = "public"
                    if crossChannel && id == "peerNote2" { note["canQuoteOutside"] = true }
                    if peerMirror && id == "peerNote2" {
                        note["uri"] = "https://peer.ios.test/notes/peerNote2"
                        note["canQuoteOutside"] = true
                    }
                    if id == "peerNote1" {
                        if videoFixture { note["text"] = "https://album.example/sunset" }
                        if xPreview {
                            note["text"] = xStrip
                                ? (42...46).map { "[X\($0)](https://twitter.com/demo/status/\($0)?s=20)" }.joined(separator: " ")
                                : "https://twitter.com/demo/status/42?s=20"
                        }
                        note["extendedReactions"] = true; note["myReactions"] = Self.store.peerReactions
                        note["reactions"] = Dictionary(uniqueKeysWithValues: Self.store.peerReactions.map { ($0, 1) })
                    }
                    if id == "peerNote0" || id == "peerNote1" {
                        note["channelId"] = NSNull()
                        note["channelPlacements"] = [["origin": "https://peer.ios.test", "channelId": "collision1", "state": "active"]]
                    }
                    if id == "peerNote0" {
                        if peerPoll { return pollNote() }
                        if videoFixture {
                            note["files"] = [["id": "clip1", "name": "sunset.mp4", "type": "video/mp4",
                                              "size": (videoData?.count ?? 0) + (largeVideo ? videoPadding : 0), "isSensitive": false] as [String: Any]]
                            return note
                        }
                        if linkedImages {
                            let photos = [
                                ["id": "photo1", "name": "first.webp", "type": "image/webp", "size": 0, "isSensitive": false],
                                ["id": "photo2", "name": "second.webp", "type": "image/webp", "isSensitive": false],
                            ] as [[String: Any]]
                            note["files"] = singlePhoto ? Array(photos.prefix(1)) : photos
                            return note
                        }
                        if peerMirror {
                            let canonical = originURL("notes/original9")
                            note["uri"] = canonical
                            note["channelPlacements"] = [["origin": "https://peer.ios.test", "channelId": "collision1", "state": "active",
                                "canonicalUri": canonical, "isArchived": false, "allowRenoteToExternal": true] as [String: Any]]
                            return note
                        }
                        note["multiNoteKind"] = "root"
                        note["includeDefault"] = false
                        note["localOnly"] = true
                        note["uri"] = "https://peer.ios.test/notes/peerNote0"
                        note["channelPlacements"] = [["origin": "https://peer.ios.test", "channelId": "collision1", "state": "active",
                            "canonicalUri": "https://peer.ios.test/notes/peerNote0", "isArchived": false, "allowRenoteToExternal": false] as [String: Any]]
                    }
                    return note
                }
                result = ["notes": notes, "cursor": firstPage ? "opaque+peer/cursor=" as Any : NSNull(), "observedAt": "2026-11-16T00:00:00.000Z"]
            }
        } else if path.hasPrefix("/api/miauth/") {
            result = ["ok": true, "token": "synthetic-offline-compose-token", "user": user]
        } else if path == "/api/i" { user["pinnedNoteIds"] = [String](); result = user }
        else if notificationFixture && path == "/api/i/notifications" {
            let samples: [(String, String, String)] = [
                ("reaction", "こはる :synthetic_animation:", "今日は少し遠回りして帰ろう。"),
                ("renote", "なつ", "週末の写真をまとめました。"),
                ("reply", "あおい", "そのお店、わたしも気になってました ☕️"),
                ("follow", "ましろ", ""),
                ("mention", "はる", "またみんなで集まりたいね。"),
                ("reaction", "そら", "おはようございます 🌿"),
                ("app", "ぐりすぺ", "新しいお知らせがあります。")
            ]
            let rows: [[String: Any]] = samples.enumerated().map { index, sample in
                var person = user
                person["id"] = "notification-person-\(index)"; person["name"] = sample.1
                person["emojis"] = ["synthetic_animation": originURL("synthetic-animated.gif")]
                var row: [String: Any] = ["id": "notification-\(index)", "type": sample.0, "user": person,
                    "createdAt": ISO8601DateFormatter().string(from: Date().addingTimeInterval(Double(-index * 180 - 60)))]
                if sample.0 == "app" { row["header"] = "ぐりすぺからのお知らせ"; row["body"] = sample.2 }
                else if sample.0 != "follow" {
                    var note = reactionNote("notification-note-\(index)")
                    note["text"] = sample.2
                    note["reactionEmojis"] = ["synthetic_animation@.": originURL("synthetic-animated.gif")]
                    if sample.0 == "mention" { note["cw"] = "映画の感想（ネタバレあり）"; note["text"] = "SYNTHETIC HIDDEN SPOILER" }
                    row["note"] = note
                    if sample.0 == "reaction" { row["reaction"] = index == 0 ? ":synthetic_animation@.:" : "💚" }
                }
                return row
            }
            let types = body["includeTypes"] as? [String]
            result = body["untilId"] == nil ? rows.filter { types == nil || types!.contains($0["type"] as! String) } : []
        }
        else if notificationFixture && path == "/api/notifications/mark-all-as-read" {
            Self.store.notificationRead = true; status = 204; result = [String: String]()
        }
        else if notificationFixture && path == "/api/notes/show" { result = reactionNote(body["noteId"] as? String ?? "notification-note-0") }
        else if notificationFixture && path == "/api/users/show" {
            var person = user; person["id"] = body["userId"] ?? "notification-person-3"; person["name"] = "ましろ"
            result = person
        }
        else if notificationFixture && path == "/api/users/notes" { result = [] as [[String: Any]] }
        else if path == "/api/users/show", ProcessInfo.processInfo.arguments.contains("--native-name-emoji-fixture") { result = user }
        else if path == "/api/users/notes", ProcessInfo.processInfo.arguments.contains("--native-name-emoji-fixture") { result = [reactionNote()] }
        else if path == "/api/drive/files/create" {
            let multipart = String(decoding: data, as: UTF8.self)
            func field(_ name: String) -> String {
                multipart.components(separatedBy: "name=\"\(name)\"\r\n\r\n").dropFirst().first?.components(separatedBy: "\r\n--").first ?? ""
            }
            let id = "synthetic-file-\(Self.store.files.count + 1)"
            let file: [String: Any] = ["id": id, "name": field("name"), "comment": field("comment"), "isSensitive": field("isSensitive") == "true",
                "type": "image/png", "userId": "synthetic-composer", "url": originURL("/synthetic.png"), "size": data.count]
            Self.store.files[id] = file; result = file
        } else if path == "/api/drive/files/show", let id = body["fileId"] as? String, let file = Self.store.files[id] { result = file }
        else if path == "/api/drive/stream" { result = Array(Self.store.files.values) }
        else if path == "/api/notes/extended-reactions/show" {
            result = (body["noteIds"] as? [String] ?? []).map { id -> [String: Any] in
                ["noteId": id, "reactions": reactionCounts(),
                 "reactionEmojis": ["synthetic_animation@.": originURL("synthetic-animated.gif")],
                 "myReaction": Self.store.primaryReaction as Any? ?? NSNull(), "myReactions": reactionFixture ? Self.store.reactions : [], "complete": true, "shared": false]
            }
        } else if reactionFixture && ["/api/notes/extended-reactions/list", "/api/notes/reactions"].contains(path) {
            let value = body["type"] as? String ?? ""
            var actors: [[String: Any]] = Self.store.reactions.contains(where: { ClientEmojiSearch.equivalent($0, value) }) ? [user] : []
            if avatarFixture && value == "👍" {
                actors += [["id": "synthetic-other", "username": "other", "avatarUrl": originURL("synthetic-animated.gif")],
                           ["id": "synthetic-peer", "username": "peer", "host": "peer.ios.test", "avatarUrl": originURL("synthetic-animated.gif")]]
            }
            if (Self.store.liveOther[value] ?? 0) > 0 {
                actors.append(["id": Self.store.livePhase == 1 ? "live-first" : "live-second", "username": Self.store.livePhase == 1 ? "live-first" : "live-second", "avatarUrl": originURL("synthetic-animated.gif")])
            }
            result = actors.enumerated().map { index, actor in ["id": "synthetic-row-\(index)", "type": value, "user": actor] as [String: Any] }
        } else if mixedOrigins && path == "/api/notes/show" && body["noteId"] as? String == "localNew" {
            var local = localPlacement
            local["user"] = user
            result = local
        } else if reactionFixture && path == "/api/notes/show" {
            let id = body["noteId"] as? String ?? "synthetic-reaction-sheet"
            result = Self.store.notes.first { $0["id"] as? String == id } ?? reactionNote(id)
        }
        else if reactionFixture && ["/api/notes/reactions/create", "/api/notes/extended-reactions/create"].contains(path) {
            let raw = body["reaction"] as? String ?? "❤"
            let value = ClientEmojiSearch.localName(raw).map { ":" + $0 + "@.:" } ?? raw
            if path == "/api/notes/reactions/create" { Self.store.reactions = [] }
            if Self.store.reactions.isEmpty { Self.store.primaryReaction = value }
            if !Self.store.reactions.contains(value) { Self.store.reactions.append(value) }
            status = 204; result = [String: String]()
        } else if reactionFixture && ["/api/notes/reactions/delete", "/api/notes/extended-reactions/delete"].contains(path) {
            let raw = body["reaction"] as? String ?? Self.store.primaryReaction ?? ""
            let value = ClientEmojiSearch.localName(raw).map { ":" + $0 + "@.:" } ?? raw
            Self.store.reactions.removeAll { $0 == value }
            if Self.store.primaryReaction == value { Self.store.primaryReaction = nil }
            status = 204; result = [String: String]()
        } else if path == "/api/notes/create" {
            var note: [String: Any] = ["id": "synthetic-post-\(Self.store.notes.count + 1)", "createdAt": "2026-11-16T00:00:00Z",
                "visibility": body["visibility"] ?? "public", "text": body["text"] ?? "", "user": user]
            note["files"] = (body["fileIds"] as? [String] ?? []).compactMap { Self.store.files[$0] }
            if ProcessInfo.processInfo.arguments.contains("--quick-renote-fixture") {
                guard body["visibility"] as? String == "home", body["localOnly"] as? Bool == true,
                      body["renoteId"] as? String == "synthetic-reaction-sheet", body["text"] == nil,
                      body["channelId"] == nil, body["channelIds"] == nil, body["channelTargets"] == nil,
                      body["fileIds"] == nil, body["replyId"] == nil, body["cw"] == nil else {
                    client?.urlProtocol(self, didFailWithError: URLError(.badURL)); return
                }
                note["text"] = nil
                note["localOnly"] = true
                note["renoteId"] = "synthetic-reaction-sheet"
                note["renote"] = reactionNote()
                result = ["createdNote": note]
            } else if peerFixture {
                if body["text"] as? String == "Peer only", body["includeDefault"] as? Bool == false,
                   body["localOnly"] as? Bool == true, body["channelIds"] as? [String] == [],
                   body["channelTargets"] as? [[String: String]] == [["origin": "https://peer.ios.test", "channelId": "collision1"]],
                   UUID(uuidString: body["clientRequestId"] as? String ?? "") != nil {
                    note["includeDefault"] = false
                    note["localOnly"] = true
                    note["multiNoteKind"] = "root"
                    result = ["createdNote": note]
                } else if crossChannel, body["gridspaceQuote"] as? String == "https://composer.ios.test/gridspace/private?noteId=peerNote2&channelId=collision1",
                   body["renoteId"] == nil, body["includeDefault"] as? Bool == false, body["localOnly"] as? Bool == true,
                   body["channelIds"] as? [String] == ["collision1"], body["text"] as? String == "Quote" {
                    note["includeDefault"] = false
                    note["localOnly"] = true
                    note["gridspaceQuote"] = body["gridspaceQuote"]
                    result = ["createdNote": note]
                } else if reactionFixture, body["renoteId"] as? String == "synthetic-reaction-sheet",
                   body["channelId"] as? String == "collision1", body["localOnly"] as? Bool == true,
                   body["visibility"] as? String == "public", body["includeDefault"] == nil, body["clientRequestId"] == nil,
                   body["channelIds"] == nil, body["channelTargets"] == nil, body["text"] == nil, body["replyId"] == nil {
                    note["includeDefault"] = false
                    note["localOnly"] = true
                    note["channelId"] = "collision1"
                    note["channel"] = ["id": "collision1", "allowRenoteToExternal": true]
                    note["text"] = nil
                    note["renoteId"] = "synthetic-reaction-sheet"
                    note["renote"] = reactionNote()
                    result = ["createdNote": note]
                } else if reactionFixture, body["renoteId"] as? String == "synthetic-reaction-sheet",
                   body["includeDefault"] as? Bool == false, body["localOnly"] as? Bool == true,
                   body["channelId"] == nil, body["replyId"] == nil,
                   UUID(uuidString: body["clientRequestId"] as? String ?? "") != nil,
                   let ids = body["channelIds"] as? [String], let targets = body["channelTargets"] as? [[String: String]],
                   ids.isEmpty, targets == [["origin": "https://peer.ios.test", "channelId": "collision1"]], body["text"] as? String == "Quote" {
                    note["includeDefault"] = false
                    note["localOnly"] = true
                    note["multiNoteKind"] = "root"
                    note["renoteId"] = "synthetic-reaction-sheet"
                    note["renote"] = reactionNote()
                    result = ["createdNote": note]
                } else if peerMirror, body["renoteId"] as? String == "original9", body["text"] as? String == "Quote" {
                    note["renoteId"] = "original9"
                    result = ["createdNote": note]
                } else if body["includeDefault"] as? Bool == false, body["localOnly"] as? Bool == true,
                   body["channelTargets"] as? [[String: String]] == [["origin": "https://peer.ios.test", "channelId": "collision1"]],
                   body["gridspaceQuote"] as? String == "https://peer.ios.test/notes/peerNote0?gridspaceChannelOrigin=https%3A%2F%2Fpeer.ios.test&gridspaceChannelId=collision1",
                   UUID(uuidString: body["clientRequestId"] as? String ?? "") != nil {
                    note["includeDefault"] = false
                    note["localOnly"] = true
                    result = ["createdNote": note]
                } else if body["includeDefault"] as? Bool == true, body["channelIds"] as? [String] == ["collision1"],
                   body["channelTargets"] as? [[String: String]] == [["origin": "https://peer.ios.test", "channelId": "collision1"]],
                   UUID(uuidString: body["clientRequestId"] as? String ?? "") != nil {
                    note["includeDefault"] = true
                    note["text"] = "MULTI POST VERIFIED"
                    Self.store.notes.insert(note, at: 0); result = ["createdNote": note]
                } else { status = 400; result = ["error": ["code": "INVALID_NOTE_PLACEMENT"]] }
            } else { Self.store.notes.insert(note, at: 0); result = ["createdNote": note] }
        } else if path.hasSuffix("timeline") {
            if ProcessInfo.processInfo.arguments.contains("--native-retained-timeline-fixture") {
                Self.store.timelineReads[path, default: 0] += 1
                let read = Self.store.timelineReads[path]!
                let start = (body["untilId"] as? String).flatMap { Int($0.split(separator: "-").last ?? "") }.map { $0 + 1 } ?? 0
                let rows: [[String: Any]] = (min(start, 60)..<min(start + 30, 60)).map { index in
                    let feed = path.split(separator: "/").last.map(String.init) ?? "timeline"
                    var note = reactionNote("retained-\(feed)-\(read)-\(index)")
                    note["text"] = "Synthetic retained \(feed) read \(read) row \(index)"
                    return note
                }
                result = body["untilId"] == nil ? Self.store.notes + rows : rows
            } else if ProcessInfo.processInfo.arguments.contains("--native-channel-renote-fixture") {
                result = [reactionNote("channel-rn"), reactionNote("peer-quote")]
            } else if ProcessInfo.processInfo.arguments.contains("--native-time-fixture") {
                result = [reactionNote("now"), reactionNote("minutes"), reactionNote("hours")]
            } else if ProcessInfo.processInfo.arguments.contains("--native-pure-renote-fixture") {
                result = [reactionNote("synthetic-pure-renote"), reactionNote()]
            } else { result = reactionFixture ? [reactionNote(), reactionNote("synthetic-reaction-sheet-second")] : Self.store.notes }
        }
        else if path == "/api/emojis" {
            if ProcessInfo.processInfo.arguments.contains("--native-emoji-catalog-offline-fixture") {
                client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet)); return
            }
            var emojis = reactionFixture || notificationFixture ? [animationEmoji()] : []
            if ProcessInfo.processInfo.arguments.contains("--native-emoji-grid-fixture") {
                for index in 0..<240 {
                    var item = animationEmoji()
                    item["name"] = "grid_\(index)"
                    item["aliases"] = []
                    item["category"] = "テスト用"
                    item["url"] = originURL(index.isMultiple(of: 2) ? "synthetic-animated.gif" : "synthetic-updated.webp")
                    if index == 0 { item["roleIdsThatCanBeUsedThisEmojiAsReaction"] = ["unavailable"] }
                    if index == 1 { item["isSensitive"] = true }
                    emojis.append(item)
                }
            }
            result = ["emojis": emojis]
        }
        else if path == "/api/emoji" { result = animationEmoji() }
        else { client?.urlProtocol(self, didFailWithError: URLError(.resourceUnavailable)); return }
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!
        let responseData = status == 204 ? Data() : try! JSONSerialization.data(withJSONObject: result)
        let deliver: @Sendable () -> Void = { [self] in
            deliveryLock.lock(); defer { deliveryLock.unlock() }
            guard !stopped else { return }
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: responseData); client?.urlProtocolDidFinishLoading(self)
        }
        if reactionFixture && ProcessInfo.processInfo.arguments.contains("--native-reaction-delay-fixture") && (path.hasSuffix("reactions/create") || path.hasSuffix("reactions/delete")) {
            DispatchQueue.global().asyncAfter(deadline: .now() + 4, execute: deliver)
        } else { deliver() }
    }
    static func requestData(_ request: URLRequest) -> Data {
        var data = request.httpBody ?? Data()
        if data.isEmpty, let stream = request.httpBodyStream {
            stream.open(); defer { stream.close() }
            var bytes = [UInt8](repeating: 0, count: 16 * 1024)
            while stream.hasBytesAvailable { let count = stream.read(&bytes, maxLength: bytes.count); if count <= 0 { break }; data.append(bytes, count: count) }
        }
        return data
    }
    private func animationEmoji() -> [String: Any] {
        ["name": "synthetic_animation", "aliases": ["animation", "joy"], "url": originURL(Self.store.livePhase >= 3 ? "synthetic-updated.webp" : "synthetic-animated.gif"), "roleIdsThatCanBeUsedThisEmojiAsReaction": []]
    }
    private func originURL(_ path: String) -> String { Self.origin.url.appendingPathComponent(path).absoluteString }
    override func stopLoading() { deliveryLock.lock(); stopped = true; deliveryLock.unlock() }
}
#endif
