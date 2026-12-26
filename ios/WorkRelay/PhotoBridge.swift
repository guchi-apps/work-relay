import Photos
import PhotosUI
import UIKit
import UniformTypeIdentifiers
import WebKit

/// 写真の選択・標準カメラでの撮影（#633）と、メール送信を終えた写真の端末からの削除（#603）。画面と「いつ削除するか」はWeb版
/// （`src/lib/native-photos.ts`）が持ち、ここは端末の写真ライブラリに触れる部分だけを行う。
///
/// - 選択は `PHPickerViewController` なのでライブラリの許可が要らない。許可は削除のときにだけ求める
/// - 削除は `PHAssetChangeRequest.deleteAssets`。**iOSが必ず確認を出し**、消した写真は「最近削除した項目」に残る
final class PhotoBridge: NSObject {
    static let shared = PhotoBridge()
    /// Web側が `window.webkit.messageHandlers.<name>` で呼ぶ名前。`native-photos.ts` と揃える
    static let messageName = "workrelayPhotos"

    /// Webへ渡す写真の短辺。画面で選べる最大値（`src/lib/image-mail-auto.ts` の `SHORT_SIDE_MAX`）以上にする
    private static let shortSide = 1800
    private static let sharedKey = "sharedPhotoRefs"

    weak var webView: WKWebView?

    /// 選んだ・撮った写真のJPEG。1枚ずつ `read` で渡して手放す
    private var picked: [String: Data] = [:]
    private var pickWaiter: CheckedContinuation<[PHPickerResult], Never>?
    private var camera: CameraSession?

    /// 共有から取り込んだ写真の手がかりを、受け取り番号と一緒に控える（直近の1件）
    func rememberShare(id: String, sources: [PhotoSource?]?, count: Int) {
        let refs: [[String: Any]] = (0..<count).map { index in
            guard let sources, index < sources.count, let source = sources[index] else { return ["kind": "unknown"] }
            return ["kind": "match", "takenAt": source.takenAt, "width": source.width, "height": source.height]
        }
        UserDefaults.standard.set(["id": id, "refs": refs], forKey: Self.sharedKey)
    }

    private func handle(action: String, body: [String: Any]) async -> [String: Any] {
        switch action {
        case "pick":
            return ["photos": await pick()]
        case "capture":
            return await capture()
        case "read":
            guard let token = body["token"] as? String, let data = picked.removeValue(forKey: token) else { return [:] }
            return ["data": data.base64EncodedString()]
        case "sharedRefs":
            let stored = UserDefaults.standard.dictionary(forKey: Self.sharedKey)
            guard let id = body["shareId"] as? String, stored?["id"] as? String == id else { return ["refs": [Any]()] }
            return ["refs": stored?["refs"] ?? [Any]()]
        case "delete":
            return await delete(refs: body["refs"] as? [[String: Any]] ?? [])
        default:
            return [:]
        }
    }

    private func topViewController() -> UIViewController? {
        var top = webView?.window?.rootViewController
        while let presented = top?.presentedViewController { top = presented }
        return top
    }

    // MARK: - 撮影

    /// `state`: finished / denied（許可なし）/ unavailable（カメラが無い・開けない）
    private func capture() async -> [String: Any] {
        guard camera == nil, let top = topViewController() else { return ["state": "unavailable", "photos": [Any]()] }
        picked = [:]
        let session = CameraSession(shortSide: Self.shortSide)
        camera = session
        defer { camera = nil }

        switch await session.run(from: top) {
        case .denied:
            return ["state": "denied", "photos": [Any]()]
        case .unavailable:
            return ["state": "unavailable", "photos": [Any]()]
        case .finished(let shots):
            let stamp = Int(Date().timeIntervalSince1970)
            var photos: [[String: Any]] = []
            for (index, data) in shots.enumerated() {
                let token = UUID().uuidString
                // 書き出せなかった写真もそのまま返し、画面が枚数を知らせる
                if let data { picked[token] = data }
                photos.append(["token": token, "name": "photo-\(stamp)-\(index + 1).jpg"])
            }
            return ["state": "finished", "photos": photos]
        }
    }

    // MARK: - 選択

    private func pick() async -> [[String: Any]] {
        guard pickWaiter == nil else { return [] }
        picked = [:]
        var configuration = PHPickerConfiguration(photoLibrary: .shared())
        configuration.filter = .images
        configuration.selectionLimit = 0
        configuration.selection = .ordered
        let picker = PHPickerViewController(configuration: configuration)
        picker.delegate = self
        // 下へ払って閉じると結果が返らないことがあるので、閉じるのは「キャンセル」「追加」だけにする
        picker.isModalInPresentation = true

        guard let top = topViewController() else { return [] }

        let results = await withCheckedContinuation { continuation in
            pickWaiter = continuation
            top.present(picker, animated: true)
        }

        var photos: [[String: Any]] = []
        for result in results {
            let token = UUID().uuidString
            // 読めなかった写真もそのまま返し、画面が枚数を知らせる
            if let data = await Self.load(result.itemProvider) { picked[token] = data }
            var photo: [String: Any] = [
                "token": token,
                "name": "\(result.itemProvider.suggestedName ?? "photo-\(photos.count + 1)").jpg",
            ]
            if let id = result.assetIdentifier { photo["ref"] = ["kind": "asset", "id": id] }
            photos.append(photo)
        }
        return photos
    }

