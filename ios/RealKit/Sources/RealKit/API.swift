// The Mac's API (SPEC.md) as the phone uses it: chats, Spaces, a chat's messages, typing into a chat.
import Foundation

/// A chat the chat search found: the words that matched in its name, and the passage of its conversation that
/// matched (`ranges` are [start, end) in UTF-16 units, as the Mac counts them).
public struct ChatHit: Decodable, Sendable, Identifiable {
  public struct Passage: Decodable, Sendable {
    public let text: String
    public let ranges: [[Int]]
    /// user · assistant
    public let role: String
  }
  public private(set) var agent: Agent
  public let nameRanges: [[Int]]?
  public let snippet: Passage?
  public var id: String { agent.id }
  /// The hit as the phone names a second Mac's chats.
  func onMachine(_ suffix: String?) -> ChatHit {
    var hit = self
    hit.agent = agent.onMachine(suffix)
    return hit
  }
}

public struct ChatSearch: Decodable, Sendable { public let results: [ChatHit] }

/// Text with the words a search matched made bold (the iPhone's Go to Chat and Search).
public enum Matched {
  public static func text(_ s: String, _ ranges: [[Int]]?) -> AttributedString {
    let u = Array(s.utf16)
    var out = AttributedString()
    var at = 0
    for r in ranges ?? [] where r.count == 2 && r[0] >= at && r[0] < r[1] && r[1] <= u.count {
      out += AttributedString(String(decoding: u[at..<r[0]], as: UTF16.self))
      var m = AttributedString(String(decoding: u[r[0]..<r[1]], as: UTF16.self))
      m.inlinePresentationIntent = .stronglyEmphasized
      out += m
      at = r[1]
    }
    out += AttributedString(String(decoding: u[at...], as: UTF16.self))
    return out
  }
}

public struct Agent: Codable, Identifiable, Sendable, Hashable {
  public let id: String
  public let short: String?
  public let name: String?
  public let spaceId: String?
  public let projectId: String?
  /// The folder it runs in: New Space suggests the folders of chats outside every Space.
  public let cwd: String?
  public let agentKind: String?
  /// working · needs_input · idle · failed · live_elsewhere · dormant
  public let status: String
  public let attachable: Bool?
  public let lastActive: Double?
  public let lastPrompt: String?
  public let pinned: Bool?
  /// When it was pinned (ms): pinned chats stand at the top of their project in this order. nil for older pins.
  public let pinnedAt: Double?
  public let archived: Bool?
  /// root · project: where the process runs (the chat belongs to `projectId` either way)
  public let runsIn: String?
  /// The agent account it runs on (Accounts), when Real knows it: a folder is trusted for that account.
  public let account: String?
  public let lastReply: String?
  /// A branch (Branch…, Claude's /branch, Codex's fork): the chat it was branched from, and when (ms): its messages
  /// up to then are that chat's.
  public let branchOf: String?
  public let branchedAt: Double?
  /// The chat that made this one (`orbit new`): it leads it (Teams.swift).
  public let parent: String?
  /// A chat a Mac hub passes on from another machine: that machine (the first 8 characters of its hostId).
  public let machine: String?
  /// Proactive sent it a message (ms): a violet ring on its row until the chat is looked at after that turn (`seen`).
  /// nil from a Mac without it.
  public let proactiveAt: Double?

  public var title: String { name?.isEmpty == false ? name! : (short ?? String(id.prefix(8))) }
  public var lastActiveDate: Date? { lastActive.map { Date(timeIntervalSince1970: $0 / 1000) } }
  public var isCodex: Bool { agentKind == "codex" }
  /// The agent that runs it; a kind this app does not know yet (a newer Mac's) is shown as Claude Code, as the Mac does.
  public var kind: String { AgentKind.all.contains(agentKind ?? "") ? agentKind! : "claude" }
  /// The mark on its row (web Sidebar's AGENT_SHORT): every agent's name but Claude Code's.
  public var mark: String? { kind == "claude" ? nil : AgentKind.short(kind) }
  /// Branch… (web lib.js canBranch): only Claude Code and Codex can copy a conversation into a new chat.
  public var canBranch: Bool { kind == "claude" || kind == "codex" }
  /// Its message names files with their bare paths, typed rather than pasted (web attachments.js noteRef): Claude Code
  /// and Qwen Code read a note's file from "@…".
  public var typesPaths: Bool { AgentKind.typesPaths(kind) }
}

