// Reminders come from the Mac and are scheduled on the phone; a note written offline survives a relaunch with its
// quote and reminder, under the same id the Mac gets.
import XCTest
import RealKit
import UserNotifications
@testable import Real

/// Stands in for the Mac: what Later, Done and the move of old reminders asked for.
private final class FakeMac: NoteRemindersAPI, @unchecked Sendable {
  var calls: [(String, Double?)] = []
  func remind(note id: String, at ms: Double?) async throws { calls.append((id, ms)) }
}

final class JournalOfflineTests: XCTestCase {
  // these checks are about keeping and sending notes, so sending is allowed (without it a new note asks first)
  override func setUp() async throws { await AIConsent.shared.allow() }

  @MainActor func testRemindersFromTheMacOnThePhone() async throws {
    let center = UNUserNotificationCenter.current()
    let settings = await center.notificationSettings()
    try XCTSkipUnless(settings.authorizationStatus == .authorized, "Run the Remember This UI check once to grant notifications on this simulator.")
    let id = UUID().uuidString
    let due = (Date().timeIntervalSince1970 + 2) * 1000
    defer { center.removePendingNotificationRequests(withIdentifiers: [JournalReminders.identifier(id)]) }
    await JournalReminders.sync([NoteReminder(noteId: id, title: "", text: "Keep both lines\nand this", due: due)])
    let pending = await center.pendingNotificationRequests()
    let request = try XCTUnwrap(pending.first { $0.identifier == JournalReminders.identifier(id) })
    XCTAssertEqual(request.content.title, "Keep both lines")
    XCTAssertEqual(request.content.userInfo["server"] as? Bool, true)
    var delivered = false
    for _ in 0..<24 {
      delivered = await center.deliveredNotifications().contains { $0.request.identifier == request.identifier }
      if delivered { break }
      try await Task.sleep(for: .milliseconds(500))
    }
    XCTAssertTrue(delivered)
    let mac = FakeMac()
    let open = await JournalReminders.respond(action: UNNotificationDefaultActionIdentifier, content: request.content, api: mac)
    XCTAssertEqual(open, id)
    _ = await JournalReminders.respond(action: JournalReminders.later, content: request.content, api: mac)
    _ = await JournalReminders.respond(action: JournalReminders.done, content: request.content, api: mac)
    XCTAssertEqual(mac.calls.count, 2)
    XCTAssertEqual(try XCTUnwrap(mac.calls[0].1) / 1000, Date().addingTimeInterval(3600).timeIntervalSince1970, accuracy: 3)
    XCTAssertNil(mac.calls[1].1)

    // A reminder moved on the Mac is moved here; one done there is taken off.
    let later = (Date().timeIntervalSince1970 + 7200) * 1000
    await JournalReminders.sync([NoteReminder(noteId: id, title: "Keep", text: "", due: later)])
    let moved = await center.pendingNotificationRequests().first { $0.identifier == JournalReminders.identifier(id) }
    XCTAssertEqual(moved?.content.userInfo["due"] as? Double, later)
    await JournalReminders.sync([])
    let gone = await center.pendingNotificationRequests().contains { $0.identifier == JournalReminders.identifier(id) }
    XCTAssertFalse(gone)

    // A reminder an earlier build kept on the phone only goes to the Mac, then leaves the phone.
    let old = UNMutableNotificationContent()
    (old.title, old.body) = ("Keep both lines", "Northwind › Atlas")
    old.categoryIdentifier = JournalReminders.category
    old.userInfo = ["noteId": id, "due": later]
    try await center.add(UNNotificationRequest(identifier: JournalReminders.identifier(id), content: old,
      trigger: UNTimeIntervalNotificationTrigger(timeInterval: 7200, repeats: false)))
    let mac2 = FakeMac()
    let n = await JournalReminders.migrate(mac2)
    XCTAssertEqual(n, 1)
    XCTAssertEqual(mac2.calls.first?.0, id)
    XCTAssertEqual(mac2.calls.first?.1, later)
    let left = await center.pendingNotificationRequests().contains { $0.identifier == JournalReminders.identifier(id) }
    XCTAssertFalse(left)
  }

  // Later and Done on a notification while the Mac is away wait on the phone.
  func testNotificationLaterAndDoneWaitForTheMac() async throws {
    let id = "queue-" + UUID().uuidString
    try await ReminderQueue.shared.remind(note: id, at: 1234)
    XCTAssertEqual(ReminderQueue.shared.changes[id], 1234)
    try await ReminderQueue.shared.remind(note: id, at: nil)
    XCTAssertEqual(ReminderQueue.shared.changes[id], 0)
    var all = UserDefaults.standard.dictionary(forKey: "journalReminderChanges") ?? [:]
    all[id] = nil
    UserDefaults.standard.set(all, forKey: "journalReminderChanges")
  }

