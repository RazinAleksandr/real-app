import RealKit
import SwiftUI

/// Where a tap goes inside a tab's navigation stack.
enum Route: Hashable {
  case space(String)
  case chat(String)
}

extension [Route] {
  /// Opens a chat from another one: back to it when it is already on the way here, else on top, so Back (and the
  /// swipe from the edge) leads to the chat before.
  mutating func open(_ id: String) {
    if let i = lastIndex(of: .chat(id)) { removeSubrange((i + 1)...) } else { append(.chat(id)) }
  }
}

extension View {
  /// Keeps a tab's screens on a chat whose id changed: a Codex chat started without a message has a stand-in id
  /// until its first message, then the Mac gives the real one (`agent_renamed`).
  func followsRenames(_ path: Binding<[Route]>) -> some View {
    modifier(FollowRenames(path: path))
  }
}

private struct FollowRenames: ViewModifier {
  @Environment(AppModel.self) private var model
  @Binding var path: [Route]

  func body(content: Content) -> some View {
    content.onChange(of: model.renamed) { _, r in
      guard let r, path.contains(.chat(r.from)) else { return }
      path = path.map { $0 == .chat(r.from) ? .chat(r.to) : $0 }
    }
  }
}

/// Opens a chat in the current tab's navigation (the switcher, "Next", neighbours).
struct OpenChat {
  var go: (String) -> Void = { _ in }
  func callAsFunction(_ id: String) { go(id) }
}

extension EnvironmentValues {
  @Entry var openChat = OpenChat()
}

extension View {
  func routes() -> some View {
    navigationDestination(for: Route.self) { route in
      switch route {
      case .space(let id): SpaceView(spaceId: id)
      case .chat(let id): ChatView(agentId: id)
      }
    }
  }
}

/// A chat in a list: status, name, when, the last prompt; where it lives when the list mixes Spaces.
struct ChatRow: View {
  @Environment(AppModel.self) private var model
  let agent: Agent
  var showPlace = false
  /// With `showPlace`: the list is one Space's, so only the project is named.
  var inSpace = false
  /// One line of prompt (the switcher), not two.
  var compact = false
  /// The passage a search matched (its words in bold), in place of the last prompt.
  var passage: AttributedString? = nil

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 12) {
      StatusDot(status: agent.dot)
        .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 4 }
      VStack(alignment: .leading, spacing: 3) {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
          if agent.pinned == true {
            Image(systemName: "pin.fill").font(.caption2).foregroundStyle(.secondary)
          }
          if agent.branchOf != nil {
            Image(systemName: "arrow.triangle.branch")
              .font(.caption)
              .foregroundStyle(.secondary)
              .accessibilityLabel(model.branchedFrom(agent))
          }
          Text(agent.title)
            .font(.body.weight(.semibold))
            .lineLimit(1)
          if let mark = agent.mark {
            Text(mark)
              .font(.caption2.weight(.semibold))
              .foregroundStyle(.secondary)
              .padding(.horizontal, 5)
              .padding(.vertical, 1)
              .background(.quaternary, in: .capsule)
          }
          MomentMark(chat: agent.id)
          Spacer(minLength: 8)
          TimelineView(.everyMinute) { ctx in
            Text(Theme.ago(agent.lastActiveDate, now: ctx.date))
              .font(.subheadline)
              .foregroundStyle(.secondary)
              .monospacedDigit()
          }
        }
        if let passage {
          Text(passage)
            .font(.subheadline)
            .foregroundStyle(.secondary)
            .lineLimit(2)
        } else if let prompt = agent.lastPrompt, !prompt.isEmpty {
          Text(MarkdownText.preview(prompt))
            .font(.subheadline)
            .foregroundStyle(.secondary)
            .lineLimit(compact ? 1 : 2)
        }
        if showPlace, let space = model.space(agent.spaceId) {
          HStack(spacing: 5) {
            if inSpace {
              Text(model.projectTitle(space, agent.projectId))
            } else {
              Circle().fill(model.accent(space.id)).frame(width: 6, height: 6)
              HStack(spacing: 0) {
                Text(agent.projectId == nil ? space.title : "\(space.title) › \(model.projectTitle(space, agent.projectId))")
                // only the search lists it among the others; a long name is cut first
                if agent.archived == true { Text(" · Archived").layoutPriority(1) }
              }
            }
          }
          .font(.caption)
          .foregroundStyle(.secondary)
          .lineLimit(1)
        }
      }
    }
    .padding(.vertical, 3)
    .contentShape(.rect)
    .overlay {
      // Proactive sent it a message: a thin ring in the orb's violet until the chat is looked at after that turn
      if agent.proactiveAt != nil {
        RoundedRectangle(cornerRadius: 10, style: .continuous)
          .strokeBorder(Theme.orb[2], lineWidth: 1)
          .shadow(color: Theme.orb[2].opacity(0.35), radius: 3)
          .padding(.horizontal, -8)
          .padding(.vertical, -4)
          .allowsHitTesting(false)
          .accessibilityHidden(true)
      }
    }
  }
}

