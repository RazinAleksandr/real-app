// New chat on the phone: where it runs, and which agent and account start it (SPEC.md "iPhone app New chat"). Plain
// functions over the Mac's lists, checked by realkit-check.
import Foundation

/// The folder a new chat runs in.
public enum RunFolder: Hashable, Sendable {
  /// The main copy of a project in Git.
  case main
  /// The project's folder. In a project in Git: the one that holds its copies.
  case project
  /// The Space's folder.
  case root
  /// Another copy of the repository, by its path.
  case worktree(String)

  /// The folders offered above the worktrees. General runs in the Space's folder.
  public static func fixed(_ project: Project?) -> [RunFolder] {
    guard let project else { return [.root] }
    guard let main = project.checkouts?.first else { return [.project, .root] }
    // a clone's own folder is its main copy
    return main.path == project.path ? [.main, .root] : [.main, .project, .root]
  }

  /// Where a chat starts before anything is picked: the folder picked last time in this project (`remembered`), else
  /// the main copy, so the agent reads the repository's AGENTS.md and CLAUDE.md. A project outside Git goes with most
  /// chats of its Space (`runsIn`), as on the Mac. A worktree is never remembered: it was for that one chat.
  public static func initial(_ project: Project?, remembered: String?, runsIn: [String?]) -> RunFolder {
    let offered = fixed(project)
    if project != nil, let last = remembered.flatMap(named), offered.contains(last) { return last }
    guard offered[0] == .project else { return offered[0] }
    let inRoot = runsIn.filter { $0 == "root" }.count
    return runsIn.count - inRoot > inRoot ? .project : .root
  }

  /// What is kept for the next chat in the project; nil: nothing changes.
  public var remembered: String? {
    switch self {
    case .main: "main"
    case .project: "project"
    case .root: "root"
    case .worktree: nil
    }
  }

  /// As a draft keeps it: a worktree by its path.
  public var saved: String { if case .worktree(let path) = self { path } else { remembered ?? "" } }
  public init(saved: String) { self = Self.named(saved) ?? .worktree(saved) }

  private static func named(_ s: String) -> RunFolder? { ["main": .main, "project": .project, "root": .root][s] }

  /// Still there: a worktree removed on the Mac is not in the project's list any more.
  public func isOffered(in project: Project?) -> Bool {
    if case .worktree(let path) = self { return project?.checkouts?.dropFirst().contains { $0.path == path } == true }
    return Self.fixed(project).contains(self)
  }

  /// The copy it is, if it is one.
  public func checkout(in project: Project?) -> Project.Checkout? {
    switch self {
    case .main: project?.checkouts?.first
    case .worktree(let path): project?.checkouts?.first { $0.path == path }
    case .project, .root: nil
    }
  }

  /// Its part of `POST /api/agents`.
  public func body(in project: Project?) -> [String: String] {
    if let copy = checkout(in: project) { return ["runIn": "checkout", "checkout": copy.path] }
    return ["runIn": self == .project ? "project" : "root"]
  }
}

/// A copy of the repository besides the main one, and when a chat last ran in it (ms).
public struct Worktree: Hashable, Sendable, Identifiable {
  public let checkout: Project.Checkout
  public let lastUsed: Double?
  public var id: String { checkout.path }

  /// The project's worktrees: the ones chats ran in last first, then the rest by name.
  public static func list(_ project: Project?, chats: [Agent]) -> [Worktree] {
    let all = project?.checkouts ?? []
    var used: [String: Double] = [:]
    for a in chats {
      guard let cwd = a.cwd, let at = a.lastActive else { continue }
      // a copy inside another one: the chat ran in the inner
      let home = all.filter { cwd == $0.path || cwd.hasPrefix($0.path + "/") }.max { $0.path.count < $1.path.count }
      if let home { used[home.path] = max(used[home.path] ?? 0, at) }
    }
    return all.dropFirst().map { Worktree(checkout: $0, lastUsed: used[$0.path]) }.sorted { a, b in
      if a.lastUsed != b.lastUsed { return (a.lastUsed ?? 0) > (b.lastUsed ?? 0) }
      return a.checkout.name.localizedStandardCompare(b.checkout.name) == .orderedAscending
    }
  }

  /// Every word in its name or branch.
  public func matches(_ query: String) -> Bool {
    ChatOrder.match(query, names: [checkout.name, checkout.branch ?? ""], text: []) > 0
  }
}

extension Space.Account {
  /// An agent that signs in inside its own chat (Qwen Code, Kimi Code, OpenCode).
  public var signsInInChat: Bool { signIn == "terminal" }
  /// Known to be signed out. An account the Mac has not checked yet is not.
  public var isSignedOut: Bool { loggedIn == false }

  /// It cannot answer before someone signs in.
  public var isOut: Bool { isSignedOut || problem == "expired" }

  /// The login: agent, e-mail and organization, as the Mac tells accounts apart (server/lib/accounts.js identityOf), also
  /// of a login that expired. Nil when there is no e-mail to know it by, and for another provider's key.
  var login: [String]? {
    guard provider == nil, let agent, let email, !email.isEmpty else { return nil }
    return [agent, email.lowercased(), [orgId, orgName].compactMap { $0 }.first { !$0.isEmpty } ?? ""]
  }

  /// Which account it is, in one line: the e-mail, else what the Mac calls it; nil when it says neither.
  public var who: String? { [signsInInChat ? nil : email, label].compactMap { $0 }.first { !$0.isEmpty } }
  /// The organization or plan, when it is not said already.
  public var detail: String? {
    [orgName, plan.map { "ChatGPT " + $0.prefix(1).uppercased() + $0.dropFirst() }, label].compactMap { $0 }.first { !$0.isEmpty && $0 != who }
  }
}

