// A real notification tapped in the system's banner, with the app open, in the background and closed, and Later chosen
// on a reminder. The app must live on: UIKit stops it when the tap's completion comes on a background thread.
import XCTest

@MainActor
final class NotificationTapTests: XCTestCase {
  private let app = XCUIApplication()
  private let board = XCUIApplication(bundleIdentifier: "com.apple.springboard")
  private var banner: XCUIElement {
    board.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'NotificationShortLookView' AND label CONTAINS 'Tap me'")).firstMatch
  }

  override func setUp() async throws { continueAfterFailure = false }

  private func launch(_ what: String) {
    app.launchArguments = ["-RealFixtures", "YES", "-RealProactive", "none", "-chatMode", "chat", "-RealNotify", what]
    app.launch()
    if board.buttons["Allow"].waitForExistence(timeout: 2) { board.buttons["Allow"].tap() }
  }

  /// The app comes to the front and is still there a while after the tap was handled.
  private func staysOpen() {
    XCTAssertTrue(app.wait(for: .runningForeground, timeout: 10), "the tap opens the app")
    XCTAssertFalse(app.wait(for: .notRunning, timeout: 5), "the app stopped after the tap")
    XCTAssertEqual(app.state, .runningForeground)
  }

  private func opensTheChat() {
    let line = app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'I can reproduce it'")).firstMatch
    XCTAssertTrue(line.waitForExistence(timeout: 10), "the tap opens its chat")
  }

  func testATapInTheBackgroundOpensTheChat() {
    launch("a12")
    XCUIDevice.shared.press(.home)
    XCTAssertTrue(banner.waitForExistence(timeout: 15))
    banner.tap()
    staysOpen()
    opensTheChat()
  }

  func testATapWhileOpenOpensTheChat() {
    launch("a12")
    XCTAssertTrue(banner.waitForExistence(timeout: 15))
    banner.tap()
    staysOpen()
    opensTheChat()
  }

  func testATapStartsAClosedApp() {
    launch("a12")
    app.terminate()
    XCTAssertTrue(banner.waitForExistence(timeout: 15))
    banner.tap()
    staysOpen()
  }

  func testLaterOnAReminderInTheBackground() {
    launch("reminder")
    XCUIDevice.shared.press(.home)
    XCTAssertTrue(banner.waitForExistence(timeout: 15))
    banner.press(forDuration: 1.5)
    let later = board.buttons["Remind Me in 1 Hour"]
    XCTAssertTrue(later.waitForExistence(timeout: 5))
    later.tap()
    XCTAssertFalse(app.wait(for: .notRunning, timeout: 6), "the app stopped after Later")
    XCTAssertNotEqual(app.state, .runningForeground, "Later does not open the app")
  }
}
