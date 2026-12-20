// The main window: one WKWebView with the Orbit UI up to the window's edges (WindowBar.swift: its one bar). Closing it
// hides it (the app stays in the menu bar); links that leave the app open in the default browser.
import AppKit
import WebKit

@MainActor
final class MainWindowController: NSObject, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
    /// Narrow enough that the web UI's phone layout (below 768 CSS px) is reachable at every interface zoom, down to
    /// 50 %: at 75 % a 640-point minimum kept the window at 853 CSS px, so it never switched.
    static let minWidth: CGFloat = 360

    private enum Content: Equatable { case placeholder, app, failed }

    let bridge: WebBridge
    let webView: WKWebView
    /// Fires after the window was shown, closed, minimised or restored (for the activation policy).
    var onVisibilityChange: (() -> Void)?

    private let window: NSWindow
    private let bar: WindowBar
    private let endpoint: ServerEndpoint
    private var content: Content = .placeholder

    init(endpoint: ServerEndpoint) {
        self.endpoint = endpoint
        bridge = WebBridge(name: "main", endpoint: endpoint)
        webView = WebViews.make(bridge: bridge, acceptsFiles: true)
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                          backing: .buffered, defer: false)
        window.title = "Real"
        window.contentView = webView
        bar = WindowBar(window: window, webView: webView)
        super.init()
        bar.pageIsUp = { [weak self] in self?.content == .app && self?.bridge.isReady == true }
        window.tabbingMode = .disallowed
        window.isReleasedWhenClosed = false
        window.minSize = NSSize(width: Self.minWidth, height: 420)
        window.delegate = self
        if !window.setFrameUsingName("Orbit-home") { window.center() }
        window.setFrameAutosaveName("Orbit-home")
        webView.navigationDelegate = self
        webView.uiDelegate = self
        showMessage("Starting Real…")
    }

    /// Interface zoom (InterfaceZoom): WebKit's page zoom, as ⌘+ / ⌘− do in Safari.
    func setZoom(_ level: Double) {
        webView.pageZoom = level
        bar.setZoom(level)
    }

    /// The page was pressed on an empty place in its bar.
    func barPressed() { bar.pagePressed() }
    func setTheme(dark: Bool) { bar.setTheme(dark: dark) }

    /// On screen or in the Dock.
    var isShown: Bool { window.isVisible || window.isMiniaturized }
    var isKey: Bool { window.isKeyWindow }
    var isAppLoaded: Bool { content == .app }
    var currentURL: URL? { webView.url }

    func show() {
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.makeKeyAndOrderFront(nil)
        NSApp.activateApp()
        onVisibilityChange?()
    }

    /// The folder picker as a sheet on this window (New Space → Choose…). `start`: a path or ~/path to open in.
    func pickFolder(start: String?, message: String? = nil, done: @escaping (URL?) -> Void) {
        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.canCreateDirectories = true
        panel.allowsMultipleSelection = false
        panel.prompt = "Choose"
        panel.message = message ?? "The Space's folder: the folders inside it are its projects."
        if let start, !start.isEmpty {
            let url = URL(fileURLWithPath: (start as NSString).expandingTildeInPath, isDirectory: true)
            var isDir: ObjCBool = false
            if FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir), isDir.boolValue { panel.directoryURL = url }
        }
        show()
        panel.beginSheetModal(for: window) { response in done(response == .OK ? panel.url : nil) }
    }

    /// Puts the window on screen without activating the app or taking key status (`--ui-smoke`).
    func showBehindOtherWindows() {
        window.orderBack(nil)
    }

    /// Loads the UI unless it is already loaded (e.g. the server came back after the page failed).
    func loadAppIfNeeded() {
        guard content != .app || webView.url == nil else { return }
        content = .app
        webView.load(URLRequest(url: endpoint.origin))
    }

    func reload() {
        if content == .app, webView.url != nil { webView.reload() } else { loadAppIfNeeded() }
    }

    /// Shows a status page while no server answers. Keeps a loaded UI: it reconnects by itself.
    func showServerProblem(_ text: String, logPath: String?) {
        guard content != .app else { return }
        showMessage(text, detail: logPath.map { "Log: \($0) · ⌘R retries" }, isError: true)
    }

    private func showMessage(_ text: String, detail: String? = nil, isError: Bool = false) {
        content = isError ? .failed : .placeholder
        let escape: (String) -> String = {
            $0.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
                .replacingOccurrences(of: ">", with: "&gt;")
        }
        let detailHTML = detail.map { "<p class=d>\(escape($0))</p>" } ?? ""
        let html = """
        <!doctype html><html><head><meta charset=utf-8><meta name=color-scheme content="light dark"><style>
        html,body{height:100%;margin:0}body{display:flex;flex-direction:column;align-items:center;justify-content:center;
        font:13px -apple-system,system-ui;color:#888;-webkit-user-select:text}p{margin:4px 24px;text-align:center}
        .d{font:11px ui-monospace,Menlo;opacity:.8}</style></head><body><p>\(escape(text))</p>\(detailHTML)</body></html>
        """
        webView.loadHTMLString(html, baseURL: nil)
    }

    // MARK: NSWindowDelegate

    func windowWillClose(_ notification: Notification) {
        // isVisible flips after this returns.
        DispatchQueue.main.async { [weak self] in self?.onVisibilityChange?() }
    }

    func windowDidMiniaturize(_ notification: Notification) { onVisibilityChange?() }
    func windowDidDeminiaturize(_ notification: Notification) { onVisibilityChange?() }

    func windowDidResize(_ notification: Notification) { bar.update() }
    func windowDidUpdate(_ notification: Notification) { bar.update() }
    func windowWillEnterFullScreen(_ notification: Notification) { bar.setFullScreen(true) }
    func windowDidFailToEnterFullScreen(_ window: NSWindow) { bar.setFullScreen(false) }
    func windowDidExitFullScreen(_ notification: Notification) { bar.setFullScreen(false) }

    // MARK: WKNavigationDelegate

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        bridge.pageWillLoad()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        bridge.pageDidFinishLoad()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard content == .app, (error as NSError).code != NSURLErrorCancelled else { return }
        Log.app.error("main page failed to load: \(error.localizedDescription)")
        showMessage("Cannot reach the Real server.", detail: "\(error.localizedDescription) · ⌘R retries", isError: true)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        Log.app.error("main web content process terminated; reloading")
        reload()
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        if let url = navigationAction.request.url, ExternalLinks.shouldOpenExternally(url, from: navigationAction,
                                                                                    endpoint: endpoint) {
            NSWorkspace.shared.open(url)
            return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }

    // MARK: WKUIDelegate

    /// target=_blank and window.open: the default browser.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url, url.scheme != "about" { NSWorkspace.shared.open(url) }
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor @Sendable () -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.beginSheetModal(for: window) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor @Sendable (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        alert.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping @MainActor @Sendable (String?) -> Void) {
        let alert = NSAlert()
        alert.messageText = prompt
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
        field.stringValue = defaultText ?? ""
        alert.accessoryView = field
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        alert.window.initialFirstResponder = field
        alert.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn ? field.stringValue : nil) }
    }

    /// <input type=file> (the Journal's photo button): the Open panel, as a sheet on the window.
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping @MainActor @Sendable ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
    }

    /// The Journal's voice notes: the microphone for Real's own page only (macOS asks once, NSMicrophoneUsageDescription).
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo,
                 type: WKMediaCaptureType, decisionHandler: @escaping @MainActor @Sendable (WKPermissionDecision) -> Void) {
        decisionHandler(MediaCapture.decision(scheme: origin.protocol, host: origin.host, port: origin.port,
                                              microphoneOnly: type == .microphone, endpoint: endpoint))
    }
}

enum MediaCapture {
    /// The microphone, asked for by a page of this server: granted; the camera, or any other page: denied.
    static func decision(scheme: String, host: String, port: Int, microphoneOnly: Bool, endpoint: ServerEndpoint) -> WKPermissionDecision {
        let effectivePort = port == 0 ? (scheme == "https" ? 443 : 80) : port
        return microphoneOnly && endpoint.isOwnOrigin(scheme: scheme, host: host, port: effectivePort) ? .grant : .deny
    }
}

enum ExternalLinks {
    /// A user-clicked link in the main frame that leaves the Orbit server opens in the browser.
    @MainActor
    static func shouldOpenExternally(_ url: URL, from action: WKNavigationAction, endpoint: ServerEndpoint) -> Bool {
        guard action.navigationType == .linkActivated, action.targetFrame?.isMainFrame ?? true else { return false }
        guard let scheme = url.scheme?.lowercased() else { return false }
        if scheme == "http" || scheme == "https" {
            return !endpoint.isOwnOrigin(scheme: scheme, host: url.host ?? "", port: url.port ?? 80)
        }
        return isShareLink(url) || scheme == "mailto" || scheme == "vscode" || scheme == "x-apple.systempreferences"
    }
}
