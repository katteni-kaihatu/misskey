// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import SwiftUI

/// One focus per selected timeline. Move the selection, not the entire list,
/// when a video crosses the middle of the visible area.
@MainActor
final class NativeVideoFocus: ObservableObject {
    private struct Candidate {
        weak var movie: NativeMoviePlayback?
        let frame: CGRect
    }
    private var candidates: [ObjectIdentifier: Candidate] = [:]
    private weak var selected: NativeMoviePlayback?
    private weak var fullscreen: NativeMoviePlayback?
    private var queued = false
    var active = false { didSet { schedule() } }
    var viewport = CGRect.zero { didSet { schedule() } }

    func update(_ movie: NativeMoviePlayback, frame: CGRect) {
        candidates[ObjectIdentifier(movie)] = Candidate(movie: movie, frame: frame)
        schedule()
    }

    func remove(_ movie: NativeMoviePlayback) {
        candidates.removeValue(forKey: ObjectIdentifier(movie))
        if selected === movie { selected = nil }
        if fullscreen === movie { fullscreen = nil }
        movie.setMode(.off)
        schedule()
    }

    func expand(_ movie: NativeMoviePlayback) {
        fullscreen = movie
        select(movie)
    }

    func collapse(_ movie: NativeMoviePlayback) {
        guard fullscreen === movie else { return }
        fullscreen = nil
        choose()
    }

    private func schedule() {
        guard !queued else { return }
        queued = true
        Task { [weak self] in self?.choose() }
    }

    func choose() {
        queued = false
        if let fullscreen { select(fullscreen); return }
        guard active, !viewport.isEmpty else { select(nil); return }
        var best: NativeMoviePlayback?
        var score = CGFloat.infinity
        for candidate in candidates.values {
            guard let movie = candidate.movie else { continue }
            let frame = candidate.frame
            let visible = frame.intersection(viewport)
            guard !visible.isEmpty, visible.width >= frame.width * 0.6,
                  visible.height >= min(frame.height, viewport.height) * 0.6 else { continue }
            // Prefer the current video for close ties while scrolling.
            let distance = hypot(frame.midY - viewport.midY, frame.midX - viewport.midX) - (movie === selected ? 18 : 0)
            if distance < score {
                best = movie
                score = distance
            }
        }
        select(best)
    }

    private func select(_ movie: NativeMoviePlayback?) {
        if selected !== movie {
            selected?.setMode(.off)
            selected = movie
        }
        movie?.setMode(fullscreen == nil ? .muted : .fullscreen)
    }
}

private enum NativeVideoFocusKey: EnvironmentKey {
    static let defaultValue: NativeVideoFocus? = nil
}

extension EnvironmentValues {
    var nativeVideoFocus: NativeVideoFocus? {
        get { self[NativeVideoFocusKey.self] }
        set { self[NativeVideoFocusKey.self] = newValue }
    }
}

struct NativeTimelineAutoplay: ViewModifier {
    let active: Bool
    @StateObject private var focus = NativeVideoFocus()
    @Environment(\.scenePhase) private var phase
    @State private var appeared = false

    func body(content: Content) -> some View {
        content.environment(\.nativeVideoFocus, focus)
            .onGeometryChange(for: CGRect.self) { proxy in
                let insets = proxy.safeAreaInsets
                return proxy.frame(in: .global).inset(by: UIEdgeInsets(top: insets.top, left: insets.leading,
                                                                      bottom: insets.bottom, right: insets.trailing))
            } action: { focus.viewport = $0 }
            .onAppear { appeared = true; focus.active = active && phase == .active }
            .onChange(of: active && appeared && phase == .active) { focus.active = $0 }
            .onDisappear { appeared = false; focus.active = false }
    }
}
