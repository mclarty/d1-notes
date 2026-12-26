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
        .task {
            if UITesting.isEnabled {
                model.loadUITestFixture()
            } else {
                await model.boot()
            }
        }
    }
}

struct BrandHeader: View {
    var title: String
    var subtitle: String

    var body: some View {
        VStack(spacing: 12) {
            Image(systemName: "note.text")
                .font(.system(size: 28, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: 64, height: 64)
                .background(Color.accentColor, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .accessibilityHidden(true)
            Text(title)
                .font(.largeTitle.bold())
                .multilineTextAlignment(.center)
            Text(subtitle)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 8)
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
            .textContentType(.URL)
            .submitLabel(.go)
            .onSubmit { model.applyServerURL() }
    }
}

struct StatusBanner: View {
    let text: String

    var body: some View {
        if !text.isEmpty {
            Text(text)
                .font(.footnote)
                .foregroundStyle(.red)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(12)
                .background(Color.red.opacity(0.08), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
    }
}

struct LoginView: View {
    @Environment(AppModel.self) private var model
    @State private var enrollLink = ""
    @FocusState private var focusedField: Field?

    private enum Field {
        case server
        case enroll
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    BrandHeader(
                        title: model.settings.appName,
                        subtitle: "Connect to your instance, then sign in with a passkey."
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
                        Button {
                            focusedField = nil
                            model.applyServerURL()
                            Task { await model.boot() }
                        } label: {
                            Text("Connect")
                                .font(.body.weight(.semibold))
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.large)
                    }

                    Button {
                        focusedField = nil
                        model.applyServerURL()
                        Task { await model.login() }
                    } label: {
                        Label("Sign in with Passkey", systemImage: "person.badge.key.fill")
                            .font(.headline)
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
                    .accessibilityIdentifier("sign-in-passkey")

                    VStack(alignment: .leading, spacing: 10) {
                        Text("Enroll this device")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(.secondary)
                            .textCase(.uppercase)
                        TextField("Paste enrollment link or code", text: $enrollLink)
                            .focused($focusedField, equals: .enroll)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .submitLabel(.continue)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 12)
                            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .onSubmit { applyInvite(enrollLink) }
                        Button {
                            focusedField = nil
                            applyInvite(enrollLink)
                        } label: {
                            Text("Continue with invite")
                                .font(.body.weight(.semibold))
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.large)
                        .disabled(enrollLink.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }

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
            .toolbar {
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button("Done") { focusedField = nil }
                }
            }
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
    @FocusState private var passphraseFocused: Bool

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    BrandHeader(
                        title: "Unlock encryption keys",
                        subtitle: "This device is signed in, but the master private key is not stored here yet."
                    )
                    SecureField("Recovery passphrase", text: $passphrase)
                        .focused($passphraseFocused)
                        .textContentType(.password)
                        .submitLabel(.go)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 12)
                        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        .onSubmit { unlock() }
                    Button(action: unlock) {
                        Text("Unlock vault")
                            .font(.headline)
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
                    .disabled(passphrase.isEmpty)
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
        }
    }

    private func unlock() {
        passphraseFocused = false
        Task { await model.unlockWithPassphrase(passphrase) }
    }
}
