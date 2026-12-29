// `Orbit --self-test [--port N]`: headless checks of the parts that matter without clicking anything.
// Prints PASS/FAIL/INFO lines and exits 0 when nothing failed. It never creates or removes desktops, never opens
// Space windows and never registers the login item. Server checks: with a healthy server on the port it only
// attaches (dev mode) and reads; without one it starts the bundled server, checks it and stops it again (run it
// with ORBIT_HOME=<scratch> and a free --port so the real server and config are untouched).
import AppKit
import Carbon.HIToolbox
import UserNotifications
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
        setenv("ORBIT_FEEDBACK_URL", "off", 1) // the servers it starts never write to the author
        testModels()
        testBridgeEncoding()
        testZoom()
        testProblemReport()
        await testPageZoom()
        testAppIcon()
        await testWindowBar()
        await testBridgeRoundTrip()
        await testBridgeRejectsForeignPages()
        testBridgeDoesNotRetain()
        await testSpaceController()
        await testReminderActions()
        testDesktopsReadOnly()
        testHotKey()
        testLoginItem()
        testQuarantine()
        await testUpdater()
        await testLoginShell()
        await testServer()
        await testQuitFromTask()
        print("\(failed == 0 ? "OK" : "FAILED"): \(passed) passed, \(failed) failed")
        return failed == 0
    }

    /// Later and Done on a reminder notification change the note on the server; a click opens it.
    private func testReminderActions() async {
        section("Reminders")
        final class FakeReminders: NoteRemindersAPI, @unchecked Sendable {
            var calls: [(String, Double?)] = []
            func remind(note id: String, at ms: Double?) async throws { calls.append((id, ms)) }
        }
        let api = FakeReminders()
        let content = JournalReminders.content(NoteReminder(noteId: "n1", title: "Book the A100", text: "", due: 1))
        let before = Date().timeIntervalSince1970 * 1000
        let opened = await JournalReminders.respond(action: UNNotificationDefaultActionIdentifier, content: content, api: api)
        let later = await JournalReminders.respond(action: JournalReminders.later, content: content, api: api)
        let done = await JournalReminders.respond(action: JournalReminders.done, content: content, api: api)
        let soon = api.calls.first?.1 ?? 0
        check("a click opens the note; Later moves it an hour on; Done takes it off (on the server)",
              opened == "n1" && later == nil && done == nil && api.calls.count == 2 && api.calls.allSatisfy { $0.0 == "n1" }
              && abs(soon - before - 3_600_000) < 60_000 && api.calls[1].1 == nil, "\(api.calls)")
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

        // A connected server's Spaces are in the same list; two Spaces may share a title.
        let mixedJSON = """
        [{"id":"pe","title":"Personal","root":"/Users/dev/work/projects","windows":{"chromeWindows":0,"vscodeOpen":false}},
         {"id":"pe-2","title":"Personal","root":"/Users/dev/work/personal","windows":null},
         {"id":"re","title":"Research","root":"/Users/dev/research","windows":null},
         {"id":"wk~LAB1","title":"Work","root":"/home/dev/work","windows":null,"machine":"LAB1"},
         {"id":"pe~LAB1","title":"Personal","root":"/home/dev/personal","windows":null,"machine":"LAB1"}]
        """
        let mixed = (try? JSONDecoder().decode([Lossy<Space>].self, from: Data(mixedJSON.utf8)))?.compactMap(\.value) ?? []
        check("remote Space decodes with its machine and root", mixed.count == 5 && mixed[3].isRemote && mixed[3].machine == "LAB1"
              && !mixed[0].isRemote && mixed[1].root == "/Users/dev/work/personal")
        let lab = [Machine(short: "LAB1", name: "lab", status: "online")]
        func row(_ i: Int, _ machines: [Machine] = lab) -> String {
            let l = StatusMenuController.label(of: mixed[i], among: mixed, machines: machines, phase: nil, now: now, home: "/Users/dev")
            return "\(l.title) | \(l.detail)"
        }
        check("menu: remote Space shows its machine and status, not windows", row(3) == "Work · lab | online", row(3))
        check("menu: remote Space of an unknown machine shows its id", row(3, []) == "Work · LAB1 | connecting…", row(3, []))
        check("menu: two local Spaces with one title show their folders",
              row(0) == "Personal | ~/work/projects · closed" && row(1) == "Personal | ~/work/personal · closed", "\(row(0)); \(row(1))")
        check("menu: a unique title shows no folder; a remote twin title is told apart by its machine",
              row(2) == "Research | closed" && row(4) == "Personal · lab | online", "\(row(2)); \(row(4))")
        let mixedState = AppState()
        mixedState.setSpaces(mixed, machines: lab)
        check("app state: remote Space is another machine's, its title names it",
              mixedState.isRemoteSpace("wk~LAB1") && !mixedState.isRemoteSpace("pe") && mixedState.spaceTitle("wk~LAB1") == "Work · lab")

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
        let reminderFrame = #"{"type":"reminder","note":{"id":"n1","title":"Book the A100","text":"For the vocoder tests","remindAt":1700000000000,"reminded":1700000000000,"attachments":[]}}"#
        let reminder = NoteReminder(noteId: "n1", title: "Book the A100", text: "For the vocoder tests", due: 1_700_000_000_000)
        check("reminder frame decodes; the notification says the note (title, or its first line)",
              ServerEvent.decode(Data(reminderFrame.utf8)) == .reminder(reminder)
              && JournalReminders.content(reminder).title == "Book the A100" && JournalReminders.content(reminder).body == "For the vocoder tests"
              && JournalReminders.content(reminder).categoryIdentifier == JournalReminders.category
              && NoteReminder(noteId: "n2", title: "", text: "Ask the lab\nabout the node", due: 1).headline == "Ask the lab"
              && JournalReminders.identifier("n1") == "journal.n1")
        check("a note frame: a reminder still due keeps its notification, a done or deleted one withdraws it",
              ServerEvent.decode(Data(#"{"type":"note","note":{"id":"n1","remindAt":5,"reminded":5}}"#.utf8)) == .note(id: "n1", due: true)
              && ServerEvent.decode(Data(#"{"type":"note","note":{"id":"n1"}}"#.utf8)) == .note(id: "n1", due: false)
              && ServerEvent.decode(Data(#"{"type":"note","id":"n1","deleted":true}"#.utf8)) == .note(id: "n1", due: false))
        let suggestionFrame = #"{"type":"suggestion","suggestion":{"id":"s1","title":"Finish the retry","why":"It stopped","kind":"unfinished"}}"#
        check("proactive: a moment's notification frame decodes; its click calls orbitApp.openSuggestion",
              ServerEvent.decode(Data(suggestionFrame.utf8)) == .suggestion(SuggestionNotice(id: "s1", title: "Finish the retry", why: "It stopped"))
              && BridgeCall.openSuggestion("s1").script.hasSuffix(#"openSuggestion("s1")"#))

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

    private func testProblemReport() {
        section("Help menu, Send Feedback and Report a Problem")
        let none = Selector(("selfTest:"))
        let feedback = Selector(("feedback:")), report = Selector(("report:")), support = Selector(("support:"))
        let main = MainMenu.build(MainMenu.Actions(settings: none, checkForUpdates: none, reload: none, zoomIn: none, zoomOut: none,
                                                   actualSize: none, switchLayout: none, sendFeedback: feedback, reportProblem: report, openSupport: support))
        let help = main.items.last?.submenu
        let shown = { help?.items.filter { !$0.isHidden } ?? [] }
        check("the last menu is Help, with both ways to report while the page cannot send feedback", help?.title == "Help"
              && shown().map(\.title) == ["Report a Problem…", "Report by Email…"]
              && shown().map(\.action) == [report, support], "\(shown().map(\.title))")
        MainMenu.showFeedback(true, in: help)
        check("when it can, Send Feedback… stands in for both", shown().map(\.title) == ["Send Feedback…"]
              && shown().map(\.action) == [feedback], "\(shown().map(\.title))")
        MainMenu.showFeedback(false, in: help)
        check("and the two come back", shown().count == 2)
        check("feedback message parses, a bad one is dropped", BridgeMessage(body: ["type": "feedback", "on": true]) == .feedback(on: true)
              && BridgeMessage(body: ["type": "feedback"]) == nil)
        let system = OperatingSystemVersion(majorVersion: 15, minorVersion: 6, patchVersion: 0)
        let own = ProblemReport.form + "&version=0.12.0,%20Mac%20app&system=macOS%2015.6,%20arm64"
        let url = { (page: String?) in ProblemReport.url(fromPage: page, version: "0.12.0", system: system).absoluteString }
        check("without the page: Real's version and macOS", url(nil) == own, url(nil))
        check("the page's address is opened as it is", url(ProblemReport.form + "&version=1.2.3") == ProblemReport.form + "&version=1.2.3")
        check("an address that is not the bug form is not opened", url("https://example.com/") == own && url("file:///etc/hosts") == own
              && url(ProblemReport.form + ".example") == own)
    }

    private func testZoom() {
        section("Interface zoom")
        check("zoom message parses", BridgeMessage(body: ["type": "zoom", "action": "in"]) == .zoom(.zoomIn)
              && BridgeMessage(body: ["type": "zoom", "action": "reset"]) == .zoom(.reset))
        check("zoom message with a bad action rejected", BridgeMessage(body: ["type": "zoom", "action": "200%"]) == nil
              && BridgeMessage(body: ["type": "zoom"]) == nil)
        check("appIcon message and call", BridgeMessage(body: ["type": "appIcon", "id": "ink"]) == .appIcon(id: "ink")
              && BridgeMessage(body: ["type": "appIcon"]) == nil
              && BridgeCall.appIcon("ink").script == #"window.orbitApp && window.orbitApp.appIcon("ink")"#)
        check("zoomChanged call shape", BridgeCall.zoomChanged(1.1, announce: true).script
              == #"window.orbitApp && window.orbitApp.zoomChanged(1.1, {"announce":true})"#,
              BridgeCall.zoomChanged(1.1, announce: true).script)
        check("layout message parses; one without its fields is rejected; switchLayout call shape",
              BridgeMessage(body: ["type": "layout", "mobile": true, "narrow": false]) == .layout(PageLayout(mobile: true, narrow: false))
              && BridgeMessage(body: ["type": "layout", "mobile": true]) == nil
              && BridgeCall.switchLayout().script.hasSuffix("switchLayout()"))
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

    /// Settings → App Icon: the choice in scratch defaults, the ten pictures, and the Dock's plugin, loaded here as the
    /// Dock loads it.
    private func testAppIcon() {
        section("App icon")
        let ids = ["classic", "ink", "pixel", "blocks", "sunrise", "keycap", "neon", "ribbon", "poster", "glass"]
        let missing = ids.filter { AppIcon.picture($0) == nil }
        check("the ten pictures are in the bundle", missing.isEmpty, missing.joined(separator: ", "))
        let suite = "local.orbit.selftest.icon.\(UUID().uuidString)"
        guard let defaults = UserDefaults(suiteName: suite) else { return check("scratch defaults", false) }
        defer { defaults.removePersistentDomain(forName: suite) }
        let icon = AppIcon(defaults: defaults)
        check("Classic at first; an unknown or odd name is refused", icon.current == "classic" && !icon.choose("nope") && !icon.choose("../ink")
              && icon.current == "classic")
        check("a choice is remembered", icon.choose("ink") && AppIcon(defaults: defaults).current == "ink")
        icon.apply()
        let worn = NSApp.applicationIconImage.size
        check("Classic again stores nothing", icon.choose("classic") && defaults.object(forKey: AppIcon.defaultsKey) == nil, "\(worn)")
        icon.apply()

        let url = Bundle.main.builtInPlugInsURL?.appendingPathComponent("RealDockTile.docktileplugin")
        let plugin = url.flatMap(Bundle.init(url:))
        let type = plugin?.principalClass as? (NSObject & NSDockTilePlugIn).Type
        check("the Dock's plugin loads", type != nil && Bundle.main.object(forInfoDictionaryKey: "NSDockTilePlugIn") as? String == url?.lastPathComponent)
        guard let type else { return }
        let instance = type.init()
        let tile = NSApp.dockTile
        instance.setDockTile(tile)
        check("… and draws the icon chosen in this app, nothing for Classic",
              (tile.contentView == nil) == (AppIcon().current == AppIcon.classic))
        instance.setDockTile(nil)
        tile.contentView = nil
        tile.display()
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
        // The narrowest window must reach the phone layout (< 768 CSS px) even at the smallest zoom, 50 %.
        check("narrowest window at 50 % zoom is under 768 CSS px", MainWindowController.minWidth / 0.5 < 768,
              "minWidth=\(MainWindowController.minWidth)")
    }

    /// The window's one bar (WindowBar.swift), in a window of its own that nobody sees.
    private func testWindowBar() async {
        section("The window's one bar")
        let endpoint = ServerEndpoint(port: 47_899)
        let bridge = WebBridge(name: "self-test-bar", endpoint: endpoint)
        guard let webView = WebViews.make(bridge: bridge, acceptsFiles: true) as? MainWebView else { return check("the main window's view", false) }
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 900, height: 600),
                              styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                              backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.alphaValue = 0
        window.ignoresMouseEvents = true
        window.title = "Real"
        window.contentView = webView
        let bar = WindowBar(window: window, webView: webView)
        defer { window.close() }
        var drags = 0
        bar.drag = { _ in drags += 1 }
        bar.isPressed = { true }
        window.orderBack(nil)
        func press(x: CGFloat, fromTop y: CGFloat) -> NSEvent? {
            NSEvent.mouseEvent(with: .leftMouseDown, location: NSPoint(x: x, y: window.frame.height - y), modifierFlags: [], timestamp: 0,
                               windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)
        }
        func send(_ event: NSEvent?) { if let event { window.sendEvent(event) } }
        /// The buttons stand in the middle of the bar, and the page has their room in its own pixels.
        func placed(_ zoom: CGFloat) async -> (Bool, String) {
            let buttons = [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton].compactMap(window.standardWindowButton)
                .map { $0.convert($0.bounds, to: nil) }
            let room = await Self.evaluate(webView, "document.documentElement.style.getPropertyValue('--lights')") ?? ""
            let wanted = ((buttons.last?.maxX ?? 0) + WindowBar.gap) / zoom
            let ok = buttons.count == 3 && buttons[0].minX == WindowBar.edge
                && buttons.allSatisfy { abs(window.frame.height - $0.midY - WindowBar.height * zoom / 2) <= 0.5 }
                && abs((Double(room.dropLast(2)) ?? 0) - wanted) < 0.1
            return (ok, "\(Int(zoom * 100)) %: \(buttons.map { "\(Int($0.minX)),\(window.frame.height - $0.midY)" }) room \(room)")
        }

        send(press(x: 300, fromTop: 10))
        send(press(x: 300, fromTop: 200))
        check("no page yet: a press on the bar moves the window, one below it does not", drags == 1, "\(drags) drags")

        webView.loadHTMLString("<!doctype html><script>const h=webkit.messageHandlers.orbit;addEventListener('mousedown',()=>h.postMessage({type:'windowDrag'}));h.postMessage({type:'ready'})</script>",
                               baseURL: endpoint.origin)
        bar.pageIsUp = { bridge.isReady }
        bridge.onMessage = { if $0 == .windowDrag { bar.pagePressed() } }
        _ = await Self.waitUntil(seconds: 5) { bridge.isReady }
        let height = await Self.evaluate(webView, "String(innerHeight)")
        check("the page is drawn up to the window's edge, and the window keeps its name",
              height == "\(Int(window.frame.height))" && window.title == "Real" && window.titleVisibility == .hidden,
              "page \(height ?? "nil") window \(window.frame.height)")

        var places: [(Bool, String)] = []
        for zoom in [0.5, 1, 2] as [CGFloat] {
            webView.pageZoom = zoom
            bar.setZoom(zoom)
            places.append(await placed(zoom))
        }
        webView.pageZoom = 1
        bar.setZoom(1)
        window.setFrame(NSRect(x: 0, y: 0, width: 420, height: 500), display: true)
        bar.update() // the window's delegate calls it
        places.append(await placed(1))
        check("the window's buttons are in the middle of the bar at 50, 100 and 200 % and after a resize",
              places.allSatisfy(\.0), places.map(\.1).joined(separator: "; "))

        drags = 0
        send(press(x: 300, fromTop: 10))
        _ = await Self.waitUntil(seconds: 3) { drags > 0 }
        check("windowDrag from the page moves the window, from the press itself", drags == 1, "\(drags) drags")
        check("the first press on the bar of a window that is not active counts",
              webView.acceptsFirstMouse(for: press(x: 300, fromTop: 10)) && !webView.acceptsFirstMouse(for: press(x: 300, fromTop: 200)))

        bar.setFullScreen(true)
        let full = await Self.evaluate(webView, "String(document.documentElement.hasAttribute('data-lights'))")
        bar.setFullScreen(false)
        let back = await placed(1)
        check("full screen: no room for the buttons, and it is back after", full == "false" && back.0, "\(full ?? "nil"); \(back.1)")

        bar.setTheme(dark: false)
        let look = window.standardWindowButton(.closeButton)?.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua])
        check("the buttons are drawn for the page's theme, the window keeps the Mac's",
              look == .aqua && window.appearance == nil && BridgeMessage(body: ["type": "theme", "dark": false]) == .theme(dark: false))
        check("a double click does what the Mac is set to",
              WindowBar.doubleClick("Minimize") == .minimize && WindowBar.doubleClick("None") == .nothing
              && WindowBar.doubleClick("Maximize") == .zoom && WindowBar.doubleClick("Fill") == .zoom && WindowBar.doubleClick(nil) == .zoom)
    }

    private func testBridgeEncoding() {
        section("bridge messages")
        check("opening a session from search preserves view-only mode",
              BridgeMessage(body: ["type": "openAgent", "agentId": "a", "viewOnly": true]) == .openAgent(agentId: "a", draft: nil, viewOnly: true)
              && BridgeCall.openAgent("a", draft: nil, viewOnly: true).script.contains(#""viewOnly":true"#))
        let handoff = "realhandoff://open/id/commit#" + String(repeating: "a", count: 43)
        check("handoff links route to the share dialog", isShareLink(URL(string: handoff)!)
              && !isShareLink(URL(string: "https://example.com")!)
              && BridgeCall.openShareLink(handoff).method == "openShareLink")
        check("only handoff links can be copied by the share bridge",
              BridgeMessage(body: ["type": "copyShareLink", "link": handoff]) == .copyShareLink(handoff)
              && BridgeMessage(body: ["type": "copyShareLink", "link": "other"]) == nil)
        check("enterSpace parses", BridgeMessage(body: ["type": "enterSpace", "spaceId": "nw"]) == .enterSpace(spaceId: "nw"))
        check("openAgent with draft", BridgeMessage(body: ["type": "openAgent", "agentId": "a", "draft": "x"])
              == .openAgent(agentId: "a", draft: "x"))
        check("openAgent empty draft is nil", BridgeMessage(body: ["type": "openAgent", "agentId": "a", "draft": ""])
              == .openAgent(agentId: "a", draft: nil))
        check("ready with page", BridgeMessage(body: ["type": "ready", "page": "palette"]) == .ready(page: "palette"))
        check("showSpaceWindow and removeSpaceWindow parse; a bad desktop is rejected",
              BridgeMessage(body: ["type": "showSpaceWindow", "spaceId": "nw", "desktop": 2, "wid": 4012]) == .showSpaceWindow(spaceId: "nw", desktop: 2, wid: 4012)
              && BridgeMessage(body: ["type": "showSpaceWindow", "spaceId": "nw", "desktop": 1]) == .showSpaceWindow(spaceId: "nw", desktop: 1, wid: nil)
              && BridgeMessage(body: ["type": "showSpaceWindow", "spaceId": "nw", "desktop": 0]) == nil
              && BridgeMessage(body: ["type": "removeSpaceWindow", "spaceId": "nw", "wid": 4012]) == .removeSpaceWindow(spaceId: "nw", wid: 4012)
              && BridgeMessage(body: ["type": "removeSpaceWindow", "spaceId": "nw"]) == nil)
        check("spaceWindowAdded call", BridgeCall.spaceWindowAdded(spaceId: "nw", wid: 7, title: "api", app: "com.microsoft.VSCode").script
              .contains("\"wid\":7"))
        check("previewFile and openFile parse (a path is required)",
              BridgeMessage(body: ["type": "previewFile", "path": "/Users/dev/work/acme/README.md"]) == .previewFile(path: "/Users/dev/work/acme/README.md")
              && BridgeMessage(body: ["type": "openFile", "path": "/tmp/a.png"]) == .openFile(path: "/tmp/a.png")
              && BridgeMessage(body: ["type": "previewFile", "path": ""]) == nil && BridgeMessage(body: ["type": "openFile"]) == nil)
        check("openFolder parses (a path is required); only a folder that exists counts",
              BridgeMessage(body: ["type": "openFolder", "path": "/Users/dev/work/acme/results/"]) == .openFolder(path: "/Users/dev/work/acme/results/")
              && BridgeMessage(body: ["type": "openFolder"]) == nil
              && FilePreview.existingFolder(NSTemporaryDirectory()) != nil
              && FilePreview.existingFolder("/no/such/folder") == nil && FilePreview.existingFile(NSTemporaryDirectory()) == nil)
        check("a file link opens only an existing file, not a folder or a relative path",
              FilePreview.existingFile("/etc/hosts") != nil && FilePreview.existingFile("/etc") == nil
              && FilePreview.existingFile("etc/hosts") == nil && FilePreview.existingFile("/no/such/file.txt") == nil)
        check("a reminder opens its note; the old journalReminder message is gone (reminders live on the server)",
              BridgeMessage(body: ["type": "journalReminder", "requestId": "r", "noteId": "n", "action": "get"]) == nil
              && BridgeCall.openNote("n").script.hasSuffix(#"openNote("n")"#))
        let featureDir = FileManager.default.temporaryDirectory.appendingPathComponent("real-features-\(UUID().uuidString)")
        let featureConfig = featureDir.appendingPathComponent("config.json")
        try? FileManager.default.createDirectory(at: featureDir, withIntermediateDirectories: true)
        let offByDefault = !HeldFeature.journalActions.isOn(configFile: featureConfig)
        try? Data(#"{"port":47800,"features":{"journalActions":1}}"#.utf8).write(to: featureConfig)
        let onlyTrue = !HeldFeature.journalActions.isOn(configFile: featureConfig)
        try? Data(#"{"features":{"journalActions":true}}"#.utf8).write(to: featureConfig)
        let turnedOn = HeldFeature.journalActions.isOn(configFile: featureConfig) && !HeldFeature.sessionSearch.isOn(configFile: featureConfig)
        try? FileManager.default.removeItem(at: featureDir)
        check("features on hold (reminders) are off unless config.json sets them to true", offByDefault && onlyTrue && turnedOn)
        check("pickFolder parses (start optional)", BridgeMessage(body: ["type": "pickFolder", "requestId": "folder-1", "start": "~/work"])
              == .pickFolder(requestId: "folder-1", start: "~/work")
              && BridgeMessage(body: ["type": "pickFolder", "requestId": "folder-2", "start": ""]) == .pickFolder(requestId: "folder-2", start: nil)
              && BridgeMessage(body: ["type": "pickFolder"]) == nil)
        check("folderPicked call shape (null when cancelled)",
              BridgeCall.folderPicked(requestId: "folder-1", path: "/Users/dev/work/acme").script
                == #"window.orbitApp && window.orbitApp.folderPicked({"path":"/Users/dev/work/acme","requestId":"folder-1"})"#
              && BridgeCall.folderPicked(requestId: "folder-2", path: nil).script.hasSuffix(#"folderPicked({"path":null,"requestId":"folder-2"})"#),
              BridgeCall.folderPicked(requestId: "folder-2", path: nil).script)
        check("Enter's buttons parse", BridgeMessage(body: ["type": "grantAccessibility"]) == .grantAccessibility
              && BridgeMessage(body: ["type": "moveSpaceToDesktops", "spaceId": "nw"]) == .moveSpaceToDesktops(spaceId: "nw")
              && BridgeMessage(body: ["type": "moveSpaceToDesktops"]) == nil)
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
        let own = ServerEndpoint(port: 47803)
        check("microphone: Real's page only, never the camera",
              MediaCapture.decision(scheme: "http", host: "127.0.0.1", port: 47803, microphoneOnly: true, endpoint: own) == .grant
              && MediaCapture.decision(scheme: "https", host: "example.com", port: 0, microphoneOnly: true, endpoint: own) == .deny
              && MediaCapture.decision(scheme: "http", host: "127.0.0.1", port: 47803, microphoneOnly: false, endpoint: own) == .deny)
        check("Info.plist explains the microphone", (Bundle.main.object(forInfoDictionaryKey: "NSMicrophoneUsageDescription") as? String)?.isEmpty == false)
        let promised = NSPasteboard(name: NSPasteboard.Name("real-selftest-\(UUID().uuidString)"))
        promised.clearContents()
        promised.writeObjects([NSFilePromiseProvider(fileType: "public.png", delegate: SelfTestPromise.shared)])
        let dropView = FileDropWebView(frame: .zero, configuration: WKWebViewConfiguration())
        check("a screenshot thumbnail (a file promise) is taken as a file drop",
              FileDropWebView.promises(in: promised).count == 1 && FileDropWebView.fileURLs(in: promised).isEmpty
              && NSFilePromiseReceiver.readableDraggedTypes.allSatisfy { dropView.registeredDraggedTypes.contains(NSPasteboard.PasteboardType($0)) },
              "\(dropView.registeredDraggedTypes.count) types")
        promised.releaseGlobally()
        checkScreenshotThumbnailDrop()
        check("a drop point in page pixels", FileDropWebView.pagePoint(CGPoint(x: 250, y: 100), height: 800, flipped: true, zoom: 1.25)
              == CGPoint(x: 200, y: 80)
              && FileDropWebView.pagePoint(CGPoint(x: 100, y: 700), height: 800, flipped: false, zoom: 1) == CGPoint(x: 100, y: 100))
    }

    /// The screenshot thumbnail's drag, as macOS makes it: a file URL into a temporary folder
    /// (…/T/TemporaryItems/NSIRD_screencaptureui_*/Screenshot ….png) and the image itself, a file macOS removes as soon
    /// as the drop ends. The path the page gets must still be there after that.
    private func checkScreenshotThumbnailDrop() {
        let fm = FileManager.default
        let scratch = fm.temporaryDirectory.appendingPathComponent("real-selftest-drop-\(UUID().uuidString)", isDirectory: true)
        defer { try? fm.removeItem(at: scratch) }
        let staged = scratch.appendingPathComponent("NSIRD_screencaptureui_SelfTest", isDirectory: true)
        let shot = staged.appendingPathComponent("Screenshot 2026-12-10 at 2.15.43 PM.png")
        let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 2, pixelsHigh: 2, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true,
                                   isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)
        let png = rep?.representation(using: .png, properties: [:]) ?? Data()
        try? fm.createDirectory(at: staged, withIntermediateDirectories: true)
        try? png.write(to: shot)
        let dropView = FileDropWebView(frame: .zero, configuration: WKWebViewConfiguration())
        dropView.uploadsFolder = scratch.appendingPathComponent("uploads", isDirectory: true)
        let uploads = dropView.uploadsFolder.path + "/"

        let thumbnail = NSPasteboard(name: NSPasteboard.Name("real-selftest-\(UUID().uuidString)"))
        defer { thumbnail.releaseGlobally() }
        thumbnail.clearContents()
        let item = NSPasteboardItem()
        item.setString(shot.absoluteString, forType: .fileURL)
        item.setData(png, forType: .png)
        thumbnail.writeObjects([item])
        var got: [String] = []
        let taken = FileDropWebView.carriesFiles(thumbnail, external: true)
            && dropView.takeFiles(from: thumbnail, external: true) { got = $0 }
        try? fm.removeItem(at: staged) // what macOS does when the drop ends
        let kept = got.first.map { fm.contents(atPath: $0) == png } ?? false
        check("the screenshot thumbnail's temporary file is copied into uploads before macOS removes it",
              taken && got.count == 1 && got[0].hasPrefix(uploads) && got[0].hasSuffix("/Screenshot 2026-12-10 at 2.15.43 PM.png") && kept,
              "got \(got)")
        check("a temporary path is told from the user's own files",
              FileDropWebView.isTransient(URL(fileURLWithPath: "/private/var/folders/zz/abc/T/TemporaryItems/NSIRD_screencaptureui_AbC/Screenshot.png"))
              && FileDropWebView.isTransient(shot)
              && !FileDropWebView.isTransient(URL(fileURLWithPath: "/Users/dev/Desktop/Screenshot.png")))

        // The temporary file cannot be read (gone, or not ours to read): the image the drag carries beside it.
        let unreadable = NSPasteboard(name: NSPasteboard.Name("real-selftest-\(UUID().uuidString)"))
        defer { unreadable.releaseGlobally() }
        unreadable.clearContents()
        let gone = NSPasteboardItem()
        gone.setString(shot.absoluteString, forType: .fileURL) // removed above
        gone.setData(png, forType: .png)
        unreadable.writeObjects([gone])
        var goneGot: [String] = []
        let goneTaken = dropView.takeFiles(from: unreadable, external: true) { goneGot = $0 }
        check("a temporary file that cannot be copied goes in as the image the drag carries",
              goneTaken && goneGot.count == 1 && goneGot[0].hasPrefix(uploads) && goneGot[0].hasSuffix("/Screenshot 2026-12-10 at 2.15.43 PM.png")
              && fm.contents(atPath: goneGot[0]) == png,
              "got \(goneGot)")

        // Bare image data (TIFF, no file): saved as a PNG; from inside the page it stays WebKit's.
        let bare = NSPasteboard(name: NSPasteboard.Name("real-selftest-\(UUID().uuidString)"))
        defer { bare.releaseGlobally() }
        bare.clearContents()
        bare.setData(rep?.tiffRepresentation ?? Data(), forType: .tiff)
        var bareGot: [String] = []
        let bareTaken = FileDropWebView.carriesFiles(bare, external: true) && !FileDropWebView.carriesFiles(bare, external: false)
            && dropView.takeFiles(from: bare, external: true) { bareGot = $0 }
        check("a dragged image without a file is saved as a PNG in uploads",
              bareTaken && bareGot.count == 1 && bareGot[0].hasPrefix(uploads) && bareGot[0].hasSuffix(".png")
              && NSBitmapImageRep(data: fm.contents(atPath: bareGot[0]) ?? Data())?.pixelsWide == 2,
              "got \(bareGot)")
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
        let answer = await bridge.saveAll(timeout: 2)
        check("Quit asks the page to save first: saveAll waits for its Promise and reads {saved, failed}",
              (answer?["saved"] as? Int) == 2 && (answer?["failed"] as? Int) == 0, "\(String(describing: answer))")
        let report = await bridge.problemReportURL(timeout: 2)
        check("Report a Problem asks the page for the form's address", report == "https://form.example/", report ?? "nil")
        let opened = await bridge.openFeedback(timeout: 2)
        check("Send Feedback opens the page's window", opened)
        _ = await Self.evaluate(webView, "delete window.orbitApp.openFeedback; 'gone'")
        let absent = await bridge.openFeedback(timeout: 2)
        check("a page without it says no, so the app opens the support page", !absent)
        _ = await Self.evaluate(webView, "window.orbitApp.saveAll = () => new Promise(() => {}); 'hung'")
        let hangStarted = Date()
        let none = await bridge.saveAll(timeout: 0.5)
        let waited = Date().timeIntervalSince(hangStarted)
        check("a page that never answers holds Quit only until the timeout", none == nil && waited < 1.5, String(format: "%.2f s", waited))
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
                        openPalette: rec('openPalette'), spaceEvent: rec('spaceEvent'),
                        problemReportUrl: () => Promise.resolve('https://form.example/'),
                        openFeedback: () => true,
                        saveAll: () => new Promise((r) => setTimeout(() => r({ saved: 2, failed: 0 }), 200)) };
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
            Space(id: "wk~LAB1", title: "Work", windows: nil, savedAt: nil, root: "/home/dev/work", machine: "LAB1"),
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
            check("enter open on a shared desktop: what is missing opens, its own desktops are offered, nothing closes",
                  calls == ["open:pe"] && desktops.calls.isEmpty && events.value.first?.phase == .entering
                  && events.value.last?.phase == .entered && events.value.last?.action == .ownDesktops, "\(calls)")

            controller.moveToOwnDesktops("pe")
            await controller.idle()
            let moved = await api.calls
            check("Move to Its Own Desktops: Close, then Enter on a new desktop", moved == ["open:pe", "close:pe", "open:pe"]
                  && desktops.calls == ["create"] && events.value.last?.phase == .entered && events.value.last?.action == nil,
                  "\(moved) \(desktops.calls)")

            await api.setResult(.close, WindowsActionResult(ok: true, output: "Closed 1 window", need: [.init(app: "VS Code", title: "api")]))
            controller.moveToOwnDesktops("pe")
            await controller.idle()
            let kept = await api.calls
            check("Move stops when a window has unsaved changes", kept.suffix(1) == ["close:pe"] && events.value.last?.phase == .closed, "\(kept)")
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
            check("without Accessibility: open here, offer the settings", calls == ["open:nw"]
                  && desktops.calls.isEmpty && store.desktop(for: "nw") == nil && events.value.last?.phase == .entered
                  && events.value.last?.action == .accessibility && message.contains("Accessibility"), message)
            controller.accessPoll = (0.02, 5)
            controller.enter("pe")
            await controller.idle()
            check("without Accessibility: the same message for a Space that is open", events.value.last?.spaceId == "pe"
                  && events.value.last?.action == .accessibility)
            let before = events.value.count
            desktops.allow()
            for _ in 0..<100 where events.value.count == before || events.value.last?.phase.isBusy == true { try? await Task.sleep(for: .milliseconds(20)) }
            check("Accessibility allowed: Enter goes on by itself", events.value.count > before
                  && events.value.last?.spaceId == "pe" && events.value.last?.action == .ownDesktops, "\(events.value.suffix(2))")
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
            controller.enter("nw")
            await controller.idle()
            let calls = await api.calls
            check("stale remembered desktop: remove it, create a new one", calls == ["open:nw"]
                  && desktops.calls == ["remove:104", "create"] && store.desktop(for: "nw") == 101, "\(calls) \(desktops.calls)")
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
                  calls == ["open:nw", "open:pe"] && maxInFlight == 1 && desktops.calls == ["create"]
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
                  calls == ["open:pe", "close:nw"] && finals == ["pe:entered", "nw:closed"], "\(calls) \(finals)")
        }
        do { // three saved desktops: one new desktop each, its windows, then back to the desktop used last
            let multi = [Space(id: "rs", title: "Research", windows: .init(chromeWindows: 0, vscodeOpen: false, savedAt: nil,
                         mode: "single", desktops: [1, 2, 3], here: 2,
                         list: [.init(desktop: 1, kind: "chrome", title: "Chrome", wid: nil),
                                .init(desktop: 2, kind: "code", title: "api", wid: nil),
                                .init(desktop: 3, kind: "finder", title: "Notes", wid: nil)]), savedAt: nil)]
            let suite = "local.orbit.app.self-test"
            UserDefaults().removePersistentDomain(forName: suite)
            let store = DesktopStore(defaults: UserDefaults(suiteName: suite) ?? .standard, bootId: 1)
            let api = FakeSpacesAPI(spaces: multi)
            let desktops = FakeDesktops(available: true)
            let controller = SpaceController(api: api, desktops: desktops, store: store)
            controller.windowsTimeout = 0.05
            controller.emptyDesktopTimeout = 0.1
            var events: [SpaceController.Event] = []
            var busy: [String] = []
            controller.onEvent = { events.append($0) }
            controller.onBusyChange = { id, on in busy.append("\(id):\(on)") }
            controller.enter("rs")
            await controller.idle()
            let calls = await api.calls
            check("enter by desktop: create and open desktop 1, 2, 3, back to 2",
                  calls == ["open:rs:1", "open:rs:2", "open:rs:3"]
                  && desktops.calls == ["create", "create", "create", "switch:102"]
                  && store.desktops(for: "rs") == [101, 102, 103], "\(calls) \(desktops.calls)")
            check("enter by desktop: progress names the desktop and its windows",
                  events.contains { $0.message == "Desktop 2 of 3: api…" } && events.last?.phase == .entered
                  && events.last?.message == "Opened 3 desktops.", events.map(\.message).joined(separator: " | "))
            check("the watcher is told the Space is busy, then not", busy == ["rs:true", "rs:false"], "\(busy)")

            controller.close("rs")
            await controller.idle()
            check("close removes every empty desktop of the Space", desktops.calls.suffix(3) == ["remove:101", "remove:102", "remove:103"]
                  && store.desktops(for: "rs").isEmpty, "\(desktops.calls)")

            // Mission Control fails after the first desktop: the rest opens on the current desktop.
            let api2 = FakeSpacesAPI(spaces: multi)
            let desktops2 = FakeDesktops(available: true)
            desktops2.failCreateAfter = 1
            let controller2 = SpaceController(api: api2, desktops: desktops2, store: store)
            controller2.windowsTimeout = 0.05
            var last: SpaceController.Event?
            controller2.onEvent = { last = $0 }
            controller2.enter("rs")
            await controller2.idle()
            let calls2 = await api2.calls
            check("fallback: when a desktop cannot be created, the rest opens here",
                  calls2 == ["open:rs:1", "open:rs:2", "open:rs:3"] && desktops2.calls == ["create", "create-failed"]
                  && store.desktops(for: "rs") == [101] && last?.phase == .entered
                  && (last?.message.contains("Opened on this desktop") ?? false), "\(calls2) \(desktops2.calls) \(last?.message ?? "")")

            // Close leaves a window with unsaved changes: its desktop stays until that window closes.
            let api3 = FakeSpacesAPI(spaces: multi)
            await api3.setResult(.close, WindowsActionResult(ok: true, output: "Closed 2 windows; 1 needs you (unsaved changes)",
                                                             need: [.init(app: "VS Code", title: "api")]))
            let desktops3 = FakeDesktops(available: true)
            store.remember([201, 202], for: "rs")
            desktops3.set(existing: [201, 202], windows: [201: 0, 202: 1])
            let controller3 = SpaceController(api: api3, desktops: desktops3, store: store)
            controller3.emptyDesktopTimeout = 0.1
            controller3.close("rs")
            await controller3.idle()
            check("need you: the empty desktop goes, the one with the unsaved window stays",
                  desktops3.calls == ["remove:201"] && store.desktops(for: "rs") == [202] && controller3.leftOpen == ["rs"],
                  "\(desktops3.calls) \(store.desktops(for: "rs"))")
            desktops3.set(existing: [202], windows: [202: 0])
            controller3.tidyIfDone("rs")
            await controller3.idle()
            check("need you: once that window closes, its desktop goes too",
                  desktops3.calls == ["remove:201", "remove:202"] && store.desktops(for: "rs").isEmpty && controller3.leftOpen.isEmpty,
                  "\(desktops3.calls)")

            // An open Space: Enter goes to the desktop the user was on last.
            let open = [Space(id: "rs", title: "Research", windows: .init(chromeWindows: 1, vscodeOpen: false, savedAt: nil,
                        windowCount: 3, mode: "desktops", desktops: [1, 2], here: 2), savedAt: nil)]
            let api4 = FakeSpacesAPI(spaces: open)
            let desktops4 = FakeDesktops(available: true)
            store.remember([301, 302], for: "rs")
            desktops4.set(existing: [301, 302], windows: [301: 1, 302: 2])
            let controller4 = SpaceController(api: api4, desktops: desktops4, store: store)
            var last4: SpaceController.Event?
            controller4.onEvent = { last4 = $0 }
            controller4.enter("rs")
            await controller4.idle()
            let calls4 = await api4.calls
            check("enter an open Space: switch to its desktop used last, no ctx call", calls4.isEmpty
                  && desktops4.calls == ["switch:302"], "\(calls4) \(desktops4.calls)")
            desktops4.current = 302
            controller4.enter("rs")
            await controller4.idle()
            check("enter the Space you are in: the message says so", last4?.message.contains("already") ?? false, last4?.message ?? "")
            controller4.show("rs", desktop: 1)
            await controller4.idle()
            check("Go to Desktop 1: switch to the Space's first desktop", desktops4.calls.last == "switch:301", "\(desktops4.calls)")

            // One of its saved windows is not open: it opens on its desktop.
            let partly = [Space(id: "rs", title: "Research", windows: .init(chromeWindows: 1, vscodeOpen: false, savedAt: nil,
                          windowCount: 1, mode: "desktops", desktops: [1, 2], here: 2,
                          list: [.init(desktop: 1, kind: "code", title: "api", wid: nil, open: false),
                                 .init(desktop: 2, kind: "chrome", title: "Chrome", wid: 5, open: true)]), savedAt: nil)]
            let api5 = FakeSpacesAPI(spaces: partly)
            let desktops5 = FakeDesktops(available: true)
            desktops5.set(existing: [301, 302], windows: [302: 1])
            let controller5 = SpaceController(api: api5, desktops: desktops5, store: store)
            controller5.windowsTimeout = 0.05
            controller5.enter("rs")
            await controller5.idle()
            let calls5 = await api5.calls
            check("enter a partly open Space: the missing window opens on its desktop, then back", calls5 == ["open:rs:1"]
                  && desktops5.calls == ["switch:302", "switch:301", "switch:302"], "\(calls5) \(desktops5.calls)")

            // A desktop added by hand and left empty is created too; there is nothing to open or wait for on it.
            let empty = [Space(id: "rs", title: "Research", windows: .init(chromeWindows: 0, vscodeOpen: false, savedAt: nil,
                         desktops: [1, 2], list: [.init(desktop: 1, kind: "chrome", title: "Chrome", wid: nil, open: false)]), savedAt: nil)]
            store.forget("rs")
            let api6 = FakeSpacesAPI(spaces: empty)
            let desktops6 = FakeDesktops(available: true)
            let controller6 = SpaceController(api: api6, desktops: desktops6, store: store)
            controller6.windowsTimeout = 0.05
            controller6.enter("rs")
            await controller6.idle()
            let calls6 = await api6.calls
            check("enter with an empty desktop: both created, one opened", calls6 == ["open:rs:1"]
                  && desktops6.calls == ["create", "create"], "\(calls6) \(desktops6.calls)")
            UserDefaults().removePersistentDomain(forName: suite)
        }
        do { // the store reads an entry of the older version (one desktop)
            let suite = "local.orbit.app.self-test"
            UserDefaults().removePersistentDomain(forName: suite)
            let defaults = UserDefaults(suiteName: suite) ?? .standard
            defaults.set(["nw": ["desktop": 77, "boot": 1]], forKey: "desktopBySpace")
            let store = DesktopStore(defaults: defaults, bootId: 1)
            store.remember([77, 78], for: "pe")
            store.setExcluded([5, 6], for: "pe")
            check("desktop store: an older entry, a list, windows out of the Space",
                  store.desktops(for: "nw") == [77] && store.desktops(for: "pe") == [77, 78] && store.excluded(for: "pe") == [5, 6]
                  && DesktopStore(defaults: defaults, bootId: 2).desktops(for: "pe").isEmpty
                  && store.spacesWithDesktops.count == 2)
            UserDefaults().removePersistentDomain(forName: suite)
        }
        do { // unknown Space
            let (controller, _, _, _, events, _) = harness()
            controller.enter("nope")
            await controller.idle()
            check("unknown Space fails cleanly", events.value.last?.phase == .failed)
        }
        do { // another machine's Space: no ctx, no desktop
            let (controller, api, desktops, _, events, _) = harness()
            controller.enter("wk~LAB1")
            await controller.idle()
            let afterEnter = events.value.last
            controller.close("wk~LAB1")
            await controller.idle()
            let calls = await api.calls
            check("another machine's Space: Enter and Close fail without ctx or desktops",
                  calls.isEmpty && desktops.calls.isEmpty && afterEnter?.phase == .failed && events.value.last?.phase == .failed
                  && (events.value.last?.message.contains("another computer") ?? false), "\(calls) \(desktops.calls)")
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
        testPaletteShortcut()
    }

    /// Settings changes the palette's shortcut (`paletteShortcut` message): the rules, a change registered at once and
    /// kept, Off, a combination another app holds (here: this process, which Carbon answers the same way), Reset.
    private func testPaletteShortcut() {
        section("palette shortcut (Settings)")
        func set(_ code: String, meta: Bool = false, alt: Bool = false, ctrl: Bool = false, shift: Bool = false) -> BridgeMessage? {
            BridgeMessage(body: ["type": "paletteShortcut", "action": "set", "code": code, "meta": meta, "alt": alt, "ctrl": ctrl, "shift": shift])
        }
        let optCmdP = KeyCombo(code: "KeyP", command: true, option: true, control: false, shift: false)
        check("messages parse: set (code and modifiers), off, reset; a key Real does not take; bad ones rejected",
              set("KeyP", meta: true, alt: true) == .paletteShortcut(.set(KeyCombo(keyCode: kVK_ANSI_P, modifiers: cmdKey | optionKey)))
              && BridgeMessage(body: ["type": "paletteShortcut", "action": "off"]) == .paletteShortcut(.off)
              && BridgeMessage(body: ["type": "paletteShortcut", "action": "reset"]) == .paletteShortcut(.reset)
              && set("Tab", alt: true) == .paletteShortcut(.unsupported)
              && BridgeMessage(body: ["type": "paletteShortcut", "action": "set"]) == nil
              && BridgeMessage(body: ["type": "paletteShortcut", "action": "rm"]) == nil)
        let names = [optCmdP, KeyCombo(code: "Space", command: false, option: true, control: false, shift: false),
                     KeyCombo(code: "F5", command: true, option: false, control: true, shift: true),
                     KeyCombo(code: "Backquote", command: false, option: false, control: true, shift: false)].map { $0?.name ?? "nil" }
        check("names in the Mac's order", names == ["⌥⌘P", "⌥Space", "⌃⇧⌘F5", "⌃`"], names.joined(separator: " "))
        check("the menu shows the same keys", optCmdP?.menuKey == "p" && optCmdP?.menuModifiers == [.option, .command]
              && KeyCombo.optionSpace.menuKey == " " && KeyCombo.optionSpace.menuModifiers == [.option])
        let refusals = [
            KeyCombo(code: "KeyP", command: false, option: false, control: false, shift: true), // ⇧ alone
            KeyCombo(code: "KeyP", command: false, option: false, control: false, shift: false),
            KeyCombo(code: "Space", command: true, option: false, control: false, shift: false),
            KeyCombo(code: "Space", command: false, option: false, control: true, shift: false),
            KeyCombo(code: "KeyQ", command: true, option: false, control: false, shift: false),
            KeyCombo(code: "Digit4", command: true, option: false, control: false, shift: true),
        ].map { $0?.refusal ?? "nil" }
        check("refused: no ⌘ ⌥ ⌃, Spotlight and input source, ⌘ and a key alone, screenshots",
              refusals == ["Add ⌘, ⌥ or ⌃ to the key.", "Add ⌘, ⌥ or ⌃ to the key.", "macOS uses ⌘Space. Pick another.",
                           "macOS uses ⌃Space. Pick another.", "Every app uses ⌘Q. Pick another.", "macOS uses ⇧⌘4. Pick another."],
              refusals.joined(separator: " | "))
        check("allowed: ⌥⌘P, ⌥Space, ⌘F5", optCmdP?.refusal == nil && KeyCombo.optionSpace.refusal == nil
              && KeyCombo(code: "F5", command: true, option: false, control: false, shift: false)?.refusal == nil)
        let call = BridgeCall.paletteShortcut(name: "⌥⌘P", state: .registered, message: nil).script
        check("paletteShortcut call shape", call.hasSuffix(#"paletteShortcut({"name":"⌥⌘P","state":"registered"})"#)
              && BridgeCall.paletteShortcut(name: nil, state: .off, message: nil).script.hasSuffix(#"paletteShortcut({"state":"off"})"#), call)

        let suite = "local.orbit.selftest.shortcut.\(UUID().uuidString)"
        guard let defaults = UserDefaults(suiteName: suite) else { return check("scratch defaults", false) }
        defer { defaults.removePersistentDomain(forName: suite) }
        // Unusual combinations, so no app on this Mac holds them.
        let first = KeyCombo(keyCode: kVK_F11, modifiers: controlKey | optionKey | shiftKey | cmdKey)
        let second = KeyCombo(keyCode: kVK_F12, modifiers: controlKey | optionKey | shiftKey | cmdKey)
        let shortcut = PaletteShortcut(defaults: defaults) {}
        check("⌥Space until the user picks another", shortcut.combo == .optionSpace && defaults.string(forKey: PaletteShortcut.defaultsKey) == nil)
        let changed = shortcut.apply(.set(first))
        check("change: registered at once and kept", changed == nil && shortcut.combo == first && shortcut.state == .registered
              && defaults.string(forKey: PaletteShortcut.defaultsKey) == first.stored, "\(changed ?? "") \(shortcut.state)")
        check("a refused combination changes nothing", shortcut.apply(.set(KeyCombo(keyCode: kVK_Space, modifiers: cmdKey))) == "macOS uses ⌘Space. Pick another."
              && shortcut.apply(.unsupported) == "That key cannot be used. Pick another." && shortcut.combo == first && shortcut.state == .registered)

        let other = HotKey(second) {} // "another app" holds the second combination
        let held = other.register()
        let taken = shortcut.apply(.set(second))
        check("taken: the old one stays registered and the page is told why", held && taken == "Another app uses ⌃⌥⇧⌘F12. Pick another."
              && shortcut.combo == first && shortcut.state == .registered && defaults.string(forKey: PaletteShortcut.defaultsKey) == first.stored,
              "\(taken ?? "nil") \(shortcut.state)")
        shortcut.stop()
        defaults.set(second.stored, forKey: PaletteShortcut.defaultsKey)
        let atLaunch = PaletteShortcut(defaults: defaults) {}
        atLaunch.start()
        check("taken at launch: state taken, with its sentence", atLaunch.state == .taken && atLaunch.combo == second
              && atLaunch.takenMessage == "Another app uses ⌃⌥⇧⌘F12. Pick another.", "\(atLaunch.state)")
        other.unregister()
        check("the same combination again once it is free", atLaunch.apply(.set(second)) == nil && atLaunch.state == .registered)

        check("off: unregistered and kept", atLaunch.apply(.off) == nil && atLaunch.state == .off && atLaunch.combo == nil
              && defaults.string(forKey: PaletteShortcut.defaultsKey) == "off")
        let probe = HotKey(second) {}
        check("off frees the combination", probe.register())
        probe.unregister()
        let offAtLaunch = PaletteShortcut(defaults: defaults) {}
        offAtLaunch.start()
        check("off is remembered", offAtLaunch.state == .off && offAtLaunch.combo == nil)
        let reset = offAtLaunch.apply(.reset)
        if reset == nil {
            check("reset: ⌥Space again, nothing stored", offAtLaunch.combo == .optionSpace && offAtLaunch.state == .registered
                  && defaults.string(forKey: PaletteShortcut.defaultsKey) == nil)
        } else {
            check("reset while ⌥Space is taken: stays off, says why", reset == "Another app uses ⌥Space. Pick another." && offAtLaunch.state == .off, reset ?? "")
        }
        offAtLaunch.stop()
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

    private func testUpdater() async {
        section("updates")
        let v = { (text: String) in Version(text) }
        check("versions compare part by part", v("0.3.0")! < v("0.4.0")! && v("0.10.0")! > v("0.9.9")! && v("1.0")! == v("1.0.0")!
              && v("v1.2.3")?.description == "1.2.3" && v("1.x") == nil && v("") == nil && v("1..2") == nil)
        func feed(_ tag: String, dmg: String = "https://github.com/o/r/releases/download/v9/Real.dmg", draft: Bool = false, pre: Bool = false) -> Data {
            Data("""
            {"tag_name":"\(tag)","html_url":"https://github.com/o/r/releases/tag/\(tag)","draft":\(draft),"prerelease":\(pre),
             "body":"### New\\n- **Home.** Cards.","assets":[{"name":"notes.txt","browser_download_url":"https://x.example/n"},{"name":"Real.dmg","browser_download_url":"\(dmg)"}]}
            """.utf8)
        }
        let good = Release.parse(feed("v0.9.0"))
        check("release: its version and its Real.dmg", good?.version == "0.9.0" && good?.dmgURL.lastPathComponent == "Real.dmg"
              && good?.pageURL.absoluteString == "https://github.com/o/r/releases/tag/v0.9.0")
        // the update copy first (GitHub then counts Real.dmg for new installs only), Real.dmg in older releases
        let both = Data("""
            {"tag_name":"v0.9.0","html_url":"https://github.com/o/r/releases/tag/v0.9.0","draft":false,"prerelease":false,
             "assets":[{"name":"Real.dmg","browser_download_url":"https://github.com/o/r/releases/download/v0.9.0/Real.dmg"},
             {"name":"Real-update.dmg","browser_download_url":"https://github.com/o/r/releases/download/v0.9.0/Real-update.dmg"}]}
            """.utf8)
        check("release: Real-update.dmg before Real.dmg", Release.parse(both)?.dmgURL.lastPathComponent == "Real-update.dmg")
        check("release: its text, for What's New", good?.notes == "### New\n- **Home.** Cards."
              && UpdateState(.available(good!), current: "0.8.0", canInstall: true, announce: false).notes == good?.notes)
        check("release: plain http, a draft and a prerelease are refused", Release.parse(feed("v1", dmg: "http://x.example/Real.dmg")) == nil
              && Release.parse(feed("v1", draft: true)) == nil && Release.parse(feed("v1", pre: true)) == nil && Release.parse(Data("[]".utf8)) == nil)

        let fm = FileManager.default
        let dir = fm.temporaryDirectory.appendingPathComponent("real-update-\(UUID().uuidString)")
        try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: dir) }

        // The check, against a feed file: newer → available, the same version → up to date. No network.
        let feedFile = dir.appendingPathComponent("latest.json")
        try? feed("v99.0.0").write(to: feedFile)
        let updater = Updater(feed: feedFile, currentVersion: "0.3.0", stagingRoot: dir.appendingPathComponent("stage"))
        var seen: [String] = []
        updater.onChange = { phase, announce in seen.append("\(phase.name)\(announce ? "!" : "")") }
        await updater.check(announce: true)
        check("check: a newer release is available (and the user asked)", updater.phase.release?.version == "99.0.0" && seen == ["checking!", "available!"],
              "\(seen)")
        try? feed("v0.3.0").write(to: feedFile)
        let same = Updater(feed: feedFile, currentVersion: "0.3.0")
        await same.check()
        check("check: the same version is up to date", same.phase == .upToDate)
        let missing = Updater(feed: dir.appendingPathComponent("none.json"), currentVersion: "0.3.0")
        await missing.check()
        check("check: no feed → failed, with a message", missing.phase.name == "failed")
        info("this copy installs updates", updater.canInstall ? "yes (\(Bundle.main.bundlePath))" : "no: not in an Applications folder")

        // Signatures: a copy of this app passes; the copy with one changed file does not.
        let own = CodeSignature.designatedRequirement(of: Bundle.main.bundleURL)
        info("designated requirement", own.map(CodeSignature.text) ?? "none")
        let copy = dir.appendingPathComponent("Copy/Real.app")
        try? fm.createDirectory(at: copy.deletingLastPathComponent(), withIntermediateDirectories: true)
        let copied = (try? Updater.run("/usr/bin/ditto", [Bundle.main.bundlePath, copy.path])) != nil
        check("a copy of this app is signed like it", copied && CodeSignature.check(copy, satisfies: own) == errSecSuccess)
        let here = Release(version: Bundle.main.shortVersion, pageURL: URL(string: "https://x.example")!, dmgURL: URL(string: "https://x.example/Real.dmg")!)
        let accepted = Updater.refusal(app: copy, release: here, current: Bundle.main.bundleURL)
        if own.map(CodeSignature.text)?.hasPrefix("cdhash") == true {
            check("an ad-hoc signed copy is never replaced", accepted?.contains("ad hoc") == true, accepted ?? "accepted")
        } else {
            check("… so it is accepted as an update", accepted == nil, accepted ?? "")
        }
        let icon = copy.appendingPathComponent("Contents/Resources/Real.icns")
        if let handle = try? FileHandle(forWritingTo: icon) {
            handle.seekToEndOfFile()
            handle.write(Data([0]))
            try? handle.close()
        }
        check("one changed file breaks the signature", CodeSignature.check(copy, satisfies: own) != errSecSuccess)
        check("… and the update is refused", Updater.refusal(app: copy, release: here, current: Bundle.main.bundleURL) != nil)

        // An image: its Real.app is copied out and the image detached; an unsigned app is refused.
        let image = dir.appendingPathComponent("image")
        let fake = image.appendingPathComponent("Real.app/Contents")
        try? fm.createDirectory(at: fake.appendingPathComponent("MacOS"), withIntermediateDirectories: true)
        let plist: [String: Any] = ["CFBundleIdentifier": Bundle.main.bundleIdentifier ?? "local.orbit.app", "CFBundleShortVersionString": "99.0.0",
                                    "CFBundleExecutable": "Real", "CFBundlePackageType": "APPL"]
        (plist as NSDictionary).write(to: fake.appendingPathComponent("Info.plist"), atomically: true)
        fm.createFile(atPath: fake.appendingPathComponent("MacOS/Real").path, contents: Data("#!/bin/sh\n".utf8), attributes: [.posixPermissions: 0o755])
        let dmg = dir.appendingPathComponent("Real.dmg")
        let made = (try? Updater.run("/usr/bin/hdiutil", ["create", "-quiet", "-volname", "Real", "-srcfolder", image.path, "-format", "UDZO", dmg.path])) != nil
        let into = dir.appendingPathComponent("stage/Real-99.0.0")
        let staged = try? await Task.detached { try Updater.stage(dmg: dmg, into: into) }.value
        check("image: Real.app copied out, the image detached", made && staged.map { fm.fileExists(atPath: $0.appendingPathComponent("Contents/Info.plist").path) } == true
              && !fm.fileExists(atPath: into.appendingPathComponent("mnt").path))
        let latest = Release(version: "99.0.0", pageURL: here.pageURL, dmgURL: here.dmgURL)
        let unsigned = staged.flatMap { Updater.refusal(app: $0, release: latest, current: Bundle.main.bundleURL) }
        check("… an unsigned app is refused", unsigned != nil, unsigned ?? "accepted")
        let wrong = staged.flatMap { Updater.refusal(app: $0, release: Release(version: "98.0.0", pageURL: here.pageURL, dmgURL: here.dmgURL),
                                                     current: Bundle.main.bundleURL) }
        check("… and so is one whose version is not the release's", wrong?.contains("not version") == true, wrong ?? "")

        // The install script: waits for the app to quit, swaps the bundle, cleans up; a failed copy keeps the old one.
        let dest = dir.appendingPathComponent("Apps/Real.app")
        let new = dir.appendingPathComponent("New/Real.app")
        let aside = dir.appendingPathComponent("New/Real-old.app")
        for (bundle, marker) in [(dest, "old"), (new, "new")] {
            try? fm.createDirectory(at: bundle, withIntermediateDirectories: true)
            fm.createFile(atPath: bundle.appendingPathComponent(marker).path, contents: Data())
        }
        let env = ["REAL_UPDATE_NO_OPEN": "1", "PATH": "/usr/bin:/bin:/usr/sbin:/sbin"]
        let app = Process()
        app.executableURL = URL(fileURLWithPath: "/bin/sleep")
        app.arguments = ["0.6"]
        try? app.run()
        let started = Date()
        let script = try? Updater.launchInstall(pid: app.processIdentifier, new: new, dest: dest, aside: aside, environment: env)
        await Task.detached { script?.waitUntilExit() }.value
        let waited = Date().timeIntervalSince(started)
        check("install: waits for the app to quit, then swaps the bundle and cleans up",
              waited >= 0.5 && fm.fileExists(atPath: dest.appendingPathComponent("new").path) && !fm.fileExists(atPath: dest.appendingPathComponent("old").path)
              && !fm.fileExists(atPath: new.path) && !fm.fileExists(atPath: aside.path), String(format: "%.1f s", waited))
        let gone = try? Updater.launchInstall(pid: 999_999, new: dir.appendingPathComponent("Missing/Real.app"), dest: dest, aside: aside, environment: env)
        await Task.detached { gone?.waitUntilExit() }.value
        check("… a failed copy puts the old app back", fm.fileExists(atPath: dest.appendingPathComponent("new").path) && !fm.fileExists(atPath: aside.path))

        check("update messages parse", BridgeMessage(body: ["type": "update", "action": "download"]) == .update(.download)
              && BridgeMessage(body: ["type": "update", "action": "rm"]) == nil)
        let call = BridgeCall.updateState(UpdateState(.available(latest), current: "0.3.0", canInstall: true, announce: false)).script
        check("updateState call shape", call.contains(#""phase":"available""#) && call.contains(#""version":"99.0.0""#) && call.hasPrefix("window.orbitApp && window.orbitApp.updateState("),
              call)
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

        let server = ServerController(client: client, paths: paths)
        let states = Box<[ServerController.State]>([])
        server.onStateChange = { states.value.append($0) }
        let ok = await server.start()
        info("states", "\(states.value)")
        check("server reachable", ok)

        if devServer {
            check("existing server: attached, nothing spawned", server.state == .external && !server.managesProcess)
        } else {
            guard let pid = server.childPid, server.state == .running else {
                await server.stop()
                return check("bundled server spawned and healthy", false)
            }
            check("bundled server spawned and healthy", true, "pid \(pid)")
            await testSharedServer(client: client, pid: pid)
            checkServerEnvironment(pid: pid, paths: paths)
        }

        if let health = await client.health() {
            info("health", "version \(health.version ?? "?")")
            if !devServer {
                check("the bundled server has AJournal actions and chat search on from the first start (scratch config)",
                      health.features.map { $0.journalActions && $0.sessionSearch } == true)
            }
        }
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
        await testQuitSavesThePage(endpoint: endpoint)

        let stream = EventStream(endpoint: endpoint)
        let agents = Box<Int?>(nil)
        stream.onEvent = { if case .agents(let list) = $0 { agents.value = list.count } }
        stream.start()
        let gotFrame = await Self.waitUntil(seconds: 15) { agents.value != nil }
        stream.stop()
        check("/ws/events delivers an agents frame", gotFrame, agents.value.map { "\($0) agents" } ?? "nothing within 15 s")

        if !devServer {
            checkCtxWrapper(paths)
            guard let pid = server.childPid else { return check("server still owned before stop", false) }
            let started = Date()
            await server.stop(grace: 3)
            let ms = Int(Date().timeIntervalSince(started) * 1000)
            let gone = kill(pid, 0) != 0
            let answering = await client.health() != nil
            check("stop: SIGTERM, process gone, port free", server.state == .stopped && gone && !answering, "\(ms) ms")
        }
    }

    /// The web UI as the main window loads it answers Quit's call (orbitApp.saveAll), so Quit can wait for the page's
    /// unsaved work (a board, a note) before it stops the server.
    private func testQuitSavesThePage(endpoint: ServerEndpoint) async {
        let bridge = WebBridge(name: "self-test-quit", endpoint: endpoint)
        let webView = WebViews.make(bridge: bridge)
        let window = Self.offscreenWindow(webView)
        defer { window.close() }
        webView.load(URLRequest(url: endpoint.origin))
        let ready = await Self.waitUntil(seconds: 30) { bridge.isReady }
        let answer = ready ? await bridge.saveAll(timeout: 2) : nil
        check("the web UI answers Quit's saveAll with {saved, failed}", ready && (answer?["failed"] as? Int) == 0 && answer?["saved"] != nil,
              ready ? "\(String(describing: answer))" : "the page never posted ready")
    }

    /// Quit from inside a Task (the alert of a server that did not start, --ui-smoke) hears the app delegate, which
    /// answers from a Task of its own once the page is saved and the server stopped. The answer here is no.
    private func testQuitFromTask() async {
        section("Quit")
        @MainActor final class Delegate: NSObject, NSApplicationDelegate {
            var answeredBy: String?
            func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
                Task { answer("the delegate's Task") }
                // a Quit that holds the main queue would wait for ever: the run loop lets it go
                let timer = Timer(timeInterval: 2, repeats: false) { _ in MainActor.assumeIsolated { self.answer("the timeout") } }
                RunLoop.main.add(timer, forMode: .common)
                return .terminateLater
            }
            private func answer(_ by: String) {
                guard answeredBy == nil else { return }
                answeredBy = by
                NSApp.reply(toApplicationShouldTerminate: false)
            }
        }
        let delegate = Delegate(), before = NSApp.delegate
        NSApp.delegate = delegate
        NSApp.quit()
        _ = await Self.waitUntil(seconds: 5) { delegate.answeredBy != nil }
        NSApp.delegate = before
        check("Quit from a Task gets the app's answer", delegate.answeredBy == "the delegate's Task", delegate.answeredBy ?? "no answer")
    }

    /// Opening a second build used to kill the first one's server when this legacy file existed.
    private func testSharedServer(client: OrbitClient, pid: pid_t) async {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("real-peer-\(UUID().uuidString)")
        let paths = AppPaths(environment: ["ORBIT_HOME": dir.path])
        defer { try? FileManager.default.removeItem(at: dir) }
        let legacyFile = dir.appendingPathComponent("app-server.pid")
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            try Data("\(pid)\n".utf8).write(to: legacyFile)
        } catch {
            return check("prepare the older build’s pid file", false, error.localizedDescription)
        }
        let peer = ServerController(client: client, paths: paths)
        let up = await peer.start()
        check("a second build shares a healthy server recorded by an older build",
              up && peer.state == .external && !peer.managesProcess && kill(pid, 0) == 0)
        await peer.stop()
        let healthy = await client.health() != nil
        check("quitting the second build preserves the same server", healthy && kill(pid, 0) == 0)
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
                        "ORBIT_WEB_DIST=\(paths.webDist.path)", "ORBIT_FEEDBACK_URL=off", "/.local/bin"]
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

    func windows(_ action: WindowsAction, space spaceId: String, desktop: Int?) async throws -> WindowsActionResult {
        calls.append("\(action.rawValue):\(spaceId)" + (desktop.map { ":\($0)" } ?? ""))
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
    private var available: Bool
    var current = 1
    private var nextId = 101
    private var existing: Set<Int> = []
    var failCreateAfter: Int?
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

    var isAvailable: Bool { lock.withLock { available } }
    func allow() { lock.withLock { available = true } }
    func requestAccess() {}
    func currentDesktopId() -> Int? { current }
    func windowCount(onDesktop id: Int) -> Int? { lock.withLock { windows[id] ?? 0 } }
    func exists(_ id: Int) -> Bool { lock.withLock { existing.contains(id) } }

    func switchTo(_ id: Int) async throws {
        lock.withLock { log.append("switch:\(id)") }
    }

    func createDesktopAndSwitch() async throws -> Int? {
        let fail: Bool = lock.withLock {
            guard let n = failCreateAfter, log.filter({ $0 == "create" }).count >= n else { return false }
            log.append("create-failed")
            return true
        }
        if fail { throw DesktopError.missionControlUnavailable("add-desktop button not found") }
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

/// A file promise for the drop check: never fulfilled, only put on a scratch pasteboard.
final class SelfTestPromise: NSObject, NSFilePromiseProviderDelegate, Sendable {
    static let shared = SelfTestPromise()
    func filePromiseProvider(_ provider: NSFilePromiseProvider, fileNameForType fileType: String) -> String { "shot.png" }
    func filePromiseProvider(_ provider: NSFilePromiseProvider, writePromiseTo url: URL, completionHandler: @escaping (Error?) -> Void) {
        completionHandler(nil)
    }
}
