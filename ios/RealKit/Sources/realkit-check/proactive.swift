// The proactive layer (RealKit Proactive.swift): the Mac's picture and older answers, the orb, the answers' bodies;
// and, in e2e, a look, its moment and the answers through the relay against a scratch Mac whose stand-in `claude`
// is the model (scripts/e2e.mjs).
import Foundation
import RealKit

private func moment(_ id: String, _ kind: String, space: String = "acme", chat: String? = nil, status: String = "shown", action: String = "send", at: Double = 0, more: String = "") -> String {
  """
  {"id":"\(id)","kind":"\(kind)","spaceId":"\(space)","projectId":null,"agentId":\(chat.map { "\"\($0)\"" } ?? "null"),"title":"T \(id)","why":"w","evidence":"e",
   "draft":"d","action":"\(action)","status":"\(status)","createdAt":\(Int(at)),"shownAt":\(Int(at)),"confidence":0.5,"model":"x"\(more)}
  """
}

func proactiveChecks() {
  let now = Date(timeIntervalSince1970: 1_800_000_000)
  let ms = now.timeIntervalSince1970 * 1000
  var utc = Calendar(identifier: .gregorian)
  utc.timeZone = TimeZone(identifier: "UTC")!
  let hour = utc.component(.hour, from: now)  // 8
  let json = """
    {"spaces":{"acme":"high","side":"light","personal":"off"},"projects":{"acme/api":"off","acmeish/x":"high"},"muted":{"side":["owed"]},"quiet":{"from":22,"to":9},
     "learned":{"acme/owed":{"useful":0.5,"n":1}},"looking":[],"today":{"date":"2027-01-15","spaces":{"acme":{"looks":3,"costUsd":0.01}}},
     "moments":[\(moment("m1", "unfinished", chat: "c1", at: ms - 60_000)),\(moment("m2", "owed", chat: "c2", action: "draft", at: ms - 30_000)),
      \(moment("m3", "idea", action: "new_chat", at: ms - 90_000)),\(moment("m4", "next_step", chat: "c4", status: "snoozed", at: ms, more: ",\"snoozedUntil\":\(Int(ms + 1000))")),
      \(moment("m5", "unfinished", chat: "c5", status: "accepted", at: ms, more: ",\"answer\":\"sent\",\"answeredAt\":\(Int(ms - 3_600_000))")),
      \(moment("m6", "unfinished", chat: "c6", status: "accepted", at: ms, more: ",\"answer\":\"sent\",\"answeredAt\":\(Int(ms - 3 * 3_600_000))")),
      \(moment("m7", "a_new_kind", chat: "c7", status: "resolved", at: ms))]}
    """
  guard var p = Proactive.picture(Data(json.utf8)) else { return check("proactive: the Mac's picture", false, "does not decode") }
  check(
    "proactive: the Mac's picture: levels, the moment of a chat, what waits (newest first), comes later and was answered",
    p.level("acme") == .high && p.level("personal") == .off && p.level("unknown") == .off && p.waiting.map(\.id) == ["m2", "m1", "m3"]
      && p.moment(in: "c1")?.id == "m1" && p.moment(in: "c4") == nil && p.moment(in: "c7") == nil && p.later.map(\.id) == ["m4"]
      && p.answered.map(\.id) == ["m5", "m6"] && p.today?.spaces["acme"]?.looks == 3 && p.ownLevels("acme").map(\.projectId) == ["api"],
    p.waiting.map(\.id).joined(separator: ","))
  check("proactive: a chat asks how useful a Yes was for two hours", p.toRate(in: "c5", now: now)?.id == "m5" && p.toRate(in: "c6", now: now) == nil && p.toRate(in: "c1", now: now) == nil)
  let first = #"{"levels":{"spaces":{},"projects":{}},"suggestions":[],"learned":{}}"#
  let bare = Proactive.picture(Data(#"{"spaces":{},"moments":[]}"#.utf8))
  check(
    "proactive: a Mac with the first version, or an answer that is not this layer's, has no picture (no orb); one with fewer fields has",
    Proactive.picture(Data(first.utf8)) == nil && Proactive.picture(Data("<!doctype html>".utf8)) == nil && Proactive.picture(Data()) == nil
      && bare?.orb(now: now, calendar: utc) == .off && bare?.waiting.isEmpty == true)

  // the orb
  var states = [p.orb(now: now, calendar: utc)]  // moments wait, also in the quiet hours
  p.looking = ["acme"]
  states.append(p.orb(now: now, calendar: utc))
  p.looking = []
  let all = p.moments
  p.moments = []
  states.append(p.orb(now: now, calendar: utc))
  p.quiet = .init(from: 9, to: 12)
  states.append(p.orb(now: now, calendar: utc))
  p.quiet = nil
  (p.spaces, p.projects) = (["acme": "off"], ["acme/api": "light"])
  states.append(p.orb(now: now, calendar: utc))
  p.projects = [:]
  states.append(p.orb(now: now, calendar: utc))
  check("proactive: the orb says moments wait, a look runs, quiet hours, nothing waits (also with only a project on), off", states == [.has, .looking, .paused, .quiet, .quiet, .off], states.map(\.rawValue).joined(separator: " "))
  let night = Proactive.Quiet(from: 22, to: 9), day = Proactive.Quiet(from: 12, to: 14)
  check("proactive: quiet hours over midnight and within a day", hour == 8 && [22, 23, 0, 8].allSatisfy(night.contains(hour:)) && ![9, 21].contains(where: night.contains(hour:)) && day.contains(hour: 12) && !day.contains(hour: 14))
  p.moments = all
  check(
    "proactive: the sheet opens on the home's Space if something waits there, else on the first where something waits",
    p.startSpace(["side", "acme"], chosen: "side") == "acme" && p.startSpace(["side", "acme"], chosen: nil) == "acme" && p.startSpace(["side"], chosen: "side") == "side"
      && p.startSpace([], chosen: "side") == nil)

  // the answers
  let morning = LaterChoice.all(now: now, quiet: .init(from: 22, to: 7), calendar: utc), evening = LaterChoice.all(now: now.addingTimeInterval(10 * 3600), quiet: nil, calendar: utc)
  check(
    "proactive: Later offers an hour, this evening (before 17:00) and the morning the quiet hours end",
    morning.map(\.title) == ["In 1 Hour", "This Evening", "Tomorrow Morning"] && utc.component(.hour, from: morning[1].at) == 18 && utc.component(.hour, from: morning[2].at) == 7
      && evening.map(\.title) == ["In 1 Hour", "Tomorrow Morning"] && utc.component(.hour, from: evening[1].at) == 9 && evening[1].at > now.addingTimeInterval(20 * 3600))
  let bodies = [MomentAnswer.yes(edit: false), .yes(edit: true), .started("c9"), .later(now), .no("mute"), .rate(0), .comment("x"), .seen].map {
    $0.verb + String(decoding: try! JSONSerialization.data(withJSONObject: $0.body), as: UTF8.self)
  }
  check(
    "proactive: the answers as the Mac takes them",
    bodies == ["yes{}", #"yes{"edit":true}"#, #"yes{"started":"c9"}"#, "later{\"until\":\(Int(ms))}", #"no{"reason":"mute"}"#, #"feedback{"rating":0}"#, #"feedback{"comment":"x"}"#, "seen{}"], bodies.joined(separator: " "))
  let byId = Dictionary(uniqueKeysWithValues: all.map { ($0.id, $0) })
  check(
    "proactive: Yes says what it does; Edit first only where it would send; a kind this app does not know still has a name",
    byId["m1"]?.yesLabel == "Yes, send" && byId["m1"]?.canEdit == true && byId["m2"]?.yesLabel == "Yes, type it" && byId["m2"]?.canEdit == false && byId["m3"]?.yesLabel == "Yes, new chat…"
      && byId["m7"]?.kindName == "A New Kind" && byId["m5"]?.answerName == "Sent")
  let look = { (s: String) in (try? JSONDecoder().decode(MomentLook.self, from: Data(s.utf8)))?.text ?? "?" }
  check(
    "proactive: a look says what it found, or why there was none",
    look("{\"moments\":[\(moment("m1", "idea"))]}") == "Found 1 moment." && look(#"{"moments":[],"silentReason":"All handled."}"#) == "All handled."
      && look(#"{"skipped":"budget_91pct","moments":[]}"#).contains("80%") && look(#"{"skipped":"judge_failed: x","moments":[]}"#) == "No look this time.")
  // several machines: the same Space and chat ids on two of them
  let other = Proactive(spaces: ["acme": "light"], projects: ["acme/api": "high"], quiet: nil, moments: [byId["m1"]!], today: .init(spaces: ["acme": .init(looks: 1, costUsd: 0)]), looking: ["acme"])
  var home = other
  (home.looking, home.quiet) = ([], night)
  let both = MachineMerge.proactive([(nil, home), ("~hostB000", other), ("~hostC000", nil)])
  check(
    "proactive: two machines make one picture: each moment in the chat of its own, levels and looks by machine; quiet hours only when all agree",
    Set(both?.waiting.compactMap(\.agentId) ?? []) == ["c1", "c1~hostB000"] && both?.moment(in: "c1~hostB000")?.spaceId == "acme~hostB000" && both?.level("acme~hostB000") == .light
      && both?.ownLevels("acme~hostB000").map(\.projectId) == ["api"] && both?.looking == ["acme~hostB000"] && both?.today?.spaces["acme~hostB000"]?.looks == 1 && both?.quiet == nil
      && MachineMerge.proactive([(nil, home), ("~hostB000", home)])?.quiet == night && MachineMerge.proactive([(nil, nil), ("~hostB000", nil)]) == nil
      && MomentPlan(action: "new_chat", agentId: nil, spaceId: "acme", projectId: "api", draft: nil, name: nil).onMachine("~hostB000").spaceId == "acme~hostB000")
  // the notification: which chat, and that it is about a moment (the extension's words, or opened here)
  check("proactive: a moment's notification names its chat and kind", PushBox.kind(["agentId": "c1", "kind": "moment"], key: nil) == "moment" && PushBox.kind(["agentId": "c1"], key: nil) == nil)
}

/// Two looks at the scratch Space and every answer, through the session. The stand-in model finds something to finish
/// by hand and an idea, then a message to send (e2e.mjs checks what reached the chat).
/// The Mac stands for a second machine here: every id on this side carries its suffix, none on the Mac's.
@MainActor
func proactiveE2E(_ c: RelayClient, _ first: Agent, root: String) async {
  let api = RealAPI(relay: c, suffix: "~e2e00000")
  let chat = first.onMachine(api.suffix)
  do {
    let empty = try await api.proactive()
    check("proactive e2e: a Mac with the layer on and no Space chosen: the orb is off", empty?.orb() == .off, "\(empty?.spaces ?? [:])")
    let space = try await api.createSpace(title: "Acme", root: root)
    let events = c.socket("/ws/events")
    var frames: [Proactive] = []
    struct Frame: Decodable { let type: String; let proactive: Proactive? }
    events.onText = { if let p = (try? JSONDecoder().decode(Frame.self, from: Data($0.utf8)))?.proactive { frames.append(p.onMachine("~e2e00000")) } }
    func frame(_ ok: (Proactive) -> Bool) async -> Bool {
      for _ in 0..<80 {
        if frames.contains(where: ok) { return true }
        try? await Task.sleep(for: .milliseconds(100))
      }
      return false
    }
    try await api.setProactiveQuiet(nil)
    try await api.setProactiveLevel(space.id, .high)
    check("proactive e2e: the level and the quiet hours change on the Mac; every window hears of it", await frame { $0.level(space.id) == .high && $0.quiet == nil })
    let look = try await api.proactiveLook(space.id)
    guard let p = try await api.proactive(), let owed = p.waiting.first(where: { $0.kind == "owed" }),
      let idea = p.waiting.first(where: { $0.kind == "idea" })
    else { return check("proactive e2e: a look finds moments", false, look.text) }
    let shown = await frame { $0.waiting.count == 2 }
    check(
      "proactive e2e: a look finds moments; they come with the events, in their chat, an idea without one",
      look.text == "Found 2 moments." && shown && p.orb() == .has && owed.agentId == chat.id && idea.agentId == nil && p.today?.spaces[space.id]?.looks == 1, look.text)

    try await api.answerMoment(owed.id, .seen)
    let later = try await api.answerMoment(owed.id, .later(Date(timeIntervalSinceNow: 3600))).moment
    check("proactive e2e: seen, then Later: the Mac says when it comes back", later?.status == "snoozed" && later?.seenAt != nil && abs((later?.snoozedUntil ?? 0) / 1000 - Date.now.timeIntervalSince1970 - 3600) < 60)
    let typed = try await api.answerMoment(owed.id, .yes(edit: false)).plan
    check("proactive e2e: a Yes to what you owe only gives the words to finish", typed?.action == "draft" && typed?.draft?.isEmpty == false)

    let plan = try await api.answerMoment(idea.id, .yes(edit: false)).plan
    let waits = try await api.proactive()?.waiting.contains { $0.id == idea.id }
    check("proactive e2e: an idea's Yes is a plan for New chat; the idea waits until the chat starts", plan?.action == "new_chat" && plan?.name == idea.title && plan?.spaceId == space.id && waits == true)
    try await api.answerMoment(idea.id, .no("mute"))
    let muted = try await api.proactive()
    try await api.unmuteProactive(space.id, kind: "idea")
    let unmuted = try await api.proactive()
    check("proactive e2e: No More Here keeps the kind out, and it can be turned on again", muted?.muted?[space.id] == ["idea"] && unmuted?.muted?[space.id]?.isEmpty != false)

    // the connection drops during a Yes and the user taps it again: the message is sent once
    let next = try await api.proactiveLook(space.id)
    guard let send = try await api.proactive()?.waiting.first(where: { $0.kind == "next_step" }) else {
      return check("proactive e2e: the next look finds a step to send", false, next.text)
    }
    async let one = api.answerMoment(send.id, .yes(edit: false))
    async let two = api.answerMoment(send.id, .yes(edit: false))
    var plans: [String] = [], refused: [String] = []
    do { plans.append(try await one.plan?.action ?? "") } catch let e as APIError { refused.append(e.code ?? "") }
    do { plans.append(try await two.plan?.action ?? "") } catch let e as APIError { refused.append(e.code ?? "") }
    check("proactive e2e: Yes sends the message; a second one on its heels is refused", plans == ["send"] && refused.count == 1 && ["answering", "answered"].contains(refused[0]), "\(plans) \(refused)")
    let rated = try await api.answerMoment(send.id, .rate(4)).moment
    check("proactive e2e: the answered moment takes a rating", rated?.rating == 4 && rated?.status == "accepted" && rated?.answer == "sent")
    // a look that finds nothing: "Looking…" comes and goes, the day's count grows
    frames = []
    let none = try await api.proactiveLook(space.id)
    let began = await frame { $0.looking == [space.id] }, ended = await frame { $0.looking?.isEmpty == true && $0.today?.spaces[space.id]?.looks == 3 }
    check("proactive e2e: a look without a find says so, and the Mac says when it is over", none.text == "All handled." && began && ended, none.text)
    try await api.setProactiveLevel(space.id, .off)
    check("proactive e2e: off again, nothing waits", await frame { $0.level(space.id) == .off && $0.waiting.isEmpty && $0.orb() == .off })
    events.close()
  } catch {
    check("proactive e2e", false, "\(error)")
  }
}
