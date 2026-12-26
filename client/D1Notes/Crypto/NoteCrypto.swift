import Foundation

enum NoteCrypto {
    static func createCollectionKeys(masterPublic: Data) throws -> (
        dek: Data,
        publicKey: String,
        wrappedDek: WrappedKey,
        wrappedPrivateKey: AesGcmBlob,
        secretKey: Data
    ) {
        let dek = HybridCrypto.generateDek()
        let keys = try HybridCrypto.generateHybridKeypair()
        return (
            dek,
            Bytes.base64URLEncode(keys.publicKey),
            try HybridCrypto.wrapKeyToPublic(recipientPublic: masterPublic, dek: dek),
            try HybridCrypto.aesGcmEncrypt(key: dek, plaintext: keys.secretKey),
            keys.secretKey
        )
    }

    static func encryptNote(dek: Data, payload: NotePayload) throws -> (blob: AesGcmBlob, envelope: NoteEnvelope) {
        (try HybridCrypto.encryptJSON(dek, value: payload), .dek)
    }

    static func decryptNote(
        envelope: NoteEnvelope,
        blob: AesGcmBlob,
        dek: Data,
        collectionSecret: Data,
        masterSecret: Data
    ) throws -> NotePayload {
        switch envelope {
        case .dek:
            return try HybridCrypto.decryptJSON(dek, blob: blob)
        case .kem(let wrapped, let recipient):
            let secret = recipient == "master" ? masterSecret : collectionSecret
            let noteKey = try HybridCrypto.unwrapKeyWithSecret(recipientSecret: secret, wrapped: wrapped)
            return try HybridCrypto.decryptJSON(noteKey, blob: blob)
        }
    }

    static func encryptAttachment(dek: Data, bytes: Data, filename: String) throws -> (
        fileBlob: AesGcmBlob,
        nameBlob: AesGcmBlob,
        envelope: NoteEnvelope
    ) {
        (
            try HybridCrypto.aesGcmEncrypt(key: dek, plaintext: bytes),
            try HybridCrypto.aesGcmEncrypt(key: dek, plaintext: Data(filename.utf8)),
            .dek
        )
    }

    static func decryptAttachment(
        envelope: NoteEnvelope,
        dek: Data,
        collectionSecret: Data,
        masterSecret: Data,
        iv: String,
        ciphertextBase64: String
    ) throws -> Data {
        let ciphertext = Bytes.base64URLEncode(try Bytes.base64Decode(ciphertextBase64))
        let key = try attachmentKey(envelope: envelope, dek: dek, collectionSecret: collectionSecret, masterSecret: masterSecret)
        return try HybridCrypto.aesGcmDecrypt(key: key, blob: AesGcmBlob(iv: iv, ciphertext: ciphertext))
    }

    static func decryptAttachmentFilename(
        envelope: NoteEnvelope,
        dek: Data,
        collectionSecret: Data,
        masterSecret: Data,
        iv: String,
        ciphertext: String
    ) throws -> String {
        let key = try attachmentKey(envelope: envelope, dek: dek, collectionSecret: collectionSecret, masterSecret: masterSecret)
        let bytes = try HybridCrypto.aesGcmDecrypt(key: key, blob: AesGcmBlob(iv: iv, ciphertext: ciphertext))
        return String(decoding: bytes, as: UTF8.self)
    }

    private static func attachmentKey(
        envelope: NoteEnvelope,
        dek: Data,
        collectionSecret: Data,
        masterSecret: Data
    ) throws -> Data {
        switch envelope {
        case .dek:
            return dek
        case .kem(let wrapped, let recipient):
            let secret = recipient == "master" ? masterSecret : collectionSecret
            return try HybridCrypto.unwrapKeyWithSecret(recipientSecret: secret, wrapped: wrapped)
        }
    }
}
