// macOS notifications for agents ("X needs input", "X finished") from /ws/events `notify` frames. The server is
// started with ORBIT_NO_OSNOTIFY=1, so these are the only ones. Clicking one opens the agent in the main window.
import AppKit
import UserNotifications

@MainActor
final class NotificationController: NSObject, UNUserNotificationCenterDelegate {
    var onOpenAgent: ((String) -> Void)?
    var onOpenSuggestion: ((String) -> Void)?
    var onCloseSuggestion: ((String) -> Void)?
    nonisolated static let suggestionCategory = "proactive.suggestion"
    /// False while the main window is key: the page shows its own toast then.
    var shouldPresentWhileActive: () -> Bool = { true }

    /// UNUserNotificationCenter needs a bundle; the binary run outside Orbit.app has none.
    private let isSupported = Bundle.main.bundleIdentifier != nil

    /// Becomes the delegate and asks for permission once (macOS remembers the answer).
    func activate() {
        guard isSupported else { return }
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        // A suggestion of the proactive brain: closing it unopened is a signal too, so the close is reported.
        // setNotificationCategories replaces the whole set: another category (e.g. Journal reminders) goes in here too.
        center.setNotificationCategories([UNNotificationCategory(identifier: Self.suggestionCategory, actions: [],
                                                                 intentIdentifiers: [], options: [.customDismissAction])])
        center.requestAuthorization(options: [.alert, .sound]) { granted, error in
            if let error { Log.app.error("notifications: \(error.localizedDescription)") }
            if !granted { Log.app.info("notifications are not allowed") }
        }
    }

    func post(_ notice: AgentNotice) {
        guard isSupported else { return }
        let content = UNMutableNotificationContent()
        switch notice.kind {
        case .needsInput:
            content.title = "\(notice.name) needs input"
            content.sound = .default
        case .done:
            content.title = "\(notice.name) finished"
        }
        if let text = notice.reply ?? notice.prompt, !text.isEmpty { content.body = text.clipped(180) }
        content.threadIdentifier = notice.agentId
        content.userInfo = ["agentId": notice.agentId]
        // One notification per agent: a newer one replaces the older.
        let request = UNNotificationRequest(identifier: Self.identifier(notice.agentId), content: content, trigger: nil)
        UNUserNotificationCenter.current().add(request) { error in
            if let error { Log.app.error("notification failed: \(error.localizedDescription)") }
        }
    }

    /// A suggestion of the proactive brain. Its click opens what the server says (nothing is sent to a chat).
    func post(_ suggestion: SuggestionNotice) {
        guard isSupported else { return }
        let content = UNMutableNotificationContent()
        content.title = suggestion.title
        if let body = suggestion.body, !body.isEmpty { content.body = body.clipped(180) }
        content.categoryIdentifier = Self.suggestionCategory
        content.threadIdentifier = "proactive"
        content.userInfo = ["suggestionId": suggestion.id]
        let request = UNNotificationRequest(identifier: "suggestion.\(suggestion.id)", content: content, trigger: nil)
        UNUserNotificationCenter.current().add(request) { error in
            if let error { Log.app.error("notification failed: \(error.localizedDescription)") }
        }
    }

    /// Withdraws notifications of agents that no longer need input.
    func withdraw(agentIds: [String]) {
        guard isSupported, !agentIds.isEmpty else { return }
        UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: agentIds.map(Self.identifier))
    }

    private static func identifier(_ agentId: String) -> String { "agent.\(agentId)" }

    // MARK: UNUserNotificationCenterDelegate

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
                                            didReceive response: UNNotificationResponse) async {
        if response.notification.request.content.categoryIdentifier == Self.suggestionCategory {
            guard let id = response.notification.request.content.userInfo["suggestionId"] as? String else { return }
            if response.actionIdentifier == UNNotificationDefaultActionIdentifier {
                await MainActor.run { onOpenSuggestion?(id) }
            } else if response.actionIdentifier == UNNotificationDismissActionIdentifier {
                await MainActor.run { onCloseSuggestion?(id) }
            }
            return
        }
        guard response.actionIdentifier == UNNotificationDefaultActionIdentifier,
              let agentId = response.notification.request.content.userInfo["agentId"] as? String else { return }
        await MainActor.run { onOpenAgent?(agentId) }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
                                            willPresent notification: UNNotification) async
        -> UNNotificationPresentationOptions {
        await MainActor.run { shouldPresentWhileActive() ? [.banner, .list, .sound] : [.list] }
    }
}
