import RealKit
import SwiftUI

/// One chat's transcript, as the web chat (web/src/components/Chat.jsx): the newest page first, then
/// `after=<cursor>` every 1.5 s while the chat is on screen (0.7 s while it works); older pages on request.
@MainActor
@Observable
final class ChatModel {
  struct Pending: Identifiable {
    let id = UUID()
    let text: String
    let at = Date()
  }

  enum Item: Identifiable {
    case message(ChatMessage)
    case steps([ChatMessage])
    case question(ChatMessage, answered: Bool)

    var id: String {
      switch self {
      case .message(let m), .question(let m, _): m.id
      case .steps(let list): "steps:\(list[0].id)"
      }
    }
    var ts: Double? {
      switch self {
      case .message(let m), .question(let m, _): m.ts
      case .steps(let list): list[0].ts
      }
    }
  }

  let agentId: String
  /// A fixture chat of the demo: messages stay on this iPhone.
  private(set) var demo = false
  private(set) var messages: [ChatMessage] = []
  private(set) var hasMore = false
  private(set) var loaded = false
  /// attach · resume · vscode, or nil: read-only (see `reason`)
  private(set) var sendVia: String?
  private(set) var reason: String?
  private(set) var pending: [Pending] = []
  private(set) var chosen: [String: Int] = [:]
  /// What the chat does now while it works ("Running npm test"), from the Mac.
  private(set) var live: String?
  /// The agent's newest message, when it arrived alone while the chat was on screen: it comes out once (`ChatText`).
  private(set) var fresh: Set<String> = []
  var error: String?
  /// The last send was refused because the chat isn't running and its agent hasn't trusted the folder yet: the view
  /// asks Trust and Start, then sends again.
  var untrusted: APIError?
  /// The chat works: poll faster, so its steps and replies show soon after the transcript has them.
  @ObservationIgnored var fast = false
  /// The transcript is on screen (Chat): poll every 1.5 s. Behind the terminal it only keeps `sendVia` fresh.
  @ObservationIgnored var watching = true
  @ObservationIgnored private var cursor: String?
  @ObservationIgnored private var loadingOlder = false

  init(agentId: String) { self.agentId = agentId }

  var items: [Item] {
    let lastUser = messages.lastIndex { $0.role == "user" } ?? -1
    var out: [Item] = []
    var run: [ChatMessage] = []
    func flush() {
      if !run.isEmpty { out.append(.steps(run)) }
      run = []
    }
    for (i, m) in messages.enumerated() {
      switch m.role {
      case "tool":
        run.append(m)
      case "question":
        flush()
        out.append(.question(m, answered: m.question?.answer != nil || i < lastUser))
      default:
        flush()
        if m.text?.isEmpty == false { out.append(.message(m)) }
      }
    }
    flush()
    return out
  }

  var canSend: Bool { loaded && sendVia != nil }
  /// Raw keys reach only a live session (background, or a VS Code terminal).
  var keysAllowed: Bool { sendVia == "attach" || sendVia == "vscode" }

  func run(_ app: AppModel) async {
    if app.isDemo {
      (messages, sendVia, loaded, demo) = (Fixtures.messages(agentId), "attach", true, true)
      return
    }
    while !Task.isCancelled {
      if app.isReady(for: agentId), let api = app.api(for: agentId) { await poll(api) }
      // 8 s while hidden, but back to 1.5 s the moment the transcript shows again
      let since = Date()
      while !Task.isCancelled, Date().timeIntervalSince(since) < (!loaded ? 0.4 : watching ? (fast ? 0.7 : 1.5) : 8) {
        try? await Task.sleep(for: .milliseconds(250))
      }
    }
  }

