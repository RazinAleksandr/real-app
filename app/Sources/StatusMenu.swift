// The menu-bar item (APP.md "Menu bar"). The menu is rebuilt from AppState each time it opens, so opening it never
// waits for the network; the icon shows how many agents need input.
import AppKit

@MainActor
final class StatusMenuController: NSObject, NSMenuDelegate {
    struct Actions {
        var openOrbit: () -> Void
        var togglePalette: () -> Void
        var enterSpace: (String) -> Void
        var closeSpace: (String) -> Void
        var showSpace: (String) -> Void
        var openAgent: (String) -> Void
        var refresh: () -> Void
        var toggleLaunchAtLogin: () -> Void
        var grantAccessibility: () -> Void
        var openServerLog: () -> Void
        var quit: () -> Void
    }

    /// Read when the menu opens.
    struct Settings {
        /// The palette's shortcut; nil when the user turned it off.
        var hotKey: KeyCombo?
        var hotKeyRegistered: Bool
        var launchAtLogin: LoginItem.State
        var launchAtLoginError: String?
        var accessibilityGranted: Bool
    }

    private let statusItem: NSStatusItem
    private let menu = NSMenu()
    private let state: AppState
    private let actions: Actions
    private let settings: () -> Settings
    private var shownBadge: (waiting: Int, usable: Bool)?

    init(state: AppState, actions: Actions, settings: @escaping () -> Settings) {
        self.state = state
        self.actions = actions
        self.settings = settings
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        super.init()
        menu.delegate = self
        menu.autoenablesItems = false
        statusItem.menu = menu
        statusItem.button?.imagePosition = .imageLeading
        updateButton()
        state.observe { [weak self] in self?.updateButton() }
    }

    var isInstalled: Bool { statusItem.button != nil }

    /// Template icon (adapts to light/dark menu bars), with a count while agents need input.
    func updateButton() {
        guard let button = statusItem.button else { return }
        let waiting = state.needsInput.count
        let usable = state.server.isUsable
        if let shown = shownBadge, shown == (waiting, usable) { return }
        shownBadge = (waiting, usable)
        button.image = Self.markImage
        button.title = waiting > 0 ? " \(waiting)" : ""
        button.font = NSFont.monospacedDigitSystemFont(ofSize: NSFont.systemFontSize, weight: .medium)
        button.imagePosition = waiting > 0 ? .imageLeading : .imageOnly
        button.appearsDisabled = !usable
        button.toolTip = waiting > 0 ? "Real: \(waiting) waiting for input" : "Real"
    }

    /// The app's mark for the menu bar: the icon's orb as a disc with its R cut out (app/Resources/AppIcon.svg), drawn
    /// as a template image so it follows the menu bar's light/dark appearance.
    static let markImage: NSImage = {
        let image = NSImage(size: NSSize(width: 16, height: 16), flipped: true) { _ in
            // The R in the SVG's units (x 25 to 73, y 22 to 78, y down), 8 pt tall and centred like the icon's.
            let r = NSBezierPath()
            r.move(to: NSPoint(x: 25, y: 22))
            r.line(to: NSPoint(x: 54, y: 22))
            r.appendArc(withCenter: NSPoint(x: 54.018, y: 39), radius: 17, startAngle: -90.06, endAngle: 65.75, clockwise: false)
            r.line(to: NSPoint(x: 73, y: 78))
            r.line(to: NSPoint(x: 57, y: 78))
            r.line(to: NSPoint(x: 47, y: 56))
            r.line(to: NSPoint(x: 41, y: 56))
            r.line(to: NSPoint(x: 41, y: 78))
            r.line(to: NSPoint(x: 25, y: 78))
            r.close()
            r.move(to: NSPoint(x: 41, y: 30))
            r.line(to: NSPoint(x: 41, y: 47))
            r.line(to: NSPoint(x: 53, y: 47))
            r.appendArc(withCenter: NSPoint(x: 53, y: 38.5), radius: 8.5, startAngle: 90, endAngle: -90, clockwise: true)
            r.close()
            var t = AffineTransform(translationByX: 4.75, byY: 4)
            t.scale(8 / 56)
            t.translate(x: -25, y: -22)
            r.transform(using: t)
            let mark = NSBezierPath(ovalIn: NSRect(x: 0, y: 0, width: 16, height: 16))
            mark.append(r)
            mark.windingRule = .evenOdd
            NSColor.black.setFill()
            mark.fill()
            return true
        }
        image.isTemplate = true
        image.accessibilityDescription = "Real"
        return image
    }()

    // MARK: NSMenuDelegate

