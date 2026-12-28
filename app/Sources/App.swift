// Orbit.app entry point and composition root: builds the parts, wires them together and owns the app lifecycle.
// See APP.md for the design; each part lives in its own file.
import AppKit

@main
@MainActor
enum OrbitMain {
    static func main() {
        let options = LaunchOptions.parse(CommandLine.arguments)
        let app = NSApplication.shared
        let delegate: NSApplicationDelegate
        if options.selfTest {
            delegate = HeadlessRunner { await SelfTest(options: options).run() }
        } else if options.desktopsDump {
            delegate = HeadlessRunner {
                print(await Desktops().dumpMissionControl())
                return true
            }
        } else {
            delegate = AppDelegate(options: options)
        }
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuItemValidation {
    private let options: LaunchOptions
    private let paths: AppPaths
    private let endpoint: ServerEndpoint
    private let client: OrbitClient
    private let state = AppState()
    private let server: ServerController
    private let events: EventStream
    private let desktops = Desktops()
    private let spaceController: SpaceController
    private let windowWatcher: WindowWatcher
    private let notifications = NotificationController()
    private let loginItem = LoginItem()
    private let zoom = InterfaceZoom()
    private let updater = Updater()
    private let mainWindow: MainWindowController
    private let palette: PaletteController
    private var statusMenu: StatusMenuController?
    private var paletteShortcut: PaletteShortcut?
    private let appIcon = AppIcon()
    private var spacesPoll: Task<Void, Never>?
    private var hasReachedServer = false
    private var launchedAsLoginItem = false

    init(options: LaunchOptions) {
        self.options = options
        let environment = ProcessInfo.processInfo.environment
        paths = AppPaths(environment: environment)
        endpoint = ServerEndpoint.resolve(override: options.port, environment: environment, configFile: paths.configFile)
        client = OrbitClient(endpoint: endpoint)
        server = ServerController(client: client, paths: paths)
        events = EventStream(endpoint: endpoint)
        spaceController = SpaceController(api: client, desktops: desktops)
        windowWatcher = WindowWatcher(desktops: desktops, store: spaceController.store, file: paths.desktopMap)
        mainWindow = MainWindowController(endpoint: endpoint)
        palette = PaletteController(endpoint: endpoint)
        super.init()
    }

    // MARK: Lifecycle

    func applicationWillFinishLaunching(_ notification: Notification) {
        Quarantine.releaseOwnBundle() // before the bundled server starts: its PTY helper must not be quarantined
        launchedAsLoginItem = Self.isLoginItemLaunch()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.mainMenu = MainMenu.build(MainMenu.Actions(
            settings: #selector(openSettings(_:)), checkForUpdates: #selector(checkForUpdates(_:)), reload: #selector(reloadPage),
            zoomIn: #selector(zoomIn(_:)), zoomOut: #selector(zoomOut(_:)), actualSize: #selector(actualSize(_:)),
            switchLayout: #selector(switchLayout(_:)), sendFeedback: #selector(sendFeedback(_:)), reportProblem: #selector(reportProblem(_:)),
            openSupport: #selector(openSupport(_:))))
        wire()
        statusMenu = makeStatusMenu()
        paletteShortcut = PaletteShortcut { [weak self] in self?.palette.toggle() }
        paletteShortcut?.start()
        if options.uiSmokeSeconds == nil { notifications.activate() }

        if options.uiSmokeSeconds != nil {
            NSApp.setActivationPolicy(.accessory)
            mainWindow.showBehindOtherWindows() // a test run must not take the keyboard
        } else if launchedAsLoginItem {
            NSApp.setActivationPolicy(.accessory) // start quietly in the menu bar
        } else {
            showMainWindow()
        }
        Task { await startServer() }
        if let seconds = options.uiSmokeSeconds { scheduleSmokeReport(after: seconds) } else { updater.start() }
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        guard let link = urls.first(where: isShareLink) else { return }
        showMainWindow()
        mainWindow.bridge.call(.openShareLink(link.absoluteString))
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showMainWindow() // Dock icon, Finder, `open -a Orbit`
        return false
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        paletteShortcut?.stop()
        events.stop()
        windowWatcher.stop()
        Task {
            // First the page saves what it has not saved yet (a board's last strokes, the note being written): a
            // WKWebView page gets no pagehide when the app quits, and the server it saves to stops next.
            let answer = await mainWindow.bridge.saveAll(timeout: 2)
            Log.bridge.info("quit: saveAll answered \(answer.map { "\($0)" } ?? "nothing", privacy: .public)")
            if server.managesProcess { await server.stop(grace: 3) }
            NSApp.reply(toApplicationShouldTerminate: true)
        }
        return .terminateLater
    }

    // MARK: Wiring

    private func wire() {
        mainWindow.setZoom(zoom.level)
        palette.setZoom(zoom.level)
        zoom.onChange = { [weak self] level in
            guard let self else { return }
            self.mainWindow.setZoom(level)
            self.palette.setZoom(level)
            self.mainWindow.bridge.call(.zoomChanged(level, announce: true))
        }

        server.onStateChange = { [weak self] state in self?.serverStateChanged(state) }
        server.onReachable = { [weak self] in self?.serverReachable() }

        events.onEvent = { [weak self] event in self?.handle(event) }

        mainWindow.onVisibilityChange = { [weak self] in self?.updateActivationPolicy() }
        mainWindow.bridge.onMessage = { [weak self] message in self?.handle(message, from: .main) }
        palette.bridge.onMessage = { [weak self] message in self?.handle(message, from: .palette) }

        spaceController.onEvent = { [weak self] event in self?.spaceEvent(event) }
        spaceController.onSelectSpace = { [weak self] id in self?.mainWindow.bridge.call(.selectSpace(id)) }
        spaceController.onBusyChange = { [weak self] id, busy in self?.windowWatcher.setBusy(id, busy) }
        windowWatcher.onChanged = { [weak self] id in self?.autosaveSpace(id) }
        windowWatcher.onTick = { [weak self] ids in ids.forEach { self?.spaceController.tidyIfDone($0) } }
        windowWatcher.onWindowAdded = { [weak self] id, wid, title, app in
            guard let self else { return }
            self.mainWindow.bridge.call(.spaceWindowAdded(spaceId: id, wid: wid, title: title, app: app))
        }

        updater.onChange = { [weak self] phase, announce in self?.updateChanged(phase, announce: announce) }

        notifications.onOpenNote = { [weak self] id in
            self?.showMainWindow()
            self?.mainWindow.bridge.call(.openNote(id))
        }
        notifications.onOpenAgent = { [weak self] id in self?.openAgent(id) }
        notifications.reminders = client
        notifications.onOpenSuggestion = { [weak self] id in
            self?.showMainWindow()
            self?.mainWindow.bridge.call(.openSuggestion(id))
        }
        notifications.onCloseSuggestion = { [weak self] id in
            guard let client = self?.client else { return }
            Task { try? await client.closeSuggestion(id) }
        }
        notifications.shouldPresentWhileActive = { [weak self] in
            guard let self else { return true }
            return !(NSApp.isActive && self.mainWindow.isKey)
        }
    }

    private func makeStatusMenu() -> StatusMenuController {
        let actions = StatusMenuController.Actions(
            openOrbit: { [weak self] in self?.showMainWindow() },
            togglePalette: { [weak self] in self?.palette.toggle() },
            enterSpace: { [weak self] id in self?.enterSpace(id) },
            closeSpace: { [weak self] id in self?.closeSpace(id) },
            showSpace: { [weak self] id in
                self?.showMainWindow()
                self?.mainWindow.bridge.call(.selectSpace(id))
            },
            openAgent: { [weak self] id in self?.openAgent(id) },
            refresh: { [weak self] in self?.refreshSpaces() },
            toggleLaunchAtLogin: { [weak self] in self?.loginItem.toggle() },
            grantAccessibility: { [weak self] in self?.grantAccessibility() },
            openServerLog: { [weak self] in
                guard let self else { return }
                NSWorkspace.shared.open(self.paths.serverLog)
            },
            quit: { NSApp.terminate(nil) })
        return StatusMenuController(state: state, actions: actions) { [weak self] in
            StatusMenuController.Settings(
                hotKey: self?.paletteShortcut?.combo,
                hotKeyRegistered: self?.paletteShortcut?.state == .registered,
                launchAtLogin: self?.loginItem.state ?? .disabled,
                launchAtLoginError: self?.loginItem.lastError,
                accessibilityGranted: self?.desktops.isAvailable ?? false)
        }
    }

    // MARK: Server

    private func startServer() async {
        let ok = await server.start()
        guard !ok, !hasReachedServer, case .failed(let message) = server.state else { return }
        presentStartFailure(message)
    }

    private func serverStateChanged(_ newState: ServerController.State) {
        state.server = newState
        switch newState {
        case .failed(let message):
            mainWindow.showServerProblem(message, logPath: paths.serverLog.path)
        case .restarting(let seconds):
            mainWindow.showServerProblem("The Real server stopped. Restarting in \(seconds) s…",
                                         logPath: paths.serverLog.path)
        default:
            break
        }
    }

    private func serverReachable() {
        if !hasReachedServer { Task { [client] in await JournalReminders.migrate(client) } }
        hasReachedServer = true
        mainWindow.loadAppIfNeeded()
        palette.preload()
        events.reconnectNow()
        refreshSpaces()
        startSpacesPoll()
        if options.uiSmokeSeconds == nil { windowWatcher.start() } // a test run never writes the user's desktops.json
    }

    /// The only modal alert: the server could not be started at all.
    private func presentStartFailure(_ message: String) {
        let alert = NSAlert()
        alert.alertStyle = .critical
        alert.messageText = "Real could not start its server"
        alert.informativeText = "\(message)\n\nLog: \(paths.serverLog.path)"
        alert.addButton(withTitle: "Try Again")
        alert.addButton(withTitle: "Open Log")
        alert.addButton(withTitle: "Quit")
        NSApp.activateApp()
        switch alert.runModal() {
        case .alertFirstButtonReturn: Task { await startServer() }
        case .alertSecondButtonReturn: NSWorkspace.shared.open(paths.serverLog)
        default: NSApp.quit()
        }
    }

    // MARK: Data

    /// /api/spaces every 10 s while a server answers (APP.md "Menu bar").
    private func startSpacesPoll() {
        guard spacesPoll == nil else { return }
        spacesPoll = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(10))
                guard let self else { return }
                if self.state.server.isUsable { self.refreshSpaces() }
            }
        }
    }

    private func refreshSpaces() {
        Task {
            do {
                let spaces = try await client.spaces()
                // Spaces of another machine show its name; an older server without /api/machines shows its id.
                let machines = spaces.contains(where: \.isRemote) ? (try? await client.machines()) ?? [] : []
                state.setSpaces(spaces, machines: machines)
            } catch {
                state.setSpacesError(error.localizedDescription)
            }
        }
    }

    private func handle(_ event: ServerEvent) {
        switch event {
        case .agents(let agents):
            notifications.withdraw(agentIds: state.setAgents(agents))
        case .notify(let notice):
            if state.record(notice) { notifications.post(notice) }
        case .reminder(let reminder):
            notifications.post(reminder)
        case .note(let id, let due):
            if !due { notifications.withdraw(noteId: id) }
        case .suggestion(let suggestion):
            notifications.post(suggestion)
        }
    }

    // MARK: Bridge and Spaces

    private enum Page { case main, palette }

    private func handle(_ message: BridgeMessage, from page: Page) {
        switch message {
        case .enterSpace(let id): enterSpace(id)
        case .closeSpace(let id): closeSpace(id)
        case .openAgent(let id, let draft, let viewOnly):
            palette.hide(restoreFocus: false)
            openAgent(id, draft: draft, viewOnly: viewOnly)
        case .copyShareLink(let link):
            guard page == .main else { return }
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(link, forType: .string)
        case .closePalette:
            palette.hide(restoreFocus: true)
        case .zoom(let action):
            zoom.apply(action)
        case .update(let action):
            update(action)
        case .pickFolder(let requestId, let start, let message):
            // only the main window has the New Space dialog; the palette panel gets no picker
            guard page == .main else { return palette.bridge.call(.folderPicked(requestId: requestId, path: nil)) }
            mainWindow.pickFolder(start: start, message: message) { [weak self] url in
                self?.mainWindow.bridge.call(.folderPicked(requestId: requestId, path: url?.path))
            }
        case .previewFile(let path):
            FilePreview.shared.preview(path)
        case .openFile(let path):
            FilePreview.shared.open(path)
        case .openFolder(let path):
            FilePreview.shared.openFolder(path)
        case .showSpaceWindow(let id, let desktop, let wid):
            if let wid, let w = windowWatcher.window(wid) {
                Task { [weak self] in
                    guard let self else { return }
                    self.spaceController.show(id, desktop: desktop)
                    await self.spaceController.idle()
                    self.desktops.raise(wid: w.wid, pid: w.pid)
                }
            } else {
                spaceController.show(id, desktop: desktop)
            }
        case .removeSpaceWindow(let id, let wid):
            windowWatcher.exclude(wid: wid, from: id)
            autosaveSpace(id)
        case .layout(let layout):
            if page == .main { pageLayout = layout }
        case .grantAccessibility: grantAccessibility()
        case .moveSpaceToDesktops(let id): spaceController.moveToOwnDesktops(id)
        case .windowDrag:
            if page == .main { mainWindow.barPressed() }
        case .theme(let dark):
            if page == .main { mainWindow.setTheme(dark: dark) }
        case .feedback(let on):
            if page == .main { MainMenu.showFeedback(on, in: NSApp.mainMenu?.items.last?.submenu) }
        case .paletteShortcut(let change):
            guard page == .main, let paletteShortcut else { return }
            sendPaletteShortcut(refused: paletteShortcut.apply(change))
        case .appIcon(let id):
            guard page == .main else { return }
            if appIcon.choose(id) {
                appIcon.apply()
                appIcon.announce()
            }
            mainWindow.bridge.call(.appIcon(appIcon.current))
        case .ready(let name):
            Log.bridge.info("\(page == .main ? "main" : "palette") page ready (page=\(name ?? "-"))")
            if page == .main {
                mainWindow.bridge.call(.zoomChanged(zoom.level, announce: false))
                updateChanged(updater.phase, announce: false) // a reloaded page learns where the update is
                sendPaletteShortcut(refused: nil)
                mainWindow.bridge.call(.appIcon(appIcon.current))
            }
        }
    }

    /// The page's Settings row and tour step show the shortcut as it is now; `refused` says why a change was not made.
    private func sendPaletteShortcut(refused: String?) {
        guard let paletteShortcut else { return }
        mainWindow.bridge.call(.paletteShortcut(name: paletteShortcut.combo?.name, state: paletteShortcut.state,
                                                message: refused ?? paletteShortcut.takenMessage))
    }

    // MARK: Updates

    private func update(_ action: UpdateAction) {
        switch action {
        case .check: Task { await updater.check(announce: true) }
        case .download: Task { await updater.download() }
        case .install: updater.installAndRelaunch()
        case .notes:
            NSWorkspace.shared.open(updater.phase.release?.pageURL ?? URL(string: "https://github.com/RazinAleksandr/real-app/releases")!)
        }
    }

    private func updateChanged(_ phase: Updater.Phase, announce: Bool) {
        mainWindow.bridge.call(.updateState(UpdateState(phase, current: updater.currentVersion, canInstall: updater.canInstall,
                                                        announce: announce)))
    }

    @objc private func checkForUpdates(_ sender: Any?) {
        showMainWindow()
        Task { await updater.check(announce: true) }
    }

    /// A Space of another machine has no windows on this Mac: Enter and Close are not offered for it, and a request
    /// that comes anyway is dropped here (SpaceController checks again against a fresh list).
    private func enterSpace(_ id: String) {
        guard !state.isRemoteSpace(id) else { return Log.spaces.info("enter \(id) ignored: another machine's Space") }
        spaceController.enter(id)
    }

    /// Puts Real in the Accessibility list (macOS may show its own question) and opens that page of System Settings.
    private func grantAccessibility() {
        desktops.requestAccess()
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility") {
            NSWorkspace.shared.open(url)
        }
    }

