// Entering and closing a Space (APP.md "Enter / close a Space"): ctx through the server for the windows, Desktops
// for the macOS desktop Orbit gives each Space. Operations run strictly one at a time, across all Spaces: windows
// open on the current desktop, so two flows must never interleave, and Mission Control handles one at a time.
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

/// Which desktop Orbit created for which Space. Persisted in UserDefaults and tied to the current boot,
/// because desktop ids do not survive a restart of the window server.
struct DesktopStore {
    private let defaults: UserDefaults
    private let key = "desktopBySpace"
    private let bootId: Int

    init(defaults: UserDefaults = .standard, bootId: Int = DesktopStore.currentBootId()) {
        self.defaults = defaults
        self.bootId = bootId
    }

    func desktop(for spaceId: String) -> Int? {
        guard let entry = entries[spaceId], entry["boot"] == bootId else { return nil }
        return entry["desktop"]
    }

    func remember(_ desktopId: Int, for spaceId: String) {
        var all = entries
        all[spaceId] = ["desktop": desktopId, "boot": bootId]
        defaults.set(all, forKey: key)
    }

    func forget(_ spaceId: String) {
        var all = entries
        guard all.removeValue(forKey: spaceId) != nil else { return }
        defaults.set(all, forKey: key)
    }

    private var entries: [String: [String: Int]] {
        (defaults.dictionary(forKey: key) as? [String: [String: Int]]) ?? [:]
    }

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
}

@MainActor
final class SpaceController {
    struct Event: Equatable, Sendable {
        let spaceId: String
        let phase: SpacePhase
        let message: String
    }

    enum Operation: Equatable, Sendable {
        case enter(String)
        case close(String)

        var spaceId: String {
            switch self { case .enter(let id), .close(let id): return id }
        }
    }

    /// Progress for orbitApp.spaceEvent: entering → entered | failed, closing → closed | failed.
    var onEvent: ((Event) -> Void)?
    /// APP.md step 3: switch the main window's sidebar to the Space.
    var onSelectSpace: ((String) -> Void)?
    /// How long to wait for a closed Space's windows to leave its desktop before deciding to keep it.
    var emptyDesktopTimeout: TimeInterval = 3

    private let api: any SpaceWindowsAPI
    private let desktops: any DesktopManaging
    private let missionControl: SequentialDesktops
    private let store: DesktopStore
    private var queue: [Operation] = []
    private(set) var current: Operation?
    private var worker: Task<Void, Never>?

    init(api: any SpaceWindowsAPI, desktops: any DesktopManaging, store: DesktopStore = DesktopStore()) {
        self.api = api
        self.desktops = desktops
        missionControl = SequentialDesktops(desktops)
        self.store = store
    }

    func enter(_ spaceId: String) { submit(.enter(spaceId)) }
    func close(_ spaceId: String) { submit(.close(spaceId)) }

    /// Resolves when every queued operation has finished (self-test).
    func idle() async { await worker?.value }

    private func submit(_ operation: Operation) {
        let id = operation.spaceId
        if current == operation || queue.contains(operation) {
            return // the same request is already running or waiting
        }
        // A newer request for a Space replaces its waiting one (e.g. Enter, then Close before it started).
        queue.removeAll { $0.spaceId == id }
        queue.append(operation)
        if let current {
            let phase: SpacePhase = { if case .enter = operation { return .entering } else { return .closing } }()
            emit(id, phase, current.spaceId == id ? "Waiting for the current step to finish…" : "Waiting for another Space…")
        }
        guard worker == nil else { return }
        worker = Task { [weak self] in
            while let self, !self.queue.isEmpty {
                let next = self.queue.removeFirst()
                self.current = next
                switch next {
                case .enter(let id): await self.performEnter(id)
                case .close(let id): await self.performClose(id)
                }
                self.current = nil
            }
            self?.worker = nil
        }
    }

    // MARK: Enter

