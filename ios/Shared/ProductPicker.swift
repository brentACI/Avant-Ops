import SwiftUI

/// The product list for notes: cached on the phone so the picker works offline, refreshed from HQ.
@MainActor
final class ProductStore: ObservableObject {
    @Published var families: [Family] = []
    @Published var topics: [String] = ["Note", "Prototyping", "Quote", "Timeline", "Testing", "Sourcing", "Decision"]
    @Published var canWrite = true
    @Published var error: String?
    @Published var loading = false

    private var cacheURL: URL? {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?.appendingPathComponent("hq-products.json")
    }

    init() {
        if let url = cacheURL, let data = try? Data(contentsOf: url), let cached = try? JSONDecoder().decode(ProductsResponse.self, from: data) {
            apply(cached)
        }
    }

    private func apply(_ r: ProductsResponse) {
        families = r.families
        if !r.topics.isEmpty { topics = r.topics }
        canWrite = r.canWrite
    }

    func refresh() async {
        loading = true
        defer { loading = false }
        do {
            let data = try await HQAPI.shared.data("/api/phone/products")
            let r = try JSONDecoder().decode(ProductsResponse.self, from: data)
            apply(r)
            error = nil
            if let url = cacheURL { try? data.write(to: url, options: .atomic) }
        } catch {
            self.error = families.isEmpty ? error.localizedDescription : nil
        }
    }

    func family(_ id: String) -> Family? { families.first { $0.family == id } }
}

/// Pick a product family (its colors and spare parts share one notes feed).
struct ProductPickerView: View {
    @ObservedObject var store: ProductStore
    @Binding var selection: String
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""

    private var shown: [Family] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        guard !q.isEmpty else { return store.families }
        return store.families.filter { f in
            f.family.lowercased().contains(q) || f.name.lowercased().contains(q) || f.skus.contains { $0.lowercased().contains(q) }
        }
    }

    var body: some View {
        List {
            if let error = store.error {
                Text(error).foregroundStyle(.secondary)
            }
            ForEach(shown) { f in
                Button {
                    selection = f.family
                    dismiss()
                } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(f.label).foregroundStyle(.primary)
                            Text(f.notes == 1 ? "1 note" : "\(f.notes) notes").font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer()
                        if f.family == selection { Image(systemName: "checkmark").foregroundStyle(Color.hqRed) }
                    }
                }
            }
        }
        .overlay {
            if store.families.isEmpty && store.loading { ProgressView() }
        }
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "SKU or name")
        .navigationTitle("Product")
        .navigationBarTitleDisplayMode(.inline)
        .task { await store.refresh() }
    }
}
