// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import AVFoundation
import SwiftUI

/// Keep the timeline visible underneath. A regular fullScreenCover would
/// trigger the linked timeline's privacy cleanup and remove the presenting row.
struct NativeVideoPresenter: UIViewControllerRepresentable {
    let movie: NativeMoviePlayback?
    let close: () -> Void
    let fallback: () -> Void

    func makeUIViewController(context: Context) -> UIViewController { UIViewController() }

    func updateUIViewController(_ parent: UIViewController, context: Context) {
        guard let movie else {
            if let movie = parent.presentedViewController as? UIHostingController<NativeMovieViewer>,
               !movie.isBeingDismissed { movie.dismiss(animated: true) }
            return
        }
        guard parent.presentedViewController == nil, parent.view.window != nil else { return }
        let viewer = NativeMovieViewer(movie: movie, close: close, fallback: { [weak parent] in
            parent?.presentedViewController?.dismiss(animated: true, completion: fallback)
            close()
        })
        let controller = UIHostingController(rootView: viewer)
        controller.view.backgroundColor = .clear
        controller.modalPresentationStyle = .overFullScreen
        controller.modalTransitionStyle = .crossDissolve
        parent.present(controller, animated: true)
    }

    static func dismantleUIViewController(_ parent: UIViewController, coordinator: ()) {
        if let movie = parent.presentedViewController as? UIHostingController<NativeMovieViewer> {
            movie.dismiss(animated: false)
        }
    }
}

private struct NativeMovieViewer: View {
    @ObservedObject var movie: NativeMoviePlayback
    let close: () -> Void
    let fallback: () -> Void
    @GestureState private var drag: CGFloat = 0
    @State private var controls = true
    @Environment(\.scenePhase) private var phase

    var body: some View {
        GeometryReader { geo in
            let progress = min(1, drag / max(1, geo.size.height * 0.5))
            ZStack {
                Color.black.opacity(1 - 0.75 * progress).ignoresSafeArea()
                ZStack {
                    if movie.failed {
                        VStack(spacing: 20) {
                            Image(systemName: "exclamationmark.circle").font(.largeTitle)
                            Text("動画を再生できませんでした")
                            Button("再試行") { movie.retry() }.buttonStyle(.bordered)
                            Button("元のファイルを開く", action: fallback)
                        }
                    } else if let player = movie.player {
                        NativeMovieControls(player: player, visible: $controls)
                    } else { ProgressView("読み込み中").tint(.white) }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Color.black.ignoresSafeArea())
                .scaleEffect(1 - progress * 0.18)
                .offset(y: drag)
                if controls {
                    VStack {
                        HStack {
                            Button(action: close) {
                                Image(systemName: "xmark").font(.system(size: 17, weight: .semibold))
                                    .frame(width: 44, height: 44).background(.black.opacity(0.55), in: Circle())
                            }.accessibilityLabel("動画を閉じる").accessibilityIdentifier("native-video-close")
                            Spacer()
                        }.padding(.leading, 14).padding(.top, 8)
                        Spacer()
                    }.opacity(1 - progress)
                }
            }
            .contentShape(Rectangle())
            .simultaneousGesture(DragGesture(minimumDistance: 16)
                .updating($drag) { value, state, transaction in
                    guard value.startLocation.y < geo.size.height - 90,
                          value.translation.height > abs(value.translation.width) else { return }
                    transaction.animation = nil
                    state = value.translation.height
                }
                .onEnded { value in
                    guard value.startLocation.y < geo.size.height - 90,
                          value.translation.height > abs(value.translation.width) else { return }
                    if value.translation.height > 110 || value.predictedEndTranslation.height > 230 { close() }
                })
        }
        .foregroundStyle(.white)
        .tint(.white)
        .preferredColorScheme(.dark)
        .accessibilityAction(.escape, close)
        .onChange(of: movie.failed) { if $0 { controls = true } }
        .onChange(of: phase) { if $0 == .background { close() } }
    }
}

final class NativeMovieLayer: UIView {
    override class var layerClass: AnyClass { AVPlayerLayer.self }
    var video: AVPlayerLayer { layer as! AVPlayerLayer }
}

