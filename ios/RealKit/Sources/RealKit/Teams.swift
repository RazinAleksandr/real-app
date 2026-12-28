// Who leads whom on the Map: a lead chat and its helpers, and where each piece of work stands. The same rules and words
// as the web's map/team.js, so a chat stands in the same group on the Mac and on the phone. Pure functions.
import Foundation

/// The messages of one chat to another (`delegates` of GET /api/graph): the first and the last one's time (ms), when
/// the Mac knows them.
public struct TeamLink: Sendable, Equatable {
  public let source, target: String
  public var since, at: Double?
  public init(source: String, target: String, since: Double? = nil, at: Double? = nil) {
    (self.source, self.target, self.since, self.at) = (source, target, since, at)
  }
}

public enum TeamLinks {
  private struct Graph: Decodable {
    struct Edge: Decodable {
      let source, target, type: String
      let since, at: Double?
      /// The Mac sends `at` (null when it is not known); one from before teams has no such field.
      let timed: Bool
      enum Keys: String, CodingKey { case source, target, type, since, at }
      init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        source = try c.decode(String.self, forKey: .source)
        target = try c.decode(String.self, forKey: .target)
        type = try c.decode(String.self, forKey: .type)
        since = try c.decodeIfPresent(Double.self, forKey: .since)
        at = try c.decodeIfPresent(Double.self, forKey: .at)
        timed = c.contains(.at)
      }
    }
    let edges: [Edge]
  }

  /// The links in a Mac's answer to GET /api/graph; nil from a Mac that does not know their times (or no graph).
  public static func decode(_ data: Data) -> [TeamLink]? {
    guard let edges = try? JSONDecoder().decode(Graph.self, from: data).edges.filter({ $0.type == "delegates" }),
      edges.allSatisfy(\.timed)
    else { return nil }
    return edges.map { TeamLink(source: $0.source, target: $0.target, since: $0.since, at: $0.at) }
  }

  /// The links after one more message (a `talk` event).
  public static func after(_ links: [TeamLink], source: String, target: String, at: Double) -> [TeamLink] {
    guard let i = links.firstIndex(where: { $0.source == source && $0.target == target }) else {
      return links + [TeamLink(source: source, target: target, since: at, at: at)]
    }
    var out = links
    out[i].at = at
    return out
  }

  /// Every machine's links with the phone's ids. A pair a hub also passes on is one: its first and its last time.
  public static func merge(_ lists: [(suffix: String?, links: [TeamLink]?)]) -> [TeamLink] {
    var out: [TeamLink] = []
    var place: [String: Int] = [:]
    for (suffix, links) in lists {
      for l in links ?? [] {
        let (s, t) = (MachineId.add(l.source, suffix) ?? l.source, MachineId.add(l.target, suffix) ?? l.target)
        if let i = place["\(s)>\(t)"] {
          out[i].since = [out[i].since, l.since].compactMap { $0 }.min()
          out[i].at = [out[i].at, l.at].compactMap { $0 }.max()
        } else {
          place["\(s)>\(t)"] = out.count
          out.append(TeamLink(source: s, target: t, since: l.since, at: l.at))
        }
      }
    }
    return out
  }
}

/// Where a helper's work stands, in the order a team is summed up. `quiet`: asked, not working, and has not written back since.
public enum Work: Int, CaseIterable, Sendable {
  case needs, failed, working, quiet, reported, idle

  public var label: String {
    switch self {
    case .needs: "Needs you"
    case .failed: "Failed"
    case .quiet: "No report"
    case .working: "Working"
    case .reported: "Reported back"
    case .idle: "Idle"
    }
  }

  fileprivate func counted(_ n: Int) -> String {
    switch self {
    case .needs: n > 1 ? "need you" : "needs you"
    case .failed: "failed"
    case .quiet: "no report"
    case .working: "working"
    case .reported: "reported"
    case .idle: "idle"
    }
  }

  fileprivate init(_ a: Agent, asked: Double?, replied: Double?) {
    self =
      switch a.status {
      case "needs_input": .needs
      case "failed": .failed
      case "working": .working
      default: (replied ?? 0) > 0 && replied! >= (asked ?? 0) ? .reported : asked != nil ? .quiet : .idle
      }
  }
}

/// The groups of a team's list, in the order a person needs them: what waits for you, what broke, what runs, what stopped
/// (reported or not) within the last day, and the rest. Only what waits for you or runs stays up whatever its age.
public enum TeamGroup: Int, CaseIterable, Sendable {
  case needs, failed, working, recent, older

  public var label: String {
    switch self {
    case .needs: "Needs you"
    case .failed: "Failed"
    case .working: "Working"
    case .recent: "Recent"
    case .older: "Older"
    }
  }
}

/// Lists that hold still while a person looks at them: an item keeps its place in its group, and one that is new to the
/// group goes where its time puts it. `before`: the last result (group -> ids), nil for a fresh order (the newest first).
public func settle<Item: Identifiable, Group: Hashable>(
  _ items: [Item], group: (Item) -> Group, time: (Item) -> Double, before: [Group: [Item.ID]]?
) -> [Group: [Item]] {
  Dictionary(grouping: items, by: group).reduce(into: [:]) { out, entry in
    let old = Dictionary((before?[entry.key] ?? []).enumerated().map { ($1, $0) }, uniquingKeysWith: { a, _ in a })
    var kept = entry.value.filter { old[$0.id] != nil }.sorted { old[$0.id]! < old[$1.id]! }
    let new = entry.value.filter { old[$0.id] == nil }.enumerated()
      .sorted { (-time($0.element), $0.offset) < (-time($1.element), $1.offset) }.map(\.element)
    for x in new { kept.insert(x, at: kept.firstIndex { time($0) < time(x) } ?? kept.count) }
    out[entry.key] = kept
  }
}

