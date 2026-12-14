// A note's reminder as a notification, on the Mac and the iPhone (ios/project.yml builds this file too). The server
// keeps reminders (lib/journal.js `remindAt`). Real.app posts one when the server's `reminder` frame comes; the iPhone,
// which may be away from the Mac then, schedules each coming reminder on the phone (`sync`). Later (in 1 hour) and
// Done change the note on the server, so every window and the phone agree. Reminders set by earlier builds lived only
// on the device (pending `journal.*` notifications without the `server` mark): `migrate` moves them to the server.
import Foundation
import UserNotifications

/// What a reminder says about its note.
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

    /// From the server's note (`{id, title, text, remindAt}`).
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
        let first = text.split(whereSeparator: \.isNewline).first.map { $0.trimmingCharacters(in: .whitespaces) } ?? ""
        return first.isEmpty ? "Note" : Self.clip(first, 80)
    }

    /// The body: the note's words under its title (none when its first line is the title).
    var body: String { title.isEmpty ? "" : Self.clip(text.replacingOccurrences(of: "\n", with: " "), 180) }

    private static func clip(_ s: String, _ n: Int) -> String { s.count > n ? String(s.prefix(n - 1)) + "…" : s }
}

/// Changes a note's reminder on the server; a protocol so tests (and the iPhone's queue) can stand in.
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
        var categories: Set = [UNNotificationCategory(identifier: category, actions: actions, intentIdentifiers: [])]
        #if os(macOS)
        // A suggestion of the proactive brain (the Mac only; the iPhone app shares this file): closing it unopened is a
        // signal too, so the close is reported.
        categories.insert(UNNotificationCategory(identifier: NotificationController.suggestionCategory, actions: [],
                                                 intentIdentifiers: [], options: [.customDismissAction]))
        #endif
        UNUserNotificationCenter.current().setNotificationCategories(categories)
    }

    /// Asks once to show notifications (the iPhone, when the first reminder is set).
    static func askToNotify() async {
        _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])
    }

    static func content(_ r: NoteReminder) -> UNMutableNotificationContent {
        let c = UNMutableNotificationContent()
        c.title = r.headline
        c.subtitle = "Reminder"
        c.body = r.body
        c.sound = .default
        c.categoryIdentifier = category
        c.userInfo = ["noteId": r.noteId, "due": r.due, "server": true]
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

    /// The reminders to come, scheduled on this device (the iPhone, which may be away from the Mac when one comes):
    /// new and moved ones added, the ones done, moved or gone removed.
    static func sync(_ coming: [NoteReminder], now: Date = .now) async {
        let center = UNUserNotificationCenter.current()
        let ms = now.timeIntervalSince1970 * 1000
        let wanted = Dictionary(coming.filter { $0.due > ms }.map { (identifier($0.noteId), $0) }) { a, _ in a }
        var have: [String: Double] = [:]
        for request in await center.pendingNotificationRequests() where request.content.userInfo["server"] as? Bool == true {
            have[request.identifier] = request.content.userInfo["due"] as? Double
        }
        let stale = have.filter { wanted[$0.key]?.due != $0.value }.map(\.key)
        center.removePendingNotificationRequests(withIdentifiers: stale)
        for (id, r) in wanted where have[id] != r.due {
            let when = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute, .second], from: Date(timeIntervalSince1970: r.due / 1000))
            let request = UNNotificationRequest(identifier: id, content: content(r), trigger: UNCalendarNotificationTrigger(dateMatching: when, repeats: false))
            try? await center.add(request)
        }
    }

    /// Reminders an earlier build scheduled on this device only: each still to come goes to the server, then the local
    /// one is removed. One that fails stays for the next time. → how many moved.
    @discardableResult
    static func migrate(_ api: NoteRemindersAPI) async -> Int {
        let center = UNUserNotificationCenter.current()
        let now = Date().timeIntervalSince1970 * 1000
        var moved = 0
        for request in await center.pendingNotificationRequests()
        where request.identifier.hasPrefix("journal.") && request.content.userInfo["server"] as? Bool != true {
            guard let id = request.content.userInfo["noteId"] as? String, let due = request.content.userInfo["due"] as? Double else { continue }
            do {
                if due > now { try await api.remind(note: id, at: due) }
                center.removePendingNotificationRequests(withIdentifiers: [request.identifier])
                moved += 1
            } catch {
                continue
            }
        }
        return moved
    }
}
