// How the phone orders and groups chats (SPEC.md "Phone navigation"): the same rules as the web phone page, so a
// chat is in the same place on both. Plain functions over the Mac's chat list, checked by realkit-check.
import Foundation

/// Where a chat stands for the lists: waiting for you, working, alive and free, or asleep.
public enum ChatState: Sendable, Equatable {
  case needs, working, open, asleep
}

extension Agent {
  /// failed and live_elsewhere still have a process, so they are open; an idle chat nobody can attach to sleeps.
  public var state: ChatState {
    switch status {
    case "needs_input": .needs
    case "working": .working
    case "failed", "live_elsewhere": .open
    case "idle": attachable == false ? .asleep : .open
    default: .asleep
    }
  }
}

public enum ChatOrder {
  /// Chats asleep for longer than this hide behind "Show N older" in their project.
  public static let olderAfter: Double = 2 * 86_400_000
  /// A project whose chats are all old still shows its newest few.
  public static let keepNewest = 3

  /// Home: every chat that is not archived, by state. Needs you: the longest waiting first, so the order holds still;
  /// Working and Open: the newest first; Recent: the newest asleep ones.
  public struct Home: Sendable {
    public var needs: [Agent] = []
    public var working: [Agent] = []
    public var open: [Agent] = []
    public var recent: [Agent] = []
  }

  public static func home(_ chats: [Agent], recent: Int = 5) -> Home {
    var h = Home()
    let live = chats.filter { $0.archived != true }
    h.needs = live.filter { $0.state == .needs }.sorted { ($0.lastActive ?? 0, $0.id) < ($1.lastActive ?? 0, $1.id) }
    h.working = newestFirst(live.filter { $0.state == .working })
    h.open = newestFirst(live.filter { $0.state == .open })
    h.recent = Array(newestFirst(live.filter { $0.state == .asleep }).prefix(recent))
    return h
  }

  public static func newestFirst(_ chats: [Agent]) -> [Agent] {
    chats.sorted { ($0.lastActive ?? 0, $1.id) > ($1.lastActive ?? 0, $0.id) }
  }

  /// Spaces on the home: "Other" only when it has chats, archived ones too (its Archived row is the way to them).
  public static func visibleSpaces(_ spaces: [Space], chats: [Agent]) -> [Space] {
    spaces.filter { sp in !sp.isOther || chats.contains { $0.spaceId == sp.id } }
  }

  /// A Space's archived chats, for its Archived row: the newest first, as on the web phone page. A Mac that does not
  /// say `archived` has none.
  public static func archived(_ chats: [Agent], in spaceId: String) -> [Agent] {
    newestFirst(chats.filter { $0.spaceId == spaceId && $0.archived == true })
  }

  /// A project's chats: the pinned ones first in the order they were pinned (pins from before pinnedAt by name),
  /// then by last activity. Asleep chats older than two days go to `older`, unless that leaves nothing to show.
  /// `limit`: a busy project shows about that many; more of them are shown only when they are pinned, need you or work.
  public static func project(_ chats: [Agent], now: Double, limit: Int = .max) -> (shown: [Agent], older: [Agent]) {
    let pinned = chats.filter { $0.pinned == true }.sorted { a, b in
      switch (a.pinnedAt, b.pinnedAt) {
      case (nil, nil): a.title.localizedStandardCompare(b.title) == .orderedAscending
      case (nil, _): true
      case (_, nil): false
      case (let x?, let y?): x < y
      }
    }
    let rest = newestFirst(chats.filter { $0.pinned != true })
    let isOld = { (a: Agent) in a.state == .asleep && (a.lastActive ?? 0) < now - olderAfter }
    var shown = rest.filter { !isOld($0) }
    var older = rest.filter(isOld)
    if pinned.isEmpty && shown.isEmpty {
      shown = Array(older.prefix(keepNewest))
      older = Array(older.dropFirst(keepNewest))
    }
    // one or two left over are shown: a row that hides them takes as much room
    if pinned.count + shown.count - 2 > limit {
      var room = max(0, limit - pinned.count - shown.filter { $0.state == .needs || $0.state == .working }.count)
      var kept: [Agent] = []
      var rest: [Agent] = []
      for a in shown {
        if a.state == .needs || a.state == .working {
          kept.append(a)
        } else if room > 0 {
          room -= 1
          kept.append(a)
        } else {
          rest.append(a)
        }
      }
      (shown, older) = (kept, rest + older)
    }
    return (pinned + shown, older)
  }

