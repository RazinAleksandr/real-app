import RealKit
import SwiftUI

/// One chat: its transcript (built only from the Mac's /messages, so it works for every chat), a one-tap answer for
/// questions, and a composer that types into the session on the Mac.
struct ChatView: View {
  let agentId: String
  @Environment(AppModel.self) private var model
  @State private var chat: ChatModel
  @State private var draft = ""
  @State private var sent = 0
  @FocusState private var focused: Bool

  init(agentId: String) {
    self.agentId = agentId
    _chat = State(initialValue: ChatModel(agentId: agentId))
  }

  private var agent: Agent? { model.agent(agentId) }

  var body: some View {
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 18) {
        if chat.hasMore {
          Button("Earlier messages") { Task { await chat.loadOlder(model.api) } }
            .buttonStyle(.glass)
            .frame(maxWidth: .infinity)
        }
        ForEach(chat.items) { item in
          switch item {
          case .message(let m):
            if m.role == "user" { UserBubble(text: m.text ?? "") } else { MarkdownText(text: m.text ?? "") }
          case .steps(let list):
            StepsRow(steps: list)
          case .question(let m, let answered):
            QuestionCard(
              message: m, answered: answered, chosen: chat.chosen[m.id], enabled: chat.keysAllowed
            ) { n in
              sent += 1
              Task { await chat.pick(m, option: n, api: model.api) }
            }
          }
        }
        ForEach(chat.pending) { p in UserBubble(text: p.text, pending: true) }
        if agent?.status == "working" { TypingDots().transition(.opacity) }
      }
      .padding(.horizontal, 16)
      .padding(.vertical, 12)
      .animation(.snappy, value: chat.messages.count)
    }
    .defaultScrollAnchor(.bottom)
    .defaultScrollAnchor(.bottom, for: .sizeChanges)
    .scrollDismissesKeyboard(.interactively)
    .overlay {
      if !chat.loaded {
        if let error = chat.error {
          ContentUnavailableView("Can’t load this chat", systemImage: "exclamationmark.bubble", description: Text(error))
        } else {
          ProgressView()
        }
      } else if chat.items.isEmpty && chat.pending.isEmpty {
        ContentUnavailableView("No messages yet", systemImage: "text.bubble")
      }
    }
    .safeAreaInset(edge: .top, spacing: 0) { ConnectionBanner() }
    .safeAreaInset(edge: .bottom, spacing: 0) {
      VStack(spacing: 6) {
        if let error = chat.error, chat.loaded {
          Text(error)
            .font(.footnote)
            .foregroundStyle(Theme.failed)
            .multilineTextAlignment(.center)
            .padding(.horizontal, 24)
            .onTapGesture { chat.error = nil }
        }
        Composer(
          text: $draft, focused: $focused, enabled: chat.canSend,
          placeholder: chat.loaded && !chat.canSend ? (chat.reason ?? "Read-only") : "Message",
          keysAllowed: chat.keysAllowed
        ) {
          let text = draft
          draft = ""
          sent += 1
          Task { if !(await chat.send(text, api: model.api)) { draft = text } }
        } onKey: { seq in
          sent += 1
          Task { await chat.key(seq, api: model.api) }
        }
      }
    }
    .navigationTitle(agent?.title ?? "Chat")
    .navigationBarTitleDisplayMode(.inline)
    .navigationSubtitle(subtitle)
    .toolbarTitleDisplayMode(.inline)
    .task { await chat.run(model) }
    .sensoryFeedback(.impact(weight: .light), trigger: sent)
  }

  private var subtitle: String {
    guard let agent else { return "" }
    let via: String? =
      switch chat.sendVia {
      case "attach": nil
      case "resume": "asleep, wakes when you write"
      case "vscode": "in VS Code"
      default: chat.loaded ? "read-only" : nil
      }
    return [Theme.label(agent.status), model.space(agent.spaceId)?.title, via].compactMap { $0 }.joined(separator: " · ")
  }
}

/// The message field in a glass capsule, the send button, and (for a live session) the keys a phone keyboard lacks.
private struct Composer: View {
  @Binding var text: String
  var focused: FocusState<Bool>.Binding
  let enabled: Bool
  let placeholder: String
  let keysAllowed: Bool
  let onSend: () -> Void
  let onKey: (String) -> Void

  private static let keys: [(String, String, String)] = [
    ("Esc", "escape", "\u{1B}"),
    ("Up", "arrow.up", "\u{1B}[A"),
    ("Down", "arrow.down", "\u{1B}[B"),
    ("Enter", "return", "\r"),
    ("Tab", "arrow.right.to.line", "\t"),
    ("Shift-Tab", "arrow.left.to.line", "\u{1B}[Z"),
    ("Ctrl-C", "xmark.octagon", "\u{03}"),
  ]

  private var canSend: Bool { enabled && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

  var body: some View {
    GlassEffectContainer(spacing: 10) {
      HStack(alignment: .bottom, spacing: 10) {
        if keysAllowed {
          Menu {
            ForEach(Self.keys, id: \.0) { key in
              Button(key.0, systemImage: key.1) { onKey(key.2) }
            }
          } label: {
            Image(systemName: "keyboard")
              .font(.system(size: 17, weight: .medium))
              .frame(width: 46, height: 46)
          }
          .glassEffect(.regular.interactive(), in: .circle)
        }
        HStack(alignment: .bottom, spacing: 6) {
          TextField(placeholder, text: $text, axis: .vertical)
            .lineLimit(1...6)
            .focused(focused)
            .disabled(!enabled)
            .padding(.vertical, 12)
            .padding(.leading, 16)
          Button(action: onSend) {
            Image(systemName: "arrow.up")
              .font(.system(size: 15, weight: .bold))
              .frame(width: 30, height: 30)
          }
          .buttonStyle(.glassProminent)
          .buttonBorderShape(.circle)
          .disabled(!canSend)
          .padding(.trailing, 6)
          .padding(.bottom, 6)
        }
        .glassEffect(.regular.interactive(), in: .rect(cornerRadius: 23))
      }
    }
    .padding(.horizontal, 12)
    .padding(.top, 4)
    .padding(.bottom, 8)
  }
}
