// The proactive layer's state on the phone: one picture of it from every paired machine that has it (RealKit
// Proactive.swift, MachineMerge), the answers on their way and what became of them. The Mac decides and remembers; nothing is answered here while it is away, so an answer is
// either on the Mac or the card says it is not.
import RealKit
import SwiftUI

@MainActor
@Observable
final class ProactiveStore {
  /// nil: no paired machine has a proactive layer (an older Real, or turned off there), or none answered yet: no orb.
  private(set) var picture: Proactive?
  /// The orb's sheet.
  var showing = false
  /// Answers on their way, by moment.
  fileprivate(set) var busy: Set<String> = []
  /// Why an answer did not go through, on its card, by moment.
  fileprivate(set) var problems: [String: String] = [:]
  /// Answers a machine did not confirm (moment → machine): its next picture tells whether they went through.
  fileprivate var unsure: [String: String] = [:]
  /// A line in a chat in place of its card: what the answer did.
  fileprivate(set) var said: [String: String] = [:]
  /// Cards folded to one line, and rating lines put away, on this phone.
  var folded: Set<String> = []
  var unrated: Set<String> = []
  /// Messages a Yes typed into a chat's field and not sent yet: they wait there when the chat is opened again.
  var typed: [String: String] = [:]
  /// The chat of a tapped notification about a moment, and when: if the moment is gone by then, the chat says so.
  fileprivate var asked: (chat: String, at: Date)?
  /// When each machine last sent its picture, by the machine part of its ids ("" for the first).
  private var loadedAt: [String: Date] = [:]

  private static func machine(_ id: String) -> String { MachineId.machine(of: id) ?? "" }

  func show(_ new: Proactive?) {
    if new != picture { withAnimation(.snappy) { picture = new } }
  }

  /// A machine sent its picture: what it did not confirm is settled.
  func heard(_ new: Proactive?, from suffix: String?, mac: String) {
    let machine = Self.machine(suffix ?? "")
    loadedAt[machine] = .now
    for (id, m) in unsure where m == machine {
      problems[id] = new?.waiting.contains { $0.id == id } == true ? "\(mac) did not confirm that answer. Look at the chat, then try again." : nil
      unsure[id] = nil
    }
  }

  func reset() {
    (picture, busy, problems, unsure, said, typed, asked, loadedAt, showing) = (nil, [], [:], [:], [:], [:], nil, [:], false)
  }

  func moment(in chat: String) -> Moment? { picture?.moment(in: chat) }

  /// A notification about this chat's moment was tapped: its card opens, also if it was folded.
  func ask(_ chat: String) {
    asked = (chat, .now)
    if let m = moment(in: chat) { folded.remove(m.id) }
  }

  /// The notification's moment was answered meanwhile, or its chat moved on.
  func isGone(in chat: String) -> Bool {
    guard let asked, asked.chat == chat, let at = loadedAt[Self.machine(chat)], at > asked.at else { return false }
    return moment(in: chat) == nil
  }
  func forgetAsked() { asked = nil }

  fileprivate func say(_ text: String, in chat: String?) {
    AccessibilityNotification.Announcement(text).post()
    guard let chat else { return }
    withAnimation(.snappy) { said[chat] = text }
    Task {
      try? await Task.sleep(for: .seconds(4))
      if said[chat] == text { _ = withAnimation(.snappy) { said.removeValue(forKey: chat) } }
    }
  }

