// SPDX-FileCopyrightText: syuilo and misskey-project
// SPDX-License-Identifier: AGPL-3.0-only

import Photos
import SwiftUI

/// Keep the keyboard-sized space in the editor while the system sheet handles
/// the handoff from dragging the panel to scrolling its grid.
struct NativePhotoSheet: ViewModifier {
    @Binding var presented: Bool
    let limit: Int
    let albums: () -> Void
    let attach: ([PhotoSource]) -> Void
    @Environment(\.verticalSizeClass) private var verticalSize
    @State private var openAlbums = false
    @State private var selection: [String] = []

    private var height: CGFloat { verticalSize == .compact ? 186 : 326 }

    func body(content: Content) -> some View {
        content.safeAreaInset(edge: .bottom, spacing: 0) {
            if presented { Color.clear.frame(height: height).allowsHitTesting(false) }
        }
        .sheet(isPresented: $presented, onDismiss: {
            if openAlbums {
                openAlbums = false
                albums()
            }
        }) {
            let panel = NativePhotoPanel(limit: limit, selection: $selection, returnToEditor: { presented = false }, close: { selection.removeAll(); presented = false }, albums: {
                openAlbums = true
                presented = false
            }, attach: { sources in
                selection.removeAll()
                presented = false
                attach(sources)
            })
            .presentationDetents([.height(height), .large])
            .presentationDragIndicator(.visible)

            if #available(iOS 16.4, *) {
                panel.presentationContentInteraction(.resizes)
                    .presentationBackgroundInteraction(.enabled(upThrough: .height(height)))
            } else {
                panel
            }
        }
    }
}

/// The fetch result is an immutable snapshot for one presentation. Only visible
/// tiles ask Photos for thumbnails. Full-size requests start after confirmation.
struct NativePhotoPanel: View {
    let limit: Int
    @Binding var selection: [String]
    let returnToEditor: () -> Void
    let close: () -> Void
    let albums: () -> Void
    let attach: ([PhotoSource]) -> Void
    @Environment(\.scenePhase) private var phase
    @State private var assets: PHFetchResult<PHAsset>?
    @State private var loading = true
    @State private var limited = false

    private var count: Int {
        #if DEBUG
        if AppSession.isTesting { return 24 }
        #endif
        return assets?.count ?? 0
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                Button(action: close) {
                    Image(systemName: "chevron.down").frame(width: 44, height: 44)
                }.accessibilityLabel("写真一覧を閉じる").accessibilityIdentifier("native-photo-close")
                Button(action: albums) {
                    Label("アルバム", systemImage: "photo.on.rectangle").font(.subheadline)
                }.accessibilityIdentifier("native-photo-albums")
                    .disabled(!selection.isEmpty)
                Spacer()
                Button(selection.isEmpty ? "追加" : "追加（\(selection.count)）") {
                    let sources = selectedSources()
                    guard !sources.isEmpty, sources.count == selection.count, sources.count <= limit else { return }
                    attach(sources)
                }
                .font(.subheadline.bold()).buttonStyle(.borderedProminent).buttonBorderShape(.capsule)
                .disabled(loading || selection.isEmpty || selection.count > limit)
                .accessibilityIdentifier("native-photo-add")
            }.padding(.leading, 8).padding(.trailing, 16).frame(minHeight: 50).padding(.top, 10)
            Group {
                if loading {
                    ProgressView()
                } else if count == 0 {
                    VStack(spacing: 10) {
                        Text(assets == nil ? "写真へのアクセスが許可されていません" : "表示できる写真や動画がありません")
                            .font(.subheadline).foregroundStyle(.secondary)
                        Button("システムの写真選択を開く", action: albums)
                    }
                } else {
                    ScrollView {
                        if limited { Text("アクセスを許可した写真のみ表示中").font(.caption).foregroundStyle(.secondary) }
                        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 2), count: 3), spacing: 2) {
                            ForEach(0..<count, id: \.self) { index in
                                tile(index)
                            }
                        }
                    }
                }
            }.frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .interactiveDismissDisabled(!selection.isEmpty)
        .tint(ClientStyle.accent)
        .task(id: phase == .background) {
            if phase != .background { await load() }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in
            if phase == .active { returnToEditor() }
        }
    }

    private func tile(_ index: Int) -> some View {
        let asset = assets?.object(at: index)
        let id = asset?.localIdentifier ?? String(index)
        let position = selection.firstIndex(of: id)
        return Button {
            if let current = selection.firstIndex(of: id) { selection.remove(at: current) }
            else if selection.count < limit { selection.append(id) }
        } label: {
            Color(uiColor: .secondarySystemFill).aspectRatio(1, contentMode: .fit)
                .overlay { NativePhotoThumbnail(asset: asset, index: index).id(id) }
                .clipped()
                .overlay(alignment: .topTrailing) {
                    Circle().fill(position == nil ? Color.black.opacity(0.25) : ClientStyle.accent)
                        .overlay { Circle().strokeBorder(.white, lineWidth: 1.5) }
                        .overlay {
                            if let position { Text("\(position + 1)").font(.caption.bold()).foregroundStyle(.white) }
                        }
                        .frame(width: 24, height: 24).padding(7)
                }
                .overlay(alignment: .bottomTrailing) {
                    if let asset, asset.mediaType == .video {
                        let duration = Int(asset.duration.rounded())
                        Text(String(format: "%d:%02d", duration / 60, duration % 60))
                            .font(.caption.monospacedDigit().bold()).foregroundStyle(.white)
                            .padding(4).background(.black.opacity(0.6), in: RoundedRectangle(cornerRadius: 5)).padding(5)
                    }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain).disabled(position == nil && selection.count >= limit)
        .accessibilityLabel(asset?.mediaType == .video ? "動画 \(index + 1)" : "写真 \(index + 1)")
        .accessibilityValue(position.map { "\($0 + 1)番目に選択" } ?? "未選択")
        .accessibilityIdentifier("native-photo-cell:\(index)")
    }

    private func load() async {
        defer { loading = false }
        guard !AppSession.isTesting else { return }
        var status = PHPhotoLibrary.authorizationStatus(for: .readWrite)
        if status == .notDetermined { status = await PHPhotoLibrary.requestAuthorization(for: .readWrite) }
        guard !Task.isCancelled else { return }
        guard status == .authorized || status == .limited else {
            assets = nil
            selection.removeAll()
            return
        }
        limited = status == .limited
        let result = await Task.detached(priority: .userInitiated) {
            let options = PHFetchOptions()
            options.predicate = NSPredicate(format: "mediaType IN %@", [PHAssetMediaType.image.rawValue, PHAssetMediaType.video.rawValue])
            options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
            return PHAsset.fetchAssets(with: options)
        }.value
        guard !Task.isCancelled else { return }
        assets = result
        let current = availableSelection()
        selection.removeAll { current[$0] == nil }
    }

    // An insertion or permission change while away can move every grid index.
    private func availableSelection() -> [String: PHAsset] {
        guard !selection.isEmpty else { return [:] }
        let result = PHAsset.fetchAssets(withLocalIdentifiers: selection, options: nil)
        var current: [String: PHAsset] = [:]
        for index in 0..<result.count {
            let asset = result.object(at: index)
            if !asset.isHidden { current[asset.localIdentifier] = asset }
        }
        return current
    }

    private func selectedSources() -> [PhotoSource] {
        #if DEBUG
        if AppSession.isTesting {
            return selection.compactMap(Int.init).map { index in
                let provider = NSItemProvider(object: samplePhoto(index))
                provider.suggestedName = "Sample-\(index)"
                return .provider(provider)
            }
        }
        #endif
        let current = availableSelection()
        return selection.compactMap { current[$0].map(PhotoSource.asset) }
    }
}

