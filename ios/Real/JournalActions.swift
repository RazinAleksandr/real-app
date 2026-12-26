// A note's reminders as notifications on this iPhone, and Add to Chat…: the chat that gets the note in its message.
import RealKit
import SwiftUI
import UserNotifications

/// A reminder notification tapped (the note to open), and Later or Done chosen on one (sent when the Mac is reachable).
@MainActor @Observable
final class JournalNotificationInbox {
  static let shared = JournalNotificationInbox()
  var entry: String?
  /// Bumped when a notification's Later or Done is queued: the app sends it at once if the Mac is reachable.
  var queued = 0

  // A note with a reminder is kept here too, so its notification opens it while the Mac is away.
  static func cached(_ id: String, host: String?) -> Note? {
    guard let host, let data = UserDefaults.standard.data(forKey: "journalReminder.\(host).\(id)") else { return nil }
    return try? JSONDecoder().decode(Note.self, from: data)
  }

  static func cache(_ note: Note, host: String?) {
    guard let host else { return }
    UserDefaults.standard.set(try? JSONEncoder().encode(note), forKey: "journalReminder.\(host).\(note.id)")
  }
  static func clear(_ id: String, host: String?) {
    guard let host else { return }
    UserDefaults.standard.removeObject(forKey: "journalReminder.\(host).\(id)")
  }
}

/// Later and Done from a notification, which may come while the app is not connected to the Mac: kept here, the
/// reminder rescheduled on the phone at once, and sent to the Mac (`flush`) when it is reachable.
final class ReminderQueue: NoteRemindersAPI, @unchecked Sendable {
  static let shared = ReminderQueue()
  private let key = "journalReminderChanges"
  private let lock = NSLock()

  /// Note id → the new time (ms), or 0 for Done.
  var changes: [String: Double] {
    lock.withLock { (UserDefaults.standard.dictionary(forKey: key) as? [String: Double]) ?? [:] }
  }

  func remind(note id: String, at ms: Double?) async throws {
    lock.withLock {
      var all = (UserDefaults.standard.dictionary(forKey: key) as? [String: Double]) ?? [:]
      all[id] = ms ?? 0
      UserDefaults.standard.set(all, forKey: key)
    }
  }

  /// Sends the changes; each one the Mac took (or refused for good: the note is gone) is dropped. → the notes changed.
  func flush(_ api: RealAPI) async -> [Note] {
    var out: [Note] = []
    for (id, at) in changes {
      do {
        out.append(try await api.remind(id, at: at > 0 ? at : nil))
        drop(id, at)
      } catch let e as APIError where e.status < 500 {
        drop(id, at)
      } catch {
        break
      }
    }
    return out
  }

  private func drop(_ id: String, _ at: Double) {
    lock.withLock {
      var all = (UserDefaults.standard.dictionary(forKey: key) as? [String: Double]) ?? [:]
      if all[id] == at { all[id] = nil }
      UserDefaults.standard.set(all, forKey: key)
    }
  }
}

/// The Mac's API as the place reminders live (moving the ones earlier builds kept on this iPhone).
struct MacReminders: NoteRemindersAPI, @unchecked Sendable {
  let api: RealAPI
  func remind(note id: String, at ms: Double?) async throws { _ = try await api.remind(id, at: ms) }
}

final class JournalNotificationDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
  func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    JournalReminders.register()
    UNUserNotificationCenter.current().delegate = self
    return true
  }
  func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
    PushInbox.shared.token = PushBox.hex(deviceToken)
  }
  // With a completion handler, not `async`: Swift ends an async one on a background thread, where UIKit takes the end of
  // a tap only on the main one and stops the app.
  nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
    // handed over once and used by one task only
    struct Tap: @unchecked Sendable { let response: UNNotificationResponse, done: () -> Void }
    let tap = Tap(response: response, done: done)
    Task {
      await Self.opened(tap.response)
      await MainActor.run { tap.done() }
    }
  }
  private nonisolated static func opened(_ response: UNNotificationResponse) async {
    // A chat from the Mac (Notifications.swift), else a note's reminder.
    let info = response.notification.request.content.userInfo, key = PushKey.load()
    let (chat, kind) = (PushBox.chat(info, key: key), PushBox.kind(info, key: key))
    if await MainActor.run(body: { PushInbox.shared.tapped(chat: chat.map { .init(id: $0.id, host: $0.host) }, kind: kind) }) { return }
    let content = response.notification.request.content
    guard content.categoryIdentifier == JournalReminders.category else { return }
    let id = await JournalReminders.respond(action: response.actionIdentifier, content: content, api: ReminderQueue.shared)
    // Later: the phone reminds again in an hour, whether or not the Mac hears of it before then.
    if response.actionIdentifier == JournalReminders.later, let noteId = content.userInfo["noteId"] as? String,
      let at = ReminderQueue.shared.changes[noteId], at > 0
    {
      let r = NoteReminder(noteId: noteId, title: content.title, text: content.body, due: at)
      let again = JournalReminders.content(r)
      (again.title, again.body) = (content.title, content.body)
      try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: response.notification.request.identifier, content: again,
        trigger: UNTimeIntervalNotificationTrigger(timeInterval: max(1, at / 1000 - Date().timeIntervalSince1970), repeats: false)))
    }
    await MainActor.run {
      if let id { JournalNotificationInbox.shared.entry = id } else { JournalNotificationInbox.shared.queued += 1 }
    }
  }
  nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
    done([.banner, .list, .sound])
  }
}

