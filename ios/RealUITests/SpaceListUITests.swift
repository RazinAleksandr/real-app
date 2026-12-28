// A Space's project list, tapped as a person would, in the demo world with 36 projects (-RealManyProjects): Older
// folds and opens from its header and stays so after a relaunch; the search finds a project in Older while it is
// folded, as one list, and says when nothing matches.
import XCTest

@MainActor
final class SpaceListUITests: XCTestCase {
  override func setUp() async throws { continueAfterFailure = false }

  private func launch(_ extra: [String] = []) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["-RealFixtures", "YES", "-RealManyProjects", "YES", "-RealRoute", "space:personal", "-projectSort", "recent"] + extra
    app.launch()
    // the getting-started tour, where the app has one, covers the list's end: put it away
    for name in ["Skip", "Close the List"] where app.buttons[name].waitForExistence(timeout: 1) { app.buttons[name].tap() }
    return app
  }

  /// Swipes the list up until `element` can be tapped.
  private func reveal(_ element: XCUIElement, in app: XCUIApplication) {
    for _ in 0..<15 where !(element.exists && element.isHittable) { app.swipeUp(velocity: .slow) }
    XCTAssertTrue(element.isHittable, "\(element) is not on screen")
  }

  func testOlderFoldsOpensAndRemembers() {
    var app = launch(["-RealShowOlder", "NO"])
    let older = app.buttons["section-older"]
    reveal(older, in: app)
    XCTAssertEqual(older.value as? String, "Folded")
    let first = app.buttons["music-playlists"].firstMatch  // Older's first project (a row is a button in a button)
    XCTAssertFalse(first.exists)

    older.tap()
    XCTAssertEqual(older.value as? String, "Open")
    reveal(first, in: app)
    reveal(older, in: app)
    older.tap()
    XCTAssertEqual(older.value as? String, "Folded")
    XCTAssertTrue(first.waitForNonExistence(timeout: 2))

    older.tap()
    XCTAssertTrue(first.waitForExistence(timeout: 2))
    app.terminate()
    app = launch()
    let again = app.buttons["section-older"]
    reveal(again, in: app)
    XCTAssertEqual(again.value as? String, "Open", "Older stays open after a relaunch")
    again.tap()  // folded again, as a new user finds it
    XCTAssertEqual(again.value as? String, "Folded")
  }

  func testNowFoldsFromItsHeader() {
    let app = launch(["-RealShowOlder", "NO"])
    let now = app.buttons["section-now"]
    XCTAssertTrue(now.waitForExistence(timeout: 5))
    let chat = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "меню-на-неделю")).firstMatch
    XCTAssertTrue(chat.exists)
    now.tap()
    XCTAssertTrue(chat.waitForNonExistence(timeout: 2))
    now.tap()
    XCTAssertTrue(chat.waitForExistence(timeout: 2))
  }

  func testSearchFindsAProjectInFoldedOlder() {
    let app = launch(["-RealShowOlder", "NO"])
    let field = app.searchFields["Find a project"]
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    field.tap()
    field.typeText("wedding")
    XCTAssertTrue(app.buttons["wedding-site"].firstMatch.waitForExistence(timeout: 2), "a project from the folded Older")
    XCTAssertFalse(app.buttons["section-older"].exists, "one list, no sections")
    XCTAssertFalse(app.buttons["section-now"].exists)
    field.typeText("-zzz")
    XCTAssertTrue(app.staticTexts["No projects match"].waitForExistence(timeout: 2))
  }
}
