import Foundation
import os
import SwiftUI
import UIKit

@MainActor
@Observable
final class AppModel {
    var serverURLString: String {
        didSet { UserDefaults.standard.set(serverURLString, forKey: "serverURL") }
    }
    var api: APIClient
    var passkeys = PasskeyController()

    var authenticated = false
    var needsSetup = false
    var unlocked = false
    var displayName: String?
    var masterPublicKey: Data?
    var masterSecret: Data?
    var settings = InstanceSettings(
        appName: "D1 Notes",
        displayName: nil,
        dateFormat: "iso",
        theme: "system",
        publicNotesEnabled: true,
        defaultCollectionName: "Notes"
    )
    var collections: [CollectionRecord] = []
    var notes: [NoteRecord] = []
    var apiTokens: [TokenRecord] = []
    var passkeyRecords: [PasskeyRecord] = []
    var decrypted: [String: DecryptedNote] = [:]
    var collectionDeks: [String: Data] = [:]
    var collectionSecrets: [String: Data] = [:]

    var selectedCollectionId: String = "all"
    var selectedTag: String?
    var selectedNoteId: String?
    var query = ""
    var listPage = 1
    var status = ""
    var saveState: SaveIndicator = .idle
    var dateFormat: DateFormatPreference = DateFormatPreference(rawValue: UserDefaults.standard.string(forKey: "dateFormat") ?? "iso") ?? .iso
    var theme: ThemePreference = ThemePreference(rawValue: UserDefaults.standard.string(forKey: "theme") ?? "system") ?? .system

    var draftTitle = ""
    var draftMarkdown = ""
    var draftTags: [String] = []
    var draftSlug = ""
    var draftCollectionId = ""
    var tagInput = ""

    var enrollToken: String?
    var enrollWrapKey: String?
    var showingSettings = false
    var showingUnlock = false

    private var persistTask: Task<Void, Never>?
    private var periodicRefreshTask: Task<Void, Never>?
    private var activeRefreshTask: Task<Void, Never>?
    private var refreshScheduler = WorkspaceRefreshScheduler()
    private var isSceneActive = false
    private let refreshLogger = Logger(subsystem: "me.mclarty.d1notes", category: "refresh")

    var hasUnsavedEditorChanges: Bool {
        guard selectedNoteId != nil else { return false }
        return selectedNoteId == "new" || saveState == .unsaved || saveState == .saving
    }

    init() {
        let stored = UserDefaults.standard.string(forKey: "serverURL") ?? "https://notes.example.com"
        serverURLString = stored
        api = APIClient(baseURL: URL(string: stored) ?? URL(string: "https://notes.example.com")!)
        if let secret = KeychainStore.get(account: "master-secret") {
            masterSecret = secret
        }
        if UITesting.isEnabled {
            loadUITestFixture()
        }
    }

    var preferredColorScheme: ColorScheme? {
        switch theme {
        case .system: return nil
        case .light: return .light
        case .dark: return .dark
        }
    }

    func loadUITestFixture() {
        authenticated = true
        unlocked = true
        needsSetup = false
        showingUnlock = false
        settings.appName = "D1 Notes"
        let dummyWrap = WrappedKey(v: 1, kemCiphertext: "", x25519EphemeralPublic: "", iv: "", ciphertext: "")
        let dummyBlob = AesGcmBlob(iv: "", ciphertext: "")
        collections = [
            CollectionRecord(
                id: "paper-trail",
                name: "Paper Trail",
                slug: "paper-trail",
                description: "Receipts",
                publicEnabled: false,
                wrappedDek: dummyWrap,
                publicKey: "",
                wrappedPrivateKey: dummyBlob
            ),
            CollectionRecord(
                id: "work",
                name: "Work",
                slug: "work",
                description: "Work notes",
                publicEnabled: false,
                wrappedDek: dummyWrap,
                publicKey: "",
                wrappedPrivateKey: dummyBlob
            ),
            CollectionRecord(
                id: "blog",
                name: "Blog",
                slug: "blog",
                description: "Public writing.",
                publicEnabled: true,
                wrappedDek: dummyWrap,
                publicKey: "",
                wrappedPrivateKey: dummyBlob
            ),
        ]
        let now = Date().timeIntervalSince1970 * 1000
        apiTokens = [
            TokenRecord(
                id: "token-cia",
                name: "Grok CIA Bookkeeper",
                scopes: ["read", "write"],
                collectionIds: ["work"],
                createdAt: now - 86_400_000,
                lastUsedAt: now - 3_600_000
            ),
            TokenRecord(
                id: "token-paper-trail",
                name: "Grok Paper Trail",
                scopes: ["read", "write"],
                collectionIds: ["paper-trail"],
                createdAt: now - 172_800_000,
                lastUsedAt: now - 7_200_000,
                revokedAt: now - 1_800_000
            ),
            TokenRecord(
                id: "token-reader",
                name: "Notes reader",
                scopes: ["read"],
                collectionIds: nil,
                createdAt: now - 43_200_000
            ),
        ]
        passkeyRecords = [
            PasskeyRecord(id: "passkey-iphone", name: "Nick's iPhone", created_at: now - 604_800_000, last_used_at: now - 120_000),
            PasskeyRecord(id: "passkey-ipad", name: "iPad", created_at: now - 259_200_000, last_used_at: now - 86_400_000),
        ]
        decrypted = [
            "note-receipt": DecryptedNote(
                id: "note-receipt",
                collectionId: "paper-trail",
                title: "Coffee receipt",
                markdown: "Latte and pastry.",
                tags: ["receipt"],
                shortSlug: nil,
                isPublic: false,
                createdAt: now,
                updatedAt: now
            ),
            "note-standup": DecryptedNote(
                id: "note-standup",
                collectionId: "work",
                title: "Standup notes",
                markdown: "Ship the iPhone navigation fix.",
                tags: ["work"],
                shortSlug: nil,
                isPublic: false,
                createdAt: now - 60_000,
                updatedAt: now - 60_000
            ),
            "note-table": DecryptedNote(
                id: "note-table",
                collectionId: "work",
                title: "Table demo",
                markdown: """
                # Inventory

                | Item | Qty | Price |
                | :--- | :---: | ---: |
                | **Latte** | 2 | $4.50 |
                | Cookie | 1 | $2.00 |

                Notes after the table.
                """,
                tags: ["work"],
                shortSlug: nil,
                isPublic: false,
                createdAt: now - 30_000,
                updatedAt: now - 30_000
            ),
        ]
        selectedCollectionId = "all"
        selectedTag = nil
        selectedNoteId = nil
        query = ""
        listPage = 1
        status = ""
    }