    /// 一時ファイルは読み込み関数の中でしか有効でないため、その中で縮小まで済ませる
    private nonisolated static func load(_ provider: NSItemProvider) async -> Data? {
        let shortSide = await MainActor.run { Self.shortSide }
        return await withCheckedContinuation { continuation in
            _ = provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { url, _ in
                guard let url else { return continuation.resume(returning: nil) }
                continuation.resume(returning: PhotoShrinker.shrink(fileURL: url, shortSide: shortSide, quality: 0.9))
            }
        }
    }

    // MARK: - 削除

    /// `state`: deleted / cancelled（iOSの確認で「削除しない」）/ denied（許可なし）/ failed / none（該当なし）
    private func delete(refs: [[String: Any]]) async -> [String: Any] {
        let status = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
        guard status == .authorized || status == .limited else {
            return ["state": "denied", "deleted": 0, "skipped": refs.count, "limited": false]
        }
        let limited = status == .limited

        var assets: [String: PHAsset] = [:]
        var skipped = 0
        for ref in refs {
            let asset: PHAsset?
            switch ref["kind"] as? String {
            case "asset":
                asset = (ref["id"] as? String).flatMap {
                    PHAsset.fetchAssets(withLocalIdentifiers: [$0], options: nil).firstObject
                }
            case "match":
                // 一部の写真しか見えない状態では「1枚に絞れた」と言えず、別の写真を選びうるので照合しない
                asset = limited ? nil : Self.match(ref)
            default:
                asset = nil
            }
            if let asset { assets[asset.localIdentifier] = asset } else { skipped += 1 }
        }

        func result(_ state: String, deleted: Int = 0) -> [String: Any] {
            ["state": state, "deleted": deleted, "skipped": skipped, "limited": limited]
        }
        guard !assets.isEmpty else { return result("none") }
        do {
            try await Self.deleteAssets(Array(assets.keys))
            return result("deleted", deleted: assets.count)
        } catch {
            return result((error as? PHPhotosError)?.code == .userCancelled ? "cancelled" : "failed")
        }
    }

    /// 撮影日時（前後1秒）と画素数が一致する写真が、ちょうど1枚のときだけ返す
    private static func match(_ ref: [String: Any]) -> PHAsset? {
        guard let takenAt = ref["takenAt"] as? Double,
              let width = ref["width"] as? Int,
              let height = ref["height"] as? Int
        else { return nil }
        let options = PHFetchOptions()
        options.predicate = NSPredicate(
            format: "creationDate >= %@ AND creationDate <= %@",
            Date(timeIntervalSince1970: takenAt - 1) as NSDate,
            Date(timeIntervalSince1970: takenAt + 2) as NSDate
        )
        // 連写の代表以外・非表示の写真も候補に入れる。元の写真が検索から漏れると、別の写真が唯一の候補になる
        options.includeAllBurstAssets = true
        options.includeHiddenAssets = true
        var found: [PHAsset] = []
        PHAsset.fetchAssets(with: .image, options: options).enumerateObjects { asset, _, _ in
            // 元ファイルは回転前の画素数を持つことがあるので、縦横は入れ替わりを許す
            if min(asset.pixelWidth, asset.pixelHeight) == min(width, height),
               max(asset.pixelWidth, asset.pixelHeight) == max(width, height) {
                found.append(asset)
            }
        }
        return found.count == 1 ? found[0] : nil
    }

    /// 変更ブロックは写真ライブラリ側のキューで呼ばれるため、メインアクターから切り離す
    private nonisolated static func deleteAssets(_ identifiers: [String]) async throws {
        try await PHPhotoLibrary.shared().performChanges {
            PHAssetChangeRequest.deleteAssets(PHAsset.fetchAssets(withLocalIdentifiers: identifiers, options: nil))
        }
    }
}

extension PhotoBridge: PHPickerViewControllerDelegate {
    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        pickWaiter?.resume(returning: results)
        pickWaiter = nil
    }
}

extension PhotoBridge: WKScriptMessageHandlerWithReply {
    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) async -> (Any?, String?) {
        // アプリの画面（本体のフレーム）からだけ受ける
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame,
              origin.protocol == AppConfig.baseURL.scheme,
              origin.host == AppConfig.baseURL.host,
              let body = message.body as? [String: Any],
              let action = body["action"] as? String
        else { return (nil, "not allowed") }
        return (await handle(action: action, body: body), nil)
    }
}
