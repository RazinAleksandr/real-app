import RealKit
import SwiftUI

/// One chat: its transcript (built only from the Mac's /messages, so it works for every chat), a one-tap answer for
/// questions, and a composer that types into the session on the Mac.
struct ChatView: View {
  let agentId: String
  @Environment(AppModel.self) private var model
  @State private var chat: ChatModel
  @State private var draft = ""
  @State private var showNotes = false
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
    .toolbar {
      if let agent {
        ToolbarItem(placement: .topBarTrailing) {
          Button("Notes", systemImage: "book.pages") { showNotes = true }
            .disabled(!chat.canSend)
        }
        ToolbarItem(placement: .topBarTrailing) {
          Menu("More", systemImage: "ellipsis") {
            Button(agent.pinned == true ? "Unpin" : "Pin", systemImage: agent.pinned == true ? "pin.slash" : "pin") {
              Task { await model.patch(agent.id, ["pinned": agent.pinned != true]) }
            }
            Button("Show on Map", systemImage: "map") {
              model.mapFocus = agent.spaceId
              model.tab = .map
            }
            Divider()
            Button("Archive", systemImage: "archivebox", role: .destructive) {
              Task { await model.patch(agent.id, ["archived": true]) }
            }
          }
        }
      }
    }
    .sheet(isPresented: $showNotes) {
      if let agent {
        NotesForChat(agent: agent) { line in
          draft = draft.isEmpty ? line : draft + "\n\n" + line
          showNotes = false
          focused = true
        }
        .presentationDetents([.medium, .large])
      }
    }
    .toolbar(.hidden, for: .tabBar)
    .task { await chat.run(model) }
    .onAppear { model.seen(agentId) }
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
    let place = agent.projectId == nil ? model.space(agent.spaceId)?.title : model.projectTitle(model.space(agent.spaceId), agent.projectId)
    return [Theme.label(agent.status), place, via].compactMap { $0 }.joined(separator: " · ")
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

/// The notes of a chat's project and its Space's General (web Chat.jsx notes picker). A tap adds the note to the message
/// being written; nothing is sent until you tap send.
private struct NotesForChat: View {
  @Environment(AppModel.self) private var model
  let agent: Agent
  let add: (String) -> Void

  var body: some View {
    let space = model.space(agent.spaceId)
    let mine = model.journal.notes.filter { $0.spaceId == agent.spaceId && ($0.projectId == agent.projectId || $0.projectId == nil) }
    let groups: [(String, [Note])] = [
      (model.projectTitle(space, agent.projectId), mine.filter { $0.projectId == agent.projectId && agent.projectId != nil }),
      ("\(space?.title ?? "Space") · General", mine.filter { $0.projectId == nil }),
    ].filter { !$0.1.isEmpty }
    NavigationStack {
      List {
        ForEach(groups, id: \.0) { title, notes in
          Section {
            ForEach(notes) { n in
              Button { add(Self.line(n, space: space, model: model)) } label: {
                VStack(alignment: .leading, spacing: 3) {
                  if let t = n.title, !t.isEmpty { Text(t).font(.body.weight(.semibold)) }
                  if let text = n.text, !text.isEmpty { Text(text).font(.subheadline).foregroundStyle(.secondary).lineLimit(3) }
                  Text(n.date.formatted(date: .abbreviated, time: .shortened)).font(.caption).foregroundStyle(.tertiary)
                }
                .foregroundStyle(.primary)
              }
            }
          } header: {
            HStack {
              Text(title)
              Spacer()
              Button("Add All") { add(notes.map { Self.line($0, space: space, model: model) }.joined(separator: "\n\n")) }
                .font(.caption.weight(.semibold))
                .textCase(nil)
            }
          }
        }
      }
      .overlay {
        if groups.isEmpty {
          ContentUnavailableView("No notes here yet", systemImage: "book.closed", description: Text("Notes in this chat’s project show up here."))
        }
      }
      .navigationTitle("Notes")
      .navigationSubtitle("Nothing is sent until you tap send")
      .navigationBarTitleDisplayMode(.inline)
    }
  }

  /// The words a note adds to a message (web Chat.jsx), with where its files are on the Mac.
  static func line(_ n: Note, space: Space?, model: AppModel) -> String {
    let place = n.projectId == nil ? "\(space?.title ?? "") › General" : "\(space?.title ?? "") › \(model.projectTitle(space, n.projectId))"
    var out = "[Journal note · \(n.date.formatted(.dateTime.day().month(.abbreviated).hour().minute())) · \(place)]"
    if let t = n.title, !t.isEmpty { out += "\n" + t }
    if let text = n.text, !text.isEmpty { out += "\n" + text }
    let files = (n.attachments ?? []).map(\.name)
    if !files.isEmpty { out += "\nAttached: " + files.joined(separator: ", ") }
    return out
  }
}
