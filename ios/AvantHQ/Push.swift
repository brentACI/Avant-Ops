import UIKit
import UserNotifications

/// Digest notifications: permission, the phone's Apple push address (sent to HQ), and taps.
@MainActor
final class Push: NSObject, ObservableObject, UNUserNotificationCenterDelegate {
    static let shared = Push()

    @Published private(set) var status: UNAuthorizationStatus = .notDetermined

    /// Asks once for permission (alerts, the red badge, sound), then registers with Apple.
    func ask() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .badge, .sound]) { granted, _ in
            Task { @MainActor in
                await Push.shared.refreshStatus()
                if granted { UIApplication.shared.registerForRemoteNotifications() }
            }
        }
    }

    func refreshStatus() async {
        status = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
    }

    /// Apple gave the phone a push address: HQ keeps it for the digests.
    func didRegister(_ token: Data) {
        let hex = token.map { String(format: "%02x", $0) }.joined()
        #if DEBUG
        let env = "sandbox"
        #else
        let env = "production"
        #endif
        struct Body: Encodable {
            let pushToken: String
            let env: String
            let appVersion: String
        }
        Task {
            _ = try? await HQAPI.shared.send("/api/phone/device", json: Body(pushToken: hex, env: env, appVersion: HQConfig.appVersion), as: OKResult.self)
        }
    }

    // Show the digest even while the app is open.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list, .badge, .sound]
    }

    // A tap opens the page the digest points at (the To do list).
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let path = (response.notification.request.content.userInfo["path"] as? String) ?? "/today"
        await MainActor.run { AppModel.shared.open(path: path) }
    }
}
