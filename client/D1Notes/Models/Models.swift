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

struct TokenRecord: Codable, Identifiable {
    var id: String
    var name: String
    var scopes: [String]
    var collectionIds: [String]?
    var createdAt: Double
    var lastUsedAt: Double?
    var revokedAt: Double?
}

struct PasskeyRecord: Codable, Identifiable {
    var id: String
    var name: String?
    var created_at: Double?
    var last_used_at: Double?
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
