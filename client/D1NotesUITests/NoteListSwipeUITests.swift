import XCTest

final class NoteListSwipeUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-UITesting"]
        app.launch()
        revealSidebarIfNeeded()
        openPaperTrailList()
    }

    func testLeftSwipeRevealsMirroredNoteActions() throws {
        let row = noteRow()
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        row.swipeLeft()

        XCTAssertTrue(swipeButton("Delete", identifier: "note-swipe-delete-note-receipt").waitForExistence(timeout: 5))
        XCTAssertTrue(swipeButton("Publish", identifier: "note-swipe-publish-note-receipt").waitForExistence(timeout: 5))
        XCTAssertTrue(swipeButton("More", identifier: "note-swipe-more-note-receipt").waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Coffee receipt"].exists, "Swipe should reveal actions without opening the note")
    }

    func testSwipeDeleteAsksForConfirmationAndCancelKeepsNote() throws {
        let row = noteRow()
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        row.swipeLeft()

        let delete = swipeButton("Delete", identifier: "note-swipe-delete-note-receipt")
        XCTAssertTrue(delete.waitForExistence(timeout: 5))
        delete.tap()

        XCTAssertTrue(app.alerts["Delete this note?"].waitForExistence(timeout: 5) || app.buttons["Delete Note"].waitForExistence(timeout: 2))
        let cancel = app.alerts.buttons["Cancel"].exists ? app.alerts.buttons["Cancel"] : app.buttons["Cancel"]
        XCTAssertTrue(cancel.waitForExistence(timeout: 5))
        cancel.tap()
        XCTAssertTrue(app.staticTexts["Coffee receipt"].waitForExistence(timeout: 5), "Cancel should leave the note in the list")
    }

    func testSwipeMoreExposesRemainingNoteActions() throws {
        let row = noteRow()
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        row.swipeLeft()

        let more = swipeButton("More", identifier: "note-swipe-more-note-receipt")
        XCTAssertTrue(more.waitForExistence(timeout: 5))
        more.tap()

        XCTAssertTrue(app.buttons["Copy Markdown"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Share"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Print"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Attach Photo or Video"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Attach File"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Move to Work"].waitForExistence(timeout: 5) || app.buttons["Move to Blog"].waitForExistence(timeout: 2))
        XCTAssertTrue(app.buttons["Publish"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Delete Note"].waitForExistence(timeout: 5))
    }

    func testSwipePublishTogglesNoteWithoutOpeningEditor() throws {
        let row = noteRow()
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        row.swipeLeft()

        let publish = swipeButton("Publish", identifier: "note-swipe-publish-note-receipt")
        XCTAssertTrue(publish.waitForExistence(timeout: 5))
        publish.tap()

        XCTAssertTrue(element("notes-list").waitForExistence(timeout: 5))
        XCTAssertFalse(element("note-editor").exists, "Publishing from the list should stay on the notes list")
        row.swipeLeft()
        XCTAssertTrue(swipeButton("Unpublish", identifier: "note-swipe-publish-note-receipt").waitForExistence(timeout: 5))
    }

    private func openPaperTrailList() {
        let paperTrail = element("collection-paper-trail")
        XCTAssertTrue(paperTrail.waitForExistence(timeout: 5))
        paperTrail.tap()
        if app.buttons["Hide Sidebar"].firstMatch.exists {
            app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.78, dy: 0.55)).tap()
        }
        XCTAssertTrue(element("notes-list").waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Coffee receipt"].waitForExistence(timeout: 5))
    }

    private func noteRow() -> XCUIElement {
        let cells = app.cells.containing(.staticText, identifier: "Coffee receipt")
        if cells.firstMatch.exists { return cells.firstMatch }
        let identified = app.descendants(matching: .any).matching(identifier: "note-note-receipt")
        for index in 0..<identified.count {
            let candidate = identified.element(boundBy: index)
            if candidate.isHittable { return candidate }
        }
        if identified.firstMatch.exists { return identified.firstMatch }
        return app.staticTexts["Coffee receipt"].firstMatch
    }

    private func swipeButton(_ title: String, identifier: String) -> XCUIElement {
        let identified = app.descendants(matching: .any).matching(identifier: identifier)
        if identified.firstMatch.exists { return identified.firstMatch }
        return app.buttons[title].firstMatch
    }

    private func revealSidebarIfNeeded() {
        if element("collection-paper-trail").waitForExistence(timeout: 2) {
            return
        }
        let showSidebar = app.buttons["Show Sidebar"]
        if showSidebar.waitForExistence(timeout: 3) {
            showSidebar.tap()
        }
    }

    private func element(_ identifier: String) -> XCUIElement {
        app.descendants(matching: .any)[identifier]
    }
}