    private func performEnter(_ id: String) async {
        emit(id, .entering, "Looking at the Space's windows…")
        do {
            guard let space = try await api.spaces().first(where: { $0.id == id }) else { throw SpaceError.unknownSpace(id) }
            if space.isRemote { throw SpaceError.otherMachine(space.title) }
            var remembered = store.desktop(for: id)
            if let desktop = remembered, !desktops.exists(desktop) {
                store.forget(id)
                remembered = nil
            }

            // 1. Windows open: bring them to the front; macOS switches to their desktop.
            if space.hasOpenWindows {
                emit(id, .entering, "Bringing the windows to the front…")
                let result = try await api.windows(.focus, space: id)
                guard result.ok else { throw SpaceError.ctx(result.summary) }
                return finishEnter(id, result.summary)
            }

            // Orbit's desktop for this Space is still there: its windows may be open after all (the list is
            // cached); if there is nothing to focus, the desktop is stale and gets replaced below.
            if let desktop = remembered {
                let result = try await api.windows(.focus, space: id)
                if result.ok { return finishEnter(id, result.summary) }
                if desktops.isAvailable, await isEmpty(desktop, waitingUpTo: 0) {
                    try? await missionControl.remove(desktop)
                }
                store.forget(id)
            }

            // 2. A new desktop (needs Accessibility), then the saved windows.
            var created: Int?
            var note = ""
            if desktops.isAvailable {
                emit(id, .entering, "Creating a desktop…")
                do {
                    created = try await missionControl.createAndSwitch()
                } catch {
                    note = "Opened on this desktop: \(error.localizedDescription)"
                }
            } else {
                note = "Opened on this desktop. To give each Space its own desktop, choose Grant Accessibility… in "
                    + "Real's menu-bar menu."
            }
            emit(id, .entering, "Opening the saved windows…")
            let result: WindowsActionResult
            do {
                result = try await api.windows(.open, space: id)
            } catch {
                await discard(created)
                throw error
            }
            guard result.ok else {
                await discard(created)
                throw SpaceError.ctx(result.summary)
            }
            // 3. Remember the desktop, for focus and for removal on close.
            if let created { store.remember(created, for: id) }
            finishEnter(id, [result.summary, note].filter { !$0.isEmpty }.joined(separator: "\n"))
        } catch {
            Log.spaces.error("enter \(id) failed: \(error.localizedDescription)")
            emit(id, .failed, error.localizedDescription)
            onSelectSpace?(id)
        }
    }

    private func finishEnter(_ id: String, _ message: String) {
        emit(id, .entered, message)
        onSelectSpace?(id)
    }

    /// Removes a desktop created for an enter that then failed, if nothing landed on it.
    private func discard(_ desktop: Int?) async {
        guard let desktop, desktops.exists(desktop), await isEmpty(desktop, waitingUpTo: 0) else { return }
        try? await missionControl.remove(desktop)
    }

    // MARK: Close

    private func performClose(_ id: String) async {
        emit(id, .closing, "Saving, then closing the windows…")
        do {
            // the server would pass ctx on to the Space's machine
            if let space = try await api.spaces().first(where: { $0.id == id }), space.isRemote {
                throw SpaceError.otherMachine(space.title)
            }
            let result = try await api.windows(.close, space: id)
            guard result.ok else { throw SpaceError.ctx(result.summary) }
            var notes = [result.summary]
            if let desktop = store.desktop(for: id) {
                if desktops.exists(desktop) {
                    if await isEmpty(desktop, waitingUpTo: emptyDesktopTimeout) {
                        if desktops.isAvailable {
                            emit(id, .closing, "Removing the desktop…")
                            do {
                                try await missionControl.remove(desktop)
                            } catch {
                                notes.append("The desktop stays: \(error.localizedDescription)")
                            }
                        } else {
                            notes.append("The desktop stays: removing it needs the Accessibility permission.")
                        }
                    } else {
                        notes.append("The desktop stays: it still has windows.")
                    }
                }
                store.forget(id)
            }
            emit(id, .closed, notes.filter { !$0.isEmpty }.joined(separator: "\n"))
        } catch {
            Log.spaces.error("close \(id) failed: \(error.localizedDescription)")
            emit(id, .failed, error.localizedDescription)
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

    private func emit(_ spaceId: String, _ phase: SpacePhase, _ message: String) {
        onEvent?(Event(spaceId: spaceId, phase: phase, message: message))
    }
}
