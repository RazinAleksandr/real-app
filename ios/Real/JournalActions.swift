// Remember a turn, schedule a local notification, or draft the first message of work on an entry.
import RealKit
import SwiftUI
import UserNotifications

@MainActor @Observable
final class JournalNotificationInbox {
  static let shared = JournalNotificationInbox()
  var entry: String?

  // Only entries with a reminder need a local copy after they leave the outbox.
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

final class JournalNotificationDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
  func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    JournalReminders.register()
    UNUserNotificationCenter.current().delegate = self
    return true
  }
  func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
    PushInbox.shared.token = PushBox.hex(deviceToken)
  }
  nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
    // A chat from the Mac (Notifications.swift), else a Journal reminder.
    if let chat = PushBox.chat(response.notification.request.content.userInfo, key: PushKey.load()) {
      await MainActor.run { PushInbox.shared.chat = .init(id: chat.id, host: chat.host) }
      return
    }
    if let id = await JournalReminders.respond(response) { await MainActor.run { JournalNotificationInbox.shared.entry = id } }
  }
  nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
    [.banner, .list, .sound]
  }
}

struct JournalReminderSheet: View {
  let source: Note.Source?
  let note: Note?
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  @State private var id = UUID().uuidString
  @State private var saved: Note?
  @State private var title = ""
  @State private var annotation = ""
  @State private var timing = "none"
  @State private var date = Date.now.addingTimeInterval(3600)
  @State private var due: Double?
  @State private var busy = false
  @State private var error: String?

  var body: some View {
    NavigationStack {
      List {
        Section { Text(source?.quote ?? note?.title?.nonEmpty ?? note?.text ?? "").lineLimit(8) }
        if source != nil {
          Section("Journal entry") {
            TextField("Title", text: $title)
            TextField("Your note", text: $annotation, prompt: Text("Add context or #tags"), axis: .vertical)
              .lineLimit(2...6)
          }.disabled(saved != nil)
        }
        Section("Remind me on this iPhone") {
          Picker("Reminder", selection: $timing) {
            if source != nil { Text("No reminder").tag("none") }
            Text("In 1 hour").tag("hour")
            Text("Tomorrow at 9:00 AM").tag("tomorrow")
            Text("Choose date and time…").tag("custom")
          }
          if timing == "custom" { DatePicker("Date and time", selection: $date, in: Date.now...) }
          if due != nil, let note {
            Button("Remove reminder", role: .destructive) {
              JournalReminders.remove(note.id)
              JournalNotificationInbox.clear(note.id, host: model.machines.first?.id)
              dismiss()
            }
          }
        }
        if let error { Text(error).foregroundStyle(.red) }
      }
      .disabled(busy)
      .navigationTitle(source == nil ? "Reminder" : "Remember this")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(busy) }
        ToolbarItem(placement: .confirmationAction) {
          Button(source == nil ? "Set reminder" : "Save entry") { saveEntry() }
            .disabled(busy || (timing == "custom" && date <= .now))
        }
      }
      .task {
        if let note {
          due = await JournalReminders.scheduled(note.id)
          if let due {
            date = Date(timeIntervalSince1970: due / 1000)
            timing = "custom"
          } else { timing = "hour" }
        }
      }
    }
  }

  private func saveEntry() {
    let when: Date?
    switch timing {
    case "hour": when = .now.addingTimeInterval(3600)
    case "tomorrow":
      let calendar = Calendar.current
      guard let tomorrow = calendar.date(byAdding: .day, value: 1, to: .now),
            let morning = calendar.date(bySettingHour: 9, minute: 0, second: 0, of: tomorrow) else { return }
      when = morning
    case "custom":
      guard date > .now else { error = "Choose a future date and time."; return }
      when = date
    default: when = nil
    }
    guard !busy else { return }
    busy = true
    Task {
      defer { busy = false }
      var entry = saved ?? note
      if entry == nil, let source {
        let agent = model.agent(source.agentId)
        let place = NotePlace(spaceId: agent?.spaceId == "other" ? nil : agent?.spaceId, projectId: agent?.projectId)
        let text = [source.quote, annotation.trimmingCharacters(in: .whitespacesAndNewlines)].filter { !$0.isEmpty }.joined(separator: "\n\n")
        if let failure = await model.journal.create(id: id, source: source, title: title.trimmingCharacters(in: .whitespacesAndNewlines), text: text, place: place, files: [], api: model.api, ready: model.isReady) {
          error = failure
          return
        }
        entry = model.journal.note(id)
        saved = entry
      }
      guard let entry else { error = "Couldn’t save the entry."; return }
      if let when {
        let space = entry.spaceId.flatMap { model.space($0) }
        let place = [space?.title ?? entry.spaceId, entry.projectId ?? "General"].compactMap { $0 }.joined(separator: " › ")
        do {
          try await JournalReminders.schedule(entry.id, title: String((entry.title?.nonEmpty ?? entry.text ?? "Journal entry").prefix(100)), place: place, date: when)
          JournalNotificationInbox.cache(entry, host: model.machines.first?.id)
        } catch { self.error = "Entry saved. \(error.localizedDescription)"; return }
      }
      dismiss()
    }
  }
}

