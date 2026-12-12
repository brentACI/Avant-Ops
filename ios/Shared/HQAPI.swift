import Foundation

struct HQError: LocalizedError {
    let message: String
    let status: Int
    var errorDescription: String? { message }
    /// No answer from HQ at all (offline, timeout): worth trying again later.
    var isNetwork: Bool { status == 0 }
}

extension Notification.Name {
    /// HQ said the session is over (401): the app shows Sign in.
    static let hqSignedOut = Notification.Name("hqSignedOut")
}

/// The app's JSON calls to Avant HQ (/api/phone/*), signed with the session token.
final class HQAPI {
    static let shared = HQAPI()

    private let session: URLSession = {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 30
        c.timeoutIntervalForResource = 120
        c.httpShouldSetCookies = false
        c.httpCookieAcceptPolicy = .never
        return URLSession(configuration: c)
    }()

    var token: String? { Keychain.get() }

    func data(_ path: String, method: String = "GET", body: Data? = nil, contentType: String? = nil, auth: Bool = true) async throws -> Data {
        var req = URLRequest(url: HQConfig.url(path))
        req.httpMethod = method
        req.httpBody = body
        if let contentType { req.setValue(contentType, forHTTPHeaderField: "Content-Type") }
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue("\(HQConfig.userAgentTag)/\(HQConfig.shortVersion).\(HQConfig.build)", forHTTPHeaderField: "User-Agent")
        if auth {
            guard let token else { throw HQError(message: "Signed out. Open Avant HQ and sign in.", status: 401) }
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: req)
        } catch {
            throw HQError(message: error.localizedDescription, status: 0)
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 401 && auth {
            NotificationCenter.default.post(name: .hqSignedOut, object: nil)
        }
        guard (200..<300).contains(status) else {
            let message = (try? JSONDecoder().decode(ErrorBody.self, from: data))?.error ?? "Avant HQ answered \(status)."
            throw HQError(message: message, status: status == 0 ? -1 : status)
        }
        return data
    }

    func get<T: Decodable>(_ path: String, as type: T.Type = T.self) async throws -> T {
        try JSONDecoder().decode(T.self, from: try await data(path))
    }

    func send<B: Encodable, T: Decodable>(_ path: String, method: String = "POST", json: B, auth: Bool = true, as type: T.Type = T.self) async throws -> T {
        let body = try JSONEncoder().encode(json)
        return try JSONDecoder().decode(T.self, from: try await data(path, method: method, body: body, contentType: "application/json", auth: auth))
    }

    /// A product developer note (Quick note and the share sheet). `clientId` makes a retry safe: HQ adds it once.
    func addNote(family: String, topic: String, text: String, photos: [Data], clientId: String) async throws -> NoteResult {
        var form = Multipart()
        form.field("family", family)
        form.field("topic", topic)
        form.field("text", text)
        form.field("clientId", clientId)
        for (i, photo) in photos.enumerated() {
            form.file("photos", filename: "photo-\(i + 1).jpg", type: "image/jpeg", data: photo)
        }
        let data = try await data("/api/phone/notes", method: "POST", body: form.finish(), contentType: form.contentType)
        return try JSONDecoder().decode(NoteResult.self, from: data)
    }
}

private struct ErrorBody: Decodable {
    let error: String
}

/// multipart/form-data, for notes with photos.
struct Multipart {
    let boundary = "HQ-\(UUID().uuidString)"
    private var body = Data()

    var contentType: String { "multipart/form-data; boundary=\(boundary)" }

    mutating func field(_ name: String, _ value: String) {
        body.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"\r\n\r\n".utf8))
        body.append(Data(value.utf8))
        body.append(Data("\r\n".utf8))
    }

    mutating func file(_ name: String, filename: String, type: String, data: Data) {
        body.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"; filename=\"\(filename)\"\r\nContent-Type: \(type)\r\n\r\n".utf8))
        body.append(data)
        body.append(Data("\r\n".utf8))
    }

    func finish() -> Data {
        var out = body
        out.append(Data("--\(boundary)--\r\n".utf8))
        return out
    }
}
