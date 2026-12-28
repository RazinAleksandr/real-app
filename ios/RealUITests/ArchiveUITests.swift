// Archived chats, tapped as a person would, in the demo world: the Archived row at the end of a Space, Unarchive from
// its list, from the chat itself and from Search. Northwind has two archived chats, Research and Personal none.
import XCTest

@MainActor
final class ArchiveUITests: XCTestCase {
  override func setUp() async throws { continueAfterFailure = false }

  private func launch(_ extra: [String]) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["-RealFixtures", "YES", "-RealProactive", "none", "-chatMode", "chat"] + extra
    app.launch()
    for name in ["Skip", "Close the List"] where app.buttons[name].waitForExistence(timeout: 1) { app.buttons[name].tap() }
    return app
  }

  private func archived(_ app: XCUIApplication) -> XCUIElement { app.buttons["archived"] }
  private func chat(_ app: XCUIApplication, _ name: String) -> XCUIElement {
    app.buttons.matching(NSPredicate(format: "label CONTAINS %@", name)).firstMatch
  }
  /// A list builds only the rows near the screen: scroll until this one is there, clear of the floating tab bar.
  private func scroll(_ app: XCUIApplication, to row: XCUIElement, up: Bool = false) {
    let edge = app.tabBars.firstMatch.frame.minY
    for _ in 0..<8 where !(row.exists && row.isHittable && row.frame.maxY < edge) {
      if up { app.swipeDown(velocity: .slow) } else { app.swipeUp(velocity: .slow) }
    }
    XCTAssertTrue(row.isHittable, "\(row) is on screen")
  }
  private func shot(_ name: String) {
    let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    (a.name, a.lifetime) = (name, .keepAlways)
    add(a)
  }

  func testTheArchivedRowOpensAndUnarchivePutsAChatBack() {
    let app = launch(["-RealRoute", "space:northwind"])
    XCTAssertTrue(chat(app, "atlas-passkeys").waitForExistence(timeout: 10))
    scroll(app, to: archived(app))
    XCTAssertEqual(archived(app).value as? String, "2 chats, Collapsed")
    XCTAssertFalse(chat(app, "docs-search-draft").exists, "folded at first")
    shot("space-folded")
    archived(app).tap()
    let spike = chat(app, "atlas-old-spike"), draft = chat(app, "docs-search-draft")
    scroll(app, to: draft)
    XCTAssertLessThan(spike.frame.minY, draft.frame.minY, "the newest first")
    XCTAssertTrue(draft.label.contains("docs"), "a row names its project")
    shot("space-open")

    draft.press(forDuration: 1.2)
    XCTAssertTrue(app.buttons["Unarchive"].waitForExistence(timeout: 5))
    shot("row-menu")
    app.buttons["Unarchive"].tap()
    XCTAssertTrue(app.buttons["Unarchive"].waitForNonExistence(timeout: 5))
    scroll(app, to: archived(app))
    XCTAssertEqual(archived(app).value as? String, "1 chat, Expanded")
    XCTAssertTrue(draft.waitForNonExistence(timeout: 5))
    // back in its project, which had no chats
    let find = app.searchFields["Find a project"]
    scroll(app, to: find, up: true)
    find.tap()
    find.typeText("docs")
    XCTAssertTrue(app.buttons["docs"].firstMatch.waitForExistence(timeout: 5))
    XCTAssertFalse(archived(app).exists, "finding a project shows projects only")
    app.buttons["docs"].firstMatch.tap()
    XCTAssertTrue(app.navigationBars["docs"].waitForExistence(timeout: 5))
    XCTAssertTrue(chat(app, "docs-search-draft").waitForExistence(timeout: 5))
    app.navigationBars.buttons.firstMatch.tap()
    XCTAssertTrue(app.navigationBars["Northwind"].waitForExistence(timeout: 5))
    let close = app.buttons.matching(NSPredicate(format: "label IN {'Cancel', 'close', 'Close'}")).firstMatch
    if close.waitForExistence(timeout: 2) { close.tap() }

    // the last one, from the chat itself: its menu has one of the two, and the row goes with it
    scroll(app, to: spike)
    spike.tap()
    let more = app.buttons["More"]
    XCTAssertTrue(more.waitForExistence(timeout: 5))
    more.tap()
    XCTAssertTrue(app.buttons["Unarchive"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["Archive"].exists)
    shot("chat-menu")
    app.buttons["Unarchive"].tap()
    XCTAssertTrue(app.buttons["Unarchive"].waitForNonExistence(timeout: 5))
    more.tap()
    XCTAssertTrue(app.buttons["Archive"].waitForExistence(timeout: 5), "it stays open, and can be archived again")
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.6)).tap()
    app.navigationBars.buttons.firstMatch.tap()
    XCTAssertTrue(app.navigationBars["Northwind"].waitForExistence(timeout: 5))
    for _ in 0..<4 { app.swipeUp() }
    XCTAssertFalse(archived(app).exists, "nothing is archived: no row")
  }

  func testArchivingTheFirstChatBringsTheRow() {
    let app = launch(["-RealRoute", "project:personal/dotfiles"])
    let row = chat(app, "zsh-startup")
    XCTAssertTrue(row.waitForExistence(timeout: 10))
    app.navigationBars.buttons.firstMatch.tap()
    XCTAssertTrue(app.navigationBars["Personal"].waitForExistence(timeout: 5))
    app.swipeUp()
    XCTAssertFalse(archived(app).exists, "nothing is archived: no row")
    scroll(app, to: app.buttons["dotfiles"].firstMatch, up: true)
    app.buttons["dotfiles"].firstMatch.tap()
    XCTAssertTrue(row.waitForExistence(timeout: 5))
    row.swipeLeft(velocity: .slow)
    if app.buttons["Archive"].waitForExistence(timeout: 2) { app.buttons["Archive"].tap() }
    XCTAssertTrue(row.waitForNonExistence(timeout: 5))
    app.navigationBars.buttons.firstMatch.tap()
    scroll(app, to: archived(app))
    XCTAssertEqual(archived(app).value as? String, "1 chat, Collapsed")
  }

  func testASpaceWithOnlyArchivedChatsIsNotCalledEmpty() {
    let app = launch(["-RealRoute", "project:other/general"])
    for name in ["acme-api-auth", "acme-web-forms", "scratch-script"] {
      let row = chat(app, name)
      XCTAssertTrue(row.waitForExistence(timeout: 10))
      row.swipeLeft(velocity: .slow)
      if app.buttons["Archive"].waitForExistence(timeout: 2) { app.buttons["Archive"].tap() }
      XCTAssertTrue(row.waitForNonExistence(timeout: 5))
    }
    app.navigationBars.buttons.firstMatch.tap()
    XCTAssertTrue(archived(app).waitForExistence(timeout: 5))
    XCTAssertEqual(archived(app).value as? String, "3 chats, Collapsed")
    XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "No chats here yet")).firstMatch.exists)
  }

  func testSearchSaysAChatIsArchivedAndBringsItBack() {
    let app = launch(["-RealTab", "search"])
    let field = app.searchFields.firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 10))
    field.tap()
    field.typeText("spike")
    let row = chat(app, "atlas-old-spike")
    XCTAssertTrue(row.waitForExistence(timeout: 5))
    XCTAssertTrue(row.label.contains("Archived"), row.label)
    shot("search")
    row.press(forDuration: 1.2)
    XCTAssertTrue(app.buttons["Unarchive"].waitForExistence(timeout: 5))
    app.buttons["Unarchive"].tap()
    XCTAssertTrue(app.buttons["Unarchive"].waitForNonExistence(timeout: 5))
    XCTAssertTrue(row.waitForExistence(timeout: 5))
    XCTAssertFalse(row.label.contains("Archived"), row.label)
  }
}