    func applyServerURL() {
        let trimmed = serverURLString.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        serverURLString = trimmed
        if let url = URL(string: trimmed) {
            api = APIClient(baseURL: url)
        }
    }

    func boot() async {
        applyServerURL()
        do {
            let instance: InstancePublic = try await api.get("/api/instance")
            settings = InstanceSettings(
                appName: instance.appName,
                displayName: instance.displayName,
                dateFormat: instance.dateFormat,
                theme: instance.theme,
                publicNotesEnabled: instance.publicNotesEnabled,
                defaultCollectionName: instance.defaultCollectionName
            )
            needsSetup = instance.needsSetup
            let session: SessionInfo = try await api.get("/api/auth/session")
            authenticated = session.authenticated
            needsSetup = session.needsSetup
            displayName = session.displayName
            if let key = session.masterPublicKey {
                masterPublicKey = try? Bytes.base64URLDecode(key)
            }
            if let remote = session.settings { settings = remote }
            if authenticated {
                if masterSecret == nil {
                    showingUnlock = true
                    unlocked = false
                } else {
                    unlocked = true
                    try await loadWorkspace()
                    await workspaceDidBecomeAvailable()
                }
            }
        } catch {
            status = error.localizedDescription
        }
    }

    func loadWorkspace() async throws {
        struct CollectionsResponse: Decodable { var collections: [CollectionRecord] }
        struct NotesResponse: Decodable { var notes: [NoteRecord] }
        let collectionsResponse: CollectionsResponse = try await api.get("/api/collections")
        let notesResponse: NotesResponse = try await api.get("/api/notes")
        collections = collectionsResponse.collections
        notes = notesResponse.notes
        try unlockCollections()
        try decryptAllNotes()
        refreshScheduler.markSuccess()
    }

    func unlockCollections() throws {
        guard let masterSecret else { return }
        collectionDeks.removeAll()
        collectionSecrets.removeAll()
        for collection in collections {
            let dek = try HybridCrypto.unwrapKeyWithSecret(recipientSecret: masterSecret, wrapped: collection.wrappedDek)
            let secret = try HybridCrypto.aesGcmDecrypt(key: dek, blob: collection.wrappedPrivateKey)
            collectionDeks[collection.id] = dek
            collectionSecrets[collection.id] = secret
        }
    }

    func decryptAllNotes() throws {
        guard let masterSecret else { return }
        var next: [String: DecryptedNote] = [:]
        for note in notes {
            guard let dek = collectionDeks[note.collectionId], let secret = collectionSecrets[note.collectionId] else { continue }
            do {
                let payload = try NoteCrypto.decryptNote(
                    envelope: note.envelope,
                    blob: AesGcmBlob(iv: note.iv, ciphertext: note.ciphertext),
                    dek: dek,
                    collectionSecret: secret,
                    masterSecret: masterSecret
                )
                next[note.id] = DecryptedNote(
                    id: note.id,
                    collectionId: note.collectionId,
                    title: payload.title,
                    markdown: payload.markdown,
                    tags: payload.tags,
                    shortSlug: note.shortSlug,
                    isPublic: note.isPublic,
                    createdAt: note.createdAt,
                    updatedAt: note.updatedAt
                )
            } catch {
                continue
            }
        }
        decrypted = next
    }

    /// Reloads collections from the server. Existing collections and notes stay
    /// in place if the request or key unwrap fails.
    func refreshCollections() async {
        await waitForActiveRefresh()
        await runTrackedRefresh {
            await self.refreshCollectionsNow(silent: false)
        }
    }