// MARK: Add to Chat

/// Add to Chat… (web Journal.jsx chooseChat): the chat that gets the note in its message, nothing sent. The chats that
/// fit come first: the ones Real matches to the note, its project's, then a new chat there, its Space's, the rest.
struct AddToChatSheet: View {
  let note: Note
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  @State private var matches: [String] = []
  @State private var query = ""

  var body: some View {
    let chats = model.agents.filter { $0.archived != true }
    let shown = query.isEmpty ? chats : chats.filter { $0.title.localizedCaseInsensitiveContains(query) }
    let suggested = shown.filter { matches.contains($0.id) }
    let project = shown.filter { !matches.contains($0.id) && $0.spaceId == note.spaceId && $0.projectId == note.projectId }
    let space = shown.filter { !matches.contains($0.id) && $0.spaceId == note.spaceId && $0.projectId != note.projectId }
    let rest = shown.filter { !matches.contains($0.id) && $0.spaceId != note.spaceId }
    NavigationStack {
      List {
        if !suggested.isEmpty { Section("About This Note") { ForEach(suggested) { row($0) } } }
        Section {
          ForEach(project) { row($0) }
          if let sp = model.space(note.spaceId), query.isEmpty {
            Button {
              dismiss()
              model.newChat = .init(spaceId: sp.id, projectId: note.projectId, note: note)
            } label: {
              Label("New Chat in \(placeName)…", systemImage: "square.and.pencil")
            }
          }
        } header: {
          Text(placeName)
        }
        if !space.isEmpty { Section(model.space(note.spaceId)?.title ?? "") { ForEach(space) { row($0) } } }
        if !rest.isEmpty { Section("Other Chats") { ForEach(rest.sorted { ($0.lastActive ?? 0) > ($1.lastActive ?? 0) }.prefix(40)) { row($0) } } }
      }
      .searchable(text: $query, prompt: "Chats")
      .navigationTitle("Add to Chat")
      .navigationSubtitle("The note goes into the chat’s message. Nothing is sent.")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel", systemImage: "xmark") { dismiss() } } }
      .task {
        if model.isDemo {
          matches = chats.filter { c in note.source?.agentId == c.id || [note.title, note.text].contains { $0?.localizedCaseInsensitiveContains(c.title) == true } }.map(\.id)
        } else if let plan = try? await model.api?.workPlan(note.id) {
          matches = plan.matches
        }
      }
    }
  }

  private var placeName: String {
    guard let sp = model.space(note.spaceId) else { return "Unsorted" }
    return note.projectId == nil ? "\(sp.title) › General" : model.projectTitle(sp, note.projectId)
  }

  private func row(_ a: Agent) -> some View {
    Button {
      dismiss()
      Task { await model.journal.handoff(note, to: a.id, api: model.api) }
      model.attach(note, to: a)
    } label: {
      HStack(spacing: 10) {
        StatusDot(status: a.status)
        VStack(alignment: .leading, spacing: 2) {
          Text(a.title).foregroundStyle(.primary)
          if let where_ = where_(a) { Text(where_).font(.caption).foregroundStyle(.secondary) }
        }
      }
    }
  }

  private func where_(_ a: Agent) -> String? {
    guard let sp = model.space(a.spaceId) else { return nil }
    return "\(sp.title) › \(a.projectId == nil ? "General" : model.projectTitle(sp, a.projectId))"
  }
}