struct NativeMovieSurface: UIViewRepresentable {
    let player: AVPlayer
    func makeUIView(context: Context) -> NativeMovieLayer {
        let view = NativeMovieLayer()
        view.video.videoGravity = .resizeAspect
        return view
    }
    func updateUIView(_ view: NativeMovieLayer, context: Context) { view.video.player = player }
    static func dismantleUIView(_ view: NativeMovieLayer, coordinator: ()) { view.video.player = nil }
}

struct NativeMovieControls: View {
    let player: AVPlayer
    @Binding var visible: Bool
    @State private var muted = false
    @State private var playing = true
    @State private var waiting = true
    @State private var position = 0.0
    @State private var duration = 0.0
    @State private var seeking = false
    @State private var lastInteraction = Date()
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @Environment(\.scenePhase) private var phase

    var body: some View {
        ZStack {
            NativeMovieSurface(player: player)
                .ignoresSafeArea().allowsHitTesting(false)
            Color.clear.contentShape(Rectangle()).onTapGesture { reveal(!visible) }
                .accessibilityLabel(visible ? "操作を隠す" : "操作を表示")
                .accessibilityAddTraits(.isButton)
            if waiting && !seeking { ProgressView().controlSize(.large).tint(.white) }
            if visible {
                if !waiting {
                    Button {
                        if playing { player.pause() }
                        else {
                            if duration > 0 && position >= duration - 0.1 { player.seek(to: .zero) }
                            player.play()
                        }
                        reveal(true)
                    } label: {
                        Image(systemName: playing ? "pause.fill" : "play.fill")
                            .font(.title).frame(width: 68, height: 68).background(.black.opacity(0.55), in: Circle())
                    }
                    .accessibilityIdentifier("native-video-toggle")
                    .accessibilityLabel(playing ? "一時停止" : "再生")
                }
                VStack {
                    Spacer()
                    VStack(spacing: 0) {
                        Slider(value: $position, in: 0...max(0.01, duration), onEditingChanged: { editing in
                            seeking = editing
                            if !editing {
                                player.seek(to: CMTime(seconds: position, preferredTimescale: 600))
                                reveal(true)
                            }
                        })
                        .disabled(duration == 0)
                        .accessibilityIdentifier("native-video-seek")
                        .accessibilityLabel("再生位置")
                        .accessibilityValue(time(position))
                        HStack {
                            Text(time(position) + " / " + time(duration)).font(.subheadline.monospacedDigit())
                                .accessibilityIdentifier("native-video-time")
                            Spacer()
                            Button {
                                muted.toggle()
                                player.isMuted = muted
                                reveal(true)
                            } label: {
                                Image(systemName: muted ? "speaker.slash.fill" : "speaker.wave.2.fill")
                                    .frame(width: 44, height: 44)
                            }
                            .accessibilityIdentifier("native-video-mute")
                            .accessibilityLabel(muted ? "ミュートを解除" : "ミュート")
                        }
                    }
                    .padding(.horizontal, 20).padding(.top, 30).padding(.bottom, 6)
                    .background(LinearGradient(colors: [.clear, .black.opacity(0.83)], startPoint: .top, endPoint: .bottom)
                        .ignoresSafeArea())
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("native-video-player")
        .onAppear {
            muted = player.isMuted
            syncPosition()
        }
        .onReceive(player.publisher(for: \.timeControlStatus).receive(on: RunLoop.main)) { status in
            waiting = status == .waitingToPlayAtSpecifiedRate
            playing = status != .paused
            if !playing { reveal(true) }
        }
        .onReceive(Timer.publish(every: 0.25, on: .main, in: .common).autoconnect()) { now in
            guard !seeking, visible else { return }
            syncPosition()
            if playing && !waiting && !voiceOver && now.timeIntervalSince(lastInteraction) > 3 { reveal(false) }
        }
        .onChange(of: phase) { if $0 != .active { player.pause() } }
    }

    private func syncPosition() {
        guard let length = player.currentItem?.duration.seconds, length.isFinite, length > 0 else { return }
        duration = length
        let seconds = player.currentTime().seconds
        if seconds.isFinite { position = min(length, max(0, seconds)) }
    }

    private func reveal(_ show: Bool) {
        lastInteraction = Date()
        withAnimation(.easeOut(duration: 0.18)) { visible = show }
    }

    private func time(_ value: Double) -> String {
        let seconds = Int(min(359_999, max(0, value)))
        return String(format: "%d:%02d", seconds / 60, seconds % 60)
    }
}
