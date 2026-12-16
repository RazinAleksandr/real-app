// Desktops: create, switch to and remove macOS desktops (Mission Control "Spaces") for Orbit's Spaces.
//
// macOS has no public API for desktops. This uses two well-known, SIP-compatible techniques:
// - Reading the current desktop id and the desktop order through SkyLight's read-only calls (CGSGetActiveSpace,
//   CGSCopyManagedDisplaySpaces), loaded with dlsym so a missing symbol degrades instead of crashing.
// - Driving Mission Control's own UI through the Accessibility API, which needs the Accessibility permission:
//   add a desktop with its "+" button, switch by pressing a desktop's thumbnail, remove with AXRemoveDesktop.
// Without the permission `isAvailable` is false and callers open windows on the current desktop.
import AppKit
import ApplicationServices

protocol DesktopManaging: AnyObject {
    var isAvailable: Bool { get }
    func requestAccess()
    func currentDesktopId() -> Int?
    func createDesktopAndSwitch() async throws -> Int?
    func removeDesktop(_ id: Int) async throws
    func windowCount(onDesktop id: Int) -> Int?
    func exists(_ id: Int) -> Bool
    func switchTo(_ id: Int) async throws
}

/// An app window as the window server sees it: number, owner, frame [x, y, w, h], the desktop it is on.
struct SeenWindow: Equatable, Sendable {
    let wid: Int
    let pid: Int32
    let app: String
    let bounds: [Int]
    let desktop: Int
}

enum DesktopError: LocalizedError {
    case notTrusted
    case missionControlUnavailable(String)
    case timeout(String)

    var errorDescription: String? {
        switch self {
        case .notTrusted: return "Real needs the Accessibility permission to manage desktops."
        case .missionControlUnavailable(let s): return "Mission Control: \(s)"
        case .timeout(let s): return "Timed out: \(s)"
        }
    }
}

// MARK: - SkyLight (read-only)

private enum SkyLight {
    typealias MainConnectionFn = @convention(c) () -> Int32
    typealias ActiveSpaceFn = @convention(c) (Int32) -> UInt64
    typealias CopyDisplaySpacesFn = @convention(c) (Int32) -> Unmanaged<CFArray>?

