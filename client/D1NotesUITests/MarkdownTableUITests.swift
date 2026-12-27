import XCTest

final class MarkdownTableUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-UITesting"]
        app.launch()
        revealSidebarIfNeeded()
    }

    func testNoteWithMarkdownTableRendersVisuallyAndSavesEdits() throws {
        openTableDemo()
        assertLiveEditorWithoutModeTabs()

        let table = element("markdown-table")
        XCTAssertTrue(table.waitForExistence(timeout: 5), "Markdown table should render as a native table")
        XCTAssertTrue(app.staticTexts["Item"].waitForExistence(timeout: 5) || app.staticTexts["Latte"].waitForExistence(timeout: 2))
        XCTAssertTrue(app.staticTexts["Latte"].waitForExistence(timeout: 5), "Rendered table should show cell text instead of raw pipes")

        table.tap()
        let body = editor()
        XCTAssertTrue(body.waitForExistence(timeout: 5))
        XCTAssertTrue((body.value as? String)?.contains("| Item | Qty | Price |") ?? false)
        XCTAssertTrue((body.value as? String)?.contains("| **Latte** | 2 | $4.50 |") ?? false)

        // Tap the end of the note so the inserted sentence cannot rewrite GFM rows.
        body.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.95)).tap()
        body.typeText(" Table note.")
        RunLoop.current.run(until: Date().addingTimeInterval(1.4))
        XCTAssertTrue((editor().value as? String)?.contains("Table note.") ?? false)
        XCTAssertTrue((editor().value as? String)?.contains("| **Latte** | 2 | $4.50 |") ?? false)
        XCTAssertTrue(element("markdown-table").waitForExistence(timeout: 5))

        if app.buttons["BackButton"].exists {
            app.buttons["BackButton"].tap()
            XCTAssertTrue(app.staticTexts["Table demo"].waitForExistence(timeout: 5))
            app.staticTexts["Table demo"].tap()
            XCTAssertTrue(waitForEditor())
            assertLiveEditorWithoutModeTabs()
            XCTAssertTrue(element("markdown-table").waitForExistence(timeout: 5))
            XCTAssertTrue((editor().value as? String)?.contains("Table note.") ?? false)
            XCTAssertTrue((editor().value as? String)?.contains("| Cookie | 1 | $2.00 |") ?? false)
        } else {
            XCTAssertTrue(element("markdown-table").waitForExistence(timeout: 5) || ((editor().value as? String)?.contains("Table note.") ?? false))
        }
    }

    private func openTableDemo() {
        let work = element("collection-work")
        XCTAssertTrue(work.waitForExistence(timeout: 5))
        work.tap()
        if element("notes-list").exists {
            dismissSidebarOverlayIfNeeded()
        }
        XCTAssertTrue(element("notes-list").waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Table demo"].waitForExistence(timeout: 5))
        app.staticTexts["Table demo"].tap()
        XCTAssertTrue(waitForEditor(), "Tapping the table note should show the editor")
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
        if element("collection-work").waitForExistence(timeout: 2) || element("collection-paper-trail").waitForExistence(timeout: 1) {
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

    private func element(_ identifier: String) -> XCUIElement {
        app.descendants(matching: .any)[identifier]
    }
}
