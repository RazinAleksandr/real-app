// The native ↔ web bridge (APP.md "Native ↔ web bridge"). Each web view has its own bridge:
// - web → native: typed messages posted to `window.webkit.messageHandlers.orbit`, accepted only from the main
//   frame of a page served by the local Orbit server;
// - native → web: calls into `window.orbitApp`, queued until the page posts {type:'ready'}.
import WebKit

/// A handoff is an opaque link. Only the server interprets its repository and encrypted snapshot.
func isShareLink(_ url: URL) -> Bool {
    url.scheme == "realhandoff" && url.host == "open" && url.user == nil && url.password == nil
        && url.port == nil && url.absoluteString.utf8.count <= 2500 && url.pathComponents.count == 3 && url.fragment?.count == 43
}

/// What the page may ask of the updater.
enum UpdateAction: String, Sendable {
    case check, download, install, notes
}

/// How the page is laid out (View → Mobile Layout).
struct PageLayout: Equatable, Sendable {
    var mobile = false
    /// Under 768 px the page is always mobile.
    var narrow = false
}

/// A message the page posts to the native side.
enum BridgeMessage: Equatable, Sendable {
    case enterSpace(spaceId: String)
    case closeSpace(spaceId: String)
    case openAgent(agentId: String, draft: String?, viewOnly: Bool = false)
    case closePalette
    case copyShareLink(String)
    /// Settings tab: zoom in, out or back to 100 %.
    case zoom(ZoomAction)
    /// Updates (Updater.swift): check, download, install (restart) or open the release notes.
    case update(UpdateAction)
    /// New Space → Choose…: the folder picker; the answer goes back as folderPicked(requestId, path).
    case pickFolder(requestId: String, start: String?, message: String? = nil)
    /// A file link in a chat (FilePreview.swift): a click shows it in Quick Look, ⌘-click opens it in its app.
    case previewFile(path: String)
    case openFile(path: String)
    /// A folder link in a chat: a click opens it in Finder.
    case openFolder(path: String)
    /// The page's layout, for View → Mobile Layout: its checkmark, and whether the window is too narrow for another one.
    case layout(PageLayout)
    /// An empty place in the page's bar was pressed: move the window, or on a double click what the Mac does (WindowBar.swift).
    case windowDrag
    /// The page's theme: the window's buttons are drawn for it.
    case theme(dark: Bool)
    /// Settings → Keyboard Shortcuts: change the palette's shortcut over any app, turn it off or back to ⌥Space.
    case paletteShortcut(ShortcutChange)
    /// The page can send feedback (the server knows where to): Help has Send Feedback…, else the two ways to report.
    case feedback(on: Bool)
    /// Settings → App Icon: wear this one (AppIcon.swift).
    case appIcon(id: String)
    /// The page booted. The palette panel sends page = "palette", the main window none.
    case ready(page: String?)
    /// A window in the Space's Windows list: show it (switch to its desktop, raise it) or go to desktop n.
    case showSpaceWindow(spaceId: String, desktop: Int, wid: Int?)
    /// Remove from Space, or Undo of "X is now in Space": the window stays where it is, out of the Space.
    case removeSpaceWindow(spaceId: String, wid: Int)
    /// The buttons of Enter's message: open the Accessibility settings; close the Space and enter it on its own desktops.
    case grantAccessibility
    case moveSpaceToDesktops(spaceId: String)