    func menuNeedsUpdate(_ menu: NSMenu) {
        rebuild()
    }

    func menuWillOpen(_ menu: NSMenu) {
        actions.refresh() // fresher data for the next time; this one shows the cache (≤ 10 s old)
    }

    // MARK: Building

    private func rebuild() {
        menu.removeAllItems()
        let now = Date()
        let settings = settings()

        if let problem = state.server.problem {
            menu.addItem(note(problem, symbol: "exclamationmark.triangle"))
            menu.addItem(action("Open Server Log", #selector(openServerLog)))
            menu.addItem(.separator())
        }

        addSpaces(now: now)
        addAgents(now: now)

        menu.addItem(action("Open Real", #selector(openOrbit), key: "o"))
        let palette = action("Palette", #selector(togglePalette), key: settings.hotKey?.menuKey ?? "",
                             modifiers: settings.hotKey?.menuModifiers ?? [])
        if let hotKey = settings.hotKey, !settings.hotKeyRegistered {
            palette.toolTip = "\(hotKey.name) is taken by another app; this item still opens the palette."
        }
        menu.addItem(palette)
        menu.addItem(.separator())

        let login = action("Launch at Login", #selector(toggleLaunchAtLogin))
        login.state = settings.launchAtLogin == .enabled ? .on : .off
        if settings.launchAtLogin == .requiresApproval { login.state = .mixed }
        menu.addItem(login)
        if settings.launchAtLogin == .requiresApproval {
            menu.addItem(note("Allow Real in System Settings → Login Items"))
        }
        if let error = settings.launchAtLoginError { menu.addItem(note(error.clipped(70))) }
        if !settings.accessibilityGranted {
            let grant = action("Grant Accessibility…", #selector(grantAccessibility))
            grant.toolTip = "Lets Real give each Space its own desktop (Mission Control)."
            menu.addItem(grant)
        }
        menu.addItem(.separator())
        menu.addItem(action("Quit Real", #selector(quit), key: "q"))
    }

    private func addSpaces(now: Date) {
        menu.addItem(header("Spaces"))
        let spaces = state.visibleSpaces
        if spaces.isEmpty {
            menu.addItem(note(state.spacesError.map { "Unavailable: \($0.clipped(60))" } ?? "No Spaces yet"))
        }
        for space in spaces {
            let phase = state.spacePhases[space.id]
            let label = Self.label(of: space, among: spaces, machines: state.machines, phase: phase, now: now)
            let item = NSMenuItem(title: label.title, action: nil, keyEquivalent: "")
            item.attributedTitle = twoPart(label.title, label.detail)
            let submenu = NSMenu()
            submenu.autoenablesItems = false
            if space.isRemote {
                // its windows are on that machine, not this Mac's desktops: nothing to enter or close here
                item.image = symbol("server.rack")
            } else {
                item.image = symbol(space.hasOpenWindows ? "circle.inset.filled" : "circle")
                let enter = action("Enter", #selector(enterSpace(_:)), value: space.id)
                enter.isEnabled = phase == nil
                let close = action("Close", #selector(closeSpace(_:)), value: space.id)
                close.isEnabled = phase == nil && space.hasOpenWindows
                submenu.addItem(enter)
                submenu.addItem(close)
                submenu.addItem(.separator())
            }
            submenu.addItem(action("Show in Real", #selector(showSpace(_:)), value: space.id))
            item.submenu = submenu
            menu.addItem(item)
        }
        menu.addItem(.separator())
    }

    private func addAgents(now: Date) {
        let waiting = state.needsInput
        let finished = state.recentlyFinished(now: now)
        guard !waiting.isEmpty || !finished.isEmpty else { return }
        if !waiting.isEmpty {
            menu.addItem(header("Needs Input"))
            for agent in waiting.prefix(8) {
                let item = action(agent.name, #selector(openAgent(_:)), value: agent.id)
                item.attributedTitle = twoPart(agent.name.clipped(40), state.spaceTitle(agent.spaceId) ?? "")
                item.image = symbol("exclamationmark.bubble.fill", color: .systemOrange)
                menu.addItem(item)
            }
        }
        if !finished.isEmpty {
            menu.addItem(header("Recently Finished"))
            for agent in finished {
                let item = action(agent.name, #selector(openAgent(_:)), value: agent.agentId)
                item.attributedTitle = twoPart(agent.name.clipped(40), RelativeTime.ago(agent.at, now: now))
                item.image = symbol("checkmark.circle.fill", color: .systemGreen)
                menu.addItem(item)
            }
        }
        menu.addItem(.separator())
    }

    /// A Space's row: "Work · grace  online" for a Space of another machine; "Personal  ~/work/personal · closed"
    /// when another Space (on the same machine) has the same title; else "Research  open · saved 12s ago".
    static func label(of space: Space, among spaces: [Space], machines: [Machine], phase: SpacePhase?, now: Date,
                      home: String = NSHomeDirectory()) -> (title: String, detail: String) {
        let twin = spaces.contains {
            $0.id != space.id && $0.machine == space.machine
                && $0.title.localizedCaseInsensitiveCompare(space.title) == .orderedSame
        }
        let folder = twin ? space.root.map { space.isRemote ? $0 : shortPath($0, home: home) } : nil
        guard let short = space.machine else {
            return (space.title, [folder, windowState(of: space, phase: phase, now: now)].compactMap { $0 }.joined(separator: " · "))
        }
        let machine = machines.first { $0.short == short }
        let status: String = switch machine?.status {
        case "online": "online"
        case "offline": "offline"
        case "failed": "removed there"
        default: "connecting…"
        }
        return ("\(space.title) · \(machine?.name ?? short)", [folder, status].compactMap { $0 }.joined(separator: " · "))
    }

    /// "/Users/dev/work/personal" → "~/work/personal".
    static func shortPath(_ path: String, home: String) -> String {
        let home = home.hasSuffix("/") ? String(home.dropLast()) : home
        if path == home { return "~" }
        return path.hasPrefix(home + "/") ? "~" + path.dropFirst(home.count) : path
    }

    /// "open · saved 12s ago", "closed · saved 3h ago", "entering…".
    static func windowState(of space: Space, phase: SpacePhase?, now: Date) -> String {
        if let phase, phase.isBusy { return "\(phase.rawValue)…" }
        var parts = [space.hasOpenWindows ? "open" : "closed"]
        if let saved = space.lastSaved { parts.append("saved \(RelativeTime.ago(saved, now: now))") }
        return parts.joined(separator: " · ")
    }

    // MARK: Item helpers

    private func action(_ title: String, _ selector: Selector, key: String = "",
                        modifiers: NSEvent.ModifierFlags = .command, value: String? = nil) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: selector, keyEquivalent: key)
        item.keyEquivalentModifierMask = modifiers
        item.target = self
        item.representedObject = value
        return item
    }

    private func header(_ title: String) -> NSMenuItem {
        if #available(macOS 14.0, *) { return .sectionHeader(title: title) }
        let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        item.isEnabled = false
        return item
    }

    private func note(_ text: String, symbol name: String? = nil) -> NSMenuItem {
        let item = NSMenuItem(title: text, action: nil, keyEquivalent: "")
        item.isEnabled = false
        if let name { item.image = symbol(name) }
        return item
    }

    private func twoPart(_ title: String, _ detail: String) -> NSAttributedString {
        let text = NSMutableAttributedString(string: title, attributes: [.font: NSFont.menuFont(ofSize: 0)])
        guard !detail.isEmpty else { return text }
        text.append(NSAttributedString(string: "  \(detail)", attributes: [
            .font: NSFont.menuFont(ofSize: NSFont.smallSystemFontSize),
            .foregroundColor: NSColor.secondaryLabelColor,
        ]))
        return text
    }

    private func symbol(_ name: String, color: NSColor? = nil) -> NSImage? {
        var configuration = NSImage.SymbolConfiguration(pointSize: 12, weight: .regular)
        if let color { configuration = configuration.applying(.init(paletteColors: [color])) }
        let image = NSImage(systemSymbolName: name, accessibilityDescription: nil)?.withSymbolConfiguration(configuration)
        image?.isTemplate = color == nil
        return image
    }

    // MARK: Actions

    @objc private func openOrbit() { actions.openOrbit() }
    @objc private func togglePalette() { actions.togglePalette() }
    @objc private func toggleLaunchAtLogin() { actions.toggleLaunchAtLogin() }
    @objc private func grantAccessibility() { actions.grantAccessibility() }
    @objc private func openServerLog() { actions.openServerLog() }
    @objc private func quit() { actions.quit() }

    @objc private func enterSpace(_ sender: NSMenuItem) {
        if let id = sender.representedObject as? String { actions.enterSpace(id) }
    }

    @objc private func closeSpace(_ sender: NSMenuItem) {
        if let id = sender.representedObject as? String { actions.closeSpace(id) }
    }

    @objc private func showSpace(_ sender: NSMenuItem) {
        if let id = sender.representedObject as? String { actions.showSpace(id) }
    }

    @objc private func openAgent(_ sender: NSMenuItem) {
        if let id = sender.representedObject as? String { actions.openAgent(id) }
    }
}
