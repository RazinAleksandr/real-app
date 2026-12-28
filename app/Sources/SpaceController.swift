// Entering and closing a Space (APP.md "Enter / close a Space"): ctx through the server for the windows, Desktops
// for the macOS desktops Real gives each Space, one per saved desktop. Operations run strictly one at a time, across
// all Spaces: windows open on the current desktop, so two flows must never interleave, and Mission Control handles one
// at a time.
import Foundation

enum SpaceError: LocalizedError {
    case unknownSpace(String)
    case ctx(String)
    case otherMachine(String)

    var errorDescription: String? {
        switch self {
        case .unknownSpace(let id): return "Unknown Space “\(id)”."
        case .otherMachine(let title): return "“\(title)” is on another computer: its windows are not on this Mac."
        case .ctx(let message): return message.isEmpty ? "ctx failed." : message
        }
    }
}

/// Which desktops Real created for which Space, in order, and the windows taken out of the Space. Persisted in
/// UserDefaults and tied to the current boot, because desktop and window ids do not survive a restart of the window
/// server. An entry of an older version holds one desktop ("desktop").
struct DesktopStore {
    private let defaults: UserDefaults
    private let key = "desktopBySpace"
    private let bootId: Int

    init(defaults: UserDefaults = .standard, bootId: Int = DesktopStore.currentBootId()) {
        self.defaults = defaults
        self.bootId = bootId
    }

    func desktops(for spaceId: String) -> [Int] {
        guard let entry = entries[spaceId], Self.int(entry["boot"]) == bootId else { return [] }
        if let list = entry["desktops"] as? [Any] { return list.compactMap(Self.int) }
        return Self.int(entry["desktop"]).map { [$0] } ?? []
    }

    func desktop(for spaceId: String) -> Int? { desktops(for: spaceId).first }

    /// Spaces with desktops this boot.
    var spacesWithDesktops: [String: [Int]] {
        var out: [String: [Int]] = [:]
        for id in entries.keys {
            let list = desktops(for: id)
            if !list.isEmpty { out[id] = list }
        }
        return out
    }

    func remember(_ desktopIds: [Int], for spaceId: String) {
        guard !desktopIds.isEmpty else { return forget(spaceId) }
        var all = entries
        let excluded = desktops(for: spaceId).isEmpty ? [] : Array(self.excluded(for: spaceId))
        all[spaceId] = ["desktops": desktopIds, "boot": bootId, "excluded": excluded]
        defaults.set(all, forKey: key)
    }

    func remember(_ desktopId: Int, for spaceId: String) { remember([desktopId], for: spaceId) }

    func forget(_ spaceId: String) {
        var all = entries
        guard all.removeValue(forKey: spaceId) != nil else { return }
        defaults.set(all, forKey: key)
    }

    /// Windows on the Space's desktops that are not the Space's (Remove from Space).
    func excluded(for spaceId: String) -> Set<Int> {
        guard let entry = entries[spaceId], Self.int(entry["boot"]) == bootId else { return [] }
        return Set(((entry["excluded"] as? [Any]) ?? []).compactMap(Self.int))
    }

    func setExcluded(_ wids: Set<Int>, for spaceId: String) {
        var all = entries
        guard var entry = all[spaceId], Self.int(entry["boot"]) == bootId else { return }
        entry["excluded"] = wids.sorted()
        all[spaceId] = entry
        defaults.set(all, forKey: key)
    }

    private var entries: [String: [String: Any]] {
        (defaults.dictionary(forKey: key) as? [String: [String: Any]]) ?? [:]
    }

    private static func int(_ v: Any?) -> Int? { (v as? NSNumber)?.intValue ?? (v as? Int) }

    /// Seconds of kern.boottime: changes on every boot.
    static func currentBootId() -> Int {
        var boot = timeval()
        var size = MemoryLayout<timeval>.size
        guard sysctlbyname("kern.boottime", &boot, &size, nil, 0) == 0 else { return 0 }
        return boot.tv_sec
    }
}

/// Passes the (non-Sendable) desktops object to its nonisolated async methods. Sound because SpaceController makes
/// these calls one at a time from the main actor, never concurrently.
private struct SequentialDesktops: @unchecked Sendable {
    private let base: any DesktopManaging

