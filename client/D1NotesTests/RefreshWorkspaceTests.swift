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

    func testSilentRefreshSchedulerSkipsInFlightAndRecentSuccess() {
        var scheduler = WorkspaceRefreshScheduler()
        let start = Date(timeIntervalSince1970: 1_700_000_000)

        XCTAssertTrue(scheduler.shouldStartSilentRefresh(now: start))

        scheduler.inFlight = true
        XCTAssertFalse(scheduler.shouldStartSilentRefresh(now: start))

        scheduler.inFlight = false
        scheduler.markSuccess(now: start)
        XCTAssertFalse(scheduler.shouldStartSilentRefresh(now: start.addingTimeInterval(10)))
        XCTAssertTrue(scheduler.shouldStartSilentRefresh(now: start.addingTimeInterval(20)))
    }

    @MainActor
    func testSilentRefreshFailureKeepsNotesAndDoesNotSurfaceStatus() async {
        let model = AppModel()
        model.loadUITestFixture()
        model.masterSecret = Data(repeating: 7, count: 32)
        model.status = ""
        model.serverURLString = "http://127.0.0.1:1"
        model.applyServerURL()

        await model.refreshWorkspaceIfNeeded()

        XCTAssertEqual(model.collections.map(\.id), ["paper-trail", "work", "blog"])
        XCTAssertEqual(model.decrypted["note-receipt"]?.title, "Coffee receipt")
        XCTAssertEqual(model.decrypted["note-standup"]?.title, "Standup notes")
        XCTAssertTrue(model.status.isEmpty)
    }

    @MainActor
    func testSilentRefreshSkipsWhenLastSuccessIsRecent() async {
        let model = AppModel()
        model.loadUITestFixture()
        model.masterSecret = Data(repeating: 7, count: 32)
        let start = Date(timeIntervalSince1970: 1_700_000_000)
        model.markRefreshSuccessForTesting(now: start)

        XCTAssertFalse(model.silentRefreshDecision(now: start.addingTimeInterval(5)))
        XCTAssertTrue(model.silentRefreshDecision(now: start.addingTimeInterval(25)))
    }

    @MainActor
    func testRefreshDoesNotOverwriteUnsavedEditorBuffer() async {
        let model = AppModel()
        model.loadUITestFixture()
        model.selectNote("note-receipt")
        model.draftTitle = "Edited receipt"
        model.draftMarkdown = "Still typing this receipt."
        model.markDirty()
        model.serverURLString = "http://127.0.0.1:1"
        model.applyServerURL()

        await model.refreshNotes()
        await model.refreshCollections()
        model.masterSecret = Data(repeating: 7, count: 32)
        await model.refreshWorkspaceIfNeeded()

        XCTAssertEqual(model.selectedNoteId, "note-receipt")
        XCTAssertEqual(model.draftTitle, "Edited receipt")
        XCTAssertEqual(model.draftMarkdown, "Still typing this receipt.")
        XCTAssertEqual(model.saveState, .unsaved)
        XCTAssertTrue(model.hasUnsavedEditorChanges)
        XCTAssertEqual(model.decrypted["note-receipt"]?.title, "Coffee receipt")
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
