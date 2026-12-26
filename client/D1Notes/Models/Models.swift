import Foundation

struct NotePayload: Codable, Equatable {
    var title: String
    var markdown: String
    var tags: [String]
}

enum NoteEnvelope: Codable, Equatable {
    case dek
    case kem(wrappedNoteKey: WrappedKey, recipient: String)

    enum CodingKeys: String, CodingKey {
        case kind, alg, wrappedNoteKey, recipient
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let kind = try container.decode(String.self, forKey: .kind)
        if kind == "kem" {
            self = .kem(
                wrappedNoteKey: try container.decode(WrappedKey.self, forKey: .wrappedNoteKey),
                recipient: try container.decode(String.self, forKey: .recipient)
            )
        } else {
            self = .dek
        }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .dek:
            try container.encode("dek", forKey: .kind)
            try container.encode("AES-256-GCM", forKey: .alg)
        case .kem(let wrapped, let recipient):
            try container.encode("kem", forKey: .kind)
            try container.encode("AES-256-GCM", forKey: .alg)
            try container.encode(wrapped, forKey: .wrappedNoteKey)
            try container.encode(recipient, forKey: .recipient)
        }
    }
}

struct CollectionRecord: Codable, Identifiable, Equatable {
    var id: String
    var name: String
    var slug: String
    var description: String
    var publicEnabled: Bool
    var wrappedDek: WrappedKey
    var publicKey: String
    var wrappedPrivateKey: AesGcmBlob
    var createdAt: Double?
    var updatedAt: Double?
}

struct NoteRecord: Codable, Identifiable, Equatable {
    var id: String
    var collectionId: String
    var ciphertext: String
    var iv: String
    var envelope: NoteEnvelope
    var shortSlug: String?
    var isPublic: Bool
    var createdAt: Double
    var updatedAt: Double
}

struct DecryptedNote: Identifiable, Equatable, Hashable {
    var id: String
    var collectionId: String
    var title: String
    var markdown: String
    var tags: [String]
    var shortSlug: String?
    var isPublic: Bool
    var createdAt: Double
    var updatedAt: Double
}

struct AttachmentPayload: Codable {
    var id: String
    var collectionId: String
    var noteId: String?
    var filenameCiphertext: String
    var filenameIv: String
    var contentType: String
    var size: Int
    var iv: String
    var envelope: NoteEnvelope
    var ciphertextBase64: String
}

struct InstanceSettings: Codable, Equatable {
    var appName: String
    var displayName: String?
    var dateFormat: String
    var theme: String
    var publicNotesEnabled: Bool
    var defaultCollectionName: String
}

struct SessionInfo: Codable {
    var authenticated: Bool
    var needsSetup: Bool
    var displayName: String?
    var masterPublicKey: String?
    var settings: InstanceSettings?
}

struct TokenRecord: Codable, Identifiable, Equatable {
    var id: String
    var name: String
    var scopes: [String]
    var collectionIds: [String]?
    var createdAt: Double
    var lastUsedAt: Double?
    var revokedAt: Double?

    init(
        id: String,
        name: String,
        scopes: [String],
        collectionIds: [String]? = nil,
        createdAt: Double,
        lastUsedAt: Double? = nil,
        revokedAt: Double? = nil
    ) {
        self.id = id
        self.name = name
        self.scopes = scopes
        self.collectionIds = collectionIds
        self.createdAt = createdAt
        self.lastUsedAt = lastUsedAt
        self.revokedAt = revokedAt
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        name = try container.decode(String.self, forKey: .name)
        scopes = try container.decodeIfPresent([String].self, forKey: .scopes) ?? []
        collectionIds = try container.decodeIfPresent([String].self, forKey: .collectionIds)
            ?? container.decodeIfPresent([String].self, forKey: .collection_ids)
        createdAt = try Self.decodeTimestamp(container, keys: [.createdAt, .created_at]) ?? 0
        lastUsedAt = try Self.decodeOptionalTimestamp(container, keys: [.lastUsedAt, .last_used_at])
        revokedAt = try Self.decodeOptionalTimestamp(container, keys: [.revokedAt, .revoked_at])
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(id, forKey: .id)
        try container.encode(name, forKey: .name)
        try container.encode(scopes, forKey: .scopes)
        try container.encodeIfPresent(collectionIds, forKey: .collectionIds)
        try container.encode(createdAt, forKey: .createdAt)
        try container.encodeIfPresent(lastUsedAt, forKey: .lastUsedAt)
        try container.encodeIfPresent(revokedAt, forKey: .revokedAt)
    }

    /// Active tokens stay revocable. A missing, null, or zero timestamp is treated as active
    /// so a decoding quirk cannot hide the Revoke action.
    var isRevoked: Bool {
        guard let revokedAt else { return false }
        return revokedAt > 0
    }

    var isRevocable: Bool { !isRevoked }

    var scopeLabel: String {
        let ordered = ["read", "write"].filter { scopes.contains($0) }
        if ordered.isEmpty { return scopes.joined(separator: " + ") }
        return ordered.joined(separator: " + ")
    }

    private enum CodingKeys: String, CodingKey {
        case id, name, scopes, collectionIds, collection_ids
        case createdAt, created_at, lastUsedAt, last_used_at, revokedAt, revoked_at
    }

    private static func decodeTimestamp(_ container: KeyedDecodingContainer<CodingKeys>, keys: [CodingKeys]) throws -> Double? {
        for key in keys where container.contains(key) {
            if try container.decodeNil(forKey: key) { continue }
            if let value = try? container.decode(Double.self, forKey: key) { return value }
            if let value = try? container.decode(Int.self, forKey: key) { return Double(value) }
            if let value = try? container.decode(String.self, forKey: key), let parsed = Double(value) { return parsed }
        }
        return nil
    }

    private static func decodeOptionalTimestamp(_ container: KeyedDecodingContainer<CodingKeys>, keys: [CodingKeys]) throws -> Double? {
        for key in keys {
            if container.contains(key), try container.decodeNil(forKey: key) { return nil }
        }
        return try decodeTimestamp(container, keys: keys)
    }
}

enum TokenRowPresentation: Equatable {
    case revocable
    case revoked

    static func state(for token: TokenRecord) -> TokenRowPresentation {
        token.isRevocable ? .revocable : .revoked
    }

    var showsRevokeAction: Bool { self == .revocable }
    var badgeTitle: String? { self == .revoked ? "Revoked" : nil }
}

struct PasskeyRecord: Codable, Identifiable, Equatable {
    var id: String
    var name: String?
    var created_at: Double?
    var last_used_at: Double?

    var displayName: String {
        let trimmed = name?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return trimmed.isEmpty ? "Passkey" : trimmed
    }
}

struct APIErrorBody: Codable {
    var error: String?
}

enum DateFormatPreference: String, CaseIterable, Identifiable {
    case iso
    case locale
    var id: String { rawValue }
}

enum ThemePreference: String, CaseIterable, Identifiable {
    case system
    case light
    case dark
    var id: String { rawValue }
}

enum SaveIndicator: String {
    case idle, unsaved, saving, saved, offline
}

let defaultCollections: [(name: String, slug: String, description: String)] = [
    ("Paper Trail", "paper-trail", "Receipts, invoices, and records."),
    ("CIA Books", "cia-books", "Reading notes and source material."),
    ("Work", "work", "Work notes and drafts."),
    ("Blog", "blog", "Public writing."),
    ("Personal", "personal", "Personal notes."),
]

let notesPageSize = 25
