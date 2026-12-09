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

  /// A project's chats: the pinned ones first in the order they were pinned (pins from before pinnedAt by name),
  /// then by last activity. Asleep chats older than two days go to `older`, unless that leaves nothing to show.
  public static func project(_ chats: [Agent], now: Double) -> (shown: [Agent], older: [Agent]) {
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
    return (pinned + shown, older)
  }

  /// Projects by name, the same everywhere; nil (General) last.
  public static func projects(_ ids: [String?], title: (String) -> String) -> [String?] {
    let named = ids.compactMap { $0 }.sorted { title($0).localizedStandardCompare(title($1)) == .orderedAscending }
    return named + (ids.contains(nil) ? [nil] : [])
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