    private func closeSpace(_ id: String) {
        guard !state.isRemoteSpace(id) else { return Log.spaces.info("close \(id) ignored: another machine's Space") }
        spaceController.close(id)
    }

    /// A Space's windows changed: ctx saves it (only if something did change), then the sidebar refreshes.
    private func autosaveSpace(_ id: String) {
        Task { [weak self] in
            guard let self else { return }
            _ = try? await self.client.windows(.autosave, space: id)
            self.refreshSpaces()
        }
    }

    /// Progress goes to both pages (the palette can start Enter/Close too) and to the menu.
    private func spaceEvent(_ event: SpaceController.Event) {
        state.setPhase(event.phase, for: event.spaceId)
        let call = BridgeCall.spaceEvent(spaceId: event.spaceId, phase: event.phase, message: event.message, action: event.action?.rawValue)
        mainWindow.bridge.call(call)
        palette.bridge.call(call)
        if !event.phase.isBusy { refreshSpaces() }
        // The message has a button, and the Space's windows just came in front of it.
        if event.action != nil { showMainWindow() }
    }

    // MARK: Windows and activation

    /// Shows the main window and opens the agent there (palette, menu, notification).
    private func openAgent(_ agentId: String, draft: String? = nil, viewOnly: Bool = false) {
        showMainWindow()
        mainWindow.bridge.call(.openAgent(agentId, draft: draft, viewOnly: viewOnly))
    }

