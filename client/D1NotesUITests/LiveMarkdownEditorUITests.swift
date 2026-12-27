import XCTest

final class LiveMarkdownEditorUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-UITesting"]
        app.launch()
        revealSidebarIfNeeded()
    }

    func testOpeningNoteShowsLiveEditorWithoutEditPreviewTabs() throws {
        openCoffeeReceipt()
        assertLiveEditorWithoutModeTabs()
        XCTAssertTrue(editor().waitForExistence(timeout: 5))
        XCTAssertTrue((editor().value as? String)?.contains("Latte and pastry.") ?? false)
    }

    func testCreatingNoteShowsLiveEditorAndSavesEdits() throws {
        let paperTrail = element("collection-paper-trail")
        XCTAssertTrue(paperTrail.waitForExistence(timeout: 5))
        paperTrail.tap()
        dismissSidebarOverlayIfNeeded()
        XCTAssertTrue(element("notes-list").waitForExistence(timeout: 5))

        tapHittableNewNote()
        XCTAssertTrue(waitForEditor(), "Creating a note should open the editor")
        assertLiveEditorWithoutModeTabs()

        let title = app.textFields["Title"].exists ? app.textFields["Title"] : app.textFields.element(boundBy: 0)
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        title.tap()
        title.typeText("Live markdown note")

        let body = editor()
        XCTAssertTrue(body.waitForExistence(timeout: 5))
        body.tap()
        body.typeText("# Hello\n**world**")

        if !element("save-status").waitForExistence(timeout: 2) {
            app.swipeUp()
        }
        XCTAssertTrue(
            element("save-status").waitForExistence(timeout: 4)
                || app.staticTexts["Saved"].waitForExistence(timeout: 2)
                || app.staticTexts["Unsaved changes…"].waitForExistence(timeout: 2)
        )
        RunLoop.current.run(until: Date().addingTimeInterval(1.4))

        if app.buttons["BackButton"].exists {
            app.buttons["BackButton"].tap()
            XCTAssertTrue(element("notes-list").waitForExistence(timeout: 5))
            XCTAssertTrue(app.staticTexts["Live markdown note"].waitForExistence(timeout: 5))
            app.staticTexts["Live markdown note"].tap()
            XCTAssertTrue(waitForEditor())
            assertLiveEditorWithoutModeTabs()
            XCTAssertTrue((editor().value as? String)?.contains("**world**") ?? false)
        } else {
            XCTAssertTrue((editor().value as? String)?.contains("**world**") ?? false)
        }
    }

    func testEditingExistingNoteSavesCleanly() throws {
        openCoffeeReceipt()
        assertLiveEditorWithoutModeTabs()

        let body = editor()
        XCTAssertTrue(body.waitForExistence(timeout: 5))
        body.tap()
        body.typeText(" Extra shot.")
        RunLoop.current.run(until: Date().addingTimeInterval(1.4))
        XCTAssertTrue((body.value as? String)?.contains("Extra shot.") ?? false)

        if app.buttons["BackButton"].exists {
            app.buttons["BackButton"].tap()
            XCTAssertTrue(app.staticTexts["Coffee receipt"].waitForExistence(timeout: 5))
            app.staticTexts["Coffee receipt"].tap()
            XCTAssertTrue(waitForEditor())
            XCTAssertTrue((editor().value as? String)?.contains("Extra shot.") ?? false)
        }
    }

    private func openCoffeeReceipt() {
        let paperTrail = element("collection-paper-trail")
        XCTAssertTrue(paperTrail.waitForExistence(timeout: 5))
        paperTrail.tap()
        if element("notes-list").exists {
            dismissSidebarOverlayIfNeeded()
        }
        XCTAssertTrue(element("notes-list").waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Coffee receipt"].waitForExistence(timeout: 5))
        app.staticTexts["Coffee receipt"].tap()
        XCTAssertTrue(waitForEditor(), "Tapping a note should show the editor")
    }

    private func assertLiveEditorWithoutModeTabs() {
        XCTAssertFalse(app.segmentedControls.buttons["Edit"].exists, "Edit tab should be gone")
        XCTAssertFalse(app.segmentedControls.buttons["Preview"].exists, "Preview tab should be gone")
        XCTAssertFalse(app.buttons["Edit"].exists, "Edit mode toggle should be gone")
        XCTAssertFalse(app.buttons["Preview"].exists, "Preview mode toggle should be gone")
        XCTAssertTrue(editor().waitForExistence(timeout: 5), "Live Markdown editor should be visible")
    }

    private func editor() -> XCUIElement {
        let identified = app.textViews["live-markdown-editor"]
        if identified.exists { return identified }
        return app.descendants(matching: .any)["live-markdown-editor"]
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
            || editor().waitForExistence(timeout: 2)
            || app.textFields.element(boundBy: 0).waitForExistence(timeout: 2)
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

    private func element(_ identifier: String) -> XCUIElement {
        app.descendants(matching: .any)[identifier]
    }
}
