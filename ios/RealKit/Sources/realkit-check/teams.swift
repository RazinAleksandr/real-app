// The Map's teams (RealKit Teams.swift): who leads whom and where each piece of work stands, by the web's rules
// (map/team.js); an older Mac; several machines; the lines between the chats (MapRoutes.swift).
import CoreGraphics
import Foundation
import RealKit

private func chat(_ id: String, _ status: String = "idle", parent: String? = nil, active: Double = 100, space: String = "acme", archived: Bool = false, reply: String? = nil) -> Agent {
  var o: [String: Any] = ["id": id, "name": id, "status": status, "spaceId": space, "lastActive": active, "archived": archived, "lastPrompt": "task of \(id)"]
  o["parent"] = parent
  o["lastReply"] = reply
  return try! JSONDecoder().decode(Agent.self, from: JSONSerialization.data(withJSONObject: o))
}
private func link(_ s: String, _ t: String, _ since: Double?, _ at: Double?) -> TeamLink { TeamLink(source: s, target: t, since: since, at: at) }

@MainActor func teamChecks() {
  // the Mac's answer, and an older Mac's
  let graph = #"{"nodes":[],"edges":[{"source":"space:a","target":"l","type":"contains"},{"source":"l","target":"h","type":"delegates","since":5,"at":9},{"source":"l","target":"g","type":"delegates","since":null,"at":null},{"source":"l","target":"b","type":"branches"}]}"#
  let read = TeamLinks.decode(Data(graph.utf8))
  check("team: the Mac's links are read, a time not known too; other edges are not", read == [link("l", "h", 5, 9), link("l", "g", nil, nil)], "\(read?.count ?? -1)")
  let old = #"{"nodes":[],"edges":[{"source":"l","target":"h","type":"delegates"}]}"#
  check("team: an older Mac's links (no times) are none, also with a parent: no mark and no Team there",
    TeamLinks.decode(Data(old.utf8)) == nil && Team.all([chat("l"), chat("h", parent: "l")], TeamLinks.merge([(nil, TeamLinks.decode(Data(old.utf8)))])).isEmpty)
  check("team: an answer that is not a graph changes nothing", TeamLinks.decode(Data("nope".utf8)) == nil)

  // who leads
  let lead = { (agents: [Agent], links: [TeamLink]) in Team.all(agents, links).map { "\($0.id):\($0.helpers.map(\.id).joined(separator: "+"))" }.joined(separator: " ") }
  let two = [chat("a"), chat("b")]
  check("team: no messages, no teams", lead(two, []).isEmpty && lead([], [link("a", "b", 1, 1)]).isEmpty)
  check("team: the chat that made the other leads it, whoever wrote more", lead([chat("a"), chat("b", parent: "a")], [link("b", "a", 1, 9), link("a", "b", nil, nil)]) == "a:b")
  check("team: one side wrote: it leads; both: the one that wrote first", lead(two, [link("a", "b", 1, 1)]) == "a:b"
    && lead(two, [link("a", "b", 5, 9), link("b", "a", 3, 4)]) == "b:a")
  check("team: both wrote, times not known: the one that writes to more chats", lead(two + [chat("c")], [link("a", "b", nil, 5), link("b", "a", nil, 6), link("b", "c", 1, 1)]).contains("b:"))
  check("team: an archived chat is in no team, as lead or helper", lead([chat("a"), chat("b", archived: true), chat("c")], [link("a", "b", 1, 1), link("a", "c", 1, 1)]) == "a:c"
    && lead([chat("a", archived: true), chat("b")], [link("a", "b", 1, 1)]).isEmpty)
  let nested = Team.all([chat("a"), chat("b", parent: "a", space: "x"), chat("c", parent: "b", space: "y")], [link("a", "b", 1, 1), link("b", "c", 1, 1)])
  check("team: a helper that leads its own chats has its own team; helpers of any Space count", nested.map(\.id) == ["a", "b"]
    && Team.of("b", in: nested)?.id == "b" && Team.of("c", in: nested)?.id == "b" && Team.of("a", in: nested)?.ids == ["a", "b"] && Team.of("z", in: nested) == nil && Team.of(nil, in: nested) == nil)

  // where the work stands
  let h = [chat("needs", "needs_input", active: 60, reply: "Which one?"), chat("failed", "failed"), chat("quiet", "dormant", active: 50), chat("busy", "working"), chat("back", active: 95, reply: "Done."), chat("again", "idle", active: 40), chat("made", parent: "l")]
  let links = [link("l", "made", nil, nil)] + ["needs", "failed", "quiet", "busy", "back"].map { link("l", $0, 10, 20) } + [link("back", "l", 90, 90), link("l", "again", 10, 80), link("again", "l", 30, 30)]
  guard let t = Team.all([chat("l", "working")] + h, links).first else { return check("team: where the work stands", false, "no team") }
  check("team: needs you, failed, no report (asked again and silent too), working, reported back, idle", t.helpers.map(\.id) == ["needs", "failed", "again", "quiet", "busy", "back", "made"]
    && t.helpers.map(\.work) == [.needs, .failed, .quiet, .quiet, .working, .reported, .idle], t.helpers.map(\.id).joined(separator: " "))
  check("team: the web's words", Work.allCases.map(\.label) == ["Needs you", "Failed", "No report", "Working", "Reported back", "Idle"])
  let words = t.summary.replacingOccurrences(of: "\u{a0}", with: " ")
  check("team: the summary", words == "1 needs you · 1 failed · 2 no report · 1 working · 1 reported · 1 idle", words)
  let pair = Team.all([chat("l"), chat("p", "needs_input"), chat("q", "needs_input")], [link("l", "p", 1, 1), link("l", "q", 1, 1)]).first
  check("team: two need you", pair?.summary == "2\u{a0}need\u{a0}you", pair?.summary ?? "")
  let ages = t.helpers.map { $0.when { "\(Int(100 - $0))m" } }
  check("team: waits, silent, for, ago", ages == ["waits 40m", "0m ago", "silent 60m", "silent 50m", "for 80m", "10m ago", "0m ago"], ages.joined(separator: ", "))
  let fresh = t.helpers.map { $0.when { _ in "now" } }
  check("team: just now reads as words", fresh == ["waits", "just now", "silent", "silent", "working", "just now", "just now"], fresh.joined(separator: ", "))
  check("team: a row says the question or the report, else the task", t.helpers.first?.says == "Which one?" && t.helpers.first { $0.id == "back" }?.says == "Done." && t.helpers.first { $0.id == "busy" }?.says == "task of busy")
  let big = Team.all([chat("l")] + (0..<24).map { chat("h\($0)", active: Double($0)) }, (0..<24).map { link("l", "h\($0)", 1, 1) })
  check("team: 24 helpers, the newest first", big.first?.helpers.count == 24 && big.first?.helpers.first?.id == "h23")

  // one more message; several machines
  let talk = TeamLinks.after([link("a", "b", 1, 2)], source: "a", target: "b", at: 7)
  check("team: one more message moves the last time only; a first one is both", talk == [link("a", "b", 1, 7)] && TeamLinks.after([], source: "a", target: "b", at: 7) == [link("a", "b", 7, 7)])
  let merged = TeamLinks.merge([(nil, [link("a", "b", 1, 2), link("x~HoMeLaB0", "y~HoMeLaB0", 6, 8)]), ("~HoMeLaB0", [link("x", "y", 3, 7)]), ("~OlDoLd00", nil)])
  check("team: every machine's links with its ids; one that comes twice is one", merged == [link("a", "b", 1, 2), link("x~HoMeLaB0", "y~HoMeLaB0", 3, 8)], "\(merged.count)")
  check("team: a chat's parent is on its machine", chat("h", parent: "l").onMachine("~HoMeLaB0").parent == "l~HoMeLaB0" && chat("h", parent: "l").onMachine("~HoMeLaB0").offMachine("~HoMeLaB0").parent == "l")

  routeChecks()
}

