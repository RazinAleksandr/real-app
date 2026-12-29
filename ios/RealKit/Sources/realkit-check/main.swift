// Checks for RealKit that run with only the Command Line Tools (no Xcode, no XCTest):
//   swift run realkit-check              the Noise NK test vector, tampering, the wire format, QR links, swipes
//   swift run realkit-check e2e <link>   pair through a relay with the Mac's QR link, then talk to the Mac
//                                        (scripts/e2e.mjs starts a scratch Mac server and a local relay for it)
import Foundation
import RealKit

nonisolated(unsafe) var failures = 0
func check(_ name: String, _ ok: Bool, _ evidence: String = "") {
  if !ok { failures += 1 }
  print("\(ok ? "PASS" : "FAIL")  \(name)\(evidence.isEmpty ? "" : "  — \(evidence)")")
}
func hex(_ s: String) -> Data {
  var d = Data()
  var i = s.startIndex
  while i < s.endIndex {
    let j = s.index(i, offsetBy: 2)
    d.append(UInt8(s[i..<j], radix: 16)!)
    i = j
  }
  return d
}
func toHex(_ d: Data) -> String { d.map { String(format: "%02x", $0) }.joined() }

// Noise_NK_25519_ChaChaPoly_SHA256 from cacophony vectors/cacophony.txt (as in server/test/noise.mjs)
let prologueV = hex("4a6f686e2047616c74")
let initEphemeral = hex("893e28b9dc6ca8d611ab664754b8ceb7bac5117349a4439a6b0569da977c464a")
let respStaticPub = hex("31e0303fd6418d2f8c0e78b91f22e8caed0fbe48656dcf4767e4834f701b8f62")
let respStatic = hex("4a3acbfdb163dec651dfa3194dece676d437029c62a408b4c5ea9114246e4893")
let respEphemeral = hex("bbdb4cdbd309f1a1f2e1456967fe288cadd6f712d65dc7b7793d5e63da6b375b")
let handshakeHash = "2efa38a9c7c93ac98f3a097af25c2f58b9e7673787717bc27e98827118c2c1a5"
let vectors: [(String, String)] = [
  ("4c756477696720766f6e204d69736573", "ca35def5ae56cec33dc2036731ab14896bc4c75dbb07a61f879f8e3afa4c79448134d00711fdb390a0d178fa008f6d47d2891e5ea18ae136c3b4c23ac384efb0"),
  ("4d757272617920526f746862617264", "95ebc60d2b1fa672c1f46a8aa265ef51bfe38e7ccb39ec5be34069f1448088438ea16e3701bc0d77744f117bee22451c9afa7f4cdbbcff00c04a8ee0913c88"),
  ("462e20412e20486179656b", "a62de29ce27cb80245d440d986ed816c156e9d757d7008df2198b0"),
  ("4361726c204d656e676572", "174a35f11c689f4530d7208618e0564ae12f2f50ba8eb4df5382ff"),
]

