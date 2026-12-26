import XCTest

final class NotesNavigationUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-UITesting"]
        app.launch()
        revealSidebarIfNeeded()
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

    private func dismissSidebarOverlayIfNeeded() {
        guard app.buttons["Hide Sidebar"].firstMatch.exists else { return }
        app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.78, dy: 0.55)).tap()
    }

    private func waitForEditor() -> Bool {
        element("note-editor").waitForExistence(timeout: 5)
            || app.textFields.element(boundBy: 0).waitForExistence(timeout: 2)
            || app.navigationBars["Untitled"].waitForExistence(timeout: 1)
    }

    private func tapHittableNewNote() {
        let buttons = app.buttons.matching(identifier: "new-note")
        XCTAssertTrue(buttons.firstMatch.waitForExistence(timeout: 5), "Notes list should offer New Note")
        for index in 0..<buttons.count {
            let button = buttons.element(boundBy: index)
            if button.isHittable {
                button.tap()
                return
            }
        }
        XCTFail("No hittable New Note button")
    }

    func testTappingCollectionPushesNotesListAndNotePushesEditor() throws {
        let paperTrail = element("collection-paper-trail")
        XCTAssertTrue(paperTrail.waitForExistence(timeout: 5), "Paper Trail collection should be visible")

        let startsCompact = !element("notes-list").exists
        if startsCompact {
            XCTAssertFalse(app.staticTexts["Coffee receipt"].exists, "Compact layout should start on the collections list")
        }

        paperTrail.tap()
        XCTAssertTrue(element("notes-list").waitForExistence(timeout: 5), "Tapping a collection should show the notes list")
        if startsCompact {
            XCTAssertTrue(app.navigationBars["Paper Trail"].waitForExistence(timeout: 5))
        } else {
            dismissSidebarOverlayIfNeeded()
        }
        XCTAssertTrue(app.staticTexts["Coffee receipt"].waitForExistence(timeout: 5))

        app.staticTexts["Coffee receipt"].tap()
        XCTAssertTrue(waitForEditor(), "Tapping a note should show the editor")
        XCTAssertTrue(app.textFields.element(boundBy: 0).waitForExistence(timeout: 5))
        XCTAssertEqual(app.textFields.element(boundBy: 0).value as? String, "Coffee receipt")

        if startsCompact {
            app.buttons["BackButton"].tap()
            XCTAssertTrue(element("notes-list").waitForExistence(timeout: 5), "Back from the editor should return to the notes list")
            app.buttons["BackButton"].tap()
            XCTAssertTrue(element("collection-paper-trail").waitForExistence(timeout: 5), "Back from the notes list should return to collections")
        } else {
            XCTAssertTrue(element("notes-list").exists, "iPad should keep the notes list visible beside the editor")
        }
    }

    func testTappingAllNotesAndTagFilterPushesNotesList() throws {
        let allNotes = element("collection-all")
        XCTAssertTrue(allNotes.waitForExistence(timeout: 5))

        let startsCompact = !element("notes-list").exists
        allNotes.tap()
        XCTAssertTrue(element("notes-list").waitForExistence(timeout: 5), "Tapping All notes should show the notes list")
        if startsCompact {
            XCTAssertTrue(app.navigationBars["All notes"].waitForExistence(timeout: 5))
        } else {
            dismissSidebarOverlayIfNeeded()
        }
        XCTAssertTrue(app.staticTexts["Coffee receipt"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Standup notes"].waitForExistence(timeout: 5))

        if startsCompact {
            app.buttons["BackButton"].tap()
        } else {
            revealSidebarIfNeeded()
        }
        XCTAssertTrue(element("tag-receipt").waitForExistence(timeout: 5))
        element("tag-receipt").tap()
        if !startsCompact {
            dismissSidebarOverlayIfNeeded()
        }
        XCTAssertTrue(element("notes-list").waitForExistence(timeout: 5), "Tapping a tag should show the notes list")
        XCTAssertTrue(app.staticTexts["Coffee receipt"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.staticTexts["Standup notes"].exists)
    }

    func testCreatingNoteFromNotesListOpensEditor() throws {
        let paperTrail = element("collection-paper-trail")
        XCTAssertTrue(paperTrail.waitForExistence(timeout: 5))
        paperTrail.tap()
        dismissSidebarOverlayIfNeeded()

        XCTAssertTrue(element("notes-list").waitForExistence(timeout: 5))
        tapHittableNewNote()

        XCTAssertTrue(waitForEditor(), "Creating a note should open the editor")
        XCTAssertTrue(app.textFields["Title"].waitForExistence(timeout: 5) || app.textFields.element(boundBy: 0).waitForExistence(timeout: 5))
    }

    private func element(_ identifier: String) -> XCUIElement {
        app.descendants(matching: .any)[identifier]
    }
}
