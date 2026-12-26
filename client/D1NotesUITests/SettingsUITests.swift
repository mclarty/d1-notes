import XCTest

final class SettingsUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-UITesting"]
        app.launch()
        revealSidebarIfNeeded()
    }

    func testSettingsCollectionsUseDrillDownEditor() throws {
        openSettings()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 5))
        scrollTo("settings-collection-blog")
        XCTAssertTrue(element("settings-collection-blog").waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Blog"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Public writing."].waitForExistence(timeout: 5))
        XCTAssertFalse(app.textFields["blog"].exists, "Collection slug should not be dumped inline on the Settings list")

        element("settings-collection-blog").tap()
        XCTAssertTrue(element("edit-collection").waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Name"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Slug"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Description"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.textFields["collection-name"].waitForExistence(timeout: 5) || app.textFields["Required"].waitForExistence(timeout: 2) || app.textFields["Blog"].waitForExistence(timeout: 2))
        XCTAssertTrue(app.switches["Public subdomain"].waitForExistence(timeout: 5) || app.switches["collection-public"].waitForExistence(timeout: 2))
        XCTAssertTrue(app.buttons["Save"].waitForExistence(timeout: 5) || app.buttons["collection-save"].waitForExistence(timeout: 2))
    }

    func testNewCollectionScreenHasLabeledFields() throws {
        openSettings()
        scrollTo("settings-new-collection")
        XCTAssertTrue(element("settings-new-collection").waitForExistence(timeout: 5))
        element("settings-new-collection").tap()
        XCTAssertTrue(element("new-collection").waitForExistence(timeout: 5) || app.navigationBars["New Collection"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Name"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.textFields["new-collection-name"].waitForExistence(timeout: 5) || app.textFields["Required"].waitForExistence(timeout: 2))
    }

    func testPasskeysUseMenuInsteadOfInlineRenameDelete() throws {
        openSettings()
        scrollTo("settings-passkeys")
        XCTAssertTrue(element("settings-passkeys").waitForExistence(timeout: 5))
        element("settings-passkeys").tap()
        XCTAssertTrue(element("passkeys-settings").waitForExistence(timeout: 5) || app.navigationBars["Passkeys"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Nick's iPhone"].waitForExistence(timeout: 5))
        XCTAssertTrue(element("passkey-menu-passkey-iphone").waitForExistence(timeout: 5) || app.buttons["Passkey actions"].waitForExistence(timeout: 2))
        XCTAssertFalse(app.buttons["Rename"].exists && app.buttons["Delete"].exists && app.buttons["Rename"].isHittable && app.buttons["Delete"].isHittable)
        XCTAssertTrue(element("add-passkey").waitForExistence(timeout: 5) || app.buttons["Add Passkey on This Device"].waitForExistence(timeout: 2))
    }

    func testAPITokensShowRevokeForActiveTokensAndBadgeForRevoked() throws {
        openSettings()
        scrollTo("settings-api-tokens")
        XCTAssertTrue(element("settings-api-tokens").waitForExistence(timeout: 5))
        element("settings-api-tokens").tap()
        XCTAssertTrue(element("api-tokens-settings").waitForExistence(timeout: 5) || app.navigationBars["API Tokens"].waitForExistence(timeout: 5))

        XCTAssertTrue(app.staticTexts["Grok CIA Bookkeeper"].waitForExistence(timeout: 5))
        XCTAssertTrue(revokeButton(for: "Grok CIA Bookkeeper").waitForExistence(timeout: 5))

        XCTAssertTrue(app.staticTexts["Grok Paper Trail"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Revoked"].waitForExistence(timeout: 5) || app.staticTexts["Revoked Grok Paper Trail"].waitForExistence(timeout: 2))
        XCTAssertFalse(revokeButton(for: "Grok Paper Trail").exists, "A revoked token should not offer Revoke")

        XCTAssertTrue(app.staticTexts["Notes reader"].waitForExistence(timeout: 5))
        XCTAssertTrue(revokeButton(for: "Notes reader").waitForExistence(timeout: 5))

        XCTAssertFalse(app.textFields["Token name"].exists, "Token creation should live in a sheet, not inline above the list")
        element("new-token").tap()
        XCTAssertTrue(app.navigationBars["New Token"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Name"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.textFields["token-name"].waitForExistence(timeout: 5) || app.textFields["Required"].waitForExistence(timeout: 2))
        XCTAssertTrue(app.switches["Read"].waitForExistence(timeout: 5) || app.switches["token-scope-read"].waitForExistence(timeout: 2))
        XCTAssertTrue(app.buttons["Create"].waitForExistence(timeout: 5) || app.buttons["create-token"].waitForExistence(timeout: 2))
    }

    func testRevokingActiveTokenShowsConfirmation() throws {
        openSettings()
        scrollTo("settings-api-tokens")
        XCTAssertTrue(element("settings-api-tokens").waitForExistence(timeout: 5))
        element("settings-api-tokens").tap()
        XCTAssertTrue(revokeButton(for: "Notes reader").waitForExistence(timeout: 5))
        revokeButton(for: "Notes reader").tap()
        XCTAssertTrue(app.buttons["Revoke Token"].waitForExistence(timeout: 5))
        let cancel = app.alerts.buttons["Cancel"].exists ? app.alerts.buttons["Cancel"] : app.buttons["Cancel"]
        XCTAssertTrue(cancel.waitForExistence(timeout: 5))
        cancel.tap()
        XCTAssertTrue(revokeButton(for: "Notes reader").waitForExistence(timeout: 5))
    }

    private func openSettings() {
        let settings = element("settings-button")
        if settings.waitForExistence(timeout: 3), settings.isHittable {
            settings.tap()
        } else if app.buttons["Settings"].waitForExistence(timeout: 3) {
            app.buttons["Settings"].tap()
        } else {
            XCTFail("Settings button should be visible")
        }
        XCTAssertTrue(element("settings-root").waitForExistence(timeout: 5) || app.navigationBars["Settings"].waitForExistence(timeout: 5))
    }

    private func scrollTo(_ identifier: String, attempts: Int = 8) {
        let target = element(identifier)
        if target.waitForExistence(timeout: 1), target.isHittable { return }
        let scroller = app.collectionViews.firstMatch.exists ? app.collectionViews.firstMatch : app.tables.firstMatch
        for _ in 0..<attempts {
            if target.exists && target.isHittable { return }
            if scroller.exists {
                scroller.swipeUp()
            } else {
                app.swipeUp()
            }
        }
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

    private func revokeButton(for tokenName: String) -> XCUIElement {
        let labeled = app.buttons["Revoke \(tokenName)"]
        if labeled.exists { return labeled }
        return app.buttons.matching(NSPredicate(format: "label == %@ OR identifier == %@", "Revoke \(tokenName)", "revoke-token-\(tokenName)")).firstMatch
    }

    private func element(_ identifier: String) -> XCUIElement {
        app.descendants(matching: .any)[identifier]
    }
}
