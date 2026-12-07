// `Orbit --self-test [--port N]`: headless checks of the parts that matter without clicking anything.
// Prints PASS/FAIL/INFO lines and exits 0 when nothing failed. It never creates or removes desktops, never opens
// Space windows and never registers the login item. Server checks: with a healthy server on the port it only
// attaches (dev mode) and reads; without one it starts the bundled server, checks it and stops it again (run it
// with ORBIT_HOME=<scratch> and a free --port so the real server and config are untouched).
import AppKit
import WebKit

/// Runs one async job with the app's run loop going (WebKit needs it), then exits with its result.
@MainActor
final class HeadlessRunner: NSObject, NSApplicationDelegate {
    private let job: @MainActor () async -> Bool

    init(_ job: @escaping @MainActor () async -> Bool) {
        self.job = job
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)
        Task {
            let ok = await job()
            fflush(stdout)
            exit(ok ? 0 : 1)
        }
    }
}

@MainActor
final class SelfTest {
    private let options: LaunchOptions
    private var passed = 0
    private var failed = 0

    init(options: LaunchOptions) {
        self.options = options
    }

    func run() async -> Bool {
        print("Real self-test: \(Bundle.main.bundlePath)")
        testModels()
        testBridgeEncoding()
        testZoom()
        await testPageZoom()
        await testBridgeRoundTrip()
        await testBridgeRejectsForeignPages()
        testBridgeDoesNotRetain()
        await testSpaceController()
        testDesktopsReadOnly()
        testHotKey()
        testLoginItem()
        testQuarantine()
        await testLoginShell()
        await testServer()
        print("\(failed == 0 ? "OK" : "FAILED"): \(passed) passed, \(failed) failed")
        return failed == 0
    }

    // MARK: Output

    private func check(_ name: String, _ condition: Bool, _ detail: @autoclosure () -> String = "") {
        if condition { passed += 1 } else { failed += 1 }
        let extra = detail()
        print("\(condition ? "PASS" : "FAIL")  \(name)\(extra.isEmpty ? "" : " — \(extra)")")
    }

    private func info(_ name: String, _ detail: String) {
        print("INFO  \(name): \(detail)")
    }

    private func section(_ title: String) {
        print("\n== \(title)")
    }

    // MARK: Models

