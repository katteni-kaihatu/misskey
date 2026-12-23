// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import SwiftUI

// Keep the cutoffs and rounding in sync with frontend-shared/js/relative-time.ts.
enum NativeTimeFormat {
    static let invalid = "日時の解析に失敗"
    private static let units: [(TimeInterval, String)] = [
        (31_536_000, "年"), (2_592_000, "ヶ月"), (604_800, "週間"),
        (86_400, "日"), (3_600, "時間"), (60, "分"),
    ]

    static func relative(_ ago: TimeInterval) -> String {
        guard ago.isFinite else { return invalid }
        if (-3..<10).contains(ago) { return "たった今" }
        let duration = abs(ago)
        let suffix = ago < 0 ? "後" : "前"
        // Future times use a strict comparison, including at exactly 60 seconds.
        for (seconds, unit) in units where ago < 0 ? duration > seconds : duration >= seconds {
            let count = (duration / seconds).rounded(seconds == 60 ? .down : .toNearestOrAwayFromZero)
            return "\(Int(count))\(unit)\(suffix)"
        }
        return "\(Int(duration.truncatingRemainder(dividingBy: 60)))秒\(suffix)"
    }

    static func parse(_ value: String) -> Date? {
        (try? Date(value, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))) ??
            (try? Date(value, strategy: .iso8601))
    }

    static func noteColor(_ ago: TimeInterval) -> Color {
        if ago > 180 * 86_400 { return Color(red: 0xec / 255.0, green: 0x41 / 255.0, blue: 0x37 / 255.0) }
        if ago > 90 * 86_400 { return Color(red: 0xec / 255.0, green: 0xb6 / 255.0, blue: 0x37 / 255.0) }
        return .secondary
    }
}

// Only timestamp views observe the clock. Pause the shared tick outside the active scene.
@MainActor
final class NativeTimeClock: ObservableObject {
    static let shared = NativeTimeClock()
    @Published private(set) var now = Date()

    func run() async {
        while !Task.isCancelled {
            now = Date()
            do { try await Task.sleep(for: .seconds(10)) } catch { return }
        }
    }
}

struct NativeTime: View {
    enum Mode { case note, renote, notification, detail }
    @ObservedObject private var clock = NativeTimeClock.shared
    @State private var mounted = Date()
    private let date: Date?
    private let mode: Mode

    private static let absolute: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "ja_JP")
        formatter.timeZone = .autoupdatingCurrent
        formatter.dateFormat = "yyyy/M/d H:mm:ss"
        return formatter
    }()

    init(_ createdAt: String, mode: Mode = .note) {
        date = NativeTimeFormat.parse(createdAt)
        self.mode = mode
    }

    var body: some View {
        if let date {
            let ago = max(clock.now, mounted).timeIntervalSince(date)
            let relative = NativeTimeFormat.relative(ago)
            if mode == .detail {
                Text(verbatim: "\(Self.absolute.string(from: date)) (\(relative))")
                    .foregroundStyle(NativeTimeFormat.noteColor(ago))
            } else {
                Text(verbatim: relative)
                    .foregroundStyle(mode == .note ? NativeTimeFormat.noteColor(ago) : mode == .renote ? ClientStyle.accent : .secondary)
                    .fixedSize(horizontal: true, vertical: false)
            }
        } else {
            Text(verbatim: NativeTimeFormat.invalid).lineLimit(1)
        }
    }
}