    init(_ base: any DesktopManaging) {
        self.base = base
    }

    func createAndSwitch() async throws -> Int? { try await base.createDesktopAndSwitch() }
    func remove(_ id: Int) async throws { try await base.removeDesktop(id) }
    func switchTo(_ id: Int) async throws { try await base.switchTo(id) }
}

@MainActor
final class SpaceController {
    struct Event: Equatable, Sendable {
        let spaceId: String
        let phase: SpacePhase
        let message: String
        var action: Action?
    }

    /// What an `entered` message offers as a button.
    enum Action: String, Sendable {
        /// Open the Accessibility settings; Enter goes on by itself once Real is allowed.
        case accessibility
        /// Close the Space and enter it on its own desktops (`moveToOwnDesktops`).
        case ownDesktops
    }

    enum Operation: Equatable, Sendable {
        case enter(String)
        case close(String)
        /// Close, then Enter on the Space's own desktops: its windows were open on a shared one.
        case move(String)
        /// Removes a Space's emptied desktops once the windows a Close left open are closed.
        case tidy(String)
        /// Switches to the Space's desktop n (1-based).
        case show(String, desktop: Int)

        var spaceId: String {
            switch self { case .enter(let id), .close(let id), .move(let id), .tidy(let id), .show(let id, _): return id }
        }
    }

    /// Progress for orbitApp.spaceEvent: entering → entered | failed, closing → closed | failed.
    var onEvent: ((Event) -> Void)?
    /// APP.md step 3: switch the main window's sidebar to the Space.
    var onSelectSpace: ((String) -> Void)?
    /// An operation on a Space starts or ends: the window watcher stops saving it meanwhile.
    var onBusyChange: ((String, Bool) -> Void)?
    /// How long to wait for a closed Space's windows to leave its desktop before deciding to keep it.
    var emptyDesktopTimeout: TimeInterval = 3
    /// How long to wait for one desktop's windows to appear before Enter moves on to the next desktop.
    var windowsTimeout: TimeInterval = 8
    /// How often to look whether Accessibility was allowed, after an Enter that needed it, and for how long.
    var accessPoll: (every: TimeInterval, for: TimeInterval) = (1, 1800)

    private let api: any SpaceWindowsAPI
    private let desktops: any DesktopManaging
    private let missionControl: SequentialDesktops
    let store: DesktopStore
    private var queue: [Operation] = []
    private(set) var current: Operation?
    private var worker: Task<Void, Never>?
    /// Spaces a Close left partly open (unsaved files): their desktops go once those windows close.
    private(set) var leftOpen: Set<String> = []
    private var accessWait: Task<Void, Never>?

    init(api: any SpaceWindowsAPI, desktops: any DesktopManaging, store: DesktopStore = DesktopStore()) {
        self.api = api
        self.desktops = desktops
        missionControl = SequentialDesktops(desktops)
        self.store = store
    }

    func enter(_ spaceId: String) { submit(.enter(spaceId)) }
    func close(_ spaceId: String) { submit(.close(spaceId)) }
    func moveToOwnDesktops(_ spaceId: String) { submit(.move(spaceId)) }
    func show(_ spaceId: String, desktop: Int) { submit(.show(spaceId, desktop: desktop)) }

    /// Called by the window watcher: a Space left open by Close whose desktops are now empty loses them.
    func tidyIfDone(_ spaceId: String) {
        guard leftOpen.contains(spaceId), current?.spaceId != spaceId else { return }
        let mine = store.desktops(for: spaceId).filter(desktops.exists)
        guard mine.allSatisfy({ desktops.windowCount(onDesktop: $0) == 0 }) else { return }
        leftOpen.remove(spaceId)
        submit(.tidy(spaceId))
    }

    /// Resolves when every queued operation has finished (self-test).
    func idle() async { await worker?.value }

