import SwiftUI
import UserNotifications
import WebKit
import AuthenticationServices

/// What the whole app shares: who's signed in, the red count, which tab is open.
@MainActor
final class AppModel: ObservableObject {
    static let shared = AppModel()

    enum Tab: Hashable {
        case home, todo, note, desk, settings
    }

    /// A page to open in a tab (from a notification, a quick action or a link).
    struct Navigate: Equatable {
        let tab: Tab
        let path: String
        let id = UUID()
    }

    @Published var signedIn: Bool
    @Published var name = ""
    @Published var email = ""
    @Published var badge = 0
    @Published var todo: [TodoGroup] = []
    @Published var canNotes = true
    @Published var tab: Tab = .home
    @Published var navigate: Navigate?
    @Published var signInError: String?
    @Published var busy = false

    private init() {
        signedIn = Keychain.get() != nil
        NotificationCenter.default.addObserver(forName: .hqSignedOut, object: nil, queue: .main) { _ in
            Task { @MainActor in AppModel.shared.signOutLocally("Your session ended. Sign in again.") }
        }
    }

    func signIn() async {
        busy = true
        defer { busy = false }
        do {
            let r = try await SignInFlow().run()
            Keychain.set(r.token)
            await WebCookies.install(r.token)
            name = r.name
            email = r.email
            signInError = nil
            signedIn = true
            Push.shared.ask()
            await refresh()
        } catch let e as ASWebAuthenticationSessionError where e.code == .canceledLogin {
            // The person closed the sheet.
        } catch {
            signInError = error.localizedDescription
        }
    }

    /// Who's signed in, the badge and the to-do list; renews the session once a month.
    func refresh() async {
        guard signedIn else { return }
        if let token = Keychain.get() { await WebCookies.install(token) }
        let v = HQConfig.appVersion.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
        guard let h: Hello = try? await HQAPI.shared.get("/api/phone/hello?v=\(v)") else { return }
        name = h.name
        email = h.email
        badge = h.badge
        todo = h.todo
        canNotes = h.canNotes
        if let fresh = h.token {
            Keychain.set(fresh)
            await WebCookies.install(fresh)
        }
        setIconBadge(h.badge)
    }

    func setIconBadge(_ n: Int) {
        badge = n
        UNUserNotificationCenter.current().setBadgeCount(n) { _ in }
    }

    func signOut() async {
        _ = try? await HQAPI.shared.data("/api/phone/session", method: "DELETE")
        signOutLocally(nil)
    }

    func signOutLocally(_ reason: String?) {
        guard signedIn else { return }
        Keychain.set(nil)
        Task { await WebCookies.clear() }
        signedIn = false
        signInError = reason
        todo = []
        setIconBadge(0)
        tab = .home
    }

    /// Opens an HQ page in the tab it belongs to.
    func open(path: String) {
        let p = path.hasPrefix("/") ? path : "/\(path)"
        let target: Tab
        if p == "/today" { target = .todo }
        else if p.hasPrefix("/customerservice") || p == "/cs" { target = .desk }
        else { target = .home }
        tab = target
        navigate = Navigate(tab: target, path: p)
    }

    /// avanthq://open?path=/po/83
    func handle(url: URL) {
        guard url.scheme == HQConfig.callbackScheme else { return }
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        if url.host == "note" { tab = .note; return }
        if let path = items.first(where: { $0.name == "path" })?.value { open(path: path) }
    }
}

/// The session cookie in the web views' shared cookie jar.
enum WebCookies {
    @MainActor
    static func install(_ token: String) async {
        let props: [HTTPCookiePropertyKey: Any] = [
            .domain: HQConfig.host,
            .path: "/",
            .name: HQConfig.sessionCookie,
            .value: token,
            .secure: "TRUE",
            .expires: Date().addingTimeInterval(365 * 24 * 3600),
            HTTPCookiePropertyKey("HttpOnly"): "TRUE",
            .sameSitePolicy: HTTPCookieStringPolicy.sameSiteLax,
        ]
        guard let cookie = HTTPCookie(properties: props) else { return }
        await WKWebsiteDataStore.default().httpCookieStore.setCookie(cookie)
    }

    @MainActor
    static func clear() async {
        let store = WKWebsiteDataStore.default().httpCookieStore
        for cookie in await store.allCookies() where cookie.name == HQConfig.sessionCookie {
            await store.deleteCookie(cookie)
        }
    }
}
