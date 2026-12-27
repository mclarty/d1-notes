import XCTest

final class PullToRefreshUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-UITesting"]
        app.launch()
        revealSidebarIfNeeded()
    }

    func testCollectionsPullToRefreshKeepsDrilldownWorking() throws {
        let sidebar = element("collections-sidebar")
        XCTAssertTrue(sidebar.waitForExistence(timeout: 5))
        sidebar.swipeDown()

        let paperTrail = element("collection-paper-trail")
        XCTAssertTrue(paperTrail.waitForExistence(timeout: 5), "Collections should remain after pull-to-refresh")
        paperTrail.tap()
        dismissSidebarOverlayIfNeeded()

        XCTAssertTrue(element("notes-list").waitForExistence(timeout: 5), "Compact drilldown should still open the notes list")
        XCTAssertTrue(app.staticTexts["Coffee receipt"].waitForExistence(timeout: 5))

        if app.buttons["BackButton"].exists {
            app.buttons["BackButton"].tap()
            XCTAssertTrue(element("collection-paper-trail").waitForExistence(timeout: 5), "Back should still return to collections")
        }
    }

    func testNotesPullToRefreshPreservesTagFilterAndSwipeActions() throws {
        XCTAssertTrue(element("tag-receipt").waitForExistence(timeout: 5))
        element("tag-receipt").tap()
        dismissSidebarOverlayIfNeeded()

        XCTAssertTrue(element("notes-list").waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Coffee receipt"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.staticTexts["Standup notes"].exists)

        element("notes-list").swipeDown()

        XCTAssertTrue(app.staticTexts["Coffee receipt"].waitForExistence(timeout: 5), "Refresh should keep the tagged note visible")
        XCTAssertFalse(app.staticTexts["Standup notes"].exists, "Refresh should preserve the active tag filter")

        let row = noteRow()
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        row.swipeLeft()
        XCTAssertTrue(swipeButton("Delete", identifier: "note-swipe-delete-note-receipt").waitForExistence(timeout: 5))
        XCTAssertTrue(swipeButton("Publish", identifier: "note-swipe-publish-note-receipt").waitForExistence(timeout: 5))
        XCTAssertTrue(swipeButton("More", identifier: "note-swipe-more-note-receipt").waitForExistence(timeout: 5))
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

    private func dismissSidebarOverlayIfNeeded() {
        guard app.buttons["Hide Sidebar"].firstMatch.exists else { return }
        app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.78, dy: 0.55)).tap()
    }

    private func element(_ identifier: String) -> XCUIElement {
        app.descendants(matching: .any)[identifier]
    }
}