    private func showMainWindow() {
        NSApp.setActivationPolicy(.regular)
        appIcon.apply()
        NSApp.unhide(nil)
        mainWindow.show()
    }

    /// A Dock icon only while the main window is on screen or minimised.
    private func updateActivationPolicy() {
        let shown = mainWindow.isShown
        let policy: NSApplication.ActivationPolicy = shown ? .regular : .accessory
        if NSApp.activationPolicy() != policy {
            NSApp.setActivationPolicy(policy)
            appIcon.apply()
        }
        // With no window left, give the keyboard back to the app below instead of keeping an invisible focus.
        if !shown, NSApp.isActive, !palette.isVisible { NSApp.hide(nil) }
    }

    @objc private func reloadPage() {
        mainWindow.reload()
    }

    // MARK: Menu: Settings and zoom

    @objc private func openSettings(_ sender: Any?) {
        showMainWindow()
        mainWindow.bridge.call(.openSettings())
    }

    private var pageLayout = PageLayout()

    @objc private func switchLayout(_ sender: Any?) {
        showMainWindow()
        mainWindow.bridge.call(.switchLayout())
    }

    /// The page's window; the support page, with an email address, when the page is not there (the server is down).
    @objc private func sendFeedback(_ sender: Any?) {
        showMainWindow()
        Task {
            if !(await mainWindow.bridge.openFeedback(timeout: 1.5)) { NSWorkspace.shared.open(ProblemReport.support) }
        }
    }

