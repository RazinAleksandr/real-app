import Foundation
import RealKit

/// The demo's teams on the Map: who gave work to whom, as a Mac answers GET /api/graph.
extension Fixtures {
  private static func ago(_ minutes: Double) -> Double { ((Date().timeIntervalSince1970 - minutes * 60) * 1000).rounded() }

  /// The fixture world's one team: eval-report gave work to two chats (minutes ago; `replied`: it wrote back).
  private static let small: [(lead: String, helper: String, asked: Double, replied: Double?)] = [
    ("a14", "a4", 260, 190), ("a14", "a16", 95, nil),
  ]

  static var links: [TeamLink] {
    var pairs = small
    var timed = true
    #if DEBUG
      switch teamWorld {
      case "none": pairs = []
      case "old": timed = false
      case .some: pairs = team.compactMap { h in h.asked.map { (h.lead, h.name, $0, h.replied) } }
      case nil: break
      }
    #endif
    var edges: [[String: Any]] = []
    func edge(_ from: String, _ to: String, _ minutes: Double) {
      var e: [String: Any] = ["source": from, "target": to, "type": "delegates"]
      if timed { (e["since"], e["at"]) = (ago(minutes), ago(minutes)) }
      edges.append(e)
    }
    for p in pairs {
      edge(p.lead, p.helper, p.asked)
      if let r = p.replied { edge(p.helper, p.lead, r) }
    }
    return (try? JSONSerialization.data(withJSONObject: ["nodes": [], "edges": edges])).flatMap(TeamLinks.decode) ?? []
  }

  #if DEBUG
    /// `-RealTeams fleet | many | none | old`: a lead chat with 12 helpers in three Spaces (one more is archived); 140
    /// chats, a lead with 26 helpers, one of which leads three more, and a lead with old chats only; no teams; a Mac from
    /// before teams.
    static var teamWorld: String? { UserDefaults.standard.string(forKey: "RealTeams") }

    private struct Chat {
      let space: String
      let project: String?
      let name, status: String
      let active: Double
      let task: String
      var asked: Double? = nil
      var replied: Double? = nil
      var reply: String? = nil
      var lead = "release-lead"
      var archived = false
    }

    private static let fleet: [Chat] = [
      Chat(space: "northwind", project: nil, name: "release-lead", status: "working", active: 1, task: "Ship the spring release: split the work, check every result, tell me when it is ready", reply: "Most parts are back and three are running. The migration and the pricing table wait for you."),
      Chat(space: "northwind", project: "atlas", name: "passkeys", status: "idle", active: 18, task: "Add passkey sign-in and its tests", asked: 150, replied: 18, reply: "Passkey sign-in works on both browsers; 14 tests pass."),
      Chat(space: "northwind", project: "atlas", name: "data-migration", status: "needs_input", active: 7, task: "Move the old sessions table to the new schema", asked: 120, reply: "The dry run is clean. Should I keep the old table for a week?"),
      Chat(space: "northwind", project: "atlas", name: "stream-fix", status: "working", active: 1, task: "Stop the stream from dropping its last token", asked: 34, replied: 70),
      Chat(space: "northwind", project: "billing", name: "invoice-totals", status: "idle", active: 52, task: "Fix the rounding in invoice totals", asked: 170, replied: 52, reply: "Totals now match to the cent; added 9 cases."),
      Chat(space: "northwind", project: "billing", name: "pricing-table", status: "needs_input", active: 14, task: "Update the pricing table for the new plans", asked: 75, reply: "Is the yearly discount 15% or 20%?"),
      Chat(space: "northwind", project: "design-system", name: "icon-sweep", status: "working", active: 3, task: "Replace the old icons on the settings pages", asked: 48),
      Chat(space: "northwind", project: "docs", name: "load-test", status: "idle", active: 41, task: "Run the load test at twice the usual traffic", asked: 110, replied: 41, reply: "p95 is 310 ms at double traffic; no errors."),
      Chat(space: "research", project: "evals", name: "help-pages", status: "idle", active: 66, task: "Update the help pages for passkeys", asked: 160, replied: 66, reply: "Six pages updated, two new screenshots."),
      Chat(space: "research", project: "proposals", name: "usage-panel", status: "failed", active: 27, task: "Add a usage panel for the new plans", asked: 90),
      Chat(space: "personal", project: "site", name: "launch-post", status: "working", active: 2, task: "Draft the launch post", asked: 20),
      Chat(space: "personal", project: "dotfiles", name: "release-script", status: "idle", active: 95, task: "Make the release script stop on a dirty tree", asked: 180, replied: 95, reply: "It stops and lists the changed files."),
      Chat(space: "research", project: "evals", name: "glossary", status: "dormant", active: 100, task: "Add the new terms to the glossary", asked: 155, reply: "I started with the first four terms."),
      Chat(space: "northwind", project: "docs", name: "old-changelog", status: "dormant", active: 300, task: "Collect the changelog", asked: 400, replied: 300, reply: "Collected.", archived: true),
      Chat(space: "northwind", project: "atlas", name: "scroll-jump", status: "dormant", active: 300, task: "Reproduce the scroll jump on Safari"),
      Chat(space: "northwind", project: "atlas", name: "tool-schemas", status: "dormant", active: 2880, task: "Validate every tool schema in CI"),
      Chat(space: "northwind", project: "billing", name: "ledger-export", status: "idle", active: 240, task: "Export a month as CSV"),
      Chat(space: "northwind", project: nil, name: "standup-notes", status: "dormant", active: 1500, task: "Collect what changed since yesterday"),
      Chat(space: "research", project: "evals", name: "retrieval-eval", status: "idle", active: 360, task: "Compare the retrieval setups on the held-out questions"),
      Chat(space: "research", project: "proposals", name: "grant-draft", status: "dormant", active: 4320, task: "First draft of the grant proposal"),
      Chat(space: "personal", project: "site", name: "next-post", status: "dormant", active: 1200, task: "Outline my next post"),
      Chat(space: "personal", project: "dotfiles", name: "zsh-startup", status: "dormant", active: 5760, task: "Speed up zsh startup, it takes 900 ms"),
    ]