    /// Reloads notes for the current collection from the server while keeping
    /// the active search text, tag filter, collection, and page.
    func refreshNotes() async {
        await waitForActiveRefresh()
        await runTrackedRefresh {
            await self.refreshNotesNow(silent: false)
        }
    }

    func handleScenePhase(_ phase: ScenePhase) {
        switch phase {
        case .active:
            isSceneActive = true
            startPeriodicRefreshLoop()
            Task { await refreshWorkspaceIfNeeded() }
        case .inactive, .background:
            isSceneActive = false
            stopPeriodicRefreshLoop()
        @unknown default:
            break
        }
    }

    /// Silent refresh used when the app returns to the foreground or the
    /// periodic timer fires. Failures stay quiet and never clear loaded data.
    func refreshWorkspaceIfNeeded(now: Date = Date()) async {
        guard !UITesting.isEnabled else { return }
        guard authenticated, unlocked, masterSecret != nil else { return }
        guard activeRefreshTask == nil else { return }
        guard refreshScheduler.shouldStartSilentRefresh(now: now) else { return }
        await runTrackedRefresh {
            let collectionsOK = await self.refreshCollectionsNow(silent: true)
            let notesOK = await self.refreshNotesNow(silent: true)
            if collectionsOK || notesOK {
                self.refreshScheduler.markSuccess(now: now)
            }
        }
    }

    func silentRefreshDecision(now: Date = Date()) -> Bool {
        refreshScheduler.shouldStartSilentRefresh(now: now)
    }

    func markRefreshSuccessForTesting(now: Date = Date()) {
        refreshScheduler.markSuccess(now: now)
    }

    private func workspaceDidBecomeAvailable() async {
        guard isSceneActive else { return }
        startPeriodicRefreshLoop()
        await refreshWorkspaceIfNeeded()
    }

