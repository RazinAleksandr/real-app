// The Mac's API (SPEC.md) as the phone uses it: chats, Spaces, a chat's messages, typing into a chat.
import Foundation

public struct Agent: Decodable, Identifiable, Sendable, Hashable {
  public let id: String
  public let short: String?
  public let name: String?
  public let spaceId: String?
  public let projectId: String?
  public let agentKind: String?
  /// working · needs_input · idle · failed · live_elsewhere · dormant
  public let status: String
  public let attachable: Bool?
  public let lastActive: Double?
  public let lastPrompt: String?
  public let pinned: Bool?
  public let archived: Bool?

  public var title: String { name?.isEmpty == false ? name! : (short ?? String(id.prefix(8))) }
  public var lastActiveDate: Date? { lastActive.map { Date(timeIntervalSince1970: $0 / 1000) } }
  public var isCodex: Bool { agentKind == "codex" }
}

public struct Project: Decodable, Identifiable, Sendable, Hashable {
  public let id: String
  public let title: String
}

public struct Space: Decodable, Identifiable, Sendable, Hashable {
  public let id: String
  public let title: String
  public let projects: [Project]?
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
}

public struct APIError: Error, LocalizedError, Sendable {
  public let status: Int
  public let code: String?
  public let message: String?
  public var errorDescription: String? { message ?? code ?? "The Mac answered \(status)" }
}

/// Typed calls over a relay session.
@MainActor
public struct RealAPI {
  public let relay: RelayClient

  public init(relay: RelayClient) { self.relay = relay }

  private struct ErrorBody: Decodable {
    let error: String?
    let message: String?
  }

  @discardableResult
  public func call(_ method: String, _ path: String, json: [String: Any]? = nil) async throws -> Data {
    let body = try json.map { try JSONSerialization.data(withJSONObject: $0) }
    let r = try await relay.request(method, path, body: body)
    guard (200..<300).contains(r.status) else {
      let e = try? JSONDecoder().decode(ErrorBody.self, from: r.body)
      throw APIError(status: r.status, code: e?.error, message: e?.message)
    }
    return r.body
  }

  public func get<T: Decodable>(_ path: String, as: T.Type = T.self) async throws -> T {
    try JSONDecoder().decode(T.self, from: try await call("GET", path))
  }

  public func agents() async throws -> [Agent] { try await get("/api/agents") }
  public func spaces() async throws -> [Space] { try await get("/api/spaces") }

  public func messages(_ agentId: String, after cursor: String? = nil, before: String? = nil, limit: Int = 60) async throws
    -> MessagesPage
  {
    var q = [URLQueryItem(name: "limit", value: String(limit))]
    if let cursor { q.append(URLQueryItem(name: "after", value: cursor)) }
    if let before { q.append(URLQueryItem(name: "before", value: before)) }
    var c = URLComponents()
    c.path = "/api/agents/\(Self.escape(agentId))/messages"
    c.queryItems = q
    return try await get(c.string!)
  }

  /// Types into the chat; `submit` adds Enter. Raw keys (an option pick: "↓ × n, Enter") go with submit false.
  public func send(_ agentId: String, text: String, submit: Bool = true) async throws {
    try await call("POST", "/api/agents/\(Self.escape(agentId))/send", json: ["text": text, "submit": submit])
  }

  static func escape(_ s: String) -> String {
    s.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-_.~"))) ?? s
  }
}