/// The agents Real runs a chat with (web lib.js AGENT_KINDS, AGENT_NAMES, AGENT_SHORT). Which of them a Space offers is
/// what its Mac says (`Space.accounts`): a Mac without an agent lists no account for it.
public enum AgentKind {
  public static let all = ["claude", "codex", "antigravity", "qwen", "kimi", "opencode"]
  public static func name(_ kind: String) -> String {
    ["codex": "Codex", "antigravity": "Antigravity", "qwen": "Qwen Code", "kimi": "Kimi Code", "opencode": "OpenCode"][kind] ?? "Claude Code"
  }
  public static func short(_ kind: String) -> String {
    ["codex": "Codex", "antigravity": "Antigravity", "qwen": "Qwen", "kimi": "Kimi", "opencode": "OpenCode"][kind] ?? "Claude"
  }
  /// What to type in its chat to sign in, for the agents that sign in there (web lib.js SIGN_IN_COMMAND).
  public static func signInCommand(_ kind: String) -> String { ["qwen": "/auth", "kimi": "/login", "opencode": "/connect"][kind] ?? "/login" }
  public static func typesPaths(_ kind: String) -> Bool { kind != "claude" && kind != "qwen" && all.contains(kind) }
}

public struct Project: Codable, Identifiable, Sendable, Hashable {
  public let id: String
  public let title: String
  public let agentCount: Int?
  public let lastActive: Double?
  /// Its folder on the Mac.
  public let path: String?
  /// A project in Git: the copies of its repository (clone, worktrees), the main one first. A new chat runs in one.
  public let checkouts: [Checkout]?

  public init(id: String, title: String, agentCount: Int?, lastActive: Double?, path: String? = nil, checkouts: [Checkout]? = nil) {
    (self.id, self.title, self.agentCount, self.lastActive, self.path, self.checkouts) = (id, title, agentCount, lastActive, path, checkouts)
  }

  public struct Checkout: Codable, Sendable, Hashable {
    public let path: String
    public let branch: String?
    public let main: Bool?
    /// The copy's folder name (atlas-main).
    public var name: String { path.split(separator: "/").last.map(String.init) ?? path }
  }
}

public struct Space: Codable, Identifiable, Sendable, Hashable {
  public let id: String
  public let title: String
  public let root: String?
  public let projects: [Project]?
  /// "Other": the chats outside every Space folder
  public let virtual: Bool?
  /// Login state on the computer that runs the chats.
  public let accounts: Accounts?
  /// A Space a Mac hub passes on from another machine (as `Agent.machine`).
  public let machine: String?
  /// Closed to other Spaces: their chats do not see it. nil: a Real without this setting (or "Other").
  public var closed: Bool?

  public init(id: String, title: String, root: String?, projects: [Project]?, virtual: Bool?, accounts: Accounts?, machine: String? = nil, closed: Bool? = nil) {
    (self.id, self.title, self.root, self.projects, self.virtual, self.accounts) = (id, title, root, projects, virtual, accounts)
    self.machine = machine
    self.closed = closed
  }

  /// One account per agent the Mac runs (web lib.js spaceAccount); a Mac without an agent leaves it out, and an
  /// agent this app does not know yet is ignored.
  public struct Accounts: Codable, Sendable, Hashable {
    public let claude: Account?
    public let codex: Account?
    public let antigravity: Account?
    public let qwen: Account?
    public let kimi: Account?
    public let opencode: Account?

    public subscript(kind: String) -> Account? {
      switch kind {
      case "codex": codex
      case "antigravity": antigravity
      case "qwen": qwen
      case "kimi": kimi
      case "opencode": opencode
      default: claude
      }
    }
  }

  public struct Account: Codable, Sendable, Hashable {
    /// Its id for `POST /api/agents` `account`, and its agent (`GET /api/accounts`).
    public let id: String?
    public let agent: String?
    public let email: String?
    /// Only in `GET /api/accounts`: one person can be in several organizations, some of the same name.
    public let orgId: String?
    public let orgName: String?
    public let plan: String?
    public let loggedIn: Bool?
    public let problem: String?
    /// "terminal": the agent signs in inside its own chat (Qwen Code, Kimi Code, OpenCode).
    public let signIn: String?
    /// What the Mac calls it; for an agent that signs in in its chat, the model it runs.
    public let label: String?
    /// Claude Code runs on another provider's address, with its key.
    public let provider: Provider?
    public struct Provider: Codable, Sendable, Hashable { public let host: String? }
  }

  /// The agent can start a chat here: the Mac has an account for it and the CLI installed (web notInstalled).
  public func offers(_ kind: String) -> Bool {
    if kind == "claude" { return true }
    guard AgentKind.all.contains(kind), let a = accounts?[kind] else { return false }
    return a.problem != "not_installed" && a.problem != "outdated"
  }
  /// The agents New chat offers here, Claude Code first.
  public var agentKinds: [String] { AgentKind.all.filter(offers) }

