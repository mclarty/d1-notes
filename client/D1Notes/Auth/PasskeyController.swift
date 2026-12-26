import AuthenticationServices
import Foundation
import UIKit

struct WebAuthnOptions: Decodable {
    var challenge: String
    var rp: RP?
    var rpId: String?
    var user: User?
    var allowCredentials: [CredentialDescriptor]?
    var excludeCredentials: [CredentialDescriptor]?

    struct RP: Decodable { var id: String?; var name: String? }
    struct User: Decodable { var id: String; var name: String?; var displayName: String? }
    struct CredentialDescriptor: Decodable { var id: String }
}

@MainActor
final class PasskeyController: NSObject, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    private var continuation: CheckedContinuation<ASAuthorization, Error>?

    func register(options: WebAuthnOptions) async throws -> [String: Any] {
        let rpID = options.rp?.id ?? options.rpId ?? ""
        let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: rpID)
        let challenge = try Bytes.base64URLDecode(options.challenge)
        let userID = try Bytes.base64URLDecode(options.user?.id ?? "")
        let request = provider.createCredentialRegistrationRequest(
            challenge: challenge,
            name: options.user?.name ?? "D1 Notes",
            userID: userID
        )
        let authorization = try await perform(request)
        guard let credential = authorization.credential as? ASAuthorizationPlatformPublicKeyCredentialRegistration else {
            throw APIClientError.http(400, "Passkey registration failed")
        }
        return [
            "id": Bytes.base64URLEncode(credential.credentialID),
            "rawId": Bytes.base64URLEncode(credential.credentialID),
            "type": "public-key",
            "response": [
                "clientDataJSON": Bytes.base64URLEncode(credential.rawClientDataJSON),
                "attestationObject": Bytes.base64URLEncode(credential.rawAttestationObject ?? Data()),
                "transports": ["internal", "hybrid"],
            ],
            "clientExtensionResults": [:] as [String: Any],
        ]
    }

    func authenticate(options: WebAuthnOptions) async throws -> [String: Any] {
        let rpID = options.rpId ?? options.rp?.id ?? ""
        let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: rpID)
        let challenge = try Bytes.base64URLDecode(options.challenge)
        let request = provider.createCredentialAssertionRequest(challenge: challenge)
        if let allowed = options.allowCredentials, !allowed.isEmpty {
            request.allowedCredentials = try allowed.map {
                ASAuthorizationPlatformPublicKeyCredentialDescriptor(credentialID: try Bytes.base64URLDecode($0.id))
            }
        }
        let authorization = try await perform(request)
        guard let credential = authorization.credential as? ASAuthorizationPlatformPublicKeyCredentialAssertion else {
            throw APIClientError.http(400, "Passkey authentication failed")
        }
        var response: [String: Any] = [
            "clientDataJSON": Bytes.base64URLEncode(credential.rawClientDataJSON),
            "authenticatorData": Bytes.base64URLEncode(credential.rawAuthenticatorData),
            "signature": Bytes.base64URLEncode(credential.signature),
        ]
        if let user = credential.userID {
            response["userHandle"] = Bytes.base64URLEncode(user)
        }
        return [
            "id": Bytes.base64URLEncode(credential.credentialID),
            "rawId": Bytes.base64URLEncode(credential.credentialID),
            "type": "public-key",
            "response": response,
            "clientExtensionResults": [:] as [String: Any],
        ]
    }

    private func perform(_ request: ASAuthorizationRequest) async throws -> ASAuthorization {
        try await withCheckedThrowingContinuation { continuation in
            self.continuation = continuation
            let controller = ASAuthorizationController(authorizationRequests: [request])
            controller.delegate = self
            controller.presentationContextProvider = self
            controller.performRequests()
        }
    }

    func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap(\.windows)
            .first { $0.isKeyWindow } ?? ASPresentationAnchor()
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
        continuation?.resume(returning: authorization)
        continuation = nil
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        continuation?.resume(throwing: error)
        continuation = nil
    }
}
