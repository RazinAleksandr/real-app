// Voice lives in a note: the mic is in the note, and a recording with several ideas offers to split them there.
import XCTest

final class VoiceIdeasTests: XCTestCase {
  /// No recording outside a note: the home has New Note; a note has Attach and the mic (Remind Me is on hold here:
  /// `-RealJournalActions YES` turns it on).
  @MainActor func testRecordingIsInsideTheNote() {
    let app = XCUIApplication()
    app.launchArguments = ["-RealFixtures", "YES", "-RealJournalActions", "YES", "-RealTab", "journal"]
    app.launch()
    let new = app.buttons["New Note"]
    XCTAssertTrue(new.waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["Record ideas"].exists)
    new.tap()
    XCTAssertTrue(app.buttons["Record Voice"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons["Attach"].exists)
    XCTAssertTrue(app.buttons["Remind Me"].exists)
  }

  /// Three ideas in a recording: one unchecked, Split into 2 Notes; the first fills this note, the other is a note of
  /// its own with its part of the recording.
  @MainActor func testSplitIdeasInTheNote() {
    let app = XCUIApplication()
    app.launchArguments = ["-RealFixtures", "YES", "-RealTab", "journal", "-RealRoute", "note:n10"]
    app.launch()
    let head = app.staticTexts["3 ideas in this recording"]
    XCTAssertTrue(head.waitForExistence(timeout: 10))
    if !head.isHittable { app.swipeUp() }
    let checks = app.descendants(matching: .any).matching(identifier: "Make a note of this idea")
    XCTAssertEqual(checks.count, 3)
    checks.element(boundBy: 2).tap()
    let split = app.buttons["Split into 2 Notes"]
    XCTAssertTrue(split.waitForExistence(timeout: 4))
    split.tap()
    XCTAssertTrue(head.waitForNonExistence(timeout: 6))
    XCTAssertEqual(app.descendants(matching: .any)["Title"].value as? String, "Rerun the evals first")
    app.buttons["Done"].tap()
    let atlas = app.buttons["place-project:northwind/atlas"]
    XCTAssertTrue(atlas.waitForExistence(timeout: 6))
    atlas.tap()
    XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Which node has 24 GB")).firstMatch.waitForExistence(timeout: 6))
    XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Latency report for the weekly notes")).firstMatch.exists)
  }

  /// Keep One Note: the blank note takes the recording's headline.
  @MainActor func testKeepOneNote() {
    let app = XCUIApplication()
    app.launchArguments = ["-RealFixtures", "YES", "-RealTab", "journal", "-RealRoute", "note:n10"]
    app.launch()
    let keep = app.buttons["Keep One Note"]
    XCTAssertTrue(keep.waitForExistence(timeout: 10))
    if !keep.isHittable { app.swipeUp() }
    keep.tap()
    XCTAssertTrue(app.staticTexts["3 ideas in this recording"].waitForNonExistence(timeout: 6))
    XCTAssertEqual(app.descendants(matching: .any)["Title"].value as? String, "Evals, the vocoder node and the weekly notes")
  }
}