private func routeChecks() {
  // two Spaces, three blocks each: chips in two columns, and dots under them
  let chip = CGSize(width: 168, height: 22)
  var spaces: [(rect: CGRect, name: CGRect)] = []
  var blocks: [MapLanes.Block] = []
  for s in 0..<2 {
    let x = CGFloat(s) * 500
    spaces.append((CGRect(x: x, y: 0, width: 392, height: 560), CGRect(x: x, y: 0, width: 392, height: 31)))
    for b in 0..<3 {
      let r = CGRect(x: x + 14, y: 40 + CGFloat(b) * 170, width: 364, height: 158)
      var slots: [MapLanes.Slot] = []
      for i in 0..<6 {
        slots.append(.init(id: "\(s)\(b)c\(i)", center: CGPoint(x: r.minX + 10 + 84 + CGFloat(i % 2) * 176, y: r.minY + 39 + CGFloat(i / 2) * 28), chip: true))
      }
      for i in 0..<4 { slots.append(.init(id: "\(s)\(b)d\(i)", center: CGPoint(x: r.minX + 23 + CGFloat(i) * 26, y: r.minY + 131), chip: false)) }
      blocks.append(.init(rect: r, name: CGRect(x: r.minX + 3, y: r.minY - 2, width: 120, height: 27), slots: slots))
    }
  }
  let all = blocks.flatMap(\.slots)
  let ids = all.map(\.id).filter { $0 != "00c0" }
  let lines = MapLanes(spaces: spaces, blocks: blocks, chip: chip).routes(from: "00c0", to: ids + ["gone"])
  check("lines: every helper on the Map gets one, a chat that is not there none", lines.count == ids.count && lines["gone"] == nil, "\(lines.count) of \(ids.count)")
  var over: [String] = []
  for (id, pts) in lines {
    for (a, b) in zip(pts, pts.dropFirst()) {
      if abs(a.x - b.x) > 0.6 && abs(a.y - b.y) > 0.6 { over.append("\(id) is not straight") }
      let seg = CGRect(x: min(a.x, b.x), y: min(a.y, b.y), width: abs(a.x - b.x), height: abs(a.y - b.y)).insetBy(dx: -0.1, dy: -0.1)
      for s in all {
        let box = s.chip ? CGRect(x: s.center.x - 84, y: s.center.y - 11, width: 168, height: 22) : CGRect(x: s.center.x - 6, y: s.center.y - 6, width: 12, height: 12)
        if seg.intersects(box.insetBy(dx: 0.5, dy: 0.5)) { over.append("\(id) over \(s.id)") }
      }
      for n in spaces.map(\.name) + blocks.map(\.name) where seg.intersects(n.insetBy(dx: 0.5, dy: 0.5)) { over.append("\(id) over a name") }
    }
  }
  check("lines: they keep to the gaps, over no chat and no name", !lines.isEmpty && over.isEmpty, over.prefix(3).joined(separator: "; "))
  let end = lines["12c5"]?.last
  let at = all.first { $0.id == "12c5" }!.center
  check("lines: a line ends at the chat's edge", end.map { abs(abs($0.x - at.x) - 84) < 0.6 && abs($0.y - at.y) < 0.6 } == true, "\(end.map { "\($0)" } ?? "none")")
  check("lines: a lead that is not on the Map has none", MapLanes(spaces: spaces, blocks: blocks, chip: chip).routes(from: "gone", to: ids).isEmpty)
}