  public var isOther: Bool { id == "other" || virtual == true }
}

public struct ChatMessage: Decodable, Identifiable, Sendable, Hashable {
  public struct Tool: Decodable, Sendable, Hashable {
    public let name: String?
    public let title: String?
    public let status: String?
    public let output: String?
  }
  public struct Option: Decodable, Sendable, Hashable {
    public let label: String
    public let description: String?
  }
  public struct Question: Decodable, Sendable, Hashable {
    public let header: String?
    public let text: String?
    public let multiSelect: Bool?
    public let options: [Option]?
    public let answer: String?
  }

  public let id: String
  /// user · assistant · tool · question
  public let role: String
  public let ts: Double?
  public let text: String?
  public let tool: Tool?
  public let question: Question?

  public var date: Date? { ts.flatMap { $0 > 0 ? Date(timeIntervalSince1970: $0 / 1000) : nil } }
}

public struct MessagesPage: Decodable, Sendable {
  public let agentId: String?
  public let agentKind: String?
  /// attach · resume · vscode · none (read-only, see `reason`)
  public let sendVia: String?
  public let reason: String?
  public let messages: [ChatMessage]
  public let cursor: String?
  public let hasMore: Bool?
  public let reset: Bool?
  /// What a working chat does now, between the blocks its transcript has ("Running npm test"); nil when it does not
  /// say (idle, Codex).
  public let live: Live?

  public struct Live: Decodable, Sendable, Hashable {
    public let detail: String?
  }
}

/// A Journal note (server lib/journal.js): words and files, placed in a Space and project (or none: Unsorted).
public struct Note: Codable, Identifiable, Sendable, Hashable {
  /// Words kept from a chat (Remember This): the chat, its message when known (a terminal selection has none).
  public struct Source: Codable, Hashable, Sendable {
    public let agentId, quote: String
    public let messageId, role: String?
    public init(agentId: String, messageId: String? = nil, role: String? = nil, quote: String) {
      (self.agentId, self.messageId, self.role, self.quote) = (agentId, messageId, role, quote)
    }
    public var body: [String: String] {
      var b = ["agentId": agentId, "quote": quote]
      b["messageId"] = messageId
      b["role"] = role
      return b
    }
  }
  /// Add to Chat: the chat the note was attached to, and when.
  public struct Work: Codable, Hashable, Sendable {
    public let agentId: String
    public let at: Double?
    public init(agentId: String, at: Double?) { (self.agentId, self.at) = (agentId, at) }
  }
  public var source: Source?
  public var work: Work?
  /// Remind Me (ms); `reminded` is set to it when the reminder has come.
  public var remindAt: Double?
  public var reminded: Double?
  public struct Passage: Codable, Sendable, Hashable {
    public let start, end: Double
    public let text: String
    public init(start: Double, end: Double, text: String) { (self.start, self.end, self.text) = (start, end, text) }
  }
  /// One idea of a recording: its words, its passages (`first`…`last`), the files the speaker asked for and the
  /// project files it mentions. `saved`: it is a note of its own (or this one).
  public struct VoiceEntry: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var title, topic, text: String
    public let first, last: Int
    public var files: [String]
    public var spokenFiles, projectFiles, selectedProjectFiles: [String]?
    public var saved: Bool?
    public init(
      id: String, title: String, topic: String, text: String, first: Int, last: Int, files: [String], spokenFiles: [String]? = nil,
      projectFiles: [String]? = nil, saved: Bool? = nil
    ) {
      (self.id, self.title, self.topic, self.text, self.first, self.last, self.files) = (id, title, topic, text, first, last, files)
      (self.spokenFiles, self.projectFiles, self.saved) = (spokenFiles, projectFiles, saved)
    }
  }
  /// A recording's transcription: queued · processing · publishing · ready · stopped · error.
  public struct Voice: Codable, Sendable, Hashable {
    public var stage: String?
    public var provider: String?
    public var status: String
    public var passages: [Passage]?
    /// The recording's headline, for a note that has only the recording.
    public var title: String?
    public var entries: [VoiceEntry]?
    /// The offer to split it was answered (Split or Keep One Note).
    public var kept: Bool?
    public var error: String?
    public init(
      stage: String? = nil, provider: String? = nil, status: String, passages: [Passage]? = nil, title: String? = nil,
      entries: [VoiceEntry]? = nil, kept: Bool? = nil, error: String? = nil
    ) {
      (self.stage, self.provider, self.status, self.passages, self.title) = (stage, provider, status, passages, title)
      (self.entries, self.kept, self.error) = (entries, kept, error)
    }
  }
  public struct Recording: Codable, Sendable, Hashable {
    public let noteId, name, quote: String
    public let start, end: Double
    public init(noteId: String, name: String, quote: String, start: Double, end: Double) {
      (self.noteId, self.name, self.quote, self.start, self.end) = (noteId, name, quote, start, end)
    }
  }
  public struct SuggestedFiles: Codable, Hashable, Sendable {
    public let paths: [String]
    public init(paths: [String]) { self.paths = paths }
  }
  public var suggestedFiles: SuggestedFiles?
  public var recording: Recording?
  public var topic: String?
  public struct Attachment: Codable, Sendable, Hashable {
    public let name: String
    /// image · audio · file
    public let kind: String
    public let mime: String?
    public let size: Int?
    public var voice: Voice?
    public var excerpt: Bool?
    /// Where it is on the Mac (what a chat's message names).
    public let path: String?
    public init(name: String, kind: String, mime: String? = nil, size: Int? = nil, path: String? = nil) {
      (self.name, self.kind, self.mime, self.size, self.path) = (name, kind, mime, size, path)
    }
  }

  public let id: String
  public var title: String?
  public var text: String?
  public let createdAt: Double
  public var updatedAt: Double?
  public var spaceId: String?
  public var projectId: String?
  /// user · auto · nil
  public var placedBy: String?
  /// Auto placement is running.
  public var placing: Bool?
  public var reason: String?
  public var attachments: [Attachment]?

  public init(
    id: String, title: String?, text: String?, createdAt: Double, spaceId: String?, projectId: String?, placedBy: String? = nil,
    attachments: [Attachment]? = nil, source: Source? = nil
  ) {
    (self.id, self.title, self.text, self.createdAt, self.spaceId, self.projectId) = (id, title, text, createdAt, spaceId, projectId)
    self.source = source
    (self.placedBy, self.attachments) = (placedBy, attachments)
  }

  public var date: Date { Date(timeIntervalSince1970: createdAt / 1000) }
  /// Its reminder has come: it waits in Needs you until Done or Later.
  public func isDue(_ now: Date = .now) -> Bool { remindAt.map { $0 <= now.timeIntervalSince1970 * 1000 } ?? false }
  public var images: [Attachment] { (attachments ?? []).filter { $0.kind == "image" } }
  public var voices: [Attachment] { (attachments ?? []).filter { $0.kind == "audio" } }
}

