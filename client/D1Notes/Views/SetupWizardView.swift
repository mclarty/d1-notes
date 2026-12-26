import SwiftUI

struct SetupWizardView: View {
    @Environment(AppModel.self) private var model
    @State private var step = 1
    @State private var appName = "D1 Notes"
    @State private var displayName = ""
    @State private var dateFormat = "iso"
    @State private var theme = "system"
    @State private var defaultCollection = "Notes"
    @State private var publicNotes = true
    @State private var passphrase = ""
    @State private var confirm = ""
    @State private var passkeyName = "This device"

    var body: some View {
        NavigationStack {
            Form {
                Section("Server") { ServerURLField() }
                if step == 1 {
                    Section("Instance") {
                        TextField("Instance title", text: $appName)
                        TextField("Your display name", text: $displayName)
                    }
                } else if step == 2 {
                    Section("Preferences") {
                        Picker("Date format", selection: $dateFormat) {
                            Text("YYYY-MM-DD").tag("iso")
                            Text("Locale short date").tag("locale")
                        }
                        Picker("Theme", selection: $theme) {
                            Text("System").tag("system")
                            Text("Light").tag("light")
                            Text("Dark").tag("dark")
                        }
                        TextField("Default collection name", text: $defaultCollection)
                        Toggle("Allow public notes and collection sites", isOn: $publicNotes)
                    }
                } else {
                    Section("Vault") {
                        Text("This registers a passkey, generates a post-quantum master key on this device, and wraps a recovery copy with a passphrase.")
                        SecureField("Recovery passphrase", text: $passphrase)
                        SecureField("Confirm passphrase", text: $confirm)
                        TextField("Passkey device label", text: $passkeyName)
                    }
                }
                if !model.status.isEmpty {
                    Text(model.status).foregroundStyle(.red)
                }
            }
            .navigationTitle("Create your vault")
            .toolbar {
                if step > 1 {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Back") { step -= 1 }
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(step < 3 ? "Continue" : "Create passkey and vault") {
                        advance()
                    }
                }
            }
        }
    }

    private func advance() {
        model.applyServerURL()
        if step == 1 {
            if appName.trimmingCharacters(in: .whitespaces).isEmpty || displayName.trimmingCharacters(in: .whitespaces).isEmpty {
                model.status = "Enter an instance title and display name."
                return
            }
            step = 2
            return
        }
        if step == 2 {
            if defaultCollection.trimmingCharacters(in: .whitespaces).isEmpty {
                model.status = "Enter a default collection name."
                return
            }
            step = 3
            return
        }
        if passphrase.count < 12 {
            model.status = "Use a recovery passphrase of at least 12 characters."
            return
        }
        if passphrase != confirm {
            model.status = "Passphrases do not match."
            return
        }
        Task {
            await model.runSetup(
                appName: appName,
                displayName: displayName,
                dateFormat: dateFormat,
                theme: theme,
                defaultCollection: defaultCollection,
                publicNotes: publicNotes,
                passphrase: passphrase,
                passkeyName: passkeyName
            )
        }
    }
}

struct EnrollView: View {
    @Environment(AppModel.self) private var model
    @State private var deviceName = "New device"
    @State private var token = ""

    var body: some View {
        NavigationStack {
            Form {
                Section("Server") { ServerURLField() }
                Section {
                    Text("Register a passkey for this iPhone or iPad. If the invite link included the encryption fragment, this device can unlock notes immediately.")
                    TextField("Device label", text: $deviceName)
                    TextField("Manual code", text: $token)
                    if model.enrollWrapKey == nil {
                        Text("This invite is missing the encryption fragment. After the passkey is created you will unlock with the recovery passphrase.")
                            .foregroundStyle(.secondary)
                    }
                    Button("Create passkey and sign in") {
                        model.applyServerURL()
                        Task {
                            await model.completeEnrollment(
                                token: token.isEmpty ? (model.enrollToken ?? "") : token,
                                wrapKey: model.enrollWrapKey,
                                deviceName: deviceName
                            )
                        }
                    }
                    .buttonStyle(.borderedProminent)
                }
                if !model.status.isEmpty {
                    Text(model.status).foregroundStyle(.red)
                }
            }
            .navigationTitle("Add this device")
            .onAppear { token = model.enrollToken ?? "" }
        }
    }
}