  /// Projects by name, the same everywhere; nil (General) last.
  public static func projects(_ ids: [String?], title: (String) -> String) -> [String?] {
    let named = ids.compactMap { $0 }.sorted { title($0).localizedStandardCompare(title($1)) == .orderedAscending }
    return named + (ids.contains(nil) ? [nil] : [])
  }

  /// How a Space lists its projects (the ↑↓ menu by Projects; each device remembers its choice).
  public enum ProjectSort: String, CaseIterable, Sendable {
    /// The project with the newest chat first: where things happen. The phone's default.
    case recent
    /// A–Z: a project keeps its place. The Mac sidebar's default.
    case name
    /// The most chats first.
    case chats

    public static let phoneDefault = ProjectSort.recent

    public var label: String {
      switch self {
      case .recent: "Recent activity"
      case .name: "Name"
      case .chats: "Chats"
      }
    }
  }

  /// A Space's projects: the ones with chats in the chosen order (ties by name), then the Space's projects without
  /// chats by name, General (nil) last. The same rules as web lib.js sortProjects.
  public static func spaceProjects(_ known: [String], chats: [Agent], sort: ProjectSort, title: @escaping (String) -> String) -> [String?] {
    let byTitle = { (x: String, y: String) in title(x).localizedStandardCompare(title(y)) == .orderedAscending }
    let groups = Dictionary(grouping: chats.filter { $0.projectId != nil }) { $0.projectId! }
    let newest = groups.mapValues { $0.map { $0.lastActive ?? 0 }.max() ?? 0 }
    let full = groups.keys.sorted { x, y in
      switch sort {
      case .name: return byTitle(x, y)
      case .recent: return newest[x]! != newest[y]! ? newest[x]! > newest[y]! : byTitle(x, y)
      case .chats: return groups[x]!.count != groups[y]!.count ? groups[x]!.count > groups[y]!.count : byTitle(x, y)
      }
    }
    var seen = Set(full)
    let empty = known.filter { seen.insert($0).inserted }
    return full + empty.sorted(by: byTitle) + (chats.contains { $0.projectId == nil } ? [nil] : [])
  }

  /// A Space's projects on the phone without a chat for longer than this go to its Older section.
  public static let quietAfter: Double = 14 * 86_400_000

  /// The rows of a Space on the phone, from `spaceProjects`: the projects that moved in the last two weeks, in their
  /// order (Active); then the quiet ones (older chats only, or none yet: Older); and whether General has chats. When
  /// nothing moved lately, the newest few stay out (`keepNewest`) and `quiet` is set, so the section says Recent, not
  /// Active. `keep`: projects made on this screen, which stay out though they have no chats yet.
  public static func spaceRows(_ projects: [String?], chats: [Agent], now: Double, keep: Set<String> = []) -> (shown: [String], older: [String], general: Bool, quiet: Bool) {
    var newest: [String: Double] = [:]
    for a in chats { if let p = a.projectId { newest[p] = max(newest[p] ?? 0, a.lastActive ?? 0) } }
    let ids = projects.compactMap { $0 }
    var shown = ids.filter { keep.contains($0) || (newest[$0].map { now - $0 <= quietAfter } ?? false) }
    var quiet = false
    if !shown.contains(where: { newest[$0] != nil }) {
      let recent = ids.filter { newest[$0] != nil }.sorted { newest[$0]! > newest[$1]! }.prefix(keepNewest)
      shown = ids.filter { shown.contains($0) || recent.contains($0) }
      quiet = !recent.isEmpty
    }
    let out = Set(shown)
    return (shown, ids.filter { !out.contains($0) }, projects.contains(nil), quiet)
  }