    private func submit(_ operation: Operation) {
        let id = operation.spaceId
        if current == operation || queue.contains(operation) {
            return // the same request is already running or waiting
        }
        // A newer Enter or Close for a Space replaces its waiting one (e.g. Enter, then Close before it started).
        switch operation {
        case .enter, .close, .move:
            queue.removeAll { $0.spaceId == id && $0.isEnterOrClose }
            accessWait?.cancel() // the user moved on
        case .tidy, .show: break
        }
        queue.append(operation)
        if let current, operation.isEnterOrClose {
            let phase: SpacePhase = { if case .enter = operation { return .entering } else { return .closing } }()
            emit(id, phase, current.spaceId == id ? "Waiting for the current step to finish…" : "Waiting for another Space…")
        }
        guard worker == nil else { return }
        worker = Task { [weak self] in
            while let self, !self.queue.isEmpty {
                let next = self.queue.removeFirst()
                self.current = next
                self.onBusyChange?(next.spaceId, true)
                switch next {
                case .enter(let id): await self.performEnter(id)
                case .close(let id): _ = await self.performClose(id)
                case .move(let id): if await self.performClose(id) { await self.performEnter(id, afterClose: true) }
                case .tidy(let id): await self.performTidy(id)
                case .show(let id, let n): await self.performShow(id, desktop: n)
                }
                self.current = nil
                self.onBusyChange?(next.spaceId, false)
            }
            self?.worker = nil
        }
    }

    // MARK: Enter

    private func performEnter(_ id: String, afterClose: Bool = false) async {
        emit(id, .entering, "Looking at the Space's windows…")
        leftOpen.remove(id)
        do {
            guard let space = try await api.spaces().first(where: { $0.id == id }) else { throw SpaceError.unknownSpace(id) }
            if space.isRemote { throw SpaceError.otherMachine(space.title) }
            let remembered = store.desktops(for: id).filter(desktops.exists)
            if remembered.count != store.desktops(for: id).count { store.remember(remembered, for: id) }

            // 1. Windows open: go to the Space's desktop (the one the user was on last), or bring them forward; the
            // saved ones that are missing open.
            if space.hasOpenWindows, !afterClose {
                if desktops.isAvailable, let target = desktop(number: space.windows?.here, of: remembered) ?? remembered.first {
                    emit(id, .entering, "Switching to the Space's desktop…")
                    let wasThere = desktops.currentDesktopId() == target
                    if (try? await missionControl.switchTo(target)) != nil {
                        let opened = try await openMissing(of: space, on: remembered, backTo: target)
                        return finishEnter(id, !opened.isEmpty ? "Opened \(opened.joined(separator: ", "))."
                            : wasThere ? "You are on its desktop already, and all its windows are open." : "")
                    }
                }
                emit(id, .entering, "Bringing its windows forward, opening what is missing…")
                let result = try await api.windows(.open, space: id)
                guard result.ok else { throw SpaceError.ctx(result.summary) }
                if !desktops.isAvailable { return finishWithoutAccess(space, result.summary) }
                guard remembered.isEmpty else { return finishEnter(id, "\(result.summary) Its desktop could not be shown.") }
                return finishEnter(id, "\(result.summary) They share a desktop with other windows. Real can close them and open "
                    + "them again on \(space.title)'s own desktops; pages reload, so finish any form first.", action: .ownDesktops)
            }

            // Real's desktops for this Space are still there but its windows are gone: they are replaced below.
            if !remembered.isEmpty {
                if desktops.isAvailable {
                    for d in remembered where await isEmpty(d, waitingUpTo: 0) { try? await missionControl.remove(d) }
                }
                store.forget(id)
            }

            // 2. One new desktop per saved desktop (needs Accessibility), each with its windows. A snapshot from
            // before desktops has no numbers: all of it opens on one new desktop.
            let numbers: [Int?] = (space.windows?.desktops ?? []).isEmpty ? [nil] : (space.windows?.desktops ?? []).map { $0 }
            var created: [Int] = []
            var note = ""
            let allowed = desktops.isAvailable
            var summary = ""
            for (i, n) in numbers.enumerated() {
                let step = numbers.count > 1 ? "Desktop \(i + 1) of \(numbers.count)" : ""
                if allowed, note.isEmpty {
                    emit(id, .entering, step.isEmpty ? "Creating a desktop…" : "\(step): creating it…")
                    do {
                        if let d = try await missionControl.createAndSwitch() {
                            created.append(d)
                            store.remember(created, for: id) // the watcher sees it while the windows open
                        }
                    } catch {
                        // The rest opens on the current desktop.
                        note = "Opened on this desktop: \(error.localizedDescription)"
                    }
                }
                let names = (space.windows?.list ?? []).filter { n == nil || $0.desktop == n }.map(\.title)
                if names.isEmpty, numbers.count > 1 { continue } // a desktop the user added and left empty
                let what = names.isEmpty ? "the saved windows" : names.prefix(3).joined(separator: ", ")
                    + (names.count > 3 ? " and \(names.count - 3) more" : "")
                emit(id, .entering, step.isEmpty ? "Opening \(what)…" : "\(step): \(what)…")
                let result: WindowsActionResult
                do {
                    result = try await api.windows(.open, space: id, desktop: n)
                } catch {
                    await discard(created, of: id)
                    throw error
                }
                guard result.ok else {
                    await discard(created, of: id)
                    throw SpaceError.ctx(result.summary)
                }
                summary = result.summary
                // Windows open a moment after ctx returns; the next desktop waits for them, or they would land there.
                if i < numbers.count - 1, allowed, note.isEmpty, let d = created.last {
                    await waitForWindows(on: d, count: max(1, names.count))
                }
            }
            // 3. Back to the desktop the user was on last.
            if numbers.count > 1, allowed, note.isEmpty, let here = space.windows?.here,
               let index = numbers.firstIndex(of: here), index < created.count, index != created.count - 1 {
                try? await missionControl.switchTo(created[index])
            }
            if !allowed { return finishWithoutAccess(space, numbers.count > 1 ? "Opened its windows on this desktop." : summary) }
            if numbers.count > 1 { summary = "Opened \(numbers.count) desktops." }
            finishEnter(id, [summary, note].filter { !$0.isEmpty }.joined(separator: "\n"))
        } catch {
            Log.spaces.error("enter \(id) failed: \(error.localizedDescription)")
            emit(id, .failed, error.localizedDescription)
            onSelectSpace?(id)
        }
    }

