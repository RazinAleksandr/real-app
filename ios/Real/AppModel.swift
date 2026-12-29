import RealKit
import SwiftUI

/// The app's state: the paired machines (Machines.swift; a relay session to each), and their chats and Spaces in one
/// list, kept fresh by each machine's events stream (/ws/events) inside its session.
@MainActor
@Observable
final class AppModel {
  private(set) var machines: [Machine] = []
  /// Counts the pairings that worked (Add Computer… closes on the next one).
  private(set) var paired = 0
  private(set) var agents: [Agent] = []
  private(set) var spaces: [Space] = []
  /// Who gave work to whom, on every machine: the Map's teams (RealKit Teams.swift). Read when the Map shows.
  private(set) var links: [TeamLink] = []
  private(set) var isPairing = false
  /// The Mac's chats or Spaces came in since pairing: until then the home shows a spinner, not "No chats yet".
  private(set) var loaded = false
  /// The demo: the fixture world, no Mac ("Try the Demo" on the pairing screen; `-RealFixtures YES` in debug builds).
  private(set) var isDemo = false
  /// The demo says it is one (banner, menu); not in screenshots, which show the app as it looks with a Mac.
  private(set) var demoBadge = true
  /// Why the last pairing failed, or why the phone was signed out.
  var pairError: String?
  /// The tab on screen, and the Space the Map should open on (Space → Show on Map).
  var tab: AppTab = .spaces
  /// The New chat sheet, open over every tab, with the Space (and project) it starts in.
  var newChat: NewChat?
  /// A chat just started here: the Spaces tab opens it.
  var opening: String?
  /// Add to Chat…: the note whose chat is being picked.
  var addingToChat: Note?
  /// Notes waiting to go into a chat's message (Add to Chat): the chat adds them when it opens.
  var pendingNotes: [String: Note] = [:]
  /// Remember This…, Add to Chat and reminders, on hold: only when the Mac's server has them on (GET /api/health →
  /// features, from config.json on the Mac). The last answer stays for when the Mac is away; the demo has
  /// `-RealJournalActions YES` (UI tests).
  private(set) var journalActions = UserDefaults.standard.bool(forKey: AppModel.journalActionsKey)
  private static let journalActionsKey = "features.journalActions"
  private var linkedChats: [String: Agent] = [:]
  func showJournalChat(_ agent: Agent) {
    linkedChats[agent.id] = agent
    tab = .spaces
    opening = agent.id
  }

  /// Opens the chat with the note attached to its message (nothing is sent).
  func attach(_ note: Note, to agent: Agent) {
    pendingNotes[agent.id] = note
    showJournalChat(agent)
  }

  struct NewChat: Identifiable {
    let id = UUID()
    var spaceId: String?
    var projectId: String?
    /// Add to Chat… in a new chat: the note goes into its first message.
    var note: Note?
    /// An idea of the proactive layer: its message and name, and the moment its chat answers once it has started.
    var prompt = ""
    var name = ""
    var momentId: String?
    /// From a project's own +: it starts there. Otherwise the draft's place comes back with it.
    var exact = false
    /// What it is about, for a draft of its own.
    var about: String? { note.map { "note/" + $0.id } ?? momentId.map { "idea/" + $0 } }
  }
  /// The new chats written here and not started. The demo's are kept in memory only.
  private(set) var drafts = NewChatDrafts(defaults: .standard)
  /// An idea's New chat, until the orb's sheet is gone.
  var ideaChat: NewChat?
  /// What Real noticed in the chats, and how much it looks (ProactiveStore.swift).
  let proactive = ProactiveStore()
  var mapFocus: String?
  /// Chats that finished while the phone watched (working → open): the home says so until they are opened.
  private(set) var done: [String: Date] = [:]
  /// The Journal's notes, and the ones written here while the Mac was away. The demo has its own, kept in memory only,
  /// so nothing written there reaches a Mac later.
  private(set) var journal = JournalStore()

  /// The demo's other machines (`-RealFixtureMachines YES`): their Spaces and chats carry their suffix.
  private(set) var demoMachines: [(suffix: String, info: MachineInfo)] = []

  /// Something of yours is about to go to an agent or another AI: true when that is allowed, asking first when it was
  /// not yet. The demo sends nothing, so it never asks.
  func maySend() async -> Bool { isDemo ? true : await AIConsent.shared.ask() }

  /// The same for a tap: does it now, or once Allow is tapped.
  func sending(_ action: @escaping @MainActor () -> Void) {
    if isDemo || AIConsent.shared.allowed { return action() }
    Task { if await maySend() { action() } }
  }

  init() {
    AIConsent.shared.onAsk = { ConsentWindow.shared.show() }
    // notes kept here until then
    AIConsent.shared.onAllowed = { [weak self] in
      guard let self else { return }
      Task { await self.journal.flush(self.api) }
    }
    #if DEBUG
      if Fixtures.enabled {
        startDemo()
        demoBadge = false
        return
      }
      // `-RealPair "<link> <link>"`: pair on launch with each, as if pasted (simulator checks against scratch servers).
      if let links = UserDefaults.standard.string(forKey: "RealPair") {
        let offers = links.split(whereSeparator: \.isWhitespace).compactMap { Offer.parse(String($0)) }
        if !offers.isEmpty {
          MachineStore.deleteAll()
          Task {
            for o in offers {
              pair(with: o)
              while isPairing { try? await Task.sleep(for: .milliseconds(200)) }
            }
          }
          return
        }
      }
    #endif
    machines = MachineStore.load().map { Machine(pairing: $0.pairing, nickname: $0.nickname) }
    setSuffixes()
    for m in machines { connect(m, RelayClient(pairing: m.pairing)) }
  }

