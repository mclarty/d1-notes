import SwiftUI
import UIKit

struct APITokensSettingsView: View {
    @Environment(AppModel.self) private var model
    @State private var showingNewToken = false
    @State private var pendingRevoke: TokenRecord?
    @State private var createdSecret: String?

    var body: some View {
        List {
            Section {
                Button {
                    showingNewToken = true
                } label: {
                    Label("New Token", systemImage: "plus.circle.fill")
                }
                .accessibilityIdentifier("new-token")
            } footer: {
                Text("Give each bot its own token. Secrets are shown once, then only the token name remains.")
            }

            if let createdSecret {
                Section {
                    Text(createdSecret)
                        .font(.footnote.monospaced())
                        .textSelection(.enabled)
                        .accessibilityIdentifier("created-token-secret")
                    Button("Copy Token") {
                        UIPasteboard.general.string = createdSecret
                    }
                    .accessibilityIdentifier("copy-created-token")
                } header: {
                    Text("Copy this token now")
                } footer: {
                    Text("This secret will not be shown again.")
                }
            }

            Section {
                if model.apiTokens.isEmpty {
                    ContentUnavailableView("No API Tokens", systemImage: "key", description: Text("Create a token to let a bot read or write notes."))
                        .listRowBackground(Color.clear)
                } else {
                    ForEach(model.apiTokens) { token in
                        TokenSettingsRow(
                            token: token,
                            collectionLabel: collectionLabel(for: token),
                            onRevoke: { pendingRevoke = token }
                        )
                    }
                }
            } header: {
                Text("Tokens")
            }

            if !model.status.isEmpty {
                Section {
                    Text(model.status).foregroundStyle(.red).font(.footnote)
                }
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle("API Tokens")
        .navigationBarTitleDisplayMode(.large)
        .accessibilityIdentifier("api-tokens-settings")
        .sheet(isPresented: $showingNewToken) {
            NewTokenSheet { secret in
                createdSecret = secret
            }
        }
        .alert(
            "Revoke this token?",
            isPresented: Binding(
                get: { pendingRevoke != nil },
                set: { if !$0 { pendingRevoke = nil } }
            )
        ) {
            Button("Revoke Token", role: .destructive) {
                guard let token = pendingRevoke else { return }
                Task { await revoke(token) }
            }
            Button("Cancel", role: .cancel) { pendingRevoke = nil }
        } message: {
            Text("Bots using \(pendingRevoke?.name ?? "this token") will immediately lose access.")
        }
        .task { await model.refreshSecurityLists() }
    }

    private func collectionLabel(for token: TokenRecord) -> String {
        guard let ids = token.collectionIds, !ids.isEmpty else { return "All collections" }
        let names = ids.compactMap { id in model.collections.first(where: { $0.id == id })?.name }
        return names.isEmpty ? "Selected collections" : names.joined(separator: ", ")
    }

    private func revoke(_ token: TokenRecord) async {
        do {
            try await model.revokeAPIToken(token)
            pendingRevoke = nil
            model.status = ""
        } catch {
            model.status = error.localizedDescription
            pendingRevoke = nil
        }
    }
}

struct TokenSettingsRow: View {
    let token: TokenRecord
    let collectionLabel: String
    var onRevoke: () -> Void

    var body: some View {
        let presentation = TokenRowPresentation.state(for: token)
        HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 6) {
                Text(token.name)
                    .font(.body)
                    .foregroundStyle(presentation == .revoked ? .secondary : .primary)
                HStack(spacing: 6) {
                    StatusCapsule(title: collectionLabel, tint: .secondary)
                    StatusCapsule(title: token.scopeLabel, tint: .secondary)
                }
            }
            Spacer(minLength: 8)
            if presentation.showsRevokeAction {
                Button("Revoke", role: .destructive, action: onRevoke)
                    .buttonStyle(.borderless)
                    .accessibilityIdentifier("revoke-token-\(token.id)")
                    .accessibilityLabel("Revoke \(token.name)")
            } else if let badge = presentation.badgeTitle {
                StatusCapsule(title: badge, tint: .secondary)
                    .accessibilityIdentifier("revoked-token-\(token.id)")
                    .accessibilityLabel("\(badge) \(token.name)")
            }
        }
        .padding(.vertical, 4)
        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            if presentation.showsRevokeAction {
                Button("Revoke", role: .destructive, action: onRevoke)
                    .accessibilityLabel("Revoke \(token.name)")
            }
        }
        .accessibilityIdentifier("token-row-\(token.id)")
    }
}

struct NewTokenSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    var onCreated: (String) -> Void

    @State private var name = ""
    @State private var read = true
    @State private var write = false
    @State private var collectionId = ""
    @State private var creating = false
    @State private var errorText = ""

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent("Name") {
                        TextField("Required", text: $name)
                            .multilineTextAlignment(.trailing)
                            .accessibilityIdentifier("token-name")
                    }
                    Picker("Collection", selection: $collectionId) {
                        Text("All collections").tag("")
                        ForEach(model.collections) { collection in
                            Text(collection.name).tag(collection.id)
                        }
                    }
                    .accessibilityIdentifier("token-collection")
                } header: {
                    Text("Token")
                }

                Section {
                    Toggle("Read", isOn: $read)
                        .accessibilityIdentifier("token-scope-read")
                    Toggle("Write", isOn: $write)
                        .accessibilityIdentifier("token-scope-write")
                } header: {
                    Text("Permissions")
                } footer: {
                    Text("Read lets a bot decrypt notes in the selected collections. Write lets it create or update notes.")
                }

                if !errorText.isEmpty {
                    Section {
                        Text(errorText).foregroundStyle(.red).font(.footnote)
                    }
                }
            }
            .navigationTitle("New Token")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Create") {
                        Task { await create() }
                    }
                    .fontWeight(.semibold)
                    .disabled(creating || name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || (!read && !write))
                    .accessibilityIdentifier("create-token")
                }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func create() async {
        creating = true
        defer { creating = false }
        var scopes: [String] = []
        if read { scopes.append("read") }
        if write { scopes.append("write") }
        do {
            let secret = try await model.createAPIToken(
                name: name,
                scopes: scopes,
                collectionIds: collectionId.isEmpty ? nil : [collectionId]
            )
            onCreated(secret)
            dismiss()
        } catch {
            errorText = error.localizedDescription
        }
    }
}
