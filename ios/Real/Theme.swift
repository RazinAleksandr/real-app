import SwiftUI

/// Real's colors (web/src/styles.css) and the status vocabulary shared with the Mac app.
enum Theme {
  static let accent = Color(hex: 0x3794FF)
  static let working = Color(hex: 0x3794FF)
  static let needs = Color(hex: 0xE0B000)
  static let open = Color(hex: 0x3FB950)
  static let failed = Color(hex: 0xF14C4C)

  static func color(_ status: String) -> Color {
    switch status {
    case "working": working
    case "needs_input": needs
    case "failed": failed
    case "live_elsewhere": open
    default: .secondary.opacity(0.6)
    }
  }

  static func label(_ status: String) -> String {
    switch status {
    case "working": "Working"
    case "needs_input": "Needs you"
    case "failed": "Failed"
    case "live_elsewhere": "Open on the Mac"
    case "dormant": "Asleep"
    default: "Idle"
    }
  }

  /// "now", "5m", "2h", "3d"
  static func ago(_ date: Date?, now: Date = .now) -> String {
    guard let date else { return "" }
    let s = max(0, now.timeIntervalSince(date))
    if s < 60 { return "now" }
    if s < 3600 { return "\(Int(s / 60))m" }
    if s < 86400 { return "\(Int(s / 3600))h" }
    return "\(Int(s / 86400))d"
  }
}

extension Color {
  init(hex: UInt32) {
    self.init(red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
  }
}

/// A chat's status: a dot; it breathes while the chat works, and glows while it waits for you.
struct StatusDot: View {
  let status: String
  var size: CGFloat = 9

  var body: some View {
    Circle()
      .fill(Theme.color(status))
      .frame(width: size, height: size)
      .shadow(color: status == "needs_input" ? Theme.needs.opacity(0.7) : .clear, radius: 4)
      .phaseAnimator(status == "working" ? [1.0, 0.35] : [1.0]) { dot, opacity in
        dot.opacity(opacity)
      } animation: { _ in .easeInOut(duration: 0.9) }
      .accessibilityLabel(Theme.label(status))
  }
}
