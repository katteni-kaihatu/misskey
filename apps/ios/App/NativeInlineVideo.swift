// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import AVKit
import Combine
import GridSpaceCore
import SwiftUI

enum NativeVideo {
    static func mime(_ type: String?, name: String, url: String?) -> String? {
        let mime = (type ?? "").components(separatedBy: ";")[0].trimmingCharacters(in: .whitespaces).lowercased()
        if mime.hasPrefix("video/") { return mime }
        guard ["", "application/octet-stream", "application/mp4"].contains(mime),
              mime == "application/mp4" || name.lowercased().hasSuffix(".mp4") ||
              url.flatMap(URL.init(string:))?.pathExtension.lowercased() == "mp4" else { return nil }
        return "video/mp4"
    }

    static func asset(_ url: URL) -> AVURLAsset {
        AVURLAsset(url: url, options: [
            AVURLAssetHTTPCookiesKey: [HTTPCookie](),
            AVURLAssetHTTPUserAgentKey: NativeHTTP.userAgent,
            AVURLAssetReferenceRestrictionsKey: AVAssetReferenceRestrictions.forbidAll.rawValue
        ])
    }
}

extension ClientFile {
    var isVideo: Bool { NativeVideo.mime(type, name: name, url: url) != nil }
}

struct NativeInlineVideo: View {
    enum Source {
        case remote(URL)
        case peer(NativePeerFile, NativeClientSession, revoked: () -> Void)
    }
    let source: Source
    let label: String
    var poster: URL? = nil
    var identifier = "native-video-play"
    var duration: Int? = nil
    let fallback: () -> Void
    @Environment(\.scenePhase) private var phase
    @Environment(\.nativeVideoFocus) private var focus
    @StateObject private var movie = NativeMoviePlayback()

    var body: some View {
        Button {
            if let focus { focus.expand(movie) }
            else { movie.setMode(.fullscreen) }
        } label: {
            ZStack {
                Color.black
                if let player = movie.player, movie.mode == .muted {
                    NativeMovieSurface(player: player).allowsHitTesting(false)
                    HStack(spacing: 5) {
                        Image(systemName: "speaker.slash.fill")
                        if let seconds = duration { timeLabel(seconds) }
                    }
                    .font(.caption2.bold()).padding(.horizontal, 8).padding(.vertical, 5)
                    .background(.black.opacity(0.65), in: Capsule())
                    .padding(8).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
                } else {
                    if let poster {
                        NativeRemoteImage(url: poster, fill: false, placeholder: "film")
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                    } else {
                        LinearGradient(colors: [Color(white: 0.19), Color(white: 0.065)], startPoint: .top, endPoint: .bottom)
                    }
                    Image(systemName: "play.fill").font(.title2).padding(17)
                        .background(.black.opacity(0.62), in: Circle())
                        .overlay(Circle().stroke(.white.opacity(0.7)))
                    if poster == nil {
                        Text(verbatim: label).font(.caption).lineLimit(1).truncationMode(.middle)
                            .padding(12).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
                    } else if let duration {
                        timeLabel(duration).padding(4).background(.black.opacity(0.7), in: Capsule())
                            .padding(6).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
                    }
                }
            }.foregroundStyle(.white).contentShape(Rectangle())
        }
        .buttonStyle(.plain).accessibilityLabel("動画を全画面で再生、" + label)
        .accessibilityValue(movie.mutedPlayback ? "ミュートで再生中" : "")
        .accessibilityIdentifier(identifier)
        .clipShape(RoundedRectangle(cornerRadius: 12))
        .background(NativeVideoPresenter(movie: movie.mode == .fullscreen ? movie : nil, close: close, fallback: fallback))
        .onGeometryChange(for: CGRect.self) { $0.frame(in: .global).integral } action: { frame in
            movie.frame = frame
            if movie.appeared { focus?.update(movie, frame: frame) }
        }
        .onAppear {
            movie.setSuspended(phase != .active)
            movie.appeared = true
            focus?.update(movie, frame: movie.frame)
        }
        .onDisappear {
            movie.appeared = false
            if let focus { focus.remove(movie) }
            else { movie.setMode(.off) }
        }
        .onChange(of: phase) { movie.setSuspended($0 != .active) }
        .task(id: movie.request) { await movie.load(source) }
    }

    private func close() {
        if let focus { focus.collapse(movie) }
        else { movie.setMode(.off) }
    }

    private func timeLabel(_ seconds: Int) -> some View {
        Text(String(format: "%d:%02d", seconds / 60, seconds % 60)).font(.caption2.monospacedDigit())
    }
}

/// The row owns the player, including the resource loader and any in-flight
/// request. Changing presentation keeps the same item and playhead.
@MainActor
final class NativeMoviePlayback: ObservableObject {
    enum Mode { case off, muted, fullscreen, audio }
    @Published private(set) var mode = Mode.off
    @Published private(set) var player: AVPlayer?
    @Published private(set) var failed = false
    @Published private(set) var request: UUID?
    @Published private(set) var mutedPlayback = false
    var frame = CGRect.zero
    var appeared = false
    private var playback: NativePeerPlayback?
    private var stream: NativePeerVideoStream?
    private var subscriptions = Set<AnyCancellable>()

    private var suspended = false