/// A note as a file for a chat's message (`POST /api/notes/:id/for-chat`): its `note.md`, or `excerpts/<hash>.md` for
/// words of it. `chatPath` has `~` for the home folder.
public struct NoteForChat: Decodable, Sendable, Hashable {
  public let noteId: String
  public let path: String
  public let chatPath: String
  public let excerpt: Bool?
}

public struct NotesPage: Decodable, Sendable {
  public let notes: [Note]
  public let total: Int?
}

/// A slash command a chat accepts (`GET /api/agents/:id/commands`).
public struct SlashCommand: Decodable, Identifiable, Sendable, Hashable {
  /// Without the slash: "compact", "review", "frontend:deploy"
  public let name: String
  public let description: String?
  /// builtin · command · skill · prompt
  public let kind: String
  /// user · project · the plugin's name
  public let source: String?
  /// What it takes after its name, as its author wrote it ("[pr-number]"); nil: nothing.
  public let args: String?
  /// What names it in a message: "/" (nil), or "$" for a Codex skill.
  public let trigger: String?

  public var id: String { name }
  /// As it goes in the message: "/compact", "$imagegen"
  public var token: String { (trigger ?? "/") + name }

  public init(name: String, description: String?, kind: String, source: String? = nil, args: String? = nil, trigger: String? = nil) {
    (self.name, self.description, self.kind, self.source, self.args, self.trigger) = (name, description, kind, source, args, trigger)
  }
}

public struct CommandsPage: Decodable, Sendable {
  public let commands: [SlashCommand]
}

public struct APIError: Error, LocalizedError, Sendable {
  public let status: Int
  public let code: String?
  public let message: String?
  /// `exists` on New Space: the Space that already has the folder.
  public var spaceId: String? = nil
  /// `untrusted` (409, starting or resuming a chat): the folder the agent has not trusted yet, and the agent
  /// ("codex"; nil from Claude Code). `POST /api/trust` (`RealAPI.trust`) answers it.
  public var path: String? = nil
  public var agent: String? = nil
  public var errorDescription: String? { message ?? code ?? "The Mac answered \(status)" }

