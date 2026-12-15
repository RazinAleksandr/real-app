// File links in the Chat view, in the app's fixture world: the files a message names are links, a tap shows the file
// read-only; a folder and a file that does not exist are plain text.
import XCTest

final class FileLinksTests: XCTestCase {
  @MainActor func testTapOpensTheFileReadOnly() {
    let app = XCUIApplication()
    app.launchArguments = ["-RealFixtures", "YES", "-RealOpen", "a8", "-chatMode", "chat", "-fileRaw", "NO"]
    app.launch()
    let doc = app.links["docs/streaming.md"]
    XCTAssertTrue(doc.waitForExistence(timeout: 10))
    XCTAssertTrue(app.links["src/stream/flush.ts:42"].exists)
    XCTAssertFalse(app.links["src/stream/"].exists, "a folder is no link on the phone")
    XCTAssertFalse(app.links["src/stream/legacy.ts"].exists, "a file that does not exist is no link")
    doc.tap()
    XCTAssertTrue(app.staticTexts["Streaming replies"].waitForExistence(timeout: 8), "Markdown is rendered")
    app.buttons["Raw"].tap()
    XCTAssertTrue(app.staticTexts["# Streaming replies"].waitForExistence(timeout: 5), "Raw shows the text")
    app.buttons["Close"].tap()
    let code = app.links["src/stream/flush.ts:42"]
    XCTAssertTrue(code.waitForExistence(timeout: 5))
    code.tap()
    XCTAssertTrue(app.staticTexts["    await this.flush()"].waitForExistence(timeout: 8), "the code, at its line")
  }
}
