import CoreImage.CIFilterBuiltins
import SwiftUI
import UIKit

struct PasskeysSettingsView: View {
    @Environment(AppModel.self) private var model
    @State private var passkeyName = "This device"
    @State private var inviteLink = ""
    @State private var inviteToken = ""
    @State private var inviteId = ""
    @State private var showingInvite = false
    @State private var renaming: PasskeyRecord?
    @State private var renameText = ""
    @State private var deleting: PasskeyRecord?
    @State private var confirmRevokeInvite = false
    @State private var busy = false

    var body: some View {
        List {
            Section {
                ForEach(model.passkeyRecords) { passkey in
                    PasskeyRow(
                        passkey: passkey,
                        dateFormat: model.dateFormat,
                        canDelete: model.passkeyRecords.count > 1,
                        onRename: { beginRename(passkey) },
                        onDelete: { deleting = passkey }
                    )
                    .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                        Button("Delete", role: .destructive) { deleting = passkey }
                            .disabled(model.passkeyRecords.count <= 1)
                        Button("Rename") { beginRename(passkey) }
                            .tint(.accentColor)
                    }
                    .accessibilityIdentifier("passkey-\(passkey.id)")
                }
            } header: {
                Text("This Vault")
            } footer: {
                Text("Use the ellipsis menu or swipe a passkey to rename or delete it. Keep at least one passkey so you can still sign in.")
            }

            Section {
                LabeledContent("Device label") {
                    TextField("This device", text: $passkeyName)
                        .multilineTextAlignment(.trailing)
                        .accessibilityIdentifier("passkey-device-label")
                }
                Button {
                    Task { await addPasskey() }
                } label: {
                    Label("Add Passkey on This Device", systemImage: "plus.circle.fill")
                }
                .disabled(busy)
                .accessibilityIdentifier("add-passkey")
                Button {
                    Task { await createInvite() }
                } label: {
                    Label("Add Another Device", systemImage: "qrcode")
                }
                .disabled(busy)
                .accessibilityIdentifier("create-enrollment-invite")
            } header: {
                Text("Add a Device")
            } footer: {
                Text("Scan a QR code or send the enrollment link. The encryption key travels only in the URL fragment.")
            }

            if !model.status.isEmpty {
                Section {
                    Text(model.status).foregroundStyle(.red).font(.footnote)
                }
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle("Passkeys")
        .navigationBarTitleDisplayMode(.large)
        .accessibilityIdentifier("passkeys-settings")
        .sheet(isPresented: $showingInvite) {
            EnrollmentInviteSheet(
                link: inviteLink,
                token: inviteToken,
                onCopy: { UIPasteboard.general.string = inviteLink },
                onRevoke: { confirmRevokeInvite = true }
            )
        }
        .alert("Rename Passkey", isPresented: Binding(
            get: { renaming != nil },
            set: { if !$0 { renaming = nil } }
        )) {
            TextField("Name", text: $renameText)
            Button("Cancel", role: .cancel) { renaming = nil }
            Button("Save") {
                guard let passkey = renaming else { return }
                Task { await rename(passkey) }
            }
        }
        .confirmationDialog("Delete this passkey?", isPresented: Binding(
            get: { deleting != nil },
            set: { if !$0 { deleting = nil } }
        ), titleVisibility: .visible) {
            Button("Delete Passkey", role: .destructive) {
                guard let passkey = deleting else { return }
                Task { await delete(passkey) }
            }
            Button("Cancel", role: .cancel) { deleting = nil }
        } message: {
            Text("That device will no longer be able to sign in with this passkey.")
        }
        .confirmationDialog("Revoke this enrollment invite?", isPresented: $confirmRevokeInvite, titleVisibility: .visible) {
            Button("Revoke Invite", role: .destructive) {
                Task { await revokeInvite() }
            }
            Button("Cancel", role: .cancel) {}
        }
        .task { await model.refreshSecurityLists() }
    }

    private func beginRename(_ passkey: PasskeyRecord) {
        renaming = passkey
        renameText = passkey.displayName
    }

    private func addPasskey() async {
        busy = true
        defer { busy = false }
        if UITesting.isEnabled {
            model.passkeyRecords.append(
                PasskeyRecord(
                    id: "passkey-\(UUID().uuidString)",
                    name: passkeyName,
                    created_at: Date().timeIntervalSince1970 * 1000,
                    last_used_at: Date().timeIntervalSince1970 * 1000
                )
            )
            return
        }
        do {
            struct OptionsResponse: Decodable { var challengeId: String; var options: WebAuthnOptions }
            let options: OptionsResponse = try await model.api.send("/api/auth/register/options", method: "POST", body: Data("{}".utf8))
            let attestation = try await model.passkeys.register(options: options.options)
            let body: [String: Any] = ["challengeId": options.challengeId, "attestation": attestation, "name": passkeyName]
            struct Ok: Decodable { var ok: Bool }
            let _: Ok = try await model.api.send("/api/auth/register/verify", method: "POST", body: try JSONSerialization.data(withJSONObject: body))
            await model.refreshSecurityLists()
            model.status = ""
        } catch {
            model.status = error.localizedDescription
        }
    }

    private func createInvite() async {
        busy = true
        defer { busy = false }
        if UITesting.isEnabled {
            inviteLink = "https://notes.example.com/enroll?token=uitest#k=demo"
            inviteToken = "uitest"
            inviteId = "invite-uitest"
            showingInvite = true
            return
        }
        do {
            let invite = try await model.createEnrollmentInvite()
            inviteLink = invite.link
            inviteToken = invite.token
            inviteId = invite.id
            showingInvite = true
            model.status = ""
        } catch {
            model.status = error.localizedDescription
        }
    }

    private func rename(_ passkey: PasskeyRecord) async {
        do {
            try await model.renamePasskey(passkey, to: renameText)
            renaming = nil
            model.status = ""
        } catch {
            model.status = error.localizedDescription
        }
    }

    private func delete(_ passkey: PasskeyRecord) async {
        do {
            try await model.deletePasskey(passkey)
            deleting = nil
            model.status = ""
        } catch {
            model.status = error.localizedDescription
            deleting = nil
        }
    }

    private func revokeInvite() async {
        if !UITesting.isEnabled {
            try? await model.api.sendEmpty("/api/auth/enrollments/\(inviteId)", method: "DELETE")
        }
        inviteLink = ""
        inviteToken = ""
        inviteId = ""
        showingInvite = false
    }
}

private struct PasskeyRow: View {
    let passkey: PasskeyRecord
    let dateFormat: DateFormatPreference
    var canDelete: Bool
    var onRename: () -> Void
    var onDelete: () -> Void

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: "person.badge.key.fill")
                .font(.body.weight(.semibold))
                .foregroundStyle(.secondary)
                .frame(width: 28)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(passkey.displayName)
                    .font(.body)
                Text(metadata)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
            }
            Spacer(minLength: 8)
            Menu {
                Button("Rename", systemImage: "pencil", action: onRename)
                Button("Delete", systemImage: "trash", role: .destructive, action: onDelete)
                    .disabled(!canDelete)
            } label: {
                Image(systemName: "ellipsis.circle")
                    .font(.title2)
                    .foregroundStyle(.secondary)
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .accessibilityIdentifier("passkey-menu-\(passkey.id)")
            .accessibilityLabel("Passkey actions")
        }
        .padding(.vertical, 4)
    }

    private var metadata: String {
        var parts: [String] = []
        if let created = passkey.created_at {
            parts.append("Added \(Formatting.displayDate(created, preference: dateFormat))")
        }
        if let used = passkey.last_used_at {
            parts.append("Last used \(Formatting.compactRelative(used))")
        } else {
            parts.append("Never used")
        }
        return parts.joined(separator: " · ")
    }
}

private struct EnrollmentInviteSheet: View {
    let link: String
    let token: String
    var onCopy: () -> Void
    var onRevoke: () -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                if let image = qrImage(link) {
                    Section {
                        Image(uiImage: image)
                            .interpolation(.none)
                            .resizable()
                            .scaledToFit()
                            .frame(maxWidth: 220)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 8)
                            .accessibilityLabel("Enrollment QR code")
                    }
                }
                Section("Invite") {
                    Text(link)
                        .font(.footnote)
                        .textSelection(.enabled)
                    LabeledContent("Manual code", value: token)
                }
                Section {
                    Button("Copy Link", action: onCopy)
                    Button("Revoke Invite", role: .destructive, action: onRevoke)
                }
            }
            .listStyle(.insetGrouped)
            .navigationTitle("Add Another Device")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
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