    /// Parses a posted value; nil for unknown types or missing fields.
    init?(body: Any) {
        guard let fields = body as? [String: Any], let type = fields["type"] as? String else { return nil }
        func text(_ key: String) -> String? {
            guard let value = fields[key] as? String, !value.isEmpty else { return nil }
            return value
        }
        func number(_ key: String) -> Int? { (fields[key] as? NSNumber).map(\.intValue) }
        switch type {
        case "enterSpace":
            guard let id = text("spaceId") else { return nil }
            self = .enterSpace(spaceId: id)
        case "closeSpace":
            guard let id = text("spaceId") else { return nil }
            self = .closeSpace(spaceId: id)
        case "openAgent":
            guard let id = text("agentId") else { return nil }
            self = .openAgent(agentId: id, draft: text("draft"), viewOnly: fields["viewOnly"] as? Bool ?? false)
        case "copyShareLink":
            guard let link = text("link"), let url = URL(string: link), isShareLink(url) else { return nil }
            self = .copyShareLink(link)
        case "closePalette":
            self = .closePalette
        case "zoom":
            guard let action = text("action").flatMap(ZoomAction.init(rawValue:)) else { return nil }
            self = .zoom(action)
        case "update":
            guard let action = text("action").flatMap(UpdateAction.init(rawValue:)) else { return nil }
            self = .update(action)
        case "pickFolder":
            guard let id = text("requestId") else { return nil }
            self = .pickFolder(requestId: id, start: text("start"), message: text("message"))
        case "previewFile":
            guard let path = text("path") else { return nil }
            self = .previewFile(path: path)
        case "openFile":
            guard let path = text("path") else { return nil }
            self = .openFile(path: path)
        case "openFolder":
            guard let path = text("path") else { return nil }
            self = .openFolder(path: path)
        case "layout":
            guard let mobile = fields["mobile"] as? Bool, let narrow = fields["narrow"] as? Bool else { return nil }
            self = .layout(PageLayout(mobile: mobile, narrow: narrow))
        case "windowDrag":
            self = .windowDrag
        case "theme":
            guard let dark = fields["dark"] as? Bool else { return nil }
            self = .theme(dark: dark)
        case "feedback":
            guard let on = fields["on"] as? Bool else { return nil }
            self = .feedback(on: on)
        case "paletteShortcut":
            switch text("action") {
            case "set":
                guard let code = text("code") else { return nil }
                func flag(_ key: String) -> Bool { fields[key] as? Bool ?? false }
                let combo = KeyCombo(code: code, command: flag("meta"), option: flag("alt"), control: flag("ctrl"), shift: flag("shift"))
                self = .paletteShortcut(combo.map(ShortcutChange.set) ?? .unsupported)
            case "off": self = .paletteShortcut(.off)
            case "reset": self = .paletteShortcut(.reset)
            default: return nil
            }
        case "appIcon":
            guard let id = text("id") else { return nil }
            self = .appIcon(id: id)
        case "ready":
            self = .ready(page: text("page"))
        case "showSpaceWindow":
            guard let id = text("spaceId"), let desktop = number("desktop"), desktop > 0 else { return nil }
            self = .showSpaceWindow(spaceId: id, desktop: desktop, wid: number("wid"))
        case "removeSpaceWindow":
            guard let id = text("spaceId"), let wid = number("wid") else { return nil }
            self = .removeSpaceWindow(spaceId: id, wid: wid)
        case "grantAccessibility":
            self = .grantAccessibility
        case "moveSpaceToDesktops":
            guard let id = text("spaceId") else { return nil }
            self = .moveSpaceToDesktops(spaceId: id)
        default:
            return nil
        }
    }
}

/// One call into `window.orbitApp`, as JavaScript. Arguments are JSON-encoded, so any text is safe to pass.
struct BridgeCall: Equatable, Sendable {
    let method: String
    let script: String

    private init(_ method: String, _ arguments: [String]) {
        self.method = method
        script = "window.orbitApp && window.orbitApp.\(method)(\(arguments.joined(separator: ", ")))"
    }

