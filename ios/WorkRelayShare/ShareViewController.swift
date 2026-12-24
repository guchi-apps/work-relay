import SwiftUI
import UIKit

/// 共有シートの「workRelay」。端末の共有コンテナへ保存してアプリを開く（#318）。写真だけなら確認画面を挟まない（#605）。
/// **ここでは何も送信しない。** 送信（社用メール）は、アプリで開く既存の画面で本人が押す
final class ShareViewController: UIViewController {
    private let model = ShareModel()
    private var loading: Task<Void, Never>?

    override func viewDidLoad() {
        super.viewDidLoad()
        model.onClose = { [weak self] in
            // 読み込み中に閉じたら、あとから保存もアプリの起動もしない
            self?.loading?.cancel()
            self?.extensionContext?.completeRequest(returningItems: nil)
        }
        model.onOpenApp = { [weak self] in self?.openHostApp(ShareConstants.openURL) }

        let host = UIHostingController(rootView: ShareView(model: model))
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)
    }

    /// 画面が出てから読み込む。確認なしで開くときは、アプリを開く時点でレスポンダチェーンが要る
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard loading == nil else { return }
        let items = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
        loading = Task { await model.load(items: items) }
    }

    /// 共有拡張から本体アプリを開く。公開APIが無いため、レスポンダチェーンの `UIApplication` に
    /// `openURL:options:completionHandler:` を送る。開けたら共有シートを閉じる。開けなくても内容は保存済みで、
    /// アプリが前面に来たときに取り込む（画面は「渡しました」のまま残し、手で開くよう案内する）
    private func openHostApp(_ url: URL) {
        let selector = NSSelectorFromString("openURL:options:completionHandler:")
        var responder: UIResponder? = self
        while let current = responder {
            if current.responds(to: selector) {
                typealias Completion = @convention(block) (Bool) -> Void
                typealias OpenFunction = @convention(c) (AnyObject, Selector, URL, [UIApplication.OpenExternalURLOptionsKey: Any], Completion?) -> Void
                let function = unsafeBitCast(current.method(for: selector), to: OpenFunction.self)
                let completion: Completion = { [weak self] opened in
                    if opened { self?.extensionContext?.completeRequest(returningItems: nil) }
                }
                function(current, selector, url, [:], completion)
                return
            }
            responder = current.next
        }
    }
}