private extension String {
  var nonEmpty: String? { isEmpty ? nil : self }
}

struct JournalDraftSheet: View {
  let note: Note
  let open: (String) -> Void
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  @State private var matches: [String] = []
  @State private var choices: [Agent] = []
  @State private var target = ""
  @State private var kind = "codex"
  @State private var draft = ""
  @State private var loaded = false
  @State private var busy = false
  @State private var error: String?
  @State private var recent: [ChatMessage] = []

  var body: some View {
    NavigationStack {
      Form {
        Section("Conversation") {
          Picker(target.isEmpty ? "Which chat?" : "Change", selection: $target) {
            Text("Choose a chat…").tag("")
            if note.spaceId != nil { Text("New chat · \(note.projectId ?? "General")").tag("new") }
            ForEach(choices) { a in Text("\(a.title) · \(a.projectId ?? a.spaceId ?? "General")").tag(a.id) }
          }
          if target == "new" { Picker("Agent", selection: $kind) { Text("Codex").tag("codex"); Text("Claude Code").tag("claude") } }
          if let m = recent.last { Text(m.text ?? "").lineLimit(3).foregroundStyle(.secondary) }
        }
        Section("Message draft") { TextEditor(text: $draft).frame(minHeight: 140) }
        if let error { Text(error).foregroundStyle(.red) }
      }
      .navigationTitle("Work on this")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(busy) }
        ToolbarItem(placement: .confirmationAction) {
          Button("Send") { send() }.disabled(!loaded || target.isEmpty || busy || draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
      }
      .task(id: [model.isReady, model.journal.outbox.contains { $0.id == note.id }]) {
        if !loaded { await load() }
      }
      .task(id: target) {
        recent = []
        guard !target.isEmpty, target != "new" else { return }
        if let agent = choices.first(where: { $0.id == target }) { model.showJournalChat(agent) }
        let page = model.isDemo ? Fixtures.messages(target) : (try? await model.api?.messages(target, limit: 6).messages) ?? []
        if !Task.isCancelled { recent = page.filter { ["user", "assistant"].contains($0.role) } }
      }
    }
  }

