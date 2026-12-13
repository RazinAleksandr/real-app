// Exercise the native entry actions using the app's fixture world and the simulator's notification center.
import XCTest

final class JournalActionsTests: XCTestCase {
  @MainActor func testRememberAndSchedule() {
    let app = XCUIApplication()
    app.launchArguments = ["-RealFixtures", "YES", "-RealOpen", "a1", "-chatMode", "chat"]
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

  @MainActor func testWorkFromEntryOpensDraftAndRequiresSend() {
    let app = XCUIApplication()
    app.launchArguments = ["-RealFixtures", "YES", "-RealTab", "journal", "-RealRoute", "note:n1", "-chatMode", "chat"]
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