    // Keep the player across interruptions. Only silent timeline playback resumes automatically.
    func setSuspended(_ value: Bool) {
        guard suspended != value else { return }
        suspended = value
        guard let player else { return }
        if value { player.pause() }
        else if mode == .muted { resume(player) }
    }

    func setMode(_ value: Mode) {
        guard mode != value else { return }
        mode = value
        if value == .off {
            releasePlayer()
            failed = false
            request = nil
        } else if let player {
            player.isMuted = value == .muted
            updateStatus(player)
            resume(player)
        } else if request == nil || (failed && value == .fullscreen) {
            retry()
        }
    }

    func retry() {
        failed = false
        request = UUID()
    }

    private func resume(_ player: AVPlayer) {
        guard !suspended else { return }
        if let duration = player.currentItem?.duration.seconds, duration.isFinite, duration > 0,
           player.currentTime().seconds >= duration - 0.01 { player.seek(to: .zero) }
        player.play()
    }

    private func releasePlayer() {
        subscriptions.removeAll()
        player?.pause()
        player?.replaceCurrentItem(with: nil)
        player = nil
        playback = nil
        stream?.invalidate()
        stream = nil
        mutedPlayback = false
    }

    private func updateStatus(_ player: AVPlayer) {
        mutedPlayback = mode == .muted && player.isMuted && player.timeControlStatus == .playing
    }

    private func fail() {
        releasePlayer()
        failed = true
    }

    private func observe(_ player: AVPlayer, item: AVPlayerItem) {
        player.publisher(for: \.timeControlStatus).receive(on: RunLoop.main)
            .sink { [weak self, weak player] _ in
                guard let player, self?.player === player else { return }
                self?.updateStatus(player)
            }.store(in: &subscriptions)
        item.publisher(for: \.status).receive(on: RunLoop.main)
            .sink { [weak self] status in if status == .failed { self?.fail() } }
            .store(in: &subscriptions)
        NotificationCenter.default.publisher(for: AVPlayerItem.failedToPlayToEndTimeNotification, object: item)
            .receive(on: RunLoop.main).sink { [weak self] _ in self?.fail() }.store(in: &subscriptions)
        NotificationCenter.default.publisher(for: AVPlayerItem.didPlayToEndTimeNotification, object: item)
            .receive(on: RunLoop.main).sink { [weak self, weak player] _ in
                guard self?.mode == .muted, self?.suspended == false, let player, self?.player === player else { return }
                player.seek(to: .zero)
                player.play()
            }.store(in: &subscriptions)
    }

    func load(_ source: NativeInlineVideo.Source) async {
        guard let token = request, player == nil, !failed else { return }
        do {
            if mode == .muted {
                // Avoid opening media connections for rows passing by during a flick.
                try await Task.sleep(for: .milliseconds(180))
            }
            guard request == token, !Task.isCancelled else { return }
            let asset: AVURLAsset
            switch source {
            case .remote(let url):
                asset = NativeVideo.asset(url)
            case .peer(let file, let session, let revoked):
                let revision = session.revision
                guard session.signedIn, session.accepts(revision) else { throw ClientAPIError.invalidResponse }
                if file.dedicated {
                    guard let url = file.direct else { throw ClientAPIError.invalidResponse }
                    asset = NativeVideo.asset(url)
                } else if file.requiresVideoStream {
                    let api = session.api
                    let provider = try NativePeerVideoStream(file: file, fetch: { offset in
                        try await api.peerVideo(file, offset: offset)
                    }, revoked: revoked)
                    stream = provider
                    asset = provider.asset()
                } else {
                    let data = try await session.api.peerFile(file)
                    guard request == token, !Task.isCancelled, session.accepts(revision) else { return }
                    let provider = try NativePeerPlayback(data: data, mime: file.videoMime ?? file.file.type ?? "")
                    playback = provider
                    asset = provider.asset()
                }
            }
            guard try await asset.load(.isPlayable) else { throw ClientAPIError.invalidResponse }
            try Task.checkCancellation()
            guard request == token else { return }
            let item = AVPlayerItem(asset: asset)
            item.preferredForwardBufferDuration = 5
            let video = AVPlayer(playerItem: item)
            video.allowsExternalPlayback = false
            video.isMuted = mode == .muted
            player = video
            observe(video, item: item)
            if !suspended { video.play() }
        } catch {
            guard request == token, !Task.isCancelled else { return }
            if case .peer(_, _, let revoked) = source, NativePeerFile.revoked(error) { revoked(); return }
            fail()
        }
    }
}

/// Audio attachments keep their existing sheet and native controls.
struct NativeVideoPlayback: View {
    let source: NativeInlineVideo.Source
    let failed: () -> Void
    @Environment(\.scenePhase) private var phase
    @StateObject private var movie = NativeMoviePlayback()
    var body: some View {
        Group {
            if let player = movie.player { VideoPlayer(player: player) }
            else { ProgressView() }
        }
        .onChange(of: phase) { movie.setSuspended($0 != .active) }
        .task {
            movie.setSuspended(phase != .active)
            movie.setMode(.audio)
            await movie.load(source)
        }
        .onChange(of: movie.failed) { if $0 { failed() } }
        .onDisappear { movie.setMode(.off) }
    }
}
