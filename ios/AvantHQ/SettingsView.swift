import SwiftUI
import UserNotifications

struct SettingsView: View {
    @EnvironmentObject private var model: AppModel
    @EnvironmentObject private var outbox: Outbox
    @State private var confirmSignOut = false

    var body: some View {
        NavigationStack {
            List {
                Section("Signed in") {
                    LabeledContent("Name", value: model.name)
                    LabeledContent("Email", value: model.email)
                }
                Section {
                    NavigationLink {
                        NotificationSettingsView()
                    } label: {
                        Label("Notifications", systemImage: "bell.badge")
                    }
                    NavigationLink {
                        TodoListView()
                    } label: {
                        HStack {
                            Label("To do", systemImage: "checklist")
                            Spacer()
                            if model.badge > 0 { Text("\(model.badge)").foregroundStyle(.white).font(.caption.bold()).padding(.horizontal, 7).padding(.vertical, 2).background(Capsule().fill(Color.hqRed)) }
                        }
                    }
                }
                if !outbox.items.isEmpty {
                    Section("Quick notes") {
                        LabeledContent("Waiting to send", value: "\(outbox.items.count)")
                        Button("Send now") { outbox.flush() }
                    }
                }
                Section {
                    Link(destination: URL(string: "https://hq.avantclimbing.com")!) {
                        Label("Open HQ in Safari", systemImage: "safari")
                    }
                } footer: {
                    Text("Tip: press and hold the app icon for New note, To do and Customer service. Share photos from any app to “Avant HQ note”.")
                }
                Section {
                    Button("Sign out", role: .destructive) { confirmSignOut = true }
                } footer: {
                    Text("Avant HQ \(HQConfig.appVersion)")
                }
            }
            .navigationTitle("Settings")
            .confirmationDialog("Sign out of Avant HQ on this iPhone?", isPresented: $confirmSignOut, titleVisibility: .visible) {
                Button("Sign out", role: .destructive) { Task { await model.signOut() } }
            }
        }
    }
}

/// The to-do list, natively (the To do tab shows the same thing as an HQ page).
struct TodoListView: View {
    @EnvironmentObject private var model: AppModel

    var body: some View {
        List {
            if model.todo.isEmpty {
                Text("Nothing to act on. Time to go climbing.").foregroundStyle(.secondary)
            }
            ForEach(model.todo) { group in
                Section(group.section) {
                    ForEach(group.rows) { row in
                        Button {
                            model.open(path: row.href)
                        } label: {
                            HStack(spacing: 10) {
                                Text("\(row.count)")
                                    .font(.caption.bold())
                                    .foregroundStyle(.white)
                                    .frame(minWidth: 26)
                                    .padding(.vertical, 2)
                                    .background(Capsule().fill(row.gray == true ? Color.gray : Color.hqRed))
                                Text(Self.clean(row.title)).foregroundStyle(.primary)
                            }
                        }
                    }
                }
            }
        }
        .navigationTitle("To do")
        .refreshable { await model.refresh() }
    }

    static func clean(_ title: String) -> String {
        let t = title.replacingOccurrences(of: #"^\d+\s+"#, with: "", options: .regularExpression)
        return t.prefix(1).uppercased() + t.dropFirst()
    }
}

/// Digest times, per person (every phone of theirs follows). Saved to HQ as soon as they change.
struct NotificationSettingsView: View {
    @ObservedObject private var push = Push.shared
    @State private var prefs: DigestPrefs?
    @State private var info: PrefsResponse?
    @State private var error: String?
    @State private var testResult: String?
    @State private var testing = false

    private let hours = Array(5...22)

    var body: some View {
        List {
            switch push.status {
            case .denied:
                Section {
                    Text("Notifications are off for Avant HQ in iOS Settings.")
                    Button("Open iOS Settings") {
                        if let url = URL(string: UIApplication.openNotificationSettingsURLString) { UIApplication.shared.open(url) }
                    }
                }
            case .notDetermined:
                Section {
                    Button("Allow notifications") { Push.shared.ask() }
                }
            default:
                EmptyView()
            }
            if let problem = info?.pushProblem {
                Section {
                    Label(problem, systemImage: "exclamationmark.triangle").foregroundStyle(.orange)
                } footer: {
                    Text("An admin finishes this once in HQ (Settings → Connections).")
                }
            }
            if let error {
                Section { Text(error).foregroundStyle(.red) }
            }
            if let binding = Binding($prefs) {
                Section {
                    Toggle("Daily digest", isOn: binding.on)
                } footer: {
                    Text("One notification at each time you pick: what's red in HQ (what to do today). No pings for every new item.")
                }
                if binding.wrappedValue.on {
                    Section("Times (\(info?.timeZone.replacingOccurrences(of: "_", with: " ") ?? "Pacific"))") {
                        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 4), spacing: 8) {
                            ForEach(hours, id: \.self) { h in
                                let on = binding.wrappedValue.hours.contains(h)
                                Button {
                                    var hs = Set(binding.wrappedValue.hours)
                                    if on { hs.remove(h) } else { hs.insert(h) }
                                    binding.wrappedValue.hours = hs.sorted()
                                } label: {
                                    Text(Self.label(h))
                                        .font(.subheadline.weight(on ? .semibold : .regular))
                                        .frame(maxWidth: .infinity, minHeight: 34)
                                        .foregroundStyle(on ? Color.white : Color.primary)
                                        .background(RoundedRectangle(cornerRadius: 8).fill(on ? Color.hqRed : Color(.secondarySystemFill)))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .padding(.vertical, 4)
                        Picker("Days", selection: binding.days) {
                            Text("Every day").tag("every")
                            Text("Weekdays").tag("weekdays")
                        }
                        .pickerStyle(.segmented)
                    }
                    Section {
                        if info?.canSeeSales == true {
                            Toggle("Yesterday's sales in the first one", isOn: binding.sales)
                        }
                        Toggle("Skip when nothing's red", isOn: binding.skipEmpty)
                    }
                }
                Section {
                    Button {
                        Task { await test() }
                    } label: {
                        HStack {
                            Text("Send my digest now")
                            if testing { Spacer(); ProgressView() }
                        }
                    }
                    .disabled(testing)
                    if let testResult { Text(testResult).font(.footnote).foregroundStyle(.secondary) }
                }
            } else if error == nil {
                ProgressView()
            }
        }
        .navigationTitle("Notifications")
        .task { await load() }
        .onChange(of: prefs) { old, new in
            guard old != nil, let new else { return }
            Task { await save(new) }
        }
    }

    static func label(_ h: Int) -> String {
        let hour = h % 12 == 0 ? 12 : h % 12
        return "\(hour) \(h < 12 ? "AM" : "PM")"
    }

    private func load() async {
        await push.refreshStatus()
        do {
            let r: PrefsResponse = try await HQAPI.shared.get("/api/phone/prefs")
            info = r
            prefs = r.prefs
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func save(_ p: DigestPrefs) async {
        do {
            _ = try await HQAPI.shared.send("/api/phone/prefs", method: "PUT", json: p, as: OKResult.self)
            error = nil
        } catch {
            self.error = "Couldn't save: \(error.localizedDescription)"
        }
    }

    private func test() async {
        testing = true
        defer { testing = false }
        if push.status != .authorized && push.status != .provisional { Push.shared.ask() }
        do {
            let r: TestPushResult = try await HQAPI.shared.send("/api/phone/test-push", json: [String: String](), as: TestPushResult.self)
            testResult = r.result
        } catch {
            testResult = error.localizedDescription
        }
    }
}