  /// The agent has to trust the chat's folder first (`path`): ask, trust it, and try again.
  public var isUntrusted: Bool { status == 409 && code == "untrusted" }
  public var updateId: String?
  public var version: String?
  public var minimum: String?

  /// An update can be followed by folder trust. Never ask the same question twice for one launch.
  public func canAskToLaunch(after previous: String?) -> Bool {
    if isUntrusted { return previous != code }
    return previous == nil && status == 400 && code == "codex_update_required" && updateId?.isEmpty == false
  }

  public init(status: Int, code: String?, message: String?, spaceId: String? = nil, path: String? = nil, agent: String? = nil) {
    (self.status, self.code, self.message, self.spaceId) = (status, code, message, spaceId)
    (self.path, self.agent) = (path, agent)
  }

  private struct Body: Decodable {
    let error: String?
    let message: String?
    let spaceId: String?
    let path: String?
    let agent: String?
    let updateId: String?
    let version: String?
    let minimum: String?
  }

  /// A refusal as the Mac answers it: `{ error, message, … }`; a body that is not JSON keeps only the status.
  public static func decode(status: Int, body: Data) -> APIError {
    let e = try? JSONDecoder().decode(Body.self, from: body)
    var error = APIError(status: status, code: e?.error, message: e?.message, spaceId: e?.spaceId, path: e?.path, agent: e?.agent)
    error.updateId = e?.updateId
    error.version = e?.version
    error.minimum = e?.minimum
    return error
  }
}

/// Typed calls over a relay session. `suffix`: the machine's part of the ids the phone lists ("~" + 8 characters of
/// its hostId; nil for the first machine), taken off the ids sent to it and put on the chats and Spaces it answers.
@MainActor
public struct RealAPI {
  public let relay: RelayClient
  public let suffix: String?

  public init(relay: RelayClient, suffix: String? = nil) {
    self.relay = relay
    self.suffix = suffix
  }

  /// An id as this machine knows it.
  func local(_ id: String) -> String { MachineId.strip(id, suffix) }

  @discardableResult
  public func call(_ method: String, _ path: String, json: [String: Any]? = nil) async throws -> Data {
    let body = try json.map { try JSONSerialization.data(withJSONObject: $0) }
    let r = try await relay.request(method, path, body: body)
    guard (200..<300).contains(r.status) else { throw APIError.decode(status: r.status, body: r.body) }
    return r.body
  }

  public func get<T: Decodable>(_ path: String, as: T.Type = T.self) async throws -> T {
    try JSONDecoder().decode(T.self, from: try await call("GET", path))
  }

  /// The Mac's server: its version, and the features on hold it has on (config.json "features" on the Mac).
  public struct Health: Decodable, Sendable {
    public struct Features: Decodable, Sendable { public let journalActions: Bool; public let sessionSearch: Bool }
    public let ok: Bool
    public let version: String?
    public let features: Features?
  }
  public func health() async throws -> Health { try await get("/api/health") }

  public func agents() async throws -> [Agent] { try await get("/api/agents", as: [Agent].self).map { $0.onMachine(suffix) } }

  /// The chat search (`POST /api/agents/search`): names and conversations of every chat on the Mac, older ones too,
  /// best first. `prefix`: the last word may be the start of a word, while typing.
  public func searchChats(_ q: String, includeOther: Bool = false, prefix: Bool = true) async throws -> [ChatHit] {
    let body: [String: Any] = ["q": q, "includeOther": includeOther, "prefix": prefix]
    return try JSONDecoder().decode(ChatSearch.self, from: try await call("POST", "/api/agents/search", json: body)).results
      .map { $0.onMachine(suffix) }
  }

  /// Notifications on this phone: its APNs token, the app id, Apple's sandbox for development builds, and its key.
  public func registerPush(token: String, topic: String, sandbox: Bool, key: Data) async throws {
    try await call("POST", "/api/push/apns", json: ["token": token, "topic": topic, "sandbox": sandbox, "key": key.base64EncodedString()])
  }
  public func unregisterPush() async throws { try await call("DELETE", "/api/push/apns") }
  /// A test notification to this phone; how many were sent.
  public func testPush() async throws -> Int {
    struct Sent: Decodable { let sent: Int }
    return try JSONDecoder().decode(Sent.self, from: try await call("POST", "/api/push/test", json: [:])).sent
  }
  /// Who gave work to whom and when, with this machine's own ids; nil from a Mac from before teams.
  public func teamLinks() async throws -> [TeamLink]? { TeamLinks.decode(try await call("GET", "/api/graph")) }
  public func spaces() async throws -> [Space] { try await get("/api/spaces", as: [Space].self).map { $0.onMachine(suffix) } }