public struct Team: Sendable, Equatable, Identifiable {
  public struct Helper: Sendable, Equatable, Identifiable {
    public let agent: Agent
    public let work: Work
    /// The lead's last message to it, and its last one back (ms).
    public let asked, replied: Double?
    public var id: String { agent.id }

    /// Its last message or activity (ms).
    public var last: Double { max(asked ?? 0, replied ?? 0, agent.lastActive ?? 0) }

    /// Where it stands in the list at this time (ms).
    public func group(now: Double) -> TeamGroup {
      switch work {
      case .needs: .needs
      case .working: .working
      default: now - last > 24 * 3_600_000 ? .older : work == .failed ? .failed : .recent
      }
    }

    /// "waits 7m", "for 34m", "silent 2h", "18m ago". `age`: how the phone writes a time's age ("now" under a minute).
    public func when(_ age: (Double) -> String) -> String {
      func worded(_ word: String, _ ms: Double?) -> String {
        guard let ms, case let t = age(ms), t != "now", !t.isEmpty else { return word }
        return "\(word) \(t)"
      }
      switch work {
      case .needs: return worded("waits", agent.lastActive)
      case .quiet: return worded("silent", agent.lastActive)
      case .working:
        guard let asked, case let t = age(asked), t != "now" else { return "working" }
        return "for \(t)"
      case .failed, .reported, .idle:
        let ms = work == .reported ? replied ?? 0 : last
        guard ms > 0 else { return "" }
        let t = age(ms)
        return t == "now" ? "just now" : "\(t) ago"
      }
    }

    /// Its question or report, else what it was asked to do.
    public var says: String? {
      if [.needs, .reported, .quiet].contains(work), let r = agent.lastReply, !r.isEmpty { return r }
      return agent.lastPrompt
    }
  }

  public let lead: Agent
  /// The newest first; `TeamGroup` and `settle` make the list of them.
  public let helpers: [Helper]
  public var id: String { lead.id }
  /// The lead and its helpers.
  public var ids: Set<String> { Set([lead.id] + helpers.map(\.id)) }

  /// Someone in it waits for you or works: it stands before the others.
  public var isActive: Bool {
    ["needs_input", "working"].contains(lead.status) || helpers.contains { $0.work == .needs || $0.work == .working }
  }
  /// The last activity in it (ms).
  public var last: Double { max(lead.lastActive ?? 0, helpers.map(\.last).max() ?? 0) }

  /// "2 need you · 3 working · 6 reported"
  public var summary: String {
    Work.allCases.compactMap { w in
      let n = helpers.count { $0.work == w }
      return n == 0 ? nil : "\(n) \(w.counted(n))".replacingOccurrences(of: " ", with: "\u{a0}")
    }.joined(separator: " · ")
  }

  /// Every team among these chats (archived ones are in none), in the order the chats and links come.
  public static func all(_ agents: [Agent], _ links: [TeamLink]) -> [Team] {
    guard !links.isEmpty else { return [] }
    let byId = Dictionary(agents.filter { $0.archived != true }.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    let link = Dictionary(links.map { ("\($0.source)>\($0.target)", $0) }, uniquingKeysWith: { a, _ in a })
    let wroteTo = Dictionary(links.map { ($0.source, 1) }, uniquingKeysWith: +)
    var order: [String] = []
    var helpers: [String: [String]] = [:]
    var paired: Set<String> = []
    func pair(_ lead: String, _ helper: String) {
      guard lead != helper, byId[lead] != nil, byId[helper] != nil, !paired.contains("\(lead)>\(helper)"), !paired.contains("\(helper)>\(lead)")
      else { return }
      paired.insert("\(lead)>\(helper)")
      if helpers[lead] == nil { order.append(lead) }
      helpers[lead, default: []].append(helper)
    }
    // a parent counts only with the Mac's link for it: a Mac from before teams sends none we can read
    for a in agents { if let p = a.parent, link["\(p)>\(a.id)"] != nil { pair(p, a.id) } }
    for l in links {
      guard let back = link["\(l.target)>\(l.source)"] else {
        pair(l.source, l.target)
        continue
      }
      // both wrote: the lead wrote first; not known (an older record) = the one that writes to more chats
      let leads = if let s = l.since, let t = back.since { s <= t } else { wroteTo[l.source, default: 0] >= wroteTo[l.target, default: 0] }
      if leads { pair(l.source, l.target) } else { pair(l.target, l.source) }
    }
    return order.map { lead in
      let list = helpers[lead]!.map { id -> Helper in
        let (asked, replied) = (link["\(lead)>\(id)"]?.at, link["\(id)>\(lead)"]?.at)
        return Helper(agent: byId[id]!, work: Work(byId[id]!, asked: asked, replied: replied), asked: asked, replied: replied)
      }
      return Team(lead: byId[lead]!, helpers: list.sorted { (-$0.last, $0.id) < (-$1.last, $1.id) })
    }
  }

  /// The team a chat belongs to: its own when it leads one, else its largest lead's.
  public static func of(_ id: String?, in teams: [Team]) -> Team? {
    guard let id else { return nil }
    return teams.first { $0.id == id }
      ?? teams.filter { t in t.helpers.contains { $0.id == id } }.max { $0.helpers.count < $1.helpers.count }
  }
}
