import Foundation
import Security

/// The session token, kept in the keychain (shared with the share sheet when the app is signed).
enum Keychain {
    private static let service = "com.avantclimbing.hq"

    private static func query(_ account: String, group: String?) -> [String: Any] {
        var q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        if let group { q[kSecAttrAccessGroup as String] = group }
        return q
    }

    static func set(_ value: String?, for account: String = "session") {
        let groups: [String?] = [HQConfig.keychainGroup, nil]
        for group in groups { SecItemDelete(query(account, group: group) as CFDictionary) }
        guard let value, let data = value.data(using: .utf8) else { return }
        for group in groups {
            var q = query(account, group: group)
            q[kSecValueData as String] = data
            q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
            if SecItemAdd(q as CFDictionary, nil) == errSecSuccess { return }
        }
    }

    static func get(_ account: String = "session") -> String? {
        let groups: [String?] = [HQConfig.keychainGroup, nil]
        for group in groups {
            var q = query(account, group: group)
            q[kSecReturnData as String] = true
            q[kSecMatchLimit as String] = kSecMatchLimitOne
            var out: AnyObject?
            if SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess,
               let data = out as? Data, let s = String(data: data, encoding: .utf8), !s.isEmpty {
                return s
            }
        }
        return nil
    }
}