    @objc private func reportProblem(_ sender: Any?) {
        Task {
            let page = await mainWindow.bridge.problemReportURL(timeout: 1.5)
            NSWorkspace.shared.open(ProblemReport.url(fromPage: page))
        }
    }

    @objc private func openSupport(_ sender: Any?) { NSWorkspace.shared.open(ProblemReport.support) }

    @objc private func zoomIn(_ sender: Any?) { zoom.apply(.zoomIn) }
    @objc private func zoomOut(_ sender: Any?) { zoom.apply(.zoomOut) }
    @objc private func actualSize(_ sender: Any?) { zoom.apply(.reset) }

    func validateMenuItem(_ menuItem: NSMenuItem) -> Bool {
        switch menuItem.action {
        case #selector(zoomIn(_:)): return zoom.canZoomIn
        case #selector(zoomOut(_:)): return zoom.canZoomOut
        case #selector(actualSize(_:)): return !zoom.isActualSize
        case #selector(switchLayout(_:)):
            menuItem.state = pageLayout.mobile ? .on : .off
            return !pageLayout.narrow
        default: return true
        }
    }

    /// True when launchd started the app as a login item.
    private static func isLoginItemLaunch() -> Bool {
        guard let event = NSAppleEventManager.shared().currentAppleEvent,
              event.eventID == kAEOpenApplication,
              let property = event.paramDescriptor(forKeyword: keyAEPropData) else { return false }
        return property.enumCodeValue == keyAELaunchedAsLogInItem
    }