  /// The Mac's accounts of every agent: a new chat can start on another one than its Space's.
  public func accounts() async throws -> [Space.Account] {
    struct Out: Decodable { let accounts: [Space.Account] }
    return try await get("/api/accounts", as: Out.self).accounts
  }

  /// What new chats may do without asking on a Space's computer.
  public func permissions(spaceId: String) async throws -> ChatPermissions {
    try await get("/api/permissions?space=\(Self.escape(local(spaceId)))", as: ChatPermissions.self)
  }

  /// New Space: a name and a folder on the Mac (`~/…` or a full path), created when missing. The Mac's refusals
  /// (title_required, bad_root, too_broad, exists, not_a_folder) come back as `APIError` with its message.
  public func createSpace(title: String, root: String) async throws -> Space {
    struct Out: Decodable { let space: Space }
    return try JSONDecoder().decode(Out.self, from: try await call("POST", "/api/spaces", json: ["title": title, "root": root])).space.onMachine(suffix)
  }

  /// Closes the Space to other Spaces or opens it (`PATCH /api/spaces/:id`): the Space as it is now.
  public func setSpaceClosed(_ spaceId: String, _ closed: Bool) async throws -> Space {
    struct Out: Decodable { let space: Space }
    let path = "/api/spaces/\(Self.escape(local(spaceId)))"
    return try JSONDecoder().decode(Out.self, from: try await call("PATCH", path, json: ["closed": closed])).space.onMachine(suffix)
  }

  /// New project: a folder in the Space's folder (name_required, bad_name, exists, no_root).
  public func createProject(spaceId: String, name: String) async throws -> Project {
    struct Out: Decodable { let project: Project }
    let path = "/api/spaces/\(Self.escape(local(spaceId)))/projects"
    return try JSONDecoder().decode(Out.self, from: try await call("POST", path, json: ["name": name])).project
  }

  public func messages(_ agentId: String, after cursor: String? = nil, before: String? = nil, at: String? = nil, limit: Int = 60) async throws
    -> MessagesPage
  {
    var q = [URLQueryItem(name: "limit", value: String(limit))]
    if let cursor { q.append(URLQueryItem(name: "after", value: cursor)) }
    if let at { q.append(URLQueryItem(name: "at", value: at)) }
    if let before { q.append(URLQueryItem(name: "before", value: before)) }
    var c = URLComponents()
    c.path = "/api/agents/\(Self.escape(local(agentId)))/messages"
    c.queryItems = q
    return try await get(c.string!)
  }

  // MARK: Journal

  public func notes() async throws -> [Note] { try await get("/api/notes?limit=5000", as: NotesPage.self).notes }

  /// A new note; no place (nor `within`) means Auto.
  public func createNote(_ body: [String: Any]) async throws -> Note {
    try JSONDecoder().decode(Note.self, from: try await call("POST", "/api/notes", json: body))
  }

  public func updateNote(_ id: String, _ body: [String: Any]) async throws -> Note {
    try JSONDecoder().decode(Note.self, from: try await call("PATCH", "/api/notes/\(Self.escape(id))", json: body))
  }

  /// Add to Chat…: the chats of the note's project that fit it best.
  public struct WorkPlan: Decodable, Sendable { public let matches: [String] }
  public func workPlan(_ id: String) async throws -> WorkPlan { try await get("/api/notes/\(Self.escape(id))/work") }
  /// The note went into that chat's message (nothing is sent): the note records where.
  public func handoff(_ id: String, to agentId: String) async throws -> Note {
    try JSONDecoder().decode(Note.self, from: try await call("POST", "/api/notes/\(Self.escape(id))/work", json: ["agentId": agentId]))
  }

  /// Remind Me at a time (ms), or nil: Done, Remove Reminder.
  public func remind(_ id: String, at ms: Double?) async throws -> Note {
    try JSONDecoder().decode(Note.self, from: try await call("PATCH", "/api/notes/\(Self.escape(id))", json: ["remindAt": ms.map { $0 as Any } ?? NSNull()]))
  }

  /// Keep One Note: the recording's ideas stay one note (a blank one takes a headline and their words).
  public func keepRecording(_ id: String, name: String) async throws -> Note {
    try JSONDecoder().decode(Note.self, from: try await call("POST", "/api/notes/\(Self.escape(id))/voice", json: ["name": name, "keep": true]))
  }

  /// Stop transcribing a recording (Transcribe starts it again).
  public func stopTranscribing(_ id: String, name: String) async throws -> Note {
    try JSONDecoder().decode(Note.self, from: try await call("DELETE", "/api/notes/\(Self.escape(id))/voice?name=\(Self.escape(name))"))
  }

