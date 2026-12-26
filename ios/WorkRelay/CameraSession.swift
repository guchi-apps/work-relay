import AVFoundation
import UIKit

/// iOS標準のカメラで続けて撮る（#633）。標準の画面は1枚ごとに「写真を使用」で終わるため、
/// 使用した写真を控えて次のカメラを開き直し、「キャンセル」で終わる。
final class CameraSession: NSObject {
    enum Outcome {
        /// 撮った順。書き出せなかった写真は nil
        case finished([Data?])
        /// カメラの使用が許可されていない
        case denied
        /// カメラが無い端末（シミュレータなど）
        case unavailable
    }

    private let shortSide: Int
    /// 開き直す間にWebの画面が見えないよう、下に敷く黒い画面
    private let backdrop = UIViewController()
    private var shots: [Task<Data?, Never>] = []
    private var waiter: CheckedContinuation<Void, Never>?

    init(shortSide: Int) {
        self.shortSide = shortSide
        super.init()
        backdrop.view.backgroundColor = .black
        backdrop.modalPresentationStyle = .fullScreen
    }

    func run(from presenter: UIViewController) async -> Outcome {
        guard UIImagePickerController.isSourceTypeAvailable(.camera) else { return .unavailable }
        // 許可が無いまま開くと、理由の出ない黒い画面になる
        guard await AVCaptureDevice.requestAccess(for: .video) else { return .denied }

        await withCheckedContinuation { continuation in
            waiter = continuation
            presenter.present(backdrop, animated: false) { self.openCamera(after: nil) }
        }

        var photos: [Data?] = []
        for shot in shots { photos.append(await shot.value) }
        return .finished(photos)
    }

    /// 2枚目からは、前面・背面とフラッシュの選択を引き継ぐ
    private func openCamera(after previous: UIImagePickerController?) {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.modalPresentationStyle = .fullScreen
        picker.delegate = self
        if let previous {
            picker.cameraDevice = previous.cameraDevice
            picker.cameraFlashMode = previous.cameraFlashMode
        }
        backdrop.present(picker, animated: previous == nil)
    }
}

extension CameraSession: UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    func imagePickerController(
        _ picker: UIImagePickerController,
        didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
    ) {
        if let image = info[.originalImage] as? UIImage {
            let shortSide = shortSide
            // 元の大きさのまま溜めるとメモリが足りなくなるので、次を撮っている間に縮める
            shots.append(Task.detached {
                guard let data = image.jpegData(compressionQuality: 0.95) else { return nil }
                return PhotoShrinker.shrink(data: data, shortSide: shortSide, quality: 0.9)
            })
        }
        picker.dismiss(animated: false) { self.openCamera(after: picker) }
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        // 下敷きを閉じると、上のカメラも一緒に閉じる
        backdrop.presentingViewController?.dismiss(animated: true) {
            self.waiter?.resume()
            self.waiter = nil
        }
    }
}
