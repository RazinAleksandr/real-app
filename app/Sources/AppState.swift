// What the menu bar and the notifications show, kept in one place on the main actor. Fed by the server
// controller, the /api/spaces poll, /ws/events and SpaceController; read when the menu opens.
import Foundation

enum SpacePhase: String, Sendable {
    case entering, entered, closing, closed, failed

    var isBusy: Bool { self == .entering || self == .closing }
}

struct FinishedAgent: Sendable, Equatable {
    let agentId: String
    let name: String
    let at: Date
}

@MainActor
final class AppState {
    /// Notify "done" only after this much work, as the server does for its own notifications.
    static let doneNoticeMinimumWork: TimeInterval = 20
    static let recentlyFinishedLimit = 5
    static let recentlyFinishedWindow: TimeInterval = 30 * 60

    var server: ServerController.State = .checking { didSet { changed() } }
    private(set) var spaces: [Space] = []
    /// The connected machines, for the names of their Spaces (fetched only while a Space of one is listed).
    private(set) var machines: [Machine] = []
    private(set) var spacesError: String?
    private(set) var agents: [Agent] = []
    private(set) var spacePhases: [String: SpacePhase] = [:]
    private var finished: [FinishedAgent] = []
    /// When each agent was first seen working in its current run.
    private var workingSince: [String: Date] = [:]
    private var observers: [() -> Void] = []

    func observe(_ observer: @escaping () -> Void) { observers.append(observer) }

    var visibleSpaces: [Space] { spaces.filter { !$0.isVirtual } }

    var needsInput: [Agent] { agents.filter { $0.status == .needsInput && !$0.archived } }

    func recentlyFinished(now: Date = Date()) -> [FinishedAgent] {
        finished.filter { now.timeIntervalSince($0.at) < Self.recentlyFinishedWindow }
    }

    func spaceTitle(_ id: String?) -> String? {
        guard let id, let space = spaces.first(where: { $0.id == id }) else { return nil }
        guard let machine = space.machine else { return space.title }
        return "\(space.title) · \(machines.first { $0.short == machine }?.name ?? machine)"
    }

    func isRemoteSpace(_ id: String) -> Bool {
        spaces.first { $0.id == id }?.isRemote ?? false
    }

    func setSpaces(_ spaces: [Space], machines: [Machine] = []) {
        self.spaces = spaces
        self.machines = machines
        spacesError = nil
        changed()
    }

    func setSpacesError(_ message: String) {
        spacesError = message
        changed()
    }

    func setPhase(_ phase: SpacePhase, for spaceId: String) {
        spacePhases[spaceId] = phase.isBusy ? phase : nil
        changed()
    }

    /// Takes a new agents list. Returns the ids of agents that no longer need input, so their stale
    /// "needs input" notifications can be withdrawn.
    @discardableResult
    func setAgents(_ list: [Agent], now: Date = Date()) -> [String] {
        let previous = Dictionary(agents.map { ($0.id, $0.status) }, uniquingKeysWith: { first, _ in first })
        var resolved: [String] = []
        for agent in list {
            if agent.status == .working, previous[agent.id] != .working { workingSince[agent.id] = now }
            if previous[agent.id] == .needsInput, agent.status != .needsInput { resolved.append(agent.id) }
        }
        let active = Set(list.filter { $0.status == .working || $0.status == .needsInput }.map(\.id))
        finished.removeAll { active.contains($0.agentId) }
        agents = list
        changed()
        return resolved
    }

    /// Records a `notify` frame. Returns whether it deserves a macOS notification: always for needs input,
    /// for done only after at least 20 s of work (or when the start was not seen).
    func record(_ notice: AgentNotice, now: Date = Date()) -> Bool {
        switch notice.kind {
        case .needsInput:
            return true
        case .done:
            finished.removeAll { $0.agentId == notice.agentId }
            finished.insert(FinishedAgent(agentId: notice.agentId, name: notice.name, at: now), at: 0)
            if finished.count > Self.recentlyFinishedLimit { finished.removeLast(finished.count - Self.recentlyFinishedLimit) }
            let started = workingSince.removeValue(forKey: notice.agentId)
            changed()
            if let ms = notice.workedMs { return ms / 1000 >= Self.doneNoticeMinimumWork } // exact, from the server
            guard let started else { return true }
            return now.timeIntervalSince(started) >= Self.doneNoticeMinimumWork
        }
    }

    private func changed() {
        for observer in observers { observer() }
    }
}