  public func attachSuggested(_ id: String, path: String) async throws -> Note {
    try JSONDecoder().decode(Note.self, from: await call("POST", "/api/notes/\(Self.escape(id))/suggested-files", json: ["path": path]))
  }

  /// Transcribe a recording (again); with `entries`, Split: each a note with its part of the audio.
  public func voiceTopics(_ id: String, name: String, entries: [Note.VoiceEntry]? = nil) async throws -> Note {
    var body: [String: Any] = ["name": name]
    if let entries {
      body["entries"] = entries.map { ["id": $0.id, "title": $0.title, "topic": $0.topic, "text": $0.text, "files": $0.files, "selectedProjectFiles": $0.selectedProjectFiles ?? []] as [String: Any] }
    }
    return try JSONDecoder().decode(Note.self, from: try await call("POST", "/api/notes/\(Self.escape(id))/voice", json: body))
  }

  public func deleteNote(_ id: String) async throws { try await call("DELETE", "/api/notes/\(Self.escape(id))") }

  public func placeNote(_ id: String) async throws -> Note {
    try JSONDecoder().decode(Note.self, from: try await call("POST", "/api/notes/\(Self.escape(id))/place", json: [:]))
  }

  /// The note's file for a chat's message (written again, so it is current); with `text`, a file of those words only.
  public func noteForChat(_ id: String, text: String? = nil) async throws -> NoteForChat {
    let body: [String: Any] = text.map { ["text": $0] } ?? [:]
    return try JSONDecoder().decode(NoteForChat.self, from: try await call("POST", "/api/notes/\(Self.escape(id))/for-chat", json: body))
  }

  /// One attachment per request, the bytes as they are.
  public func addFile(_ id: String, name: String, data: Data, mime: String) async throws -> Note {
    let path = "/api/notes/\(Self.escape(id))/files?name=\(Self.escape(name))"
    let r = try await relay.request("POST", path, body: data, contentType: mime)
    guard (200..<300).contains(r.status) else { throw APIError(status: r.status, code: nil, message: String(data: r.body, encoding: .utf8)) }
    return try JSONDecoder().decode(Note.self, from: r.body)
  }

  public func file(_ id: String, _ name: String) async throws -> Data {
    try await call("GET", "/api/notes/\(Self.escape(id))/files/\(Self.escape(name))")
  }

  public func deleteFile(_ id: String, _ name: String) async throws -> Note {
    try JSONDecoder().decode(Note.self, from: try await call("DELETE", "/api/notes/\(Self.escape(id))/files/\(Self.escape(name))"))
  }

  /// A new chat (`POST /api/agents`, as the Mac's New chat): its Space, project (nil: General), where it runs
  /// (`RunFolder.body`), the agent, the account when it is not the Space's, its first prompt and a name (both optional:
  /// without a name the agent names it).
  public func createAgent(_ body: [String: Any]) async throws -> Agent {
    var body = body
    if let s = body["spaceId"] as? String { body["spaceId"] = local(s) }
    return try JSONDecoder().decode(Agent.self, from: try await call("POST", "/api/agents", json: body)).onMachine(suffix)
  }

  /// Branch…: a new chat with this one's conversation so far (`POST /api/agents/:id/branch`); this one goes on. No name:
  /// the agent's (Claude Code and Codex keep the first chat's).
  public func branchAgent(_ agentId: String, name: String? = nil) async throws -> Agent {
    var body: [String: Any] = [:]
    if let name, !name.isEmpty { body["name"] = name }
    return try JSONDecoder().decode(Agent.self, from: try await call("POST", "/api/agents/\(Self.escape(local(agentId)))/branch", json: body)).onMachine(suffix)
  }

  /// Pin, archive, rename: `PATCH /api/agents/:id`.
  public func patch(_ agentId: String, _ body: [String: Any]) async throws {
    try await call("PATCH", "/api/agents/\(Self.escape(local(agentId)))", json: body)
  }

  /// Starts a chat that is not running (`POST /api/agents/:id/resume`), as its terminal does when it opens; the Mac's
  /// refusal (`untrusted`, …) comes back as `APIError`.
  public func resume(_ agentId: String) async throws {
    try await call("POST", "/api/agents/\(Self.escape(local(agentId)))/resume", json: [:])
  }

