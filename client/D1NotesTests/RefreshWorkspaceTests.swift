import XCTest
@testable import D1Notes

final class RefreshWorkspaceTests: XCTestCase {
    func testMergedNotesReplacesOnlyTheSelectedCollection() {
        let paper = noteRecord(id: "note-receipt", collectionId: "paper-trail")
        let work = noteRecord(id: "note-standup", collectionId: "work")
        let incoming = noteRecord(id: "note-new", collectionId: "paper-trail")

        let merged = AppModel.mergedNotes(
            existing: [paper, work],
            incoming: [incoming],
            collectionId: "paper-trail"
        )

        XCTAssertEqual(merged.map(\.id), ["note-standup", "note-new"])
    }

    func testMergedNotesReplacesEverythingForAllNotes() {
        let paper = noteRecord(id: "note-receipt", collectionId: "paper-trail")
        let incoming = noteRecord(id: "note-standup", collectionId: "work")

        let merged = AppModel.mergedNotes(
            existing: [paper],
            incoming: [incoming],
            collectionId: "all"
        )

        XCTAssertEqual(merged.map(\.id), ["note-standup"])
    }

    @MainActor
    func testRefreshNotesFailureKeepsLoadedNotesAndActiveFilters() async {
        let model = AppModel()
        model.loadUITestFixture()
        model.selectedCollectionId = "paper-trail"
        model.selectedTag = "receipt"
        model.query = "coffee"
        model.listPage = 1
        model.serverURLString = "http://127.0.0.1:1"
        model.applyServerURL()

        await model.refreshNotes()

        XCTAssertEqual(model.decrypted["note-receipt"]?.title, "Coffee receipt")
        XCTAssertEqual(model.decrypted["note-standup"]?.title, "Standup notes")
        XCTAssertEqual(model.selectedCollectionId, "paper-trail")
        XCTAssertEqual(model.selectedTag, "receipt")
        XCTAssertEqual(model.query, "coffee")
        XCTAssertEqual(model.listPage, 1)
        XCTAssertFalse(model.status.isEmpty)
        XCTAssertEqual(model.visibleNotes.map(\.id), ["note-receipt"])
    }

    @MainActor
    func testRefreshCollectionsFailureKeepsLoadedCollectionsAndNotes() async {
        let model = AppModel()
        model.loadUITestFixture()
        model.selectedCollectionId = "work"
        model.serverURLString = "http://127.0.0.1:1"
        model.applyServerURL()

        await model.refreshCollections()

        XCTAssertEqual(model.collections.map(\.id), ["paper-trail", "work", "blog"])
        XCTAssertEqual(model.decrypted["note-receipt"]?.title, "Coffee receipt")
        XCTAssertEqual(model.selectedCollectionId, "work")
        XCTAssertFalse(model.status.isEmpty)
    }

    private func noteRecord(id: String, collectionId: String) -> NoteRecord {
        NoteRecord(
            id: id,
            collectionId: collectionId,
            ciphertext: "",
            iv: "",
            envelope: .dek,
            shortSlug: nil,
            isPublic: false,
            createdAt: 1,
            updatedAt: 1
        )
    }
}