    /// The Space's desktop number n (1-based) among its desktops.
    private func desktop(number n: Int?, of list: [Int]) -> Int? {
        guard let n, n >= 1, n <= list.count else { return nil }
        return list[n - 1]
    }

    private func finishEnter(_ id: String, _ message: String, action: Action? = nil) {
        emit(id, .entered, message, action: action)
        onSelectSpace?(id)
    }

    /// Enter did what it can on this desktop. The message stays with a button to the settings; once Real is allowed,
    /// Enter runs again by itself (it then offers the Space's own desktops).
    private func finishWithoutAccess(_ space: Space, _ summary: String) {
        let id = space.id
        finishEnter(id, "\(summary) To give \(space.title) its own desktops, Real needs Accessibility: turn on Real in "
            + "System Settings, and Enter goes on by itself.", action: .accessibility)
        accessWait?.cancel()
        let poll = accessPoll
        accessWait = Task { [weak self] in
            let end = Date().addingTimeInterval(poll.for)
            while Date() < end {
                try? await Task.sleep(for: .seconds(poll.every))
                guard !Task.isCancelled, let self else { return }
                if self.desktops.isAvailable { return self.enter(id) }
            }
        }
    }

    /// The Space is open on its desktops, but some saved windows are not: opens each on its desktop. Their names.
    private func openMissing(of space: Space, on mine: [Int], backTo target: Int) async throws -> [String] {
        let missing = (space.windows?.list ?? []).filter { $0.open == false }
        var at = target
        for n in Set(missing.map(\.desktop)).sorted() {
            let names = missing.filter { $0.desktop == n }.map(\.title)
            emit(space.id, .entering, "Opening \(names.joined(separator: ", "))…")
            if let d = desktop(number: n, of: mine), d != at {
                try await missionControl.switchTo(d)
                at = d
            }
            let before = desktops.windowCount(onDesktop: at) ?? 0
            let result = try await api.windows(.open, space: space.id, desktop: n)
            guard result.ok else { throw SpaceError.ctx(result.summary) }
            await waitForWindows(on: at, count: before + names.count)
        }
        if at != target { try? await missionControl.switchTo(target) }
        return missing.map(\.title)
    }