  /// The Mac took the answer: the card goes now, its next picture follows.
  fileprivate func apply(_ answer: MomentAnswer, to id: String, plan: MomentPlan?, moment: Moment?) {
    guard var p = picture, let i = p.moments.firstIndex(where: { $0.id == id }) else { return }
    if let moment { p.moments[i] = moment }
    let now = Date.now.timeIntervalSince1970 * 1000
    switch answer {
    case .yes:
      guard let plan, plan.action != "new_chat" else { return }  // an idea waits until its chat starts
      (p.moments[i].status, p.moments[i].answer, p.moments[i].answeredAt) = ("accepted", plan.action == "send" ? "sent" : plan.action, now)
    case .started(let chat):
      (p.moments[i].status, p.moments[i].answer, p.moments[i].answeredAt, p.moments[i].agentId) = ("accepted", "new_chat", now, chat)
    case .later(let at):
      (p.moments[i].status, p.moments[i].snoozedUntil) = ("snoozed", moment?.snoozedUntil ?? at.timeIntervalSince1970 * 1000)
    case .no(let reason):
      (p.moments[i].status, p.moments[i].answer, p.moments[i].answeredAt) = ("dismissed", reason, now)
      if reason == "mute" { p.muted = (p.muted ?? [:]).merging([p.moments[i].spaceId: [p.moments[i].kind]]) { Array(Set($0 + $1)).sorted() } }
    case .rate(let n): p.moments[i].rating = n
    case .comment(let text): p.moments[i].comment = text
    case .seen: p.moments[i].seenAt = p.moments[i].seenAt ?? now
    }
    withAnimation(.snappy) { picture = p }
  }

  /// A change of the settings before the Mac's own picture says so (and all there is in the demo).
  fileprivate func change(_ edit: (inout Proactive) -> Void) {
    guard var p = picture else { return }
    edit(&p)
    withAnimation(.snappy) { picture = p }
  }
}

// MARK: with the Mac

extension AppModel {
  /// The machine of a Space or chat does not answer now: nothing can be answered there. nil: none of the machines with
  /// the layer does; the orb is dimmed and the sheet says so.
  func proactiveAway(_ id: String?) -> Bool {
    #if DEBUG
      if isDemo, Fixtures.proactiveState == "away" { return true }
    #endif
    if isDemo { return id != nil && machineInfo(for: id)?.online == false }
    guard let id else { return !machines.contains { $0.proactive != nil && $0.isReady } }
    return !isReady(for: id)
  }
  /// The machine's name, for a Space or chat on it.
  func proactiveMac(_ id: String?) -> String {
    isDemo ? machineInfo(for: id)?.name ?? Fixtures.pairing.mac ?? "Your Mac" : machineName(for: id)
  }
  var proactiveAwayTitle: String {
    let names = machines.filter { $0.proactive != nil }.map(\.name)
    return names.count > 1 ? "Your computers are offline" : "\(names.first ?? proactiveMac(nil)) is offline"
  }
  func proactiveAwayText(_ id: String) -> String { "\(proactiveMac(id)) is offline. Answer when it is back." }

  /// Whether a Space's machine has the layer: only those Spaces are in the sheet.
  func hasProactive(_ spaceId: String) -> Bool { isDemo || machine(for: spaceId)?.proactive != nil }

  /// The quiet hours, each machine's own; its name when there are several. `id` goes to `setProactiveQuiet`.
  struct MachineQuiet: Identifiable {
    let id: String
    let name: String?
    let quiet: Proactive.Quiet?
  }
  var proactiveQuiets: [MachineQuiet] {
    if isDemo { return [MachineQuiet(id: "", name: nil, quiet: proactive.picture?.quiet)] }
    let with = machines.filter { $0.proactive != nil }
    return with.map { MachineQuiet(id: $0.suffix ?? "", name: with.count > 1 ? $0.name : nil, quiet: $0.proactive?.quiet) }
  }
  func proactiveQuiet(_ spaceId: String) -> Proactive.Quiet? {
    isDemo ? proactive.picture?.quiet : machine(for: spaceId)?.proactive?.quiet
  }

  func loadProactive(_ m: Machine?) async {
    guard !isDemo, let m, let api = m.rawAPI else { return }
    do { take(try await api.proactive(), from: m) } catch {}  // no connection: what was known stays
  }

  /// A machine's picture, as it gives it.
  func take(_ new: Proactive?, from m: Machine) {
    m.proactive = new
    proactive.heard(new, from: m.suffix, mac: m.name)
    rebuildProactive()
  }

  /// The one picture from every machine's.
  func rebuildProactive() {
    guard !isDemo else { return }
    proactive.show(MachineMerge.proactive(machines.map { ($0.suffix, $0.proactive) }))
  }