    // MARK: UI smoke test

    /// `--ui-smoke N`: run normally for N seconds, print what is up, quit (stopping a bundled server).
    private func scheduleSmokeReport(after seconds: Double) {
        Task {
            try? await Task.sleep(for: .seconds(seconds))
            let report: [(String, String)] = [
                ("server.state", "\(server.state)"),
                ("server.managesProcess", "\(server.managesProcess)"),
                ("server.childPid", server.childPid.map(String.init) ?? "-"),
                ("endpoint", endpoint.origin.absoluteString),
                ("mainWindow.shown", "\(mainWindow.isShown)"),
                ("mainWindow.url", mainWindow.currentURL?.absoluteString ?? "-"),
                ("mainWindow.bridge", mainWindow.bridge.readiness ?? "not ready"),
                ("palette.bridge", palette.bridge.readiness ?? "not ready"),
                ("events.connected", "\(events.isConnected)"),
                ("state.spaces", "\(state.visibleSpaces.map(\.id))"),
                ("state.agents", "\(state.agents.count)"),
                ("statusItem", "\(statusMenu?.isInstalled ?? false)"),
                ("hotKey", "\(paletteShortcut?.combo?.name ?? "off") \(paletteShortcut?.state.rawValue ?? "-") (status \(paletteShortcut?.lastStatus ?? 0))"),
                ("activationPolicy", "\(NSApp.activationPolicy().rawValue)"),
            ]
            for (key, value) in report { print("ui-smoke \(key) = \(value)") }
            fflush(stdout)
            NSApp.quit()
        }
    }
}

