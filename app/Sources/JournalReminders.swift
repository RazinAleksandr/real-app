// A note's reminder as a Mac notification. The server keeps reminders (lib/journal.js) and sends a `reminder` frame
// over /ws/events when one comes; Real.app posts it here. Later (in 1 hour) and Done change the note on the server,
// so every window and the phone see it. Reminders set by earlier builds lived only on this Mac (pending `journal.*`
// notifications): `migrate` moves them to the server once.
import Foundation
import UserNotifications

/// What the server's `reminder` frame says about a note whose reminder came.
struct NoteReminder: Decodable, Equatable, Sendable {
    let noteId: String
    let title: String
    let text: String
    let due: Double

    init(noteId: String, title: String, text: String, due: Double) {
        self.noteId = noteId
        self.title = title
        self.text = text
        self.due = due
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        noteId = try c.decode(String.self, forKey: .id)
        title = (try? c.decodeIfPresent(String.self, forKey: .title)) ?? ""
        text = (try? c.decodeIfPresent(String.self, forKey: .text)) ?? ""
        due = (try? c.decodeIfPresent(Double.self, forKey: .remindAt)) ?? 0
    }

    private enum CodingKeys: String, CodingKey { case id, title, text, remindAt }

    /// The notification's title: the note's title, or its first line.
    var headline: String {
        if !title.isEmpty { return title }
        let first = text.split(whereSeparator: \.isNewline).first.map(String.init)?.trimmingCharacters(in: .whitespaces) ?? ""
        return first.isEmpty ? "Note" : first.clipped(80)
    }

    /// The body: the note's words under its title (none when the first line is the title).
    var body: String { title.isEmpty ? "" : text.replacingOccurrences(of: "\n", with: " ").clipped(180) }
}

/// Changes a note's reminder on the server; a protocol so the self-test can substitute a fake.
protocol NoteRemindersAPI: Sendable {
    func remind(note id: String, at ms: Double?) async throws
}

enum JournalReminders {
    static let category = "journal.reminder"
    static let later = "journal.snooze"
    static let done = "journal.done"
    static func identifier(_ id: String) -> String { "journal." + id }

    static func register() {
        let actions = [UNNotificationAction(identifier: later, title: "Remind Me in 1 Hour"),
                       UNNotificationAction(identifier: done, title: "Done")]
        let c = UNNotificationCategory(identifier: category, actions: actions, intentIdentifiers: [])
        UNUserNotificationCenter.current().setNotificationCategories([c])
    }

    static func content(_ r: NoteReminder) -> UNMutableNotificationContent {
        let c = UNMutableNotificationContent()
        c.title = r.headline
        c.subtitle = "Reminder"
        c.body = r.body
        c.sound = .default
        c.categoryIdentifier = category
        c.userInfo = ["noteId": r.noteId, "due": r.due]
        return c
    }

    /// The default action returns the note to open. Later and Done change it on the server.
    static func respond(action: String, content c: UNNotificationContent, api: NoteRemindersAPI) async -> String? {
        guard let id = c.userInfo["noteId"] as? String else { return nil }
        switch action {
        case later:
            try? await api.remind(note: id, at: (Date().timeIntervalSince1970 + 3600) * 1000)
        case done:
            try? await api.remind(note: id, at: nil)
        case UNNotificationDefaultActionIdentifier:
            return id
        default:
            break
        }
        return nil
    }

    /// Reminders an earlier build scheduled on this Mac only: each still to come goes to the server, then the local
    /// one is removed (the server's `reminder` frame posts it when it comes). → how many moved.
    @discardableResult
    static func migrate(_ api: NoteRemindersAPI) async -> Int {
        let center = UNUserNotificationCenter.current()
        let now = Date().timeIntervalSince1970 * 1000
        var moved = 0
        for request in await center.pendingNotificationRequests() where request.identifier.hasPrefix("journal.") {
            guard let id = request.content.userInfo["noteId"] as? String, let due = request.content.userInfo["due"] as? Double else { continue }
            do {
                if due > now { try await api.remind(note: id, at: due) }
                center.removePendingNotificationRequests(withIdentifiers: [request.identifier])
                moved += 1
            } catch {
                Log.app.error("journal reminder \(id) not moved: \(error.localizedDescription)")
            }
        }
        return moved
    }
}
