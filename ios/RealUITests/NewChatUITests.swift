// New chat, tapped as a person would, in the demo world: + in a folded project, the message, Start; the folder and the
// account picked for one chat; what was written is not lost; a worktree removed meanwhile.
import XCTest

@MainActor
final class NewChatUITests: XCTestCase {
  override func setUp() async throws { continueAfterFailure = false }

  private func launch(_ extra: [String]) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["-RealFixtures", "YES", "-RealProactive", "none"] + extra
    app.launch()
    for name in ["Skip", "Close the List"] where app.buttons[name].waitForExistence(timeout: 1) { app.buttons[name].tap() }
    return app
  }

  private func message(_ app: XCUIApplication) -> XCUIElement { app.textViews["new-chat-message"] }
  private func folder(_ app: XCUIApplication) -> XCUIElement { app.buttons["new-chat-folder"] }
  private func agent(_ app: XCUIApplication) -> XCUIElement { app.buttons["new-chat-agent"] }
  /// The buttons stand over the keyboard, also after a list was open.
  private func start(_ app: XCUIApplication) {
    let start = app.buttons["Start"]
    if app.keyboards.firstMatch.waitForExistence(timeout: 5) {
      XCTAssertLessThanOrEqual(start.frame.maxY, app.keyboards.firstMatch.frame.minY + 1, "Start is not behind the keyboard")
    }
    start.tap()
  }
  private func row(_ app: XCUIApplication, _ words: String) -> XCUIElement {
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", words)).firstMatch
  }

  func testPlusInAFoldedProjectWritesAndStarts() {
    let app = launch(["-RealRoute", "space:northwind", "-collapsedProjects", "northwind/atlas\nnorthwind/billing\nnorthwind/general"])
    let plus = app.buttons["new-chat-in-atlas"]
    XCTAssertTrue(plus.waitForExistence(timeout: 10))
    XCTAssertGreaterThanOrEqual(plus.frame.width, 44)
    XCTAssertGreaterThanOrEqual(plus.frame.height, 44)
    XCTAssertTrue(app.buttons["new-chat-in-General"].exists, "General has one too")
    plus.tap()
    XCTAssertTrue(message(app).waitForExistence(timeout: 5))
    XCTAssertEqual(app.buttons["new-chat-place"].value as? String, "atlas, Northwind")
    XCTAssertEqual(folder(app).value as? String, "atlas-main, Main copy · main")
    XCTAssertEqual(agent(app).value as? String, "Claude Code, dev@northwind.example")
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "the message can be typed at once")
    for part in ["Make sign-in ", "remember ", "the last account"] { app.typeText(part) }
    start(app)
    XCTAssertTrue(message(app).waitForNonExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "make-sign-in")).firstMatch.waitForExistence(timeout: 5), "its chat opens")
    app.navigationBars.buttons.firstMatch.tap()
    XCTAssertEqual((app.buttons["atlas"].value as? String)?.contains("Collapsed"), true, "+ does not open the project")
  }

  func testAWorktreeIsForOneChatAndAFolderIsRemembered() {
    let app = launch(["-RealRoute", "space:northwind"])
    let plus = app.buttons["new-chat-in-atlas"]
    XCTAssertTrue(plus.waitForExistence(timeout: 10))
    func open() {
      app.swipeDown()
      if !plus.isHittable { app.swipeUp() }
      plus.tap()
      XCTAssertTrue(folder(app).waitForExistence(timeout: 5))
    }
    func start() {
      self.start(app)
      XCTAssertTrue(folder(app).waitForNonExistence(timeout: 5))
      app.navigationBars.buttons.firstMatch.tap()
      XCTAssertTrue(plus.waitForExistence(timeout: 5))
    }
    open()
    folder(app).tap()
    XCTAssertTrue(row(app, "Main copy").waitForExistence(timeout: 5))
    XCTAssertTrue(row(app, "Main copy").isSelected)
    row(app, "atlas-streaming").tap()
    XCTAssertTrue(folder(app).waitForExistence(timeout: 5))
    XCTAssertEqual(folder(app).value as? String, "atlas-streaming, fix/stream-flush")
    start()
    open()
    XCTAssertEqual(folder(app).value as? String, "atlas-main, Main copy · main", "the worktree was for that chat")
    folder(app).tap()
    XCTAssertTrue(row(app, "Space folder").waitForExistence(timeout: 5))
    row(app, "Space folder").tap()
    XCTAssertTrue(folder(app).waitForExistence(timeout: 5))
    start()
    open()
    XCTAssertEqual(folder(app).value as? String, "Space folder, Northwind")
    // back to the usual one for the other tests
    folder(app).tap()
    row(app, "Main copy").tap()
    XCTAssertTrue(folder(app).waitForExistence(timeout: 5))
    start()
  }

  func testAnotherAccountAndPlace() {
    let app = launch(["-RealNewChat", "northwind", "-RealNewChatProject", "atlas"])
    XCTAssertTrue(agent(app).waitForExistence(timeout: 10))
    agent(app).tap()
    XCTAssertTrue(row(app, "dev@personal.example").waitForExistence(timeout: 5))
    row(app, "dev@personal.example").tap()
    XCTAssertTrue(agent(app).waitForExistence(timeout: 5))
    XCTAssertEqual(agent(app).value as? String, "Claude Code, dev@personal.example")
    agent(app).tap()
    XCTAssertTrue(row(app, "fabrikam").waitForExistence(timeout: 5))
    row(app, "fabrikam").tap()
    let notice = app.descendants(matching: .any)["new-chat-notice"].firstMatch
    XCTAssertTrue(notice.waitForExistence(timeout: 5))
    XCTAssertTrue(notice.label.contains("isn’t signed in"), notice.label)
    app.buttons["new-chat-place"].tap()
    let search = app.searchFields.firstMatch
    XCTAssertTrue(search.waitForExistence(timeout: 5))
    search.tap()
    app.typeText("dotf")
    row(app, "dotfiles").tap()
    XCTAssertTrue(app.buttons["new-chat-place"].waitForExistence(timeout: 5))
    XCTAssertEqual(app.buttons["new-chat-place"].value as? String, "dotfiles, Personal")
    XCTAssertFalse(notice.exists, "another Space, its own account")
  }

  func testWhatIsWrittenIsNotLostBySwipingAway() {
    let app = launch(["-RealNewChat", "northwind", "-RealNewChatProject", "atlas"])
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
    app.typeText("Measure the cold start")
    func swipe() {
      let bar = app.navigationBars.element(boundBy: app.navigationBars.count - 1)
      let from = bar.coordinate(withNormalizedOffset: .init(dx: 0.25, dy: 0.5))
      from.press(forDuration: 0.05, thenDragTo: from.withOffset(.init(dx: 0, dy: 500)))
    }
    swipe()
    XCTAssertTrue(app.buttons["Discard"].waitForExistence(timeout: 5), "a swipe down asks")
    if app.buttons["Keep Writing"].exists { app.buttons["Keep Writing"].tap() } else { app.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.4)).tap() }
    XCTAssertTrue(app.buttons["Discard"].waitForNonExistence(timeout: 5))
    XCTAssertEqual(message(app).value as? String, "Measure the cold start")
    app.buttons["Cancel"].firstMatch.tap()
    XCTAssertTrue(app.buttons["Discard"].waitForExistence(timeout: 5))
    app.buttons["Discard"].tap()
    XCTAssertTrue(message(app).waitForNonExistence(timeout: 5))
  }

  func testAWorktreeRemovedOnTheMac() {
    let app = launch(["-RealNewChat", "northwind", "-RealNewChatProject", "atlas", "-RealGone", "YES"])
    XCTAssertTrue(folder(app).waitForExistence(timeout: 10))
    folder(app).tap()
    XCTAssertTrue(row(app, "atlas-streaming").waitForExistence(timeout: 5))
    row(app, "atlas-streaming").tap()
    XCTAssertTrue(app.buttons["Start"].waitForExistence(timeout: 5))
    start(app)
    let notice = app.descendants(matching: .any)["new-chat-notice"].firstMatch
    XCTAssertTrue(notice.waitForExistence(timeout: 5))
    XCTAssertEqual(folder(app).value as? String, "atlas-main, Main copy · main")
    XCTAssertTrue(notice.label.contains("atlas-streaming isn’t there"), notice.label)
  }
}
