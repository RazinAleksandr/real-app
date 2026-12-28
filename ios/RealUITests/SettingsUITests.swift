// Settings on the iPhone, in the demo: the gear, the theme at once under an open sheet, how chats open, and the path to
// AI Services that the permission's text, the privacy policy and the review notes name (About Real → AI Services).
import XCTest

final class SettingsUITests: XCTestCase {
  private func launch(_ extra: [String] = []) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["-RealFixtures", "YES", "-RealProactive", "none"] + extra
    app.launch()
    return app
  }

  private func pick(_ app: XCUIApplication, _ row: String, _ value: String) {
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", row)).firstMatch.tap()
    let item = app.buttons[value].firstMatch
    XCTAssertTrue(item.waitForExistence(timeout: 5), "\(row) offers \(value)")
    item.tap()
  }

  func testTheGearOpensSettingsAndTheThemeChangesAtOnce() {
    let app = launch()
    XCTAssertTrue(app.buttons["settings"].waitForExistence(timeout: 10))
    app.buttons["settings"].tap()
    XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 5))
    pick(app, "Theme", "Dark")
    XCTAssertTrue(wait { self.brightness() < 0.35 }, "dark under the open sheet")
    pick(app, "Theme", "Light")
    XCTAssertTrue(wait { self.brightness() > 0.65 }, "light again")
    pick(app, "Theme", "System")
    app.buttons["Done"].tap()
    XCTAssertTrue(app.navigationBars["Settings"].waitForNonExistence(timeout: 5))
  }

  func testAboutRealStillLeadsToAIServices() {
    let app = launch()
    XCTAssertTrue(app.buttons["settings"].waitForExistence(timeout: 10))
    app.buttons["settings"].tap()
    app.swipeUp()
    app.buttons["About Real"].firstMatch.tap()
    let row = app.descendants(matching: .any)["ai-services"].firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 5))
    row.tap()
    XCTAssertTrue(app.switches["Send to AI Services"].firstMatch.waitForExistence(timeout: 5))
  }

  /// The simulator has no mail app, so the support page opens in Safari.
  func testSendFeedbackIsInSettingsAndAboutAndNeverADeadEnd() {
    let app = launch()
    XCTAssertTrue(app.buttons["settings"].waitForExistence(timeout: 10))
    app.buttons["settings"].tap()
    app.swipeUp()
    XCTAssertTrue(app.buttons["Send Feedback…"].firstMatch.waitForExistence(timeout: 5))
    app.buttons["About Real"].firstMatch.tap()
    XCTAssertTrue(app.navigationBars["About"].waitForExistence(timeout: 5))
    let row = app.buttons["Send Feedback…"].firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 5))
    row.tap()
    XCTAssertTrue(XCUIApplication(bundleIdentifier: "com.apple.mobilesafari").wait(for: .runningForeground, timeout: 15))
  }

  func testTheDemoIsLeftFromSettings() {
    let app = launch()
    XCTAssertTrue(app.buttons["settings"].waitForExistence(timeout: 10))
    app.buttons["settings"].tap()
    app.buttons["Leave the Demo"].firstMatch.tap()
    XCTAssertTrue(app.buttons["Scan QR Code"].waitForExistence(timeout: 10))
  }

  private func wait(_ done: () -> Bool) -> Bool {
    for _ in 0..<10 {
      if done() { return true }
      usleep(300_000)
    }
    return false
  }

  /// The mean brightness of the screen's middle.
  private func brightness() -> CGFloat {
    let image = XCUIScreen.main.screenshot().image.cgImage!
    var px = [UInt8](repeating: 0, count: 4)
    let ctx = CGContext(data: &px, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    ctx.interpolationQuality = .medium
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: 1, height: 1))
    return (CGFloat(px[0]) + CGFloat(px[1]) + CGFloat(px[2])) / 765
  }
}
