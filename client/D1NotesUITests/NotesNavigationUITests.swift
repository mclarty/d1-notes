import XCTest

final class NotesNavigationUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-UITesting"]
        app.launch()
    }

    func testTappingCollectionPushesNotesListAndNotePushesEditor() throws {
        let paperTrail = app.buttons["collection-paper-trail"]
        XCTAssertTrue(paperTrail.waitForExistence(timeout: 5), "Paper Trail collection should be visible")

        if app.otherElements["notes-list"].exists, app.otherElements["collections-sidebar"].exists {
            paperTrail.tap()
            XCTAssertTrue(app.staticTexts["Coffee receipt"].waitForExistence(timeout: 5))
        } else {
            XCTAssertFalse(app.staticTexts["Coffee receipt"].exists, "Compact layout should start on the collections list")
            paperTrail.tap()
            XCTAssertTrue(app.otherElements["notes-list"].waitForExistence(timeout: 5), "Tapping a collection should push the notes list")
            XCTAssertTrue(app.navigationBars["Paper Trail"].waitForExistence(timeout: 5))
            XCTAssertTrue(app.staticTexts["Coffee receipt"].waitForExistence(timeout: 5))
        }

        let receipt = app.buttons["note-note-receipt"].exists ? app.buttons["note-note-receipt"] : app.staticTexts["Coffee receipt"]
        receipt.tap()
        XCTAssertTrue(app.otherElements["note-editor"].waitForExistence(timeout: 5) || app.textFields["Title"].waitForExistence(timeout: 5), "Tapping a note should push the editor")
        XCTAssertTrue(app.textFields["Title"].waitForExistence(timeout: 5))
        XCTAssertEqual(app.textFields["Title"].value as? String, "Coffee receipt")

        if app.navigationBars.buttons["Paper Trail"].exists {
            app.navigationBars.buttons["Paper Trail"].tap()
            XCTAssertTrue(app.otherElements["notes-list"].waitForExistence(timeout: 5), "Back from the editor should return to the notes list")
            XCTAssertTrue(app.navigationBars.buttons["D1 Notes"].waitForExistence(timeout: 5))
            app.navigationBars.buttons["D1 Notes"].tap()
            XCTAssertTrue(app.buttons["collection-paper-trail"].waitForExistence(timeout: 5), "Back from the notes list should return to collections")
        }
    }

    func testTappingAllNotesAndTagFilterPushesNotesList() throws {
        let allNotes = app.buttons["collection-all"]
        XCTAssertTrue(allNotes.waitForExistence(timeout: 5))

        let startsOnCollections = !app.otherElements["notes-list"].exists || !app.otherElements["collections-sidebar"].exists
        allNotes.tap()
        if startsOnCollections {
            XCTAssertTrue(app.otherElements["notes-list"].waitForExistence(timeout: 5), "Tapping All notes should push the notes list")
            XCTAssertTrue(app.navigationBars["All notes"].waitForExistence(timeout: 5))
        }
        XCTAssertTrue(app.staticTexts["Coffee receipt"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Standup notes"].waitForExistence(timeout: 5))

        if startsOnCollections {
            app.navigationBars.buttons["D1 Notes"].tap()
            XCTAssertTrue(app.buttons["tag-receipt"].waitForExistence(timeout: 5))
            app.buttons["tag-receipt"].tap()
            XCTAssertTrue(app.otherElements["notes-list"].waitForExistence(timeout: 5), "Tapping a tag should push the notes list")
            XCTAssertTrue(app.staticTexts["Coffee receipt"].waitForExistence(timeout: 5))
            XCTAssertFalse(app.staticTexts["Standup notes"].exists)
        }
    }

    func testCreatingNoteFromNotesListOpensEditor() throws {
        let paperTrail = app.buttons["collection-paper-trail"]
        XCTAssertTrue(paperTrail.waitForExistence(timeout: 5))
        paperTrail.tap()

        let newNote = app.buttons["new-note"].firstMatch
        XCTAssertTrue(newNote.waitForExistence(timeout: 5), "Notes list should offer New Note")
        newNote.tap()

        XCTAssertTrue(app.textFields["Title"].waitForExistence(timeout: 5), "Creating a note should open the editor")
        XCTAssertTrue(app.otherElements["note-editor"].waitForExistence(timeout: 5) || app.navigationBars["Untitled"].waitForExistence(timeout: 5))
    }
}