    private func testModels() {
        section("models")
        let spacesJSON = """
        [{"id":"nw","title":"Northwind","windows":{"chromeWindows":2,"vscodeOpen":false,"savedAt":"2026-12-05T16:09:18+00:00"},
          "savedAt":"2026-12-05T16:09:18+00:00"},
         {"id":"re","title":"Research","windows":null,"savedAt":null},
         {"title":"broken, no id"},
         {"id":"other","title":"Other","virtual":true}]
        """
        let spaces = (try? JSONDecoder().decode([Lossy<Space>].self, from: Data(spacesJSON.utf8)))?.compactMap(\.value) ?? []
        check("spaces decode, one malformed entry skipped", spaces.map(\.id) == ["nw", "re", "other"])
        check("open windows / virtual flags", spaces.first?.hasOpenWindows == true && spaces.dropFirst().first?.hasOpenWindows == false
              && spaces.last?.isVirtual == true)
        let saved = spaces.first?.lastSaved
        check("savedAt parses", saved.map { abs($0.timeIntervalSince1970 - 1_796_486_958) < 1 } ?? false, "\(String(describing: saved))")
        let now = Date(timeIntervalSince1970: 1_000_000)
        let ages = [2.0, 12, 300, 7200, 200_000].map { RelativeTime.ago(now.addingTimeInterval(-$0), now: now) }
        check("relative time", ages == ["just now", "12s ago", "5m ago", "2h ago", "2d ago"], ages.joined(separator: ", "))
        let menuText = StatusMenuController.windowState(of: spaces[0], phase: nil, now: saved?.addingTimeInterval(12) ?? now)
        check("menu window state", menuText == "open · saved 12s ago", menuText)

        let agentsFrame = #"{"type":"agents","agents":[{"id":"a1","name":"fix","status":"needs_input","spaceId":"nw"},{"id":"a2","status":"warp"},{"nope":1}]}"#
        if case .agents(let agents) = ServerEvent.decode(Data(agentsFrame.utf8)) {
            check("agents frame decodes leniently", agents.map(\.id) == ["a1", "a2"] && agents[0].status == .needsInput
                  && agents[1].status == .unknown && agents[1].name == "a2")
        } else {
            check("agents frame decodes leniently", false)
        }
        let notifyFrame = #"{"type":"notify","agentId":"a1","kind":"done","name":"fix","reply":"All green."}"#
        check("notify frame decodes", ServerEvent.decode(Data(notifyFrame.utf8))
              == .notify(AgentNotice(agentId: "a1", kind: .done, name: "fix", reply: "All green.")))
        check("unknown frame ignored", ServerEvent.decode(Data(#"{"type":"hello"}"#.utf8)) == nil)

        // "done" notifications only after ≥ 20 s of work (the server's rule).
        let state = AppState()
        let t0 = Date()
        state.setAgents([Agent(id: "a1", name: "fix", spaceId: "nw", status: .working)], now: t0)
        let short = state.record(AgentNotice(agentId: "a1", kind: .done, name: "fix"), now: t0.addingTimeInterval(5))
        state.setAgents([Agent(id: "a1", name: "fix", spaceId: "nw", status: .idle)], now: t0.addingTimeInterval(6))
        state.setAgents([Agent(id: "a1", name: "fix", spaceId: "nw", status: .working)], now: t0.addingTimeInterval(10))
        let long = state.record(AgentNotice(agentId: "a1", kind: .done, name: "fix"), now: t0.addingTimeInterval(40))
        check("done notice gated by work time", !short && long)
        check("recently finished list", state.recentlyFinished(now: t0.addingTimeInterval(41)).map(\.agentId) == ["a1"])
        state.setAgents([Agent(id: "a1", name: "fix", spaceId: "nw", status: .needsInput)])
        let resolved = state.setAgents([Agent(id: "a1", name: "fix", spaceId: "nw", status: .working)])
        check("needs-input resolution reported", resolved == ["a1"] && state.recentlyFinished().isEmpty)
    }

    // MARK: Bridge

    private static let trickyText = "fix \"it\" \\ now\n</script><b>✓ ünï</b>\u{2028}end"

    private func testZoom() {
        section("Interface zoom")
        check("zoom message parses", BridgeMessage(body: ["type": "zoom", "action": "in"]) == .zoom(.zoomIn)
              && BridgeMessage(body: ["type": "zoom", "action": "reset"]) == .zoom(.reset))
        check("zoom message with a bad action rejected", BridgeMessage(body: ["type": "zoom", "action": "200%"]) == nil
              && BridgeMessage(body: ["type": "zoom"]) == nil)
        check("zoomChanged call shape", BridgeCall.zoomChanged(1.1, announce: true).script
              == #"window.orbitApp && window.orbitApp.zoomChanged(1.1, {"announce":true})"#,
              BridgeCall.zoomChanged(1.1, announce: true).script)
        check("openSettings call shape", BridgeCall.openSettings().script.hasSuffix("openSettings()"))
        check("steps from any value", InterfaceZoom.step(from: 1, up: true) == 1.1 && InterfaceZoom.step(from: 1, up: false) == 0.9
              && InterfaceZoom.step(from: 1.2, up: true) == 1.25 && InterfaceZoom.step(from: 2, up: true) == 2
              && InterfaceZoom.step(from: 0.5, up: false) == 0.5)
        check("clamp", InterfaceZoom.clamp(9) == 2 && InterfaceZoom.clamp(0.1) == 0.5 && InterfaceZoom.clamp(.nan) == 1)

        let suite = "local.orbit.selftest.zoom.\(UUID().uuidString)"
        guard let defaults = UserDefaults(suiteName: suite) else { return check("scratch defaults", false) }
        defer { defaults.removePersistentDomain(forName: suite) }
        let zoom = InterfaceZoom(defaults: defaults)
        var seen: [Double] = []
        zoom.onChange = { seen.append($0) }
        zoom.apply(.zoomIn)
        zoom.apply(.zoomIn)
        zoom.apply(.zoomOut)
        check("in, in, out → 110 %, one change each", zoom.level == 1.1 && seen == [1.1, 1.25, 1.1], "\(seen)")
        check("level is remembered", InterfaceZoom(defaults: defaults).level == 1.1)
        zoom.apply(.reset)
        zoom.apply(.reset)
        check("reset: 100 %, no extra change, nothing stored", zoom.level == 1 && seen.count == 4
              && defaults.object(forKey: InterfaceZoom.defaultsKey) == nil)
        for _ in 0..<20 { zoom.apply(.zoomOut) }
        check("stops at 50 %; menu state", zoom.level == 0.5 && !zoom.canZoomOut && zoom.canZoomIn && !zoom.isActualSize)
    }

    /// WebKit's page zoom is what ⌘+ changes: at 125 % an 800 px wide view lays out a 640 px CSS viewport.
    private func testPageZoom() async {
        let webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 800, height: 600))
        webView.loadHTMLString("<!doctype html><body>zoom</body>", baseURL: nil)
        _ = await Self.waitUntil(seconds: 5) { await Self.evaluate(webView, "document.readyState") == "complete" }
        let before = await Self.evaluate(webView, "String(window.innerWidth)")
        webView.pageZoom = 1.25
        var after: String?
        _ = await Self.waitUntil(seconds: 3) {
            after = await Self.evaluate(webView, "String(window.innerWidth)")
            return after == "640"
        }
        check("page zoom 125 % → CSS viewport 800 → 640 px", before == "800" && after == "640",
              "before=\(before ?? "nil") after=\(after ?? "nil")")
    }

    private func testBridgeEncoding() {
        section("bridge messages")
        check("enterSpace parses", BridgeMessage(body: ["type": "enterSpace", "spaceId": "nw"]) == .enterSpace(spaceId: "nw"))
        check("openAgent with draft", BridgeMessage(body: ["type": "openAgent", "agentId": "a", "draft": "x"])
              == .openAgent(agentId: "a", draft: "x"))
        check("openAgent empty draft is nil", BridgeMessage(body: ["type": "openAgent", "agentId": "a", "draft": ""])
              == .openAgent(agentId: "a", draft: nil))
        check("ready with page", BridgeMessage(body: ["type": "ready", "page": "palette"]) == .ready(page: "palette"))
        check("missing field rejected", BridgeMessage(body: ["type": "enterSpace"]) == nil)
        check("wrong field type rejected", BridgeMessage(body: ["type": "enterSpace", "spaceId": 5]) == nil)
        check("unknown type rejected", BridgeMessage(body: ["type": "rm -rf"]) == nil)
        check("non-object rejected", BridgeMessage(body: "ready") == nil)
        check("call script shape", BridgeCall.selectSpace("nw").script == #"window.orbitApp && window.orbitApp.selectSpace("nw")"#,
              BridgeCall.selectSpace("nw").script)
        check("openMap without Space", BridgeCall.openMap(nil).script.hasSuffix("openMap()"))
        let drop = BridgeCall.dropFiles(["/Users/dev/My shot.png", "/tmp/it's \"x\".png"], at: CGPoint(x: 10, y: 20.5))
        check("dropFiles call shape", drop.script
              == #"window.orbitApp && window.orbitApp.dropFiles(["/Users/dev/My shot.png","/tmp/it's \"x\".png"], {"x":10,"y":20.5})"#,
              drop.script)
        check("a drop point in page pixels", FileDropWebView.pagePoint(CGPoint(x: 250, y: 100), height: 800, flipped: true, zoom: 1.25)
              == CGPoint(x: 200, y: 80)
              && FileDropWebView.pagePoint(CGPoint(x: 100, y: 700), height: 800, flipped: false, zoom: 1) == CGPoint(x: 100, y: 100))
    }

    private func testBridgeRoundTrip() async {
        section("bridge round trip (hidden WKWebView)")
        let endpoint = ServerEndpoint(port: 47_899) // loadHTMLString with this base URL: no server needed
        let bridge = WebBridge(name: "self-test", endpoint: endpoint)
        let webView = WebViews.make(bridge: bridge)
        let window = Self.offscreenWindow(webView)
        defer { window.close() }
        let received = Box<[BridgeMessage]>([])
        bridge.onMessage = { received.value.append($0) }

        bridge.call(.selectSpace("nw"))
        bridge.call(.openAgent("a1", draft: Self.trickyText))
        bridge.call(.spaceEvent(spaceId: "nw", phase: .entering, message: "Opening…"))
        check("calls queue until ready", !bridge.isReady && bridge.queued.count == 3)

        webView.loadHTMLString(Self.bridgeTestPage, baseURL: endpoint.origin)
        let ready = await Self.waitUntil(seconds: 5) { bridge.isReady }
        check("page posted ready", ready)
        try? await Task.sleep(for: .milliseconds(200))

        let expected: [BridgeMessage] = [
            .enterSpace(spaceId: "nw"), .closeSpace(spaceId: "nw"), .openAgent(agentId: "a1", draft: "fix \"it\"\nnow"),
            .openAgent(agentId: "a2", draft: nil), .closePalette, .ready(page: "palette"),
        ]
        check("web → native: valid messages in order, invalid ones dropped", received.value == expected,
              "\(received.value)")

        bridge.call(.openMap(nil)) // ready: runs at once
        try? await Task.sleep(for: .milliseconds(200))
        let json = await Self.evaluate(webView, "JSON.stringify(window.__calls)") ?? "[]"
        let calls = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [[Any]] ?? []
        check("native → web: 4 calls ran", calls.count == 4, json)
        if calls.count == 4 {
            let names = calls.compactMap { $0.first as? String }
            check("native → web: order", names == ["selectSpace", "openAgent", "spaceEvent", "openMap"], "\(names)")
            check("queued calls ran only after ready", calls.allSatisfy { ($0.last as? Bool) == true })
            let args = calls[1].count > 1 ? calls[1][1] as? [Any] : nil
            let draft = (args?.last as? [String: Any])?["draft"] as? String
            check("draft text survives encoding (quotes, newline, </script>, unicode, U+2028)",
                  args?.first as? String == "a1" && draft == Self.trickyText, String(describing: draft))
            let event = (calls[2].count > 1 ? calls[2][1] as? [Any] : nil)?.first as? [String: String]
            check("spaceEvent payload", event == ["spaceId": "nw", "phase": "entering", "message": "Opening…"],
                  "\(String(describing: event))")
        }
        bridge.pageWillLoad()
        bridge.call(.openPalette())
        check("navigation re-arms the queue", !bridge.isReady && bridge.queued.count == 1)
    }

    private func testBridgeRejectsForeignPages() async {
        let bridge = WebBridge(name: "self-test-foreign", endpoint: ServerEndpoint(port: 47_899))
        let webView = WebViews.make(bridge: bridge)
        let window = Self.offscreenWindow(webView)
        defer { window.close() }
        let received = Box<[BridgeMessage]>([])
        bridge.onMessage = { received.value.append($0) }
        let page = "<script>webkit.messageHandlers.orbit.postMessage({type:'enterSpace',spaceId:'nw'});"
            + "webkit.messageHandlers.orbit.postMessage({type:'ready'})</script>"
        webView.loadHTMLString(page, baseURL: URL(string: "https://example.com/"))
        try? await Task.sleep(for: .seconds(1))
        let posted = await Self.evaluate(webView, "String(!!window.webkit.messageHandlers.orbit)")
        check("messages from another origin are ignored", received.value.isEmpty && !bridge.isReady && posted == "true",
              "received \(received.value.count)")
    }

    private func testBridgeDoesNotRetain() {
        weak var weakBridge: WebBridge?
        var webView: WKWebView?
        do {
            let bridge = WebBridge(name: "self-test-retain", endpoint: ServerEndpoint(port: 47_899))
            weakBridge = bridge
            webView = WebViews.make(bridge: bridge)
        }
        check("web view does not retain its bridge (weak proxy)", weakBridge == nil && webView != nil)
        webView = nil
    }

    private static let bridgeTestPage = """
    <!doctype html><script>
    window.__calls = []; window.__readyPosted = false;
    const rec = (name) => (...args) => { window.__calls.push([name, args, window.__readyPosted]); };
    window.orbitApp = { openAgent: rec('openAgent'), selectSpace: rec('selectSpace'), openMap: rec('openMap'),
                        openPalette: rec('openPalette'), spaceEvent: rec('spaceEvent') };
    const h = window.webkit.messageHandlers.orbit;
    h.postMessage({type: 'enterSpace', spaceId: 'nw'});
    h.postMessage({type: 'closeSpace', spaceId: 'nw'});
    h.postMessage({type: 'openAgent', agentId: 'a1', draft: 'fix "it"\\nnow'});
    h.postMessage({type: 'openAgent', agentId: 'a2'});
    h.postMessage({type: 'closePalette'});
    h.postMessage({type: 'bogus'});
    h.postMessage({type: 'enterSpace'});
    h.postMessage('just a string');
    setTimeout(() => { window.__readyPosted = true; h.postMessage({type: 'ready', page: 'palette'}); }, 300);
    </script>
    """

    // MARK: SpaceController (fakes only: no windows, no desktops)

    private func testSpaceController() async {
        section("SpaceController (fake server and desktops)")
        let spaces = [
            Space(id: "nw", title: "Northwind", windows: .init(chromeWindows: 0, vscodeOpen: false, savedAt: nil), savedAt: nil),
            Space(id: "pe", title: "Personal", windows: .init(chromeWindows: 1, vscodeOpen: true, savedAt: nil), savedAt: nil),
        ]

        func harness(axGranted: Bool = true) -> (SpaceController, FakeSpacesAPI, FakeDesktops, DesktopStore, Box<[SpaceController.Event]>, Box<[String]>) {
            let suite = "local.orbit.app.self-test"
            UserDefaults().removePersistentDomain(forName: suite)
            let store = DesktopStore(defaults: UserDefaults(suiteName: suite) ?? .standard, bootId: 1)
            let api = FakeSpacesAPI(spaces: spaces)
            let desktops = FakeDesktops(available: axGranted)
            let controller = SpaceController(api: api, desktops: desktops, store: store)
            controller.emptyDesktopTimeout = 0.3
            let events = Box<[SpaceController.Event]>([])
            let selected = Box<[String]>([])
            controller.onEvent = { events.value.append($0) }
            controller.onSelectSpace = { selected.value.append($0) }
            return (controller, api, desktops, store, events, selected)
        }

        do { // closed Space, Accessibility granted
            let (controller, api, desktops, store, events, selected) = harness()
            controller.enter("nw")
            await controller.idle()
            let phases = events.value.map(\.phase)
            let calls = await api.calls
            check("enter closed: create desktop, open, remember", calls == ["open:nw"] && desktops.calls == ["create"]
                  && store.desktop(for: "nw") == 101 && selected.value == ["nw"], "\(calls) \(desktops.calls)")
            check("enter closed: entering → entered", phases.first == .entering && phases.last == .entered
                  && phases.dropLast().allSatisfy { $0 == .entering }, "\(phases)")

            controller.close("nw")
            await controller.idle()
            let afterClose = await api.calls
            check("close: ctx close, then remove the empty desktop, forget it",
                  afterClose == ["open:nw", "close:nw"] && desktops.calls == ["create", "remove:101"]
                  && store.desktop(for: "nw") == nil && events.value.last?.phase == .closed, "\(desktops.calls)")
        }
        do { // windows already open
            let (controller, api, desktops, _, events, _) = harness()
            controller.enter("pe")
            await controller.idle()
            let calls = await api.calls
            check("enter open: focus only, still entering → entered", calls == ["focus:pe"] && desktops.calls.isEmpty
                  && events.value.first?.phase == .entering && events.value.last?.phase == .entered)
        }
        do { // desktop still has windows after close
            let (controller, _, desktops, store, events, _) = harness()
            store.remember(102, for: "nw")
            desktops.set(existing: [102], windows: [102: 2])
            controller.close("nw")
            await controller.idle()
            check("close keeps a desktop that still has windows", desktops.calls.isEmpty && store.desktop(for: "nw") == nil
                  && (events.value.last?.message.contains("still has windows") ?? false), events.value.last?.message ?? "")
        }
        do { // no Accessibility
            let (controller, api, desktops, store, events, _) = harness(axGranted: false)
            controller.enter("nw")
            await controller.idle()
            let message = events.value.last?.message ?? ""
            let calls = await api.calls
            check("without Accessibility: open here, suggest granting it", calls == ["open:nw"]
                  && desktops.calls.isEmpty && store.desktop(for: "nw") == nil && events.value.last?.phase == .entered
                  && message.contains("Grant Accessibility"), message)
        }
        do { // ctx open fails: the new desktop is discarded
            let (controller, api, desktops, store, events, selected) = harness()
            await api.setResult(.open, WindowsActionResult(ok: false, output: "opening…\nctx: nw: no snapshot"))
            controller.enter("nw")
            await controller.idle()
            check("failed open: desktop removed, failed event with ctx's message",
                  desktops.calls == ["create", "remove:101"] && store.desktop(for: "nw") == nil
                  && events.value.last == .init(spaceId: "nw", phase: .failed, message: "ctx: nw: no snapshot")
                  && selected.value == ["nw"], "\(desktops.calls) \(String(describing: events.value.last))")
        }
        do { // remembered desktop exists, nothing to focus: replaced
            let (controller, api, desktops, store, _, _) = harness()
            store.remember(104, for: "nw")
            desktops.set(existing: [104], windows: [104: 0])
            await api.setResult(.focus, WindowsActionResult(ok: false, output: "ctx: Northwind: no open windows to focus"))
            controller.enter("nw")
            await controller.idle()
            let calls = await api.calls
            check("stale remembered desktop: focus, remove it, create a new one", calls == ["focus:nw", "open:nw"]
                  && desktops.calls == ["remove:104", "create"] && store.desktop(for: "nw") == 101, "\(desktops.calls)")
        }
        do { // remembered desktop is gone
            let (controller, _, desktops, store, _, _) = harness()
            store.remember(999, for: "nw")
            controller.enter("nw")
            await controller.idle()
            check("vanished desktop is forgotten", desktops.calls == ["create"] && store.desktop(for: "nw") == 101)
        }
        do { // serialization
            let (controller, api, desktops, _, _, _) = harness()
            controller.enter("nw")
            controller.enter("nw") // the same request again: dropped
            controller.enter("pe")
            await controller.idle()
            let calls = await api.calls
            let maxInFlight = await api.maxInFlight
            check("one operation at a time, in order, duplicates dropped",
                  calls == ["open:nw", "focus:pe"] && maxInFlight == 1 && desktops.calls == ["create"]
                  && desktops.maxInFlight == 1, "\(calls) inFlight=\(maxInFlight)")
        }
        do { // a waiting request is replaced by a newer one for the same Space
            let (controller, api, _, _, events, _) = harness()
            controller.enter("pe")
            controller.enter("nw")
            controller.close("nw") // replaces the waiting Enter
            await controller.idle()
            let calls = await api.calls
            let finals = events.value.filter { !$0.phase.isBusy }.map { "\($0.spaceId):\($0.phase.rawValue)" }
            check("a newer request replaces a waiting one; each Space gets a final event",
                  calls == ["focus:pe", "close:nw"] && finals == ["pe:entered", "nw:closed"], "\(calls) \(finals)")
        }
        do { // unknown Space
            let (controller, _, _, _, events, _) = harness()
            controller.enter("nope")
            await controller.idle()
            check("unknown Space fails cleanly", events.value.last?.phase == .failed)
        }
        UserDefaults().removePersistentDomain(forName: "local.orbit.app.self-test")
    }

    // MARK: Desktops, hot key, login item, PATH

    private func testDesktopsReadOnly() {
        section("Desktops (read-only calls)")
        let desktops = Desktops()
        info("Accessibility trusted", "\(desktops.isAvailable)")
        let current = desktops.currentDesktopId()
        check("current desktop id (SkyLight)", current != nil, current.map(String.init) ?? "nil")
        if let current {
            check("exists(current)", desktops.exists(current))
            info("windows on the current desktop", desktops.windowCount(onDesktop: current).map(String.init) ?? "nil")
        }
    }

    private func testHotKey() {
        section("hot key")
        let hotKey = HotKey.optionSpace {}
        let registered = hotKey.register()
        if registered || hotKey.lastStatus != HotKey.alreadyTaken {
            check("⌥Space registers (Carbon, no Accessibility)", registered, "status \(hotKey.lastStatus)")
        } else {
            info("⌥Space", "taken by another app (eventHotKeyExistsErr)")
        }
        hotKey.unregister()
        check("⌥Space unregisters", !hotKey.isRegistered)
    }

    private func testLoginItem() {
        info("Launch at Login (read only)", "\(LoginItem().state)")
    }

    private func testQuarantine() {
        section("quarantine (downloaded copy)")
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("real-quarantine-\(UUID().uuidString)").path
        defer { try? FileManager.default.removeItem(atPath: root) }
        let nested = "\(root)/Contents/Resources/helper"
        try? FileManager.default.createDirectory(atPath: (nested as NSString).deletingLastPathComponent, withIntermediateDirectories: true)
        FileManager.default.createFile(atPath: nested, contents: Data("x".utf8))
        let value = "0083;00000000;Safari;"
        for path in [root, "\(root)/Contents", nested] { _ = setxattr(path, Quarantine.attribute, value, value.utf8.count, 0, XATTR_NOFOLLOW) }
        check("test bundle is quarantined", Quarantine.isQuarantined(root) && Quarantine.isQuarantined(nested))
        let released = Quarantine.release(root)
        check("release removes it everywhere", released == 3 && !Quarantine.isQuarantined(root) && !Quarantine.isQuarantined(nested), "\(released) released")
        check("a second run finds nothing", Quarantine.release(root) == 0)
        info("this bundle", Quarantine.isQuarantined(Bundle.main.bundlePath) ? "quarantined" : "not quarantined")
    }

    private func testLoginShell() async {
        section("login shell PATH")
        let started = Date()
        let path = await LoginShell.path()
        let ms = Int(Date().timeIntervalSince(started) * 1000)
        check("PATH from \(LoginShell.shell) -l -i", path?.contains("/usr/bin") == true, "\(ms) ms")
        let dirs = (path ?? "").split(separator: ":").map(String.init)
        for tool in ["node", "claude", "python3", "code"] {
            let found = dirs.first { FileManager.default.isExecutableFile(atPath: "\($0)/\(tool)") }
            info("  \(tool)", found.map { "\($0)/\(tool)" } ?? "not on PATH")
        }
    }

    // MARK: Server

    private func testServer() async {
        let environment = ProcessInfo.processInfo.environment
        let paths = AppPaths(environment: environment)
        let endpoint = ServerEndpoint.resolve(override: options.port, environment: environment, configFile: paths.configFile)
        let client = OrbitClient(endpoint: endpoint)
        let devServer = await client.health() != nil
        section("server on port \(endpoint.port) (\(devServer ? "a server is running: attach only" : "none running: bundled"))")
        info("ORBIT_HOME", paths.orbitHome.path)

        var stale: Process?
        if !devServer {
            guard paths.hasBundledServer else { return check("bundled server present", false, paths.resources.path) }
            stale = await startStaleServer(paths: paths, endpoint: endpoint, client: client)
        }

        let server = ServerController(client: client, paths: paths)
        let states = Box<[ServerController.State]>([])
        server.onStateChange = { states.value.append($0) }
        let ok = await server.start()
        info("states", "\(states.value)")
        check("server reachable", ok)

        if devServer {
            check("dev mode: attached, nothing spawned", server.state == .external && !server.managesProcess
                  && ServerPidFile.read(paths.serverPidFile) == nil)
        } else {
            let pid = server.childPid ?? 0
            check("bundled server spawned and healthy", server.state == .running && server.managesProcess, "pid \(pid)")
            check("left-over server of a crashed run was stopped first", stale.map { !$0.isRunning } ?? false
                  && stale?.processIdentifier != pid)
            check("pid file names the bundled node", ServerPidFile.read(paths.serverPidFile) == pid
                  && ServerPidFile.isBundledServer(pid) && !ServerPidFile.isBundledServer(getpid()))
            checkServerEnvironment(pid: pid, paths: paths)
        }

        if let health = await client.health() { info("health", "version \(health.version ?? "?")") }
        do {
            let spaces = try await client.spaces()
            check("GET /api/spaces decodes", true, "\(spaces.count) Spaces: \(spaces.map(\.id).joined(separator: ", "))")
        } catch {
            check("GET /api/spaces decodes", false, error.localizedDescription)
        }
        if let (status, body) = try? await client.text("/") {
            check("GET / serves the web UI", status == 200 && body.contains("<div id=\"root\">"), "HTTP \(status)")
            if !devServer {
                let bundled = (try? String(contentsOf: paths.webDist.appendingPathComponent("index.html"), encoding: .utf8)) ?? ""
                check("… from Resources/web", !bundled.isEmpty && body == bundled)
            }
        } else {
            check("GET / serves the web UI", false)
        }
        if let (status, _) = try? await client.text("/?palette=1") { check("GET /?palette=1", status == 200) }

        let stream = EventStream(endpoint: endpoint)
        let agents = Box<Int?>(nil)
        stream.onEvent = { if case .agents(let list) = $0 { agents.value = list.count } }
        stream.start()
        let gotFrame = await Self.waitUntil(seconds: 15) { agents.value != nil }
        stream.stop()
        check("/ws/events delivers an agents frame", gotFrame, agents.value.map { "\($0) agents" } ?? "nothing within 15 s")

        if !devServer {
            checkCtxWrapper(paths)
            let pid = server.childPid ?? 0
            let started = Date()
            await server.stop(grace: 3)
            let ms = Int(Date().timeIntervalSince(started) * 1000)
            let gone = kill(pid, 0) != 0
            let answering = await client.health() != nil
            check("stop: SIGTERM, process gone, port free, pid file removed", server.state == .stopped && gone && !answering
                  && ServerPidFile.read(paths.serverPidFile) == nil, "\(ms) ms")
        }
    }

    /// Starts the bundled server by hand and records it in the pid file, like a run that crashed.
    private func startStaleServer(paths: AppPaths, endpoint: ServerEndpoint, client: OrbitClient) async -> Process? {
        let process = Process()
        process.executableURL = paths.node
        process.arguments = [paths.serverEntry.path]
        process.currentDirectoryURL = paths.serverDirectory
        var env = ProcessInfo.processInfo.environment
        env["ORBIT_PORT"] = String(endpoint.port)
        env["ORBIT_WEB_DIST"] = paths.webDist.path
        env["ORBIT_NO_OSNOTIFY"] = "1"
        process.environment = env
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        do { try process.run() } catch { return nil }
        ServerPidFile.write(process.processIdentifier, to: paths.serverPidFile)
        let up = await Self.waitUntil(seconds: 20) { await client.health() != nil }
        info("simulated left-over server", "pid \(process.processIdentifier), up: \(up)")
        return process
    }

    /// The child's environment, read with `ps -E` (same user, no special rights).
    private func checkServerEnvironment(pid: pid_t, paths: AppPaths) {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/ps")
        process.arguments = ["-E", "-ww", "-o", "command=", "-p", String(pid)]
        let pipe = Pipe()
        process.standardOutput = pipe
        guard (try? process.run()) != nil else { return check("server environment", false, "ps failed") }
        let line = String(decoding: pipe.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
        process.waitUntilExit()
        let expected = ["ORBIT_APP=1", "ORBIT_NO_OSNOTIFY=1", "ORBIT_CTX_BIN=\(paths.ctxBin.path)",
                        "ORBIT_WEB_DIST=\(paths.webDist.path)", "/.local/bin"]
        let missing = expected.filter { !line.contains($0) }
        check("server started as Resources/node Resources/server/index.js with the app's environment",
              line.hasPrefix("\(paths.node.path) \(paths.serverEntry.path)") && missing.isEmpty && !line.contains("__CFBundleIdentifier"),
              missing.isEmpty ? "PATH from the login shell, ORBIT_* set" : "missing \(missing)")
    }

    private func checkCtxWrapper(_ paths: AppPaths) {
        let process = Process()
        process.executableURL = paths.ctxBin
        process.arguments = ["--help"]
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = FileHandle.nullDevice
        guard (try? process.run()) != nil else { return check("bundled ctx runs", false, "cannot start") }
        let output = String(decoding: pipe.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
        process.waitUntilExit()
        check("bundled ctx runs (--help)", process.terminationStatus == 0 && output.contains("ctx"))
    }

    // MARK: Helpers

    private static func offscreenWindow(_ view: NSView) -> NSWindow {
        let window = NSWindow(contentRect: NSRect(x: -20_000, y: -20_000, width: 400, height: 300),
                              styleMask: [.borderless], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.alphaValue = 0
        window.contentView = view
        window.orderFrontRegardless()
        return window
    }

    private static func waitUntil(seconds: Double, _ condition: @MainActor () async -> Bool) async -> Bool {
        let deadline = Date().addingTimeInterval(seconds)
        while Date() < deadline {
            if await condition() { return true }
            try? await Task.sleep(for: .milliseconds(100))
        }
        return await condition()
    }

    private static func evaluate(_ webView: WKWebView, _ script: String) async -> String? {
        await withCheckedContinuation { continuation in
            webView.evaluateJavaScript(script) { result, _ in continuation.resume(returning: result as? String) }
        }
    }
}

/// A mutable value shared with closures in the self-test (main actor only).
@MainActor
final class Box<Value> {
    var value: Value
    init(_ value: Value) { self.value = value }
}

// MARK: - Fakes

private actor FakeSpacesAPI: SpaceWindowsAPI {
    private let spaceList: [Space]
    private var results: [WindowsAction: WindowsActionResult] = [:]
    private(set) var calls: [String] = []
    private(set) var maxInFlight = 0
    private var inFlight = 0

    init(spaces: [Space]) {
        spaceList = spaces
    }

    func setResult(_ action: WindowsAction, _ result: WindowsActionResult) {
        results[action] = result
    }

    func spaces() async throws -> [Space] { spaceList }

    func windows(_ action: WindowsAction, space spaceId: String) async throws -> WindowsActionResult {
        calls.append("\(action.rawValue):\(spaceId)")
        inFlight += 1
        maxInFlight = max(maxInFlight, inFlight)
        try? await Task.sleep(for: .milliseconds(40))
        inFlight -= 1
        return results[action] ?? WindowsActionResult(ok: true, output: "ctx \(action.rawValue) \(spaceId): ok")
    }
}

/// Records calls instead of touching Mission Control. Its state is guarded by a lock.
private final class FakeDesktops: DesktopManaging, @unchecked Sendable {
    private let lock = NSLock()
    private let available: Bool
    private var nextId = 101
    private var existing: Set<Int> = []
    private var windows: [Int: Int] = [:]
    private var log: [String] = []
    private var inFlight = 0
    private var peak = 0

    init(available: Bool) {
        self.available = available
    }

    var calls: [String] { lock.withLock { log } }
    var maxInFlight: Int { lock.withLock { peak } }

    func set(existing ids: Set<Int>, windows counts: [Int: Int]) {
        lock.withLock {
            existing = ids
            windows = counts
        }
    }

    var isAvailable: Bool { available }
    func requestAccess() {}
    func currentDesktopId() -> Int? { 1 }
    func windowCount(onDesktop id: Int) -> Int? { lock.withLock { windows[id] ?? 0 } }
    func exists(_ id: Int) -> Bool { lock.withLock { existing.contains(id) } }

    func createDesktopAndSwitch() async throws -> Int? {
        let id: Int = lock.withLock {
            log.append("create")
            inFlight += 1
            peak = max(peak, inFlight)
            let id = nextId
            nextId += 1
            existing.insert(id)
            return id
        }
        try? await Task.sleep(for: .milliseconds(30))
        lock.withLock { inFlight -= 1 }
        return id
    }

    func removeDesktop(_ id: Int) async throws {
        lock.withLock {
            log.append("remove:\(id)")
            existing.remove(id)
        }
    }
}
