// Device-local Journal reminders. Both apps use the same identifiers, schedules and notification actions.
import Foundation
import UserNotifications

enum JournalReminders {
    static let category = "journal.reminder"
    static let snooze = "journal.snooze"
    static let done = "journal.done"
    static func identifier(_ id: String) -> String { "journal." + id }

    static func register() {
        let actions = [UNNotificationAction(identifier: snooze, title: "Snooze 1 hour"),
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

    static func scheduled(_ id: String) async -> Double? {
        let center = UNUserNotificationCenter.current()
        if let r = await center.pendingNotificationRequests().first(where: { $0.identifier == identifier(id) }) {
            return r.content.userInfo["due"] as? Double
        }
        let delivered = await center.deliveredNotifications().first { $0.request.identifier == identifier(id) }
        return delivered?.request.content.userInfo["due"] as? Double
    }

    static func remove(_ id: String) {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: [identifier(id)])
        center.removeDeliveredNotifications(withIdentifiers: [identifier(id)])
    }

    static func schedule(_ id: String, title: String, place: String, date: Date) async throws {
        let center = UNUserNotificationCenter.current()
        guard try await center.requestAuthorization(options: [.alert, .sound]) else {
            throw NSError(domain: category, code: 1, userInfo: [NSLocalizedDescriptionKey: "Allow notifications for Real in Settings, then set the reminder again."])
        }
        let interval = date.timeIntervalSinceNow
        guard interval > 0 else {
            throw NSError(domain: category, code: 2, userInfo: [NSLocalizedDescriptionKey: "Choose a future time."])
        }
        let c = UNMutableNotificationContent()
        c.title = title.isEmpty ? "Journal entry" : title
        c.body = place
        c.sound = .default
        c.categoryIdentifier = category
        c.userInfo = ["noteId": id, "due": date.timeIntervalSince1970 * 1000]
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1, interval), repeats: false)
        try await center.add(UNNotificationRequest(identifier: identifier(id), content: c, trigger: trigger))
        center.removeDeliveredNotifications(withIdentifiers: [identifier(id)])
    }

    /// The default action returns the entry to open. Background actions leave it in the Journal.
    static func respond(_ response: UNNotificationResponse) async -> String? {
        await respond(action: response.actionIdentifier, content: response.notification.request.content)
    }

    static func respond(action: String, content c: UNNotificationContent) async -> String? {
        guard let id = c.userInfo["noteId"] as? String else { return nil }
        switch action {
        case snooze:
            try? await schedule(id, title: c.title, place: c.body, date: Date().addingTimeInterval(3600))
        case done: remove(id)
        case UNNotificationDefaultActionIdentifier: return id
        default: break
        }
        return nil
    }
}
