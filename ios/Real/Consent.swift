// The question before anything of yours goes to an agent's AI service (RealKit AIConsent): what is sent, where it goes,
// Allow or Not Now; and the same text in About Real → AI Services, where the answer can be changed.
// A change of the list below raises `AIConsent.version`, so everyone is asked again.
import RealKit
import SwiftUI

/// What is sent and who gets it. Keep it in step with the privacy page (site/src/pages/privacy.*.html).
private struct ConsentText: View {
  private static let services: [(agent: String, service: String)] = [
    ("Claude Code", "Anthropic, or the provider set on that account"),
    ("Codex", "OpenAI"),
    ("Antigravity", "Google"),
    ("Qwen Code", "the provider set in it"),
    ("Kimi Code", "Moonshot AI, or the provider set in it"),
    ("OpenCode", "the provider set in it, or its own free models without one"),
  ]

  var body: some View {
    VStack(alignment: .leading, spacing: 20) {
      part("What is sent") {
        Text("What you write, pick or record here: messages, answers and terminal input, photos and files, AJournal notes and voice recordings, and names you give to chats, projects and Spaces.")
      }
      part("Where it goes") {
        Text("It goes end-to-end encrypted to your own computer; Real has no servers that can read it. There, the agent you chose sends it to its AI service under your account:")
        VStack(alignment: .leading, spacing: 8) {
          ForEach(Self.services, id: \.agent) { s in
            Text("\(Text(s.agent).fontWeight(.semibold).foregroundStyle(.primary)): \(s.service)")
          }
        }
        .padding(.leading, 12)
      }
      part("AJournal and Proactive") {
        Text("Real on your computer uses your Claude Code or Codex account to file notes and to turn recordings into text. Where you turn on Proactive, it also reads recent chats and notes.")
      }
    }
    .font(.subheadline)
    .foregroundStyle(.secondary)
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private func part(_ title: String, @ViewBuilder text: () -> some View) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(title).font(.headline).foregroundStyle(.primary).accessibilityAddTraits(.isHeader)
      text()
    }
  }
}

/// The question. Only its two buttons close it, so the answer is always a choice.
private struct ConsentSheet: View {
  let answer: (Bool) -> Void

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 20) {
        Text("Send to AI Services?")
          .font(.title.weight(.bold))
          .accessibilityAddTraits(.isHeader)
        ConsentText()
      }
      .padding(.horizontal, 24)
      .padding(.top, 32)
      .padding(.bottom, 16)
    }
    .scrollEdgeEffectStyle(.hard, for: .bottom)  // large text would show through under the buttons
    .safeAreaBar(edge: .bottom) {
      VStack(spacing: 10) {
        button("Allow") { answer(true) }.buttonStyle(.glassProminent)
        button("Not Now") { answer(false) }.buttonStyle(.glass)
        Text("You can change this in About Real → AI Services. [Privacy Policy](\(Links.privacy.absoluteString))")
          .font(.footnote)
          .foregroundStyle(.secondary)
          .multilineTextAlignment(.center)
      }
      .dynamicTypeSize(...DynamicTypeSize.accessibility1)  // the text above needs the room
      .padding(.horizontal, 24)
      .padding(.vertical, 12)
    }
  }

  private func button(_ title: String, action: @escaping () -> Void) -> some View {
    Button(action: action) { Text(title).font(.headline).frame(maxWidth: .infinity).padding(.vertical, 6) }
  }
}

/// About Real → AI Services: the same text, and the answer to change. Open in the demo too, which itself sends nothing.
struct ConsentSettings: View {
  private var consent: AIConsent { .shared }

  var body: some View {
    List {
      Section {
        Toggle("Send to AI Services", isOn: Binding(get: { consent.allowed }, set: { $0 ? consent.allow() : consent.revoke() }))
      } footer: {
        Text(consent.allowed ? "Turn it off and nothing more is sent. You can still read everything." : "Nothing is sent until you allow it. You can still read everything.")
      }
      Section {
        ConsentText().padding(.vertical, 6)
        Link("Privacy Policy", destination: Links.privacy)
      }
    }
    .navigationTitle("AI Services")
    .navigationBarTitleDisplayMode(.inline)
  }
}

/// Shows the question over whatever is on screen (a chat, New chat, a note, an alert going away) in a window of its
/// own, so every way to send has the same one.
@MainActor
final class ConsentWindow {
  static let shared = ConsentWindow()
  private var window: UIWindow?

  func show() {
    guard window == nil else { return }
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    guard let scene = scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first else {
      return AIConsent.shared.answer(false)
    }
    let before = scene.keyWindow
    let w = UIWindow(windowScene: scene)
    w.windowLevel = .normal + 1
    w.overrideUserInterfaceStyle = AppTheme.saved.style
    w.rootViewController = UIViewController()
    w.rootViewController?.view.backgroundColor = .clear
    window = w
    w.makeKeyAndVisible()
    let sheet = UIHostingController(rootView: ConsentSheet { [weak self, weak w, weak before] yes in
      guard let self, let w, self.window === w else { return }
      self.window = nil
      w.rootViewController?.dismiss(animated: true) {
        w.isHidden = true
        before?.makeKey()
        AIConsent.shared.answer(yes)
      }
    }.tint(Theme.accent))
    sheet.isModalInPresentation = true
    w.rootViewController?.present(sheet, animated: true)
  }
}
