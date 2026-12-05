// The palette panel (⌥Space from anywhere): a floating, borderless, transparent panel with a web view on
// /?palette=1. The page draws its own 12 px rounded card; the panel adds the rounded mask and the shadow.
// It takes keyboard focus when shown and hands it back to the previous app when hidden.
import AppKit
import WebKit

/// A borderless panel that can become key (borderless windows cannot by default) and reports Esc.
final class PalettePanelWindow: NSPanel {
    var onCancel: (() -> Void)?

    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }

    /// Esc that the page did not handle itself.
    override func cancelOperation(_ sender: Any?) { onCancel?() }
}

@MainActor
final class PaletteController: NSObject, NSWindowDelegate, WKNavigationDelegate {
    static let size = NSSize(width: 680, height: 440)
    static let cornerRadius: CGFloat = 12

    let bridge: WebBridge
    private let panel: PalettePanelWindow
    private let webView: WKWebView
    private let endpoint: ServerEndpoint
    private var previousApp: NSRunningApplication?
    private var isLoaded = false
    private var shownAt = Date.distantPast

    init(endpoint: ServerEndpoint) {
        self.endpoint = endpoint
        bridge = WebBridge(name: "palette", endpoint: endpoint)
        webView = WebViews.make(bridge: bridge)
        panel = PalettePanelWindow(contentRect: NSRect(origin: .zero, size: Self.size),
                                   styleMask: [.borderless, .fullSizeContentView],
                                   backing: .buffered, defer: true)
        super.init()

        panel.isFloatingPanel = true
        panel.level = .floating
        panel.collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary, .transient, .ignoresCycle]
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.animationBehavior = .utilityWindow
        panel.delegate = self
        panel.onCancel = { [weak self] in self?.hide(restoreFocus: true) }

        Self.makeTransparent(webView)
        webView.navigationDelegate = self
        let container = NSView(frame: NSRect(origin: .zero, size: Self.size))
        container.wantsLayer = true
        container.layer?.cornerRadius = Self.cornerRadius
        container.layer?.cornerCurve = .continuous
        container.layer?.masksToBounds = true
        webView.frame = container.bounds
        webView.autoresizingMask = [.width, .height]
        container.addSubview(webView)
        panel.contentView = container
    }

    var isVisible: Bool { panel.isVisible }

    /// Interface zoom: the page zooms and the panel grows with it, so the card keeps its layout.
    private var zoom: Double = 1
    func setZoom(_ level: Double) {
        zoom = level
        webView.pageZoom = level
        panel.contentView?.layer?.cornerRadius = Self.cornerRadius * level // the page's card corners zoom too
        if panel.isVisible { panel.setFrame(Self.frame(on: panel.screen, zoom: level), display: true) }
    }

    /// Loads the page ahead of time so ⌥Space shows it instantly.
    func preload() {
        guard !isLoaded else { return }
        isLoaded = true
        webView.load(URLRequest(url: endpoint.paletteURL))
    }

    func toggle() {
        if panel.isVisible { hide(restoreFocus: true) } else { show() }
    }

    func show() {
        if !panel.isVisible {
            let front = NSWorkspace.shared.frontmostApplication
            previousApp = front?.processIdentifier == ProcessInfo.processInfo.processIdentifier ? nil : front
        }
        preload()
        shownAt = Date()
        panel.setFrame(Self.frame(on: Self.activeScreen(), zoom: zoom), display: false)
        NSApp.activateApp()
        panel.makeKeyAndOrderFront(nil)
        panel.makeFirstResponder(webView)
        panel.invalidateShadow()
        bridge.call(.openPalette()) // the page resets and focuses its input
    }

    /// Hides the panel. `restoreFocus` returns the keyboard to the app that was in front before (Esc, ⌥Space);
    /// it is false when the panel hands over to the main window or the user clicked elsewhere.
    func hide(restoreFocus: Bool) {
        guard panel.isVisible else { return }
        panel.orderOut(nil)
        if restoreFocus, let app = previousApp, !app.isTerminated {
            if #available(macOS 14.0, *) { app.activate() } else { app.activate(options: []) }
        }
        previousApp = nil
    }

    // MARK: NSWindowDelegate

    func windowDidResignKey(_ notification: Notification) {
        // While the app activates, AppKit may hand key status back to the window that had it before; keep the panel.
        if Date().timeIntervalSince(shownAt) < 0.5, NSApp.isActive || NSApp.keyWindow == nil {
            DispatchQueue.main.async { [weak self] in
                guard let self, self.panel.isVisible else { return }
                self.panel.makeKeyAndOrderFront(nil)
            }
            return
        }
        hide(restoreFocus: false) // focus already went where the user clicked
    }

    // MARK: WKNavigationDelegate

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        bridge.pageWillLoad()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        bridge.pageDidFinishLoad()
        panel.invalidateShadow()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        isLoaded = false // try again on the next show or when the server is back
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        isLoaded = false
        if panel.isVisible { preload() }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        if let url = navigationAction.request.url,
           ExternalLinks.shouldOpenExternally(url, from: navigationAction, endpoint: endpoint) {
            NSWorkspace.shared.open(url)
            return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }

    // MARK: Layout

    /// The screen with the mouse pointer: the one the user is looking at.
    static func activeScreen() -> NSScreen? {
        let mouse = NSEvent.mouseLocation
        return NSScreen.screens.first { NSMouseInRect(mouse, $0.frame, false) } ?? NSScreen.main
    }

    /// Centred horizontally, a little above the vertical centre, inside the visible frame; scaled by the zoom but
    /// never larger than the screen.
    static func frame(on screen: NSScreen?, zoom: Double = 1) -> NSRect {
        let wanted = NSSize(width: (Self.size.width * zoom).rounded(), height: (Self.size.height * zoom).rounded())
        guard let visible = screen?.visibleFrame else { return NSRect(origin: .zero, size: wanted) }
        let size = NSSize(width: min(wanted.width, visible.width - 40), height: min(wanted.height, visible.height - 40))
        let x = visible.midX - size.width / 2
        let y = min(visible.maxY - size.height, visible.minY + visible.height * 0.58 - size.height / 2)
        return NSRect(x: x.rounded(), y: max(visible.minY, y).rounded(), width: size.width, height: size.height)
    }

    /// No white flash and no opaque backing: the page's transparent margins show the desktop.
    static func makeTransparent(_ webView: WKWebView) {
        if webView.responds(to: NSSelectorFromString("setDrawsBackground:")) {
            webView.setValue(false, forKey: "drawsBackground")
        }
        webView.underPageBackgroundColor = .clear
    }
}
