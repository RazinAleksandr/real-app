import RealKit
import SwiftUI

// The lists New chat opens: where the chat belongs, its agent and account, the folder it runs in. One tap picks and
// goes back; what is picked now has the checkmark.

/// A Space's projects under a row of the Spaces; typing searches the projects of all of them.
struct PlacePicker: View {
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  @State var spaceId: String?
  let projectId: String?
  let pick: (String?, String?) -> Void
  @State private var query = ""
  /// The Space picked now.
  private let current: String?

  init(spaceId: String?, projectId: String?, pick: @escaping (String?, String?) -> Void) {
    (_spaceId, current, self.projectId, self.pick) = (State(initialValue: spaceId), spaceId, projectId, pick)
  }

  var body: some View {
    let spaces = model.spaces.filter { !$0.isOther }
    let q = query.trimmingCharacters(in: .whitespaces)
    List {
      if !q.isEmpty {
        ForEach(spaces) { sp in
          let hits = projects(of: sp).filter { ChatOrder.match(q, names: [sp.title, model.projectTitle(sp, $0)], text: []) > 0 }
          if !hits.isEmpty { Section(model.spaceLabel(sp)) { ForEach(hits, id: \.self) { row(sp, $0) } } }
        }
      } else if let sp = spaces.first(where: { $0.id == spaceId }) {
        Section {
          row(sp, nil)
          ForEach(projects(of: sp).compactMap { $0 }, id: \.self) { row(sp, $0) }
        } header: {
          if spaces.count > 1 { chips(spaces) }
        } footer: {
          if let m = model.machineInfo(for: sp.id) { Text(m.online ? "On \(m.name)." : "\(m.name) is offline.") }
        }
      }
    }
    .overlay {
      if !q.isEmpty && !spaces.contains(where: { sp in projects(of: sp).contains { ChatOrder.match(q, names: [sp.title, model.projectTitle(sp, $0)], text: []) > 0 } }) {
        ContentUnavailableView.search(text: q)
      }
    }
    .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Find a project")
    .pickerBar("New Chat In")
  }

  /// In the order the Space's own screen has them.
  private func projects(of sp: Space) -> [String?] {
    let sort = ChatOrder.ProjectSort(rawValue: UserDefaults.standard.string(forKey: "projectSort") ?? "") ?? .phoneDefault
    let list = ChatOrder.spaceProjects((sp.projects ?? []).map(\.id), chats: model.live.filter { $0.spaceId == sp.id }, sort: sort) { model.projectTitle(sp, $0) }
    // a chat's project whose folder is gone cannot start one
    let there = Set((sp.projects ?? []).map(\.id))
    return [nil] + list.filter { $0 != nil && there.contains($0!) }
  }

  private func row(_ sp: Space, _ pid: String?) -> some View {
    let on = sp.id == current && pid == projectId
    let used = model.live.filter { $0.spaceId == sp.id && $0.projectId == pid }.compactMap(\.lastActiveDate).max()
    return PickRow(title: model.projectTitle(sp, pid), detail: pid == nil ? "Not about one project" : nil, trailing: Theme.ago(used), on: on) {
      pick(sp.id, pid)
      dismiss()
    } icon: {
      Image(systemName: pid == nil ? "tray" : "folder")
    }
  }

  private func chips(_ spaces: [Space]) -> some View {
    ScrollViewReader { scroller in
      ScrollView(.horizontal) {
        HStack(spacing: 8) {
          ForEach(spaces) { sp in
            let on = sp.id == spaceId
            Button { withAnimation(.snappy) { spaceId = sp.id } } label: {
              HStack(spacing: 6) {
                Circle().fill(model.accent(sp.id)).frame(width: 8, height: 8)
                Text(sp.title).font(.subheadline.weight(.semibold))
              }
              .foregroundStyle(on ? Color(.systemBackground) : .primary)
              .padding(.horizontal, 14)
              .frame(minHeight: 36)
              .background(on ? AnyShapeStyle(Color.primary) : AnyShapeStyle(Color(.secondarySystemGroupedBackground)), in: .capsule)
              .frame(minHeight: 44)
              .contentShape(.rect)
              .opacity(model.isReachable(sp.id) ? 1 : 0.5)
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(on ? .isSelected : [])
            .id(sp.id)
          }
        }
        .padding(.horizontal, 20)
      }
      .scrollIndicators(.hidden)
      .onAppear { scroller.scrollTo(spaceId, anchor: .center) }
    }
    .textCase(nil)
    .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 8, trailing: 0))
    .padding(.horizontal, -20)
  }
}

/// The agents this Space's computer has, each with its accounts: the Space's own, and the others for this one chat.
struct AgentPicker: View {
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  let space: Space
  let known: [Space.Account]
  let kind: String
  let account: Space.Account?
  let pick: (String, Space.Account?) -> Void