func offline() throws {
  var ini = try NoiseInitiator(remoteStatic: respStaticPub, prologue: prologueV, ephemeral: initEphemeral)
  var res = try NoiseResponder(staticPriv: respStatic, prologue: prologueV, ephemeral: respEphemeral)
  let m1 = try ini.writeMessage1(hex(vectors[0].0))
  let p1 = try res.readMessage1(m1)
  let (m2, rs) = try res.writeMessage2(hex(vectors[1].0))
  var macSide = rs
  var phone = try ini.readMessage2(m2)
  let t1 = try phone.send.encrypt(hex(vectors[2].0))
  let d1 = try macSide.recv.decrypt(t1)
  let t2 = try macSide.send.encrypt(hex(vectors[3].0))
  let d2 = try phone.recv.decrypt(t2)
  check(
    "Noise NK: the cacophony vector (both handshake messages, the hash, two transport messages)",
    toHex(m1) == vectors[0].1 && toHex(p1) == vectors[0].0 && toHex(m2) == vectors[1].1 && toHex(phone.payload) == vectors[1].0
      && toHex(phone.hash) == handshakeHash && toHex(macSide.hash) == handshakeHash && toHex(t1) == vectors[2].1
      && toHex(d1) == vectors[2].0 && toHex(t2) == vectors[3].1 && toHex(d2) == vectors[3].0)

  // tampering, replay, a wrong key
  var a = try NoiseInitiator(remoteStatic: respStaticPub, prologue: prologueV)
  var b = try NoiseResponder(staticPriv: respStatic, prologue: prologueV)
  _ = try b.readMessage1(try a.writeMessage1())
  let (m, bs) = try b.writeMessage2()
  var s1 = try a.readMessage2(m)
  var s2 = bs
  var flipped = try s1.send.encrypt(Data("hello".utf8))
  flipped[flipped.startIndex] ^= 1
  check("a flipped bit is refused", (try? s2.recv.decrypt(flipped)) == nil)
  var c1 = try NoiseInitiator(remoteStatic: respStaticPub, prologue: prologueV)
  var c2 = try NoiseResponder(staticPriv: respStatic, prologue: prologueV)
  _ = try c2.readMessage1(try c1.writeMessage1())
  let (cm, cs) = try c2.writeMessage2()
  var p = try c1.readMessage2(cm)
  var q = cs
  let first = try p.send.encrypt(Data("one".utf8))
  _ = try q.recv.decrypt(first)
  check("a replayed message is refused", (try? q.recv.decrypt(first)) == nil)
  var wrong = try NoiseInitiator(remoteStatic: hex(String(repeating: "11", count: 32)), prologue: prologueV)
  var mac = try NoiseResponder(staticPriv: respStatic, prologue: prologueV)
  check("a phone with the wrong Mac key never gets through", (try? mac.readMessage1(try wrong.writeMessage1())) == nil)
  var otherMac = try NoiseResponder(staticPriv: respStatic, prologue: Data("real-relay/1 another".utf8))
  var phone2 = try NoiseInitiator(remoteStatic: respStaticPub, prologue: prologueV)
  check("the prologue binds the session to one Mac", (try? otherMac.readMessage1(try phone2.writeMessage1())) == nil)
  var low = try NoiseInitiator(remoteStatic: Data(count: 32), prologue: prologueV)
  check("a low-order Mac key is refused", (try? low.writeMessage1()) == nil)

  // the wire format: chunks, a big message, the same JSON shape as relay-wire.js
  var big = WireMessage(t: "res")
  big.id = 7
  big.s = 200
  big.b = String(repeating: "x", count: 150_000)
  let chunks = try Wire.encode(big)
  var r = Wire.Reassembler()
  var got: WireMessage?
  for c in chunks { got = try r.push(c) ?? got }
  check(
    "a 150 KB message goes in 3 chunks and comes back whole", chunks.count == 3 && chunks.map { $0.first! } == [1, 1, 0] && got == big,
    "\(chunks.count) chunks")
  var auth = WireMessage(t: "auth")
  auth.token = "T"
  let json = String(data: try Wire.encode(auth)[0].dropFirst(), encoding: .utf8)!
  check("absent fields stay out of the JSON (as the Mac expects)", json == #"{"t":"auth","token":"T"}"#, json)

  // QR links
  let key = Base64URL.encode(respStaticPub)
  let link = "https://real-relay.example/#pair=v1.F1xtur3sH0st1d00000000.\(key).abcdefghijklmnopqrstuv"
  let o = Offer.parse(link)
  check(
    "the QR link: relay origin, Mac id, key, one-time secret",
    o?.base.absoluteString == "https://real-relay.example" && o?.hostId == "F1xtur3sH0st1d00000000" && o?.key == respStaticPub
      && o?.secret == "abcdefghijklmnopqrstuv")
  let q2 = Offer.parse("https://real-relay.example/?pair=v1.F1xtur3sH0st1d00000000.\(key).abcdefghijklmnopqrstuv")
  check("the same offer from ?pair= (the Home Screen web app's address)", q2 == o)
  check(
    "other QR codes are refused (plain http, a short key, no offer)",
    Offer.parse("http://evil.example/#pair=v1.F1xtur3sH0st1d00000000.\(key).abcdefghijklmnopqrstuv") == nil
      && Offer.parse("https://real-relay.example/#pair=v1.F1xtur3sH0st1d00000000.AAAA.abcdefghijklmnopqrstuv") == nil
      && Offer.parse("https://example.com/") == nil)

  // A swipe on a full-screen terminal app (Claude Code's full-screen mode) as mouse-wheel ticks
  var w = TerminalWheel()
  let ticks = [10.0, 10, 10, -40, 3].map { w.move($0, rowHeight: 14) }
  check("a swipe: one wheel tick per row of travel, the rest carried; down is wheel up", ticks == [0, 1, 1, -2, 0], "\(ticks)")
  let flick = TerminalWheel.coast(velocity: 2400, rowHeight: 14)
  let half = flick.count / 2
  let slowing = flick.prefix(half).reduce(0, +) > flick.suffix(flick.count - half).reduce(0, +)
  check(
    "a flick coasts: a few more ticks the same way, slowing down, at most 40",
    !flick.isEmpty && flick.allSatisfy { $0 >= 0 } && slowing && (5...40).contains(flick.reduce(0, +)), "\(flick)")
  check(
    "a flick up coasts down; a slow lift does not coast",
    TerminalWheel.coast(velocity: -2400, rowHeight: 14).reduce(0, +) < 0 && TerminalWheel.coast(velocity: 200, rowHeight: 14).isEmpty)

  // the phone's lists (SPEC.md "Phone navigation"): the same order as the web phone page
  func chat(_ id: String, _ status: String, _ minutes: Double, project: String? = nil, pinned: Double? = nil, oldPin: Bool = false,
            attachable: Bool? = true) -> Agent {
    var f: [String: Any] = ["id": id, "name": id, "status": status, "lastActive": now - minutes * 60_000]
    if let project { f["projectId"] = project }
    if let attachable { f["attachable"] = attachable }
    if let pinned { (f["pinned"], f["pinnedAt"]) = (true, pinned) }
    if oldPin { f["pinned"] = true }
    return try! JSONDecoder().decode(Agent.self, from: JSONSerialization.data(withJSONObject: f))
  }
  // a branch: the chat it came from and when (the iPhone's ⑂ and its Chat view's line)
  let branch = try! JSONDecoder().decode(Agent.self, from: Data(#"{"id":"b","status":"idle","branchOf":"src","branchedAt":1797000000000}"#.utf8))
  check("a branch decodes the chat it came from and when (branchOf, branchedAt)", branch.branchOf == "src" && branch.branchedAt == 1_797_000_000_000)
  let sent = try! JSONDecoder().decode(Agent.self, from: Data(#"{"id":"p","status":"working","proactiveAt":1797000000000}"#.utf8))
  check("a chat Proactive sent a message to decodes when (proactiveAt); a Mac without it gives nil", sent.proactiveAt == 1_797_000_000_000 && branch.proactiveAt == nil)
  // a project in Git: its copies, the main one first (New chat's Runs in)
  let inGit = try! JSONDecoder().decode(Project.self, from: Data(#"{"id":"api","title":"api","path":"/w/api","checkouts":[{"path":"/w/api/api-main","branch":"main","main":true},{"path":"/w/api/api-fix","branch":"fix"}]}"#.utf8))
  let plain = try! JSONDecoder().decode(Project.self, from: Data(#"{"id":"notes","title":"notes"}"#.utf8))
  check("a project in Git decodes its copies (path, branch, the main one first); a plain one has none",
    inGit.checkouts?.map(\.name) == ["api-main", "api-fix"] && inGit.checkouts?.first?.main == true && inGit.path == "/w/api" && plain.checkouts == nil)
  let now = Date().timeIntervalSince1970 * 1000
  let world = [
    chat("waits-long", "needs_input", 30), chat("waits-short", "needs_input", 2), chat("busy", "working", 1),
    chat("free", "idle", 5), chat("broken", "failed", 50), chat("elsewhere", "live_elsewhere", 9),
    chat("asleep-idle", "idle", 3, attachable: false), chat("asleep", "dormant", 600), chat("old", "dormant", 9000),
  ]
  let home = ChatOrder.home(world)
  check("home: needs you, the longest waiting first", home.needs.map(\.id) == ["waits-long", "waits-short"], home.needs.map(\.id).joined(separator: ","))
  check("home: open is every live, free chat (failed, elsewhere), newest first",
    home.open.map(\.id) == ["free", "elsewhere", "broken"], home.open.map(\.id).joined(separator: ","))
  check("home: recent is asleep chats, an idle one nobody can attach to among them",
    home.recent.map(\.id) == ["asleep-idle", "asleep", "old"], home.recent.map(\.id).joined(separator: ","))
  let atlas = [
    chat("new", "idle", 1), chat("pin-2", "dormant", 9000, pinned: 2000), chat("mid", "dormant", 600),
    chat("pin-1", "working", 5, pinned: 1000), chat("pin-old-b", "dormant", 9, oldPin: true), chat("pin-old-a", "dormant", 9, oldPin: true),
    chat("stale", "dormant", 4000), chat("stale-but-failed", "failed", 4000),
  ]
  let atlasList = ChatOrder.project(atlas, now: now)
  check("a project: pins on top in pin order (older pins by name), then the newest", atlasList.shown.map(\.id) == [
    "pin-old-a", "pin-old-b", "pin-1", "pin-2", "new", "mid", "stale-but-failed",
  ], atlasList.shown.map(\.id).joined(separator: ","))
  check("a project: asleep chats older than two days hide behind Show older", atlasList.older.map(\.id) == ["stale"], atlasList.older.map(\.id).joined(separator: ","))
  let quiet = ChatOrder.project((1...5).map { chat("q\($0)", "dormant", Double($0) * 4000) }, now: now)
  check("a project with only old chats still shows its newest three", quiet.shown.map(\.id) == ["q1", "q2", "q3"] && quiet.older.count == 2)
  func flagged(_ id: String, _ space: String, _ last: Double, _ archived: Bool?) -> Agent {
    var o: [String: Any] = ["id": id, "status": "dormant", "spaceId": space, "lastActive": last]
    if let archived { o["archived"] = archived }
    return try! JSONDecoder().decode(Agent.self, from: JSONSerialization.data(withJSONObject: o))
  }
  let kept = [flagged("early", "n", 1, true), flagged("live", "n", 9, false), flagged("late", "n", 5, true), flagged("else", "r", 7, true), flagged("plain", "r", 8, nil)]
  check("a Space's archived chats: only its own, the newest first", ChatOrder.archived(kept, in: "n").map(\.id) == ["late", "early"])
  check("a Mac that does not say archived: no archived chats, and its chats are listed",
    ChatOrder.archived([kept[4]], in: "r").isEmpty && ChatOrder.home([kept[4]]).recent.count == 1)
  let homes = ["n", "other"].map { Space(id: $0, title: $0, root: nil, projects: nil, virtual: $0 == "other", accounts: nil) }
  check("the home lists Other while it has chats, only archived ones too",
    ChatOrder.visibleSpaces(homes, chats: kept).map(\.id) == ["n"] && ChatOrder.visibleSpaces(homes, chats: [flagged("o", "other", 1, true)]).map(\.id) == ["n", "other"])
  let titles = ["z": "zeta", "a": "Alpha", "b": "beta"]
  let busy = [chat("n", "needs_input", 60)] + (1...12).map { chat("b\($0)", "idle", Double($0)) } + [chat("w", "working", 90), chat("z", "dormant", 9000)]
  let short = ChatOrder.project(busy, now: now, limit: 6)
  check(
    "a busy project: six chats, the ones that need you or work always among them, the rest behind Show N Older",
    short.shown.map(\.id) == ["b1", "b2", "b3", "b4", "n", "w"] && short.older.count == 9 && short.older.last?.id == "z"
      && ChatOrder.project(Array(busy[1...8]), now: now, limit: 6).older.isEmpty && ChatOrder.project(busy, now: now).older.map(\.id) == ["z"],
    short.shown.map(\.id).joined(separator: " "))
  newChatChecks()
  check("projects by name, General last", ChatOrder.projects(["z", nil, "b", "a"]) { titles[$0]! } == ["a", "b", "z", nil])
  // a Space's projects: those with chats by the chosen order, then the empty ones by name, General last
  func inProject(_ id: String, _ project: String?, _ last: Double) -> Agent {
    var o: [String: Any] = ["id": id, "status": "dormant", "spaceId": "n", "lastActive": last]
    if let project { o["projectId"] = project }
    return try! JSONDecoder().decode(Agent.self, from: JSONSerialization.data(withJSONObject: o))
  }
  let spread = [inProject("z1", "z", 900), inProject("g1", nil, 999), inProject("b1", "b", 100), inProject("b2", "b", 50),
                inProject("a1", "a", 500), inProject("a2", "a", 10), inProject("a3", "a", 20)]
  let known = ["z", "docs", "b", "api", "a"]
  let byName = ChatOrder.spaceProjects(known, chats: spread, sort: .name) { $0 }
  check("a Space by name: projects with chats A–Z, then the empty ones, General last", byName == ["a", "b", "z", "api", "docs", nil], "\(byName)")
  let byRecent = ChatOrder.spaceProjects(known, chats: spread, sort: .recent) { $0 }
  check("a Space by recent activity: the project of the newest chat first, empty ones after, General last", byRecent == ["z", "a", "b", "api", "docs", nil], "\(byRecent)")
  let byChats = ChatOrder.spaceProjects(known, chats: spread, sort: .chats) { $0 }
  check("a Space by chats: the most chats first, empty ones after, General last", byChats == ["a", "b", "z", "api", "docs", nil], "\(byChats)")
  check("project order: Recent activity on the phone by default, three choices",
    ChatOrder.ProjectSort.phoneDefault == .recent && ChatOrder.ProjectSort.allCases.map(\.label) == ["Recent activity", "Name", "Chats"])
  // a Space on the phone: two weeks of quiet send a project behind "Show N older"; General stays, last
  let day = 86_400_000.0, t = 100 * day
  let lively = [inProject("w1", "web", t - day), inProject("o1", "old", t - 20 * day), inProject("g2", nil, t - 30 * day),
                inProject("m1", "mid", t - 13 * day)]
  let rows = ChatOrder.spaceRows(["web", "mid", "old", "empty", nil], chats: lively, now: t)
  check("a Space on the phone: projects quiet for two weeks and empty ones go to Older, General stays, the section says Active",
    rows.shown == ["web", "mid"] && rows.older == ["old", "empty"] && rows.general && !rows.quiet, "\(rows)")
  let made = ChatOrder.spaceRows(["web", "fresh"], chats: lively, now: t, keep: ["fresh"])
  check("a project made on this screen stays out though it has no chats yet", made.shown == ["web", "fresh"] && made.older.isEmpty, "\(made)")
  let sleepy = (1...5).map { inProject("s\($0)", "p\($0)", t - Double(20 + $0) * day) }
  let still = ChatOrder.spaceRows(["p5", "p1", "p3", "p2", "p4", "none"], chats: sleepy, now: t)
  check("a Space where nothing moved lately still shows its newest three projects, in their order, as Recent",
    still.shown == ["p1", "p3", "p2"] && still.older == ["p5", "p4", "none"] && !still.general && still.quiet, "\(still)")
  let bare = ChatOrder.spaceRows(["a", "b"], chats: [], now: t)
  check("a Space without chats: its projects are all Older, nothing is Recent",
    bare.shown.isEmpty && bare.older == ["a", "b"] && !bare.quiet, "\(bare)")
  check("an empty project starts folded, a new one opens",
    ChatOrder.folded("n/docs", empty: true, collapsed: [], opened: []) && !ChatOrder.folded("n/api", empty: true, collapsed: [], opened: ["n/api"])
      && !ChatOrder.folded("n/b", empty: false, collapsed: [], opened: []) && ChatOrder.folded("n/b", empty: false, collapsed: ["n/b"], opened: []))
  check("search: Space, project and chat together", ChatOrder.match("northwind atlas pass", names: ["Northwind", "atlas", "atlas-passkeys"], text: []) == 2)
  check("search: the prompt when the names miss, nothing when a word is missing",
    ChatOrder.match("webauthn", names: ["Northwind"], text: ["add WebAuthn"]) == 1 && ChatOrder.match("atlas zzz", names: ["atlas"], text: []) == 0)
  do {
    let json = #"{"results":[{"agent":{"id":"a1","name":"atlas-пароль","status":"idle"},"nameRanges":[[6,12]],"snippet":{"text":"👋 the пароль reset","ranges":[[7,13]],"role":"user","at":1}}],"indexing":null}"#
    let hit = try JSONDecoder().decode(ChatSearch.self, from: Data(json.utf8)).results[0]
    let bold = { (a: AttributedString) in a.runs.filter { $0.inlinePresentationIntent == .stronglyEmphasized }.map { String(a[$0.range].characters) } }
    check("chat search: a hit decodes; matched words in bold by the Mac's UTF-16 ranges (Cyrillic, emoji)",
      bold(Matched.text(hit.agent.name ?? "", hit.nameRanges)) == ["пароль"] && bold(Matched.text(hit.snippet!.text, hit.snippet!.ranges)) == ["пароль"]
        && String(Matched.text("x", [[0, 9]]).characters) == "x",
      "\(bold(Matched.text(hit.snippet!.text, hit.snippet!.ranges)))")
  } catch {
    check("chat search: a hit decodes", false, "\(error)")
  }
  // New Space from the phone: the folder it suggests, and where chats outside every Space ran
  check("New Space: the folder name from the Space's name", NewSpace.slug("Side Project!") == "side-project" && NewSpace.slug("Ünïcode 2") == "u-ni-code-2")
  check("New Space: in the folder most Spaces sit in", NewSpace.folder(for: "Acme Corp", roots: ["/Users/dev/work/northwind", "/Users/dev/work/fabrikam", "/Users/dev/projects"]) == "~/work/acme-corp",
    NewSpace.folder(for: "Acme Corp", roots: ["/Users/dev/work/northwind", "/Users/dev/work/fabrikam", "/Users/dev/projects"]))
  check("New Space: ~/work without Spaces, nothing without a name", NewSpace.folder(for: "acme", roots: []) == "~/work/acme" && NewSpace.folder(for: "  ", roots: []) == "")
  func other(_ cwd: String, space: String = "other") -> Agent {
    try! JSONDecoder().decode(Agent.self, from: JSONSerialization.data(withJSONObject: ["id": cwd, "status": "dormant", "spaceId": space, "cwd": cwd]))
  }
  let outside = [
    other("/Users/dev/work/acme/api"), other("/Users/dev/work/acme/web"), other("/Users/dev/work/acme"), other("/Users/dev/work/acme/api/src"),
    other("/Users/dev/scratch"), other("/Users/dev"), other("/tmp/x"), other("/Users/dev/work/northwind/atlas"), other("/Users/dev/work/zeta", space: "northwind"),
  ]
  let found = NewSpace.suggestions(outside, roots: ["/Users/dev/work/northwind"])
  // the same as web lib.js suggestSpaceFolders on these chats
  check("New Space: suggests the folders of chats in Other, never home, /tmp or a Space's folder", found == [
    NewSpace.Suggestion(path: "~/work/acme", title: "Acme", chats: 3, projects: 2), NewSpace.Suggestion(path: "~/scratch", title: "Scratch", chats: 1, projects: 0),
    NewSpace.Suggestion(path: "~/work", title: "Work", chats: 1, projects: 1),
  ],
    found.map { "\($0.path) \($0.chats)/\($0.projects)" }.joined(separator: ", "))

  // 409 untrusted (server codex.js, claude.js): the folder and the agent, so the phone asks and sends POST /api/trust
  let codexUntrusted = APIError.decode(status: 409, body: Data(
    #"{"error":"untrusted","agent":"codex","path":"/home/dev/work/api","message":"Trust this folder before opening it in Codex."}"#.utf8))
  check("409 untrusted from Codex decodes: its folder, the agent and the message",
    codexUntrusted.isUntrusted && codexUntrusted.path == "/home/dev/work/api" && codexUntrusted.agent == "codex"
      && codexUntrusted.errorDescription == "Trust this folder before opening it in Codex.",
    "\(codexUntrusted.code ?? "") \(codexUntrusted.agent ?? "-") \(codexUntrusted.path ?? "-")")
  let claudeUntrusted = APIError.decode(status: 409, body: Data(
    #"{"error":"untrusted","path":"/Users/dev/work/northwind","message":"Claude Code does not trust /Users/dev/work/northwind yet.","output":"…"}"#.utf8))
  check("409 untrusted from Claude Code decodes without an agent (Claude's)",
    claudeUntrusted.isUntrusted && claudeUntrusted.path == "/Users/dev/work/northwind" && claudeUntrusted.agent == nil)
  let update = APIError.decode(status: 400, body: Data(
    #"{"error":"codex_update_required","version":"0.134.0","minimum":"0.172.0","updateId":"offer~computer"}"#.utf8))
  let olderServer = APIError.decode(status: 400, body: Data(#"{"error":"codex_update_required"}"#.utf8))
  check("Codex update asks once on a compatible server and can still be followed by folder trust",
    update.canAskToLaunch(after: nil) && update.updateId == "offer~computer" && update.version == "0.134.0"
      && update.minimum == "0.172.0" && !update.canAskToLaunch(after: update.code) && !olderServer.canAskToLaunch(after: nil)
      && codexUntrusted.canAskToLaunch(after: update.code) && !codexUntrusted.canAskToLaunch(after: codexUntrusted.code))
  let others = [
    APIError.decode(status: 409, body: Data(#"{"error":"exists","message":"x","spaceId":"acme"}"#.utf8)),
    APIError.decode(status: 400, body: Data(#"{"error":"untrusted"}"#.utf8)),
    APIError.decode(status: 502, body: Data("Bad Gateway".utf8)),
  ]
  check("other refusals are not untrusted; a body that is not JSON keeps its status",
    others.allSatisfy { !$0.isUntrusted } && others[0].spaceId == "acme" && others[2].status == 502 && others[2].code == nil)
  let chat = try! JSONDecoder().decode(Agent.self, from: Data(#"{"id":"c1","status":"dormant","agentKind":"codex","account":"codex-work"}"#.utf8))
  check("a chat's account decodes (trusting its folder for it)", chat.account == "codex-work" && chat.isCodex)
  // the agents Real runs: each chat's mark and Branch…, a kind from a newer Mac decodes and shows as Claude Code
  let kinds = ["claude", "codex", "antigravity", "qwen", "kimi", "opencode", "future-agent"].map { k in
    try! JSONDecoder().decode(Agent.self, from: Data(#"{"id":"k","status":"idle","agentKind":"\#(k)"}"#.utf8))
  }
  let unnamed = try! JSONDecoder().decode(Agent.self, from: Data(#"{"id":"k","status":"idle"}"#.utf8))
  check("chats of every agent decode; their marks are Codex, Antigravity, Qwen, Kimi, OpenCode, none for Claude Code",
    kinds.map { $0.mark ?? "-" } == ["-", "Codex", "Antigravity", "Qwen", "Kimi", "OpenCode", "-"] && unnamed.mark == nil)
  check("an agent this app does not know yet is Claude Code to it (a newer Mac's chat)", kinds[6].kind == "claude" && unnamed.kind == "claude")
  check("Branch… only for Claude Code and Codex (web canBranch)", kinds.map(\.canBranch) == [true, true, false, false, false, false, true])
  check("bare file paths for Codex, Antigravity, Kimi and OpenCode; Claude Code and Qwen Code read \"@…\"",
    kinds.map(\.typesPaths) == [false, true, true, false, true, true, false])
  let six = try! JSONDecoder().decode(Space.self, from: Data(#"""
    {"id":"n","title":"N","accounts":{"claude":{"loggedIn":true},"codex":{"loggedIn":true},"antigravity":{"problem":"not_installed"},
     "qwen":{"loggedIn":true,"signIn":"terminal","label":"qwen3-coder-plus","agent":"qwen"},"kimi":{"loggedIn":false,"signIn":"terminal"},
     "opencode":{"problem":"outdated"},"future-agent":{"loggedIn":true}}}
    """#.utf8))
  let old = try! JSONDecoder().decode(Space.self, from: Data(#"{"id":"o","title":"O","accounts":{"claude":{"loggedIn":true},"codex":{"loggedIn":true}}}"#.utf8))
  check("New chat offers the agents the Mac has installed, Claude Code first; an unknown one is left out",
    six.agentKinds == ["claude", "codex", "qwen", "kimi"] && !six.offers("future-agent") && !six.offers("opencode"))
  check("a Mac without the new agents offers none of them", old.agentKinds == ["claude", "codex"] && Space(id: "x", title: "x", root: nil, projects: nil, virtual: nil, accounts: nil).agentKinds == ["claude"])
  check("a Mac without closed Spaces: nothing to switch", old.closed == nil)
  check("an agent that signs in inside its chat: how, and the model it runs",
    six.accounts?["qwen"]?.signIn == "terminal" && six.accounts?["qwen"]?.label == "qwen3-coder-plus" && six.accounts?["kimi"]?.loggedIn == false
      && AgentKind.signInCommand("kimi") == "/login" && AgentKind.name("opencode") == "OpenCode")
  // Notifications: a payload sealed by the Mac (server/lib/relay.js sealPush, key 00…1f, nonce 07×12) opens here.
  let pushKey = Data(0..<32)
  let sealed = "BwcHBwcHBwcHBwcH3XbpjQkQPuDQ8JeEeZ+9jznQ456FIgSDGo9YFfrwmbJI0fI1Ka6JyfMoAqTfbIb6LgWWDnRjpjkuwo+bSl+pddvCtMCv18n4SqaolnCz7AXCvXNeuv23Jm9K1hlkS0R2Sk65KNKxBwpZytPnX5I="
  let opened = try? PushBox.open(sealed, key: pushKey)
  check("a notification sealed on the Mac opens with the phone's key", opened == PushMessage(t: "atlas-streaming needs input", b: "Run the slow-3g test now?", a: "a8", k: "needs_input"),
    "\(opened?.t ?? "nil")")
  check("another key cannot open it", (try? PushBox.open(sealed, key: Data(repeating: 1, count: 32))) == nil)
  check("a tap finds its chat: from the extension, or opened in the app", PushBox.chat(["agentId": "x1"], key: nil)?.id == "x1"
    && PushBox.chat(["e": sealed], key: pushKey)?.id == "a8" && PushBox.chat(["e": sealed], key: nil) == nil && PushBox.chat([:], key: pushKey) == nil)
  // the same notification from a Real that names itself (h: its hostId): the tap knows which machine's chat it is
  let fromHost = "BwcHBwcHBwcHBwcH3XbpjQkQPuDQ8JeEeZ+9jznQ456FIgSDGo9YFfrwmbJI0fI1Ka6JyfMoAqTfbIb6LgWWDnRjpjkuwo+bSl+pddvCtMCv18n4SqaolnCz7AXCvXNeuv23Jm9K1hlkGuRQcL4oZsOgGE/X7AjHB2UW+1jpOwfKBSR97z5QwZYhJlK+b8RMR2fBikDKEQ=="
  let tap = PushBox.chat(["e": fromHost], key: pushKey)
  let viaExt = PushBox.chat(["agentId": "a8", "hostId": "HoMeLaB0abcdefghijklmn"], key: nil)
  check("a notification names the machine it came from", tap?.id == "a8" && tap?.host == "HoMeLaB0abcdefghijklmn" && viaExt?.host == "HoMeLaB0abcdefghijklmn"
    && PushBox.chat(["e": sealed], key: pushKey)?.host == nil, "\(tap?.host ?? "nil")")
  check("the device token in hex, as APNs takes it", PushBox.hex(Data([0x0a, 0xff, 0x00])) == "0aff00")
}

// File links in a chat's messages: the rules of web/src/filelinks.js
func attachmentChecks() {
  typealias M = MessageAttachments
  let home = "/Users/dev/.config/orbit/journal/k3x9/note.md"
  check("a note in a message: @~/… for Claude Code, the path for Codex; quoted when it has spaces",
    M.noteWord(chatPath: "~/.config/orbit/journal/k3x9/note.md", path: home, codex: false) == "@~/.config/orbit/journal/k3x9/note.md"
      && M.noteWord(chatPath: "~/.config/orbit/journal/k3x9/note.md", path: home, codex: true) == "~/.config/orbit/journal/k3x9/note.md"
      && M.noteWord(chatPath: "~/My Real/journal/k3x9/note.md", path: "/Users/dev/My Real/journal/k3x9/note.md", codex: false)
        == "@\"/Users/dev/My Real/journal/k3x9/note.md\"")
  let sent = M.split("@~/.config/orbit/journal/k3x9/note.md /Users/dev/.config/orbit/journal/k3x9/sketch.png [Image #2]"
    + " '/Users/dev/.config/orbit/uploads/my report.pdf' Compare these")
  check("a sent message: its note (with its own picture), [Image #2] and an uploaded file as chips, then the words",
    sent.chips == [.note(id: "k3x9", excerpt: false, images: 1), .image("Image #2"), .file("my report.pdf")]
      && sent.parts == [.text("Compare these")], "\(sent)")
  let inline = M.split("Look at ~/.config/orbit/journal/k3x9/excerpts/0a1b2c3d4e5f.md first")
  check("a note's words later in the message are a chip there; other words stay text",
    inline.chips.isEmpty && inline.parts == [.text("Look at "), .note(id: "k3x9", excerpt: true), .text(" first")], "\(inline)")
  check("a path that is no picture or upload ends the chips", M.split("src/app.js is slow").chips.isEmpty
    && M.split("[Image #1]Why").chips == [.image("Image #1")] && M.split("[Image #1]Why").parts == [.text("Why")])
}

func feedbackMailChecks() {
  let url = FeedbackMail.url(version: "1.2 (45)", system: "26.3")
  let fields = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
  check("Send Feedback: a letter to the author with a subject, and under an empty place the version and iOS, nothing else",
    url.absoluteString.hasPrefix("mailto:") && url.absoluteString.contains("@") && fields.map(\.name) == ["subject", "body"]
      && fields[0].value == "Feedback on Real for iPhone" && fields[1].value == "\r\n\r\n\r\nReal for iPhone 1.2 (45), iOS 26.3", url.absoluteString)
}

func fileLinkChecks() {
  let texts = { (s: String) in FileLinks.findPaths(s).map(\.text) }
  check("file links: a path with \"/\", a file name with an extension, :line; no URL, www., glob or punctuation",
    texts("See src/app.js:12, README.md and https://x.example/a.js. Also www.site.example/x, a*b/c and docs/plan.md.")
      == ["src/app.js:12", "README.md", "docs/plan.md"], "\(texts("See src/app.js:12, README.md and https://x.example/a.js. Also www.site.example/x, a*b/c and docs/plan.md."))")
  check("file links: a dangling \":\" and words without a \"/\" or an extension are not paths",
    texts("Edit flush.ts: then run it / and stop") == ["flush.ts"], "\(texts("Edit flush.ts: then run it / and stop"))")
  let quoted = texts(#"Open "~/My Notes/plan v2.md" now, don't stop it's fine"#)
  check("file links: a quoted path with spaces, whole; an apostrophe in a word opens nothing", quoted.contains("~/My Notes/plan v2.md") && quoted.allSatisfy { !$0.contains("t stop") },
    "\(quoted)")
  let s = "see results/examples/clip.mp4 now"
  let found = FileLinks.findPaths(s) + [FileLinks.Found(text: "results/examples/", start: 4, end: 21)]
  let ok = ["results/examples/clip.mp4": FileLink(text: "results/examples/clip.mp4", path: "/w/results/examples/clip.mp4", space: true),
            "results/examples/": FileLink(text: "results/examples/", path: "/w/results/examples", space: true, dir: true)]
  check("file links: the longest that exists wins where two overlap; a folder is no link on the phone",
    FileLinks.pickHits(found, ok).map(\.text) == ["results/examples/clip.mp4"]
      && FileLinks.pickHits([found[1]], ok).isEmpty)
  check("file links: a Markdown link's target: file:// on this Mac, a path; no other protocol, anchor or host",
    FileLinks.hrefPath("file:///Users/dev/a%20b.md") == "/Users/dev/a b.md" && FileLinks.hrefPath("docs/x%20y.md#top") == "docs/x y.md"
      && FileLinks.hrefPath("https://x.example/a.md") == nil && FileLinks.hrefPath("#top") == nil && FileLinks.hrefPath("file://other/x.md") == nil
      && FileLinks.hrefPath("//cdn.example/x.js") == nil)
  let named = FileLinks.namedFolders(["results/examples/", "src/app.js", "clip_A.mp4", "src/app.js:3", "lib/stream"].map { FileLinks.Found(text: $0, start: 0, end: 0) })
  check("file links: the folders named in a message are the bases for bare file names", named == ["lib/stream", "results/examples/"], "\(named)")
  let message = """
    Fixed in **src/stream/flush.ts:42**. The plan is [here](docs/plan%20v2.md), notes in `My Notes/a b.md`,
    the clips in results/examples/ (clip_A.mp4, clip_B.mp4).

    ```
    src/one line.ts
    ```
    """
  let asked = FileLinks.request(message)
  check("file links: a message asks for its paths as shown, link targets, whole code spans and one-line blocks, with its folders",
    Set(["src/stream/flush.ts:42", "docs/plan v2.md", "My Notes/a b.md", "results/examples/", "clip_A.mp4", "clip_B.mp4", "src/one line.ts"]).isSubset(of: Set(asked.paths))
      && !asked.paths.contains("**src/stream/flush.ts:42**") && asked.bases.contains("results/examples/"), "\(asked.paths) bases \(asked.bases)")
  let known: [String: FileLink] = [
    "src/stream/flush.ts:42": FileLink(text: "src/stream/flush.ts:42", path: "/w/src/stream/flush.ts", line: 42, space: true),
    "docs/plan v2.md": FileLink(text: "docs/plan v2.md", path: "/w/docs/plan v2.md", space: true),
    "My Notes/a b.md": FileLink(text: "My Notes/a b.md", path: "/w/My Notes/a b.md", space: true),
    "results/examples/": FileLink(text: "results/examples/", path: "/w/results/examples", space: true, dir: true),
    "clip_A.mp4": FileLink(text: "clip_A.mp4", path: "/w/results/examples/clip_A.mp4", space: true),
  ]
  let shown = FileLinks.linked(MarkdownBlock.inline("Fixed in **src/stream/flush.ts:42**, see [the plan](docs/plan%20v2.md), `My Notes/a b.md`, results/examples/ (clip_A.mp4, clip_B.mp4) and [gone](file:///nope.md)."), known)
  var links: [String: String] = [:]
  var gone = true
  for run in shown.runs {
    let piece = String(shown[run.range].characters)
    if let u = run.link { links[piece] = FileLinks.text(of: u) ?? u.absoluteString }
    if piece == "gone" && run.link != nil { gone = false }
  }
  check("file links: what exists becomes a link in the text (bold, code, a Markdown link to a path); folders and missing files do not",
    links == ["src/stream/flush.ts:42": "src/stream/flush.ts:42", "the plan": "docs/plan v2.md", "My Notes/a b.md": "My Notes/a b.md", "clip_A.mp4": "clip_A.mp4"]
      && gone, "\(links)")
  let odd = "~/Мои заметки/план #2 & more.md"
  check("file links: a link's URL carries its text back, spaces and any letters", FileLinks.text(of: FileLinks.url(odd)) == odd
    && FileLinks.text(of: URL(string: "https://x.example/?p=a")!) == nil)
}

@MainActor
func fileLinkCacheChecks() async {
  var asked: [[String]] = []
  let cache = FileLinkCache { _, paths, bases in
    asked.append(paths.sorted() + bases.map { "base:" + $0 })
    return paths.filter { $0 != "missing.md" }.map { FileLink(text: $0, path: "/w/" + $0, space: true) }
  }
  async let one = cache.links("a1", paths: ["src/a.ts", "missing.md"], bases: [])
  async let two = cache.links("a1", paths: ["src/b.ts"], bases: [])
  let (a, b) = await (one, two)
  check("file links: the messages on screen ask the Mac once, together", asked == [["missing.md", "src/a.ts", "src/b.ts"]] && a.keys.sorted() == ["src/a.ts"]
    && b.keys.sorted() == ["src/b.ts"], "\(asked)")
  _ = await cache.links("a1", paths: ["src/a.ts", "missing.md"], bases: [])
  check("file links: answers are remembered, missing ones too", asked.count == 1, "\(asked)")
  _ = await cache.links("a1", paths: ["src/a.ts", "clip.mp4"], bases: ["results/"])
  check("file links: a bare name is asked again with other folders next to it; a path with \"/\" is not", asked.count == 2 && asked[1] == ["clip.mp4", "base:results/"],
    "\(asked)")
}

/// File links through the session: the chat (it runs in the scratch Mac's ~/work) names files in the Space made
/// above (~/work/phone-space); the Mac says which exist, the phone reads them read-only, never outside a Space.
@MainActor
func fileLinksE2E(_ api: RealAPI, _ chat: Agent) async {
  guard let root = try? await api.spaces().first(where: { $0.id == "phone-space" })?.root, let cwd = chat.cwd else {
    return check("file links through the session", false, "no phone-space or no folder for the chat")
  }
  let fm = FileManager.default
  let png = Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")!
  try? fm.createDirectory(atPath: root + "/src", withIntermediateDirectories: true)
  try? fm.createDirectory(atPath: root + "/results", withIntermediateDirectories: true)
  let notes = "# Notes\n\nThe plan.\n"
  fm.createFile(atPath: root + "/notes.md", contents: Data(notes.utf8))
  fm.createFile(atPath: root + "/src/app.swift", contents: Data("let a = 1\nlet b = 2\nprint(a + b)\n".utf8))
  fm.createFile(atPath: root + "/shot.png", contents: png)
  fm.createFile(atPath: root + "/results/clip_A.txt", contents: Data("clip".utf8))
  fm.createFile(atPath: (cwd as NSString).deletingLastPathComponent + "/outside.txt", contents: Data("not in a Space".utf8))
  let message = """
    Notes in phone-space/notes.md, the code at `phone-space/src/app.swift:3`, the shot phone-space/shot.png,
    the clips in phone-space/results/ (clip_A.txt) and ../outside.txt; phone-space/missing.md is gone.
    """
  let asked = FileLinks.request(message)
  let cache = FileLinkCache { id, paths, bases in try await api.filePaths(id, paths: paths, bases: bases) }
  let ok = await cache.links(chat.id, paths: asked.paths, bases: asked.bases)
  check("file links through the session: the Mac says which exist (relative to the chat, a bare name in the folder next to it); not the missing one",
    ok["phone-space/notes.md"]?.space == true && ok["phone-space/src/app.swift:3"]?.line == 3 && ok["phone-space/shot.png"] != nil
      && ok["clip_A.txt"]?.path.hasSuffix("/phone-space/results/clip_A.txt") == true && ok["phone-space/results/"]?.dir == true
      && ok["../outside.txt"]?.space == false && ok["phone-space/missing.md"] == nil, ok.keys.sorted().joined(separator: ", "))
  var linked: [String] = []
  for block in MarkdownBlock.parse(message) {
    if case .paragraph(let s) = block {
      let a = FileLinks.linked(MarkdownBlock.inline(s), ok)
      for run in a.runs where run.link != nil { linked.append(String(a[run.range].characters)) }
    }
  }
  check("file links through the session: the files are links in the message, the folder is not",
    linked == ["phone-space/notes.md", "phone-space/src/app.swift:3", "phone-space/shot.png", "clip_A.txt", "../outside.txt"], "\(linked)")
  do {
    let md = try await api.chatFile(ok["phone-space/notes.md"]!.path)
    let image = try await api.chatFile(ok["phone-space/shot.png"]!.path)
    check("a file from a link, read-only through the session: text as text, an image as its bytes",
      md.type.hasPrefix("text/plain") && String(decoding: md.data, as: UTF8.self) == notes && image.type == "image/png" && image.data == png,
      "\(md.type) \(md.data.count) B, \(image.type) \(image.data.count) B")
  } catch {
    check("a file from a link, read-only through the session", false, "\(error)")
  }
  do {
    _ = try await api.chatFile(ok["../outside.txt"]?.path ?? "/nope")
    check("a file outside every Space is not read from the phone", false, "read it")
  } catch let e as APIError {
    check("a file outside every Space is not read from the phone: 403 outside_space, with the Mac's words", e.status == 403 && e.code == "outside_space" && !(e.message ?? "").isEmpty,
      "\(e.status) \(e.code ?? "")")
  } catch {
    check("a file outside every Space is not read from the phone", false, "\(error)")
  }
}

@MainActor
func e2e(_ link: String, second: String? = nil) async {
  guard let offer = Offer.parse(link) else {
    check("the pairing link parses", false, link)
    return
  }
  var paired: Pairing?
  let c = RelayClient(base: offer.base, hostId: offer.hostId, key: offer.key, auth: .pair(secret: offer.secret, label: "iPhone"))
  c.onPaired = { paired = $0 }
  c.start()
  await c.whenSettled(timeout: .seconds(15))
  check(
    "Swift phone pairs with the Mac through the relay (Noise NK + one-time secret → device token)",
    c.state == .ready && paired?.token.count == 43, "\(c.state.rawValue) \(c.error ?? "")")
  let api = RealAPI(relay: c)
  // everything after this is with permission to send, in memory of this run only
  await consentE2E(api, c)
  let allowed = c.consent
  do {
    let health = try await api.health()
    // At the same time, as the app asks on every start.
    async let agentsCall = api.agents()
    async let spacesCall = api.spaces()
    let (agents, spaces) = try await (agentsCall, spacesCall)
    check(
      "HTTP through the encrypted session: /api/health, /api/agents, /api/spaces decode",
      health.ok, "\(agents.count) chats, \(spaces.count) spaces")
    // The scratch Mac turns on journalActions only (e2e.mjs): the phone shows what the Mac's config.json says.
    check("the Mac's features on hold reach the phone (journalActions on, sessionSearch off)",
      health.features.map { $0.journalActions && !$0.sessionSearch } == true)
  } catch {
    check("HTTP through the encrypted session", false, "\(error)")
  }
  // The chat search is on hold and off on this Mac (as above): the phone's search is refused and it keeps its own matches.
  do {
    let hits = try await api.searchChats("e2e-te", includeOther: true)
    check("chat search through the session: on hold, refused while off", false, "\(hits.count) hits")
  } catch let e as APIError {
    check("chat search through the session: on hold, refused while off (404 feature_off)", e.status == 404 && e.code == "feature_off",
      "\(e.status) \(e.code ?? "")")
  } catch {
    check("chat search through the session", false, "\(error)")
  }
  // The Journal as the app uses it: a note kept on the phone (its own time), a photo's bytes up and back down.
  do {
    let written = Date(timeIntervalSinceNow: -3 * 86400).timeIntervalSince1970 * 1000
    let id = UUID().uuidString
    let source = Note.Source(agentId: "sample-chat", messageId: "m16", role: "user", quote: "written offline")
    let capture: [String: Any] = ["id": id, "source": source.body, "title": "Phone note", "text": source.quote, "createdAt": written]
    let note = try await api.createNote(capture)
    let again = try await api.createNote(capture)
    let saved = try await api.notes().filter { $0.id == id }
    let plan = try await api.workPlan(id)
    check("offline replay through the relay keeps one note with its quote; Add to Chat lists matches, nothing sent",
      note.id == id && again.id == id && saved.count == 1 && saved[0].source == source && saved[0].work == nil && plan.matches.allSatisfy { !$0.isEmpty })
    // Remember This from a terminal selection: a quote with no message id.
    let selection = try await api.createNote(["source": Note.Source(agentId: "sample-chat", quote: "two lines\nkept").body, "text": ""])
    let due = Date(timeIntervalSinceNow: 3600).timeIntervalSince1970 * 1000
    let reminded = try await api.remind(selection.id, at: due)
    let done = try await api.remind(selection.id, at: nil)
    var badTime = ""
    do { _ = try await api.updateNote(selection.id, ["remindAt": "soon"]) } catch let e as APIError { badTime = e.code ?? "" }
    check("Remember This without a message id; Remind Me sets and Done clears the time; a bad time is refused",
      selection.source?.messageId == nil && selection.source?.quote == "two lines\nkept" && abs((reminded.remindAt ?? 0) - due) < 1 && done.remindAt == nil
        && badTime == "bad_reminder", "\(reminded.remindAt ?? 0) \(done.remindAt ?? 0) \(badTime)")
    var badChat = ""
    do { _ = try await api.handoff(selection.id, to: "no-such-chat") } catch let e as APIError { badChat = e.code ?? "" }
    check("Add to Chat to a chat that is not there is refused", badChat == "bad_chat", badChat)
    try await api.deleteNote(selection.id)
    let photo = Data([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x80, 0x81, 0xFE, 0x00, 0xFF, 0xD9])
    let withFile = try await api.addFile(note.id, name: "photo-1.jpg", data: photo, mime: "image/jpeg")
    let back = try await api.file(note.id, "photo-1.jpg")
    check(
      "Journal through the session: a kept note keeps its time; a photo goes up as bytes and comes back the same",
      abs(note.createdAt - written) < 1 && withFile.images.first?.name == "photo-1.jpg" && back == photo,
      "\(withFile.attachments?.map(\.name) ?? []) \(back.count) bytes")
    // Into a chat: the note's file, then words of it as a file of their own; Claude Code takes the ~ path.
    let file = try await api.noteForChat(note.id)
    let part = try await api.noteForChat(note.id, text: "written")
    check(
      "Journal into a chat: the note's file and a part of it, by paths a chat reads",
      file.path.hasSuffix("/journal/\(note.id)/note.md") && file.chatPath.hasPrefix("~/") && file.excerpt == false
        && part.path.contains("/journal/\(note.id)/excerpts/") && part.excerpt == true,
      "\(file.chatPath) \(part.chatPath)")
    try await api.deleteNote(note.id)
  } catch {
    check("Journal through the session", false, "\(error)")
  }
  // A photo for a chat's message: kept on the Mac, its path back (what the phone pastes into the chat).
  do {
    let photo = Data([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x80, 0x81, 0xFE, 0x00, 0xFF, 0xD9])
    let path = try await api.upload(name: "photo-chat.jpg", data: photo, mime: "image/jpeg")
    check(
      "a chat's photo goes to the Mac (/api/uploads) and its path comes back",
      path.hasSuffix("/photo-chat.jpg") && path.contains("uploads") && FileManager.default.contents(atPath: path) == photo, path)
    let pdf = Data("%PDF-1.4 spec".utf8)
    let file = try await api.upload(name: "spec v2.pdf", data: pdf, mime: "application/pdf")
    check(
      "a chat's file goes the same way, its name kept", file.hasSuffix("/spec v2.pdf") && FileManager.default.contents(atPath: file) == pdf, file)
  } catch {
    check("a chat's photo goes to the Mac", false, "\(error)")
  }
  // New Space and New project from the phone: the scratch Mac's folders (its HOME is a scratch folder)
  do {
    let sp = try await api.createSpace(title: "Phone Space", root: "~/work/phone-space")
    check("New Space from the phone: POST /api/spaces makes it, with its folder", sp.id == "phone-space" && (sp.root ?? "").hasSuffix("/work/phone-space"),
      "\(sp.id) \(sp.root ?? "")")
    let p = try await api.createProject(spaceId: sp.id, name: "api")
    check("New project from the phone: a folder in the Space's", p.id == "api", p.id)
    let listed = try await api.spaces().first { $0.id == sp.id }?.projects?.map(\.id) ?? []
    check("the new project is in the Space's projects", listed.contains("api"), listed.joined(separator: ","))
    var closed = [sp.closed]
    for on in [true, false] {
      closed.append(try await api.setSpaceClosed(sp.id, on).closed)
      closed.append(try await api.spaces().first { $0.id == sp.id }?.closed)
    }
    check("the phone closes a Space to other Spaces and opens it", closed == [false, true, true, false, false], "\(closed)")
  } catch {
    check("New Space and project from the phone", false, "\(error)")
  }
  for (root, code) in [("~", "too_broad"), ("~/work/phone-space", "exists"), ("work", "bad_root")] {
    do {
      _ = try await api.createSpace(title: "Again", root: root)
      check("New Space refuses \(root)", false, "created")
    } catch let e as APIError {
      check("New Space refuses \(root): \(code), with the Mac's words", e.code == code && !(e.message ?? "").isEmpty && (code != "exists" || e.spaceId == "phone-space"),
        "\(e.code ?? "") \(e.message ?? "")")
    } catch {
      check("New Space refuses \(root)", false, "\(error)")
    }
  }
  // (the sheet shows the message; name_taken makes it try "-2"). A chat is not started here: the scratch Mac has no
  // New chat from the phone: POST /api/agents goes through the session, and the Mac's refusal comes back with its code
  // Space with a folder, and starting one runs `claude`.
  do {
    _ = try await api.createAgent(["spaceId": "e2e-missing", "name": "from-phone", "agentKind": "claude"])
    check("a new chat from the phone reaches POST /api/agents", false, "created in a Space that doesn't exist")
  } catch let e as APIError {
    check("a new chat from the phone reaches POST /api/agents; a refusal comes back with its code", e.status == 400 && e.code == "bad_space",
      "\(e.status) \(e.code ?? "")")
  } catch {
    check("a new chat from the phone reaches POST /api/agents", false, "\(error)")
  }
  do {
    let accounts = try await api.accounts()
    let may = try await api.permissions(spaceId: "phone-space")
    check(
      "New chat's lists: the accounts with their agent, and Ask, Auto and Full Access with the computer's default",
      accounts.contains { $0.agent == "claude" && $0.id != nil } && may.choice("claude")?.modes == ["ask", "auto", "full"] && may.choice("claude")?.mode != nil,
      "\(accounts.count) accounts, \(may.choice("claude")?.mode ?? "no default")")
  } catch {
    check("New chat's lists: accounts and permissions", false, "\(error)")
  }
  // A folder the agent has not trusted yet (the stand-in `claude --bg` of scripts/e2e.mjs refuses it): 409 untrusted
  // with that folder, POST /api/trust through the same session, then the same New chat again starts it.
  do {
    let body: [String: Any] = ["spaceId": "phone-space", "name": "trust-me", "agentKind": "claude"]
    var refused: APIError?
    do { _ = try await api.createAgent(body) } catch let e as APIError { refused = e }
    check(
      "New chat in a folder the agent doesn't trust: 409 untrusted with that folder",
      refused?.isUntrusted == true && (refused?.path ?? "").hasSuffix("/work/phone-space"),
      "\(refused?.status ?? 0) \(refused?.code ?? "") \(refused?.path ?? "")")
    if let e = refused, e.isUntrusted, let path = e.path {
      try await api.trust(path: path, agentKind: e.agent ?? "claude")
      let chat = try await api.createAgent(body)
      check("Trust and Start: POST /api/trust through the session, then New chat again starts the chat", chat.name == "trust-me", "\(chat.id) \(chat.name ?? "")")
      // that chat makes another with a first message (`orbit new`): the phone reads the team from the Mac's graph
      let before = Date().timeIntervalSince1970 * 1000 - 60_000
      let helper = try await api.createAgent(body.merging(["name": "team-helper", "prompt": "TEAM", "parent": chat.id, "from": chat.id]) { _, b in b })
      let links = try await api.teamLinks()
      let team = Team.all(try await api.agents(), links ?? []).first
      check("the Map's team from the Mac: who leads, the helper, when it was asked",
        team?.id == chat.id && team?.helpers.map(\.id) == [helper.id] && (team?.helpers.first?.asked ?? 0) > before, "\(links?.count ?? -1) link(s)")
    }
  } catch {
    check("Trust and Start through the session", false, "\(error)")
  }
  // Branch… from the phone: POST /api/agents/:id/branch through the session; a chat the Mac doesn't know is refused.
  do {
    _ = try await api.branchAgent("e2e-missing-chat", name: "try-b")
    check("Branch… from the phone reaches POST /api/agents/:id/branch", false, "branched a chat that doesn't exist")
  } catch let e as APIError {
    check("Branch… from the phone reaches POST /api/agents/:id/branch; a refusal comes back with its code", e.status == 404 && e.code == "not_found",
      "\(e.status) \(e.code ?? "")")
  } catch {
    check("Branch… from the phone reaches POST /api/agents/:id/branch", false, "\(error)")
  }
  do {
    try await api.call("GET", "/api/nope")
    check("errors come back with their status", false)
  } catch let e as APIError {
    check("errors come back with their status", e.status == 404, "\(e.status)")
  } catch {
    check("errors come back with their status", false, "\(error)")
  }
  let sock = c.socket("/ws/events")
  var first: String?
  sock.onText = { if first == nil { first = $0 } }
  for _ in 0..<60 where first == nil { try? await Task.sleep(for: .milliseconds(100)) }
  check("WebSocket through the session: /ws/events streams the chats", first?.contains("\"type\":\"agents\"") == true)
  sock.close()

  // A chat's terminal (the stand-in `claude attach` of scripts/e2e.mjs): its screen as bytes at the phone's size,
  // keys typed into it, a resize; then what "/" lists for that chat.
  if let chat = (try? await api.agents())?.first(where: { $0.name == "e2e-term" }) {
    let term = api.terminal(chat.id, cols: 48, rows: 20)
    var screen = Data()
    term.onData = { screen.append($0) }
    func wait(for text: String) async -> Bool {
      for _ in 0..<80 {
        if String(decoding: screen, as: UTF8.self).contains(text) { return true }
        try? await Task.sleep(for: .milliseconds(100))
      }
      return false
    }
    let attached = await wait(for: "attached 48x20")
    term.send("hi\r")
    let typed = await wait(for: #"got "hi\r""#)
    term.send(#"{"type":"resize","cols":60,"rows":24}"#)
    let resized = await wait(for: "resized 60x24")
    let text = String(decoding: screen, as: UTF8.self)
    check(
      "a chat's terminal through the session: its screen at the phone's size (bytes: ⏺ and colours), keys, a resize",
      chat.attachable == true && attached && typed && resized && text.contains("\u{23FA}") && text.contains("\u{1B}[32m"),
      text.replacingOccurrences(of: "\u{1B}", with: "␛").replacingOccurrences(of: "\r\n", with: " ⏎ ").suffix(160).description)
    term.close()
    do {
      let commands = try await api.commands(chat.id)
      check(
        "what \"/\" lists for a chat: its built-in commands, with what they take",
        commands.contains { $0.name == "compact" && $0.kind == "builtin" && $0.args == "[instructions]" }, "\(commands.count) commands")
    } catch {
      check("what \"/\" lists for a chat", false, "\(error)")
    }
    await fileLinksE2E(api, chat)
    // the stand-in chat's folder as a Space
    if let root = chat.cwd { await proactiveE2E(c, chat, root: root) }
  } else {
    check("a chat's terminal through the session", false, "the stand-in chat e2e-term is not listed")
  }
  // Notifications: register a token and a key, then a test goes out (e2e.mjs: a stand-in Apple behind the relay)
  do {
    try await api.registerPush(token: String(repeating: "e2", count: 32), topic: "app.example.real", sandbox: true, key: Data((0..<32).map { _ in UInt8.random(in: 0...255) }))
    let sent = try await api.testPush()
    try await api.unregisterPush()
    let none = try await api.testPush()
    check("notifications: the phone registers, a test reaches Apple, turning them off stops them", sent == 1 && none == 0, "sent \(sent), then \(none)")
  } catch {
    check("notifications: the phone registers, a test reaches Apple, turning them off stops them", false, "\(error)")
  }
  c.stop()

  // the stored pairing works again (the app's next start)
  guard let p = paired else { return }
  let again = RelayClient(pairing: p)
  again.consent = allowed
  again.start()
  await again.whenSettled(timeout: .seconds(15))
  check("the next start uses the stored token", again.state == .ready, again.state.rawValue)
  again.stop()
  let thief = RelayClient(base: offer.base, hostId: offer.hostId, key: offer.key, auth: .pair(secret: offer.secret, label: "Thief"))
  thief.start()
  await thief.whenSettled(timeout: .seconds(15))
  check(
    "the QR secret works once", thief.state == .failed && ["offer_expired", "bad_secret"].contains(thief.error ?? ""),
    "\(thief.state.rawValue) \(thief.error ?? "")")
  thief.stop()
  if let second { await machinesE2E(first: p, link: second, consent: allowed) }
}

/// Wait up to `seconds` for a condition the relay sessions reach by themselves.
@MainActor
func until(_ seconds: Double, _ ok: () -> Bool) async -> Bool {
  let end = Date(timeIntervalSinceNow: seconds)
  while !ok() && Date() < end { try? await Task.sleep(for: .milliseconds(200)) }
  return ok()
}

/// Two machines on one phone (SPEC.md "iPhone app: several machines"): the scratch Mac and a headless server
/// (scripts/e2e.mjs), each through the relay with its own pairing. The second one's ids carry its suffix both ways;
/// when it goes away the Mac still answers, and it comes back by itself. Lines starting with "@@" ask e2e.mjs to stop
/// and start the server.
@MainActor
func machinesE2E(first: Pairing, link: String, consent: AIConsent) async {
  guard let offer = Offer.parse(link) else { return check("the second machine's link parses", false, link) }
  let mac = RelayClient(pairing: first)
  mac.consent = consent
  mac.start()
  let server = RelayClient(base: offer.base, hostId: offer.hostId, key: offer.key, auth: .pair(secret: offer.secret, label: "iPhone"))
  server.consent = consent
  server.start()
  await mac.whenSettled(timeout: .seconds(15))
  await server.whenSettled(timeout: .seconds(15))
  check("one phone, two machines: the Mac and a headless server, each through the relay", mac.state == .ready && server.state == .ready,
    "\(mac.state.rawValue), \(server.state.rawValue) \(server.error ?? "")")
  let suffix = MachineId.suffix(offer.hostId)
  let a = RealAPI(relay: mac)
  let b = RealAPI(relay: server, suffix: suffix)
  do {
    let (macChats, serverChats) = try await (a.agents(), b.agents())
    let space = try await b.createSpace(title: "Server work", root: "~/server-work")
    let spaces = try await b.spaces()
    let merged = MachineMerge.agents([(nil, macChats.map { $0.offMachine(nil) }), (suffix, serverChats.map { $0.offMachine(suffix) })])
    check("the server's chats and Spaces carry its suffix; the Mac's don't; one list holds both",
      !serverChats.isEmpty && serverChats.allSatisfy { $0.id.hasSuffix(suffix) } && macChats.allSatisfy { !$0.id.contains("~") }
        && space.id.hasSuffix(suffix) && spaces.contains { $0.id == space.id } && merged.count == macChats.count + serverChats.count,
      "\(merged.map(\.id))")
    if let chat = serverChats.first {
      let page = try await b.messages(chat.id)
      check("a call with the suffixed id reaches the server's own chat", page.agentId == MachineId.strip(chat.id, suffix), page.agentId ?? "-")
    }
    let body: [String: Any] = ["spaceId": space.id, "agentKind": "codex", "name": "update-test"]
    do {
      _ = try await b.createAgent(body)
      check("the old Codex asks before starting", false)
    } catch let e as APIError where e.canAskToLaunch(after: nil) {
      guard let id = e.updateId else { throw e }
      try await b.updateCodex(id)
      let chat = try await b.createAgent(body)
      try await b.resume(chat.id)
      check("the phone updates Codex on the second machine and can resume its chat", chat.attachable == true && chat.id.hasSuffix(suffix))
    }
  } catch {
    check("the server through its own session", false, "\(error)")
  }
  print("@@ stop-server")
  fflush(stdout)
  let away = await until(20) { server.state == .waiting && mac.state == .ready }
  check("the server goes away: its session waits for it, the Mac still answers", away, "\(server.state.rawValue), \(mac.state.rawValue)")
  print("@@ start-server")
  fflush(stdout)
  let back = await until(40) {
    if server.state != .ready { server.kick() }
    return server.state == .ready
  }
  var count = -1
  if back { count = (try? await b.spaces().count) ?? -1 }
  check("the server comes back: the same pairing reconnects and its Spaces load again", back && count > 0, "\(server.state.rawValue), \(count) spaces")
  mac.stop()
  server.stop()
}

// Several machines on one phone (RealKit Machines.swift): ids of the machines after the first get "~" + 8 characters
// of their hostId, as a Mac hub gives them; a chat a hub passes on is left out when the phone reaches its machine too.
@MainActor func machineChecks() {
  func agent(_ json: String) -> Agent { try! JSONDecoder().decode(Agent.self, from: Data(json.utf8)) }
  func space(_ json: String) -> Space { try! JSONDecoder().decode(Space.self, from: Data(json.utf8)) }
  let suffix = MachineId.suffix("HoMeLaB0abcdefghijklmn")
  let a = agent(#"{"id":"0e2e-1","spaceId":"acme","branchOf":"0e2e-0","status":"idle","name":"api"}"#)
  let b = a.onMachine(suffix)
  check("a machine's chat: id, Space and branch get its suffix; the rest stays", suffix == "~HoMeLaB0" && b.id == "0e2e-1~HoMeLaB0"
    && b.spaceId == "acme~HoMeLaB0" && b.branchOf == "0e2e-0~HoMeLaB0" && b.name == "api" && b.status == "idle" && a.onMachine(nil) == a, b.id)
  check("the first machine's ids stay as they are; a suffix comes off once", MachineId.strip("x~HoMeLaB0", suffix) == "x"
    && MachineId.strip("x", suffix) == "x" && MachineId.strip("x~HoMeLaB0", nil) == "x~HoMeLaB0"
    && MachineId.machine(of: "x~HoMeLaB0") == "HoMeLaB0" && MachineId.machine(of: "0e2e-1") == nil)
  let other = space(#"{"id":"other","title":"Other","virtual":true}"#).onMachine(suffix)
  check("each machine has its own Other", other.id == "other~HoMeLaB0" && other.isOther)
  // The Mac (first) is a hub that also passes on the homelab's chats; the phone reaches the homelab itself too.
  let macChats = [agent(#"{"id":"m1","status":"idle"}"#), agent(#"{"id":"h1~HoMeLaB0","machine":"HoMeLaB0","status":"working"}"#),
    agent(#"{"id":"c1~CoDeR000","machine":"CoDeR000","status":"idle"}"#)]
  let labChats = [agent(#"{"id":"h1","status":"working"}"#)]
  let merged = MachineMerge.agents([(nil, macChats), (suffix, labChats)]).map(\.id)
  check("one list: a chat the hub passes on shows once, from the machine itself; others through the hub stay",
    merged == ["m1", "c1~CoDeR000", "h1~HoMeLaB0"], merged.joined(separator: ", "))
}

/// The chat's live line and the reply shown as if typed (ChatText), and Select Text's text.
func journalHomeChecks() {
  let note = { (id: String, project: String?) in Note(id: id, title: id, text: "", createdAt: 0, spaceId: "northwind", projectId: project) }
  let titles = ["atlas": "atlas", "billing": "billing", "docs": "docs", "old": "archive"]
  let title = { (id: String) in titles[id] ?? id }
  let order = ["docs", "atlas", "billing"]  // the Spaces tab's: the newest chat first
  let notes = [note("1", nil), note("2", "billing"), note("3", "old"), note("4", "docs")]
  let places = JournalHome.places(notes, order: order, title: title)
  check("AJournal: a Space's projects with notes in the Spaces tab's order, others by name, General last", places == ["docs", "billing", "old", nil], "\(places)")
  let after = JournalHome.places([note("5", "billing")] + notes, order: order, title: title)
  check("AJournal: a new note moves no project", after == places, "\(after)")

  let utc = TimeZone(identifier: "UTC")!
  let day = { (s: String) in try! Date(s + "T12:00:00Z", strategy: .iso8601) }
  let seen = ["2025-12-30", "2026-01-02", "2026-01-05", "2026-01-05", "2026-01-14"].map(day)
  let now = JournalHome.insights(seen, now: day("2026-01-16"), timeZone: utc)
  check("Insights: weeks in a row across the new year, this year's notes and days", now == .init(weeks: 3, notes: 4, days: 3), "\(now)")
  let next = JournalHome.insights(seen, now: day("2026-01-20"), timeZone: utc)
  check("Insights: a new week without a note yet keeps the row, the one after ends it",
    next.weeks == 3 && JournalHome.insights(seen, now: day("2026-01-27"), timeZone: utc).weeks == 0, "\(next)")
  check("Insights: none without notes", JournalHome.insights([], now: day("2026-01-16"), timeZone: utc) == .init())
}

func chatTextChecks() {
  let page = try? JSONDecoder().decode(MessagesPage.self, from: Data(#"{"messages":[],"live":{"detail":"Running npm test"}}"#.utf8))
  let idle = try? JSONDecoder().decode(MessagesPage.self, from: Data(#"{"messages":[],"live":null}"#.utf8))
  check("a page says what a working chat does now", page?.live?.detail == "Running npm test" && idle != nil && idle?.live == nil)
  let text = "Here is the plan: add a passkeys table, then register and verify with the server library."
  let total = ChatText.revealDuration(text.count)
  let half = ChatText.revealed(text, elapsed: total / 2)
  check(
    "a reply that arrives whole is typed out in whole words, then shown whole",
    ChatText.revealed(text, elapsed: 0).isEmpty && text.hasPrefix(half) && half.count > 10 && half.count < text.count
      && (half.last.map { !$0.isWhitespace } ?? false) && text[text.index(text.startIndex, offsetBy: half.count)].isWhitespace
      && ChatText.revealed(text, elapsed: total) == text,
    half)
  check(
    "a reply comes out at 40 characters a second at least, within half a second however long",
    ChatText.revealDuration(4) == 0.1 && ChatText.revealDuration(300) == 0.5 && ChatText.revealDuration(20000) == 0.5)
  check(
    "only a lone new reply comes out as it arrives; a burst or a tool step shows whole",
    ChatText.toReveal([.init(id: "r", revealable: true)]) == "r"
      && ChatText.toReveal([.init(id: "a", revealable: true), .init(id: "b", revealable: true)]) == nil
      && ChatText.toReveal([.init(id: "t", revealable: false)]) == nil && ChatText.toReveal([]) == nil)
  let sel = ChatText.forSelection("Run this:\n\n```sh\nnpm test\n```\n\nThen **ship** it.\n")
  check("Select Text offers the message without its code fences", sel == "Run this:\n\nnpm test\n\nThen **ship** it.", sel)
}

let args = CommandLine.arguments
do {
  if args.count >= 3 && args[1] == "e2e" {
    await e2e(args[2], second: args.count >= 4 ? args[3] : nil)
  } else {
    try offline()
    feedbackMailChecks()
    machineChecks()
    attachmentChecks()
    fileLinkChecks()
    await fileLinkCacheChecks()
    await consentChecks()
    chatTextChecks()
    proactiveChecks()
    journalHomeChecks()
    teamChecks()
  }
} catch {
  check("no exception", false, "\(error)")
}
print(failures == 0 ? "\nall passed" : "\n\(failures) failed")
exit(failures == 0 ? 0 : 1)
