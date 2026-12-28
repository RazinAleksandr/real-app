import RealKit
import SwiftUI
import UserNotifications

/// Dark, light, or as the iPhone is (the Mac's Theme setting). Kept on this iPhone.
enum AppTheme: String, CaseIterable, Identifiable {
  case system, light, dark

  static let key = "theme"
  static var saved: AppTheme { AppTheme(rawValue: UserDefaults.standard.string(forKey: key) ?? "") ?? .system }

  var id: String { rawValue }
  var title: String { rawValue.capitalized }
  var style: UIUserInterfaceStyle {
    switch self {
    case .system: .unspecified
    case .light: .light
    case .dark: .dark
    }
  }

  /// On the windows, not `preferredColorScheme`: an open sheet keeps the old scheme when that goes back to nil.
  @MainActor func apply() {
    for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
      for w in scene.windows { w.overrideUserInterfaceStyle = style }
    }
  }
}

/// The gear at the top right of Spaces.
struct SettingsButton: View {
  @Environment(Intros.self) private var intros
  @State private var open = false
  @State private var page: SettingsView.Page?

  var body: some View {
    Button("Settings", systemImage: "gearshape") { open = true }
      .accessibilityIdentifier("settings")
      .sheet(isPresented: $open, onDismiss: { page = nil }) { SettingsView(start: $page) }
      .onChange(of: intros.action) { _, action in
        guard action == "app-icon" else { return }
        intros.action = nil
        page = .icon
        open = true
      }
      #if DEBUG
        .onAppear {
          if Fixtures.route == "consent" { ConsentWindow.shared.show() }
          if ["settings", "app-icon", "about", "machines", "add-computer"].contains(Fixtures.route) { open = true }
        }
      #endif
  }
}

/// Settings: how the app looks and opens chats, notifications, the computers, and what the app says about itself.
struct SettingsView: View {
  enum Page: Hashable { case icon, computers, ai, about }

  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var phase
  @Environment(AppModel.self) private var model
  @AppStorage(AppTheme.key) private var theme: AppTheme = .system
  @AppStorage("chatMode") private var chatMode: ChatMode = .terminal
  /// The page to open at (Try It in the "new feature" window).
  var start: Binding<Page?> = .constant(nil)
  @State private var path: [Page] = []
  @State private var notifications: UNAuthorizationStatus?

  var body: some View {
    NavigationStack(path: $path) {
      List {
        Section("Appearance") {
          Picker(selection: $theme) {
            ForEach(AppTheme.allCases) { Text($0.title).tag($0) }
          } label: {
            Label("Theme", systemImage: "circle.lefthalf.filled")
          }
          NavigationLink(value: Page.icon) {
            LabeledContent {
              HStack(spacing: 8) {
                Text(AppIcon.current.title)
                Image(AppIcon.current.image).resizable().frame(width: 28, height: 28).clipShape(.rect(cornerRadius: 6.5, style: .continuous))
              }
            } label: {
              Label("App Icon", systemImage: "app.badge.checkmark")
            }
          }
        }
        Section {
          Picker(selection: $chatMode) {
            Text("Terminal").tag(ChatMode.terminal)
            Text("Chat").tag(ChatMode.chat)
          } label: {
            Label("Open Chats In", systemImage: "bubble.left.and.text.bubble.right")
          }
        } header: {
          Text("Chats")
        } footer: {
          Text("The switch at the top of a chat changes it too.")
        }
        Section {
          Button(action: openNotifications) {
            LabeledContent {
              HStack(spacing: 6) {
                Text(notificationsState)
                Image(systemName: "arrow.up.forward").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
              }
            } label: {
              Label { Text("Notifications").foregroundStyle(Color.primary) } icon: { Image(systemName: "bell.badge") }
            }
          }
          .accessibilityHint("Opens iOS Settings.")
        } footer: {
          Text("Real tells you when a chat needs an answer while you are away from the computer.")
        }
        Section("Computers") {
          NavigationLink(value: Page.computers) {
            LabeledContent {
              Text(computersState)
            } label: {
              Label(model.manyMachines ? "Computers" : model.macName, systemImage: "laptopcomputer")
            }
          }
          if model.isDemo {
            Button("Leave the Demo", systemImage: "xmark.circle") {
              dismiss()
              model.leaveDemo()
            }
          }
        }
        Section("Privacy") {
          NavigationLink(value: Page.ai) {
            LabeledContent {
              Text(AIConsent.shared.allowed ? "Allowed" : "Not Allowed")
            } label: {
              Label("AI Services", systemImage: "sparkles")
            }
          }
          Link(destination: Links.privacy) { Label("Privacy Policy", systemImage: "hand.raised") }
        }
        Section {
          FeedbackButton()
          Link(destination: Links.support) { Label("Support", systemImage: "questionmark.circle") }
          NavigationLink(value: Page.about) { Label("About Real", systemImage: "info.circle") }
        }
      }
      .navigationTitle("Settings")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
      }
      .navigationDestination(for: Page.self) { page in
        switch page {
        case .icon: AppIconView()
        case .computers: MachinesView()
        case .ai: ConsentSettings()
        case .about: AboutView { dismiss() }
        }
      }
    }
    .onChange(of: theme) { _, t in t.apply() }
    // back from iOS Settings, the answer there may be another
    .task(id: phase) { notifications = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus }
    .onAppear { if let page = start.wrappedValue { path = [page] } }
    #if DEBUG
      .onAppear {
        if Fixtures.route == "app-icon" { path = [.icon] }
        if Fixtures.route == "about" { path = [.about] }
        if Fixtures.route == "machines" || Fixtures.route == "add-computer" { path = [.computers] }
      }
    #endif
  }

  private var notificationsState: String {
    switch notifications {
    case .authorized, .provisional, .ephemeral: "On"
    case .denied: "Off"
    case .notDetermined: "Not Set Up"
    default: ""
    }
  }

  private var computersState: String {
    if model.isDemo { return model.manyMachines ? "\(model.demoMachines.count + 1)" : "Demo" }
    return model.machines.count == 1 ? model.machines[0].status : "\(model.machines.count)"
  }

  private func openNotifications() {
    // iOS has no page for Real's notifications until it has asked
    if notifications == .notDetermined, !model.isDemo {
      Task {
        await model.setUpPush()
        notifications = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
      }
    } else if let url = URL(string: UIApplication.openNotificationSettingsURLString) {
      UIApplication.shared.open(url)
    }
  }
}
