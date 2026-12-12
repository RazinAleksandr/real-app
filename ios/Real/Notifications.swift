// Notifications from each paired machine when a chat waits for an answer (or is done): ask once paired, register with
// Apple, hand every machine this phone's APNs token and key (RealKit Push.swift), and open the chat a notification is
// about on a tap (on the machine that sent it).
import RealKit
import SwiftUI
import UserNotifications

@MainActor @Observable
final class PushInbox {
  static let shared = PushInbox()
  /// The APNs device token, hex, once Apple gives it.
  var token: String?
  /// The chat of a tapped notification and the machine that sent it (its hostId), until the app opens it.
  var chat: Tapped?

  struct Tapped: Equatable {
    let id: String
    let host: String?
  }
}

/// The app delegate: Apple's device token, and what a tapped notification opens. Notifications show while the app is
/// open too.
final class PushDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
  func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    UNUserNotificationCenter.current().delegate = self
    return true
  }
  func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
    PushInbox.shared.token = PushBox.hex(deviceToken)
  }
  nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
    guard let chat = PushBox.chat(response.notification.request.content.userInfo, key: PushKey.load()) else { return }
    await MainActor.run { PushInbox.shared.chat = .init(id: chat.id, host: chat.host) }
  }
  nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
    [.banner, .list, .sound]
  }
}

extension AppModel {
  /// Once paired and connected: iOS asks the user the first time; if notifications are allowed, register with Apple
  /// (the token comes back in the app delegate, then goes to the Mac in sendPushToken).
  func setUpPush() async {
    guard !isDemo, !machines.isEmpty else { return }
    let center = UNUserNotificationCenter.current()
    if await center.notificationSettings().authorizationStatus == .notDetermined {
      _ = try? await center.requestAuthorization(options: [.alert, .sound, .badge])
    }
    switch await center.notificationSettings().authorizationStatus {
    case .authorized, .provisional, .ephemeral: UIApplication.shared.registerForRemoteNotifications()
    default: break
    }
  }

  /// To every machine that answers now (one that comes online later gets it then).
  func sendPushToken() async {
    for m in machines where m.isReady { await sendPushToken(to: m) }
  }

  func sendPushToken(to m: Machine) async {
    guard !isDemo, m.isReady, let api = m.rawAPI, let token = PushInbox.shared.token else { return }
    #if DEBUG
      let sandbox = true  // a build from Xcode gets its tokens from Apple's development service
    #else
      let sandbox = false
    #endif
    try? await api.registerPush(token: token, topic: Bundle.main.bundleIdentifier ?? "", sandbox: sandbox, key: PushKey.loadOrCreate())
  }
}
