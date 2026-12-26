import SwiftUI

struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var confirmSignOut = false
    @State private var savingInstance = false

    var body: some View {
        @Bindable var model = model
        NavigationStack {
            List {
                Section {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Server")
                            .foregroundStyle(.secondary)
                        ServerURLField()
                    }
                    LabeledContent("Signed in as", value: model.displayName ?? model.settings.displayName ?? "Owner")
                } header: {
                    Text("Account")
                }

                Section {
                    LabeledContent("Instance title") {
                        TextField("Required", text: $model.settings.appName)
                            .multilineTextAlignment(.trailing)
                    }
                    LabeledContent("Display name") {
                        TextField("Optional", text: Binding(
                            get: { model.settings.displayName ?? "" },
                            set: { model.settings.displayName = $0 }
                        ))
                        .multilineTextAlignment(.trailing)
                    }
                    Toggle("Allow public notes", isOn: $model.settings.publicNotesEnabled)
                    Button {
                        Task { await saveSettings() }
                    } label: {
                        if savingInstance {
                            ProgressView()
                        } else {
                            Text("Save Instance Settings")
                        }
                    }
                    .disabled(savingInstance)
                } header: {
                    Text("Instance")
                } footer: {
                    Text("These values are stored on your D1 Notes server and shared with the web app.")
                }

                Section("Display") {
                    Picker("Date Format", selection: $model.dateFormat) {
                        Text("YYYY-MM-DD").tag(DateFormatPreference.iso)
                        Text("Locale Short Date").tag(DateFormatPreference.locale)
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

                Section {
                    ForEach(model.collections) { collection in
                        NavigationLink {
                            EditCollectionView(collectionId: collection.id)
                        } label: {
                            CollectionSettingsRow(collection: collection)
                        }
                        .accessibilityIdentifier("settings-collection-\(collection.id)")
                    }
                    NavigationLink {
                        NewCollectionView()
                    } label: {
                        Label("New Collection", systemImage: "plus.circle.fill")
                    }
                    .accessibilityIdentifier("settings-new-collection")
                } header: {
                    Text("Collections")
                } footer: {
                    Text("Open a collection to edit its name, slug, description, and public subdomain.")
                }

                Section {
                    NavigationLink {
                        PasskeysSettingsView()
                    } label: {
                        Label("Passkeys", systemImage: "person.badge.key.fill")
                    }
                    .accessibilityIdentifier("settings-passkeys")
                    NavigationLink {
                        APITokensSettingsView()
                    } label: {
                        Label("API Tokens", systemImage: "key.fill")
                    }
                    .accessibilityIdentifier("settings-api-tokens")
                } header: {
                    Text("Security")
                } footer: {
                    Text("Passkeys unlock this vault. API tokens let bots read or write notes within the scopes you grant.")
                }

                Section {
                    LabeledContent("Encryption", value: model.unlocked ? "Unlocked on this device" : "Locked")
                    LabeledContent("Notes", value: "\(model.decrypted.count)")
                } header: {
                    Text("Vault")
                } footer: {
                    Text("Note bodies stay encrypted in D1. Search runs locally after this device decrypts them.")
                }

                Section {
                    Button("Sign Out", role: .destructive) {
                        confirmSignOut = true
                    }
                    .accessibilityIdentifier("settings-sign-out")
                }

                Section("About") {
                    LabeledContent("Version", value: appVersion)
                    LabeledContent("Build", value: appBuild)
                }

                if !model.status.isEmpty {
                    Section {
                        Text(model.status)
                            .foregroundStyle(.red)
                            .font(.footnote)
                    }
                }
            }
            .listStyle(.insetGrouped)
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.large)
            .accessibilityIdentifier("settings-root")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .fontWeight(.semibold)
                }
            }
            .confirmationDialog("Sign out of D1 Notes?", isPresented: $confirmSignOut, titleVisibility: .visible) {
                Button("Sign Out", role: .destructive) {
                    Task { await model.logout(); dismiss() }
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("You will need a passkey to sign back in. Encrypted notes stay on the server.")
            }
            .task { await model.refreshSecurityLists() }
        }
    }

    private var appVersion: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0.0"
    }

    private var appBuild: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "6"
    }

    private func saveSettings() async {
        savingInstance = true
        defer { savingInstance = false }
        if UITesting.isEnabled {
            model.status = ""
            return
        }
        do {
            struct Saved: Decodable { var settings: InstanceSettings }
            let saved: Saved = try await model.api.sendJSON("/api/settings", method: "PATCH", body: model.settings)
            model.settings = saved.settings
            model.status = ""
        } catch {
            model.status = error.localizedDescription
        }
    }
}

struct CollectionSettingsRow: View {
    let collection: CollectionRecord

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: collection.publicEnabled ? "globe" : "folder.fill")
                .font(.body.weight(.semibold))
                .foregroundStyle(collection.publicEnabled ? Color.accentColor : Color.secondary)
                .frame(width: 28, height: 28)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(collection.name)
                    .font(.body)
                    .foregroundStyle(.primary)
                Text(subtitle)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 8)
            StatusCapsule(
                title: collection.publicEnabled ? "Public" : "Private",
                tint: collection.publicEnabled ? .accentColor : .secondary
            )
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }

    private var subtitle: String {
        if collection.publicEnabled {
            return collection.slug.isEmpty ? collection.description : "\(collection.slug) · Public subdomain"
        }
        if !collection.description.isEmpty { return collection.description }
        return collection.slug
    }
}

struct StatusCapsule: View {
    let title: String
    var tint: Color = .secondary

    var body: some View {
        Text(title)
            .font(.caption.weight(.semibold))
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .foregroundStyle(tint)
            .background(tint.opacity(0.14), in: Capsule())
    }
}
