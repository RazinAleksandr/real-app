import RealKit
import SwiftUI

/// Real's colors (web/src/styles.css) and the status vocabulary shared with the Mac app.
enum Theme {
  static let accent = Color(hex: 0x3794FF)
  static let working = Color(hex: 0x3794FF)
  static let needs = Color(hex: 0xE0B000)
  /// The amber of `needs` for small text, dark enough to read on white.
  static let needsText = dynamic(dark: 0xE0B000, light: 0x8A6400)
  static let open = Color(hex: 0x3FB950)
  static let failed = Color(hex: 0xF14C4C)

  /// The proactive layer's own hues (the orb's sphere; web --orb-1…3), clear of the status colors, and one of them
  /// for its controls.
  static let orb = [dynamic(dark: 0x2FD3C0, light: 0x12A594), dynamic(dark: 0x4C8DFF, light: 0x2F6FDE), dynamic(dark: 0xA274FF, light: 0x7D4FE0)]
  static let proactive = dynamic(dark: 0x7A6BF5, light: 0x5F54E0)

  private static func dynamic(dark: UInt32, light: UInt32) -> Color {
    Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? UIColor(Color(hex: dark)) : UIColor(Color(hex: light)) })
  }

  static func color(_ status: String) -> Color {
    switch status {
    case "working": working
    case "needs_input": needs
    case "failed": failed
    case "idle", "live_elsewhere": open
    default: .secondary.opacity(0.5)
    }
  }

  /// One accent per Space, by its place in the list (web/src/lib.js spaceAccent): soft regions on the Map, the badge
  /// on a Space card. Clear of the status colors.
  private static let accents: [(dark: UInt32, light: UInt32)] = [
    (0x35C4A8, 0x2AA198), (0xA990FF, 0x6C71C4), (0xF2789F, 0xD33682), (0x9CCC58, 0x859900), (0xF0A35E, 0xCB4B16),
    (0x62C3E8, 0x2C8FBF),
  ]

  static func accent(_ spaceId: String?, in spaces: [Space]) -> Color {
    let pair: (dark: UInt32, light: UInt32) =
      spaceId == "other" || spaceId == nil
      ? (0xA0A0A0, 0x839496) : accents[max(0, spaces.firstIndex { $0.id == spaceId } ?? 0) % accents.count]
    return dynamic(dark: pair.dark, light: pair.light)
  }

  /// "Northwind" → "NO", "Side project" → "SP" (web/src/lib.js initials)
  static func initials(_ title: String) -> String {
    let words = title.split { $0 == " " || $0 == "-" }.map(String.init).filter { !$0.isEmpty }
    if words.count >= 2 { return (String(words[0].prefix(1)) + String(words[1].prefix(1))).uppercased() }
    let w = words.first ?? "?"
    let caps = w.filter(\.isUppercase)
    if caps.count >= 2 && caps.count < w.count { return String(caps.prefix(2)) }
    return String(w.prefix(2)).uppercased()
  }

  static func label(_ status: String) -> String {
    switch status {
    case "working": "Working"
    case "needs_input": "Needs you"
    case "failed": "Failed"
    case "live_elsewhere": "Open on the Mac"
    case "dormant": "Not running"
    case "unknown": "Activity unknown"
    default: "Open"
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

  /// The same for VoiceOver: "now", "5 minutes", "2 hours".
  static func spoken(_ ms: Double, now: Date) -> String {
    let s = max(0, now.timeIntervalSince1970 - ms / 1000)
    if s < 60 { return "now" }
    let (n, unit) = s < 3600 ? (Int(s / 60), "minute") : s < 86400 ? (Int(s / 3600), "hour") : (Int(s / 86400), "day")
    return "\(n) \(unit)\(n == 1 ? "" : "s")"
  }
}

extension Color {
  init(hex: UInt32) {
    self.init(red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
  }
}

/// A chat's status: a dot; it breathes while the chat works, and glows while it waits for you.
struct StatusDot: View {
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  let status: String
  var size: CGFloat = 9

  var body: some View {
    Circle()
      .fill(Theme.color(status))
      .frame(width: size, height: size)
      .shadow(color: status == "needs_input" ? Theme.needs.opacity(0.7) : .clear, radius: 4)
      .phaseAnimator(status == "working" && !reduceMotion ? [1.0, 0.35] : [1.0]) { dot, opacity in
        dot.opacity(opacity)
      } animation: { _ in .easeInOut(duration: 0.9) }
      .accessibilityLabel(Theme.label(status))
  }
}

extension Agent {
  /// The status its dot shows: an idle chat nobody can attach to is asleep, grey, as on the Mac.
  var dot: String { state == .asleep ? "dormant" : status }
}
