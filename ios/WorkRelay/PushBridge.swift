import UIKit
import UserNotifications
import WebKit

/// プッシュ通知とアイコンバッジ（#538）。画面はWeb版が持ち、ここは「許可を取る・端末トークンを渡す・
/// バッジの数を反映する・通知のタップで画面を開く」だけを行う。サーバーへの登録はログインCookieを持つ
/// Web側（`src/lib/native-push.ts`）が行うので、アプリは認証情報を扱わない。
final class PushBridge: NSObject {
    static let shared = PushBridge()
    /// Web側が `window.webkit.messageHandlers.<name>` で呼ぶ名前。`native-push.ts` と揃える
    static let messageName = "workrelayPush"

    /// この端末で通知を受け取る設定。iOSの許可はアプリから取り消せないので、オフはここで覚える
    private static let enabledKey = "pushEnabled"

    /// Xcodeから入れたビルドはsandbox、TestFlightはproductionのトークンになる
    private static var environment: String {
        #if DEBUG
        "sandbox"
        #else
        "production"
        #endif
    }

    /// アプリ内の相対パスを開く。起動前に通知がタップされた場合は、設定された時点で開く
    var openPath: ((String) -> Void)? {
        didSet { flushPendingPath() }
    }
    private var pendingPath: String?
    private var tokenWaiters: [UUID: CheckedContinuation<String?, Never>] = [:]

    private var isEnabled: Bool {
        get { UserDefaults.standard.bool(forKey: Self.enabledKey) }
        set { UserDefaults.standard.set(newValue, forKey: Self.enabledKey) }
    }

    // MARK: - Web側からの呼び出し

    private func handle(action: String, count: Int?) async -> [String: Any] {
        let center = UNUserNotificationCenter.current()
        switch action {
        case "enable":
            let granted = (try? await center.requestAuthorization(options: [.alert, .sound, .badge])) ?? false
            guard granted else { return ["state": "denied"] }
            isEnabled = true
        case "disable":
            isEnabled = false
            // サーバーの登録解除に失敗していても、この端末へは届かないようにする
            UIApplication.shared.unregisterForRemoteNotifications()
            try? await center.setBadgeCount(0)
        case "setBadge":
            if isEnabled, let count { try? await center.setBadgeCount(max(0, count)) }
            return [:]
        case "openSettings":
            if let url = URL(string: UIApplication.openNotificationSettingsURLString) {
                await UIApplication.shared.open(url)
            }
        default:
            break
        }
        return await status()
    }

    private func status() async -> [String: Any] {
        guard isEnabled else { return ["state": "off"] }
        let settings = await UNUserNotificationCenter.current().notificationSettings()
        switch settings.authorizationStatus {
        case .denied:
            return ["state": "denied"]
        case .notDetermined:
            return ["state": "off"]
        default:
            // トークンを取れなくても設定はオン。トークン無しで返し、Web側が「登録できていない」と表示する
            guard let token = await deviceToken() else { return ["state": "on"] }
            return ["state": "on", "token": token, "environment": Self.environment]
        }
    }

    // MARK: - 端末トークン

    private func deviceToken() async -> String? {
        let id = UUID()
        return await withCheckedContinuation { continuation in
            tokenWaiters[id] = continuation
            UIApplication.shared.registerForRemoteNotifications()
            // 圏外などでOSがどちらのコールバックも返さないことがある。待ち続けない。
            // 打ち切るのは自分の待ちだけ（後から来た待ちは、それぞれ10秒待つ）
            Task {
                try? await Task.sleep(for: .seconds(10))
                self.tokenWaiters.removeValue(forKey: id)?.resume(returning: nil)
            }
        }
    }

    func resolveToken(_ token: String?) {
        let waiters = tokenWaiters
        tokenWaiters = [:]
        for waiter in waiters.values { waiter.resume(returning: token) }
    }

    // MARK: - 通知のタップ

    func open(path: String) {
        pendingPath = path
        flushPendingPath()
    }

    private func flushPendingPath() {
        guard let openPath, let path = pendingPath else { return }
        pendingPath = nil
        openPath(path)
    }
}

extension PushBridge: WKScriptMessageHandlerWithReply {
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
        return (await handle(action: action, count: body["count"] as? Int), nil)
    }
}

/// APNsの端末トークンと、通知の表示・タップはAppDelegateでしか受け取れない
final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        // 終了状態から通知をタップして起動した場合に備え、起動の時点で受け取れるようにする
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        PushBridge.shared.resolveToken(deviceToken.map { String(format: "%02x", $0) }.joined())
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        PushBridge.shared.resolveToken(nil)
    }

    /// アプリを開いている最中に届いた通知も出す
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound, .badge]
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        guard let path = response.notification.request.content.userInfo["url"] as? String else { return }
        PushBridge.shared.open(path: path)
    }
}
