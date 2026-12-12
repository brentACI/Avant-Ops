import SwiftUI
import UIKit
import UserNotifications

@main
struct AvantHQApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @StateObject private var model = AppModel.shared
    @StateObject private var outbox = Outbox.shared
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(model)
                .environmentObject(outbox)
                .tint(.hqRed)
                .onOpenURL { model.handle(url: $0) }
        }
        .onChange(of: phase) { _, now in
            guard now == .active else { return }
            Task {
                await model.refresh()
                await Push.shared.refreshStatus()
                outbox.flush()
            }
        }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = Push.shared
        // Apple can change the push address; register on every launch so HQ always has the current one.
        if Keychain.get() != nil { application.registerForRemoteNotifications() }
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        Push.shared.didRegister(deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {}

    func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        if let item = options.shortcutItem {
            Task { @MainActor in QuickActions.handle(item) }
        }
        let config = UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}

final class SceneDelegate: NSObject, UIWindowSceneDelegate {
    func windowScene(_ windowScene: UIWindowScene, performActionFor shortcutItem: UIApplicationShortcutItem, completionHandler: @escaping (Bool) -> Void) {
        Task { @MainActor in
            QuickActions.handle(shortcutItem)
            completionHandler(true)
        }
    }
}

/// Home screen quick actions (press and hold the icon): New note, To do, Customer service.
enum QuickActions {
    @MainActor
    static func handle(_ item: UIApplicationShortcutItem) {
        let model = AppModel.shared
        switch item.type {
        case "note": model.tab = .note
        case "todo": model.open(path: "/today")
        case "desk": model.open(path: "/customerservice")
        default: break
        }
    }
}
