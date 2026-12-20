// The proactive layer on the phone (SPEC.md "Proactive"; web/src/components/Proactive.jsx): the levels of the Spaces,
// the moments Real found in chats, and the answers to them. The Mac finds, sends and remembers; the phone shows its
// picture and passes the answer on. A Mac with an older Real, or with the layer turned off, has no picture
// (`RealAPI.proactive` → nil), and the app shows nothing of it.
import Foundation

public enum ProactiveLevel: String, CaseIterable, Sendable, Hashable {
  case off, light, medium, high

  public var name: String { rawValue.capitalized }

  /// What the level does, in one sentence (the same words as on the Mac).
  public var text: String {
    switch self {
    case .off: "Real does not look at the chats of this Space."
    case .light: "Only what is stuck (a question you owe, broken work): up to 2 a day, never a notification."
    case .medium: "Also the next step after finished work: up to 4 a day, a notification only when a chat waits for you."
    case .high: "Also ideas for new work and a look every morning: up to 8 a day, notifications for all but ideas."
    }
  }
}

/// Something Real noticed: forgotten or half-done work in a chat, with the message that would move it on.
public struct Moment: Codable, Identifiable, Sendable, Hashable {
  public let id: String
  /// owed · unfinished · next_step · idea
  public let kind: String
  public let spaceId: String
  public let projectId: String?
  /// nil: an idea, until a chat starts from it
  public var agentId: String?
  public let title: String
  public let why: String?
  /// The words in the chat it was found by.
  public let evidence: String?
  public let draft: String?
  /// send · draft · new_chat
  public let action: String?
  /// shown · snoozed · accepted · dismissed · resolved · expired
  public var status: String
  public let createdAt: Double
  public let shownAt: Double?
  public var snoozedUntil: Double?
  public var seenAt: Double?
  public var answeredAt: Double?
  /// sent · draft · new_chat, or done · not_useful · mute
  public var answer: String?
  public var rating: Int?
  public var comment: String?

  public var date: Date { Date(timeIntervalSince1970: (shownAt ?? createdAt) / 1000) }
  public var kindName: String { Self.name(ofKind: kind) }

  public static func name(ofKind kind: String) -> String {
    switch kind {
    case "owed": "Waiting on you"
    case "unfinished": "Left unfinished"
    case "next_step": "Next step"
    case "idea": "Idea"
    default: kind.replacingOccurrences(of: "_", with: " ").capitalized
    }
  }

  /// What Yes does, on its button.
  public var yesLabel: String {
    switch action {
    case "draft": "Yes, type it"
    case "new_chat": "Yes, new chat…"
    default: "Yes, send"
    }
  }
  public var yesHint: String {
    switch action {
    case "draft": "Types the message into the chat for you to finish. Nothing is sent."
    case "new_chat": "Opens New chat with this message. You start it."
    default: "Sends the message to the chat as yours."
    }
  }
  public var draftLabel: String {
    switch action {
    case "draft": "You finish"
    case "new_chat": "First message"
    default: "Message"
    }
  }
  /// Edit first: only where Yes would send.
  public var canEdit: Bool { action == nil || action == "send" }

  /// How it was answered, for the list and the rating line.
  public var answerName: String {
    switch answer {
    case "sent": "Sent"
    case "draft": "Typed in"
    case "new_chat": "New chat"
    case "done": "Already done"
    case "not_useful": "Not useful"
    case "mute": "No more like this"
    default: status == "accepted" ? "Yes" : "No"
    }
  }
}

/// The Mac's whole picture of the layer (`GET /api/proactive`, the `proactive` frame of /ws/events).
public struct Proactive: Codable, Sendable, Equatable {
  public struct Quiet: Codable, Sendable, Hashable {
    public var from, to: Int
    public init(from: Int, to: Int) { (self.from, self.to) = (from, to) }
    /// Whether an hour of the day (0–23) is in them; they may go over midnight.
    public func contains(hour h: Int) -> Bool { from > to ? h >= from || h < to : h >= from && h < to }
  }
  public struct Day: Codable, Sendable, Equatable {
    public var looks: Int
    public var costUsd: Double
    public init(looks: Int, costUsd: Double) { (self.looks, self.costUsd) = (looks, costUsd) }
  }
  public struct Today: Codable, Sendable, Equatable {
    public var spaces: [String: Day]
    public init(spaces: [String: Day]) { self.spaces = spaces }
  }

  /// Space id → level; "space/project" → the project's own level.
  public var spaces: [String: String]
  public var projects: [String: String]?
  /// Space id → kinds the user wants no more of there.
  public var muted: [String: [String]]?
  public var quiet: Quiet?
  public var moments: [Moment]
  public var today: Today?
  /// Spaces the Mac looks at right now.
  public var looking: [String]?

