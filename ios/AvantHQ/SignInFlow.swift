import AuthenticationServices
import CryptoKit
import UIKit

/// Google sign-in through Apple's sign-in sheet, then a session token from HQ (src/lib/phone/auth.ts).
/// PKCE: HQ only hands out the session to the app that started the sign-in.
@MainActor
final class SignInFlow: NSObject, ASWebAuthenticationPresentationContextProviding {
    private var session: ASWebAuthenticationSession?

    nonisolated func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        MainActor.assumeIsolated {
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            return scenes.flatMap(\.windows).first(where: \.isKeyWindow) ?? scenes.first?.windows.first ?? UIWindow()
        }
    }

    func run() async throws -> SessionResponse {
        let verifier = Self.randomVerifier()
        let challenge = Data(SHA256.hash(data: Data(verifier.utf8))).base64URL
        var comps = URLComponents(url: HQConfig.url("/phone/signin"), resolvingAgainstBaseURL: false)!
        comps.queryItems = [URLQueryItem(name: "challenge", value: challenge)]
        let start = comps.url!

        let callback: URL = try await withCheckedThrowingContinuation { cont in
            let s = ASWebAuthenticationSession(url: start, callbackURLScheme: HQConfig.callbackScheme) { url, error in
                if let url {
                    cont.resume(returning: url)
                } else {
                    cont.resume(throwing: error ?? HQError(message: "Sign-in didn't finish.", status: -1))
                }
            }
            s.presentationContextProvider = self
            s.prefersEphemeralWebBrowserSession = false
            self.session = s
            if !s.start() {
                cont.resume(throwing: HQError(message: "Couldn't open the sign-in sheet.", status: -1))
            }
        }

        let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
        if let message = items.first(where: { $0.name == "error" })?.value {
            throw HQError(message: message, status: -1)
        }
        guard let code = items.first(where: { $0.name == "code" })?.value else {
            throw HQError(message: "Sign-in didn't finish. Try again.", status: -1)
        }
        struct Body: Encodable {
            let code: String
            let verifier: String
            let name: String
            let model: String
            let appVersion: String
        }
        let body = Body(code: code, verifier: verifier, name: UIDevice.current.name, model: Self.model(), appVersion: HQConfig.appVersion)
        return try await HQAPI.shared.send("/api/phone/session", json: body, auth: false, as: SessionResponse.self)
    }

    private static func randomVerifier() -> String {
        var bytes = [UInt8](repeating: 0, count: 48)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        return Data(bytes).base64URL
    }

    /// e.g. "iPhone16,2".
    private static func model() -> String {
        var info = utsname()
        uname(&info)
        return withUnsafeBytes(of: &info.machine) { raw in
            String(decoding: raw.prefix(while: { $0 != 0 }), as: UTF8.self)
        }
    }
}
