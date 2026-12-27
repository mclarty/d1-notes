import XCTest
@testable import D1Notes

final class CryptoInteropTests: XCTestCase {
    struct Fixture: Decodable {
        var masterPublicKey: String
        var masterSecretKey: String
        var dek: String
        var wrappedDek: WrappedKey
        var passphrase: String
        var passphraseWrap: PassphraseWrap
        var enrollWrapKey: String
        var enrollBlob: AesGcmBlob
        var note: AesGcmBlob
        var payload: NotePayload
        var collectionSecretKey: String
        var wrappedPrivateKey: AesGcmBlob
        var kemNote: AesGcmBlob
        var kemEnvelope: NoteEnvelope
    }

    func loadFixture() throws -> Fixture {
        let url = Bundle(for: CryptoInteropTests.self).url(forResource: "pwa-crypto", withExtension: "json")
            ?? URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("Fixtures/pwa-crypto.json")
        let data = try Data(contentsOf: url)
        return try JSONDecoder().decode(Fixture.self, from: data)
    }

    @MainActor
    func testUITestFixtureLoadsCollectionsAndNotes() {
        let model = AppModel()
        model.loadUITestFixture()
        XCTAssertTrue(model.authenticated)
        XCTAssertTrue(model.unlocked)
        XCTAssertEqual(model.collections.map(\.name), ["Paper Trail", "Work", "Blog"])
        XCTAssertEqual(Set(model.visibleNotes.map(\.title)), ["Coffee receipt", "Standup notes", "Table demo"])
        model.selectedCollectionId = "paper-trail"
        XCTAssertEqual(model.visibleNotes.map(\.title), ["Coffee receipt"])
        model.selectedTag = "receipt"
        XCTAssertEqual(model.visibleNotes.map(\.id), ["note-receipt"])
    }

    func testUnwrapsPWACollectionDEKAndNote() throws {
        let fixture = try loadFixture()
        let masterSecret = try Bytes.base64URLDecode(fixture.masterSecretKey)
        let dek = try HybridCrypto.unwrapKeyWithSecret(recipientSecret: masterSecret, wrapped: fixture.wrappedDek)
        XCTAssertEqual(Bytes.base64URLEncode(dek), fixture.dek)
        let payload: NotePayload = try HybridCrypto.decryptJSON(dek, blob: fixture.note)
        XCTAssertEqual(payload, fixture.payload)
    }

    func testUnwrapsRecoveryPassphraseAndEnrollmentBlob() throws {
        let fixture = try loadFixture()
        let recovered = try HybridCrypto.unwrapPrivateKeyWithPassphrase(wrapped: fixture.passphraseWrap, passphrase: fixture.passphrase)
        XCTAssertEqual(Bytes.base64URLEncode(recovered), fixture.masterSecretKey)
        let wrapKey = try Bytes.base64URLDecode(fixture.enrollWrapKey)
        let enrolled = try HybridCrypto.aesGcmDecrypt(key: wrapKey, blob: fixture.enrollBlob)
        XCTAssertEqual(enrolled, recovered)
    }

    func testDecryptsKEMNoteWrittenForCollectionKey() throws {
        let fixture = try loadFixture()
        let masterSecret = try Bytes.base64URLDecode(fixture.masterSecretKey)
        let dek = try HybridCrypto.unwrapKeyWithSecret(recipientSecret: masterSecret, wrapped: fixture.wrappedDek)
        let collectionSecret = try HybridCrypto.aesGcmDecrypt(key: dek, blob: fixture.wrappedPrivateKey)
        XCTAssertEqual(Bytes.base64URLEncode(collectionSecret), fixture.collectionSecretKey)
        let payload = try NoteCrypto.decryptNote(
            envelope: fixture.kemEnvelope,
            blob: fixture.kemNote,
            dek: dek,
            collectionSecret: collectionSecret,
            masterSecret: masterSecret
        )
        XCTAssertEqual(payload.title, "Bot note")
        XCTAssertEqual(payload.tags, ["bot"])
    }

    func testSwiftWrapRoundTripMatchesWireFormat() throws {
        let master = try HybridCrypto.generateHybridKeypair()
        XCTAssertEqual(master.publicKey.count, HybridCrypto.hybridPublicBytes)
        XCTAssertEqual(master.secretKey.count, HybridCrypto.hybridSecretBytes)
        let dek = HybridCrypto.generateDek()
        let wrapped = try HybridCrypto.wrapKeyToPublic(recipientPublic: master.publicKey, dek: dek)
        let unwrapped = try HybridCrypto.unwrapKeyWithSecret(recipientSecret: master.secretKey, wrapped: wrapped)
        XCTAssertEqual(unwrapped, dek)
        let blob = try HybridCrypto.encryptJSON(dek, value: NotePayload(title: "iOS", markdown: "hello", tags: ["native"]))
        let payload: NotePayload = try HybridCrypto.decryptJSON(dek, blob: blob)
        XCTAssertEqual(payload.title, "iOS")
    }

    func testEnrollmentURLParsingKeepsFragmentKey() {
        let url = URL(string: "https://notes.example.com/enroll?token=abc#k=wrap-key")!
        let parsed = Formatting.parseEnrollURL(url)
        XCTAssertEqual(parsed?.token, "abc")
        XCTAssertEqual(parsed?.wrapKey, "wrap-key")
    }
}