  /// Which paths in a chat's messages are files on its machine (the demo: its fixture files).
  @ObservationIgnored lazy var fileLinks = FileLinkCache { [weak self] id, paths, bases in
    guard let self else { return [] }
    if self.isDemo { return Fixtures.fileLinks(paths) }
    guard let api = self.api(for: id) else { throw RelayError.notReachable(nil) }
    return try await api.filePaths(id, paths: paths, bases: bases)
  }

  /// A file from a chat's link, read-only: its type and bytes from the chat's machine (the demo: a fixture file).
  func file(_ link: FileLink, chat: String?) async throws -> (type: String, data: Data) {
    if isDemo, let f = Fixtures.file(link.path) { return f }
    guard let api = api(for: chat) else { throw RelayError.notReachable(nil) }
    return try await api.chatFile(link.path)
  }

  /// A file kept in a note, from the Mac or, while it is away, as this iPhone has it: Markdown as text, the rest for
  /// Quick Look.
  func noteFile(_ id: String, _ link: FileLink) async throws -> (type: String, data: Data) {
    let fresh = try? await api?.file(id, link.name)
    let kept = fresh == nil ? await NoteFiles.shared.data(id, link.name, api: nil) : nil
    guard let data = fresh ?? kept else { throw RelayError.notReachable(nil) }
    return (link.isMarkdown ? "text/markdown" : "", data)
  }

  var hasMachines: Bool { isDemo || !machines.isEmpty }
  /// The first machine's calls: the AJournal is its.
  var api: RealAPI? { machines.first?.api }
  /// The first machine's name (the AJournal's texts; with one machine, the app's).
  var macName: String { machines.first?.name ?? "your Mac" }
  var isReady: Bool { isDemo || machines.contains(where: \.isReady) }
  /// More than one machine: the lists name each Space's.
  var manyMachines: Bool { isDemo ? !demoMachines.isEmpty : machines.count > 1 }

  /// The machine of a chat or Space id: the one whose suffix it ends with, else the first.
  func machine(for id: String?) -> Machine? {
    if let id, let m = MachineId.machine(of: id), let found = machines.dropFirst().first(where: { $0.suffix == "~" + m }) { return found }
    return machines.first
  }
  func api(for id: String?) -> RealAPI? { isDemo ? nil : machine(for: id)?.api }
  func isReady(for id: String?) -> Bool { isDemo || machine(for: id)?.isReady == true }
  /// Its machine answers now: a chat can start there.
  func isReachable(_ id: String?) -> Bool { isDemo ? machineInfo(for: id)?.online != false : isReady(for: id) }
  func machineName(for id: String?) -> String { machine(for: id)?.name ?? "your Mac" }

  /// What a chat's or Space's row says about its machine; nil with one machine.
  func machineInfo(for id: String?) -> MachineInfo? {
    guard manyMachines else { return nil }
    if isDemo {
      let m = id.flatMap { MachineId.machine(of: $0) }
      return demoMachines.first { "~" + (m ?? "") == $0.suffix }?.info ?? MachineInfo(name: Fixtures.pairing.mac ?? "Mac", online: true, status: "Online")
    }
    guard let m = machine(for: id) else { return nil }
    return MachineInfo(name: m.name, online: m.isReady, status: m.status)
  }

  /// A Space's name with its machine's when there are several (pickers).
  func spaceLabel(_ sp: Space) -> String {
    guard let info = machineInfo(for: sp.id) else { return sp.title }
    return "\(sp.title) · \(info.name)"
  }

  /// The Spaces of the first machine: the AJournal's notes are placed in them.
  var journalSpaces: [Space] { visibleSpaces.filter { MachineId.machine(of: $0.id) == nil } }

  /// A tapped notification's chat as the lists name it.
  func chatId(_ id: String, host: String?) -> String {
    guard let host, let m = machines.dropFirst().first(where: { $0.id == host }) else { return id }
    return MachineId.add(id, m.suffix) ?? id
  }

  func agent(_ id: String) -> Agent? { agents.first { $0.id == id } ?? linkedChats[id] ?? found[id] }

  /// Chats the search found that are older than the chat list: kept so they open like the others.
  private(set) var found: [String: Agent] = [:]
  func remember(_ a: Agent) { if !agents.contains(where: { $0.id == a.id }) { found[a.id] = a } }

  /// The chat search of every Mac that is connected, one after the other (none in the demo: its names and last
  /// messages are searched on the phone). A Mac with it on hold and off answers nothing. The phone lists the chats
  /// outside every Space too, so the search has them.
  func searchChats(_ q: String) async -> [ChatHit] {
    guard !isDemo else { return [] }
    var hits: [ChatHit] = []
    for m in machines where m.isReady {
      if let api = m.api, let found = try? await api.searchChats(q, includeOther: true) { hits += found }
    }
    return hits
  }
  /// The teams on the Map: a lead chat and its helpers, in the Spaces on screen.
  var teams: [Team] {
    let shown = Set(visibleSpaces.map(\.id))
    return Team.all(live.filter { shown.contains($0.spaceId ?? "") }, links)
  }