/// A branch's long press says where it came from (the Mac's tooltip); a tap there opens that chat.
struct BranchHint: ViewModifier {
  @Environment(AppModel.self) private var model
  @Environment(\.openChat) private var openChat
  let agent: Agent

  func body(content: Content) -> some View {
    if agent.branchOf != nil {
      content.contextMenu { BranchItem(agent: agent, openChat: openChat) }
    } else {
      content
    }
  }
}

private struct BranchItem: View {
  @Environment(AppModel.self) private var model
  let agent: Agent
  let openChat: OpenChat

  var body: some View {
    if let from = model.branchSource(agent) {
      Button(model.branchedFrom(agent), systemImage: "arrow.triangle.branch") { openChat(from.id) }
    } else {
      Label(model.branchedFrom(agent), systemImage: "arrow.triangle.branch")
    }
  }
}

/// An archived chat's long press, in the Archived list and in the search: Unarchive (and where a branch came from).
struct ArchivedMenu: ViewModifier {
  @Environment(AppModel.self) private var model
  @Environment(\.openChat) private var openChat
  let agent: Agent

  func body(content: Content) -> some View {
    if agent.archived == true {
      content.contextMenu {
        Button("Unarchive", systemImage: "tray.and.arrow.up") { model.unarchive(agent) }
        if agent.branchOf != nil { BranchItem(agent: agent, openChat: openChat) }
      }
    } else {
      content
    }
  }
}

/// In a branch's Chat view, where it left its first chat: a thin line naming that chat; a tap opens it.
struct BranchMark: View {
  let text: String
  let open: (() -> Void)?

  var body: some View {
    HStack(spacing: 8) {
      line
      Group {
        if let open {
          Button(action: open) { chip(chevron: true) }.buttonStyle(.plain)
        } else {
          chip(chevron: false)
        }
      }
      .layoutPriority(1) // the lines shrink first; the name is cut only when it is longer than the row
      line
    }
    .accessibilityElement(children: .combine)
  }

  private var line: some View { Rectangle().fill(Color(uiColor: .separator)).frame(minWidth: 12, maxHeight: 1) }

  private func chip(chevron: Bool) -> some View {
    HStack(spacing: 4) {
      Image(systemName: "arrow.triangle.branch")
      Text(text).lineLimit(1)
      if chevron { Image(systemName: "chevron.right").imageScale(.small) }
    }
    .font(.caption)
    .foregroundStyle(.secondary)
    .padding(.horizontal, 9)
    .padding(.vertical, 3)
    .overlay(Capsule().stroke(Color(uiColor: .separator)))
    .fixedSize(horizontal: false, vertical: true)
  }
}

/// Pin and Archive on a swipe, as on the Mac's chat menu.
struct ChatSwipes: ViewModifier {
  @Environment(AppModel.self) private var model
  let agent: Agent

  func body(content: Content) -> some View {
    content
      .swipeActions(edge: .leading) {
        Button(agent.pinned == true ? "Unpin" : "Pin", systemImage: agent.pinned == true ? "pin.slash" : "pin") {
          Task { await model.patch(agent.id, ["pinned": agent.pinned != true]) }
        }
        .tint(.orange)
      }
      .swipeActions(edge: .trailing) {
        Button("Archive", systemImage: "archivebox") {
          Task { await model.patch(agent.id, ["archived": true]) }
        }
        .tint(.indigo)
      }
  }
}

/// "● 2  ● 1": how many chats need you, work, or are open.
struct StatusCounts: View {
  let chats: [Agent]

  var body: some View {
    HStack(spacing: 10) {
      ForEach(Array(items.enumerated()), id: \.offset) { _, item in
        HStack(spacing: 4) {
          StatusDot(status: item.status, size: 7)
          Text("\(item.count)").font(.footnote.weight(.semibold)).monospacedDigit()
        }
      }
    }
  }

  private var items: [(status: String, count: Int)] {
    let needs = chats.filter { $0.state == .needs }.count
    let working = chats.filter { $0.state == .working }.count
    let open = chats.filter { $0.state == .open }.count
    return [("needs_input", needs), ("working", working), ("idle", open)].filter { $0.1 > 0 }
  }
}

/// While no machine answers, or in the demo: a glass capsule under the title. One machine of several being away
/// is no banner: its Spaces show dimmed.
struct ConnectionBanner: View {
  @Environment(AppModel.self) private var model

  var body: some View {
    if let text {
      HStack(spacing: 8) {
        if model.isDemo {
          Image(systemName: "play.rectangle.on.rectangle").foregroundStyle(Theme.accent).accessibilityHidden(true)
        } else {
          ProgressView().controlSize(.small)
        }
        Text(text).font(.footnote.weight(.medium))
        if model.isDemo {
          Button("Leave") { model.leaveDemo() }
            .font(.footnote.weight(.semibold))
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(.rect)
            .padding(.vertical, -12)
            .accessibilityLabel("Leave")
            .accessibilityHint("Ends the demo and goes back to pairing.")
        }
      }
      .padding(.horizontal, 14)
      .padding(.vertical, 8)
      .glassEffect(.regular, in: .capsule)
      .padding(.vertical, 6)
      .dynamicTypeSize(...DynamicTypeSize.xxLarge)  // one line over the content, not half the screen
      .transition(.move(edge: .top).combined(with: .opacity))
    }
  }

