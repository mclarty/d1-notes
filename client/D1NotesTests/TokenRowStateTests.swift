import XCTest
@testable import D1Notes

final class TokenRowStateTests: XCTestCase {
    func testActiveTokenIsRevocable() {
        let token = TokenRecord(
            id: "tok-active",
            name: "Grok CIA Bookkeeper",
            scopes: ["read", "write"],
            collectionIds: ["cia"],
            createdAt: 1_700_000_000_000,
            lastUsedAt: 1_700_000_100_000,
            revokedAt: nil
        )
        XCTAssertFalse(token.isRevoked)
        XCTAssertTrue(token.isRevocable)
        XCTAssertEqual(TokenRowPresentation.state(for: token), .revocable)
        XCTAssertTrue(TokenRowPresentation.state(for: token).showsRevokeAction)
        XCTAssertNil(TokenRowPresentation.state(for: token).badgeTitle)
        XCTAssertEqual(token.scopeLabel, "read + write")
    }

    func testRevokedTokenShowsBadgeAndHidesRevoke() {
        let token = TokenRecord(
            id: "tok-paper-trail",
            name: "Grok Paper Trail",
            scopes: ["read", "write"],
            collectionIds: ["paper-trail"],
            createdAt: 1_700_000_000_000,
            revokedAt: 1_700_000_200_000
        )
        XCTAssertTrue(token.isRevoked)
        XCTAssertFalse(token.isRevocable)
        XCTAssertEqual(TokenRowPresentation.state(for: token), .revoked)
        XCTAssertFalse(TokenRowPresentation.state(for: token).showsRevokeAction)
        XCTAssertEqual(TokenRowPresentation.state(for: token).badgeTitle, "Revoked")
    }

    func testZeroRevokedAtIsTreatedAsActive() {
        let token = TokenRecord(
            id: "tok-zero",
            name: "Legacy",
            scopes: ["read"],
            createdAt: 1,
            revokedAt: 0
        )
        XCTAssertTrue(token.isRevocable)
        XCTAssertTrue(TokenRowPresentation.state(for: token).showsRevokeAction)
    }

    func testDecodesCamelCaseWorkerPayload() throws {
        let json = """
        {
          "id": "abc",
          "name": "Grok Paper Trail",
          "scopes": ["read", "write"],
          "collectionIds": ["paper-trail"],
          "createdAt": 1700000000000,
          "lastUsedAt": null,
          "revokedAt": null
        }
        """.data(using: .utf8)!
        let token = try JSONDecoder().decode(TokenRecord.self, from: json)
        XCTAssertEqual(token.name, "Grok Paper Trail")
        XCTAssertNil(token.revokedAt)
        XCTAssertTrue(token.isRevocable)
        XCTAssertEqual(token.collectionIds, ["paper-trail"])
    }

    func testDecodesSnakeCaseRevokedTimestamp() throws {
        let json = """
        {
          "id": "abc",
          "name": "Grok Paper Trail",
          "scopes": ["read"],
          "collection_ids": ["paper-trail"],
          "created_at": 1700000000000,
          "last_used_at": 1700000001000,
          "revoked_at": 1700000002000
        }
        """.data(using: .utf8)!
        let token = try JSONDecoder().decode(TokenRecord.self, from: json)
        XCTAssertEqual(token.revokedAt, 1_700_000_002_000)
        XCTAssertTrue(token.isRevoked)
        XCTAssertFalse(TokenRowPresentation.state(for: token).showsRevokeAction)
    }

    func testMissingRevokedAtKeepsRevokeAvailable() throws {
        let json = """
        {
          "id": "abc",
          "name": "Notes reader",
          "scopes": ["read"],
          "createdAt": 1700000000000
        }
        """.data(using: .utf8)!
        let token = try JSONDecoder().decode(TokenRecord.self, from: json)
        XCTAssertNil(token.revokedAt)
        XCTAssertTrue(token.isRevocable)
    }

    @MainActor
    func testUIFixtureIncludesRevokedPaperTrailTokenAndActiveTokens() {
        let model = AppModel()
        model.loadUITestFixture()
        let paperTrail = model.apiTokens.first { $0.id == "token-paper-trail" }
        let cia = model.apiTokens.first { $0.id == "token-cia" }
        let reader = model.apiTokens.first { $0.id == "token-reader" }
        XCTAssertEqual(paperTrail?.name, "Grok Paper Trail")
        XCTAssertEqual(TokenRowPresentation.state(for: paperTrail!), .revoked)
        XCTAssertEqual(TokenRowPresentation.state(for: cia!), .revocable)
        XCTAssertEqual(TokenRowPresentation.state(for: reader!), .revocable)
        XCTAssertEqual(model.passkeyRecords.count, 2)
    }
}