  // The e2e harness supplies a one-use offer from a scratch Mac with two fixture transcripts.
  @MainActor func testDisconnectedQuoteThroughPairedMac() async throws {
    let raw = ProcessInfo.processInfo.environment["JOURNAL_TEST_OFFER"]
    try XCTSkipIf(raw == nil, "Run RealKit/scripts/e2e.mjs with E2E_JOURNAL_SIMULATOR set.")
    let offer = try XCTUnwrap(Offer.parse(try XCTUnwrap(raw)))
    let phone = RelayClient(base: offer.base, hostId: offer.hostId, key: offer.key, auth: .pair(secret: offer.secret, label: "iPhone"))
    var pairing: Pairing?
    phone.onPaired = { pairing = $0 }
    phone.start()
    await phone.whenSettled(timeout: .seconds(15))
    let sourceChat = "0e2e0000-0000-4000-8000-000000000002"
    let targetChat = "0e2e0000-0000-4000-8000-000000000001"
    let transcript = try await RealAPI(relay: phone).messages(sourceChat)
    let reply = try XCTUnwrap(transcript.messages.first { $0.role == "assistant" })
    phone.stop()
    let source = Note.Source(agentId: sourceChat, messageId: reply.id, role: reply.role, quote: try XCTUnwrap(reply.text))
    let store = JournalStore()
    let id = UUID().uuidString
    let due = ((Date().timeIntervalSince1970 + 3600) * 1000).rounded()  // the Mac keeps whole milliseconds
    let failure = await store.create(id: id, source: source, title: "", text: "Keep the count visible on iPhone.", place: .auto, files: [], remindAt: due, api: nil, ready: false)
    XCTAssertNil(failure)
    let restarted = JournalStore()
    XCTAssertEqual(restarted.note(id)?.source, source)
    XCTAssertEqual(restarted.note(id)?.remindAt, due)
    let connected = RelayClient(pairing: try XCTUnwrap(pairing))
    connected.start()
    defer { connected.stop() }
    await connected.whenSettled(timeout: .seconds(15))
    let api = RealAPI(relay: connected)
    await restarted.flush(api)
    XCTAssertFalse(restarted.outbox.contains { $0.id == id })
    let matches = try await api.notes().filter { $0.id == id }
    XCTAssertEqual(matches.count, 1)
    XCTAssertEqual(matches.first?.source, source)
    XCTAssertEqual(matches.first?.remindAt, due)
    // Add to Chat: the note goes into the chat's message on the phone; the Mac records where, nothing is sent.
    let sent = try await api.handoff(id, to: targetChat)
    XCTAssertEqual(sent.work?.agentId, targetChat)
    XCTAssertEqual(sent.source, source)
    let origin = try await api.messages(source.agentId, at: try XCTUnwrap(source.messageId))
    XCTAssertEqual(origin.messages.first?.text, source.quote)
    let done = try await api.remind(id, at: nil)
    XCTAssertNil(done.remindAt)
    try await api.deleteNote(id)
  }

  @MainActor func testRememberOfflineThenReopen() async throws {
    let store = JournalStore()
    let id = UUID().uuidString
    let source = Note.Source(agentId: "chat-a", messageId: "m431.1", role: "assistant", quote: "Keep both\nlines.")
    let due = (Date().timeIntervalSince1970 + 86400) * 1000
    let save = await store.create(id: id, source: source, title: "", text: "", place: .project("northwind", "atlas"), files: [], remindAt: due, api: nil, ready: false)
    XCTAssertNil(save)
    let retry = await store.create(id: id, source: source, title: "", text: "", place: .project("northwind", "atlas"), files: [], api: nil, ready: false)
    XCTAssertNil(retry)
    let relaunched = JournalStore()
    let kept = try XCTUnwrap(relaunched.outbox.first { $0.id == id })
    defer { relaunched.discard(kept); JournalNotificationInbox.clear(id, host: "test-host") }
    XCTAssertEqual(relaunched.outbox.filter { $0.id == id }.count, 1)
    let entry = try XCTUnwrap(relaunched.note(id))
    XCTAssertEqual(entry.source, source)
    XCTAssertEqual(entry.projectId, "atlas")
    XCTAssertEqual(entry.remindAt, due)
    // Done before the Mac has it: the kept note loses its reminder.
    _ = await relaunched.remind(entry, at: nil, api: nil)
    XCTAssertNil(relaunched.note(id)?.remindAt)
    JournalNotificationInbox.cache(entry, host: "test-host")
    XCTAssertEqual(JournalNotificationInbox.cached(id, host: "test-host")?.source, source)
    XCTAssertNil(JournalNotificationInbox.cached(id, host: "other-host"))
  }

  // A note that waits for the Mac shows its photos and plays its recordings: its files are on the phone only.
  @MainActor func testFilesOfAWaitingNoteAreReadHere() async throws {
    let store = JournalStore()
    let id = UUID().uuidString
    let photo = NewFile(name: "board.jpg", data: Data([1, 2, 3]), mime: "image/jpeg")
    let problem = await store.create(id: id, title: "Board", text: "", place: .auto, files: [photo], api: nil, ready: false)
    XCTAssertNil(problem)
    let kept = try XCTUnwrap(store.outbox.first { $0.id == id })
    let here = await NoteFiles.shared.data(id, "board.jpg", api: nil)
    XCTAssertEqual(here, photo.data)
    store.discard(kept)
    let after = await NoteFiles.shared.data(id, "board.jpg", api: nil)
    XCTAssertNil(after)
  }

  // A note kept by an earlier build that recorded ideas from the home screen still loads, as an ordinary note.
  func testOldDictationLoadsAsANote() throws {
    let json = #"{"id":"old-1","title":"Voice recording","text":"","createdAt":1,"files":[{"name":"voice.m4a","kind":"audio"}],"dictation":true,"transferStarted":true}"#
    let kept = try JSONDecoder().decode(JournalStore.Kept.self, from: Data(json.utf8))
    XCTAssertEqual(kept.note.voices.first?.name, "voice.m4a")
    XCTAssertNil(kept.remindAt)
  }
}
