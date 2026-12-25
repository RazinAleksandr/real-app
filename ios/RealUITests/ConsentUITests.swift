// The question before anything goes to an AI service, tapped as a person would: with a scratch Mac (RealKit/scripts/
// e2e.mjs with E2E_CONSENT_SIMULATOR), and in the demo, which never asks but has the same text in About Real.
import XCTest

@MainActor
final class ConsentUITests: XCTestCase {
  override func setUp() async throws { continueAfterFailure = false }

  private func shot(_ name: String) {
    let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    (a.name, a.lifetime) = (name, .keepAlways)
    add(a)
  }

  private func field(_ app: XCUIApplication) -> XCUIElement {
    app.descendants(matching: .any).matching(NSPredicate(format: "elementType IN %@", [XCUIElement.ElementType.textField.rawValue, XCUIElement.ElementType.textView.rawValue])).firstMatch
  }

  func testAPairedChatAsksOnceBeforeTheFirstMessage() throws {
    let link = ProcessInfo.processInfo.environment["CONSENT_TEST_OFFER"]
    try XCTSkipIf(link == nil, "Run RealKit/scripts/e2e.mjs with E2E_CONSENT_SIMULATOR set.")
    let app = XCUIApplication()
    app.launchArguments = ["-RealPair", link!, "-aiConsentVersion", "0", "-chatMode", "chat"]
    app.launch()
    let board = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    if board.buttons["Allow"].waitForExistence(timeout: 10) { board.buttons["Allow"].tap() }
    for name in ["Skip", "Close the List"] where app.buttons[name].waitForExistence(timeout: 2) { app.buttons[name].tap() }

    // reading needs no permission
    app.staticTexts["e2e-term"].firstMatch.tap()
    let question = app.staticTexts["Send to AI Services?"]
    XCTAssertTrue(app.buttons["Send"].waitForExistence(timeout: 10))
    XCTAssertFalse(question.exists)

    let message = field(app)
    message.tap()
    message.typeText("CONSENT-UI")
    app.buttons["Send"].tap()
    XCTAssertTrue(question.waitForExistence(timeout: 5))
    shot("question")
    app.buttons["Not Now"].tap()
    XCTAssertTrue(question.waitForNonExistence(timeout: 5))
    XCTAssertEqual(field(app).value as? String, "CONSENT-UI", "the draft is kept")
    shot("not-now")

    // a photo asks before its picker
    app.buttons["Attach"].tap()
    app.buttons["Photos"].tap()
    XCTAssertTrue(question.waitForExistence(timeout: 5))
    app.buttons["Not Now"].tap()
    XCTAssertTrue(question.waitForNonExistence(timeout: 5))

    // the terminal shows; a key asks
    app.segmentedControls.buttons["Terminal"].tap()
    let key = app.buttons["Escape"]
    XCTAssertTrue(key.waitForExistence(timeout: 10))
    XCTAssertFalse(question.exists)
    shot("terminal")
    key.tap()
    XCTAssertTrue(question.waitForExistence(timeout: 5))
    app.buttons["Not Now"].tap()
    XCTAssertTrue(question.waitForNonExistence(timeout: 5))

    // typed straight into it: the first keys wait for the answer and go once
    app.descendants(matching: .any)["terminal"].firstMatch.tap()
    let q = app.keyboards.keys["q"]
    XCTAssertTrue(q.waitForExistence(timeout: 5))
    q.tap()
    XCTAssertTrue(question.waitForExistence(timeout: 5))
    app.buttons["Not Now"].tap()
    XCTAssertTrue(question.waitForNonExistence(timeout: 5))
    app.navigationBars.buttons.element(boundBy: 0).tap()
    app.staticTexts["e2e-term"].firstMatch.tap()

    // Allow: the message goes, once, and nothing asks again
    app.segmentedControls.buttons["Chat"].tap()
    XCTAssertTrue(app.buttons["Send"].waitForExistence(timeout: 10))
    field(app).tap()
    field(app).typeText("CONSENT-UI")
    app.buttons["Send"].tap()
    XCTAssertTrue(question.waitForExistence(timeout: 5))
    app.buttons["Allow"].tap()
    XCTAssertTrue(question.waitForNonExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["CONSENT-UI"].waitForExistence(timeout: 10), "sent")
    field(app).tap()
    field(app).typeText("AGAIN")
    app.buttons["Send"].tap()
    XCTAssertFalse(question.waitForExistence(timeout: 2))
    sleep(2)  // for the harness: what arrived is read after this
  }

  func testTheDemoNeverAsksAndAboutHasTheText() {
    let app = XCUIApplication()
    app.launchArguments = ["-RealFixtures", "YES", "-RealProactive", "none", "-aiConsentVersion", "0", "-RealOpen", "a12", "-chatMode", "chat"]
    app.launch()
    XCTAssertTrue(app.buttons["Send"].waitForExistence(timeout: 10))
    field(app).tap()
    field(app).typeText("Hello")
    app.buttons["Send"].tap()
    XCTAssertFalse(app.staticTexts["Send to AI Services?"].waitForExistence(timeout: 2))
    app.terminate()

    app.launchArguments = ["-RealFixtures", "YES", "-RealProactive", "none", "-aiConsentVersion", "0", "-RealRoute", "about"]
    app.launch()
    let row = app.descendants(matching: .any)["ai-services"].firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 10))
    shot("about")
    row.tap()
    let on = app.switches["Send to AI Services"].firstMatch
    XCTAssertTrue(on.waitForExistence(timeout: 5))
    XCTAssertEqual(on.value as? String, "0")
    shot("settings")
    let knob = on.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5))
    knob.tap()
    XCTAssertEqual(on.value as? String, "1")
    knob.tap()
    XCTAssertEqual(on.value as? String, "0", "revoked")
  }
}