    private static func json<T: Encodable>(_ value: T) -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes, .sortedKeys]
        guard let data = try? encoder.encode(value) else { return "null" }
        return String(decoding: data, as: UTF8.self)
    }

    static func openAgent(_ agentId: String, draft: String?, viewOnly: Bool = false) -> BridgeCall {
        struct Options: Encodable {
            let draft: String?
            let viewOnly: Bool?
        }
        return BridgeCall("openAgent", [json(agentId), json(Options(draft: draft, viewOnly: viewOnly ? true : nil))])
    }

    static func openNote(_ id: String) -> BridgeCall { BridgeCall("openNote", [json(id)]) }
    /// A moment's notification was clicked: the page opens the moment's chat with its card (or the panel on an idea).
    static func openSuggestion(_ id: String) -> BridgeCall { BridgeCall("openSuggestion", [json(id)]) }

    static func openShareLink(_ link: String) -> BridgeCall {
        BridgeCall("openShareLink", [json(link)])
    }

    static func selectSpace(_ spaceId: String) -> BridgeCall {
        BridgeCall("selectSpace", [json(spaceId)])
    }

    static func openMap(_ spaceId: String?) -> BridgeCall {
        BridgeCall("openMap", spaceId.map { [json($0)] } ?? [])
    }

    static func openPalette() -> BridgeCall {
        BridgeCall("openPalette", [])
    }

    static func openSettings() -> BridgeCall {
        BridgeCall("openSettings", [])
    }

    /// View → Mobile Layout: to the mobile layout, or back to the desktop one.
    static func switchLayout() -> BridgeCall {
        BridgeCall("switchLayout", [])
    }

    /// The zoom level (1 = 100 %); `announce` when the user just changed it, so the page shows it for a moment.
    static func zoomChanged(_ level: Double, announce: Bool) -> BridgeCall {
        struct Options: Encodable { let announce: Bool }
        return BridgeCall("zoomChanged", [json(level), json(Options(announce: announce))])
    }

    /// Files dragged onto the window: their paths and the drop point in page pixels (FileDrop.swift).
    static func dropFiles(_ paths: [String], at point: CGPoint) -> BridgeCall {
        struct At: Encodable { let x: Double; let y: Double }
        return BridgeCall("dropFiles", [json(paths), json(At(x: Double(point.x), y: Double(point.y)))])
    }

    /// The folder the user picked for pickFolder (nil: cancelled).
    static func folderPicked(requestId: String, path: String?) -> BridgeCall {
        struct Result: Encodable {
            let requestId: String
            let path: String?
            func encode(to encoder: Encoder) throws { // path: null when cancelled, not left out
                var c = encoder.container(keyedBy: CodingKeys.self)
                try c.encode(requestId, forKey: .requestId)
                try c.encode(path, forKey: .path)
            }
            enum CodingKeys: String, CodingKey { case requestId, path }
        }
        return BridgeCall("folderPicked", [json(Result(requestId: requestId, path: path))])
    }

    /// The update state (Updater.swift) for Settings → About and the update toasts.
    static func updateState(_ state: UpdateState) -> BridgeCall {
        BridgeCall("updateState", [json(state)])
    }

    /// The palette's shortcut for Settings and the tour: its name ("⌥Space"; none when off), its state
    /// (`registered`, `off` or `taken`) and, after a change that was refused or while another app holds it, why.
    static func paletteShortcut(name: String?, state: PaletteShortcut.State, message: String?) -> BridgeCall {
        struct Shortcut: Encodable { let name: String?; let state: String; let message: String? }
        return BridgeCall("paletteShortcut", [json(Shortcut(name: name, state: state.rawValue, message: message))])
    }

    /// The icon Real wears, for Settings → App Icon.
    static func appIcon(_ id: String) -> BridgeCall { BridgeCall("appIcon", [json(id)]) }

    /// The user moved a window onto a Space's desktop: the page offers Undo.
    static func spaceWindowAdded(spaceId: String, wid: Int, title: String, app: String) -> BridgeCall {
        struct Added: Encodable { let spaceId: String; let wid: Int; let title: String; let app: String }
        return BridgeCall("spaceWindowAdded", [json(Added(spaceId: spaceId, wid: wid, title: title, app: app))])
    }

    static func spaceEvent(spaceId: String, phase: SpacePhase, message: String, action: String? = nil) -> BridgeCall {
        struct Event: Encodable { let spaceId: String; let phase: String; let message: String; let action: String? }
        return BridgeCall("spaceEvent", [json(Event(spaceId: spaceId, phase: phase.rawValue, message: message, action: action))])
    }
}

@MainActor
final class WebBridge {
    static let handlerName = "orbit"
    static let queueLimit = 64

    var onMessage: ((BridgeMessage) -> Void)?
    private(set) var isReady = false
    /// How the current page became ready: "ready" (posted, with its page field) or "probe" (fallback). Diagnostics.
    private(set) var readiness: String?
    private(set) var queued: [BridgeCall] = []
    private weak var webView: WKWebView?
    private let endpoint: ServerEndpoint
    private let name: String

    init(name: String, endpoint: ServerEndpoint) {
        self.name = name
        self.endpoint = endpoint
    }

    /// Registers the "orbit" handler through a weak proxy: WKUserContentController retains its handlers, and the
    /// bridge must not keep its own web view alive.
    func install(in configuration: WKWebViewConfiguration) {
        configuration.userContentController.add(WeakScriptMessageHandler(self), name: Self.handlerName)
    }

    func attach(_ webView: WKWebView) {
        self.webView = webView
    }

    /// Runs `orbitApp.<method>(…)` now if the page is ready, else once it posts {type:'ready'}.
    func call(_ call: BridgeCall) {
        guard isReady else {
            if queued.count >= Self.queueLimit { queued.removeFirst() }
            queued.append(call)
            return
        }
        evaluate(call)
    }

    /// A navigation started: calls wait for the new page's 'ready'.
    func pageWillLoad() {
        isReady = false
        readiness = nil
    }

    /// Fallback for a page that registers `window.orbitApp` but never posts 'ready'.
    func pageDidFinishLoad() {
        guard !isReady, let webView else { return }
        webView.evaluateJavaScript("typeof window.orbitApp") { [weak self] result, _ in
            MainActor.assumeIsolated {
                guard let self, !self.isReady, (result as? String) == "object" else { return }
                Log.bridge.info("\(self.name): orbitApp present without 'ready'; flushing")
                self.readiness = "probe"
                self.markReady()
            }
        }
    }

