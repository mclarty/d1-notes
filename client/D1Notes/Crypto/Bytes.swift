import Foundation
import Security

enum Bytes {
    static func base64URLEncode(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    static func base64URLDecode(_ value: String) throws -> Data {
        var padded = value.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        let remainder = padded.count % 4
        if remainder > 0 {
            padded.append(String(repeating: "=", count: 4 - remainder))
        }
        guard let data = Data(base64Encoded: padded) else {
            throw CryptoError.invalidEncoding
        }
        return data
    }

    static func base64Decode(_ value: String) throws -> Data {
        guard let data = Data(base64Encoded: value) else {
            throw CryptoError.invalidEncoding
        }
        return data
    }

    static func random(_ count: Int) -> Data {
        var data = Data(count: count)
        data.withUnsafeMutableBytes { buffer in
            _ = SecRandomCopyBytes(kSecRandomDefault, count, buffer.baseAddress!)
        }
        return data
    }
}

enum CryptoError: LocalizedError {
    case invalidEncoding
    case invalidKeyLength
    case decryptFailed
    case invalidWrap

    var errorDescription: String? {
        switch self {
        case .invalidEncoding: return "Invalid encoding"
        case .invalidKeyLength: return "Invalid key length"
        case .decryptFailed: return "Could not decrypt"
        case .invalidWrap: return "Invalid wrapped key"
        }
    }
}
