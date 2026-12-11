// An offline capture survives relaunch under the same ID used by its notification and by the Mac.
import XCTest
import RealKit
import UserNotifications
@testable import Real

final class JournalOfflineTests: XCTestCase {
  @MainActor func testLocalReminderDeliveryAndActions() async throws {
    let center = UNUserNotificationCenter.current()
    let settings = await center.notificationSettings()
    try XCTSkipUnless(settings.authorizationStatus == .authorized, "Run the reminder UI check once to grant notifications on this simulator.")
    let id = UUID().uuidString
    defer { JournalReminders.remove(id) }
    try await JournalReminders.schedule(id, title: "Keep both lines", place: "Northwind › Atlas", date: Date().addingTimeInterval(2))
    let pending = await center.pendingNotificationRequests()
    let request = try XCTUnwrap(pending.first { $0.identifier == JournalReminders.identifier(id) })
    XCTAssertEqual(request.content.body, "Northwind › Atlas")
    var delivered = false
    for _ in 0..<24 {
      let list = await center.deliveredNotifications()
      delivered = list.contains { $0.request.identifier == request.identifier }
      if delivered { break }
      try await Task.sleep(for: .milliseconds(500))
    }
    XCTAssertTrue(delivered)
    let open = await JournalReminders.respond(action: UNNotificationDefaultActionIdentifier, content: request.content)
    XCTAssertEqual(open, id)
    _ = await JournalReminders.respond(action: JournalReminders.snooze, content: request.content)
    let snoozed = await JournalReminders.scheduled(id)
    XCTAssertEqual(try XCTUnwrap(snoozed) / 1000, Date().addingTimeInterval(3600).timeIntervalSince1970, accuracy: 3)
    _ = await JournalReminders.respond(action: JournalReminders.done, content: request.content)
    let cleared = await JournalReminders.scheduled(id)
    XCTAssertNil(cleared)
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
    let failure = await store.create(id: id, source: source, title: "", text: source.quote, place: .auto, files: [], api: nil, ready: false)
    XCTAssertNil(failure)
    let restarted = JournalStore()
    XCTAssertEqual(restarted.note(id)?.source, source)
    let cached = try XCTUnwrap(restarted.note(id))
    JournalNotificationInbox.cache(cached, host: offer.hostId)
    defer { JournalNotificationInbox.clear(id, host: offer.hostId) }
    XCTAssertEqual(JournalNotificationInbox.cached(id, host: offer.hostId)?.id, id)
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
    let text = "Keep the count visible on iPhone."
    let sent = try await api.sendEntry(id, to: targetChat, kind: "claude", text: text)
    XCTAssertEqual(sent.source, source)
    let work = try await api.workLink(id)
    let turn = try await api.messages(work.agentId, at: try XCTUnwrap(work.messageId))
    let origin = try await api.messages(source.agentId, at: source.messageId)
    XCTAssertEqual(turn.messages.first?.text, text)
    XCTAssertEqual(origin.messages.first?.text, source.quote)
    try await api.deleteNote(id)
  }

  @MainActor func testRememberOfflineThenReopen() async throws {
    let store = JournalStore()
    let id = UUID().uuidString
    let source = Note.Source(agentId: "chat-a", messageId: "m431.1", role: "assistant", quote: "Keep both\nlines.")
    let save = await store.create(id: id, source: source, title: "", text: source.quote, place: .project("northwind", "atlas"), files: [], api: nil, ready: false)
    XCTAssertNil(save)
    let retry = await store.create(id: id, source: source, title: "", text: source.quote, place: .project("northwind", "atlas"), files: [], api: nil, ready: false)
    XCTAssertNil(retry)
    let relaunched = JournalStore()
    let kept = try XCTUnwrap(relaunched.outbox.first { $0.id == id })
    defer { relaunched.discard(kept); JournalNotificationInbox.clear(id, host: "test-host") }
    XCTAssertEqual(relaunched.outbox.filter { $0.id == id }.count, 1)
    let entry = try XCTUnwrap(relaunched.note(id))
    XCTAssertEqual(entry.source, source)
    XCTAssertEqual(entry.projectId, "atlas")
    JournalNotificationInbox.cache(entry, host: "test-host")
    XCTAssertEqual(JournalNotificationInbox.cached(id, host: "test-host")?.source, source)
    XCTAssertNil(JournalNotificationInbox.cached(id, host: "other-host"))
  }
}
