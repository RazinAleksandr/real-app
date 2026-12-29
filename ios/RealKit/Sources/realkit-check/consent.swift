// Consent to send to AI services: what needs it and what doesn't, the question and its one answer, the version.
// `consentE2E` is the same against a scratch Mac: held back before, sent once after.
import Foundation
import RealKit

@MainActor
func consentChecks() async {
  // every way something of yours leaves the phone
  let held: [(String, String, String, String?)] = [
    ("a message, an answer, a key", "POST", "/api/agents/a1/send", #"{"text":"hi","submit":true}"#),
    ("a chat with a message", "POST", "/api/agents", #"{"spaceId":"acme","prompt":"Fix it"}"#),
    ("a chat with a name", "POST", "/api/agents", #"{"spaceId":"acme","name":"api"}"#),
    ("a branch with a name", "POST", "/api/agents/a1/branch", #"{"name":"try-b"}"#),
    ("a chat renamed", "PATCH", "/api/agents/a1", #"{"name":"api"}"#),
    ("a photo or file", "POST", "/api/uploads?name=photo.jpg", nil),
    ("a Space", "POST", "/api/spaces", #"{"title":"Acme","root":"~/acme"}"#),
    ("a Space renamed", "PATCH", "/api/spaces/acme", #"{"title":"Acme","closed":true}"#),
    ("a project", "POST", "/api/spaces/acme/projects", #"{"name":"api"}"#),
    ("a note", "POST", "/api/notes", #"{"text":"words"}"#),
    ("a note changed", "PATCH", "/api/notes/n1", #"{"text":"words","remindAt":1}"#),
    ("a note's photo or recording", "POST", "/api/notes/n1/files?name=voice.m4a", nil),
    ("Transcribe, Split, Keep One Note", "POST", "/api/notes/n1/voice", #"{"name":"voice.m4a"}"#),
    ("Place Automatically", "POST", "/api/notes/n1/place", "{}"),
    ("a part of a note", "POST", "/api/notes/n1/for-chat", #"{"text":"words"}"#),
    ("Proactive: Yes", "POST", "/api/proactive/moments/m1/yes", "{}"),
    ("Proactive: a comment", "POST", "/api/proactive/moments/m1/feedback", #"{"comment":"less"}"#),
    ("Proactive: No with a comment", "POST", "/api/proactive/moments/m1/no", #"{"reason":"done","comment":"less"}"#),
    ("Proactive: turned on", "PUT", "/api/proactive/level", #"{"spaceId":"acme","level":"light"}"#),
    ("Proactive: Look Now", "POST", "/api/proactive/run", #"{"spaceId":"acme"}"#),
    ("a route nobody listed", "POST", "/api/something/new", "{}"),
    ("a body on a DELETE", "DELETE", "/api/notes/n1", "{}"),
  ]
  let open = held.filter { !AISharing.needsConsent($0.1, $0.2, body: $0.3) }.map(\.0)
  check("consent: each of the \(held.count) calls that carry something of yours needs it, an unknown one too", open.isEmpty, open.joined(separator: ", "))

  let free: [(String, String, String?)] = [
    ("GET", "/api/agents", nil), ("GET", "/api/notes?limit=5000", nil), ("GET", "/api/files?path=a.md", nil),
    ("POST", "/api/push/apns", #"{"token":"aa"}"#), ("DELETE", "/api/push/apns", nil), ("POST", "/api/push/test", "{}"),
    ("POST", "/api/agents/search", #"{"q":"api"}"#), ("POST", "/api/trust", #"{"path":"/w"}"#),
    ("POST", "/api/agents/a1/seen", "{}"), ("POST", "/api/agents/a1/resume", "{}"), ("POST", "/api/agents/a1/paths", #"{"paths":["a.md"]}"#),
    ("POST", "/api/agents", #"{"spaceId":"acme"}"#), ("POST", "/api/agents/a1/branch", "{}"), ("PATCH", "/api/agents/a1", #"{"pinned":true}"#),
    ("PATCH", "/api/spaces/acme", #"{"closed":true}"#),
    ("PATCH", "/api/notes/n1", #"{"remindAt":null}"#), ("PATCH", "/api/notes/n1", #"{"spaceId":"acme","projectId":null}"#),
    ("POST", "/api/notes/n1/work", #"{"agentId":"a1"}"#), ("POST", "/api/notes/n1/for-chat", "{}"), ("DELETE", "/api/notes/n1/voice?name=v.m4a", nil),
    ("PUT", "/api/proactive/level", #"{"spaceId":"acme","level":"off"}"#), ("PUT", "/api/proactive/quiet", #"{"quiet":null}"#),
    ("POST", "/api/proactive/moments/m1/yes", #"{"edit":true}"#), ("POST", "/api/proactive/moments/m1/later", #"{"until":1}"#),
    ("POST", "/api/proactive/moments/m1/no", #"{"reason":"done"}"#), ("POST", "/api/proactive/moments/m1/feedback", #"{"rating":4}"#),
    ("POST", "/api/proactive/moments/m1/seen", "{}"),
  ]
  let blocked = free.filter { AISharing.needsConsent($0.0, $0.1, body: $0.2) }.map { "\($0.0) \($0.1)" }
  check("consent: reading, notifications, marks, reminders and pins don't (\(free.count) calls)", blocked.isEmpty, blocked.joined(separator: ", "))

  let quiet = [
    #"{"type":"resize","cols":80,"rows":24}"#, "\u{1B}[<64;10;5M", "\u{1B}[<65;10;5M\u{1B}[<65;10;5M", "\u{1B}[M`!!", "\u{1B}[96;4;5M", "\u{1B}[?65;1;9c",
    "\u{1B}[>0;276;0c", "\u{1B}[12;40R", "\u{1B}[0n", "\u{1B}[8;24;80t", "\u{1B}[?2026;2$y", "\u{1B}]11;rgb:1f1f/1f1f/1f1f\u{1B}\\", "\u{1B}]4;1;rgb:cdcd/3131/3131\u{07}",
  ]
  let typed = [
    "a", "\r", "\u{1B}", "\t", "\u{03}", "\u{1B}[A", "\u{1B}[B\r", "\u{1B}[Z", "\u{1B}[200~hello\u{1B}[201~", "\u{1B}[<0;10;5M", "\u{1B}[<0;10;5m", "\u{1B}[M !!",
    "\u{1B}[<64;10;5Mhello", "hello\u{1B}[0n", "\u{1B}[0n\r", #"{"type":"resize","cols":80,"rows":24} x"#, #"{"type":"resize","cols":80,"rows":24,"a":"b"}"#, "\u{1B}[0n\n", "",
  ]
  let wrong = quiet.filter { !AISharing.isPassive($0) } + typed.filter { AISharing.isPassive($0) }
  check("consent: a terminal may be shown, resized and scrolled; keys, pastes and taps wait", wrong.isEmpty,
    wrong.map { $0.replacingOccurrences(of: "\u{1B}", with: "␛") }.joined(separator: " | "))

  // the question
  let suite = "realkit-check.consent", store = UserDefaults(suiteName: suite)!
  store.removePersistentDomain(forName: suite)
  defer { store.removePersistentDomain(forName: suite) }
  let c = AIConsent(store: store, version: 1)
  var asked = 0, flushed = 0, sent: [String] = []
  let silent = await c.ask()
  c.onAsk = { asked += 1 }
  c.onAllowed = { flushed += 1 }
  func act(_ what: String) -> Task<Void, Never> { Task { if await c.ask() { sent.append(what) } } }
  func settle() async { for _ in 0..<20 { await Task.yield() } }
  let first = act("one")
  await settle()
  c.answer(false)
  await first.value
  check("consent: Not Now sends nothing and is not remembered as a yes", !silent && asked == 1 && sent.isEmpty && !c.allowed && flushed == 0)
  let second = act("two")
  await settle()
  let double = act("two again")
  await double.value
  c.answer(true)
  c.answer(true)
  await second.value
  check("consent: the next try asks again, and Allow lets that one action go on once", asked == 2 && sent == ["two"] && c.allowed, "\(sent)")
  await act("three").value
  check("consent: allowed, nothing is asked", asked == 2 && sent == ["two", "three"])
  check("consent: it is kept on the phone", AIConsent(store: store, version: 1).allowed)
  let newer = AIConsent(store: store, version: 2)
  check("consent: a new version of the list asks again", !newer.allowed)
  c.revoke()
  check("consent: revoked, also after a restart", !c.allowed && !AIConsent(store: store, version: 1).allowed)
}

/// Against the scratch Mac's running stand-in chat: without permission reading works and nothing typed arrives; with it
/// the same message arrives once; revoked, nothing again. Leaves `c` allowed for the checks that follow.
@MainActor
func consentE2E(_ api: RealAPI, _ c: RelayClient) async {
  let suite = "realkit-check.consent-e2e", store = UserDefaults(suiteName: suite)!
  store.removePersistentDomain(forName: suite)
  let consent = AIConsent(store: store)
  c.consent = consent
  func refused(_ call: () async throws -> Void) async -> Bool {
    do { try await call(); return false } catch { return error as? RelayError == .notAllowed }
  }
  guard let chat = (try? await api.agents())?.first(where: { $0.name == "e2e-term" }) else { return check("consent through the session", false, "no chat") }
  let before = (try? await api.notes().count) ?? -1
  let held = [
    await refused { try await api.send(chat.id, text: "CONSENT-NO") },
    await refused { _ = try await api.upload(name: "a.txt", data: Data("CONSENT-NO".utf8), mime: "text/plain") },
    await refused { _ = try await api.createNote(["text": "CONSENT-NO"]) },
    await refused { _ = try await api.createAgent(["spaceId": "x", "prompt": "CONSENT-NO"]) },
    await refused { _ = try await api.createSpace(title: "CONSENT-NO", root: "~/no") },
  ]
  let after = (try? await api.notes().count) ?? -2
  check("no consent: a message, a file, a note, a chat and a Space stay on the phone; reading works", held.allSatisfy { $0 } && before == after && before >= 0, "\(held)")

  var out = Data()
  let term = api.terminal(chat.id, cols: 61, rows: 21)
  term.onData = { out.append($0) }
  func text() -> String { String(decoding: out, as: UTF8.self) }
  let attached = await until(15) { text().contains("attached 61x21") }
  term.send("CONSENT-KEYS")
  term.send(#"{"type":"resize","cols":62,"rows":22}"#)
  let resized = await until(10) { text().contains("resized 62x22") }
  check("no consent: the terminal opens and resizes, what is typed does not arrive", attached && resized && !text().contains("CONSENT-KEYS"))

  // Allow: the message that asked goes, once
  consent.onAsk = { Task { @MainActor in consent.answer(true) } }
  if await consent.ask() { term.send("CONSENT-YES") }
  let arrived = await until(10) { text().contains("CONSENT-YES") }
  try? await Task.sleep(for: .milliseconds(500))
  check("Allow: what waited arrives once", arrived && text().components(separatedBy: "CONSENT-YES").count == 2 && !text().contains("CONSENT-NO"))
  consent.revoke()
  term.send("CONSENT-OFF")
  let off = await refused { try await api.send(chat.id, text: "CONSENT-OFF") }
  try? await Task.sleep(for: .milliseconds(700))
  check("revoked: nothing goes again", off && !text().contains("CONSENT-OFF"))
  term.close()
  consent.allow()
  store.removePersistentDomain(forName: suite)
}