  /// An answer to a moment. A Yes comes back with its plan; nil when it did not go through (the card says why).
  @discardableResult
  func answer(_ mo: Moment, _ answer: MomentAnswer) async -> MomentPlan? {
    let store = proactive
    guard !store.busy.contains(mo.id) else { return nil }
    store.problems[mo.id] = nil
    let mac = proactiveMac(mo.spaceId)
    if proactiveAway(mo.spaceId) {
      if answer != .seen { store.problems[mo.id] = proactiveAwayText(mo.spaceId) }
      return nil
    }
    if answer != .seen { store.busy.insert(mo.id) }
    defer { store.busy.remove(mo.id) }
    switch answer {
    case .yes(edit: false), .comment: guard await maySend() else { return nil }
    default: break
    }
    do {
      let out = isDemo ? (plan: try await demoPlan(mo, answer), moment: nil) : try await api(for: mo.spaceId)?.answerMoment(mo.id, answer)
      store.apply(answer, to: mo.id, plan: out?.plan, moment: out?.moment)
      if isDemo, case .no("mute") = answer { demoDropDisallowed() }
      confirm(mo, answer)
      return out?.plan
    } catch let e as APIError {
      guard answer != .seen else { return nil }
      store.problems[mo.id] = e.message ?? "\(mac) refused that answer (\(e.status))."
      if e.status == 409 || e.status == 404 {
        await loadProactive(machine(for: mo.spaceId))
        // answered elsewhere, or its chat is gone: the card goes, so the line in its place says it
        if store.picture?.waiting.contains(where: { $0.id == mo.id }) != true { store.say(e.message ?? "That moment is gone.", in: mo.agentId) }
      }
    } catch {
      guard answer != .seen else { return nil }
      store.unsure[mo.id] = MachineId.machine(of: mo.spaceId) ?? ""
      store.problems[mo.id] = "\(mac) did not answer. This card shows whether it went through when the connection is back."
      Task { await loadProactive(machine(for: mo.spaceId)) }
    }
    return nil
  }

  private func confirm(_ mo: Moment, _ answer: MomentAnswer) {
    switch answer {
    case .later(let at):
      // the Mac moves a time inside the quiet hours to their end and says which it took
      let until = proactive.picture?.moments.first { $0.id == mo.id }?.snoozedUntil ?? at.timeIntervalSince1970 * 1000
      proactive.say("Back \(whenLabel(until).lowercasedFirst)", in: mo.agentId)
    case .no("mute"): proactive.say("No more “\(mo.kindName)” in this Space. The orb turns it back on.", in: mo.agentId)
    case .yes(let edit): if !edit, mo.canEdit { AccessibilityNotification.Announcement("Sent").post() }
    default: break
    }
  }

  /// An idea's chat has started (New chat): the Mac takes the idea and asks for its rating in that chat.
  func ideaStarted(_ id: String, chat: String) {
    guard let mo = proactive.picture?.moments.first(where: { $0.id == id }) else { return }
    Task { await answer(mo, .started(chat)) }
  }

  // MARK: settings

  /// nil: done; else why not. The change shows at once and goes back if the Mac refuses it.
  func setProactiveLevel(_ spaceId: String, _ level: ProactiveLevel) async -> String? {
    await changeProactive(spaceId, sends: level != .off) { $0.spaces[spaceId] = level.rawValue } send: { try await $0.setProactiveLevel(spaceId, level) }
  }

  /// `id`: the machine's (MachineQuiet).
  func setProactiveQuiet(_ quiet: Proactive.Quiet?, on id: String) async -> String? {
    if !isDemo, !proactiveAway(id) {
      machine(for: id)?.proactive?.quiet = quiet
      rebuildProactive()
    }
    return await changeProactive(id) { if self.isDemo { $0.quiet = quiet } } send: { try await $0.setProactiveQuiet(quiet) }
  }