  private func poll(_ api: RealAPI) async {
    do {
      let page = try await api.messages(agentId, after: loaded ? cursor : nil)
      if !loaded || page.reset == true {
        messages = page.messages
        hasMore = page.hasMore ?? false
      } else if !page.messages.isEmpty {
        var index = Dictionary(uniqueKeysWithValues: messages.enumerated().map { ($1.id, $0) })
        var arrived: [ChatText.Arrival] = []
        for m in page.messages {
          if let i = index[m.id] {
            messages[i] = m
          } else {
            index[m.id] = messages.count
            messages.append(m)
            arrived.append(.init(id: m.id, revealable: m.role == "assistant" && m.text?.isEmpty == false))
          }
        }
        // anything new: what was still coming out shows whole, as the newest one takes over
        if !arrived.isEmpty { fresh = [] }
        if watching, let id = ChatText.toReveal(arrived) { fresh = [id] }
      }
      cursor = page.cursor ?? cursor
      sendVia = page.sendVia
      reason = page.reason
      live = page.live?.detail
      loaded = true
      let recent = messages.suffix(12).filter { $0.role == "user" }.compactMap { $0.text?.trimmingCharacters(in: .whitespacesAndNewlines) }
      pending.removeAll { p in
        Date().timeIntervalSince(p.at) > 20 || recent.contains(p.text.trimmingCharacters(in: .whitespacesAndNewlines))
      }
    } catch {
      if !loaded { self.error = error.localizedDescription }
    }
  }

  /// A message has come out: from now on it shows whole.
  func revealed(_ id: String) { fresh.remove(id) }

  func loadOlder(_ api: RealAPI?) async {
    guard let api, hasMore, !loadingOlder, let first = messages.first else { return }
    loadingOlder = true
    defer { loadingOlder = false }
    guard let page = try? await api.messages(agentId, before: first.id) else { return }
    let known = Set(messages.map(\.id))
    messages.insert(contentsOf: page.messages.filter { !known.contains($0.id) }, at: 0)
    hasMore = page.hasMore ?? false
  }

  /// `files`: photos, files and notes on the Mac (`/api/uploads`, a note's file), each pasted on its own before the
  /// text, as a file dropped on the Mac's terminal, so the chat attaches it (`ChatAttachment.steps`). Codex's input is
  /// pasted by the Mac already; Claude Code's is typed.
  /// `trusted`: sent again after Trust and Start, so a second refusal shows as an error.
  func send(_ text: String, files: [ChatAttachment] = [], codex: Bool = false, trusted: Bool = false, api: RealAPI?) async -> Bool {
    let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
    let shown = ChatAttachment.label(t, files)
    if demo, !shown.isEmpty {
      // as a paired Mac would: the chat works a moment (its live line), then the reply arrives and comes out
      messages.append(.demo("user", shown))
      live = "Thinking"
      Task {
        try? await Task.sleep(for: .seconds(1.2))
        live = "Reading the chat’s folder"
        try? await Task.sleep(for: .seconds(1.2))
        let reply = ChatMessage.demo("assistant", Fixtures.reply)
        fresh = [reply.id]
        messages.append(reply)
        live = nil
      }
      return true
    }
    guard let api, !shown.isEmpty else { return false }
    let p = Pending(text: shown)
    pending.append(p)
    error = nil
    do {
      let (steps, spaced) = ChatAttachment.steps(files, codex: codex)
      for step in steps {
        switch step {
        case .paste(let word): try await api.send(agentId, text: codex ? word : "\u{1B}[200~\(word)\u{1B}[201~", submit: false)
        case .type(let keys): try await api.send(agentId, text: keys, submit: false)
        }
      }
      try await api.send(agentId, text: spaced || codex || t.isEmpty ? t : " " + t, submit: true)
      return true
    } catch let e as APIError where e.isUntrusted && !trusted {
      pending.removeAll { $0.id == p.id }
      untrusted = e
      return false
    } catch {
      pending.removeAll { $0.id == p.id }
      self.error = Self.describe(error)
      return false
    }
  }

  /// An option of a question card: "↓ × n, Enter", as the terminal UI expects.
  func pick(_ question: ChatMessage, option n: Int, api: RealAPI?) async {
    if demo, chosen[question.id] == nil {
      chosen[question.id] = n
      return
    }
    guard let api, chosen[question.id] == nil else { return }
    chosen[question.id] = n
    do {
      try await api.send(agentId, text: String(repeating: "\u{1B}[B", count: n) + "\r", submit: false)
    } catch {
      chosen[question.id] = nil
      self.error = Self.describe(error)
    }
  }

  func key(_ sequence: String, api: RealAPI?) async {
    guard let api else { return }
    do { try await api.send(agentId, text: sequence, submit: false) } catch { self.error = Self.describe(error) }
  }

  static func describe(_ error: Error) -> String {
    if let e = error as? APIError {
      switch e.code {
      case "not_signed_in": return "The Mac’s account for this chat is signed out. Sign in on the Mac."
      default: return e.message ?? e.code ?? "The Mac answered \(e.status)."
      }
    }
    return error.localizedDescription
  }
}
