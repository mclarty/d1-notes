import CommonCrypto
import CryptoKit
import Foundation

struct AesGcmBlob: Codable, Equatable {
    var iv: String
    var ciphertext: String
}

struct WrappedKey: Codable, Equatable {
    var v: Int
    var kemCiphertext: String
    var x25519EphemeralPublic: String
    var iv: String
    var ciphertext: String
}

struct PassphraseWrap: Codable, Equatable {
    var v: Int
    var kdf: String
    var iterations: Int
    var salt: String
    var iv: String
    var ciphertext: String
}

struct HybridKeypair {
    var publicKey: Data
    var secretKey: Data
}

enum HybridCrypto {
    static let mlkemPublicBytes = 1184
    static let mlkemSecretBytes = 2400
    static let x25519Bytes = 32
    static let hybridPublicBytes = mlkemPublicBytes + x25519Bytes
    static let hybridSecretBytes = mlkemSecretBytes + x25519Bytes
    static let dekBytes = 32
    static let pbkdf2Iterations = 600_000
    static let hybridInfo = Data("d1-notes-hybrid-mlkem768-x25519-v1".utf8)
    static let prfInfo = Data("d1-notes-webauthn-prf-v1".utf8)

    static func generateHybridKeypair() throws -> HybridKeypair {
        let kem = try MLKEM768.generateKeypair()
        let classic = Curve25519.KeyAgreement.PrivateKey()
        return HybridKeypair(
            publicKey: kem.publicKey + classic.publicKey.rawRepresentation,
            secretKey: kem.secretKey + classic.rawRepresentation
        )
    }

    static func generateDek() -> Data {
        Bytes.random(dekBytes)
    }

    static func aesGcmEncrypt(key: Data, plaintext: Data) throws -> AesGcmBlob {
        let sealed = try AES.GCM.seal(plaintext, using: SymmetricKey(data: key))
        return AesGcmBlob(
            iv: Bytes.base64URLEncode(Data(sealed.nonce)),
            ciphertext: Bytes.base64URLEncode(sealed.ciphertext + sealed.tag)
        )
    }

    static func aesGcmDecrypt(key: Data, blob: AesGcmBlob) throws -> Data {
        let iv = try Bytes.base64URLDecode(blob.iv)
        let combined = try Bytes.base64URLDecode(blob.ciphertext)
        guard combined.count >= 16 else { throw CryptoError.decryptFailed }
        let ciphertext = combined.dropLast(16)
        let tag = combined.suffix(16)
        let box = try AES.GCM.SealedBox(nonce: AES.GCM.Nonce(data: iv), ciphertext: ciphertext, tag: tag)
        return try AES.GCM.open(box, using: SymmetricKey(data: key))
    }

