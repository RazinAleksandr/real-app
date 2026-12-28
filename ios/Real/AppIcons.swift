import SwiftUI

/// The app's icons: Classic is the app's own, the others are alternates in the asset catalog (AppIcon-<Name>), made by
/// app/tools/app-icons. The same list as web/src/app-icons.js.
enum AppIcon: String, CaseIterable, Identifiable {
  case classic, ink, pixel, blocks, sunrise, keycap, neon, ribbon, poster, glass

  var id: String { rawValue }
  var title: String { rawValue.capitalized }
  var image: String { "Icon-\(title)" }
  /// nil: the app's own icon.
  var alternate: String? { self == .classic ? nil : "AppIcon-\(title)" }

  @MainActor static var current: AppIcon {
    let name = UIApplication.shared.alternateIconName
    return allCases.first { $0.alternate == name } ?? .classic
  }
}

/// Settings → App Icon: the icons in a grid; a tap changes it at once, and iOS says so itself.
struct AppIconView: View {
  @State private var current = AppIcon.current
  @State private var failed: String?
  @Environment(\.dynamicTypeSize) private var type
  @ScaledMetric(relativeTo: .subheadline) private var side = 84.0

  var body: some View {
    ScrollView {
      LazyVGrid(columns: columns, spacing: 22) {
        ForEach(AppIcon.allCases) { icon in
          let on = icon == current
          Button { pick(icon) } label: {
            VStack(spacing: 8) {
              Image(icon.image)
                .resizable()
                .frame(width: size, height: size)
                .clipShape(.rect(cornerRadius: size * 0.23, style: .continuous))
                .shadow(color: .black.opacity(0.18), radius: 8, y: 4)
                .padding(6)
                .overlay {
                  if on { RoundedRectangle(cornerRadius: size * 0.23 + 6, style: .continuous).strokeBorder(Theme.accent, lineWidth: 3) }
                }
              HStack(spacing: 5) {
                if on { Image(systemName: "checkmark.circle.fill").foregroundStyle(Theme.accent) }
                Text(icon.title).fontWeight(on ? .semibold : .regular).foregroundStyle(Color.primary)
              }
              .font(.subheadline)
            }
            .contentShape(.rect)
          }
          .buttonStyle(.plain)
          .accessibilityElement(children: .ignore)
          .accessibilityLabel(icon.title)
          .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
        }
      }
      .padding(20)
    }
    .background(Color(uiColor: .systemGroupedBackground))
    .sensoryFeedback(.selection, trigger: current)
    .navigationTitle("App Icon")
    .navigationBarTitleDisplayMode(.inline)
    .alert("The icon did not change", isPresented: Binding(get: { failed != nil }, set: { if !$0 { failed = nil } })) {
      Button("OK") {}
    } message: {
      Text(failed ?? "")
    }
  }

  private var size: CGFloat { min(side, 128) }

  /// Three in a row on an iPhone, two with the accessibility text sizes, as many as fit on an iPad.
  private var columns: [GridItem] {
    if type.isAccessibilitySize { return Array(repeating: GridItem(.flexible(), spacing: 12), count: 2) }
    if UIDevice.current.userInterfaceIdiom == .pad { return [GridItem(.adaptive(minimum: 140), spacing: 16)] }
    return Array(repeating: GridItem(.flexible(), spacing: 12), count: 3)
  }

  private func pick(_ icon: AppIcon) {
    guard icon != current else { return }
    let before = current
    current = icon
    Task {
      do { try await UIApplication.shared.setAlternateIconName(icon.alternate) } catch {
        current = before
        failed = error.localizedDescription
      }
    }
  }
}
