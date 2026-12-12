import Foundation
import Network

/// Quick notes waiting to reach HQ. A note is saved on the phone first and sent right away when
/// online; offline (a factory floor, a crag) it waits and goes out by itself when the phone is back online.
@MainActor
final class Outbox: ObservableObject {
    static let shared = Outbox()

    struct Item: Codable, Identifiable {
        let id: String
        let family: String
        let familyLabel: String
        let topic: String
        let text: String
        let photoFiles: [String]
        let createdAt: Date
        var error: String?
    }

    @Published private(set) var items: [Item] = []
    @Published private(set) var sending = false
    @Published var lastSent: String?

    private let monitor = NWPathMonitor()
    private let dir: URL = {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
        let d = base.appendingPathComponent("Outbox", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }()
    private var file: URL { dir.appendingPathComponent("outbox.json") }

    private init() {
        if let data = try? Data(contentsOf: file), let saved = try? JSONDecoder().decode([Item].self, from: data) {
            items = saved
        }
        monitor.pathUpdateHandler = { path in
            guard path.status == .satisfied else { return }
            Task { @MainActor in Outbox.shared.flush() }
        }
        monitor.start(queue: DispatchQueue(label: "hq.outbox.network"))
    }

    private func save() {
        if let data = try? JSONEncoder().encode(items) { try? data.write(to: file, options: .atomic) }
    }

    /// Keeps the note (and its photos) on the phone, then tries to send it.
    func add(family: Family, topic: String, text: String, photos: [Data]) {
        let id = UUID().uuidString
        var files: [String] = []
        for (i, photo) in photos.enumerated() {
            let name = "\(id)-\(i + 1).jpg"
            if (try? photo.write(to: dir.appendingPathComponent(name), options: .atomic)) != nil { files.append(name) }
        }
        items.append(Item(id: id, family: family.family, familyLabel: family.label, topic: topic, text: text, photoFiles: files, createdAt: Date()))
        save()
        flush()
    }

    func remove(_ item: Item) {
        for f in item.photoFiles { try? FileManager.default.removeItem(at: dir.appendingPathComponent(f)) }
        items.removeAll { $0.id == item.id }
        save()
    }

    /// Sends what's waiting, oldest first. Stops at the first network problem (it's offline); a note HQ
    /// refuses (say, the product is gone) keeps its reason so you can fix or delete it.
    func flush() {
        guard !sending, !items.isEmpty, Keychain.get() != nil else { return }
        sending = true
        Task {
            defer { sending = false }
            for item in items {
                let photos = item.photoFiles.compactMap { try? Data(contentsOf: dir.appendingPathComponent($0)) }
                do {
                    let r = try await HQAPI.shared.addNote(family: item.family, topic: item.topic, text: item.text, photos: photos, clientId: item.id)
                    remove(item)
                    lastSent = r.warning.map { "Note added to \(item.familyLabel), but: \($0)" } ?? "Note added to \(item.familyLabel)."
                } catch let e as HQError {
                    if e.isNetwork || e.status == 401 || e.status >= 500 { break }
                    if let i = items.firstIndex(where: { $0.id == item.id }) {
                        items[i].error = e.message
                        save()
                    }
                } catch {
                    break
                }
            }
        }
    }
}
