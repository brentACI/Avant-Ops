import SwiftUI

struct RootView: View {
    @EnvironmentObject private var model: AppModel

    var body: some View {
        if model.signedIn {
            MainTabs()
        } else {
            SignInView()
        }
    }
}

/// Home, To do, Note, Desk, Settings. The web tabs are the same HQ pages as on a computer, so new HQ
/// features show up in the app without an app update.
struct MainTabs: View {
    @EnvironmentObject private var model: AppModel

    var body: some View {
        TabView(selection: $model.tab) {
            WebScreen(tab: .home, start: "/")
                .tabItem { Label("Home", systemImage: "house") }
                .tag(AppModel.Tab.home)
            WebScreen(tab: .todo, start: "/today")
                .tabItem { Label("To do", systemImage: "checklist") }
                .badge(model.badge)
                .tag(AppModel.Tab.todo)
            QuickNoteView()
                .tabItem { Label("Note", systemImage: "square.and.pencil") }
                .tag(AppModel.Tab.note)
            WebScreen(tab: .desk, start: "/customerservice")
                .tabItem { Label("Desk", systemImage: "tray") }
                .tag(AppModel.Tab.desk)
            SettingsView()
                .tabItem { Label("Settings", systemImage: "gearshape") }
                .tag(AppModel.Tab.settings)
        }
    }
}

struct SignInView: View {
    @EnvironmentObject private var model: AppModel

    var body: some View {
        VStack(spacing: 24) {
            Spacer()
            Image("Logo")
                .resizable()
                .scaledToFit()
                .frame(maxWidth: 240)
            Text("HQ")
                .font(.system(size: 44, weight: .bold))
                .foregroundStyle(Color.hqRed)
            Spacer()
            if let error = model.signInError {
                Text(error)
                    .font(.callout)
                    .foregroundStyle(.red)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal)
            }
            Button {
                Task { await model.signIn() }
            } label: {
                HStack {
                    if model.busy { ProgressView().tint(.white) }
                    Text("Sign in with your Avant Google account")
                        .fontWeight(.semibold)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 6)
            }
            .buttonStyle(.borderedProminent)
            .tint(.hqRed)
            .disabled(model.busy)
            .padding(.horizontal, 24)
            Text("Only @avantclimbing.com accounts with an Avant HQ role can sign in.")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 32)
                .padding(.bottom, 24)
        }
        .background(Color.white.ignoresSafeArea())
    }
}