  public init(
    spaces: [String: String], projects: [String: String]? = nil, muted: [String: [String]]? = nil, quiet: Quiet?, moments: [Moment],
    today: Today? = nil, looking: [String]? = nil
  ) {
    (self.spaces, self.projects, self.muted, self.quiet) = (spaces, projects, muted, quiet)
    (self.moments, self.today, self.looking) = (moments, today, looking)
  }

  /// The Mac's answer; nil for one that is not this layer's (the first version had levels and suggestions only).
  public static func picture(_ body: Data) -> Proactive? { try? JSONDecoder().decode(Proactive.self, from: body) }

  public func level(_ spaceId: String) -> ProactiveLevel { spaces[spaceId].flatMap(ProactiveLevel.init) ?? .off }

  /// The projects of a Space with a level of their own, by project id.
  public func ownLevels(_ spaceId: String) -> [(projectId: String, level: ProactiveLevel)] {
    (projects ?? [:]).compactMap { key, value in
      guard key.hasPrefix(spaceId + "/"), let lv = ProactiveLevel(rawValue: value) else { return nil }
      return (String(key.dropFirst(spaceId.count + 1)), lv)
    }
    .sorted { $0.projectId < $1.projectId }
  }

  /// Moments waiting for an answer, the newest first.
  public var waiting: [Moment] { moments.filter { $0.status == "shown" }.sorted { $0.date > $1.date } }
  public var later: [Moment] { moments.filter { $0.status == "snoozed" }.sorted { ($0.snoozedUntil ?? 0) < ($1.snoozedUntil ?? 0) } }
  public var answered: [Moment] {
    moments.filter { $0.status == "accepted" || $0.status == "dismissed" }.sorted { ($0.answeredAt ?? 0) > ($1.answeredAt ?? 0) }
  }

  /// The moment waiting in a chat.
  public func moment(in agentId: String) -> Moment? { waiting.first { $0.agentId == agentId } }

  /// A moment of this chat said Yes to in the last two hours and not rated yet: the chat asks how useful it was.
  public func toRate(in agentId: String, now: Date = .now) -> Moment? {
    answered.first {
      $0.agentId == agentId && $0.status == "accepted" && $0.rating == nil
        && now.timeIntervalSince1970 * 1000 - ($0.answeredAt ?? 0) < 2 * 3_600_000
    }
  }

  // MARK: the orb

  /// off: no Space is on · quiet: nothing waits · looking: the Mac looks now · has: moments wait · paused: quiet hours
  public enum Orb: String, Sendable { case off, quiet, looking, has, paused }

  public func orb(now: Date = .now, calendar: Calendar = .current) -> Orb {
    let on = (Array(spaces.values) + Array((projects ?? [:]).values)).contains { $0 != ProactiveLevel.off.rawValue }
    if !on { return .off }
    if looking?.isEmpty == false { return .looking }
    if !waiting.isEmpty { return .has }
    return quiet?.contains(hour: calendar.component(.hour, from: now)) == true ? .paused : .quiet
  }

  /// The Space the sheet opens on: the home's chosen one if something waits there (or nowhere), else the first where
  /// something waits, else the first.
  public func startSpace(_ ids: [String], chosen: String?) -> String? {
    let busy = ids.first { id in waiting.contains { $0.spaceId == id } }
    if let chosen, ids.contains(chosen), busy == nil || waiting.contains(where: { $0.spaceId == chosen }) { return chosen }
    return busy ?? ids.first
  }
}

/// When a moment comes back: the choices of Later.
public struct LaterChoice: Identifiable, Sendable, Equatable {
  public let title: String
  public let at: Date
  public var id: String { title }

  /// In 1 Hour, This Evening (18:00, offered before 17:00), Tomorrow Morning (when the quiet hours end, else 9:00).
  public static func all(now: Date = .now, quiet: Proactive.Quiet?, calendar: Calendar = .current) -> [LaterChoice] {
    var out = [LaterChoice(title: "In 1 Hour", at: now.addingTimeInterval(3600))]
    if calendar.component(.hour, from: now) < 17, let evening = calendar.date(bySettingHour: 18, minute: 0, second: 0, of: now) {
      out.append(LaterChoice(title: "This Evening", at: evening))
    }
    if let day = calendar.date(byAdding: .day, value: 1, to: now),
      let morning = calendar.date(bySettingHour: quiet?.to ?? 9, minute: 0, second: 0, of: day)
    {
      out.append(LaterChoice(title: "Tomorrow Morning", at: morning))
    }
    return out
  }
}

