import SwiftUI
import PhotosUI

/// Quick note: a product developer note with photos, in three taps. Works offline (Outbox).
struct QuickNoteView: View {
    @EnvironmentObject private var outbox: Outbox
    @EnvironmentObject private var model: AppModel
    @StateObject private var store = ProductStore()
    @AppStorage("note.family") private var family = ""
    @AppStorage("note.topic") private var topic = "Note"
    @AppStorage("note.draft") private var text = ""
    @State private var photos: [UIImage] = []
    @State private var picked: [PhotosPickerItem] = []
    @State private var camera = false
    @FocusState private var typing: Bool

    private var selected: Family? { store.family(family) }
    private var canSave: Bool { selected != nil && (!text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !photos.isEmpty) }

    var body: some View {
        NavigationStack {
            Form {
                if !model.canNotes {
                    Section {
                        Text("Your role can't add product notes. Ask an Avant HQ admin.").foregroundStyle(.secondary)
                    }
                }
                Section("Product") {
                    NavigationLink {
                        ProductPickerView(store: store, selection: $family)
                    } label: {
                        Text(selected?.label ?? "Pick a product").foregroundStyle(selected == nil ? .secondary : .primary)
                    }
                    Picker("Topic", selection: $topic) {
                        ForEach(store.topics, id: \.self) { Text($0).tag($0) }
                    }
                }
                Section("Note") {
                    TextEditor(text: $text)
                        .frame(minHeight: 150)
                        .focused($typing)
                }
                Section("Photos") {
                    if !photos.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                ForEach(Array(photos.enumerated()), id: \.offset) { i, img in
                                    Image(uiImage: img)
                                        .resizable()
                                        .scaledToFill()
                                        .frame(width: 84, height: 84)
                                        .clipShape(RoundedRectangle(cornerRadius: 8))
                                        .overlay(alignment: .topTrailing) {
                                            Button {
                                                photos.remove(at: i)
                                            } label: {
                                                Image(systemName: "xmark.circle.fill").symbolRenderingMode(.palette).foregroundStyle(.white, .black.opacity(0.6))
                                            }
                                            .padding(4)
                                        }
                                }
                            }
                        }
                    }
                    HStack {
                        if CameraPicker.available {
                            Button {
                                camera = true
                            } label: {
                                Label("Camera", systemImage: "camera")
                            }
                            .buttonStyle(.bordered)
                        }
                        PhotosPicker(selection: $picked, maxSelectionCount: 12, matching: .images) {
                            Label("Library", systemImage: "photo.on.rectangle")
                        }
                        .buttonStyle(.bordered)
                    }
                }
                if !outbox.items.isEmpty {
                    Section {
                        ForEach(outbox.items) { item in
                            VStack(alignment: .leading, spacing: 2) {
                                Text(item.familyLabel).font(.subheadline.weight(.semibold))
                                Text(item.text.isEmpty ? "\(item.photoFiles.count) photo(s)" : item.text).lineLimit(2).font(.subheadline)
                                Text(item.error ?? (outbox.sending ? "Sending…" : "Waiting for a connection"))
                                    .font(.caption)
                                    .foregroundStyle(item.error == nil ? Color.secondary : Color.red)
                            }
                            .swipeActions {
                                Button("Delete", role: .destructive) { outbox.remove(item) }
                            }
                        }
                        Button("Send now") { outbox.flush() }
                    } header: {
                        Text("Waiting to send")
                    } footer: {
                        Text("Saved on this phone. They go out by themselves when you're online.")
                    }
                }
                if let sent = outbox.lastSent {
                    Section {
                        Label(sent, systemImage: "checkmark.circle.fill").foregroundStyle(.green)
                    }
                }
            }
            .navigationTitle("Quick note")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", action: save).disabled(!canSave || !model.canNotes)
                }
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button("Done") { typing = false }
                }
            }
            .sheet(isPresented: $camera) {
                CameraPicker { photos.append($0) }.ignoresSafeArea()
            }
            .onChange(of: picked) { _, items in
                Task { await load(items) }
            }
            .task { await store.refresh() }
        }
    }

    private func load(_ items: [PhotosPickerItem]) async {
        for item in items {
            if let data = try? await item.loadTransferable(type: Data.self), let img = UIImage(data: data) {
                photos.append(img)
            }
        }
        picked = []
    }

    private func save() {
        guard let fam = selected else { return }
        let jpegs = photos.compactMap { ImageShrink.jpeg($0) }
        outbox.add(family: fam, topic: topic, text: text.trimmingCharacters(in: .whitespacesAndNewlines), photos: jpegs)
        text = ""
        photos = []
        typing = false
        UINotificationFeedbackGenerator().notificationOccurred(.success)
    }
}
