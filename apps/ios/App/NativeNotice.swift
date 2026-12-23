// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import SwiftUI
import UIKit

struct NativeActionNotice: View {
    let text: String
    let action: String
    let perform: () -> Void

    var body: some View {
        HStack(spacing: 12) {
            Text(verbatim: text).lineLimit(2)
            Spacer(minLength: 0)
            Button(action, action: perform)
                .buttonStyle(.borderless).fontWeight(.semibold)
                .frame(minWidth: 44, minHeight: 44).fixedSize()
        }
        .font(.subheadline)
        .padding(.horizontal, 16).padding(.vertical, 4)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
        .padding(.horizontal, 12).padding(.bottom, 8)
        .task(id: text) { UIAccessibility.post(notification: .announcement, argument: text + "、" + action) }
    }
}

private struct NativeNoticeBanner: View {
    let message: String

    var body: some View {
        Text(verbatim: message)
            .font(.subheadline.weight(.medium))
            .multilineTextAlignment(.leading)
            .lineLimit(6)
            .padding(.horizontal, 16).padding(.vertical, 12)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
            .shadow(color: .black.opacity(0.12), radius: 6, y: 2)
            .padding(.horizontal, 12).padding(.top, 6)
            .allowsHitTesting(false)
            .accessibilityIdentifier("native-notice")
            .task(id: message) {
                UIAccessibility.post(notification: .announcement, argument: message)
            }
    }
}

struct NativeDraftNotice: View {
    @ObservedObject var session: NativeClientSession

    var body: some View {
        if let item = session.savedDraft {
            NativeActionNotice(text: "下書きに保存しました", action: "破棄") { session.discardDraft(item) }
                .task(id: item.id) {
                    do { try await Task.sleep(for: .seconds(7)) } catch { return }
                    if session.savedDraft?.id == item.id { session.savedDraft = nil }
                }
        }
    }
}

extension View {
    func nativeNotice(_ message: Binding<String?>) -> some View {
        overlay(alignment: .top) {
            if let text = message.wrappedValue {
                NativeNoticeBanner(message: text)
                    .task(id: text) {
                        do { try await Task.sleep(for: .seconds(6)) } catch { return }
                        if message.wrappedValue == text { message.wrappedValue = nil }
                    }
            }
        }
    }
}

// The compatibility WebView has a UIKit presenter. Keep its notices local to
// the current document and never hold a WebKit callback until dismissal.
extension UIViewController {
    private static let noticeID = "native-web-notice-container"

    func clearWebNotice() {
        viewIfLoaded?.subviews.first { $0.accessibilityIdentifier == Self.noticeID }?.removeFromSuperview()
    }

    func showWebNotice(_ message: String) {
        guard let container = viewIfLoaded, container.window != nil, presentedViewController == nil else { return }
        clearWebNotice()
        let banner = UIHostingConfiguration { NativeNoticeBanner(message: message) }
            .margins(.all, 0).makeContentView()
        banner.accessibilityIdentifier = Self.noticeID
        banner.isUserInteractionEnabled = false
        banner.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(banner)
        let area = container.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            banner.topAnchor.constraint(equalTo: area.topAnchor),
            banner.leadingAnchor.constraint(equalTo: area.leadingAnchor),
            banner.trailingAnchor.constraint(equalTo: area.trailingAnchor),
        ])
        DispatchQueue.main.asyncAfter(deadline: .now() + 6) { [weak banner] in banner?.removeFromSuperview() }
    }
}