  /// After confirmation, wait for the computer that offered the update to verify its Codex CLI.
  public func updateCodex(_ updateId: String) async throws {
    struct Result: Decodable { let pending: Bool?; let ok: Bool? }
    while true {
      try Task.checkCancellation()
      let data = try await call("POST", "/api/codex/update", json: ["updateId": updateId])
      let result = try JSONDecoder().decode(Result.self, from: data)
      if result.ok == true { return }
      if result.pending != true {
        throw APIError(status: 200, code: "codex_update_failed", message: "Real could not verify the Codex update. Try again.")
      }
    }
  }

  /// Trusts a folder for an agent (`POST /api/trust`), as answering yes to its own "Do you trust this folder?": the
  /// answer to a 409 `untrusted`. `agentKind`: "claude" · "codex"; `account`: the chat's, when it has one. A folder
  /// the agent still doesn't trust after it comes back as `APIError` (`not_trusted`).
  public func trust(path: String, agentKind: String, account: String? = nil) async throws {
    var body: [String: Any] = ["path": path, "agentKind": agentKind]
    if let account { body["account"] = account }
    struct Out: Decodable { let ok: Bool? }
    let out = try? JSONDecoder().decode(Out.self, from: try await call("POST", "/api/trust", json: body))
    if out?.ok == false {
      let name = agentKind == "codex" ? "Codex" : "Claude Code"
      throw APIError(status: 200, code: "not_trusted", message: "\(name) still doesn’t trust \(path). Open it once in a terminal there and answer its question.")
    }
  }

  /// The chat is on screen (`POST /api/agents/:id/seen`): the Mac clears its Proactive mark once its turn is over, for
  /// every device. A Mac without the route answers 404, which changes nothing.
  public func seen(_ agentId: String) async throws {
    try await call("POST", "/api/agents/\(Self.escape(local(agentId)))/seen", json: [:])
  }

  /// Types into the chat; `submit` adds Enter. Raw keys (an option pick: "↓ × n, Enter") go with submit false.
  public func send(_ agentId: String, text: String, submit: Bool = true) async throws {
    try await call("POST", "/api/agents/\(Self.escape(local(agentId)))/send", json: ["text": text, "submit": submit])
  }

  /// A file for a chat (a photo from the phone): the Mac keeps it under `~/.config/orbit/uploads` for a week → its
  /// path there, which a chat takes as an attachment when it is pasted (Claude Code and Codex: `[Image #1]`).
  public func upload(name: String, data: Data, mime: String) async throws -> String {
    let r = try await relay.request("POST", "/api/uploads?name=\(Self.escape(name))", body: data, contentType: mime)
    guard (200..<300).contains(r.status) else { throw APIError(status: r.status, code: nil, message: String(data: r.body, encoding: .utf8)) }
    struct Saved: Decodable { let path: String }
    return try JSONDecoder().decode(Saved.self, from: r.body).path
  }

  /// Which of the texts found in a chat's messages are files or folders on the Mac (`POST /api/agents/:id/paths`):
  /// relative ones from the chat's folder, then its project's and its Space's; a bare name also in `bases`, the
  /// folders named in the same message.
  public func filePaths(_ agentId: String, paths: [String], bases: [String]) async throws -> [FileLink] {
    struct Out: Decodable { let links: [FileLink] }
    let path = "/api/agents/\(Self.escape(local(agentId)))/paths"
    return try JSONDecoder().decode(Out.self, from: try await call("POST", path, json: ["paths": paths, "bases": bases])).links
  }

  /// A file from a chat's link, read-only (`GET /api/files`, inside a Space's folders only): its type and bytes.
  /// The Mac's refusals (outside_space, not_found, too_large) come back as `APIError` with its message.
  public func chatFile(_ path: String) async throws -> (type: String, data: Data) {
    let r = try await relay.request("GET", "/api/files?path=\(Self.escape(path))")
    guard (200..<300).contains(r.status) else { throw APIError.decode(status: r.status, body: r.body) }
    return (r.contentType, r.body)
  }

  /// The chat's terminal (`/ws/term`): its screen comes as bytes (`onData`), keys go as text, and
  /// `{"type":"resize","cols":…,"rows":…}` fits it. A chat that isn't running is resumed on the Mac first.
  public func terminal(_ agentId: String, cols: Int, rows: Int) -> RelaySocket {
    relay.socket("/ws/term?agent=\(Self.escape(local(agentId)))&cols=\(cols)&rows=\(rows)")
  }

  /// What "/" offers in this chat: the agent's own commands, the account's and project's custom commands and skills.
  public func commands(_ agentId: String) async throws -> [SlashCommand] {
    try await get("/api/agents/\(Self.escape(local(agentId)))/commands", as: CommandsPage.self).commands
  }

  static func escape(_ s: String) -> String {
    s.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-_.~"))) ?? s
  }
}
