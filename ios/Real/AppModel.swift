import RealKit
import SwiftUI

/// The app's state: the pairing (Keychain), the relay session to the Mac, and the Mac's chats and Spaces, kept fresh
/// by the Mac's events stream (/ws/events) inside the session.
@MainActor
@Observable
final class AppModel {
  private(set) var pairing: Pairing? = Keychain.load()
  private(set) var relay: RelayClient?
  private(set) var agents: [Agent] = []
  private(set) var spaces: [Space] = []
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
  }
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

  @ObservationIgnored private var events: RelaySocket?
  @ObservationIgnored private var eventsRetry: Task<Void, Never>?

  init() {
    #if DEBUG
      if Fixtures.enabled {
        startDemo()
        demoBadge = false
        return
      }
      // `-RealPair <link>`: pair on launch, as if the link was pasted (simulator checks against a scratch Mac).
      if let link = UserDefaults.standard.string(forKey: "RealPair"), let offer = Offer.parse(link) {
        Keychain.delete()
        pairing = nil
        pair(with: offer)
        return
      }
    #endif
    if let p = pairing { connect(RelayClient(pairing: p)) }
  }

  /// Which paths in a chat's messages are files on the Mac (the demo: its fixture files).
  @ObservationIgnored lazy var fileLinks = FileLinkCache { [weak self] id, paths, bases in
    guard let self else { return [] }
    if self.isDemo { return Fixtures.fileLinks(paths) }
    guard let api = self.api else { throw RelayError.notReachable(nil) }
    return try await api.filePaths(id, paths: paths, bases: bases)
  }

  /// A file from a chat's link, read-only: its type and bytes from the Mac (the demo: a fixture file).
  func file(_ link: FileLink) async throws -> (type: String, data: Data) {
    if isDemo, let f = Fixtures.file(link.path) { return f }
    guard let api else { throw RelayError.notReachable(nil) }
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

  var api: RealAPI? { relay.map { RealAPI(relay: $0) } }
  var macName: String { relay?.mac ?? pairing?.mac ?? "your Mac" }
  var isReady: Bool { isDemo || relay?.state == .ready }

  func agent(_ id: String) -> Agent? { agents.first { $0.id == id } ?? found[id] ?? linkedChats[id] }

  /// Chats the search found that are older than the chat list: kept so they open like the others.
  private(set) var found: [String: Agent] = [:]
  func remember(_ a: Agent) { if !agents.contains(where: { $0.id == a.id }) { found[a.id] = a } }

  /// The chat search on the Mac (none in the demo: its names and last messages are searched on the phone). The
  /// phone lists the chats outside every Space too, so the search has them.
  func searchChats(_ q: String) async -> [ChatHit] {
    guard !isDemo, let api else { return [] }
    return (try? await api.searchChats(q, includeOther: true)) ?? []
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
  var visibleSpaces: [Space] {
    spaces.filter { sp in !sp.isOther || live.contains { $0.spaceId == sp.id } }
  }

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

  /// Starts a chat on the Mac (as its New chat does) and returns its id. The demo makes one of its own.
  func createChat(_ body: [String: Any]) async throws -> String {
    if isDemo {
      #if DEBUG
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
    guard let api else { throw NotConnected() }
    let agent = try await api.createAgent(body)
    if !agents.contains(where: { $0.id == agent.id }) { setAgents(agents + [agent]) }
    Task { await refresh() }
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
    guard let api else { throw NotConnected() }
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
    guard let api else { throw NotConnected() }
    let agent = try await api.branchAgent(id, name: name)
    if !agents.contains(where: { $0.id == agent.id }) { setAgents(agents + [agent]) }
    Task { await refresh() }
    return agent.id
  }

  /// New Space (`POST /api/spaces`): its id. The Mac's refusal comes back as its `APIError`; the demo answers as the
  /// Mac would, and keeps the Space on screen only.
  func createSpace(title: String, root: String) async throws -> String {
    let title = title.trimmingCharacters(in: .whitespaces), root = root.trimmingCharacters(in: .whitespaces)
    if isDemo {
      try Self.demoCheck(title: title, root: root, spaces: spaces)
      let base = NewSpace.slug(title).isEmpty ? "space" : NewSpace.slug(title)
      var id = base
      var n = 2
      while spaces.contains(where: { $0.id == id }) || id == "other" { (id, n) = ("\(base)-\(n)", n + 1) }
      let space = Space(id: id, title: title, root: NewSpace.tilde(root), projects: [], virtual: nil, accounts: nil)
      withAnimation(.snappy) { spaces.insert(space, at: spaces.firstIndex { $0.isOther } ?? spaces.count) }
      return id
    }
    guard let api else { throw NotConnected() }
    let space = try await api.createSpace(title: title, root: root)
    if !spaces.contains(where: { $0.id == space.id }) { spaces.append(space) }
    await refresh()  // chats in that folder move in from Other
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
        spaces[k] = Space(id: sp.id, title: sp.title, root: sp.root, projects: (sp.projects ?? []) + [p], virtual: sp.virtual, accounts: sp.accounts)
      }
      return name
    }
    guard let api else { throw NotConnected() }
    let p = try await api.createProject(spaceId: spaceId, name: name)
    if let list = try? await api.spaces() { spaces = list }
    return p.id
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
    var errorDescription: String? { "The Mac isn’t connected." }
  }

  /// Pin, archive: the Mac answers with the new list over /ws/events; the local copy changes at once.
  func patch(_ id: String, _ body: [String: Any]) async {
    if isDemo {
      var body = body
      if let pin = body["pinned"] as? Bool { body["pinnedAt"] = pin ? Date.now.timeIntervalSince1970 * 1000 : NSNull() }
      withAnimation(.snappy) { agents = agents.map { $0.id == id ? $0.patched(body) : $0 } }
      return
    }
    guard let api else { return }
    do {
      try await api.patch(id, body)
      if let list = try? await api.agents() { withAnimation(.snappy) { setAgents(list) } }
    } catch {}
  }

  // MARK: demo

  /// The fixture world (Northwind, Research, Personal) without a Mac: everything can be looked at and tried; nothing
  /// is sent anywhere. A pairing on this iPhone stays in the Keychain and comes back when the demo ends.
  func startDemo() {
    stop()
    pairError = nil
    (pairing, agents, spaces, done, loaded, isDemo) = (Fixtures.pairing, Fixtures.agents, Fixtures.spaces, [:], true, true)
    linkedChats = [:]
    journal = JournalStore(demo: true)
    journal.set(Fixtures.notes)
    proactive.reset()
    proactive.set(Fixtures.proactive, mac: macName)
    tab = .spaces
  }

  func leaveDemo() {
    guard isDemo else { return }
    (isDemo, agents, spaces, done, loaded, tab, mapFocus) = (false, [], [], [:], false, .spaces, nil)
    linkedChats = [:]
    journal = JournalStore()
    proactive.reset()
    pairing = Keychain.load()
    if let p = pairing { connect(RelayClient(pairing: p)) }
  }

  // MARK: pairing

  func pair(with offer: Offer) {
    if isDemo { leaveDemo() }
    stop()
    pairError = nil
    isPairing = true
    let c = RelayClient(base: offer.base, hostId: offer.hostId, key: offer.key, auth: .pair(secret: offer.secret, label: "iPhone"))
    c.onPaired = { [weak self] p in
      Keychain.save(p)
      self?.pairing = p
    }
    connect(c)
    Task {
      await c.whenSettled(timeout: .seconds(20))
      isPairing = false
      guard c.state != .ready else { return }
      pairError = Self.explain(c.error, waiting: c.state == .waiting)
      c.stop()
      if pairing == nil { relay = nil }
    }
  }

  /// Forget this Mac (the phone stays listed on the Mac until it is removed there).
  func forget() {
    if isDemo { return leaveDemo() }
    // The Mac stops sending this phone notifications (it keeps it listed until it is removed there).
    if let c = relay, c.state == .ready, PushKey.load() != nil {
      relay = nil
      Task {
        try? await RealAPI(relay: c).unregisterPush()
        c.stop()
      }
    }
    PushKey.delete()
    stop()
    Keychain.delete()
    pairing = nil
    linkedChats = [:]
    agents = []
    spaces = []
    loaded = false
    journal.set([])
    proactive.reset()
  }

  static func explain(_ error: String?, waiting: Bool = false) -> String {
    switch error {
    case "offer_expired": "This code was already used or is more than 10 minutes old. Show a new one on your Mac."
    case "bad_secret": "This code is no longer valid. Show a new one on your Mac."
    case "unknown_device": "This iPhone was removed on your Mac. Scan the code again to pair."
    case "too_many_devices": "Your Mac already has 20 paired devices. Remove one in its Remote panel."
    case "auth_required": "Your Mac asked this iPhone to pair again. Scan the code in Real → Remote."
    default:
      waiting
        ? "Your Mac is offline. Open Real on it, then scan again."
        : "Couldn’t reach your Mac. Check that Real is running and try again."
    }
  }

  // MARK: session

  private func connect(_ c: RelayClient) {
    relay = c
    c.onStateChange = { [weak self, weak c] state in
      guard let self, let c, self.relay === c else { return }
      switch state {
      case .ready:
        self.openEvents()
        Task {
          await self.refresh()
          await self.journal.flush(self.api)
          await self.journal.flushReminders(self.api)
          if let api = self.api { await JournalReminders.migrate(MacReminders(api: api)) }
          await self.setUpPush()
          await self.sendPushToken()
        }
      case .failed:
        // Removed on the Mac, or the pairing can't sign in any more: back to the pairing screen, with the reason.
        if self.pairing != nil, let e = c.error, RelayClient.fatal.contains(e) {
          self.pairError = Self.explain(c.error)
          self.forget()
        }
      default:
        break
      }
    }
    c.start()
  }

  private func stop() {
    eventsRetry?.cancel()
    events?.close()
    events = nil
    relay?.stop()
    relay = nil
  }

  func foreground() {
    relay?.kick()
    if isReady {
      Task {
        await refresh()
        await journal.flush(api)
        await journal.flushReminders(api)
      }
    }
  }

  func refresh() async {
    guard let api else { return }
    async let a = api.agents()
    async let s = api.spaces()
    var got = false
    if let a = try? await a {
      setAgents(a)
      got = true
    }
    if let s = try? await s {
      spaces = s
      got = true
    } else if let s = try? await api.spaces() {
      spaces = s
      got = true
    }
    if got { loaded = true }
    await loadProactive()
    await journal.load(api)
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
  }

  private func openEvents() {
    guard let relay, events == nil || events?.isClosed == true else { return }
    let s = relay.socket("/ws/events")
    s.onText = { [weak self] text in
      guard let self, let e = try? JSONDecoder().decode(Event.self, from: Data(text.utf8)) else { return }
      switch e.type {
      case "agents": if let list = e.agents { withAnimation(.snappy) { self.setAgents(list) } }
      case "agent_renamed": if let from = e.from, let to = e.to { self.rename(from: from, to: to) }
      case "note": self.journal.apply(note: e.note, deletedId: e.deleted == true ? e.id : nil)
      // a note's reminder came: it is in Needs you (the phone scheduled its own notification for it)
      case "reminder": if let n = e.note { self.journal.apply(note: n, deletedId: nil) }
      // a moment came, was answered in another window or left; a level or the quiet hours changed
      case "proactive": if let p = e.proactive { self.proactive.set(p, mac: self.macName) }
      // a Space or project made on the Mac or on another phone
      case "spaces": Task { if let list = try? await self.api?.spaces() { self.spaces = list } }
      default: break
      }
    }
    s.onClose = { [weak self] _ in
      guard let self else { return }
      self.eventsRetry?.cancel()
      self.eventsRetry = Task {
        try? await Task.sleep(for: .seconds(2))
        guard !Task.isCancelled, self.isReady else { return }
        self.openEvents()
      }
    }
    events = s
  }
}

enum AppTab: Hashable { case spaces, journal, map, search }
