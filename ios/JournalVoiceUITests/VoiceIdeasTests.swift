// Record and review ideas in the Journal fixture world.
import XCTest

final class VoiceIdeasTests: XCTestCase {
  @MainActor func testRecordIdeasIsAvailableOnJournalHomeAndInAProject() {
    let app = XCUIApplication()
    app.launchArguments = ["-RealFixtures", "YES", "-RealTab", "journal"]
    app.launch()
    XCTAssertTrue(app.buttons["Record ideas"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["Record ideas"].isHittable)
    app.launchArguments += ["-RealRoute", "journal:northwind"]
    app.terminate()
    app.launch()
    XCTAssertTrue(app.buttons["Record ideas"].waitForExistence(timeout: 10))
    let billing = app.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@", "billing")).firstMatch
    XCTAssertTrue(billing.waitForExistence(timeout: 5))
    billing.tap()
    XCTAssertTrue(app.buttons["Record ideas"].isHittable)
  }

  @MainActor func testVoiceTopicsReview() {
    let app = XCUIApplication()
    app.launchArguments = ["-RealFixtures", "YES", "-RealTab", "journal", "-RealRoute", "note:n3"]
    app.launch()
    let review = app.buttons["Split into 2 topics"]
    XCTAssertTrue(review.waitForExistence(timeout: 12))
    if !review.isHittable { app.swipeUp() }
    review.tap()
    let file = app.switches["reports/invoice.pdf"]
    XCTAssertTrue(file.waitForExistence(timeout: 6))
    XCTAssertEqual(file.value as? String, "0")
    file.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
    let selected = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == '1'"), object: file)
    XCTAssertEqual(XCTWaiter.wait(for: [selected], timeout: 4), .completed)
    app.buttons["Save 2 entries"].tap()
    XCTAssertTrue(app.staticTexts["Topic entries saved"].waitForExistence(timeout: 8))
  }
}