  private func load() async {
    do {
      var chats: [Agent]
      if model.isDemo {
        chats = model.agents
        matches = chats.filter { !$0.isOtherJournalTarget(note) && ($0.id == note.source?.agentId || note.title?.localizedCaseInsensitiveContains($0.title) == true) }.map(\.id)
        draft = [note.title, note.text].compactMap { $0?.nonEmpty }.joined(separator: "\n\n")
      } else {
        guard model.isReady, let api = model.api else { error = "Reconnect to your Mac to start work on this entry."; return }
        await model.journal.flush(api)
        let plan = try await api.workPlan(note.id)
        chats = try await api.get("/api/agents?all=1")
        (matches, draft) = (plan.matches, plan.draft)
      }
      choices = chats.filter { $0.archived != true }.sorted { a, b in
        let rank: (Agent) -> Int = { matches.contains($0.id) ? 0 : $0.isOtherJournalTarget(note) ? 2 : 1 }
        return rank(a) == rank(b) ? a.title < b.title : rank(a) < rank(b)
      }
      target = matches.count == 1 ? matches[0] : matches.isEmpty && note.spaceId != nil ? "new" : ""
      kind = choices.first { $0.id == note.source?.agentId }?.agentKind ?? "codex"
      error = nil
      loaded = true
    } catch { self.error = error.localizedDescription }
  }

  private func send() {
    guard !busy else { return }
    busy = true
    Task {
      defer { busy = false }
      do {
        let sent: Note
        if model.isDemo {
          let to = target == "new" ? try await model.createChat(["spaceId": note.spaceId ?? "", "projectId": note.projectId ?? "", "agentKind": kind, "name": note.title?.nonEmpty ?? "Journal entry"]) : target
          let m = ChatMessage.demo("user", draft)
          Fixtures.journalTurns[to, default: []].append(m)
          var n = note
          n.work = .init(agentId: to, messageId: m.id)
          sent = n
        } else {
          guard model.isReady, let api = model.api else { error = "Reconnect to your Mac to send."; return }
          sent = try await api.sendEntry(note.id, to: target == "new" ? nil : target, kind: kind, text: draft)
        }
        model.journal.apply(note: sent, deletedId: nil)
        if let id = sent.work?.agentId { open(id) }
      } catch { self.error = error.localizedDescription }
    }
  }
}

private extension Agent {
  func isOtherJournalTarget(_ note: Note) -> Bool { spaceId != note.spaceId || projectId != note.projectId || archived == true }
}

struct JournalTurnSheet: View {
  let note: Note
  let original: Bool
  let open: (String) -> Void
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  @State private var message: ChatMessage?
  @State private var chatId: String?
  @State private var context: [ChatMessage] = []
  @State private var error: String?

  var body: some View {
    NavigationStack {
      List {
        ForEach(context) { m in Section(m.role == "user" ? "You" : "Assistant") { Text(m.text ?? "").foregroundStyle(.secondary) } }
        if let message {
          Section(message.role == "user" ? "You" : "Assistant") { Text(message.text ?? "").textSelection(.enabled) }
        } else if let error { Text(error) } else { ProgressView() }
        if let chatId { Button("Open chat") { Task {
          do {
            if model.agent(chatId) == nil, let api = model.api {
              let agent: Agent = try await api.get("/api/agents/" + chatId)
              model.showJournalChat(agent)
            }
            open(chatId)
          } catch { self.error = error.localizedDescription }
        } } }
      }
      .navigationTitle(original ? "Original message" : "Open conversation")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
      .task(id: model.isReady) { await load() }
    }
  }

  private func load() async {
    do {
      var link = original ? note.source.map { Note.Link(agentId: $0.agentId, messageId: $0.messageId) } : note.work
      if !original, link?.messageId == nil, let api = model.api, model.isReady { link = try await api.workLink(note.id) }
      guard model.isReady || model.isDemo else { error = "Reconnect to your Mac to open the original turn."; return }
      guard let link, let anchor = link.messageId else { error = "This message is not available yet."; return }
      if model.isDemo {
        message = Fixtures.messages(link.agentId).first { $0.id == anchor }
      } else if let api = model.api {
        message = try await api.messages(link.agentId, at: anchor).messages.first
        context = try await api.messages(link.agentId, before: anchor, limit: 5).messages.filter { ["user", "assistant"].contains($0.role) }.suffix(2).map { $0 }
      }
      guard message != nil else { error = "The original message is no longer available."; return }
      chatId = link.agentId
    } catch { self.error = error.localizedDescription }
  }
}
