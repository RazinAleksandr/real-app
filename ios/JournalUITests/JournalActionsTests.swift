// Remember This, Remind Me, Needs you and Add to Chat in the app's fixture world. They are on hold, off unless the
// Mac turns them on: `-RealJournalActions YES` turns them on in the demo.
import XCTest

final class JournalActionsTests: XCTestCase {
  /// Remember This keeps the message's words as a quote in a new note; Remind Me sets a time; Done keeps it.
  @MainActor func testRememberThisKeepsTheQuoteInANote() {
    let app = XCUIApplication()
    app.launchArguments = ["-RealFixtures", "YES", "-RealJournalActions", "YES", "-RealOpen", "a1", "-chatMode", "chat"]
    app.launch()
    let message = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Add passkey sign-in")).firstMatch
    XCTAssertTrue(message.waitForExistence(timeout: 10))
    if !message.isHittable { app.swipeDown() }
    message.press(forDuration: 1.0)
    app.buttons["Remember This…"].tap()
    let title = app.descendants(matching: .any)["Title"]
    XCTAssertTrue(title.waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Add passkey sign-in")).count >= 1, "the quote is not in the note")
    XCTAssertTrue(app.buttons["Open Chat"].exists)
    title.typeText("Check the follow-up")
    app.buttons["Remind Me"].tap()
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Tomorrow'")).firstMatch.tap()
    let allow = XCUIApplication(bundleIdentifier: "com.apple.springboard").alerts.buttons["Allow"]
    if allow.waitForExistence(timeout: 3) { allow.tap() }
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Tomorrow, '")).firstMatch.waitForExistence(timeout: 4), "no reminder chip")
    app.buttons["Done"].tap()
    XCTAssertTrue(title.waitForNonExistence(timeout: 8))
    // back from the chat to the tabs, then the note is in AJournal
    app.navigationBars.buttons.element(boundBy: 0).tap()
    let tab = app.tabBars.buttons["AJournal"]
    XCTAssertTrue(tab.waitForExistence(timeout: 5))
    tab.tap()
    XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Check the follow-up")).firstMatch.waitForExistence(timeout: 6))
  }

  /// Off unless the Mac turns them on: no Remember This on a message, no Remind Me or Add to Chat in a note.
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
    app.launchArguments = ["-RealFixtures", "YES", "-RealTab", "journal", "-RealRoute", "note:n1"]
    app.launch()
    XCTAssertTrue(app.buttons["Done"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["Remind Me"].exists)
    app.buttons["note-more"].tap()
    XCTAssertTrue(app.buttons["Copy Text"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["Add to Chat…"].exists)
  }

  /// A note whose reminder came is in Needs you on the home; Mark Done takes it out.
  @MainActor func testDueReminderInNeedsYou() {
    let app = XCUIApplication()
    app.launchArguments = ["-RealFixtures", "YES", "-RealJournalActions", "YES"]
    app.launch()
    let row = app.buttons["reminder-n9"]
    XCTAssertTrue(row.waitForExistence(timeout: 10))
    XCTAssertTrue(row.label.contains("Ask about the burst limit"), row.label)
    row.press(forDuration: 1.0)
    app.buttons["Mark Done"].tap()
    XCTAssertTrue(row.waitForNonExistence(timeout: 6))
  }

  /// Add to Chat…: pick a chat; the note is attached to its message there, nothing is sent; the note says where it went.
  @MainActor func testAddToChatAttachesTheNoteToAChat() {
    let app = XCUIApplication()
    app.launchArguments = ["-RealFixtures", "YES", "-RealJournalActions", "YES", "-RealTab", "journal", "-RealRoute", "note:n4", "-chatMode", "chat"]
    app.launch()
    let more = app.buttons["note-more"]
    XCTAssertTrue(more.waitForExistence(timeout: 10))
    more.tap()
    XCTAssertFalse(app.buttons["Add to This Chat"].exists, "opened from AJournal, not from a chat")
    app.buttons["Add to Chat…"].tap()
    let chat = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "eval-harness")).firstMatch
    XCTAssertTrue(chat.waitForExistence(timeout: 6))
    chat.tap()
    XCTAssertTrue(app.staticTexts["Eval idea"].waitForExistence(timeout: 8), "the note is not attached in the chat")
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Note'")).firstMatch.exists)
  }

  /// A note opened from a chat (Remember This): Add to This Chat comes first and puts it in that chat's message at once.
  @MainActor func testAddToThisChatFromTheChat() {
    let app = XCUIApplication()
    app.launchArguments = ["-RealFixtures", "YES", "-RealJournalActions", "YES", "-RealOpen", "a1", "-chatMode", "chat"]
    app.launch()
    let message = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Add passkey sign-in")).firstMatch
    XCTAssertTrue(message.waitForExistence(timeout: 10))
    if !message.isHittable { app.swipeDown() }
    message.press(forDuration: 1.0)
    app.buttons["Remember This…"].tap()
    let title = app.descendants(matching: .any)["Title"]
    XCTAssertTrue(title.waitForExistence(timeout: 5))
    title.typeText("Ask about rate limits")
    app.buttons["note-more"].tap()
    let here = app.buttons["Add to This Chat"]
    XCTAssertTrue(here.waitForExistence(timeout: 4))
    XCTAssertTrue(app.buttons["Add to Another Chat…"].exists)
    XCTAssertLessThan(here.frame.minY, app.buttons["Add to Another Chat…"].frame.minY, "Add to This Chat is not first")
    here.tap()
    XCTAssertTrue(title.waitForNonExistence(timeout: 8))
    XCTAssertTrue(app.staticTexts["Ask about rate limits"].waitForExistence(timeout: 8), "the note is not in the chat's message")
  }
}