extension Space {
  /// The accounts a new chat here can start on, for one agent: the Space's own first, then the machine's others that
  /// `known` lists (`GET /api/accounts`; empty from a Mac without it). The Mac lists sign-in folders; here each login is
  /// one row: the Space's folder for its own login, else the first folder that works.
  public func accounts(of kind: String, known: [Account]) -> [Account] {
    let own = accounts?[kind]
    // a Space passed on by a hub: the hub's accounts are another machine's
    let rest = machine != nil ? [] : known.filter { $0.agent == kind && $0.id != nil && $0.id != own?.id && $0.problem != "not_installed" && $0.problem != "outdated" }
    guard let own else { return [] }
    guard own.id != nil else { return [own] }
    var rows = [own]
    // the Space's own as the list has it: only there it says the organization's id
    var logins = [(known.first { $0.id == own.id && $0.agent == kind } ?? own).login]
    func rank(_ a: Account) -> Int { a.isOut ? 2 : a.loggedIn == true ? 0 : 1 }
    for a in rest {
      if let login = a.login, let i = logins.firstIndex(of: login) {
        if i > 0, rank(a) < rank(rows[i]) { rows[i] = a }
      } else {
        rows.append(a)
        logins.append(a.login)
      }
    }
    return rows
  }

  /// The account a chat starts on with `id` picked (nil: the Space's). A folder that is not a row of its own is its
  /// login's row.
  public func account(of kind: String, picked id: String?, known: [Account]) -> Account? {
    let list = accounts(of: kind, known: known)
    guard let id, let first = list.first else { return list.first }
    if let row = list.first(where: { $0.id == id }) { return row }
    func login(_ id: String?) -> [String]? { known.first { $0.id == id && $0.agent == kind }?.login }
    guard let mine = login(id) else { return first }
    return list.first { login($0.id) == mine } ?? first
  }
}

/// What a new chat may do without asking (`GET /api/permissions`, server/lib/permissions.js).
public struct ChatPermissions: Decodable, Sendable, Equatable {
  public struct ForAgent: Decodable, Sendable, Equatable {
    /// "ask" · "auto" · "full", the ones the agent can start in; empty: it has no such choice.
    public let modes: [String]
    /// The computer's default; nil: as the agent itself is set up.
    public let mode: String?
  }
  public let agents: [String: ForAgent]

  /// The choice for an agent; nil when there is none.
  public func choice(_ kind: String) -> ForAgent? { agents[kind].flatMap { $0.modes.count > 1 ? $0 : nil } }

  public static func title(_ mode: String) -> String { ["ask": "Ask", "auto": "Auto", "full": "Full Access"][mode] ?? mode }
  public static func hint(_ mode: String) -> String {
    ["ask": "Asks before edits and commands", "auto": "Asks when something is risky", "full": "Never asks"][mode] ?? ""
  }
}

/// A new chat that was written and not started: everything its page holds.
public struct NewChatDraft: Codable, Equatable, Sendable {
  /// The Space as its own computer calls it (no machine suffix).
  public var spaceId: String
  public var projectId: String?
  public var prompt: String
  public var name: String
  public var agentKind: String
  public var accountId: String?
  /// `RunFolder.saved`
  public var folder: String
  public var permissions: String?

  public init(
    spaceId: String, projectId: String?, prompt: String, name: String, agentKind: String, accountId: String?, folder: String, permissions: String?
  ) {
    (self.spaceId, self.projectId, self.prompt, self.name) = (spaceId, projectId, prompt, name)
    (self.agentKind, self.accountId, self.folder, self.permissions) = (agentKind, accountId, folder, permissions)
  }
}

/// The drafts of New chat on this phone, one per computer, so one computer's never shows at another. A chat about a
/// note or an idea (`about`) has its own beside it: its words belong to that note.
public final class NewChatDrafts {
  private struct Kept: Codable {
    var draft: NewChatDraft
    var at: Date
  }
  private static let key = "newChatDrafts"
  private let defaults: UserDefaults?
  private var all: [String: Kept]

  /// `defaults` nil: kept in memory only (the demo).
  public init(defaults: UserDefaults?) {
    self.defaults = defaults
    all = defaults?.data(forKey: Self.key).flatMap { try? JSONDecoder().decode([String: Kept].self, from: $0) } ?? [:]
  }

  private static func slot(_ computer: String, _ about: String?) -> String { computer + "\n" + (about ?? "") }

  public subscript(computer: String, about about: String? = nil) -> NewChatDraft? {
    get { all[Self.slot(computer, about)]?.draft }
    set {
      let slot = Self.slot(computer, about)
      guard all[slot]?.draft != newValue else { return }
      all[slot] = newValue.map { Kept(draft: $0, at: .now) }
      // the ones about notes and ideas that never came back
      for old in all.sorted(by: { $0.value.at > $1.value.at }).dropFirst(20) { all[old.key] = nil }
      save()
    }
  }

  /// The computer whose draft was written last, of these.
  public func latest(of computers: [String]) -> String? {
    computers.compactMap { c in all[Self.slot(c, nil)].map { (c, $0.at) } }.max { $0.1 < $1.1 }?.0
  }

  /// A computer removed from this phone takes its drafts with it.
  public func remove(_ computer: String) {
    all = all.filter { !$0.key.hasPrefix(computer + "\n") }
    save()
  }

  private func save() {
    guard let defaults else { return }
    if all.isEmpty { defaults.removeObject(forKey: Self.key) } else { defaults.set(try? JSONEncoder().encode(all), forKey: Self.key) }
  }
}