  /// A project is folded when its header was tapped shut; one without chats starts folded (the sidebar's default)
  /// until it is opened, as a new project is.
  public static func folded(_ key: String, empty: Bool, collapsed: Set<String>, opened: Set<String>) -> Bool {
    collapsed.contains(key) || (empty && !opened.contains(key))
  }

  /// "northwind atlas pass": every word in the chat's Space, project or name; failing that, in its prompt or reply.
  /// 2 = a name match, 1 = a text match, 0 = none.
  public static func match(_ query: String, names: [String], text: [String]) -> Int {
    let words = query.lowercased().split(whereSeparator: \.isWhitespace).map(String.init)
    guard !words.isEmpty else { return 0 }
    let n = names.joined(separator: " ").lowercased()
    if words.allSatisfy({ n.contains($0) }) { return 2 }
    let all = n + " " + text.joined(separator: " ").lowercased()
    return words.allSatisfy({ all.contains($0) }) ? 1 : 0
  }
}

/// AJournal's home (SPEC.md "iPhone app AJournal"): where a Space's notes are, and its Insights.
public enum JournalHome {
  /// The places of a Space's notes: its projects in `order` (the Spaces tab's, taken when AJournal opens, so nothing
  /// moves while you look), then projects that order does not have, by name; General (nil) last.
  public static func places(_ notes: [Note], order: [String], title: (String) -> String) -> [String?] {
    let used = Set(notes.compactMap(\.projectId))
    let known = order.filter(used.contains)
    let rest = used.subtracting(known).sorted { title($0).localizedStandardCompare(title($1)) == .orderedAscending }
    return known + rest + (notes.contains { $0.projectId == nil } ? [nil] : [])
  }

  public struct Insights: Equatable, Sendable {
    /// Weeks in a row (Monday first) with a note, up to this week, or to last week while this one has none yet.
    public var weeks = 0
    /// This year's notes, and the days they were written on.
    public var notes = 0
    public var days = 0

    public init(weeks: Int = 0, notes: Int = 0, days: Int = 0) { (self.weeks, self.notes, self.days) = (weeks, notes, days) }
  }

  public static func insights(_ dates: [Date], now: Date = .now, timeZone: TimeZone = .current) -> Insights {
    var cal = Calendar(identifier: .gregorian)
    cal.timeZone = timeZone
    cal.firstWeekday = 2
    let week = { (d: Date) in cal.dateInterval(of: .weekOfYear, for: d)?.start ?? d }
    let before = { (w: Date) in week(cal.date(byAdding: .day, value: -3, to: w) ?? w) }
    let weeks = Set(dates.map(week))
    var out = Insights()
    var w = week(now)
    if !weeks.contains(w) { w = before(w) }
    while weeks.contains(w) { (out.weeks, w) = (out.weeks + 1, before(w)) }
    let year = dates.filter { cal.isDate($0, equalTo: now, toGranularity: .year) }
    (out.notes, out.days) = (year.count, Set(year.map { cal.startOfDay(for: $0) }).count)
    return out
  }
}

/// New Space from the phone (SPEC.md "Phone navigation"): the folder it suggests while you type the name, and the
/// folders of chats outside every Space (web lib.js suggestSpaceFolders). Paths are in the "~/…" form the Mac takes.
public enum NewSpace {
  public struct Suggestion: Sendable, Equatable {
    public let path: String
    public let title: String
    public let chats: Int
    public let projects: Int

    public init(path: String, title: String, chats: Int, projects: Int) {
      (self.path, self.title, self.chats, self.projects) = (path, title, chats, projects)
    }
  }

  /// "Side Project!" → "side-project", as the Mac makes a Space's id (server/lib/spaces.js slug).
  public static func slug(_ text: String) -> String {
    let folded = text.decomposedStringWithCompatibilityMapping.lowercased()
    var out = ""
    for ch in folded.unicodeScalars {
      if ("a"..."z").contains(ch) || ("0"..."9").contains(ch) { out.unicodeScalars.append(ch) } else if !out.hasSuffix("-") { out += "-" }
    }
    let trimmed = out.trimmingCharacters(in: CharacterSet(charactersIn: "-"))
    return String(trimmed.prefix(32)).trimmingCharacters(in: CharacterSet(charactersIn: "-"))
  }

