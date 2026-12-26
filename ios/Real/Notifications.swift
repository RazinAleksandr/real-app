// Notifications from each paired machine when a chat waits for an answer (or is done): ask once paired, register with
// Apple, hand every machine this phone's APNs token and key (RealKit Push.swift), and open the chat a notification is
// about on a tap, on the machine that sent it (the token and the tap arrive in JournalNotificationDelegate, the app
// delegate).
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
  /// What it was about: needs_input · done · moment (set before `chat`).
  var kind: String?
  /// A moment without a chat (an idea) was tapped: the orb's sheet opens.
  var idea = false

  /// A notification was tapped. False: it is not about a chat or a moment.
  func tapped(chat: Tapped?, kind: String?) -> Bool {
    guard chat != nil || kind == "moment" else { return false }
    self.kind = kind
    if let chat { self.chat = chat } else { idea = true }
    return true
  }

  struct Tapped: Equatable {
    let id: String
    let host: String?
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
