import SwiftUI

struct RootView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Group {
            if model.enrollToken != nil {
                EnrollView()
            } else if model.needsSetup {
                SetupWizardView()
            } else if !model.authenticated {
                LoginView()
            } else if model.showingUnlock || !model.unlocked {
                UnlockView()
            } else {
                NotesSplitView()
            }
        }
        .task { await model.boot() }
    }
}

struct ServerURLField: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        TextField("https://notes.example.com", text: $model.serverURLString)
            .textInputAutocapitalization(.never)
            .keyboardType(.URL)
            .autocorrectionDisabled()
            .onSubmit { model.applyServerURL() }
    }
}

struct LoginView: View {
    @Environment(AppModel.self) private var model
    @State private var enrollLink = ""

    var body: some View {
        NavigationStack {
            Form {
                Section("Server") {
                    ServerURLField()
                    Button("Connect") {
                        model.applyServerURL()
                        Task { await model.boot() }
                    }
                }
                Section {
                    Button("Sign in with Passkey") {
                        model.applyServerURL()
                        Task { await model.login() }
                    }
                    .buttonStyle(.borderedProminent)
                }
                Section("Enroll this device") {
                    TextField("Paste enrollment link or code", text: $enrollLink)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    Button("Continue with invite") {
                        applyInvite(enrollLink)
                    }
                }
                if !model.status.isEmpty {
                    Text(model.status).foregroundStyle(.red)
                }
            }
            .navigationTitle(model.settings.appName)
        }
    }

    private func applyInvite(_ raw: String) {
        model.applyServerURL()
        if let url = URL(string: raw), let parsed = Formatting.parseEnrollURL(url) {
            model.enrollToken = parsed.token
            model.enrollWrapKey = parsed.wrapKey
        } else if !raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            model.enrollToken = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            model.enrollWrapKey = nil
        }
    }
}

struct UnlockView: View {
    @Environment(AppModel.self) private var model
    @State private var passphrase = ""

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text("This device is signed in, but the master private key is not stored here yet.")
                    SecureField("Recovery passphrase", text: $passphrase)
                    Button("Unlock vault") {
                        Task { await model.unlockWithPassphrase(passphrase) }
                    }
                    .buttonStyle(.borderedProminent)
                }
                if !model.status.isEmpty {
                    Text(model.status).foregroundStyle(.red)
                }
            }
            .navigationTitle("Unlock encryption keys")
        }
    }
}