  /// "/Users/dev/work/acme" → "~/work/acme".
  public static func tilde(_ path: String) -> String {
    var p = path
    while p.count > 1 && p.hasSuffix("/") { p.removeLast() }
    if let r = p.range(of: #"^/(Users|home)/[^/]+"#, options: .regularExpression), !p.hasPrefix("/Users/Shared") {
      return "~" + p[r.upperBound...]
    }
    return p
  }

  private static func parent(_ p: String) -> String {
    guard let i = p.lastIndex(of: "/") else { return p }
    return i == p.startIndex ? "/" : String(p[..<i])
  }

  /// The folder a new Space named `name` gets: in the folder most Spaces sit in (on a tie the first by name), else
  /// ~/work. Empty while the name gives no folder name.
  public static func folder(for name: String, roots: [String]) -> String {
    let s = slug(name)
    guard !s.isEmpty else { return "" }
    let parents = roots.map { parent(tilde($0)) }
    let counts = Dictionary(parents.map { ($0, 1) }, uniquingKeysWith: +)
    let best = counts.sorted { ($0.value, $1.key) > ($1.value, $0.key) }.first?.key ?? "~/work"
    return (best == "/" ? "" : best) + "/" + s
  }

  /// "acme" → "Acme", "side-project" → "Side project" (web lib.js folderTitle).
  public static func title(_ path: String) -> String {
    let base = path.split(separator: "/").last.map(String.init) ?? ""
    let words = base.replacingOccurrences(of: #"[-_.]+"#, with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
    return words.prefix(1).uppercased() + words.dropFirst()
  }

  /// Where chats outside every Space ran, one level up from each (~/work/acme/api → ~/work/acme), never the home
  /// folder or a system one; a folder inside another with as many chats goes into it. Most chats first.
  public static func suggestions(_ agents: [Agent], roots: [String], limit: Int = 4) -> [Suggestion] {
    let isHome = { (p: String) in p == "~" || p == "/" || p == "/Users/Shared" || p.range(of: #"^/(Users|home)(/[^/]+)?$"#, options: .regularExpression) != nil }
    let temp = { (p: String) in
      p.range(of: #"^/(tmp|private|var|Volumes|System|Library|opt)(/|$)"#, options: .regularExpression) != nil
        || p.range(of: #"/(node_modules|\.git|\.claude|\.codex|\.config)(/|$)"#, options: .regularExpression) != nil
    }
    let taken = Set(roots.map(tilde))
    var found: [String: (chats: Int, projects: Set<String>)] = [:]
    for a in agents where a.spaceId == "other" && a.archived != true {
      guard let raw = a.cwd else { continue }
      let cwd = tilde(raw)
      if isHome(cwd) || temp(cwd) { continue }
      let up = parent(cwd)
      let root = isHome(up) ? cwd : up
      if taken.contains(root) { continue }
      var f = found[root] ?? (0, [])
      f.chats += 1
      if root != cwd { f.projects.insert(String(cwd.dropFirst(root.count + 1).split(separator: "/").first ?? "")) }
      found[root] = f
    }
    var merged = Set<String>()
    let deepest = found.keys.sorted { $0.count > $1.count }
    for p in deepest {
      guard let into = deepest.first(where: { g in g != p && !merged.contains(g) && p.hasPrefix(g + "/") && found[g]!.chats >= found[p]!.chats }) else { continue }
      merged.insert(p)
      found[into]!.chats += found[p]!.chats
      found[into]!.projects.insert(String(p.dropFirst(into.count + 1).split(separator: "/").first ?? ""))
    }
    return found.filter { !merged.contains($0.key) }
      .sorted { ($0.value.chats, $1.key) > ($1.value.chats, $0.key) }
      .prefix(limit)
      .map { Suggestion(path: $0.key, title: title($0.key), chats: $0.value.chats, projects: $0.value.projects.count) }
  }
}
