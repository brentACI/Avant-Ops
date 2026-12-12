import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// "Avant HQ note" in the share sheet: photos, text or a link from any app, straight into a product's notes.
@objc(ShareViewController)
final class ShareViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        let model = ShareModel(context: extensionContext)
        let host = UIHostingController(rootView: ShareView(model: model))
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)
        Task { await model.loadAttachments() }
    }
}

@MainActor
final class ShareModel: ObservableObject {
    weak var context: NSExtensionContext?
    @Published var text = ""
    @Published var photos: [Data] = []
    @Published var thumbs: [UIImage] = []
    @Published var sending = false
    @Published var error: String?
    let store = ProductStore()

    init(context: NSExtensionContext?) {
        self.context = context
    }

    var signedIn: Bool { Keychain.get() != nil }

    func loadAttachments() async {
        let items = (context?.inputItems as? [NSExtensionItem]) ?? []
        var lines: [String] = []
        for item in items {
            for provider in item.attachments ?? [] {
                if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
                    if let img = await Self.image(from: provider), let jpeg = ImageShrink.jpeg(img) {
                        photos.append(jpeg)
                        thumbs.append(img.preparingThumbnail(of: CGSize(width: 160, height: 160)) ?? img)
                    }
                } else if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
                    if let url = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL { lines.append(url.absoluteString) }
                } else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
                    if let s = try? await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String { lines.append(s) }
                }
            }
        }
        if !lines.isEmpty { text = lines.joined(separator: "\n") }
    }

    private static func image(from provider: NSItemProvider) async -> UIImage? {
        if let data = try? await provider.loadItem(forTypeIdentifier: UTType.image.identifier) {
            if let url = data as? URL, let d = try? Data(contentsOf: url) { return UIImage(data: d) }
            if let d = data as? Data { return UIImage(data: d) }
            if let img = data as? UIImage { return img }
        }
        return nil
    }

    func send(family: String, topic: String) async {
        sending = true
        defer { sending = false }
        do {
            let r = try await HQAPI.shared.addNote(family: family, topic: topic, text: text.trimmingCharacters(in: .whitespacesAndNewlines), photos: photos, clientId: UUID().uuidString)
            if let w = r.warning { error = "Saved, but: \(w)" }
            context?.completeRequest(returningItems: nil)
        } catch {
            self.error = "Not sent: \(error.localizedDescription) Try again, or use Quick note in the app (it keeps notes until you're online)."
        }
    }

    func cancel() {
        context?.cancelRequest(withError: NSError(domain: "AvantHQ", code: 0))
    }
}

struct ShareView: View {
    @ObservedObject var model: ShareModel
    @ObservedObject private var store: ProductStore
    @AppStorage("share.family") private var family = ""
    @State private var topic = "Note"

    init(model: ShareModel) {
        self.model = model
        self.store = model.store
    }

    var body: some View {
        NavigationStack {
            Form {
                if !model.signedIn {
                    Section {
                        Text("Open Avant HQ and sign in first.").foregroundStyle(.secondary)
                    }
                } else {
                    Section("Product") {
                        NavigationLink {
                            ProductPickerView(store: store, selection: $family)
                        } label: {
                            Text(store.family(family)?.label ?? "Pick a product")
                                .foregroundStyle(store.family(family) == nil ? .secondary : .primary)
                        }
                        Picker("Topic", selection: $topic) {
                            ForEach(store.topics, id: \.self) { Text($0).tag($0) }
                        }
                    }
                    Section("Note") {
                        TextEditor(text: $model.text).frame(minHeight: 110)
                    }
                    if !model.thumbs.isEmpty {
                        Section("\(model.thumbs.count) photo(s)") {
                            ScrollView(.horizontal, showsIndicators: false) {
                                HStack {
                                    ForEach(Array(model.thumbs.enumerated()), id: \.offset) { _, img in
                                        Image(uiImage: img).resizable().scaledToFill().frame(width: 72, height: 72).clipShape(RoundedRectangle(cornerRadius: 8))
                                    }
                                }
                            }
                        }
                    }
                    if let error = model.error {
                        Section { Text(error).foregroundStyle(.red) }
                    }
                }
            }
            .navigationTitle("Avant HQ note")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { model.cancel() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if model.sending {
                        ProgressView()
                    } else {
                        Button("Send") { Task { await model.send(family: family, topic: topic) } }
                            .disabled(!model.signedIn || store.family(family) == nil || (model.text.isEmpty && model.photos.isEmpty))
                    }
                }
            }
            .task { if model.signedIn { await store.refresh() } }
        }
        .tint(.hqRed)
    }
}
