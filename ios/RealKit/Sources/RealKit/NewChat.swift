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

  /// Which account it is, in one line: the e-mail, else what the Mac calls it; nil when it says neither.
  public var who: String? { [signsInInChat ? nil : email, label].compactMap { $0 }.first { !$0.isEmpty } }
  /// The organization or plan, when it is not said already.
  public var detail: String? {
    [orgName, plan.map { "ChatGPT " + $0.prefix(1).uppercased() + $0.dropFirst() }, label].compactMap { $0 }.first { !$0.isEmpty && $0 != who }
  }
}

extension Space {
  /// The accounts a new chat here can start on, for one agent: the Space's own first, then the machine's others that
  /// `known` lists (`GET /api/accounts`; empty from a Mac without it).
  public func accounts(of kind: String, known: [Account]) -> [Account] {
    let own = accounts?[kind]
    // a Space passed on by a hub: the hub's accounts are another machine's
    let rest = machine != nil ? [] : known.filter { $0.agent == kind && $0.id != nil && $0.id != own?.id && $0.problem != "not_installed" && $0.problem != "outdated" }
    guard let own else { return [] }
    return [own] + (own.id == nil ? [] : rest)
  }
}