/// The app's main menu. No ⌘W, ⌘N, ⌘K or ⌘1…9: the web UI uses those keys. ⌘, is in both: the page handles it
/// when it has focus, the menu item otherwise.
enum MainMenu {
    struct Actions {
        let settings: Selector
        let checkForUpdates: Selector
        let reload: Selector
        let zoomIn: Selector
        let zoomOut: Selector
        let actualSize: Selector
        let switchLayout: Selector
        let sendFeedback: Selector
        let reportProblem: Selector
        let openSupport: Selector
    }

    @MainActor
    static func build(_ actions: Actions) -> NSMenu {
        let main = NSMenu()
        func submenu(_ title: String, _ items: [NSMenuItem]) -> NSMenu {
            let menu = NSMenu(title: title)
            items.forEach(menu.addItem)
            let holder = NSMenuItem(title: title, action: nil, keyEquivalent: "")
            holder.submenu = menu
            main.addItem(holder)
            return menu
        }
        func item(_ title: String, _ action: Selector?, _ key: String = "",
                  _ modifiers: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
            item.keyEquivalentModifierMask = modifiers
            return item
        }

        _ = submenu("Real", [
            item("About Real", #selector(NSApplication.orderFrontStandardAboutPanel(_:))),
            item("Check for Updates…", actions.checkForUpdates),
            .separator(),
            item("Settings…", actions.settings, ","),
            .separator(),
            item("Hide Real", #selector(NSApplication.hide(_:)), "h"),
            item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
            item("Show All", #selector(NSApplication.unhideAllApplications(_:))),
            .separator(),
            item("Quit Real", #selector(NSApplication.terminate(_:)), "q"),
        ])
        _ = submenu("Edit", [
            item("Undo", Selector(("undo:")), "z"),
            item("Redo", Selector(("redo:")), "z", [.command, .shift]),
            .separator(),
            item("Cut", #selector(NSText.cut(_:)), "x"),
            item("Copy", #selector(NSText.copy(_:)), "c"),
            item("Paste", #selector(NSText.paste(_:)), "v"),
            item("Select All", #selector(NSText.selectAll(_:)), "a"),
        ])
        // ⌘= zooms in too (no Shift needed), through a hidden twin of "Zoom In".
        let zoomInEquals = item("Zoom In", actions.zoomIn, "=")
        zoomInEquals.isHidden = true
        zoomInEquals.allowsKeyEquivalentWhenHidden = true
        _ = submenu("View", [
            item("Actual Size", actions.actualSize, "0"),
            item("Zoom In", actions.zoomIn, "+"),
            zoomInEquals,
            item("Zoom Out", actions.zoomOut, "-"),
            .separator(),
            item("Mobile Layout", actions.switchLayout),
            .separator(),
            item("Reload", actions.reload, "r"),
            .separator(),
            item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
        ])
        let window = submenu("Window", [
            item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
            item("Zoom", #selector(NSWindow.performZoom(_:))),
            .separator(),
            item("Bring All to Front", #selector(NSApplication.arrangeInFront(_:))),
        ])
        NSApp.windowsMenu = window
        let help = submenu("Help", [
            item("Send Feedback…", actions.sendFeedback),
            item("Report a Problem…", actions.reportProblem),
            item("Report by Email…", actions.openSupport),
        ])
        NSApp.helpMenu = help
        showFeedback(false, in: help)
        return main
    }

    /// Help has one way to write to the author, Send Feedback…, or the two others while the page cannot send it.
    @MainActor
    static func showFeedback(_ on: Bool, in help: NSMenu?) {
        for (index, item) in (help?.items ?? []).prefix(3).enumerated() { item.isHidden = (index == 0) != on }
    }
}
