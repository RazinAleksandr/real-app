// Closed to other Spaces, tapped in the demo world: the switch at the end of a Space, and that it stays as it was left.
import XCTest

@MainActor
final class ClosedSpaceUITests: XCTestCase {
  func testASpaceIsClosedAndStaysClosed() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = ["-RealFixtures", "YES", "-RealRoute", "space:research"]
    app.launch()
    let toggle = app.switches["space-closed"].firstMatch
    for _ in 0..<6 where !(toggle.waitForExistence(timeout: 2) && toggle.isHittable) { app.swipeUp() }
    XCTAssertEqual(toggle.value as? String, "0", "open at first")
    toggle.switches.firstMatch.tap()
    let on = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == '1'"), object: toggle)
    wait(for: [on], timeout: 5)
    let shot = XCTAttachment(screenshot: app.screenshot())
    (shot.name, shot.lifetime) = ("closed-space", .keepAlways)
    add(shot)

    app.navigationBars.buttons.firstMatch.tap()
    let other = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Research'")).firstMatch
    for _ in 0..<6 where !(other.waitForExistence(timeout: 2) && other.isHittable) { app.swipeUp() }
    other.tap()
    for _ in 0..<6 where !(toggle.waitForExistence(timeout: 2) && toggle.isHittable) { app.swipeUp() }
    XCTAssertEqual(toggle.value as? String, "1", "closed after leaving the Space and coming back")
  }
}
