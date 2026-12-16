// The window watcher (APP.md "A Space's windows"): which Chrome, VS Code, Cursor and Finder windows are on which
// Space's desktops. Every two seconds, and when the desktop changes, it writes desktops.json for ctx (the Space's
// desktops in order, the desktop shown now, the windows taken out of the Space, every such window with its desktop
// and title), asks the server to save a Space whose windows changed, and tells the page when the user moved a window
// onto a Space's desktop (a toast with Undo). Titles come from Accessibility, which lists only the current desktop's
// windows, so they are remembered by window number.
import AppKit

@MainActor
final class WindowWatcher {
    static let apps: Set<String> = ["com.google.Chrome", "com.microsoft.VSCode", "com.todesktop.230313mzl4w4u92", "com.apple.finder"]

    /// A window was moved onto a Space's desktop by the user (not by Enter): the page shows "X is now in Space".
    var onWindowAdded: ((_ spaceId: String, _ wid: Int, _ title: String, _ app: String) -> Void)?
    /// A Space's windows changed (opened, closed, moved, resized): save it (debounced here).
    var onChanged: ((_ spaceId: String) -> Void)?
    /// Each tick: a Space left open by Close may lose its emptied desktops.
    var onTick: ((_ spaceIds: [String]) -> Void)?

    private let desktops: Desktops
    private let store: DesktopStore
    private let file: URL
    private var timer: Timer?
    private var observer: NSObjectProtocol?
    private var titles: [Int: String] = [:]
    private var lastDesktop: [Int: Int] = [:]
    private var signatures: [String: String] = [:]
    private var lastWritten: Data?
    private var busy: Set<String> = []
    private var quietUntil: [String: Date] = [:]
    private var pendingSave: [String: Task<Void, Never>] = [:]
    private var windowsByWid: [Int: SeenWindow] = [:]

    init(desktops: Desktops, store: DesktopStore, file: URL) {
        self.desktops = desktops
        self.store = store
        self.file = file
    }

    func start() {
        guard timer == nil else { return }
        timer = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.tick() }
        }
        observer = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.activeSpaceDidChangeNotification, object: nil, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated { self?.tick() }
        }
        tick()
    }

    func stop() {
        timer?.invalidate()
        timer = nil
        if let observer { NSWorkspace.shared.notificationCenter.removeObserver(observer) }
        observer = nil
        try? FileManager.default.removeItem(at: file) // ctx goes back to Chrome profiles and folders
    }

    /// Enter or Close runs on the Space: its windows come and go, so it is not saved and no toast is shown; a few
    /// seconds more after it ends, for the windows that open late.
    func setBusy(_ spaceId: String, _ isBusy: Bool) {
        if isBusy {
            busy.insert(spaceId)
            pendingSave[spaceId]?.cancel()
        } else {
            busy.remove(spaceId)
            quietUntil[spaceId] = Date().addingTimeInterval(6)
        }
        tick()
    }

    /// Remove from Space (or Undo of the toast): the window stays where it is but is no longer the Space's.
    func exclude(wid: Int, from spaceId: String) {
        store.setExcluded(store.excluded(for: spaceId).union([wid]), for: spaceId)
        signatures[spaceId] = nil
        tick()
    }

    /// The window, its app and desktop, for Show Window.
    func window(_ wid: Int) -> SeenWindow? { windowsByWid[wid] }

    func tick() {
        let spaces = store.spacesWithDesktops.mapValues { $0.filter(desktops.exists) }.filter { !$0.value.isEmpty }
        guard !spaces.isEmpty else {
            write(spaces: [:], windows: [])
            lastDesktop = [:]
            return
        }
        let seen = desktops.windows(ofApps: Self.apps)
        let current = desktops.currentDesktopId()
        for pid in Set(seen.filter { $0.desktop == current }.map(\.pid)) {
            for (wid, title) in desktops.titles(pid: pid) where !title.isEmpty { titles[wid] = title }
        }
        let alive = Set(seen.map(\.wid))
        titles = titles.filter { alive.contains($0.key) }
        windowsByWid = Dictionary(seen.map { ($0.wid, $0) }, uniquingKeysWith: { a, _ in a })

        var spaceOf: [Int: String] = [:]
        for (id, list) in spaces { for d in list { spaceOf[d] = id } }
        let now = Date()
        let quiet = { (id: String) in self.busy.contains(id) || (self.quietUntil[id].map { now < $0 } ?? false) }

        for w in seen {
            guard let id = spaceOf[w.desktop] else { continue }
            var excluded = store.excluded(for: id)
            // Moved here from another desktop by the user: the window joins the Space (again).
            if let before = lastDesktop[w.wid], before != w.desktop, !quiet(id) {
                if excluded.remove(w.wid) != nil { store.setExcluded(excluded, for: id) }
                onWindowAdded?(id, w.wid, titles[w.wid] ?? appName(w.app), w.app)
            }
        }
        lastDesktop = Dictionary(seen.map { ($0.wid, $0.desktop) }, uniquingKeysWith: { a, _ in a })

        write(spaces: spaces, windows: seen)

        for (id, list) in spaces {
            let excluded = store.excluded(for: id)
            let mine = seen.filter { list.contains($0.desktop) && !excluded.contains($0.wid) }
                .map { "\($0.wid):\($0.desktop):\($0.bounds)" }.sorted().joined(separator: ",")
            let before = signatures[id]
            signatures[id] = mine
            guard let before, before != mine, !quiet(id) else { continue }
            pendingSave[id]?.cancel()
            pendingSave[id] = Task { [weak self] in
                try? await Task.sleep(for: .seconds(2))
                guard !Task.isCancelled, let self, !self.busy.contains(id) else { return }
                self.onChanged?(id)
            }
        }
        onTick?(Array(spaces.keys))
    }

    private func write(spaces: [String: [Int]], windows: [SeenWindow]) {
        let current = desktops.currentDesktopId()
        var spaceEntries: [String: Any] = [:]
        let now = Date()
        for (id, list) in spaces {
            // Busy a few seconds longer than Enter: a window that opens late must not be saved as gone.
            let isBusy = busy.contains(id) || (quietUntil[id].map { now < $0 } ?? false)
            var entry: [String: Any] = ["desktops": list, "excluded": store.excluded(for: id).sorted(), "busy": isBusy]
            if let current, let i = list.firstIndex(of: current) { entry["here"] = i + 1 }
            spaceEntries[id] = entry
        }
        let list: [[String: Any]] = windows.map { w in
            var item: [String: Any] = ["wid": w.wid, "pid": Int(w.pid), "app": w.app, "bounds": w.bounds, "desktop": w.desktop]
            if let t = titles[w.wid] { item["title"] = t }
            return item
        }
        let body: [String: Any] = ["pid": Int(ProcessInfo.processInfo.processIdentifier), "available": desktops.isAvailable,
                                   "spaces": spaceEntries, "windows": list]
        guard let data = try? JSONSerialization.data(withJSONObject: body, options: [.sortedKeys]), data != lastWritten else { return }
        do {
            try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try data.write(to: file, options: .atomic)
            lastWritten = data
        } catch {
            Log.spaces.error("desktops.json: \(error.localizedDescription)")
        }
    }

    private func appName(_ bundle: String) -> String {
        switch bundle {
        case "com.google.Chrome": return "Chrome"
        case "com.microsoft.VSCode": return "VS Code"
        case "com.todesktop.230313mzl4w4u92": return "Cursor"
        case "com.apple.finder": return "Finder"
        default: return "A window"
        }
    }
}