    static func wrapKeyToPublic(recipientPublic: Data, dek: Data) throws -> WrappedKey {
        guard recipientPublic.count == hybridPublicBytes else { throw CryptoError.invalidKeyLength }
        let kemPublic = recipientPublic.prefix(mlkemPublicBytes)
        let xPublic = recipientPublic.suffix(x25519Bytes)
        let encapsulated = try MLKEM768.encapsulate(publicKey: Data(kemPublic))
        let ephemeral = Curve25519.KeyAgreement.PrivateKey()
        let peer = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: xPublic)
        let xShared = try ephemeral.sharedSecretFromKeyAgreement(with: peer)
        let wrapKey = deriveHybridWrapKey(
            mlkemShared: encapsulated.sharedSecret,
            x25519Shared: xShared,
            kemCiphertext: encapsulated.ciphertext,
            ephemeralPublic: ephemeral.publicKey.rawRepresentation
        )
        let blob = try aesGcmEncrypt(key: wrapKey, plaintext: dek)
        return WrappedKey(
            v: 1,
            kemCiphertext: Bytes.base64URLEncode(encapsulated.ciphertext),
            x25519EphemeralPublic: Bytes.base64URLEncode(ephemeral.publicKey.rawRepresentation),
            iv: blob.iv,
            ciphertext: blob.ciphertext
        )
    }

    static func unwrapKeyWithSecret(recipientSecret: Data, wrapped: WrappedKey) throws -> Data {
        guard recipientSecret.count == hybridSecretBytes else { throw CryptoError.invalidKeyLength }
        let kemSecret = recipientSecret.prefix(mlkemSecretBytes)
        let xSecret = recipientSecret.suffix(x25519Bytes)
        let kemCiphertext = try Bytes.base64URLDecode(wrapped.kemCiphertext)
        let ephemeralPublic = try Bytes.base64URLDecode(wrapped.x25519EphemeralPublic)
        let mlkemShared = try MLKEM768.decapsulate(ciphertext: kemCiphertext, secretKey: Data(kemSecret))
        let privateKey = try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: xSecret)
        let peer = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: ephemeralPublic)
        let xShared = try privateKey.sharedSecretFromKeyAgreement(with: peer)
        let wrapKey = deriveHybridWrapKey(
            mlkemShared: mlkemShared,
            x25519Shared: xShared,
            kemCiphertext: kemCiphertext,
            ephemeralPublic: ephemeralPublic
        )
        return try aesGcmDecrypt(key: wrapKey, blob: AesGcmBlob(iv: wrapped.iv, ciphertext: wrapped.ciphertext))
    }

    static func encryptJSON<T: Encodable>(_ key: Data, value: T) throws -> AesGcmBlob {
        let data = try JSONEncoder().encode(value)
        return try aesGcmEncrypt(key: key, plaintext: data)
    }

    static func decryptJSON<T: Decodable>(_ key: Data, blob: AesGcmBlob) throws -> T {
        let data = try aesGcmDecrypt(key: key, blob: blob)
        return try JSONDecoder().decode(T.self, from: data)
    }

    static func wrapPrivateKeyWithPassphrase(secretKey: Data, passphrase: String) throws -> PassphraseWrap {
        let salt = Bytes.random(16)
        let key = try derivePassphraseKey(passphrase: passphrase, salt: salt, iterations: pbkdf2Iterations)
        let blob = try aesGcmEncrypt(key: key, plaintext: secretKey)
        return PassphraseWrap(
            v: 1,
            kdf: "PBKDF2-SHA256",
            iterations: pbkdf2Iterations,
            salt: Bytes.base64URLEncode(salt),
            iv: blob.iv,
            ciphertext: blob.ciphertext
        )
    }

    static func unwrapPrivateKeyWithPassphrase(wrapped: PassphraseWrap, passphrase: String) throws -> Data {
        let key = try derivePassphraseKey(
            passphrase: passphrase,
            salt: try Bytes.base64URLDecode(wrapped.salt),
            iterations: wrapped.iterations
        )
        return try aesGcmDecrypt(key: key, blob: AesGcmBlob(iv: wrapped.iv, ciphertext: wrapped.ciphertext))
    }

    static func wrapPrivateKeyWithPRF(secretKey: Data, prfOutput: Data, salt: Data) throws -> AesGcmBlob {
        let key = HKDF<SHA256>.deriveKey(
            inputKeyMaterial: SymmetricKey(data: prfOutput),
            salt: salt,
            info: prfInfo,
            outputByteCount: 32
        )
        return try aesGcmEncrypt(key: key.withUnsafeBytes { Data($0) }, plaintext: secretKey)
    }

    static func unwrapPrivateKeyWithPRF(wrapped: AesGcmBlob, prfOutput: Data, salt: Data) throws -> Data {
        let key = HKDF<SHA256>.deriveKey(
            inputKeyMaterial: SymmetricKey(data: prfOutput),
            salt: salt,
            info: prfInfo,
            outputByteCount: 32
        )
        return try aesGcmDecrypt(key: key.withUnsafeBytes { Data($0) }, blob: wrapped)
    }

    private static func deriveHybridWrapKey(
        mlkemShared: Data,
        x25519Shared: SharedSecret,
        kemCiphertext: Data,
        ephemeralPublic: Data
    ) -> Data {
        let ikm = mlkemShared + x25519Shared.withUnsafeBytes { Data($0) }
        let salt = kemCiphertext + ephemeralPublic
        let derived = HKDF<SHA256>.deriveKey(
            inputKeyMaterial: SymmetricKey(data: ikm),
            salt: salt,
            info: hybridInfo,
            outputByteCount: 32
        )
        return derived.withUnsafeBytes { Data($0) }
    }

    private static func derivePassphraseKey(passphrase: String, salt: Data, iterations: Int) throws -> Data {
        var derived = Data(count: 32)
        let password = Array(passphrase.utf8)
        let status = derived.withUnsafeMutableBytes { derivedBytes in
            salt.withUnsafeBytes { saltBytes in
                CCKeyDerivationPBKDF(
                    CCPBKDFAlgorithm(kCCPBKDF2),
                    password,
                    password.count,
                    saltBytes.bindMemory(to: UInt8.self).baseAddress,
                    salt.count,
                    CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256),
                    UInt32(iterations),
                    derivedBytes.bindMemory(to: UInt8.self).baseAddress,
                    32
                )
            }
        }
        guard status == kCCSuccess else { throw CryptoError.decryptFailed }
        return derived
    }
}