private struct NativePhotoThumbnail: View {
    let asset: PHAsset?
    let index: Int
    @Environment(\.displayScale) private var scale
    @State private var image: UIImage?
    @State private var request: PHImageRequestID?

    var body: some View {
        GeometryReader { geometry in
            ZStack {
                if let image { Image(uiImage: image).resizable().scaledToFill() }
                else { Image(systemName: "photo").foregroundStyle(.secondary) }
            }
            .frame(width: geometry.size.width, height: geometry.size.height)
            .onAppear {
                #if DEBUG
                if AppSession.isTesting { image = samplePhoto(index); return }
                #endif
                guard let asset, request == nil else { return }
                let side = min(640, ceil(geometry.size.width * scale))
                let options = PHImageRequestOptions()
                options.resizeMode = .fast
                options.isNetworkAccessAllowed = true
                request = PHImageManager.default().requestImage(for: asset, targetSize: CGSize(width: side, height: side),
                    contentMode: .aspectFill, options: options) { @Sendable result, info in
                    guard let result else { return }
                    let id = (info?[PHImageResultRequestIDKey] as? NSNumber)?.int32Value
                    DispatchQueue.main.async {
                        if let request, id == nil || request == id { image = result }
                    }
                }
            }
            .onDisappear {
                if let request { PHImageManager.default().cancelImageRequest(request) }
                request = nil
                image = nil
            }
        }
    }
}

#if DEBUG
@MainActor private func samplePhoto(_ index: Int) -> UIImage {
    let colors: [UIColor] = [.systemIndigo, .systemTeal, .systemOrange, .systemPink, .systemBlue, .systemGreen]
    let symbols = ["mountain.2.fill", "sailboat.fill", "sun.max.fill", "camera.fill", "cloud.fill", "leaf.fill"]
    return UIGraphicsImageRenderer(size: CGSize(width: 128, height: 128)).image { context in
        colors[index % colors.count].setFill()
        context.fill(CGRect(x: 0, y: 0, width: 128, height: 128))
        UIImage(systemName: symbols[index % symbols.count])?.withTintColor(.white)
            .draw(in: CGRect(x: 32, y: 32, width: 64, height: 64))
    }
}
#endif
