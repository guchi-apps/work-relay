import Foundation
import ImageIO
import UniformTypeIdentifiers

/// 共有シートから受け取った内容。写真は縮小済みのJPEG（位置情報などのメタデータなし）
struct SharedContent {
    var title = ""
    var text = ""
    var url: String?
    var photos: [Data] = []
    /// `photos` と同じ順の、元の写真を照合するための手がかり（送信後の削除に使う。読めなければ nil）
    var photoSources: [PhotoSource?] = []
    /// 20枚を超えたため渡せない写真の数
    var droppedPhotos = 0
    /// 読み込めなかった項目の数（写真が壊れている・非対応の形式など）
    var unreadableItems = 0

    var isEmpty: Bool { photos.isEmpty && url == nil && text.isEmpty }
    var totalBytes: Int { photos.reduce(0) { $0 + $1.count } }
}

/// `NSExtensionItem` から共有内容を取り出す。メモリが小さい拡張プロセスで動くため、写真は1枚ずつ
/// ファイルから縮小して読み、元の大きな画像をまとめて保持しない
enum ShareContentLoader {
    static func load(from items: [NSExtensionItem]) async -> SharedContent {
        var content = SharedContent()
        var imageProviders: [NSItemProvider] = []

        for item in items {
            if content.title.isEmpty, let title = item.attributedTitle?.string, !title.isEmpty {
                content.title = title
            }
            for provider in item.attachments ?? [] {
                if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
                    imageProviders.append(provider)
                } else if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
                    if let url = await loadURL(provider) {
                        if content.url == nil { content.url = url } else { content.unreadableItems += 1 }
                    } else {
                        content.unreadableItems += 1
                    }
                } else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
                    if let text = await loadText(provider) {
                        content.text = content.text.isEmpty ? text : content.text + "\n" + text
                    } else {
                        content.unreadableItems += 1
                    }
                } else {
                    content.unreadableItems += 1
                }
            }
            // URLや文章を持たない項目（写真アプリなど）の本文。タイトルの候補にだけ使う
            if content.text.isEmpty, content.url == nil, imageProviders.isEmpty,
               let text = item.attributedContentText?.string, !text.isEmpty {
                content.text = text
            }
        }

        content.droppedPhotos = max(0, imageProviders.count - ShareLimits.maxFiles)
        for provider in imageProviders.prefix(ShareLimits.maxFiles) {
            if let photo = await loadPhoto(provider) {
                content.photos.append(photo.data)
                content.photoSources.append(photo.source)
            } else {
                content.unreadableItems += 1
            }
        }
        return content
    }

    private static func loadURL(_ provider: NSItemProvider) async -> String? {
        let item = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier)
        if let url = item as? URL, url.scheme == "http" || url.scheme == "https" { return url.absoluteString }
        return nil
    }

    private static func loadText(_ provider: NSItemProvider) async -> String? {
        let item = try? await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier)
        let text = (item as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        return (text?.isEmpty ?? true) ? nil : text
    }

    /// 一時ファイルは読み込み関数の中でしか有効でないため、その中で縮小まで済ませる
    private static func loadPhoto(_ provider: NSItemProvider) async -> (data: Data, source: PhotoSource?)? {
        await withCheckedContinuation { continuation in
            _ = provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { url, _ in
                guard let url else { return continuation.resume(returning: nil) }
                let data = PhotoShrinker.shrink(fileURL: url, maxPixel: ShareLimits.maxPixel, quality: 0.8)
                continuation.resume(returning: data.map { ($0, photoSource(fileURL: url)) })
            }
        }
    }

    /// 共有シートは写真ライブラリの識別子を渡さないため、元ファイルの撮影日時と画素数を控える。
    /// 撮影日時の無い画像は照合できない（送信後の削除の対象にしない）
    private nonisolated static func photoSource(fileURL: URL) -> PhotoSource? {
        guard let source = CGImageSourceCreateWithURL(fileURL as CFURL, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int,
              let height = properties[kCGImagePropertyPixelHeight] as? Int,
              let exif = properties[kCGImagePropertyExifDictionary] as? [CFString: Any],
              let original = exif[kCGImagePropertyExifDateTimeOriginal] as? String
        else { return nil }

        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        var text = original
        if let offset = exif[kCGImagePropertyExifOffsetTimeOriginal] as? String {
            formatter.dateFormat = "yyyy:MM:dd HH:mm:ssxxx"
            text += offset
        } else {
            // 時差の記録が無い写真は、この端末の時間帯で撮ったとみなす
            formatter.dateFormat = "yyyy:MM:dd HH:mm:ss"
        }
        guard let date = formatter.date(from: text) else { return nil }
        return PhotoSource(takenAt: date.timeIntervalSince1970, width: width, height: height)
    }
}
