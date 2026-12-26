import Foundation
import ImageIO
import UniformTypeIdentifiers

/// 写真を縮めたJPEGにする。出力にはメタデータ（撮影場所など）を載せない
enum PhotoShrinker {
    /// 長辺を `maxPixel` に縮める（共有拡張。サーバーの受け口の合計上限に収める）
    nonisolated static func shrink(fileURL: URL, maxPixel: Int, quality: Double) -> Data? {
        guard let source = CGImageSourceCreateWithURL(fileURL as CFURL, nil) else { return nil }
        return encode(source: source, maxPixel: maxPixel, quality: quality)
    }

    /// 縮小済みのJPEGをさらに縮める（合計が10MBを超えたときの2回目）
    nonisolated static func shrink(data: Data, maxPixel: Int, quality: Double) -> Data? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        return encode(source: source, maxPixel: maxPixel, quality: quality)
    }

    /// 短辺を `shortSide` まで残して縮める（アプリ内の写真選択）。画面の「短辺」の指定を満たせるようにする。
    /// 元がそれより小さければ縮めない
    nonisolated static func shrink(fileURL: URL, shortSide: Int, quality: Double) -> Data? {
        guard let source = CGImageSourceCreateWithURL(fileURL as CFURL, nil) else { return nil }
        return encode(source: source, shortSide: shortSide, quality: quality)
    }

    /// 短辺を `shortSide` まで残して縮める（アプリ内の撮影）
    nonisolated static func shrink(data: Data, shortSide: Int, quality: Double) -> Data? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        return encode(source: source, shortSide: shortSide, quality: quality)
    }

    private nonisolated static func encode(source: CGImageSource, shortSide: Int, quality: Double) -> Data? {
        guard let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int,
              let height = properties[kCGImagePropertyPixelHeight] as? Int,
              width > 0, height > 0
        else { return nil }
        let short = min(width, height)
        let long = max(width, height)
        let maxPixel = short <= shortSide ? long : Int((Double(long) * Double(shortSide) / Double(short)).rounded(.up))
        return encode(source: source, maxPixel: maxPixel, quality: quality)
    }

    private nonisolated static func encode(source: CGImageSource, maxPixel: Int, quality: Double) -> Data? {
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixel,
            kCGImageSourceShouldCacheImmediately: true,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(output, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        // 元のメタデータをコピーしない（位置情報を送らない）。向きは Transform で画素に反映済み
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { return nil }
        return output as Data
    }
}
