import CoreImage.CIFilterBuiltins
import SwiftUI

struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var newCollection = ""
    @State private var tokenName = ""
    @State private var tokenRead = true
    @State private var tokenWrite = false
    @State private var tokenOutput = ""
    @State private var tokens: [TokenRecord] = []
    @State private var passkeys: [PasskeyRecord] = []
    @State private var passkeyName = "This device"
    @State private var inviteLink = ""
    @State private var inviteToken = ""
    @State private var inviteId = ""

    var body: some View {
        @Bindable var model = model
        NavigationStack {
            Form {
                Section("Server") {
                    ServerURLField()
                    LabeledContent("Signed in as", value: model.displayName ?? model.settings.displayName ?? "Owner")
                    Button("Log out", role: .destructive) {
                        Task { await model.logout(); dismiss() }
                    }
                }
                Section("Instance") {
                    TextField("Instance title", text: $model.settings.appName)
                    TextField("Display name", text: Binding(
                        get: { model.settings.displayName ?? "" },
                        set: { model.settings.displayName = $0 }
                    ))
                    Toggle("Allow public notes", isOn: $model.settings.publicNotesEnabled)
                    Button("Save instance settings") {
                        Task { await saveSettings() }
                    }
                }
                Section("Display") {
                    Picker("Date format", selection: $model.dateFormat) {
                        Text("YYYY-MM-DD").tag(DateFormatPreference.iso)
                        Text("Locale short date").tag(DateFormatPreference.locale)
                    }
                    .onChange(of: model.dateFormat) { _, value in
                        UserDefaults.standard.set(value.rawValue, forKey: "dateFormat")
                    }
                    Picker("Theme", selection: $model.theme) {
                        Text("System").tag(ThemePreference.system)
                        Text("Light").tag(ThemePreference.light)
                        Text("Dark").tag(ThemePreference.dark)
                    }
                    .onChange(of: model.theme) { _, value in
                        UserDefaults.standard.set(value.rawValue, forKey: "theme")
                    }
                }
                Section("Collections") {
                    ForEach($model.collections) { $collection in
                        VStack(alignment: .leading) {
                            TextField("Name", text: $collection.name)
                            TextField("Slug", text: $collection.slug)
                            TextField("Description", text: $collection.description)
                            Toggle("Public subdomain", isOn: $collection.publicEnabled)
                            Button("Save") {
                                Task { try? await model.updateCollection(collection) }
                            }
                        }
                    }
                    TextField("New collection", text: $newCollection)
                    Button("Add collection") {
                        Task {
                            try? await model.createCollection(name: newCollection)
                            newCollection = ""
                        }
                    }
                }
                Section("Devices / Passkeys") {
                    Text("Add a phone by scanning a QR code, or send the enrollment link to another device. The encryption key travels only in the URL fragment.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                    TextField("Device label", text: $passkeyName)
                    Button("Add a passkey on this device") {
                        Task { await addPasskey() }
                    }
                    Button("Create enrollment invite") {
                        Task { await createInvite() }
                    }
                    if !inviteLink.isEmpty {
                        if let image = qrImage(inviteLink) {
                            Image(uiImage: image)
                                .interpolation(.none)
                                .resizable()
                                .scaledToFit()
                                .frame(maxWidth: 220)
                                .accessibilityLabel("Enrollment QR code")
                        }
                        Text(inviteLink).font(.footnote).textSelection(.enabled)
                        Text("Manual code: \(inviteToken)").font(.footnote).textSelection(.enabled)
                        Button("Copy link") { UIPasteboard.general.string = inviteLink }
                        Button("Revoke invite", role: .destructive) {
                            Task {
                                try? await model.api.sendEmpty("/api/auth/enrollments/\(inviteId)", method: "DELETE")
                                inviteLink = ""
                            }
                        }
                    }
                    ForEach(passkeys) { passkey in
                        HStack {
                            Text(passkey.name ?? "Passkey")
                            Spacer()
                            Button("Rename") { Task { await rename(passkey) } }
                            Button("Delete", role: .destructive) { Task { await delete(passkey) } }
                                .disabled(passkeys.count <= 1)
                        }
                    }
                }
                Section("API tokens") {
                    TextField("Token name", text: $tokenName)
                    Toggle("read", isOn: $tokenRead)
                    Toggle("write", isOn: $tokenWrite)
                    Button("Create token") { Task { await createToken() } }
                    if !tokenOutput.isEmpty {
                        Text(tokenOutput).font(.footnote).textSelection(.enabled)
                    }
                    ForEach(tokens) { token in
                        HStack {
                            Text("\(token.name) · \(token.scopes.joined(separator: "+"))")
                            Spacer()
                            if token.revokedAt == nil {
                                Button("Revoke") {
                                    Task {
                                        try? await model.api.sendEmpty("/api/tokens/\(token.id)", method: "DELETE")
                                        await refreshLists()
                                    }
                                }
                            }
                        }
                    }
                }
                if !model.status.isEmpty {
                    Text(model.status).foregroundStyle(.red)
                }
            }
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { dismiss() }
                }
            }
            .task { await refreshLists() }
        }
    }

    private func saveSettings() async {
        do {
            struct Saved: Decodable { var settings: InstanceSettings }
            let saved: Saved = try await model.api.sendJSON("/api/settings", method: "PATCH", body: model.settings)
            model.settings = saved.settings
        } catch {
            model.status = error.localizedDescription
        }
    }

    private func refreshLists() async {
        struct Tokens: Decodable { var tokens: [TokenRecord] }
        struct Passkeys: Decodable { var passkeys: [PasskeyRecord] }
        tokens = (try? await model.api.get("/api/tokens") as Tokens)?.tokens ?? []
        passkeys = (try? await model.api.get("/api/auth/passkeys") as Passkeys)?.passkeys ?? []
    }

    private func addPasskey() async {
        do {
            struct OptionsResponse: Decodable { var challengeId: String; var options: WebAuthnOptions }
            let options: OptionsResponse = try await model.api.send("/api/auth/register/options", method: "POST", body: Data("{}".utf8))
            let attestation = try await model.passkeys.register(options: options.options)
            let body: [String: Any] = ["challengeId": options.challengeId, "attestation": attestation, "name": passkeyName]
            struct Ok: Decodable { var ok: Bool }
            let _: Ok = try await model.api.send("/api/auth/register/verify", method: "POST", body: try JSONSerialization.data(withJSONObject: body))
            await refreshLists()
        } catch {
            model.status = error.localizedDescription
        }
    }

    private func createInvite() async {
        do {
            let invite = try await model.createEnrollmentInvite()
            inviteLink = invite.link
            inviteToken = invite.token
            inviteId = invite.id
        } catch {
            model.status = error.localizedDescription
        }
    }

    private func rename(_ passkey: PasskeyRecord) async {
        try? await model.api.sendEmpty(
            "/api/auth/passkeys/\(passkey.id)",
            method: "PATCH",
            json: #"{"name":"\#(passkey.name ?? "Passkey")"}"#
        )
        await refreshLists()
    }

    private func delete(_ passkey: PasskeyRecord) async {
        try? await model.api.sendEmpty("/api/auth/passkeys/\(passkey.id)", method: "DELETE")
        await refreshLists()
    }

    private func createToken() async {
        var scopes: [String] = []
        if tokenRead { scopes.append("read") }
        if tokenWrite { scopes.append("write") }
        do {
            struct Created: Decodable { var token: String }
            let created: Created = try await model.api.send(
                "/api/tokens",
                method: "POST",
                body: try JSONSerialization.data(withJSONObject: ["name": tokenName, "scopes": scopes])
            )
            tokenOutput = "Copy this token now. It will not be shown again:\n\(created.token)"
            await refreshLists()
        } catch {
            model.status = error.localizedDescription
        }
    }

    private func qrImage(_ string: String) -> UIImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(string.utf8)
        guard let output = filter.outputImage?.transformed(by: CGAffineTransform(scaleX: 8, y: 8)) else { return nil }
        let context = CIContext()
        guard let cg = context.createCGImage(output, from: output.extent) else { return nil }
        return UIImage(cgImage: cg)
    }
}
