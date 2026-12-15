// The proactive layer, tapped as a person would, in the demo world: the orb and its sheet, a moment's card in its chat
// (which never resizes the terminal under it), the answers, a tapped notification, a Mac without the layer or away.
import XCTest

@MainActor
final class ProactiveUITests: XCTestCase {
  override func setUp() async throws { continueAfterFailure = false }

  private func launch(_ extra: [String] = []) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["-RealFixtures", "YES"] + (extra.contains("-RealProactive") ? [] : ["-RealProactive", "on"]) + extra
    app.launch()
    for name in ["Skip", "Close the List"] where app.buttons[name].waitForExistence(timeout: 1) { app.buttons[name].tap() }
    return app
  }

  private func card(_ app: XCUIApplication) -> XCUIElement { app.descendants(matching: .any)["moment-card"].firstMatch }
  private func text(_ app: XCUIApplication, _ words: String) -> XCUIElement {
    app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
  }

  func testOrbOpensTheSheetAndALevelDropsWhatItDoesNotAllow() {
    let app = launch()
    let orb = app.buttons["orb"]
    XCTAssertTrue(orb.waitForExistence(timeout: 10))
    XCTAssertEqual(orb.value as? String, "4 moments for you")
    orb.tap()
    let slider = app.sliders.firstMatch
    XCTAssertTrue(slider.waitForExistence(timeout: 5))
    XCTAssertEqual(slider.value as? String, "High")
    slider.adjust(toNormalizedSliderPosition: 0.34)
    XCTAssertEqual(slider.value as? String, "Light")
    XCTAssertTrue(text(app, "2 moments for you").waitForExistence(timeout: 3), "an idea and a next step do not belong to Light")
  }

  func testAMomentOpensItsChatAndYesSends() {
    let app = launch()
    app.buttons["orb"].tap()
    let row = app.buttons["moment-mo1"]
    XCTAssertTrue(row.waitForExistence(timeout: 5))
    row.tap()
    XCTAssertTrue(card(app).waitForExistence(timeout: 5))
    app.buttons["moment-yes"].tap()
    XCTAssertTrue(card(app).waitForNonExistence(timeout: 5))
    XCTAssertTrue(app.descendants(matching: .any)["moment-rate"].firstMatch.waitForExistence(timeout: 5), "a Yes asks how useful it was")
  }

  func testEditFirstOnlyTypes() {
    let app = launch(["-RealOpen", "a12", "-chatMode", "chat"])
    XCTAssertTrue(card(app).waitForExistence(timeout: 10))
    app.buttons["moment-edit"].tap()
    let field = app.textViews.matching(NSPredicate(format: "value CONTAINS %@", "Make the currency formatter")).firstMatch
    let line = app.textFields.matching(NSPredicate(format: "value CONTAINS %@", "Make the currency formatter")).firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 5) || line.exists, "the message is in the field, not sent")
  }

  func testTheCardDoesNotResizeTheTerminal() {
    let app = launch(["-RealOpen", "a3", "-chatMode", "terminal"])
    let terminal = app.descendants(matching: .any)["terminal"].firstMatch
    XCTAssertTrue(terminal.waitForExistence(timeout: 10))
    XCTAssertTrue(card(app).waitForExistence(timeout: 5))
    let size = terminal.frame
    app.buttons["Fold"].firstMatch.tap()
    let pill = app.buttons["moment-pill"]
    XCTAssertTrue(pill.waitForExistence(timeout: 3))
    XCTAssertEqual(terminal.frame, size, "folded")
    pill.tap()
    XCTAssertTrue(card(app).waitForExistence(timeout: 3))
    app.buttons["moment-later"].tap()
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "In 1 Hour")).firstMatch.tap()
    XCTAssertTrue(card(app).waitForNonExistence(timeout: 5))
    XCTAssertEqual(terminal.frame, size, "gone")
  }

  func testANotificationOpensItsChatAndAnIdeaTheSheet() {
    let app = launch(["-RealPush", "a12", "-chatMode", "chat"])
    XCTAssertTrue(card(app).waitForExistence(timeout: 10))
    XCTAssertTrue(text(app, "Finish the CI-only currency test fix").exists)
    app.terminate()
    let again = launch(["-RealPush", "idea"])
    XCTAssertTrue(again.buttons["moment-mo4"].waitForExistence(timeout: 10))
  }

  func testAMacWithoutTheLayerShowsNothingAndOneAwayTakesNoAnswer() {
    let none = launch(["-RealProactive", "none", "-RealOpen", "a12", "-chatMode", "chat"])
    XCTAssertTrue(text(none, "I can reproduce it").waitForExistence(timeout: 10))
    XCTAssertFalse(card(none).exists)
    none.terminate()
    let home = launch(["-RealProactive", "none"])
    XCTAssertTrue(text(home, "Needs you").waitForExistence(timeout: 10))
    XCTAssertFalse(home.buttons["orb"].exists)
    home.terminate()
    let away = launch(["-RealProactive", "away", "-RealOpen", "a12", "-chatMode", "chat"])
    XCTAssertTrue(card(away).waitForExistence(timeout: 10))
    XCTAssertFalse(away.buttons["moment-yes"].isEnabled)
    XCTAssertTrue(text(away, "is offline. Answer when it is back.").exists)
  }
}
