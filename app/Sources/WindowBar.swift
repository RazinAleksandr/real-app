// The main window has one bar, as VS Code does: the page's own (.titlebar in web/src/styles.css). The system title bar
// is transparent and empty above it, and the window's buttons (close, minimise, zoom) stand in the page's bar, in its
// middle at every interface zoom. This file places them, tells the page how much room they take, and moves the window
// when the page says an empty place in the bar was pressed (bridge message `windowDrag`).
import AppKit
import WebKit

/// The main window's page: it remembers the last press, which a window drag starts from, and takes the first press on
/// the bar of a window that is not active.
final class MainWebView: FileDropWebView {
    weak var bar: WindowBar?
    private(set) var lastPress: NSEvent?

    override func mouseDown(with event: NSEvent) {
        lastPress = event
        if bar?.takesPress(event) == true { return }
        super.mouseDown(with: event)
    }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool {
        if let event, bar?.contains(event) == true { return true }
        return super.acceptsFirstMouse(for: event)
    }
}

@MainActor
final class WindowBar {
    /// The bar's height in the page's own pixels: .titlebar in styles.css, BAR in app.js.
    static let height: CGFloat = 32
    /// From the window's edge to the first button, and from the last one to the page's first icon, in points.
    static let edge: CGFloat = 9
    static let gap: CGFloat = 12

    enum DoubleClick: Equatable { case zoom, minimize, nothing }

    /// Whether the page answers presses by itself; until then the bar moves the window here.
    var pageIsUp: () -> Bool = { false }
    /// Replaced in the self-test.
    var drag: (NSEvent) -> Void
    var isPressed: () -> Bool = { NSEvent.pressedMouseButtons & 1 == 1 }

    private let window: NSWindow
    private let webView: WKWebView
    private var zoom: CGFloat = 1
    private var fullScreen = false
    private var told: String?

    init(window: NSWindow, webView: WKWebView) {
        self.window = window
        self.webView = webView
        drag = { [weak window] in window?.performDrag(with: $0) }
        window.titlebarAppearsTransparent = true // WebKit then draws the page up to the window's edge
        window.titleVisibility = .hidden // the title itself stays for the Dock, the Window menu and Mission Control
        (webView as? MainWebView)?.bar = self
        update()
    }

    func setZoom(_ level: CGFloat) {
        zoom = level
        update()
    }

    /// The buttons of a window that is not active are faint: drawn for the Mac's theme, they are lost on a page that has
    /// the other one. Only the buttons: the page itself asks the window which theme the Mac has.
    func setTheme(dark: Bool) {
        window.standardWindowButton(.closeButton)?.superview?.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    }

    /// In full screen macOS keeps the buttons in a bar of its own that comes down with the menu bar: that one is opaque
    /// and named, and the page gets the room back.
    func setFullScreen(_ on: Bool) {
        fullScreen = on
        window.titlebarAppearsTransparent = !on
        window.titleVisibility = on ? .visible : .hidden
        update()
    }

    /// Puts the buttons in the middle of the bar. AppKit lays them out again on its own terms (a resize, full screen,
    /// another title), so this runs after each event and changes only what is off.
    func update() {
        let buttons = [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton].compactMap(window.standardWindowButton)
        guard buttons.count == 3, let titlebar = buttons[0].superview, let container = titlebar.superview else { return }
        if !fullScreen, !window.styleMask.contains(.fullScreen) {
            let height = Self.height * zoom
            let frame = NSRect(x: container.frame.minX, y: window.frame.height - height, width: container.frame.width, height: height)
            if container.frame != frame { container.frame = frame }
            let step = buttons[1].frame.minX - buttons[0].frame.minX
            for (i, button) in buttons.enumerated() {
                let origin = NSPoint(x: Self.edge + CGFloat(i) * step, y: ((height - button.frame.height) / 2).rounded())
                if button.frame.origin != origin { button.setFrameOrigin(origin) }
            }
        }
        tell(room: fullScreen ? 0 : (buttons[2].frame.maxX + Self.gap) / zoom)
    }

    /// The room on the left, in page pixels, as `--lights` and `data-lights` on the page's root (styles.css): set
    /// before anything is drawn, on this page and on the next one.
    private func tell(room: CGFloat) {
        let value = String(format: "%.1fpx", locale: Locale(identifier: "en_US_POSIX"), room)
        let script = "(r => { r.toggleAttribute('data-lights', \(room > 0)); r.style.setProperty('--lights', '\(value)'); })(document.documentElement)"
        guard script != told else { return }
        told = script
        let scripts = webView.configuration.userContentController
        scripts.removeAllUserScripts() // this one is the only one
        scripts.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        webView.evaluateJavaScript(script + "; 0")
    }

    // MARK: Moving the window

    func contains(_ event: NSEvent) -> Bool {
        window.frame.height - event.locationInWindow.y < Self.height * zoom
    }

    /// A press on the bar while there is no page to ask (starting, or no server): the whole bar is empty.
    func takesPress(_ event: NSEvent) -> Bool {
        guard contains(event), !pageIsUp() else { return false }
        move(from: event)
        return true
    }

    /// `windowDrag`: the page was pressed on an empty place in its bar. The message comes a moment after the press.
    func pagePressed() {
        guard let press = (webView as? MainWebView)?.lastPress else { return }
        move(from: press)
    }

    private func move(from press: NSEvent) {
        guard !fullScreen else { return }
        if press.clickCount == 2 {
            switch Self.doubleClick(UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick")) {
            case .zoom: window.performZoom(nil)
            case .minimize: window.performMiniaturize(nil)
            case .nothing: break
            }
        } else if isPressed() { // a short click may be over by now
            drag(press)
        }
    }

    /// System Settings → Desktop & Dock → Double-click a window's title bar to…
    static func doubleClick(_ setting: String?) -> DoubleClick {
        switch setting {
        case "Minimize": return .minimize
        case "None": return .nothing
        default: return .zoom // "Maximize", "Fill", or never chosen
        }
    }
}
