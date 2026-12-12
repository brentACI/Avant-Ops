import Foundation
import SwiftUI

/// Where Avant HQ lives and how the app identifies itself. Shared by the app and the share sheet.
enum HQConfig {
    /// The Avant HQ service the phone talks to (no IAP in front; the app signs in itself). Set in project.yml.
    static let baseURL: URL = {
        let raw = (Bundle.main.object(forInfoDictionaryKey: "HQBaseURL") as? String) ?? ""
        return URL(string: raw.isEmpty || raw.hasPrefix("$") ? "https://avant-hq-connector-1099317411441.us-west1.run.app" : raw)!
    }()

    static var host: String { baseURL.host ?? "" }

    /// The app's own link scheme (sign-in comes back on avanthq://signin).
    static let callbackScheme = "avanthq"

    /// The session cookie the web pages read (src/lib/phone/auth.ts on the server).
    static let sessionCookie = "hq_app"

    /// Marks requests as coming from the app (the server shows Sign in instead of a 404 when a session ends).
    static let userAgentTag = "AvantHQ-iOS"

    static var shortVersion: String { (Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String) ?? "1.0" }
    static var build: String { (Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String) ?? "1" }
    static var appVersion: String { "\(shortVersion) (\(build))" }

    /// The keychain group the app and the share sheet both read the session from.
    static var keychainGroup: String? {
        guard let prefix = Bundle.main.object(forInfoDictionaryKey: "AppIdentifierPrefix") as? String,
              !prefix.isEmpty, !prefix.hasPrefix("$") else { return nil }
        return prefix + "com.avantclimbing.hq.shared"
    }

    static func url(_ path: String) -> URL {
        URL(string: path, relativeTo: baseURL)?.absoluteURL ?? baseURL
    }
}

extension Color {
    /// Avant red (#c3091f).
    static let hqRed = Color(red: 0.765, green: 0.035, blue: 0.122)
}

extension Data {
    var base64URL: String {
        base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
}