  var body: some View {
    let kinds = space.agentKinds
    let several = kinds.filter { space.accounts(of: $0, known: known).count > 1 }
    List {
      // an agent with several accounts lists them under its name; the others are a row each
      ForEach(several, id: \.self) { k in
        Section {
          let list = space.accounts(of: k, known: known)
          ForEach(Array(list.enumerated()), id: \.offset) { i, a in
            PickRow(title: a.who ?? "Default account", detail: line(k, a, own: i == 0), warning: isOut(a), on: k == kind && a.id == account?.id) {
              pick(k, a)
              dismiss()
            } icon: {
              AgentMark(kind: k)
            }
          }
        } header: {
          Text(AgentKind.name(k))
        } footer: {
          if k == several.last {
            Text("Another account is for this chat only. New chats in \(space.title) go on starting on its own.")
          }
        }
      }
      Section(several.isEmpty ? "" : "Other Agents") {
        ForEach(kinds.filter { !several.contains($0) }, id: \.self) { k in
          let a = space.accounts?[k]
          PickRow(title: AgentKind.name(k), detail: a.flatMap { isOut($0) ? problem(k, $0) : $0.who }, warning: a.map(isOut) == true, on: k == kind) {
            pick(k, a)
            dismiss()
          } icon: {
            AgentMark(kind: k)
          }
        }
      }
    }
    .pickerBar("Agent")
  }

  private func isOut(_ a: Space.Account) -> Bool { a.isSignedOut || a.problem == "expired" }

  private func problem(_ k: String, _ a: Space.Account) -> String {
    if a.signsInInChat { return "Not set up: type \(AgentKind.signInCommand(k)) in its chat" }
    return a.problem == "expired" ? "Signed out: sign in on the computer" : "Not signed in: sign in on the computer"
  }

  private func line(_ k: String, _ a: Space.Account, own: Bool) -> String? {
    if isOut(a) { return problem(k, a) }
    return [own && a.detail == space.title ? nil : a.detail, own ? "\(space.title)’s account" : nil].compactMap { $0 }.joined(separator: " · ")
  }
}

/// Where the chat runs: the main copy, the project's or the Space's folder, each with what it means; under them the
/// other worktrees, the ones used last first, with a search when there are many.
struct FolderPicker: View {
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  let space: Space
  let project: Project
  let agentKind: String
  let folder: RunFolder
  let pick: (RunFolder) -> Void
  @State private var query = ""

  var body: some View {
    let worktrees = Worktree.list(project, chats: model.agents.filter { $0.spaceId == space.id && $0.projectId == project.id })
    let q = query.trimmingCharacters(in: .whitespaces)
    let hits = q.isEmpty ? worktrees : worktrees.filter { $0.matches(q) }
    if worktrees.count > 6 {
      list(hits, all: worktrees.count, searching: !q.isEmpty)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Find a worktree or branch")
        .pickerBar("Runs In")
    } else {
      list(hits, all: worktrees.count, searching: false).pickerBar("Runs In")
    }
  }

  private func list(_ hits: [Worktree], all: Int, searching: Bool) -> some View {
    List {
      if !searching {
        Section {
          ForEach(RunFolder.fixed(project), id: \.self) { f in
            let label = FolderLabel(f, project: project, space: space)
            PickRow(title: label.title, detail: label.path, more: label.means(agentKind), on: f == folder) { choose(f) } icon: {
              Image(systemName: label.symbol)
            }
          }
        }
      }
      if !hits.isEmpty {
        Section {
          ForEach(hits) { w in
            PickRow(
              title: w.checkout.name, detail: w.checkout.branch, trailing: Theme.ago(w.lastUsed.map { Date(timeIntervalSince1970: $0 / 1000) }),
              on: folder == .worktree(w.checkout.path)
            ) { choose(.worktree(w.checkout.path)) } icon: {
              Image(systemName: "arrow.triangle.branch")
            }
          }
        } header: {
          Text(searching ? "Worktrees" : "Worktrees · \(all)")
        } footer: {
          if !searching { Text("Copies of the repository on their own branches. A worktree is picked for this chat only.") }
        }
      }
    }
    .overlay { if searching && hits.isEmpty { ContentUnavailableView.search(text: query) } }
  }

  private func choose(_ f: RunFolder) {
    pick(f)
    dismiss()
  }
}

/// A folder in words: in the list and on New chat's button.
struct FolderLabel {
  let folder: RunFolder
  let project: Project?
  let space: Space?

  init(_ folder: RunFolder, project: Project?, space: Space?) { (self.folder, self.project, self.space) = (folder, project, space) }

  private var copy: Project.Checkout? { folder.checkout(in: project) }
  private var inGit: Bool { project?.checkouts?.isEmpty == false }

