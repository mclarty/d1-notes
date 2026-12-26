import Foundation
import Security

enum MLKEM768 {
    static let publicKeyBytes = PureSwiftMLKEM768.publicKeyBytes
    static let secretKeyBytes = PureSwiftMLKEM768.secretKeyBytes
    static let ciphertextBytes = PureSwiftMLKEM768.ciphertextBytes

    static func generateKeypair() throws -> (publicKey: Data, secretKey: Data) {
        var seed = Data(count: PureSwiftMLKEM768.keypairSeedBytes)
        let status = seed.withUnsafeMutableBytes { buffer in
            SecRandomCopyBytes(kSecRandomDefault, buffer.count, buffer.baseAddress!)
        }
        guard status == errSecSuccess else { throw MLKEMError.randomGenerationFailed }
        return try PureSwiftMLKEM768.keypairDerand(seed: seed)
    }

    static func encapsulate(publicKey: Data) throws -> (ciphertext: Data, sharedSecret: Data) {
        var seed = Data(count: PureSwiftMLKEM768.encapsulationSeedBytes)
        let status = seed.withUnsafeMutableBytes { buffer in
            SecRandomCopyBytes(kSecRandomDefault, buffer.count, buffer.baseAddress!)
        }
        guard status == errSecSuccess else { throw MLKEMError.randomGenerationFailed }
        return try PureSwiftMLKEM768.encapsulateDerand(publicKey: publicKey, seed: seed)
    }

    static func decapsulate(ciphertext: Data, secretKey: Data) throws -> Data {
        try PureSwiftMLKEM768.decapsulate(ciphertext: ciphertext, secretKey: secretKey)
    }
}
