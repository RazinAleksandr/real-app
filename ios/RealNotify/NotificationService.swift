// The Notification Service Extension: a notification from the Mac arrives with a generic alert and the real one sealed
// with this phone's key (RealKit PushBox), so the relay and Apple never see a chat's name or text. Here, on the phone,
// it is opened and shown; the chat's id goes along for the tap (Notifications.swift).
import RealKit
import UserNotifications

final class NotificationService: UNNotificationServiceExtension {
  override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
    let content = (request.content.mutableCopy() as? UNMutableNotificationContent) ?? UNMutableNotificationContent()
    if let e = content.userInfo["e"] as? String, let key = PushKey.load(), let m = try? PushBox.open(e, key: key) {
      content.title = m.t
      content.body = m.b
      if let kind = m.k { content.userInfo["kind"] = kind }
      if let chat = m.a {
        content.userInfo["agentId"] = chat
        if let host = m.h { content.userInfo["hostId"] = host }
        content.threadIdentifier = chat
      }
    }
    contentHandler(content)
  }
}