    private static let places: [(String, String?)] = [
      ("northwind", "atlas"), ("northwind", "billing"), ("northwind", "design-system"), ("northwind", "docs"), ("northwind", nil), ("research", "evals"),
      ("research", "proposals"), ("research", nil), ("personal", "site"), ("personal", "dotfiles"), ("personal", nil),
    ]

    private static let many: [Chat] = {
      var out = fleet
      let more = [
        "search-ranking", "error-pages", "tax-rules", "alert-tuning", "eval-refresh", "dark-contrast", "voice-prompts", "budget-sheet", "chart-colours", "staging-box",
        "window-restore", "sensor-retry", "flaky-evals",
      ]
      for (i, n) in more.enumerated() {
        let (s, p) = places[(i * 3) % places.count]
        let back = 240 + Double(i) * 170
        out.append(Chat(space: s, project: p, name: n, status: i % 5 == 1 ? "idle" : "dormant", active: back, task: "Finish \(n) for the release", asked: 480 + Double(i) * 190, replied: i % 6 == 5 ? nil : back))
      }
      // a helper that leads chats of its own
      out.append(Chat(space: "research", project: "evals", name: "voice-lead", status: "idle", active: 50, task: "Bring the voice demo together", asked: 200, replied: 50, reply: "The mixer is still running."))
      out.append(Chat(space: "research", project: "evals", name: "voice-mixer", status: "working", active: 4, task: "Mix the two microphones into one track", asked: 44, lead: "voice-lead"))
      out.append(Chat(space: "research", project: "proposals", name: "voice-captions", status: "idle", active: 58, task: "Show captions while someone speaks", asked: 140, replied: 58, lead: "voice-lead"))
      out.append(Chat(space: "personal", project: "site", name: "voice-guide", status: "dormant", active: 1560, task: "Write the guide for the voice demo", asked: 1700, replied: 1560, lead: "voice-lead"))
      out.append(Chat(space: "northwind", project: "docs", name: "tidy-lead", status: "dormant", active: 4000, task: "Tidy the old docs"))
      for (i, n) in ["dead-links", "old-shots", "typos", "page-names"].enumerated() {
        out.append(Chat(space: "northwind", project: "docs", name: n, status: "dormant", active: 4100 + Double(i) * 60, task: "Tidy the docs: \(n)", asked: 5000, replied: 4100 + Double(i) * 60, lead: "tidy-lead"))
      }
      let words = ["cache", "flags", "retry", "schema", "metrics", "review", "export", "tests", "perf", "auth", "logs", "deploy"]
      for i in 0..<(140 - out.count + 1) {
        let (s, p) = places[(i * 7) % places.count]
        out.append(Chat(space: s, project: p, name: "\(words[i % 12])-\(words[(i * 5 + 3) % 12])-\(i)", status: "dormant", active: 1500 + Double(i) * 230, task: "Look into \(words[i % 12])"))
      }
      return out
    }()

    private static var team: [(lead: String, name: String, asked: Double?, replied: Double?)] {
      (teamWorld == "many" ? many : fleet).map { ($0.lead, $0.name, $0.asked, $0.replied) }
    }

    /// The chats of `-RealTeams fleet | many`; nil: the fixture world's.
    static var teamChats: [Agent]? { teamChats(later: false) }

    /// `later` (`-RealTeamsLater <seconds>`): pricing-table was active just now and stream-fix stopped.
    static func teamChats(later: Bool) -> [Agent]? {
      guard let world = teamWorld, world == "fleet" || world == "many" else { return nil }
      let list = (world == "many" ? many : fleet).map { c -> [String: Any] in
        var o: [String: Any] = [
          "id": c.name, "name": c.name, "spaceId": c.space, "status": later && c.name == "stream-fix" ? "idle" : c.status, "agentKind": "claude", "attachable": c.status != "dormant",
          "lastActive": ago(later && c.name == "pricing-table" ? 0 : c.active),
          "lastPrompt": c.task, "archived": c.archived,
        ]
        if let p = c.project { o["projectId"] = p }
        if let r = c.reply { o["lastReply"] = r }
        if c.asked != nil { o["parent"] = c.lead }
        return o
      }
      return try! JSONDecoder().decode([Agent].self, from: JSONSerialization.data(withJSONObject: list))
    }
  #endif
}