    /// Removes the desktops created for an enter that then failed, if nothing landed on them.
    private func discard(_ created: [Int], of id: String) async {
        for desktop in created where desktops.exists(desktop) {
            if await isEmpty(desktop, waitingUpTo: 0) { try? await missionControl.remove(desktop) }
        }
        store.forget(id)
    }

    private func waitForWindows(on desktop: Int, count: Int) async {
        let deadline = Date().addingTimeInterval(windowsTimeout)
        while Date() < deadline {
            if (desktops.windowCount(onDesktop: desktop) ?? count) >= count { break }
            try? await Task.sleep(for: .milliseconds(250))
        }
        try? await Task.sleep(for: .milliseconds(min(400, Int(windowsTimeout * 1000))))
    }

    // MARK: Close

    /// True when every window of the Space closed.
    private func performClose(_ id: String) async -> Bool {
        emit(id, .closing, "Saving, then closing the windows…")
        do {
            // the server would pass ctx on to the Space's machine
            if let space = try await api.spaces().first(where: { $0.id == id }), space.isRemote {
                throw SpaceError.otherMachine(space.title)
            }
            let result = try await api.windows(.close, space: id)
            guard result.ok else { throw SpaceError.ctx(result.summary) }
            var notes = [result.summary]
            let mine = store.desktops(for: id).filter(desktops.exists)
            var kept: [Int] = []
            var removeFailed: String?
            for desktop in mine {
                guard await isEmpty(desktop, waitingUpTo: result.need.isEmpty ? emptyDesktopTimeout : 0.5) else {
                    kept.append(desktop)
                    continue
                }
                guard desktops.isAvailable else {
                    kept.append(desktop)
                    removeFailed = "removing them needs the Accessibility permission."
                    continue
                }
                emit(id, .closing, "Removing the desktops…")
                do {
                    try await missionControl.remove(desktop)
                } catch {
                    kept.append(desktop)
                    removeFailed = error.localizedDescription
                }
            }
            if !result.need.isEmpty, !kept.isEmpty {
                // The windows with unsaved changes keep their desktops; those go once the windows close.
                store.remember(kept, for: id)
                leftOpen.insert(id)
            } else {
                store.forget(id)
                if let removeFailed {
                    notes.append("The desktops stay: \(removeFailed)")
                } else if !kept.isEmpty {
                    notes.append(kept.count == 1 ? "The desktop stays: it still has windows." : "\(kept.count) desktops stay: they still have windows.")
                }
            }
            emit(id, .closed, notes.filter { !$0.isEmpty }.joined(separator: "\n"))
            return result.need.isEmpty
        } catch {
            Log.spaces.error("close \(id) failed: \(error.localizedDescription)")
            emit(id, .failed, error.localizedDescription)
            return false
        }
    }

    private func performTidy(_ id: String) async {
        for desktop in store.desktops(for: id) where desktops.exists(desktop) && desktops.isAvailable {
            if await isEmpty(desktop, waitingUpTo: 0) { try? await missionControl.remove(desktop) }
        }
        store.forget(id)
    }

    private func performShow(_ id: String, desktop n: Int) async {
        guard let target = desktop(number: n, of: store.desktops(for: id).filter(desktops.exists)) else { return }
        do {
            try await missionControl.switchTo(target)
        } catch {
            Log.spaces.error("show desktop \(n) of \(id) failed: \(error.localizedDescription)")
        }
    }

    /// True once the desktop has no ordinary windows; closing windows can take a moment.
    private func isEmpty(_ desktop: Int, waitingUpTo timeout: TimeInterval) async -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while true {
            if desktops.windowCount(onDesktop: desktop) == 0 { return true }
            if Date() >= deadline { return false }
            try? await Task.sleep(for: .milliseconds(250))
        }
    }

    private func emit(_ spaceId: String, _ phase: SpacePhase, _ message: String, action: Action? = nil) {
        onEvent?(Event(spaceId: spaceId, phase: phase, message: message, action: action))
    }
}

private extension SpaceController.Operation {
    var isEnterOrClose: Bool {
        switch self { case .enter, .close, .move: return true; case .tidy, .show: return false }
    }
}