  private var text: String? {
    if model.isDemo { return model.demoBadge ? "Demo · sample data, nothing is sent" : nil }
    let relays = model.machines.compactMap(\.relay)
    guard !relays.isEmpty, !relays.contains(where: { [.ready, .failed, .stopped].contains($0.state) }) else { return nil }
    // the relay answers, the machine doesn't: asleep, off, offline, or Real quit or "Use from anywhere" turned off
    if relays.allSatisfy({ $0.state == .waiting }) {
      return relays.count == 1 ? "\(model.macName) is offline · open Real on it" : "Your computers are offline"
    }
    if relays.allSatisfy({ $0.state == .connecting && $0.retries >= 3 }) { return "No connection · check your network" }
    return relays.count == 1 ? "Connecting to \(model.macName)…" : "Connecting…"
  }
}

/// The computers in the toolbar: each with how it is, Computers… (rename, remove), Add Computer…, About; in the demo,
/// leaving it.
struct MacMenu: View {
  @Environment(AppModel.self) private var model
  @State private var list = false
  @State private var adding = false
  @State private var about = false

  var body: some View {
    Menu {
      if model.isDemo {
        Section("Demo") {
          Button("Leave the Demo", systemImage: "xmark.circle") { model.leaveDemo() }
        }
      } else {
        Section(model.machines.count == 1 ? model.macName : "Computers") {
          if model.machines.count > 1 {
            ForEach(model.machines) { m in
              Button { list = true } label: {
                Label(m.name, systemImage: m.isReady ? "circle.fill" : "circle")
                Text(m.status)
              }
            }
          }
          Button("Computers…", systemImage: "list.bullet") { list = true }
          Button("Add Computer…", systemImage: "plus") { adding = true }
        }
      }
      Button("About Real", systemImage: "info.circle") { about = true }
    } label: {
      Image(systemName: model.isDemo && model.demoBadge ? "play.rectangle.on.rectangle" : "laptopcomputer")
        .accessibilityLabel(model.isDemo ? "Demo" : model.machines.count == 1 ? model.macName : "Computers")
    }
    .sheet(isPresented: $about) { AboutView() }
    .sheet(isPresented: $list) { MachinesView() }
    #if DEBUG
      .onAppear {
        if Fixtures.route == "machines" { list = true }
        if Fixtures.route == "about" { about = true }
        if Fixtures.route == "consent" { ConsentWindow.shared.show() }
        if Fixtures.route == "add-computer" { adding = true }
      }
    #endif
    .sheet(isPresented: $adding) { AddMachineView() }
  }
}

/// "~/work/northwind" for a Space's folder.
func shortPath(_ path: String?) -> String? {
  guard let path else { return nil }
  let home = NSHomeDirectory()
  if let r = path.range(of: #"^/Users/[^/]+"#, options: .regularExpression), !home.isEmpty { return "~" + path[r.upperBound...] }
  return path
}

extension View {
  /// Trust and Start, for a 409 `untrusted`: "Trust <folder>?" with its path and what trusting it allows, as the agent
  /// asks in its own terminal. Cancel leaves everything as it was; `trust` gets the refusal to answer.
  func trustDialog(_ refusal: Binding<APIError?>, agentKind: String?, trust: @escaping (APIError) -> Void) -> some View {
    modifier(TrustDialog(refusal: refusal, agentKind: agentKind, trust: trust))
  }
}

private struct TrustDialog: ViewModifier {
  @Binding var refusal: APIError?
  let agentKind: String?
  let trust: (APIError) -> Void
  /// The one asked last: the title stays while the dialog goes away.
  @State private var shown: APIError?

  private var folder: String {
    guard let path = (refusal ?? shown)?.path, !path.isEmpty else { return "this folder" }
    return (path as NSString).lastPathComponent
  }

  private func agentName(_ e: APIError) -> String { (e.agent ?? agentKind) == "codex" ? "Codex" : "Claude Code" }

  func body(content: Content) -> some View {
    content
      .confirmationDialog(
        "Trust \(folder)?", isPresented: Binding(get: { refusal != nil }, set: { if !$0 { refusal = nil } }),
        titleVisibility: .visible, presenting: refusal
      ) { e in
        Button("Trust and Start") { trust(e) }
        Button("Cancel", role: .cancel) {}
      } message: { e in
        Text("\(e.path ?? "")\n\(agentName(e)) will be able to read and run code in this folder.")
      }
      .onChange(of: refusal?.path) { _, _ in if let refusal { shown = refusal } }
  }
}