    private func startPeriodicRefreshLoop() {
        guard !UITesting.isEnabled else { return }
        guard periodicRefreshTask == nil else { return }
        periodicRefreshTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(WorkspaceRefreshScheduler.periodicInterval))
                guard !Task.isCancelled else { return }
                await self?.refreshWorkspaceIfNeeded()
            }
        }
    }

    private func stopPeriodicRefreshLoop() {
        periodicRefreshTask?.cancel()
        periodicRefreshTask = nil
    }

    private func waitForActiveRefresh() async {
        await activeRefreshTask?.value
    }

    private func runTrackedRefresh(_ work: @escaping @MainActor () async -> Void) async {
        let task = Task { @MainActor in
            await work()
        }
        activeRefreshTask = task
        refreshScheduler.inFlight = true
        await task.value
        if activeRefreshTask == task {
            activeRefreshTask = nil
            refreshScheduler.inFlight = false
        }
    }

    @discardableResult
    private func refreshCollectionsNow(silent: Bool) async -> Bool {
        if UITesting.isEnabled { return true }
        let previousCollections = collections
        let previousDeks = collectionDeks
        let previousSecrets = collectionSecrets
        let previousDecrypted = decrypted
        do {
            struct CollectionsResponse: Decodable { var collections: [CollectionRecord] }
            let response: CollectionsResponse = try await api.get("/api/collections")
            let keys = try unlockedKeys(for: response.collections)
            collections = response.collections
            collectionDeks = keys.deks
            collectionSecrets = keys.secrets
            try decryptAllNotes()
            if selectedCollectionId != "all",
               !collections.contains(where: { $0.id == selectedCollectionId }) {
                selectedCollectionId = "all"
            }
            if !silent {
                status = ""
                refreshScheduler.markSuccess()
            }
            return true
        } catch {
            collections = previousCollections
            collectionDeks = previousDeks
            collectionSecrets = previousSecrets
            decrypted = previousDecrypted
            if isRefreshCancellation(error) { return false }
            if silent {
                refreshLogger.error("Silent collections refresh failed: \(error.localizedDescription, privacy: .public)")
            } else {
                status = error.localizedDescription
            }
            return false
        }
    }

    @discardableResult
    private func refreshNotesNow(silent: Bool) async -> Bool {
        let preservedQuery = query
        let preservedTag = selectedTag
        let preservedCollectionId = selectedCollectionId
        let preservedPage = listPage
        defer {
            query = preservedQuery
            selectedTag = preservedTag
            selectedCollectionId = preservedCollectionId
            listPage = preservedPage
        }
        if UITesting.isEnabled { return true }
        let previousNotes = notes
        let previousDecrypted = decrypted
        do {
            struct NotesResponse: Decodable { var notes: [NoteRecord] }
            let response: NotesResponse = try await api.get(notesListPath(for: preservedCollectionId))
            notes = Self.mergedNotes(
                existing: notes,
                incoming: response.notes,
                collectionId: preservedCollectionId
            )
            try decryptAllNotes()
            if !silent {
                status = ""
                refreshScheduler.markSuccess()
            }
            return true
        } catch {
            notes = previousNotes
            decrypted = previousDecrypted
            if isRefreshCancellation(error) { return false }
            if silent {
                refreshLogger.error("Silent notes refresh failed: \(error.localizedDescription, privacy: .public)")
            } else {
                status = error.localizedDescription
            }
            return false
        }
    }

    nonisolated static func mergedNotes(existing: [NoteRecord], incoming: [NoteRecord], collectionId: String) -> [NoteRecord] {
        if collectionId == "all" { return incoming }
        let kept = existing.filter { $0.collectionId != collectionId }
        let refreshed = incoming.filter { $0.collectionId == collectionId }
        return kept + refreshed
    }

    private func notesListPath(for collectionId: String) -> String {
        if collectionId == "all" { return "/api/notes" }
        var allowed = CharacterSet.urlQueryAllowed
        allowed.remove(charactersIn: "&=?")
        let encoded = collectionId.addingPercentEncoding(withAllowedCharacters: allowed) ?? collectionId
        return "/api/notes?collectionId=\(encoded)"
    }

    private func unlockedKeys(for collections: [CollectionRecord]) throws -> (deks: [String: Data], secrets: [String: Data]) {
        guard let masterSecret else { return ([:], [:]) }
        var deks: [String: Data] = [:]
        var secrets: [String: Data] = [:]
        for collection in collections {
            let dek = try HybridCrypto.unwrapKeyWithSecret(recipientSecret: masterSecret, wrapped: collection.wrappedDek)
            let secret = try HybridCrypto.aesGcmDecrypt(key: dek, blob: collection.wrappedPrivateKey)
            deks[collection.id] = dek
            secrets[collection.id] = secret
        }
        return (deks, secrets)
    }

    private func isRefreshCancellation(_ error: Error) -> Bool {
        if error is CancellationError { return true }
        return (error as? URLError)?.code == .cancelled
    }

    var visibleNotes: [DecryptedNote] {
        var items = decrypted.values.sorted { $0.updatedAt > $1.updatedAt }
        if selectedCollectionId != "all" {
            items = items.filter { $0.collectionId == selectedCollectionId }
        }
        if let selectedTag {
            items = items.filter { $0.tags.contains(selectedTag) }
        }
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if !q.isEmpty {
            items = items.filter {
                $0.title.lowercased().contains(q) || $0.markdown.lowercased().contains(q) || $0.tags.joined(separator: " ").lowercased().contains(q)
            }
        }
        return items
    }

    var pagedNotes: [DecryptedNote] {
        let items = visibleNotes
        let pageCount = max(1, Int(ceil(Double(items.count) / Double(notesPageSize))))
        listPage = min(max(1, listPage), pageCount)
        let start = (listPage - 1) * notesPageSize
        return Array(items.dropFirst(start).prefix(notesPageSize))
    }

    var allTags: [String] {
        Array(Set(decrypted.values.flatMap(\.tags))).sorted()
    }

    func selectNote(_ id: String) {
        persistTask?.cancel()
        selectedNoteId = id
        guard let note = decrypted[id] else { return }
        draftTitle = note.title
        draftMarkdown = note.markdown
        draftTags = note.tags
        draftSlug = note.shortSlug ?? ""
        draftCollectionId = note.collectionId
        saveState = .idle
    }

    func startNewNote() {
        selectedNoteId = "new"
        draftTitle = ""
        draftMarkdown = ""
        draftTags = []
        draftSlug = ""
        draftCollectionId = selectedCollectionId == "all" ? (collections.first?.id ?? "") : selectedCollectionId
        saveState = .idle
    }

    func markDirty() {
        saveState = .unsaved
        persistTask?.cancel()
        persistTask = Task {
            try? await Task.sleep(for: .seconds(1))
            guard !Task.isCancelled else { return }
            await persistDraft()
        }
    }

    func persistDraft() async {
        guard selectedNoteId != nil else { return }
        if UITesting.isEnabled {
            persistUITestDraft()
            return
        }
        guard let dek = collectionDeks[draftCollectionId] else {
            status = "Collection key unavailable."
            return
        }
        saveState = .saving
        let payload = NotePayload(
            title: draftTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "Untitled" : draftTitle.trimmingCharacters(in: .whitespacesAndNewlines),
            markdown: draftMarkdown,
            tags: draftTags
        )
        do {
            let encrypted = try NoteCrypto.encryptNote(dek: dek, payload: payload)
            struct NoteWrap: Decodable { var note: NoteRecord }
            let body: [String: Any] = [
                "collectionId": draftCollectionId,
                "ciphertext": encrypted.blob.ciphertext,
                "iv": encrypted.blob.iv,
                "envelope": ["kind": "dek", "alg": "AES-256-GCM"],
                "shortSlug": draftSlug.isEmpty ? NSNull() : draftSlug,
            ]
            let data = try JSONSerialization.data(withJSONObject: body)
            let saved: NoteWrap
            if selectedNoteId == "new" {
                saved = try await api.send("/api/notes", method: "POST", body: data)
                selectedNoteId = saved.note.id
            } else {
                saved = try await api.send("/api/notes/\(selectedNoteId!)", method: "PATCH", body: data)
            }
            notes.removeAll { $0.id == saved.note.id }
            notes.insert(saved.note, at: 0)
            decrypted[saved.note.id] = DecryptedNote(
                id: saved.note.id,
                collectionId: draftCollectionId,
                title: payload.title,
                markdown: payload.markdown,
                tags: payload.tags,
                shortSlug: saved.note.shortSlug,
                isPublic: saved.note.isPublic,
                createdAt: saved.note.createdAt,
                updatedAt: saved.note.updatedAt
            )
            saveState = .saved
            status = ""
        } catch {
            saveState = .unsaved
            status = error.localizedDescription
        }
    }

    private func persistUITestDraft() {
        saveState = .saving
        let title = draftTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "Untitled" : draftTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        let id = selectedNoteId == "new" ? "note-\(UUID().uuidString)" : (selectedNoteId ?? "note-new")
        let now = Date().timeIntervalSince1970 * 1000
        let existing = decrypted[id]
        decrypted[id] = DecryptedNote(
            id: id,
            collectionId: draftCollectionId,
            title: title,
            markdown: draftMarkdown,
            tags: draftTags,
            shortSlug: draftSlug.isEmpty ? nil : draftSlug,
            isPublic: existing?.isPublic ?? false,
            createdAt: existing?.createdAt ?? now,
            updatedAt: now
        )
        selectedNoteId = id
        saveState = .saved
        status = ""
    }

    func deleteSelectedNote() async {
        guard let id = selectedNoteId, id != "new" else { return }
        await deleteNote(id)
    }

    func deleteNote(_ id: String) async {
        if UITesting.isEnabled {
            decrypted.removeValue(forKey: id)
            if selectedNoteId == id { selectedNoteId = nil }
            return
        }
        do {
            try await api.sendEmpty("/api/notes/\(id)", method: "DELETE")
            if selectedNoteId == id { selectedNoteId = nil }
            try await loadWorkspace()
        } catch {
            status = error.localizedDescription
        }
    }

    func togglePublish() async {
        guard let id = selectedNoteId, id != "new" else { return }
        await togglePublish(noteId: id)
    }

    func togglePublish(noteId id: String) async {
        if selectedNoteId == id {
            await persistDraft()
        }
        guard let note = decrypted[id] else { return }
        if UITesting.isEnabled {
            decrypted[id]?.isPublic.toggle()
            if selectedNoteId == id, let refreshed = decrypted[id] {
                selectNote(refreshed.id)
            }
            return
        }
        do {
            if note.isPublic {
                try await api.sendEmpty("/api/notes/\(id)/unpublish", method: "POST")
            } else {
                let markdown = selectedNoteId == id ? draftMarkdown : note.markdown
                let title = selectedNoteId == id ? draftTitle : note.title
                let slug = selectedNoteId == id ? draftSlug : (note.shortSlug ?? "")
                let html = (try? AttributedString(markdown: markdown)).map { String($0.characters) } ?? markdown
                let body: [String: Any] = [
                    "title": title.isEmpty ? "Untitled" : title,
                    "markdown": markdown,
                    "html": html,
                    "excerpt": String(markdown.prefix(180)),
                    "shortSlug": slug,
                ]
                let _: OkResponse = try await api.send("/api/notes/\(id)/publish", method: "POST", body: try JSONSerialization.data(withJSONObject: body))
            }
            try await loadWorkspace()
            if selectedNoteId == id, let refreshed = decrypted[id] { selectNote(refreshed.id) }
        } catch {
            status = error.localizedDescription
        }
    }

    func moveNote(_ id: String, to collectionId: String) async {
        guard decrypted[id] != nil, collectionId != decrypted[id]?.collectionId else { return }
        selectNote(id)
        draftCollectionId = collectionId
        markDirty()
        persistTask?.cancel()
        await persistDraft()
    }

    func exportMarkdown(for note: DecryptedNote) -> String {
        Formatting.markdownForExport(title: note.title, markdown: note.markdown)
    }

    func runSetup(appName: String, displayName: String, dateFormat: String, theme: String, defaultCollection: String, publicNotes: Bool, passphrase: String, passkeyName: String) async {
        do {
            status = "Waiting for passkey…"
            struct OptionsResponse: Decodable { var challengeId: String; var options: WebAuthnOptions }
            let options: OptionsResponse = try await api.sendJSON("/api/setup/register/options", method: "POST", body: ["displayName": displayName, "appName": appName])
            let attestation = try await passkeys.register(options: options.options)
            let master = try HybridCrypto.generateHybridKeypair()
            let wrapped = try HybridCrypto.wrapPrivateKeyWithPassphrase(secretKey: master.secretKey, passphrase: passphrase)
            let body: [String: Any] = [
                "challengeId": options.challengeId,
                "attestation": attestation,
                "masterPublicKey": Bytes.base64URLEncode(master.publicKey),
                "recoveryWrappedPrivateKey": [
                    "v": wrapped.v, "kdf": wrapped.kdf, "iterations": wrapped.iterations,
                    "salt": wrapped.salt, "iv": wrapped.iv, "ciphertext": wrapped.ciphertext,
                ],
                "passkeyName": passkeyName,
                "settings": [
                    "appName": appName,
                    "dateFormat": dateFormat,
                    "theme": theme,
                    "publicNotesEnabled": publicNotes,
                    "defaultCollectionName": defaultCollection,
                ],
            ]
            struct SetupDone: Decodable { var settings: InstanceSettings }
            let _: SetupDone = try await api.send("/api/setup/complete", method: "POST", body: try JSONSerialization.data(withJSONObject: body))
            try KeychainStore.set(master.secretKey, account: "master-secret")
            masterSecret = master.secretKey
            masterPublicKey = master.publicKey
            authenticated = true
            needsSetup = false
            unlocked = true
            try await seedDefaultCollections(masterPublic: master.publicKey, publicNotes: publicNotes, defaultCollection: defaultCollection)
            try await loadWorkspace()
            await workspaceDidBecomeAvailable()
            status = ""
        } catch {
            status = error.localizedDescription
        }
    }

    func seedDefaultCollections(masterPublic: Data, publicNotes: Bool, defaultCollection: String) async throws {
        for item in defaultCollections {
            let keys = try NoteCrypto.createCollectionKeys(masterPublic: masterPublic)
            let body: [String: Any] = [
                "name": item.name,
                "slug": item.slug,
                "description": item.description,
                "publicEnabled": publicNotes && item.slug == "blog",
                "wrappedDek": wrappedDict(keys.wrappedDek),
                "publicKey": keys.publicKey,
                "wrappedPrivateKey": ["iv": keys.wrappedPrivateKey.iv, "ciphertext": keys.wrappedPrivateKey.ciphertext],
            ]
            struct Created: Decodable { var collection: CollectionRecord }
            let _: Created = try await api.send("/api/collections", method: "POST", body: try JSONSerialization.data(withJSONObject: body))
        }
        if !defaultCollections.contains(where: { $0.name.lowercased() == defaultCollection.lowercased() }) {
            try await createCollection(name: defaultCollection)
        }
    }

    func login() async {
        do {
            status = "Waiting for passkey…"
            struct OptionsResponse: Decodable { var challengeId: String; var options: WebAuthnOptions }
            let options: OptionsResponse = try await api.send("/api/auth/login/options", method: "POST", body: Data("{}".utf8))
            let assertion = try await passkeys.authenticate(options: options.options)
            let body: [String: Any] = ["challengeId": options.challengeId, "assertion": assertion]
            struct Ok: Decodable { var ok: Bool }
            let _: Ok = try await api.send("/api/auth/login/verify", method: "POST", body: try JSONSerialization.data(withJSONObject: body))
            authenticated = true
            if masterSecret == nil {
                showingUnlock = true
            } else {
                unlocked = true
                try await loadWorkspace()
                await workspaceDidBecomeAvailable()
            }
            status = ""
        } catch {
            status = error.localizedDescription
        }
    }

    func unlockWithPassphrase(_ passphrase: String) async {
        do {
            struct Recovery: Decodable { var recoveryWrappedPrivateKey: PassphraseWrap }
            let material: Recovery = try await api.get("/api/keys/recovery")
            let secret = try HybridCrypto.unwrapPrivateKeyWithPassphrase(wrapped: material.recoveryWrappedPrivateKey, passphrase: passphrase)
            try KeychainStore.set(secret, account: "master-secret")
            masterSecret = secret
            showingUnlock = false
            unlocked = true
            try await loadWorkspace()
            await workspaceDidBecomeAvailable()
        } catch {
            status = error.localizedDescription
        }
    }

    func completeEnrollment(token: String, wrapKey: String?, deviceName: String) async {
        do {
            status = "Waiting for passkey…"
            struct OptionsResponse: Decodable { var challengeId: String; var options: WebAuthnOptions }
            let options: OptionsResponse = try await api.sendJSON("/api/enroll/register/options", method: "POST", body: ["token": token])
            let attestation = try await passkeys.register(options: options.options)
            let body: [String: Any] = [
                "token": token,
                "challengeId": options.challengeId,
                "attestation": attestation,
                "name": deviceName,
            ]
            struct Enrolled: Decodable { var wrappedMasterKey: AesGcmBlob }
            let completed: Enrolled = try await api.send("/api/enroll/complete", method: "POST", body: try JSONSerialization.data(withJSONObject: body))
            authenticated = true
            enrollToken = nil
            enrollWrapKey = nil
            if let wrapKey, let key = try? Bytes.base64URLDecode(wrapKey) {
                let secret = try HybridCrypto.aesGcmDecrypt(key: key, blob: completed.wrappedMasterKey)
                try KeychainStore.set(secret, account: "master-secret")
                masterSecret = secret
                unlocked = true
                try await loadWorkspace()
                await workspaceDidBecomeAvailable()
            } else {
                showingUnlock = true
            }
            status = ""
        } catch {
            status = error.localizedDescription
        }
    }

    func createEnrollmentInvite() async throws -> (link: String, token: String, id: String) {
        guard let masterSecret else { throw APIClientError.http(400, "Unlock this device before adding another.") }
        let wrapKey = HybridCrypto.generateDek()
        let wrapped = try HybridCrypto.aesGcmEncrypt(key: wrapKey, plaintext: masterSecret)
        struct Created: Decodable { var id: String; var token: String; var expiresAt: Double }
        let created: Created = try await api.send(
            "/api/auth/enrollments",
            method: "POST",
            body: try JSONSerialization.data(withJSONObject: [
                "wrappedMasterKey": ["iv": wrapped.iv, "ciphertext": wrapped.ciphertext],
            ])
        )
        let wrapB64 = Bytes.base64URLEncode(wrapKey)
        let origin = serverURLString.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let link = "\(origin)/enroll?token=\(created.token.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? created.token)#k=\(wrapB64)"
        return (link, created.token, created.id)
    }

    func logout() async {
        stopPeriodicRefreshLoop()
        try? await api.sendEmpty("/api/auth/logout", method: "POST")
        api.clearCookies()
        authenticated = false
        unlocked = false
        showingSettings = false
    }

    func createCollection(name: String, slug: String? = nil, description: String = "", publicEnabled: Bool = false) async throws {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw APIClientError.http(400, "Collection name is required") }
        if UITesting.isEnabled {
            let resolvedSlug = (slug?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false ? slug! : trimmed)
                .lowercased()
                .replacingOccurrences(of: " ", with: "-")
            collections.append(
                CollectionRecord(
                    id: "collection-\(UUID().uuidString)",
                    name: trimmed,
                    slug: resolvedSlug,
                    description: description,
                    publicEnabled: publicEnabled,
                    wrappedDek: WrappedKey(v: 1, kemCiphertext: "", x25519EphemeralPublic: "", iv: "", ciphertext: ""),
                    publicKey: "",
                    wrappedPrivateKey: AesGcmBlob(iv: "", ciphertext: "")
                )
            )
            return
        }
        guard let masterPublicKey else { throw APIClientError.http(400, "Vault is locked") }
        let keys = try NoteCrypto.createCollectionKeys(masterPublic: masterPublicKey)
        var body: [String: Any] = [
            "name": trimmed,
            "description": description,
            "publicEnabled": publicEnabled,
            "wrappedDek": wrappedDict(keys.wrappedDek),
            "publicKey": keys.publicKey,
            "wrappedPrivateKey": ["iv": keys.wrappedPrivateKey.iv, "ciphertext": keys.wrappedPrivateKey.ciphertext],
        ]
        if let slug, !slug.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            body["slug"] = slug.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        struct Created: Decodable { var collection: CollectionRecord }
        let _: Created = try await api.send("/api/collections", method: "POST", body: try JSONSerialization.data(withJSONObject: body))
        try await loadWorkspace()
    }

    func updateCollection(_ collection: CollectionRecord) async throws {
        if UITesting.isEnabled {
            if let index = collections.firstIndex(where: { $0.id == collection.id }) {
                collections[index] = collection
            }
            return
        }
        struct Updated: Decodable { var collection: CollectionRecord }
        let _: Updated = try await api.sendJSON(
            "/api/collections/\(collection.id)",
            method: "PATCH",
            body: CollectionPatch(name: collection.name, slug: collection.slug, description: collection.description, publicEnabled: collection.publicEnabled)
        )
        try await loadWorkspace()
    }

    func refreshSecurityLists() async {
        if UITesting.isEnabled { return }
        struct Tokens: Decodable { var tokens: [TokenRecord] }
        struct Passkeys: Decodable { var passkeys: [PasskeyRecord] }
        do {
            apiTokens = (try await api.get("/api/tokens") as Tokens).tokens
            passkeyRecords = (try await api.get("/api/auth/passkeys") as Passkeys).passkeys
        } catch {
            status = error.localizedDescription
        }
    }

    func revokeAPIToken(_ token: TokenRecord) async throws {
        if UITesting.isEnabled {
            if let index = apiTokens.firstIndex(where: { $0.id == token.id }) {
                apiTokens[index].revokedAt = Date().timeIntervalSince1970 * 1000
            }
            return
        }
        try await api.sendEmpty("/api/tokens/\(token.id)", method: "DELETE")
        await refreshSecurityLists()
    }

    func createAPIToken(name: String, scopes: [String], collectionIds: [String]?) async throws -> String {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw APIClientError.http(400, "Token name is required") }
        guard !scopes.isEmpty else { throw APIClientError.http(400, "Select at least one scope") }
        if UITesting.isEnabled {
            let secret = "d1n_uitest_\(UUID().uuidString.replacingOccurrences(of: "-", with: ""))"
            apiTokens.insert(
                TokenRecord(
                    id: "token-\(UUID().uuidString)",
                    name: trimmed,
                    scopes: scopes,
                    collectionIds: collectionIds,
                    createdAt: Date().timeIntervalSince1970 * 1000
                ),
                at: 0
            )
            return secret
        }
        var payload: [String: Any] = ["name": trimmed, "scopes": scopes]
        if let collectionIds, !collectionIds.isEmpty {
            payload["collectionIds"] = collectionIds
        } else {
            payload["collectionIds"] = NSNull()
        }
        struct Created: Decodable { var token: String }
        let created: Created = try await api.send("/api/tokens", method: "POST", body: try JSONSerialization.data(withJSONObject: payload))
        await refreshSecurityLists()
        return created.token
    }

    func renamePasskey(_ passkey: PasskeyRecord, to name: String) async throws {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw APIClientError.http(400, "Passkey name is required") }
        if UITesting.isEnabled {
            if let index = passkeyRecords.firstIndex(where: { $0.id == passkey.id }) {
                passkeyRecords[index].name = trimmed
            }
            return
        }
        let encoded = try JSONSerialization.data(withJSONObject: ["name": trimmed])
        try await api.sendEmpty("/api/auth/passkeys/\(passkey.id)", method: "PATCH", json: String(data: encoded, encoding: .utf8) ?? "{}")
        await refreshSecurityLists()
    }

    func deletePasskey(_ passkey: PasskeyRecord) async throws {
        if passkeyRecords.count <= 1 { throw APIClientError.http(400, "Keep at least one passkey") }
        if UITesting.isEnabled {
            passkeyRecords.removeAll { $0.id == passkey.id }
            return
        }
        try await api.sendEmpty("/api/auth/passkeys/\(passkey.id)", method: "DELETE")
        await refreshSecurityLists()
    }

    func attach(data: Data, filename: String, contentType: String) async {
        await persistDraft()
        guard let noteId = selectedNoteId, noteId != "new", let dek = collectionDeks[draftCollectionId] else {
            status = "Save the note before attaching files."
            return
        }
        do {
            let encrypted = try NoteCrypto.encryptAttachment(dek: dek, bytes: data, filename: filename)
            var form = MultipartForm()
            form.addField("collectionId", draftCollectionId)
            form.addField("noteId", noteId)
            form.addField("filenameCiphertext", encrypted.nameBlob.ciphertext)
            form.addField("filenameIv", encrypted.nameBlob.iv)
            form.addField("contentType", contentType)
            form.addField("iv", encrypted.fileBlob.iv)
            form.addField("envelope", #"{"kind":"dek","alg":"AES-256-GCM"}"#)
            let cipher = try Bytes.base64URLDecode(encrypted.fileBlob.ciphertext)
            form.addFile("file", filename: "blob.bin", contentType: "application/octet-stream", data: cipher)
            let id = try await api.uploadAttachment(form: form)
            let markdown = Formatting.attachmentMarkdown(filename: filename, id: id, contentType: contentType)
            draftMarkdown = draftMarkdown.trimmingCharacters(in: .whitespacesAndNewlines) + "\n\n\(markdown)\n"
            await persistDraft()
        } catch {
            status = error.localizedDescription
        }
    }

    func downloadAttachment(id: String) async throws -> (data: Data, filename: String, contentType: String) {
        guard let masterSecret else { throw APIClientError.http(401, "Vault is locked.") }
        let payload: AttachmentPayload = try await api.get("/api/attachments/\(id)")
        guard let dek = collectionDeks[payload.collectionId], let secret = collectionSecrets[payload.collectionId] else {
            throw APIClientError.http(400, "Collection key unavailable.")
        }
        let bytes = try NoteCrypto.decryptAttachment(
            envelope: payload.envelope,
            dek: dek,
            collectionSecret: secret,
            masterSecret: masterSecret,
            iv: payload.iv,
            ciphertextBase64: payload.ciphertextBase64
        )
        let filename = (try? NoteCrypto.decryptAttachmentFilename(
            envelope: payload.envelope,
            dek: dek,
            collectionSecret: secret,
            masterSecret: masterSecret,
            iv: payload.filenameIv,
            ciphertext: payload.filenameCiphertext
        )) ?? "attachment"
        return (bytes, filename, payload.contentType)
    }

    private func wrappedDict(_ wrapped: WrappedKey) -> [String: Any] {
        [
            "v": wrapped.v,
            "kemCiphertext": wrapped.kemCiphertext,
            "x25519EphemeralPublic": wrapped.x25519EphemeralPublic,
            "iv": wrapped.iv,
            "ciphertext": wrapped.ciphertext,
        ]
    }
}

struct WorkspaceRefreshScheduler: Equatable {
    static let minimumInterval: TimeInterval = 20
    static let periodicInterval: TimeInterval = 60

    var inFlight = false
    var lastSuccess: Date?

    func shouldStartSilentRefresh(now: Date = Date()) -> Bool {
        if inFlight { return false }
        guard let lastSuccess else { return true }
        return now.timeIntervalSince(lastSuccess) >= Self.minimumInterval
    }

    mutating func markSuccess(now: Date = Date()) {
        lastSuccess = now
    }
}

struct InstancePublic: Decodable {
    var needsSetup: Bool
    var appName: String
    var displayName: String?
    var dateFormat: String
    var theme: String
    var publicNotesEnabled: Bool
    var defaultCollectionName: String
}

struct OkResponse: Decodable { var ok: Bool? }

struct CollectionPatch: Encodable {
    var name: String
    var slug: String
    var description: String
    var publicEnabled: Bool
}
