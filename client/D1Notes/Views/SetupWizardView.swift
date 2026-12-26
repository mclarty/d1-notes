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
                        LabeledContent("Instance title") {
                            TextField("Required", text: $appName)
                                .multilineTextAlignment(.trailing)
                        }
                        LabeledContent("Display name") {
                            TextField("Required", text: $displayName)
                                .multilineTextAlignment(.trailing)
                        }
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
                        LabeledContent("Default collection") {
                            TextField("Required", text: $defaultCollection)
                                .multilineTextAlignment(.trailing)
                        }
                        Toggle("Allow public notes and collection sites", isOn: $publicNotes)
                    }
                } else {
                    Section("Vault") {
                        Text("This registers a passkey, generates a post-quantum master key on this device, and wraps a recovery copy with a passphrase.")
                            .foregroundStyle(.secondary)
                        LabeledContent("Recovery passphrase") {
                            SecureField("Required", text: $passphrase)
                                .multilineTextAlignment(.trailing)
                        }
                        LabeledContent("Confirm passphrase") {
                            SecureField("Required", text: $confirm)
                                .multilineTextAlignment(.trailing)
                        }
                        LabeledContent("Passkey label") {
                            TextField("This device", text: $passkeyName)
                                .multilineTextAlignment(.trailing)
                        }
                    }
                }
                if !model.status.isEmpty {
                    Section {
                        Text(model.status).foregroundStyle(.red)
                    }
                }
            }
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle("Create your vault")
            .navigationBarTitleDisplayMode(.large)
            .safeAreaInset(edge: .bottom) {
                Text("Step \(step) of 3")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 8)
                    .background(.bar)
            }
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
                    .fontWeight(.semibold)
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
    @FocusState private var focusedField: Field?

    private enum Field {
        case server
        case device
        case token
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    BrandHeader(
                        title: "Add this device",
                        subtitle: "Register a passkey for this iPhone or iPad. If the invite link included the encryption fragment, this device can unlock notes immediately."
                    )

                    VStack(alignment: .leading, spacing: 10) {
                        Text("Server")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(.secondary)
                            .textCase(.uppercase)
                        ServerURLField()
                            .focused($focusedField, equals: .server)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 12)
                            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }

                    VStack(alignment: .leading, spacing: 10) {
                        TextField("Device label", text: $deviceName)
                            .focused($focusedField, equals: .device)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 12)
                            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        TextField("Manual code", text: $token)
                            .focused($focusedField, equals: .token)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .padding(.horizontal, 14)
                            .padding(.vertical, 12)
                            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        if model.enrollWrapKey == nil {
                            Text("This invite is missing the encryption fragment. After the passkey is created you will unlock with the recovery passphrase.")
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                    }

                    Button {
                        focusedField = nil
                        model.applyServerURL()
                        Task {
                            await model.completeEnrollment(
                                token: token.isEmpty ? (model.enrollToken ?? "") : token,
                                wrapKey: model.enrollWrapKey,
                                deviceName: deviceName
                            )
                        }
                    } label: {
                        Text("Create passkey and sign in")
                            .font(.headline)
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)

                    StatusBanner(text: model.status)
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 16)
                .frame(maxWidth: 560)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Color(.systemGroupedBackground))
            .navigationBarTitleDisplayMode(.inline)
            .onAppear { token = model.enrollToken ?? "" }
        }
    }
}