    fileprivate func receive(_ message: WKScriptMessage) {
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame,
              endpoint.isOwnOrigin(scheme: origin.protocol, host: origin.host, port: origin.port) else {
            Log.bridge.error("\(self.name): ignored a message from \(origin.protocol)://\(origin.host):\(origin.port)")
            return
        }
        guard let parsed = BridgeMessage(body: message.body) else {
            Log.bridge.error("\(self.name): ignored a malformed message")
            return
        }
        if case .ready(let page) = parsed {
            readiness = "ready(page: \(page ?? "-"))"
            markReady()
        }
        onMessage?(parsed)
    }

    private func markReady() {
        isReady = true
        let pending = queued
        queued.removeAll()
        pending.forEach(evaluate)
    }

    /// Real is quitting: asks the page to save what it has not saved yet (`orbitApp.saveAll()`, a Promise; a WKWebView
    /// page gets no pagehide when the app quits) and waits for its answer `{saved, failed}`, at most `timeout`
    /// seconds. Nil when the page is not ready, has no saveAll, fails or is too slow: Quit goes on either way.
    func saveAll(timeout: TimeInterval) async -> [String: Any]? {
        await ask("saveAll", timeout: timeout)
    }

    /// Help → Report a Problem…: the bug form's address from the page (`orbitApp.problemReportUrl()`), or nil.
    func problemReportURL(timeout: TimeInterval) async -> String? {
        await ask("problemReportUrl", timeout: timeout)
    }

    /// Help → Send Feedback…: the page opens its window (`orbitApp.openFeedback()`). False when it is not there or cannot.
    func openFeedback(timeout: TimeInterval) async -> Bool {
        await ask("openFeedback", timeout: timeout) ?? false
    }

    /// Calls a method of `orbitApp` that returns a value and waits for it, at most `timeout` seconds.
    private func ask<Value>(_ method: String, timeout: TimeInterval) async -> Value? {
        guard isReady, let webView else { return nil }
        let script = "return window.orbitApp && window.orbitApp.\(method) ? await window.orbitApp.\(method)() : null"
        let once = Once()
        return await withCheckedContinuation { (continuation: CheckedContinuation<Value?, Never>) in
            let finish: @MainActor (Value?) -> Void = { value in
                guard !once.done else { return }
                once.done = true
                continuation.resume(returning: value)
            }
            webView.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { result in
                MainActor.assumeIsolated { finish((try? result.get()) as? Value) }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + timeout) {
                MainActor.assumeIsolated { finish(nil) }
            }
        }
    }

    private func evaluate(_ call: BridgeCall) {
        guard let webView else { return }
        let name = self.name
        webView.evaluateJavaScript(call.script) { _, error in
            if let error { Log.bridge.error("\(name): orbitApp.\(call.method) failed: \(error.localizedDescription)") }
        }
    }
}

/// Whether a wait (`ask`) has been answered: by the page or by its timeout, whichever comes first.
@MainActor
private final class Once {
    var done = false
}

/// Forwards script messages to a bridge without retaining it, which breaks the cycle
/// web view → configuration → user content controller → handler → bridge → web view.
@MainActor
private final class WeakScriptMessageHandler: NSObject, WKScriptMessageHandler {
    weak var target: WebBridge?

    init(_ target: WebBridge) {
        self.target = target
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.receive(message)
    }
}

enum WebViews {
    /// A configuration for an Orbit page with its bridge installed. Every web view uses the default data store,
    /// so the main window and the palette share localStorage (the theme) for the same origin.
    @MainActor
    static func configuration(bridge: WebBridge) -> WKWebViewConfiguration {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.applicationNameForUserAgent = "OrbitApp/\(Bundle.main.shortVersion)"
        bridge.install(in: configuration)
        return configuration
    }

    /// `acceptsFiles`: the main window's view: files dragged in from Finder go to the page by path (FileDrop.swift), and
    /// its bar moves the window (WindowBar.swift).
    @MainActor
    static func make(bridge: WebBridge, acceptsFiles: Bool = false) -> WKWebView {
        let webView: WKWebView
        if acceptsFiles {
            let dropView = MainWebView(frame: .zero, configuration: configuration(bridge: bridge))
            dropView.onDropFiles = { [weak bridge] paths, point in bridge?.call(.dropFiles(paths, at: point)) }
            webView = dropView
        } else {
            webView = WKWebView(frame: .zero, configuration: configuration(bridge: bridge))
        }
        webView.allowsBackForwardNavigationGestures = false
        webView.isInspectable = true
        bridge.attach(webView)
        return webView
    }
}

extension Bundle {
    var shortVersion: String { (object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String) ?? "dev" }
}
