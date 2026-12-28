// The Map's teams, tapped as a person would, in made-up worlds (-RealTeams): a lead's mark shows its team and hides it
// again, a chat still opens its card, Team lists the work; without teams or with an older Mac the Map is as before.
import XCTest

@MainActor
final class MapTeamUITests: XCTestCase {
  override func setUp() async throws { continueAfterFailure = false }

  private func launch(_ world: String?, _ extra: [String] = []) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["-RealFixtures", "YES", "-RealProactive", "none", "-RealTab", "map", "-mapRange", "all"] + (world.map { ["-RealTeams", $0] } ?? []) + extra
    app.launch()
    for name in ["Skip", "Close the List"] where app.buttons[name].waitForExistence(timeout: 1) { app.buttons[name].tap() }
    XCTAssertTrue(app.navigationBars["Map"].waitForExistence(timeout: 10))
    return app
  }

  /// The middle of an element, touched on the screen itself (the marks are drawn on the Map, which takes the tap).
  private func touch(_ e: XCUIElement) { e.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
  private func mark(_ app: XCUIApplication, _ lead: String) -> XCUIElement { app.buttons["lead-\(lead)"] }
  private func picks(_ mark: XCUIElement, _ on: Bool) {
    let is_ = expectation(for: NSPredicate(format: "isSelected == %d", on), evaluatedWith: mark)
    wait(for: [is_], timeout: 4)
  }
  private func row(_ app: XCUIApplication, _ id: String) -> XCUIElement { app.buttons["helper-\(id)"] }

  /// "Show 9 older"
  private func older(_ app: XCUIApplication) -> XCUIElement {
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Show ' AND label ENDSWITH ' older'")).firstMatch
  }
  private func reach(_ app: XCUIApplication, _ e: XCUIElement) { for _ in 0..<8 where !e.isHittable { app.swipeUp(velocity: .slow) } }

  func testAMarkShowsItsTeamAndHidesItAgain() {
    let app = launch("fleet")
    let lead = mark(app, "release-lead")
    XCTAssertTrue(lead.waitForExistence(timeout: 5))
    XCTAssertEqual(lead.label, "release-lead leads 12 chats", "the archived one is not counted")
    XCTAssertEqual((lead.value as? String)?.replacingOccurrences(of: "\u{a0}", with: " "), "2 need you · 1 failed · 3 working · 1 no report · 5 reported")
    let place = lead.frame
    touch(lead)
    picks(lead, true)
    XCTAssertFalse(app.buttons["Open"].exists, "the mark is not the chat: no card")
    touch(lead)
    picks(lead, false)
    // an empty place, on the Map's edge under the controls
    touch(lead)
    picks(lead, true)
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.012, dy: 0.5)).tap()
    picks(lead, false)
    XCTAssertEqual(lead.frame.midX, place.midX, accuracy: 1, "the Map is where it was")
    XCTAssertEqual(lead.frame.midY, place.midY, accuracy: 1)
  }

  func testATeamOffScreenComesIntoViewAndTheMapGoesBack() {
    let app = launch("fleet", ["-RealMapFocus", "northwind"])
    let lead = mark(app, "release-lead")
    XCTAssertTrue(lead.waitForExistence(timeout: 5))
    sleep(2)  // the zoom
    let place = lead.frame
    touch(lead)
    picks(lead, true)
    sleep(1)
    XCTAssertLessThan(lead.frame.width, place.width - 1, "zoomed out for the helpers in other Spaces")
    touch(lead)
    picks(lead, false)
    sleep(1)
    XCTAssertEqual(lead.frame.midX, place.midX, accuracy: 1)
    XCTAssertEqual(lead.frame.midY, place.midY, accuracy: 1)
    XCTAssertTrue(app.buttons["Northwind"].exists, "still in the Space")
  }

  func testTheChatItselfStillOpensItsCard() {
    let app = launch("fleet", ["-RealMapFocus", "northwind"])
    let lead = mark(app, "release-lead")
    XCTAssertTrue(lead.waitForExistence(timeout: 5))
    sleep(2)  // the zoom
    lead.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5)).withOffset(CGVector(dx: -30, dy: 0)).tap()
    XCTAssertTrue(app.buttons["Open"].waitForExistence(timeout: 5))
    XCTAssertFalse(lead.isSelected)
  }

  func testAHelperThatLeadsHasItsOwnMark() {
    let app = launch("many")
    let (first, second) = (mark(app, "release-lead"), mark(app, "voice-lead"))
    XCTAssertTrue(first.waitForExistence(timeout: 5))
    XCTAssertEqual(first.label, "release-lead leads 26 chats")
    XCTAssertEqual(second.label, "voice-lead leads 3 chats")
    touch(first)
    picks(first, true)
    touch(second)
    picks(second, true)
    picks(first, false)
  }

  func testTeamListsTheWork() {
    let app = launch("fleet")
    XCTAssertTrue(app.buttons["Team"].waitForExistence(timeout: 5))
    app.buttons["Team"].tap()
    let lead = app.buttons["team-lead"]
    XCTAssertTrue(lead.waitForExistence(timeout: 5))
    XCTAssertTrue(lead.label.contains("12 chats"), lead.label)
    let order = ["data-migration", "pricing-table", "usage-panel", "stream-fix", "launch-post", "icon-sweep", "passkeys"].map { row(app, $0) }
    for (a, b) in zip(order, order.dropFirst()) { XCTAssertLessThan(a.frame.minY, b.frame.minY) }
    XCTAssertTrue(order[0].label.hasPrefix("data-migration, Needs you, waits 7 minutes, atlas, The dry run is clean."), order[0].label)
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Recent'")).firstMatch.exists)
    XCTAssertFalse(older(app).exists, "nothing is a day old")
    XCTAssertFalse(row(app, "old-changelog").exists, "archived")
    order[0].tap()
    XCTAssertTrue(app.buttons["Open"].waitForExistence(timeout: 5), "the chat's card")
    app.buttons["Open"].tap()
    XCTAssertTrue(app.navigationBars["data-migration"].waitForExistence(timeout: 5) || app.staticTexts["data-migration"].waitForExistence(timeout: 5))
  }

  func testTeamOpensOnThePickedTeamAndSwitches() {
    let app = launch("many")
    let second = mark(app, "voice-lead")
    XCTAssertTrue(second.waitForExistence(timeout: 5))
    touch(second)
    picks(second, true)
    app.buttons["Team"].tap()
    XCTAssertTrue(row(app, "voice-mixer").waitForExistence(timeout: 5))
    app.buttons["team-release-lead"].tap()
    XCTAssertTrue(row(app, "data-migration").waitForExistence(timeout: 5))
    app.segmentedControls.buttons["Map"].tap()
    XCTAssertTrue(second.waitForExistence(timeout: 5))
    XCTAssertTrue(second.isSelected, "the Map is as it was left")
  }

  func testOldChatsWaitBehindOneRow() {
    let app = launch("many", ["-RealMapList", "YES"])
    XCTAssertTrue(row(app, "data-migration").waitForExistence(timeout: 5), "the team at work opens")
    let leads = ["release-lead", "voice-lead", "tidy-lead"].map { app.buttons["team-\($0)"] }
    for (a, b) in zip(leads, leads.dropFirst()) { XCTAssertLessThan(a.frame.minX, b.frame.minX, "at work first, then by activity, not by size") }
    reach(app, older(app))
    XCTAssertFalse(row(app, "flaky-evals").exists)
    older(app).tap()
    let fewer = app.buttons["Show fewer"]
    XCTAssertTrue(fewer.waitForExistence(timeout: 3))
    reach(app, row(app, "flaky-evals"))
    XCTAssertTrue(row(app, "flaky-evals").isHittable)
    for _ in 0..<8 where !fewer.isHittable { app.swipeDown(velocity: .slow) }
    fewer.tap()
    XCTAssertTrue(older(app).waitForExistence(timeout: 3))
    // a team with old chats only shows them at once
    let bar = app.navigationBars["Map"].frame.maxY  // a name under the bar counts as hittable
    for _ in 0..<8 where leads[2].frame.minY < bar { app.swipeDown() }
    leads[2].tap()
    XCTAssertTrue(row(app, "typos").waitForExistence(timeout: 3))
    XCTAssertTrue(app.buttons["Show fewer"].exists)
  }

  func testRowsHoldStillWhileTeamIsOpen() {
    let app = launch("fleet", ["-RealMapList", "YES", "-RealTeamsLater", "9"])
    let (first, second, moves, recent) = (row(app, "data-migration"), row(app, "pricing-table"), row(app, "stream-fix"), row(app, "passkeys"))
    XCTAssertTrue(first.waitForExistence(timeout: 5))
    let place = first.frame.minY
    XCTAssertLessThan(moves.frame.minY, row(app, "launch-post").frame.minY)
    // pricing-table answers and stream-fix stops
    let now = expectation(for: NSPredicate(format: "label CONTAINS 'waits, '"), evaluatedWith: second)
    wait(for: [now], timeout: 15)
    XCTAssertEqual(first.frame.minY, place, accuracy: 1, "the newer one does not jump over it")
    XCTAssertLessThan(first.frame.minY, second.frame.minY)
    XCTAssertGreaterThan(moves.frame.minY, row(app, "icon-sweep").frame.minY, "out of Working")
    XCTAssertLessThan(moves.frame.minY, recent.frame.minY, "to the top of Recent")
    // opened again: a fresh order
    app.segmentedControls.buttons["Map"].tap()
    app.segmentedControls.buttons["Team"].tap()
    XCTAssertTrue(first.waitForExistence(timeout: 5))
    XCTAssertLessThan(second.frame.minY, first.frame.minY)
  }

  func testWithoutTeamsOrWithAnOlderMacTheMapIsAsBefore() {
    for world in ["none", "old"] {
      let app = launch(world)
      sleep(1)
      XCTAssertFalse(app.buttons["Team"].exists, world)
      XCTAssertEqual(app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'lead-'")).count, 0, world)
      app.terminate()
    }
  }

  func testLargeTextKeepsEveryRowReadable() {
    let app = launch("fleet", ["-RealMapList", "YES", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
    let first = row(app, "data-migration")
    XCTAssertTrue(first.waitForExistence(timeout: 5))
    let screen = app.windows.firstMatch.frame
    XCTAssertGreaterThanOrEqual(first.frame.minX, screen.minX)
    XCTAssertLessThanOrEqual(first.frame.maxX, screen.maxX)
  }
}
