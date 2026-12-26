import Foundation

enum MLKEMError: Error, Equatable {
    case invalidPublicKey
    case invalidPrivateKeyRepresentation
    case invalidCiphertext
    case randomGenerationFailed
    case operationFailed
}