  func unmuteProactive(_ spaceId: String, kind: String) async -> String? {
    await changeProactive(spaceId) { $0.muted?[spaceId]?.removeAll { $0 == kind } } send: { try await $0.unmuteProactive(spaceId, kind: kind) }
  }

  /// `sends`: with this change the Mac gives chats and notes to an AI, so it may have to ask first.
  private func changeProactive(_ id: String, sends: Bool = false, _ edit: (inout Proactive) -> Void, send: (RealAPI) async throws -> Void) async -> String? {
    if proactiveAway(id) { return "\(proactiveMac(id)) is offline. Nothing was changed." }
    let before = proactive.picture
    proactive.change(edit)
    if sends, !(await maySend()) {
      if let before { proactive.change { $0 = before } }
      return nil
    }
    if isDemo {
      demoDropDisallowed()
      return nil
    }
    guard let api = api(for: id) else { return nil }
    do {
      try await send(api)
      return nil
    } catch {
      await loadProactive(machine(for: id))
      return (error as? APIError)?.message ?? "\(proactiveMac(id)) did not answer. Nothing was changed."
    }
  }

  /// Look Now: what the look found, or why there was none.
  func proactiveLook(_ spaceId: String) async -> String {
    let mac = proactiveMac(spaceId)
    if proactiveAway(spaceId) { return "\(mac) is offline." }
    guard await maySend() else { return "Nothing was sent." }
    if isDemo {
      proactive.change { $0.looking = [spaceId] }
      try? await Task.sleep(for: .seconds(2))
      proactive.change {
        $0.looking = []
        let d = $0.today?.spaces[spaceId] ?? .init(looks: 0, costUsd: 0)
        $0.today?.spaces[spaceId] = .init(looks: d.looks + 1, costUsd: d.costUsd + 0.0034)
      }
      return "Nothing new: everything recent is handled."
    }
    guard let api = api(for: spaceId) else { return "\(mac) is offline." }
    // the picture after it too: an older Mac says that a look began, but not that one without a find is over
    defer { Task { await loadProactive(machine(for: spaceId)) } }
    do { return try await api.proactiveLook(spaceId).text } catch {
      return (error as? APIError)?.message ?? "\(mac) did not answer. If it looks now, what it finds comes by itself."
    }
  }

  // MARK: demo

  /// The demo's stand-in for the Mac's plan of a Yes: nothing leaves the phone.
  private func demoPlan(_ mo: Moment, _ answer: MomentAnswer) async throws -> MomentPlan? {
    try? await Task.sleep(for: .milliseconds(350))
    guard case .yes(let edit) = answer else { return nil }
    let chat = mo.agentId.flatMap { agent($0) }
    var action = mo.action ?? "send"
    if action == "send", edit || chat?.status == "needs_input" { action = "draft" }
    // as the Mac: sent (a working chat takes it too), the chat works on it and wears Proactive's ring
    if action == "send", let id = chat?.id { demoProactiveSent(id) }
    return MomentPlan(action: action, agentId: mo.agentId, spaceId: mo.spaceId, projectId: mo.projectId, draft: mo.draft, name: mo.agentId == nil ? mo.title : nil)
  }

  /// As the Mac: a moment its Space's level no longer allows, or of a muted kind, goes.
  private func demoDropDisallowed() {
    let kinds: [ProactiveLevel: Set<String>] = [
      .off: [], .light: ["owed", "unfinished"], .medium: ["owed", "unfinished", "next_step"], .high: ["owed", "unfinished", "next_step", "idea"],
    ]
    proactive.change { p in
      let now = p
      p.moments.removeAll { m in
        (m.status == "shown" || m.status == "snoozed")
          && (!kinds[now.level(m.spaceId)]!.contains(m.kind) || now.muted?[m.spaceId]?.contains(m.kind) == true)
      }
    }
  }
}

extension String {
  /// "Tomorrow, 9:00" → "tomorrow, 9:00", inside a sentence; a date ("Mon, Dec 21") stays.
  fileprivate var lowercasedFirst: String {
    hasPrefix("Today") || hasPrefix("Tomorrow") ? prefix(1).lowercased() + dropFirst() : self
  }
}
