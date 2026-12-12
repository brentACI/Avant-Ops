import Foundation

struct SessionResponse: Decodable {
    let token: String
    let email: String
    let name: String
    let deviceId: String
}

struct TodoRow: Decodable, Identifiable, Hashable {
    let href: String
    let title: String
    let count: Int
    let gray: Bool?
    var id: String { href + title }
}

struct TodoGroup: Decodable, Identifiable, Hashable {
    let section: String
    let rows: [TodoRow]
    var id: String { section }
}

struct Hello: Decodable {
    let email: String
    let name: String
    let badge: Int
    let todo: [TodoGroup]
    let canNotes: Bool
    let token: String?
}

struct Family: Codable, Identifiable, Hashable {
    let family: String
    let name: String
    let skus: [String]
    let status: String
    let notes: Int
    let lastNoteAt: String
    var id: String { family }
    var label: String { family == name ? name : "\(family) · \(name)" }
}

struct ProductsResponse: Codable {
    let families: [Family]
    let topics: [String]
    let canWrite: Bool
}

struct DigestPrefs: Codable, Equatable {
    var on: Bool
    var hours: [Int]
    var days: String
    var sales: Bool
    var skipEmpty: Bool
}

struct PrefsResponse: Decodable {
    let prefs: DigestPrefs
    let timeZone: String
    let canSeeSales: Bool
    let pushReady: Bool
    let pushProblem: String?
}

struct NoteResult: Decodable {
    let ok: Bool
    let id: String?
    let warning: String?
}

struct OKResult: Decodable {
    let ok: Bool?
}

struct TestPushResult: Decodable {
    let result: String
}
