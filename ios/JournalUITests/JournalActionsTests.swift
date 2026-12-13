// Exercise the native entry actions using the app's fixture world and the simulator's notification center. They are on
// hold, off unless the Mac turns them on: `-RealJournalActions YES` turns them on in the demo.
import XCTest

final class JournalActionsTests: XCTestCase {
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

  @MainActor func testRememberAndSchedule() {
    let app = XCUIApplication()
    app.launchArguments = ["-RealFixtures", "YES", "-RealJournalActions", "YES", "-RealOpen", "a1", "-chatMode", "chat"]
    app.launch()
    let message = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Add passkey sign-in")).firstMatch
    XCTAssertTrue(message.waitForExistence(timeout: 10))
    if !message.isHittable { app.swipeDown() }
    message.press(forDuration: 1.0)
    app.buttons["Remember This…"].tap()
    let title = app.textFields["Title"]
    XCTAssertTrue(title.waitForExistence(timeout: 5))
    title.tap()
    title.typeText("Check the follow-up")
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Reminder'")).firstMatch.tap()
    app.buttons["In 1 hour"].tap()
    let save = app.buttons["Save entry"]
    save.tap()
    let allow = XCUIApplication(bundleIdentifier: "com.apple.springboard").alerts.buttons["Allow"]
    if allow.waitForExistence(timeout: 3) { allow.tap() }
    XCTAssertTrue(save.waitForNonExistence(timeout: 12))
  }

  @MainActor func testOffByDefaultOffersNoEntryActions() {
    let app = XCUIApplication()
    app.launchArguments = ["-RealFixtures", "YES", "-RealOpen", "a1", "-chatMode", "chat"]
    app.launch()
    let message = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Add passkey sign-in")).firstMatch
    XCTAssertTrue(message.waitForExistence(timeout: 10))
    if !message.isHittable { app.swipeDown() }
    message.press(forDuration: 1.0)
    XCTAssertFalse(app.buttons["Remember This…"].waitForExistence(timeout: 2))
    app.terminate()
    app.launchArguments = ["-RealFixtures", "YES", "-RealTab", "journal", "-RealRoute", "note:n1", "-chatMode", "chat"]
    app.launch()
    XCTAssertTrue(app.buttons["Done"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["Work on this"].exists)
    app.buttons["More"].tap()
    XCTAssertTrue(app.buttons["Copy Text"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["Set Reminder…"].exists)
  }

  @MainActor func testWorkFromEntryOpensDraftAndRequiresSend() {
    let app = XCUIApplication()
    app.launchArguments = ["-RealFixtures", "YES", "-RealJournalActions", "YES", "-RealTab", "journal", "-RealRoute", "note:n1", "-chatMode", "chat"]
    app.launch()
    let work = app.buttons["Work on this"]
    XCTAssertTrue(work.waitForExistence(timeout: 10))
    if !work.isHittable { app.swipeUp() }
    work.tap()
    let send = app.buttons["Send"]
    XCTAssertTrue(send.waitForExistence(timeout: 8))
    XCTAssertTrue(app.textViews.firstMatch.exists)
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Change'")).firstMatch.tap()
    let destination = app.buttons["atlas-passkeys · atlas"]
    XCTAssertTrue(destination.waitForExistence(timeout: 5))
    destination.tap()
    XCTAssertTrue(send.isEnabled)
    send.tap()
    XCTAssertTrue(app.navigationBars["Work on this"].waitForNonExistence(timeout: 8))
  }
}