/// An answer to a moment, as the Mac takes it (`POST /api/proactive/moments/:id/<verb>`).
public enum MomentAnswer: Sendable, Equatable {
  /// `edit`: type the message into the chat instead of sending it.
  case yes(edit: Bool)
  /// An idea's chat has started: its id.
  case started(String)
  case later(Date)
  /// done · not_useful · mute
  case no(String)
  case rate(Int)
  case comment(String)
  case seen

  public var verb: String {
    switch self {
    case .yes, .started: "yes"
    case .later: "later"
    case .no: "no"
    case .rate, .comment: "feedback"
    case .seen: "seen"
    }
  }

  public var body: [String: Any] {
    switch self {
    case .yes(let edit): edit ? ["edit": true] : [:]
    case .started(let id): ["started": id]
    case .later(let at): ["until": (at.timeIntervalSince1970 * 1000).rounded()]
    case .no(let reason): ["reason": reason]
    case .rate(let n): ["rating": n]
    case .comment(let text): ["comment": text]
    case .seen: [:]
    }
  }
}

/// What a Yes leads to: `send` — the Mac has sent the draft; `draft` — the phone types it for the user to finish;
/// `new_chat` — New chat opens with it, and the idea waits until that chat starts.
public struct MomentPlan: Decodable, Sendable {
  public let action: String
  public let agentId: String?
  public let spaceId: String
  public let projectId: String?
  public let draft: String?
  public let name: String?

  public init(action: String, agentId: String?, spaceId: String, projectId: String?, draft: String?, name: String?) {
    (self.action, self.agentId, self.spaceId, self.projectId, self.draft, self.name) = (action, agentId, spaceId, projectId, draft, name)
  }
}

/// A look the user asked for: what it found, or why there was none.
public struct MomentLook: Decodable, Sendable {
  public let skipped: String?
  public let moments: [Moment]?
  public let silentReason: String?

  public var text: String {
    if let skipped {
      if skipped.hasPrefix("budget") { return "The account is past 80% of its 5-hour window. Real looks again when it frees up." }
      switch skipped {
      case "no_signed_in_agent": return "This Space has no signed-in Claude or Codex account."
      case "judge_timeout": return "The model did not answer in time. Try again in a minute."
      default: return "No look this time."
      }
    }
    let n = moments?.count ?? 0
    return n == 0 ? silentReason ?? "Nothing new: everything recent is handled." : n == 1 ? "Found 1 moment." : "Found \(n) moments."
  }
}

extension RealAPI {
  /// The picture; nil when this Mac has no such layer: an older Real (no route, or the first version's answer), or
  /// the layer turned off there (`feature_off`). No connection is an error: what was known stays.
  public func proactive() async throws -> Proactive? {
    do {
      return Proactive.picture(try await call("GET", "/api/proactive"))?.onMachine(suffix)
    } catch let e as APIError where e.status == 404 {
      return nil
    }
  }

  public func setProactiveLevel(_ spaceId: String, _ level: ProactiveLevel) async throws {
    try await call("PUT", "/api/proactive/level", json: ["spaceId": local(spaceId), "level": level.rawValue])
  }

  public func setProactiveQuiet(_ quiet: Proactive.Quiet?) async throws {
    try await call("PUT", "/api/proactive/quiet", json: ["quiet": quiet.map { ["from": $0.from, "to": $0.to] as Any } ?? NSNull()])
  }

  public func unmuteProactive(_ spaceId: String, kind: String) async throws {
    try await call("POST", "/api/proactive/unmute", json: ["spaceId": local(spaceId), "kind": kind])
  }

  public func proactiveLook(_ spaceId: String) async throws -> MomentLook {
    try JSONDecoder().decode(MomentLook.self, from: try await call("POST", "/api/proactive/run", json: ["spaceId": local(spaceId)]))
  }

  /// An answer. A Yes comes back with its plan, the others with the moment as the Mac has it now (Later: the time it
  /// really comes back, past the quiet hours).
  @discardableResult
  public func answerMoment(_ id: String, _ answer: MomentAnswer) async throws -> (plan: MomentPlan?, moment: Moment?) {
    var answer = answer
    if case .started(let chat) = answer { answer = .started(local(chat)) }
    let data = try await call("POST", "/api/proactive/moments/\(Self.escape(id))/\(answer.verb)", json: answer.body)
    if answer.verb == "yes" { return (try JSONDecoder().decode(MomentPlan.self, from: data).onMachine(suffix), nil) }
    return (nil, (try? JSONDecoder().decode(Moment.self, from: data))?.onMachine(suffix))
  }
}