  var title: String {
    switch folder {
    case .main: "Main copy"
    case .project: "Project folder"
    case .root: "Space folder"
    case .worktree: copy?.name ?? "Worktree"
    }
  }
  /// On the button: the copy by its folder's name.
  var short: String { copy?.name ?? title }
  var chip: String {
    switch folder {
    case .main: copy?.branch.map { "Main copy · \($0)" } ?? "Main copy"
    case .project: project?.title ?? ""
    case .root: space?.title ?? ""
    case .worktree: copy?.branch ?? "Worktree"
    }
  }
  var path: String? {
    switch folder {
    case .main, .worktree: [copy?.name, copy?.branch].compactMap { $0 }.joined(separator: " · ")
    case .project: shortPath(project?.path) ?? space?.root.map { "\(shortPath($0) ?? $0)/\(project?.id ?? "")" }
    case .root: shortPath(space?.root)
    }
  }
  var symbol: String {
    switch folder {
    case .main: "shippingbox"
    case .project: "folder"
    case .root: "square.stack.3d.up"
    case .worktree: "arrow.triangle.branch"
    }
  }
  /// What it is for, and what the agent reads there.
  func means(_ agentKind: String) -> String {
    let codex = agentKind == "codex" && inGit
    switch folder {
    case .main, .worktree: return "The repository itself, with its instructions for agents."
    case .project:
      if !inGit { return "The agent sees this project’s files." }
      return codex ? "Holds all the copies. Codex won’t read the repository’s AGENTS.md here." : "Holds all the copies, for work across them."
    case .root:
      return codex ? "For work across projects. Codex won’t read the repository’s AGENTS.md here." : "For work across projects."
    }
  }
}

/// A row of these lists: an icon, a name with a line under it, when it was used, the checkmark. Names keep to one line;
/// at the largest text sizes they get two.
private struct PickRow<Icon: View>: View {
  @Environment(\.dynamicTypeSize) private var typeSize
  let title: String
  var detail: String?
  var more: String?
  var trailing = ""
  var warning = false
  let on: Bool
  let action: () -> Void
  @ViewBuilder let icon: Icon

  var body: some View {
    Button(action: action) {
      HStack(spacing: 12) {
        if !typeSize.isAccessibilitySize { icon.foregroundStyle(.secondary).frame(width: 24) }
        VStack(alignment: .leading, spacing: 2) {
          Text(title).foregroundStyle(.primary).lineLimit(typeSize.isAccessibilitySize ? 2 : 1).truncationMode(.middle)
          if let detail, !detail.isEmpty {
            Text(detail)
              .font(.footnote)
              .foregroundStyle(warning ? AnyShapeStyle(Theme.needs) : AnyShapeStyle(.secondary))
              .lineLimit(typeSize.isAccessibilitySize || warning ? 2 : 1)
              .truncationMode(.middle)
          }
          if let more { Text(more).font(.footnote).foregroundStyle(.secondary) }
        }
        Spacer(minLength: 8)
        if !trailing.isEmpty { Text(trailing).font(.subheadline).foregroundStyle(.secondary).monospacedDigit() }
        // its place is kept, so the times stand in one column
        Image(systemName: "checkmark").font(.body.weight(.semibold)).foregroundStyle(Theme.accent).opacity(on ? 1 : 0).accessibilityHidden(true)
      }
      .frame(minHeight: 32)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
  }
}

extension View {
  fileprivate func pickerBar(_ title: String) -> some View { navigationTitle(title).navigationBarTitleDisplayMode(.inline) }
}

/// An agent's small mark, as the Mac draws it (web Accounts.jsx AgentMark): grey, as color means status.
struct AgentMark: View {
  let kind: String

  var body: some View {
    Group {
      switch kind {
      case "codex": Text(">_").font(.system(size: 13, weight: .bold, design: .monospaced))
      case "antigravity":
        MarkPath { p in
          p.move(to: .init(x: 1, y: 13))
          p.addCurve(to: .init(x: 8, y: 3), control1: .init(x: 5, y: 13), control2: .init(x: 5, y: 3))
          p.addCurve(to: .init(x: 15, y: 13), control1: .init(x: 11, y: 3), control2: .init(x: 11, y: 13))
        }
      case "qwen":
        MarkPath { p in
          p.addLines([.init(x: 8, y: 1.5), .init(x: 13.6, y: 4.75), .init(x: 13.6, y: 11.25), .init(x: 8, y: 14.5), .init(x: 2.4, y: 11.25), .init(x: 2.4, y: 4.75)])
          p.closeSubpath()
          for end in [CGPoint(x: 8, y: 14.5), .init(x: 13.6, y: 4.75), .init(x: 2.4, y: 4.75)] {
            p.move(to: .init(x: 8, y: 8))
            p.addLine(to: end)
          }
        }
      case "opencode":
        MarkPath { p in
          p.addRect(.init(x: 3.5, y: 2.5, width: 9, height: 11))
          p.addRect(.init(x: 6.5, y: 8.5, width: 3, height: 5))
        }
      case "kimi":
        MarkPath { p in
          p.addLines([.init(x: 3.5, y: 2), .init(x: 3.5, y: 14)])
          p.addLines([.init(x: 12.5, y: 2.5), .init(x: 3.5, y: 9.5)])
          p.addLines([.init(x: 7, y: 7), .init(x: 12.5, y: 13.5)])
        }
      default: Text("✻").font(.system(size: 17, weight: .medium))
      }
    }
    .accessibilityHidden(true)
  }
}

private struct MarkPath: View {
  let draw: (inout Path) -> Void

  var body: some View {
    Path { draw(&$0) }
      .stroke(style: .init(lineWidth: 1.7, lineCap: .round, lineJoin: .round))
      .frame(width: 16, height: 16)
  }
}