  /// Reads who gave work to whom from every machine that answers; `talk` events keep it fresh.
  func loadLinks() async {
    guard !isDemo else { return }
    await withTaskGroup(of: Void.self) { g in
      for m in machines where m.isReady {
        g.addTask { await self.loadLinks(m) }
      }
    }
    mergeLinks()
  }

  private func loadLinks(_ m: Machine) async {
    guard let api = m.rawAPI, let links = try? await api.teamLinks() else { return }
    m.links = links
  }

  private func mergeLinks() {
    let all = TeamLinks.merge(machines.map { ($0.suffix, $0.links) })
    if all != links { links = all }
  }

  func space(_ id: String?) -> Space? { id.flatMap { sid in spaces.first { $0.id == sid } } }
  func accent(_ spaceId: String?) -> Color { Theme.accent(spaceId, in: spaces) }

  var live: [Agent] { agents.filter { $0.archived != true } }

  /// While a finger is on a list (and 2 s after), the lists keep the order they had when it came down: a row's status
  /// changes in place, and the new order comes in with an animation once the list is let go.
  private(set) var held: [String: Agent]?
  @ObservationIgnored private var release: Task<Void, Never>?

  func holdOrder(_ touching: Bool) {
    release?.cancel()
    if touching {
      if held == nil { held = Dictionary(agents.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a }) }
      return
    }
    guard held != nil else { return }
    release = Task {
      try? await Task.sleep(for: .seconds(2))
      guard !Task.isCancelled else { return }
      withAnimation(.snappy) { held = nil }
    }
  }

  /// The chats the lists are ordered by: while held, each as it was when the finger came down. Rows show `current`.
  var ordering: [Agent] {
    guard let held else { return live }
    return live.map { held[$0.id] ?? $0 }
  }

  /// A chat as it is now, for a row placed by `ordering`.
  func current(_ a: Agent) -> Agent { held == nil ? a : agent(a.id) ?? a }

  /// Spaces on the home screen: "Other" only when it has chats.
  var visibleSpaces: [Space] { ChatOrder.visibleSpaces(spaces, chats: agents) }

  func chats(in spaceId: String) -> [Agent] {
    live.filter { $0.spaceId == spaceId }.sorted { ($0.lastActive ?? 0) > ($1.lastActive ?? 0) }
  }

  func projectTitle(_ space: Space?, _ projectId: String?) -> String {
    guard let projectId else { return "General" }
    return space?.projects?.first { $0.id == projectId }?.title ?? projectId
  }

  func seen(_ id: String) { done[id] = nil }

  /// The demo's Yes on a moment: its chat works on the message for a while, wearing Proactive's ring.
  func demoProactiveSent(_ id: String) {
    withAnimation(.snappy) { agents = agents.map { $0.id == id ? $0.patched(["status": "working", "proactiveAt": Date.now.timeIntervalSince1970 * 1000]) : $0 } }
    Task {
      try? await Task.sleep(for: .seconds(8))
      withAnimation(.snappy) { agents = agents.map { $0.id == id && $0.status == "working" ? $0.patched(["status": "idle"]) : $0 } }
    }
  }

  /// The chat is on screen: Proactive's ring on it goes once its turn is over. The Mac decides and clears it for every
  /// window and phone; the demo clears it here.
  func proactiveSeen(_ id: String) {
    guard let a = agent(id), a.proactiveAt != nil, a.status != "working" else { return }
    if isDemo {
      withAnimation(.snappy) { agents = agents.map { $0.id == id ? $0.patched(["proactiveAt": NSNull()]) : $0 } }
      return
    }
    guard let api else { return }
    Task { try? await api.seen(id) }
  }

  /// The chats opened on this iPhone, the last one first: the switcher's Recent and "Back to".
  private(set) var opened: [String] = UserDefaults.standard.stringArray(forKey: "recentChats") ?? []

  /// The last chat whose id changed (`agent_renamed`): a Codex chat started without a message gets its real id with
  /// its first message. The tabs move their screens to it (`followsRenames`).
  struct Rename: Equatable { let from, to: String }
  private(set) var renamed: Rename?

  func rename(from: String, to: String) {
    opened = opened.map { $0 == from ? to : $0 }
    UserDefaults.standard.set(opened, forKey: "recentChats")
    if opening == from { opening = to }
    renamed = Rename(from: from, to: to)
  }

  /// The demo's Codex chat started without a message gets its real id with the first one, as the Mac's does.
  func demoFirstMessage(_ id: String, _ text: String) {
    guard isDemo, id.hasPrefix("codex-new-"), let i = agents.firstIndex(where: { $0.id == id }),
      var a = (try? JSONSerialization.jsonObject(with: JSONEncoder().encode(agents[i]))) as? [String: Any]
    else { return }
    let to = id.replacingOccurrences(of: "codex-new-", with: "codex-")
    (a["id"], a["status"], a["lastPrompt"]) = (to, "working", text)
    guard let real = try? JSONDecoder().decode(Agent.self, from: JSONSerialization.data(withJSONObject: a)) else { return }
    Fixtures.started[to] = text
    agents[i] = real
    rename(from: id, to: to)
  }

  func open(_ id: String) {
    seen(id)
    opened = [id] + opened.filter { $0 != id }.prefix(19)
    UserDefaults.standard.set(opened, forKey: "recentChats")
  }

  /// The chat opened before this one, if it is still there.
  func previous(before id: String) -> Agent? {
    opened.lazy.filter { $0 != id }.compactMap { self.agent($0) }.first { $0.archived != true }
  }

  private func setAgents(_ list: [Agent]) {
    let before = Dictionary(agents.map { ($0.id, $0.status) }, uniquingKeysWith: { a, _ in a })
    for a in list where before[a.id] == "working" && a.status != "working" && a.status != "needs_input" { done[a.id] = .now }
    agents = list
  }

  /// The Space of the chat opened last: where a new chat from the home starts.
  var lastSpace: String? { opened.lazy.compactMap { self.agent($0)?.spaceId }.first { $0 != "other" } }

  /// The accounts on a Space's machine, for New chat; none from a Mac without the list.
  func accounts(for spaceId: String) async -> [Space.Account] {
    if isDemo { return Fixtures.accounts }
    return (try? await api(for: spaceId)?.accounts()) ?? []
  }

  /// What new chats may do on a Space's machine; nil from a Mac without the choice.
  func permissions(for spaceId: String) async -> ChatPermissions? {
    if isDemo { return Fixtures.permissions }
    return try? await api(for: spaceId)?.permissions(spaceId: spaceId)
  }

  /// A Space's machine as the drafts name it, and what the ids of its Spaces end with here.
  func computer(of spaceId: String?) -> (id: String, suffix: String?) {
    if isDemo { return spaceId.flatMap { MachineId.machine(of: $0) }.map { ($0, "~" + $0) } ?? ("demo", nil) }
    let m = machine(for: spaceId)
    return (m?.id ?? "", m?.suffix)
  }

  /// One machine's Spaces again: its projects' worktrees and its logins as they are now.
  func reloadSpaces(for spaceId: String) async {
    guard !isDemo, let m = machine(for: spaceId), let list = try? await m.rawAPI?.spaces() else { return }
    m.spaces = list
    rebuild()
  }

  /// Starts a chat on the Mac (as its New chat does) and returns its id. The demo makes one of its own.
  func createChat(_ body: [String: Any]) async throws -> String {
    if isDemo {
      #if DEBUG
        // -RealGone YES: the worktree was removed on the Mac since the list came
        if Fixtures.gone, let path = body["checkout"] as? String, !path.hasSuffix("-main") {
          try? await Task.sleep(for: .milliseconds(400))
          spaces = spaces.map { $0.without(checkout: path) }
          throw APIError(status: 400, code: "bad_checkout", message: "\(path) is not a copy of the project.")
        }
        // -RealUntrusted YES: the agent hasn't trusted the folder yet, as a new Space's folder on the Mac (Trust and Start)
        if Fixtures.untrusted, let path = demoFolder(body), !demoTrusted.contains(path) {
          try? await Task.sleep(for: .milliseconds(400))
          let codex = body["agentKind"] as? String == "codex"
          throw APIError(
            status: 409, code: "untrusted",
            message: codex ? "Trust this folder before opening it in Codex." : "Claude Code does not trust \(path) yet.",
            path: path, agent: codex ? "codex" : nil)
        }
      #endif
      // a Codex chat without a message has a stand-in id until its first one, as on the Mac
      let codexWaits = body["agentKind"] as? String == "codex" && (body["prompt"] as? String ?? "").isEmpty
      let id = codexWaits ? "codex-new-\(agents.count + 1)" : "new-\(agents.count + 1)"
      var a = body
      a["id"] = id
      a["runsIn"] = body["runIn"] as? String == "root" ? "root" : "project"
      a["cwd"] = demoFolder(body)
      // with a message it works on it; without, it waits for you (open)
      a["status"] = (body["prompt"] as? String ?? "").isEmpty ? "idle" : "working"
      a["attachable"] = true
      a["lastActive"] = Date.now.timeIntervalSince1970 * 1000
      a["lastPrompt"] = body["prompt"] ?? ""
      if (body["name"] as? String ?? "").isEmpty { a["name"] = Self.demoName(body, id: id) }
      let agent = try JSONDecoder().decode(Agent.self, from: try JSONSerialization.data(withJSONObject: a))
      if let p = body["prompt"] as? String, !p.isEmpty { Fixtures.started[id] = p }
      withAnimation(.snappy) { agents.append(agent) }
      return id
    }
    let m = machine(for: body["spaceId"] as? String)
    guard let m, let api = m.api else { throw NotConnected() }
    let agent = try await api.createAgent(body)
    add(agent, to: m)
    Task { await refresh(m) }
    return agent.id
  }

  /// Trust and Start: the folder of a 409 `untrusted` (starting or resuming a chat) trusted for its agent, as the
  /// agent's own "Do you trust this folder?" (`POST /api/trust`), on the machine that refused (that of `id`, the chat
  /// or Space). `agentKind`: the chat's, when the refusal names none (Claude Code's doesn't); `account`: the chat's.
  func trustFolder(_ refusal: APIError, agentKind: String, account: String? = nil, for id: String?) async throws {
    guard let path = refusal.path, !path.isEmpty else { throw refusal }
    if isDemo {
      try? await Task.sleep(for: .milliseconds(600))
      demoTrusted.insert(path)
      return
    }
    guard let api = api(for: id) else { throw NotConnected() }
    try await api.trust(path: path, agentKind: refusal.agent ?? agentKind, account: account)
  }

  /// The demo's folders trusted with Trust and Start.
  private var demoTrusted: Set<String> = []

  /// The folder a demo chat would run in: its copy, its project's folder, or the Space's.
  private func demoFolder(_ body: [String: Any]) -> String? {
    if let copy = body["checkout"] as? String { return copy }
    guard let sp = space(body["spaceId"] as? String), let root = sp.root else { return nil }
    let home = "/Users/dev"
    let dir = root.hasPrefix("~") ? home + root.dropFirst() : root
    if body["runIn"] as? String == "project", let p = sp.projects?.first(where: { $0.id == body["projectId"] as? String }) {
      return p.path ?? dir + "/" + p.id
    }
    return dir
  }

  /// A chat just made (with this phone's id) into its machine's list, before the machine's own list says so.
  private func add(_ agent: Agent, to m: Machine) {
    let raw = agent.offMachine(m.suffix)
    if !m.agents.contains(where: { $0.id == raw.id }) {
      m.agents.append(raw)
      rebuild()
    }
  }

  /// The demo's stand-in for the agent's own name of a chat started without one: Claude Code a few words of the first
  /// message, Codex the message; with none yet, "codex" or the id.
  private static func demoName(_ body: [String: Any], id: String) -> String {
    let prompt = (body["prompt"] as? String ?? "").split(whereSeparator: \.isWhitespace).joined(separator: " ")
    if prompt.isEmpty { return body["agentKind"] as? String == "codex" ? "codex" : id }
    if body["agentKind"] as? String == "codex" { return String(prompt.prefix(48)) }
    let words = prompt.lowercased().components(separatedBy: CharacterSet.alphanumerics.inverted).filter { !$0.isEmpty }
    return words.prefix(4).joined(separator: "-")
  }

  /// A branch's first chat, when this iPhone knows it (nil: gone, or not listed).
  func branchSource(_ a: Agent) -> Agent? { a.branchOf.flatMap { agent($0) } }
  func branchedFrom(_ a: Agent) -> String { "Branched from \(branchSource(a)?.title ?? "another chat")" }

  /// Branch… (`POST /api/agents/:id/branch`): a new chat with this one's conversation so far; returns its id. No name:
  /// the agent's (it keeps the first chat's). The demo makes the copy itself.
  func branchChat(_ id: String, name: String) async throws -> String {
    let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
    if isDemo {
      guard let src = agent(id) else { throw NotConnected() }
      var a = (try JSONSerialization.jsonObject(with: try JSONEncoder().encode(src))) as? [String: Any] ?? [:]
      let newId = "branch-\(agents.count + 1)"
      a["id"] = newId
      a["short"] = String(newId.prefix(8))
      if !name.isEmpty { a["name"] = name }
      (a["status"], a["attachable"], a["pinned"], a["pinnedAt"]) = ("idle", true, false, NSNull())
      (a["branchOf"], a["branchedAt"]) = (id, Date.now.timeIntervalSince1970 * 1000)
      a["lastActive"] = Date.now.timeIntervalSince1970 * 1000
      let agent = try JSONDecoder().decode(Agent.self, from: try JSONSerialization.data(withJSONObject: a))
      withAnimation(.snappy) { agents.append(agent) }
      return newId
    }
    guard let m = machine(for: id), let api = m.api else { throw NotConnected() }
    let agent = try await api.branchAgent(id, name: name)
    add(agent, to: m)
    Task { await refresh(m) }
    return agent.id
  }

  /// New Space (`POST /api/spaces`) on a machine (nil: the first): its id. The machine's refusal comes back as its
  /// `APIError`; the demo answers as the Mac would, and keeps the Space on screen only.
  func createSpace(title: String, root: String, on machineId: String? = nil) async throws -> String {
    let title = title.trimmingCharacters(in: .whitespaces), root = root.trimmingCharacters(in: .whitespaces)
    if isDemo {
      try Self.demoCheck(title: title, root: root, spaces: spaces)
      let base = NewSpace.slug(title).isEmpty ? "space" : NewSpace.slug(title)
      var id = base
      var n = 2
      while spaces.contains(where: { $0.id == id }) || id == "other" { (id, n) = ("\(base)-\(n)", n + 1) }
      let space = Space(id: id, title: title, root: NewSpace.tilde(root), projects: [], virtual: nil, accounts: nil, closed: false)
      withAnimation(.snappy) { spaces.insert(space, at: spaces.firstIndex { $0.isOther } ?? spaces.count) }
      return id
    }
    guard let m = machines.first(where: { $0.id == machineId }) ?? machines.first, let api = m.api else { throw NotConnected() }
    let space = try await api.createSpace(title: title, root: root)
    await refresh(m)  // chats in that folder move in from Other
    return space.id
  }

  /// New project (`POST /api/spaces/:id/projects`): its id, once the Space's projects list it (New chat picks it).
  func createProject(spaceId: String, name: String) async throws -> String {
    let name = name.trimmingCharacters(in: .whitespaces)
    if isDemo {
      guard let k = spaces.firstIndex(where: { $0.id == spaceId }), let root = spaces[k].root else {
        throw APIError(status: 400, code: "no_root", message: "\(space(spaceId)?.title ?? "This Space") has no folder")
      }
      if name.isEmpty { throw APIError(status: 400, code: "name_required", message: "Name the project") }
      if name.count > 80 || name.contains(where: { "/\\:".contains($0) }) || name.hasPrefix(".") {
        throw APIError(status: 400, code: "bad_name", message: "A project name is a folder name: no / or :, and not starting with a dot")
      }
      if spaces[k].projects?.contains(where: { $0.id == name }) == true {
        throw APIError(status: 409, code: "exists", message: "\(root)/\(name) already exists")
      }
      let p = Project(id: name, title: name, agentCount: 0, lastActive: nil)
      let sp = spaces[k]
      withAnimation(.snappy) {
        spaces[k] = Space(id: sp.id, title: sp.title, root: sp.root, projects: (sp.projects ?? []) + [p], virtual: sp.virtual, accounts: sp.accounts, closed: sp.closed)
      }
      return name
    }
    guard let m = machine(for: spaceId), let api = m.api else { throw NotConnected() }
    let p = try await api.createProject(spaceId: spaceId, name: name)
    if let list = try? await m.rawAPI?.spaces() {
      m.spaces = list
      rebuild()
    }
    return p.id
  }

  /// Closed to other Spaces, on or off (`PATCH /api/spaces/:id`); the machine's refusal comes back as its `APIError`.
  func setClosed(_ spaceId: String, _ closed: Bool) async throws {
    if isDemo {
      if let k = spaces.firstIndex(where: { $0.id == spaceId }) { spaces[k].closed = closed }
      return
    }
    guard let m = machine(for: spaceId), let api = m.api else { throw NotConnected() }
    _ = try await api.setSpaceClosed(spaceId, closed)
    if let list = try? await m.rawAPI?.spaces() {
      m.spaces = list
      rebuild()
    }
  }

  /// The Mac's checks of a new Space (server/lib/spaces.js createSpace), for the demo.
  private static func demoCheck(title: String, root: String, spaces: [Space]) throws {
    if title.isEmpty { throw APIError(status: 400, code: "title_required", message: "Name the Space") }
    if title.count > 60 { throw APIError(status: 400, code: "bad_title", message: "The name is too long (60 characters at most)") }
    guard root.hasPrefix("/") || root == "~" || root.hasPrefix("~/") else {
      throw APIError(status: 400, code: "bad_root", message: "Pick a folder: a full path such as ~/work/acme")
    }
    let dir = NewSpace.tilde(root)
    if dir == "~" || dir == "/" || dir == "/Users" || dir == "/home" {
      throw APIError(status: 400, code: "too_broad", message: "\(dir) holds every other folder: pick one inside it, such as ~/work")
    }
    if let same = spaces.first(where: { $0.root.map(NewSpace.tilde) == dir }) {
      throw APIError(status: 409, code: "exists", message: "\(dir) is already the Space \(same.title)", spaceId: same.id)
    }
  }

  struct NotConnected: LocalizedError {
    var errorDescription: String? { "That computer isn’t connected." }
  }

  /// Pin, archive: the Mac answers with the new list over /ws/events; the local copy changes at once.
  func patch(_ id: String, _ body: [String: Any]) async {
    if isDemo {
      var body = body
      if let pin = body["pinned"] as? Bool { body["pinnedAt"] = pin ? Date.now.timeIntervalSince1970 * 1000 : NSNull() }
      withAnimation(.snappy) { agents = agents.map { $0.id == id ? $0.patched(body) : $0 } }
      return
    }
    guard let m = machine(for: id), let api = m.api else { return }
    do {
      try await api.patch(id, body)
      // a chat too old for the Mac's list is known from the search only: no new list brings its change
      if let a = found[id] { found[id] = a.patched(body) }
      if let a = linkedChats[id] { linkedChats[id] = a.patched(body) }
      await refresh(m)
    } catch {}
  }

  /// Unarchive: the chat is back in its project. It starts nothing.
  func unarchive(_ a: Agent) {
    remember(a)
    Task { await patch(a.id, ["archived": false]) }
  }

  /// How many machines, and how many answer now (the demo's stand-ins too).
  var machineCount: (all: Int, online: Int) {
    if isDemo && !demoMachines.isEmpty { return (1 + demoMachines.count, 1 + demoMachines.filter(\.info.online).count) }
    return (machines.count, machines.filter(\.isReady).count)
  }

  // MARK: demo

  /// The fixture world (Northwind, Research, Personal) without a Mac: everything can be looked at and tried; nothing
  /// is sent anywhere. The pairings on this iPhone stay in the Keychain and come back when the demo ends.
  func startDemo() {
    stopAll()
    pairError = nil
    (agents, spaces, done, loaded, isDemo) = (Fixtures.agents, Fixtures.spaces, [:], true, true)
    links = Fixtures.links
    #if DEBUG
      let later = UserDefaults.standard.double(forKey: "RealTeamsLater")
      if later > 0 {
        Task {
          try? await Task.sleep(for: .seconds(later))
          if let chats = Fixtures.teamChats(later: true) { agents = chats }
        }
      }
    #endif
    demoMachines = []
    linkedChats = [:]
    journalActions = UserDefaults.standard.bool(forKey: "RealJournalActions")
    #if DEBUG
      // `-RealFixtureMachines YES`: Research is on a second machine ("homelab"), Personal on a third one that is offline.
      if Fixtures.machines {
        let more: [(space: String, suffix: String, info: MachineInfo)] = [
          ("research", "~HoMeLaB0", MachineInfo(name: "homelab", online: true, status: "Online")),
          ("personal", "~CoDeR000", MachineInfo(name: "coder-ws", online: false, status: "Offline · last seen 2h ago")),
        ]
        demoMachines = more.map { ($0.suffix, $0.info) }
        let homes = Dictionary(agents.map { ($0.id, $0.spaceId) }, uniquingKeysWith: { a, _ in a })
        let placed = { (id: String) in MachineId.add(id, more.first { $0.space == homes[id] }?.suffix) ?? id }
        links = links.map { TeamLink(source: placed($0.source), target: placed($0.target), since: $0.since, at: $0.at) }
        for m in more {
          spaces = spaces.map { $0.id == m.space ? $0.onMachine(m.suffix) : $0 }
          agents = agents.map { $0.spaceId == m.space ? $0.onMachine(m.suffix) : $0 }
        }
      }
    #endif
    drafts = NewChatDrafts(defaults: nil)
    journal = JournalStore(demo: true)
    journal.set(Fixtures.notes)
    proactive.reset()
    proactive.show(Fixtures.proactive?.placed { space in demoMachines.first { d in spaces.contains { $0.id == space + d.suffix } }?.suffix })
    tab = .spaces
  }

  func leaveDemo() {
    guard isDemo else { return }
    (isDemo, agents, spaces, done, loaded, tab, mapFocus) = (false, [], [], [:], false, .spaces, nil)
    links = []
    demoMachines = []
    linkedChats = [:]
    drafts = NewChatDrafts(defaults: .standard)
    journalActions = UserDefaults.standard.bool(forKey: Self.journalActionsKey)
    journal = JournalStore()
    proactive.reset()
    machines = MachineStore.load().map { Machine(pairing: $0.pairing, nickname: $0.nickname) }
    setSuffixes()
    for m in machines { connect(m, RelayClient(pairing: m.pairing)) }
  }

  // MARK: machines

  /// Pairs with a machine (its link or QR code): a new one goes to the end of the list; one paired already gets the
  /// new pairing in place.
  func pair(with offer: Offer) {
    if isDemo { leaveDemo() }
    pairError = nil
    isPairing = true
    let c = RelayClient(base: offer.base, hostId: offer.hostId, key: offer.key, auth: .pair(secret: offer.secret, label: "iPhone"))
    c.onPaired = { [weak self, weak c] p in
      guard let self, let c else { return }
      if let old = self.machines.first(where: { $0.id == p.hostId }) {
        old.stop()
        old.pairing = p
        old.problem = nil
        self.connect(old, c)
      } else {
        let m = Machine(pairing: p)
        self.machines.append(m)
        self.setSuffixes()
        self.connect(m, c)
      }
      self.save()
      self.paired += 1
    }
    c.start()
    Task {
      await c.whenSettled(timeout: .seconds(20))
      isPairing = false
      guard c.state != .ready else { return }
      pairError = Self.explain(c.error, waiting: c.state == .waiting)
      if !machines.contains(where: { $0.relay === c }) { c.stop() }
    }
  }

  func rename(_ m: Machine, to name: String) {
    let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
    m.nickname = name.isEmpty ? nil : name
    save()
  }

  /// Forget a machine (this phone stays listed there until it is removed there too).
  func remove(_ m: Machine) {
    if isDemo { return leaveDemo() }
    let wasFirst = machines.first === m
    // The machine stops sending this phone notifications (it keeps it listed until it is removed there).
    if let c = m.relay, c.state == .ready, PushKey.load() != nil {
      m.relay = nil
      Task {
        try? await RealAPI(relay: c).unregisterPush()
        c.stop()
      }
    }
    m.stop()
    drafts.remove(m.id)
    machines.removeAll { $0 === m }
    save()
    if machines.isEmpty {
      PushKey.delete()
      linkedChats = [:]
      (agents, spaces, loaded) = ([], [], false)
      journal.set([])
      proactive.reset()
      return
    }
    if wasFirst {
      // the next one is first now: its ids lose their suffix, the others keep theirs; the AJournal and the
      // proactive layer are its
      setSuffixes()
      journal.set([])
      proactive.reset()
      for x in machines { (x.agents, x.spaces) = ([], []) }
      Task { await refresh() }
    }
    rebuild()
    rebuildProactive()
  }

  /// With one machine, "Forget" as before: back to pairing.
  func forget() {
    if isDemo { return leaveDemo() }
    for m in machines { remove(m) }
  }

  private func save() {
    MachineStore.save(machines.map { MachineStore.Saved(pairing: $0.pairing, nickname: $0.nickname) })
  }

  private func setSuffixes() {
    for (i, m) in machines.enumerated() { m.suffix = i == 0 ? nil : MachineId.suffix(m.id) }
  }

  static func explain(_ error: String?, waiting: Bool = false) -> String {
    switch error {
    case "offer_expired": "This code was already used or is more than 10 minutes old. Show a new one on your Mac."
    case "bad_secret": "This code is no longer valid. Show a new one on your Mac."
    case "unknown_device": "This iPhone was removed on your Mac. Scan the code again to pair."
    case "too_many_devices": "Your Mac already has 20 paired devices. Remove one in + → Connect Phone… there."
    case "auth_required": "Your Mac asked this iPhone to pair again. On your Mac: + → Connect Phone…, then scan the code."
    default:
      waiting
        ? "Your Mac is offline. Open Real on it, then scan again."
        : "Couldn’t reach your Mac. Check that Real is running and try again."
    }
  }

  // MARK: sessions

  private func connect(_ m: Machine, _ c: RelayClient) {
    m.relay = c
    c.onStateChange = { [weak self, weak m, weak c] state in
      guard let self, let m, let c, m.relay === c else { return }
      switch state {
      case .ready:
        m.lastSeen = .now
        m.problem = nil
        self.openEvents(m)
        Task {
          await self.refresh(m)
          // the AJournal is the first machine's: notes and reminders kept while it was away go to it now
          if self.machines.first === m {
            await self.journal.flush(self.api)
            await self.journal.flushReminders(self.api)
            if let api = self.api { await JournalReminders.migrate(MacReminders(api: api)) }
          }
          await self.setUpPush()
          await self.sendPushToken(to: m)
        }
      case .failed:
        // Removed on that machine, or the pairing can't sign in any more. One machine: back to the pairing screen,
        // with the reason; several: it stays listed with the reason until it is removed here.
        guard let e = c.error, RelayClient.fatal.contains(e) else { break }
        if self.machines.count == 1 {
          self.pairError = Self.explain(e)
          self.forget()
        } else {
          m.problem = "Removed on \(m.name) · pair again or remove it"
        }
      default:
        break
      }
      self.rebuild()
    }
    if c.state == .idle { c.start() }
  }

  private func stopAll() {
    for m in machines { m.stop() }
  }

  func foreground() {
    for m in machines { m.relay?.kick() }
    if isReady {
      Task {
        await refresh()
        await journal.flush(api)
        await journal.flushReminders(api)
      }
    }
  }

  func refresh() async {
    await withTaskGroup(of: Void.self) { g in
      for m in machines where m.isReady { g.addTask { await self.refresh(m) } }
    }
    await journal.load(api)
  }

  /// One machine's chats and Spaces, as it lists them.
  func refresh(_ m: Machine) async {
    guard let api = m.rawAPI else { return }
    async let a = api.agents()
    async let s = api.spaces()
    // the features on hold are the first machine's (the AJournal is its)
    if machines.first === m, let features = (try? await api.health())?.features {
      journalActions = features.journalActions
      UserDefaults.standard.set(journalActions, forKey: Self.journalActionsKey)
    }
    var got = false
    if let a = try? await a {
      m.agents = a
      got = true
    }
    if let s = try? await s {
      m.spaces = s
      got = true
    } else if let s = try? await api.spaces() {
      m.spaces = s
      got = true
    }
    if got {
      m.loaded = true
      m.lastSeen = .now
    }
    rebuild()
    await loadProactive(m)
    if machines.first === m { await journal.load(self.api) }
  }

  /// The one list from every machine's (RealKit MachineMerge).
  private func rebuild() {
    guard !isDemo else { return }
    let list = MachineMerge.agents(machines.map { ($0.suffix, $0.agents) })
    if list != agents { withAnimation(.snappy) { setAgents(list) } }
    let sp = MachineMerge.spaces(machines.map { ($0.suffix, $0.spaces) })
    if sp != spaces { spaces = sp }
    mergeLinks()
    if machines.contains(where: \.loaded) { loaded = true }
  }

  private struct Event: Decodable {
    let type: String
    let agents: [Agent]?
    let note: Note?
    let id: String?
    let deleted: Bool?
    let from: String?
    let to: String?
    let proactive: Proactive?
    let source, target: String?
    let at: Double?
  }

  private func openEvents(_ m: Machine) {
    guard let relay = m.relay, m.events == nil || m.events?.isClosed == true else { return }
    let s = relay.socket("/ws/events")
    s.onText = { [weak self, weak m] text in
      guard let self, let m, let e = try? JSONDecoder().decode(Event.self, from: Data(text.utf8)) else { return }
      switch e.type {
      case "agents":
        if let list = e.agents {
          m.agents = list
          self.rebuild()
        }
      case "agent_renamed":
        if let from = e.from, let to = e.to {
          self.rename(from: MachineId.add(from, m.suffix) ?? from, to: MachineId.add(to, m.suffix) ?? to)
        }
      // one chat wrote to another: the Map's teams
      case "talk":
        if let source = e.source, let target = e.target, let at = e.at {
          m.links = TeamLinks.after(m.links ?? [], source: source, target: target, at: at)
          self.mergeLinks()
        }
      // the AJournal is the first machine's
      case "note": if self.machines.first === m { self.journal.apply(note: e.note, deletedId: e.deleted == true ? e.id : nil) }
      // a note's reminder came: it is in Needs you (the phone scheduled its own notification for it)
      case "reminder": if self.machines.first === m, let n = e.note { self.journal.apply(note: n, deletedId: nil) }
      // a Space or project made on that machine or on another phone
      case "spaces":
        Task {
          if let list = try? await m.rawAPI?.spaces() {
            m.spaces = list
            self.rebuild()
          }
        }
      // a moment came, was answered in another window or left; a level or the quiet hours changed
      case "proactive": if let p = e.proactive { self.take(p, from: m) }
      default: break
      }
    }
    s.onClose = { [weak self, weak m] _ in
      guard let self, let m else { return }
      m.eventsRetry?.cancel()
      m.eventsRetry = Task {
        try? await Task.sleep(for: .seconds(2))
        guard !Task.isCancelled, m.isReady else { return }
        self.openEvents(m)
      }
    }
    m.events = s
  }
}

enum AppTab: Hashable { case spaces, journal, map, search }
