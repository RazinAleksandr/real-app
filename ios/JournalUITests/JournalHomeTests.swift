// AJournal's home in the app's fixture world: Spaces and their projects at a glance, a place in one tap, an order that
// holds, search, the end of the list.
import XCTest

final class JournalHomeTests: XCTestCase {
  @MainActor private func launch(_ more: [String] = []) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["-RealFixtures", "YES", "-RealTab", "journal"] + more
    app.launch()
    XCTAssertTrue(app.buttons["shelf-northwind"].waitForExistence(timeout: 10))
    return app
  }

  /// The places of the home from the top, as far as the list has made them.
  @MainActor private func places(_ app: XCUIApplication) -> [String] {
    app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'place-'")).allElementsBoundByIndex.map(\.identifier)
  }

  /// Each Space is in the row and has its card with its projects, General last; a project is one tap away.
  @MainActor func testSpacesAndProjectsAreOnTheHome() {
    let app = launch()
    for id in ["all", "space:northwind", "space:research", "space:personal"] { XCTAssertTrue(app.buttons["journal-\(id)"].exists, id) }
    XCTAssertTrue(app.buttons["shelf-northwind"].label.contains("2 projects"), app.buttons["shelf-northwind"].label)
    XCTAssertEqual(Array(places(app).prefix(3)), ["place-project:northwind/billing", "place-project:northwind/atlas", "place-general:northwind"])
    let insights = app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'this year'")).firstMatch
    XCTAssertTrue(insights.exists)
    XCTAssertLessThan(insights.frame.height, 24, "Insights take more than a line: \(insights.label)")
    let atlas = app.buttons["place-project:northwind/atlas"]
    XCTAssertTrue(atlas.label.contains("atlas"), atlas.label)
    atlas.tap()
    XCTAssertTrue(app.navigationBars["atlas"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Passkeys: open questions")).firstMatch.waitForExistence(timeout: 5))
  }

  /// A new note moves no project: it only becomes its project's last one.
  @MainActor func testANewNoteMovesNothing() {
    let app = launch()
    let before = places(app)
    app.buttons["place-general:northwind"].tap()
    XCTAssertTrue(app.navigationBars["General"].waitForExistence(timeout: 5))
    app.buttons["New Note"].tap()
    let title = app.descendants(matching: .any)["Title"]
    XCTAssertTrue(title.waitForExistence(timeout: 5))
    title.tap()
    title.typeText("A fresh thought")
    app.buttons["Done"].tap()
    XCTAssertTrue(title.waitForNonExistence(timeout: 8))
    app.navigationBars.buttons.element(boundBy: 0).tap()
    let general = app.buttons["place-general:northwind"]
    XCTAssertTrue(general.waitForExistence(timeout: 5))
    XCTAssertTrue(general.label.contains("A fresh thought"), general.label)
    XCTAssertEqual(places(app), before)
  }

  /// A folded Space stays folded the next time.
  @MainActor func testAFoldedSpaceStaysFolded() {
    var app = launch(["-journalFolded", ""])
    app.terminate()
    app = launch()
    if !app.buttons["place-project:northwind/atlas"].exists { app.buttons["Show projects of Northwind"].tap() }
    app.buttons["Hide projects of Northwind"].tap()
    XCTAssertTrue(app.buttons["place-project:northwind/atlas"].waitForNonExistence(timeout: 4))
    app.terminate()
    app = launch()
    XCTAssertFalse(app.buttons["place-project:northwind/atlas"].exists)
    app.buttons["Show projects of Northwind"].tap()
    XCTAssertTrue(app.buttons["place-project:northwind/atlas"].waitForExistence(timeout: 4))
  }

  /// Without its last note a Space leaves the list; it stays in the row, and its page says so.
  @MainActor func testASpaceWithoutNotes() {
    let app = launch()
    app.buttons["journal-space:personal"].tap()
    let note = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Lighter hero")).firstMatch
    XCTAssertTrue(note.waitForExistence(timeout: 5))
    app.buttons["More"].firstMatch.tap()
    app.buttons["Delete…"].tap()
    app.buttons["Delete"].firstMatch.tap()
    XCTAssertTrue(app.staticTexts["No Notes"].waitForExistence(timeout: 5))
    app.navigationBars.buttons.element(boundBy: 0).tap()
    let mark = app.buttons["journal-space:personal"]
    XCTAssertTrue(mark.waitForExistence(timeout: 5))
    XCTAssertEqual(mark.label, "Personal, no notes")
    app.swipeUp()
    XCTAssertFalse(app.buttons["shelf-personal"].exists)
  }

  /// Notes without a Space are the last card of the home, and the last mark of the row.
  @MainActor func testNotesWithoutASpaceAreOnTheHome() {
    let app = launch()
    XCTAssertTrue(app.buttons["journal-unsorted"].exists)
    let card = app.buttons["place-unsorted"]
    for _ in 0..<4 where !card.isHittable { app.swipeUp() }
    XCTAssertTrue(card.label.contains("Ask about the offsite dates"), card.label)
    XCTAssertEqual(places(app).last, "place-unsorted")
    card.tap()
    XCTAssertTrue(app.navigationBars["Unsorted"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Ask about the offsite dates")).firstMatch.exists)
  }

  /// Search looks in every note, what a recording said included, and says when nothing matches.
  @MainActor func testSearch() {
    let app = launch()
    let field = app.searchFields["Search Notes"]
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    field.tap()
    field.typeText("vocoder node")
    XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Voice recording")).firstMatch.waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["shelf-northwind"].exists)
    XCTAssertFalse(app.buttons["New Note"].exists, "the + is over the results")
    field.typeText(" zzz")
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'No Results'")).firstMatch.waitForExistence(timeout: 5))
  }

  /// Scrolled to its end, the last place is over the + and the tab bar, and the title is small in the bar.
  @MainActor func testTheLastRowIsClear() {
    let app = launch()
    let large = app.navigationBars["AJournal"].frame.height
    for _ in 0..<4 { app.swipeUp() }
    let last = app.buttons["place-unsorted"]
    XCTAssertTrue(last.waitForExistence(timeout: 5))
    XCTAssertLessThanOrEqual(last.frame.maxY, app.buttons["New Note"].frame.minY, "the last row is under the +")
    XCTAssertLessThan(app.navigationBars["AJournal"].frame.height, large, "the large title did not give way")
  }
}