    nonisolated(unsafe) private static let handle = dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_LAZY)

    private static func sym<T>(_ name: String, _: T.Type) -> T? {
        guard let h = handle, let p = dlsym(h, name) else { return nil }
        return unsafeBitCast(p, to: T.self)
    }

    static let mainConnection = sym("CGSMainConnectionID", MainConnectionFn.self)
    static let activeSpace = sym("CGSGetActiveSpace", ActiveSpaceFn.self)
    static let copyDisplaySpaces = sym("CGSCopyManagedDisplaySpaces", CopyDisplaySpacesFn.self)
    typealias CopySpacesForWindowsFn = @convention(c) (Int32, Int32, CFArray) -> Unmanaged<CFArray>?
    static let copySpacesForWindows = sym("CGSCopySpacesForWindows", CopySpacesForWindowsFn.self)

    /// Number of ordinary app windows (layer 0, any app but the Dock) on a desktop; nil if it cannot be told.
    /// Uses window ids and owners only, which need no Screen Recording permission.
    static func windowCount(onSpace space: Int) -> Int? {
        guard let conn = mainConnection, let spacesFor = copySpacesForWindows,
              let info = CGWindowListCopyWindowInfo([.optionAll, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]
        else { return nil }
        var count = 0
        for w in info {
            guard (w[kCGWindowLayer as String] as? Int) == 0,
                  let id = w[kCGWindowNumber as String] as? Int,
                  (w[kCGWindowOwnerName as String] as? String) != "Dock",
                  let bounds = w[kCGWindowBounds as String] as? [String: CGFloat],
                  (bounds["Width"] ?? 0) > 50, (bounds["Height"] ?? 0) > 50 else { continue }
            let spaces = (spacesFor(conn(), 7, [id] as CFArray)?.takeRetainedValue() as? [NSNumber]) ?? []
            if spaces.contains(where: { $0.intValue == space }) { count += 1 }
        }
        return count
    }

    /// Ordinary windows (layer 0, larger than 100 pt) of the given apps, with the desktop each is on. Window numbers,
    /// owners and frames need no Screen Recording permission.
    static func windows(ofApps bundles: Set<String>) -> [SeenWindow] {
        guard let conn = mainConnection, let spacesFor = copySpacesForWindows,
              let info = CGWindowListCopyWindowInfo([.optionAll, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]
        else { return [] }
        var bundleOf: [Int32: String?] = [:]
        var out: [SeenWindow] = []
        for w in info {
            guard (w[kCGWindowLayer as String] as? Int) == 0,
                  let id = w[kCGWindowNumber as String] as? Int,
                  let pid = w[kCGWindowOwnerPID as String] as? Int32,
                  let b = w[kCGWindowBounds as String] as? [String: CGFloat],
                  (b["Width"] ?? 0) > 100, (b["Height"] ?? 0) > 100 else { continue }
            if bundleOf[pid] == nil { bundleOf[pid] = NSRunningApplication(processIdentifier: pid)?.bundleIdentifier }
            guard let app = bundleOf[pid] ?? nil, bundles.contains(app) else { continue }
            let spaces = (spacesFor(conn(), 7, [id] as CFArray)?.takeRetainedValue() as? [NSNumber]) ?? []
            guard spaces.count == 1, let desktop = spaces.first?.intValue else { continue } // on every desktop: no one's
            let frame = [b["X"] ?? 0, b["Y"] ?? 0, b["Width"] ?? 0, b["Height"] ?? 0].map { Int($0.rounded()) }
            out.append(SeenWindow(wid: id, pid: pid, app: app, bounds: frame, desktop: desktop))
        }
        return out
    }

    static func currentSpace() -> Int? {
        guard let conn = mainConnection, let active = activeSpace else { return nil }
        let id = active(conn())
        return id == 0 ? nil : Int(id)
    }

    /// Desktop ids of the display that shows the current desktop, in Mission Control order
    /// (normal desktops and full-screen spaces, left to right).
    static func orderedSpacesOfCurrentDisplay() -> [Int] {
        guard let conn = mainConnection, let copy = copyDisplaySpaces,
              let arr = copy(conn())?.takeRetainedValue() as? [[String: Any]] else { return [] }
        let current = currentSpace()
        var fallback: [Int] = []
        for display in arr {
            let spaces = (display["Spaces"] as? [[String: Any]] ?? []).compactMap { ($0["ManagedSpaceID"] as? NSNumber)?.intValue }
            if fallback.isEmpty { fallback = spaces }
            if let c = current, spaces.contains(c) { return spaces }
        }
        return fallback
    }
}

// MARK: - Accessibility helpers

private extension AXUIElement {
    func attr<T>(_ name: String) -> T? {
        var v: CFTypeRef?
        guard AXUIElementCopyAttributeValue(self, name as CFString, &v) == .success else { return nil }
        return v as? T
    }

    var children: [AXUIElement] { attr(kAXChildrenAttribute) ?? [] }
    var role: String { attr(kAXRoleAttribute) ?? "" }
    var subrole: String { attr(kAXSubroleAttribute) ?? "" }
    var identifier: String { attr(kAXIdentifierAttribute) ?? "" }
    var title: String { attr(kAXTitleAttribute) ?? "" }
    var axDescription: String { attr(kAXDescriptionAttribute) ?? "" }

    var actions: [String] {
        var names: CFArray?
        guard AXUIElementCopyActionNames(self, &names) == .success else { return [] }
        return (names as? [String]) ?? []
    }

    @discardableResult
    func perform(_ action: String) -> Bool {
        AXUIElementPerformAction(self, action as CFString) == .success
    }

    /// Depth-first search, bounded so a strange tree cannot hang the caller.
    func first(maxDepth: Int = 8, where match: (AXUIElement) -> Bool) -> AXUIElement? {
        if match(self) { return self }
        guard maxDepth > 0 else { return nil }
        for c in children {
            if let hit = c.first(maxDepth: maxDepth - 1, where: match) { return hit }
        }
        return nil
    }
}

// MARK: - Desktops

final class Desktops: DesktopManaging {
    private let pollInterval: UInt64 = 80_000_000 // 80 ms

    var isAvailable: Bool { AXIsProcessTrusted() }

    func requestAccess() {
        // The string value of kAXTrustedCheckOptionPrompt (the global is not concurrency-safe).
        _ = AXIsProcessTrustedWithOptions(["AXTrustedCheckOptionPrompt": true] as CFDictionary)
    }

    func currentDesktopId() -> Int? { SkyLight.currentSpace() }

    func windowCount(onDesktop id: Int) -> Int? { SkyLight.windowCount(onSpace: id) }

    func exists(_ id: Int) -> Bool { SkyLight.orderedSpacesOfCurrentDisplay().contains(id) }

    func windows(ofApps bundles: Set<String>) -> [SeenWindow] { SkyLight.windows(ofApps: bundles) }

    /// Titles of an app's windows on the current desktop, by window number (Accessibility; AX lists only the windows
    /// of the current desktop). Empty without the permission.
    func titles(pid: Int32) -> [Int: String] {
        guard isAvailable, let getWindow = Self.axGetWindow else { return [:] }
        let app = AXUIElementCreateApplication(pid)
        var out: [Int: String] = [:]
        for w in (app.attr(kAXWindowsAttribute) as [AXUIElement]?) ?? [] {
            var wid: CGWindowID = 0
            guard getWindow(w, &wid) == .success, wid != 0 else { continue }
            out[Int(wid)] = w.title
        }
        return out
    }

    /// Brings one window to the front: its app, then the window (Accessibility). The caller switches desktops first.
    func raise(wid: Int, pid: Int32) {
        NSRunningApplication(processIdentifier: pid)?.activate()
        guard isAvailable, let getWindow = Self.axGetWindow else { return }
        let app = AXUIElementCreateApplication(pid)
        for w in (app.attr(kAXWindowsAttribute) as [AXUIElement]?) ?? [] {
            var id: CGWindowID = 0
            if getWindow(w, &id) == .success, Int(id) == wid { w.perform(kAXRaiseAction as String); return }
        }
    }

    /// The window number behind an AX window: HIServices' `_AXUIElementGetWindow`, loaded with dlsym like SkyLight.
    private typealias AXGetWindowFn = @convention(c) (AXUIElement, UnsafeMutablePointer<CGWindowID>) -> AXError
    private static let axGetWindow: AXGetWindowFn? = {
        guard let p = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "_AXUIElementGetWindow") else { return nil }
        return unsafeBitCast(p, to: AXGetWindowFn.self)
    }()

    /// Switches to one of the current display's desktops through Mission Control.
    func switchTo(_ id: Int) async throws {
        guard SkyLight.currentSpace() != id else { return }
        guard isAvailable else { throw DesktopError.notTrusted }
        guard exists(id) else { throw DesktopError.missionControlUnavailable("the desktop is gone") }
        _ = try await openSpacesBar()
        do {
            try await switchInMissionControl(to: id)
            try? await Task.sleep(nanoseconds: 300_000_000)
        } catch {
            await closeMissionControl()
            throw error
        }
    }

    /// Adds a desktop at the end of the current display's desktops and switches to it. Returns its id.
    func createDesktopAndSwitch() async throws -> Int? {
        guard isAvailable else { throw DesktopError.notTrusted }
        let before = Set(SkyLight.orderedSpacesOfCurrentDisplay())
        let bar = try await openSpacesBar()
        guard let add = addButton(in: bar) else {
            await closeMissionControl()
            throw DesktopError.missionControlUnavailable("add-desktop button not found")
        }
        add.perform(kAXPressAction as String)
        do {
            // macOS reports the new desktop before Mission Control finishes animating its thumbnail.
            let id = try await poll(timeout: 3, what: "new desktop") { () -> Int? in
                SkyLight.orderedSpacesOfCurrentDisplay().first { !before.contains($0) }
            }
            try await switchInMissionControl(to: id)
            try? await Task.sleep(nanoseconds: 300_000_000) // let the switch animation settle before windows open
            return id
        } catch {
            await closeMissionControl()
            throw error
        }
    }

    /// With Mission Control open, presses the desktop's thumbnail, which switches there and closes Mission Control.
    /// Elements are looked up afresh on every attempt: Mission Control rebuilds them while it animates.
    private func switchInMissionControl(to id: Int) async throws {
        for _ in 0..<3 {
            try await Task.sleep(nanoseconds: 400_000_000)
            guard let index = SkyLight.orderedSpacesOfCurrentDisplay().firstIndex(of: id),
                  let dock = dock, let bar = spacesBar(in: dock), let list = desktopList(in: bar) else { continue }
            let items = list.children
            guard index < items.count else { continue }
            items[index].perform(kAXPressAction as String)
            if (try? await poll(timeout: 1.5, what: "switch", { SkyLight.currentSpace() == id ? true : nil })) != nil { return }
        }
        throw DesktopError.timeout("switch to the desktop")
    }

    /// Removes a desktop by id (its windows, if any, move to a neighbour desktop). No-op if it no longer exists or is
    /// the display's only desktop.
    func removeDesktop(_ id: Int) async throws {
        guard isAvailable else { throw DesktopError.notTrusted }
        guard exists(id), SkyLight.orderedSpacesOfCurrentDisplay().count > 1 else { return }
        _ = try await openSpacesBar()
        do {
            // Desktops can be reordered by recent use, so the index is read each time; thumbnails get their actions
            // only once Mission Control's opening animation ends.
            let target = try await poll(timeout: 2.5, what: "desktop thumbnail") { () -> AXUIElement? in
                guard let index = SkyLight.orderedSpacesOfCurrentDisplay().firstIndex(of: id),
                      let dock = self.dock, let bar = self.spacesBar(in: dock), let list = self.desktopList(in: bar) else { return nil }
                let items = list.children
                guard index < items.count, items[index].actions.contains("AXRemoveDesktop") else { return nil }
                return items[index]
            }
            target.perform("AXRemoveDesktop")
            _ = try? await poll(timeout: 2, what: "desktop removal") { () -> Bool? in self.exists(id) ? nil : true }
        } catch {
            await closeMissionControl()
            throw error
        }
        await closeMissionControl()
    }

    // MARK: Mission Control

    private var dock: AXUIElement? {
        guard let app = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.dock").first else { return nil }
        return AXUIElementCreateApplication(app.processIdentifier)
    }

    /// Opens Mission Control and returns its "Spaces Bar" group (the strip with desktop thumbnails and "+").
    private func openSpacesBar() async throws -> AXUIElement {
        guard let dock = dock else { throw DesktopError.missionControlUnavailable("Dock is not running") }
        if let bar = spacesBar(in: dock) { return bar } // already open
        NSWorkspace.shared.open(URL(fileURLWithPath: "/System/Applications/Mission Control.app"))
        return try await poll(timeout: 3, what: "Mission Control") { self.spacesBar(in: dock) }
    }

    private func closeMissionControl() async {
        guard let dock = dock, spacesBar(in: dock) != nil else { return }
        NSWorkspace.shared.open(URL(fileURLWithPath: "/System/Applications/Mission Control.app")) // toggles
        _ = try? await poll(timeout: 2, what: "Mission Control to close") { () -> Bool? in
            self.spacesBar(in: dock) == nil ? true : nil
        }
    }

    /// Mission Control's "Spaces Bar" (`mc.spaces`) on the display that shows the current desktop: an AXList
    /// `mc.spaces.list` of desktop buttons (AXPress switches, AXRemoveDesktop removes) and the `mc.spaces.add` button.
    /// Identifiers are not localized; the structural match is a fallback for macOS versions without them.
    private func spacesBar(in dock: AXUIElement) -> AXUIElement? {
        guard let mc = dock.children.first(where: { $0.identifier == "mc" }) else { return nil }
        let bars = mc.children.compactMap { display in
            display.first(maxDepth: 2) { $0.identifier == "mc.spaces" }
                ?? display.first(maxDepth: 3) { el in
                    el.role == kAXGroupRole as String
                        && el.children.contains { $0.role == kAXListRole as String && $0.children.contains { $0.role == kAXButtonRole as String } }
                }
        }
        guard bars.count > 1 else { return bars.first }
        let count = SkyLight.orderedSpacesOfCurrentDisplay().count
        return bars.first { (desktopList(in: $0)?.children.count ?? -1) == count } ?? bars.first
    }

    private func desktopList(in bar: AXUIElement) -> AXUIElement? {
        bar.children.first { $0.identifier == "mc.spaces.list" } ?? bar.children.first { $0.role == kAXListRole as String }
    }

    private func addButton(in bar: AXUIElement) -> AXUIElement? {
        bar.children.first { $0.identifier == "mc.spaces.add" }
            ?? bar.children.first { $0.role == kAXButtonRole as String && $0.actions.contains(kAXPressAction as String) }
    }

    private func poll<T>(timeout: TimeInterval, what: String, _ check: @escaping () -> T?) async throws -> T {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if let v = check() { return v }
            try await Task.sleep(nanoseconds: pollInterval)
        }
        throw DesktopError.timeout(what)
    }

    // MARK: Diagnostics

    /// Text dump of Mission Control's accessibility tree, for `--desktops-dump` (opens and closes Mission Control).
    func dumpMissionControl() async -> String {
        guard isAvailable else { return "not trusted for Accessibility" }
        var out = "current desktop: \(SkyLight.currentSpace().map(String.init) ?? "?")\n"
        out += "desktops (current display): \(SkyLight.orderedSpacesOfCurrentDisplay())\n"
        guard let dock = dock else { return out + "no Dock" }
        let wasOpen = spacesBar(in: dock) != nil
        if !wasOpen { NSWorkspace.shared.open(URL(fileURLWithPath: "/System/Applications/Mission Control.app")) }
        try? await Task.sleep(nanoseconds: 900_000_000)
        func walk(_ el: AXUIElement, _ depth: Int) {
            guard depth < 8 else { return }
            let pad = String(repeating: "  ", count: depth)
            out += "\(pad)\(el.role) sub=\(el.subrole) id=\(el.identifier) title=\(el.title) desc=\(el.axDescription) actions=\(el.actions)\n"
            for c in el.children { walk(c, depth + 1) }
        }
        if let mc = dock.children.first(where: { $0.identifier == "mc" }) { walk(mc, 0) } else { out += "Mission Control not shown\n" }
        if !wasOpen { await closeMissionControl() }
        return out
    }
}
