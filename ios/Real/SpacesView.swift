import RealKit
import SwiftUI

/// Home: what needs you, then your Spaces (web Mobile.jsx MobileHome).
struct SpacesTab: View {
  @Environment(AppModel.self) private var model
  @State private var path: [Route] = []

  var body: some View {
    NavigationStack(path: $path) {
      ScrollView {
        VStack(alignment: .leading, spacing: 26) {
          if !model.inbox.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
              SectionTitle(text: "Needs you", color: Theme.needs)
              ForEach(model.inbox) { a in
                NavigationLink(value: Route.chat(a.id)) { InboxCard(agent: a) }
                  .buttonStyle(.plain)
              }
            }
          }
          if !model.visibleSpaces.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
              SectionTitle(text: "Spaces")
              ForEach(model.visibleSpaces) { sp in
                NavigationLink(value: Route.space(sp.id)) { SpaceCard(space: sp) }
                  .buttonStyle(.plain)
              }
            }
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 16)
        .padding(.top, 4)
        .padding(.bottom, 24)
        .animation(.snappy, value: model.inbox.map(\.id))
      }
      .background(Color(.systemGroupedBackground))
      .overlay {
        if model.visibleSpaces.isEmpty {
          if model.loaded {
            ContentUnavailableView(
              "No chats yet", systemImage: "bubble.left.and.text.bubble.right",
              description: Text("Start one with the pencil above, or on your Mac."))
          } else {
            ProgressView()
          }
        }
      }
      .refreshable { await model.refresh() }
      .navigationTitle("Real")
      .navigationSubtitle(subtitle)
      .toolbar {
        ToolbarItem(placement: .topBarTrailing) { NewChatButton() }
        ToolbarSpacer(.fixed, placement: .topBarTrailing)
        ToolbarItem(placement: .topBarTrailing) { MacMenu() }
      }
      .onChange(of: model.opening) { _, id in
        guard let id else { return }
        model.opening = nil
        model.tab = .spaces
        path.append(.chat(id))
      }
      .safeAreaInset(edge: .top, spacing: 0) { ConnectionBanner() }
      .routes()
    }
    #if DEBUG
      .onAppear {
        if let id = Fixtures.open, path.isEmpty { path = [.chat(id)] }
        if let r = Fixtures.route, r.hasPrefix("space:"), path.isEmpty { path = [.space(String(r.dropFirst(6)))] }
      }
    #endif
  }

  private var subtitle: String {
    let working = model.live.filter { $0.status == "working" }.count
    let needs = model.live.filter { $0.status == "needs_input" }.count
    guard model.isReady else { return model.macName }
    var parts = [model.macName]
    if working > 0 { parts.append("\(working) working") }
    if needs > 0 { parts.append("\(needs) waiting") }
    return parts.joined(separator: " · ")
  }
}

struct SectionTitle: View {
  let text: String
  var color: Color = .primary

  var body: some View {
    Text(text)
      .font(.title3.weight(.bold))
      .foregroundStyle(color)
      .padding(.horizontal, 4)
  }
}

/// A Space on the home screen: its mark, size, what is going on, and the latest chat.
private struct SpaceCard: View {
  @Environment(AppModel.self) private var model
  @Environment(\.dynamicTypeSize) private var typeSize
  let space: Space

  var body: some View {
    let chats = model.chats(in: space.id)
    let projects = Set(chats.compactMap(\.projectId)).union((space.projects ?? []).map(\.id)).count
    // the largest text sizes: the counts go under the name, the latest chat's prompt is left out
    let big = typeSize.isAccessibilitySize
    VStack(alignment: .leading, spacing: 12) {
      HStack(spacing: 14) {
        if !big { SpaceMark(space: space, size: 46) }
        VStack(alignment: .leading, spacing: 2) {
          Text(space.title).font(.headline)
          Text(projects > 0 ? "\(plural(chats.count, "chat")) · \(plural(projects, "project"))" : plural(chats.count, "chat"))
            .font(.subheadline)
            .foregroundStyle(.secondary)
          if big { StatusCounts(chats: chats).padding(.top, 4) }
        }
        Spacer(minLength: 8)
        if !big { StatusCounts(chats: chats) }
        Image(systemName: "chevron.right")
          .font(.footnote.weight(.semibold))
          .foregroundStyle(.tertiary)
      }
      if let latest = chats.first, !big {
        Divider()
        HStack(spacing: 8) {
          StatusDot(status: latest.status, size: 7)
          Text(latest.title).font(.subheadline.weight(.medium)).lineLimit(1)
          if let p = latest.lastPrompt {
            Text(MarkdownText.preview(p)).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
          }
          Spacer(minLength: 4)
          TimelineView(.everyMinute) { ctx in
            Text(Theme.ago(latest.lastActiveDate, now: ctx.date))
              .font(.footnote)
              .foregroundStyle(.secondary)
              .monospacedDigit()
          }
        }
      }
    }
    .padding(16)
    .background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 22))
    .contentShape(.rect(cornerRadius: 22))
  }
}

/// A Space's mark: its initials on its accent color.
struct SpaceMark: View {
  @Environment(AppModel.self) private var model
  let space: Space
  var size: CGFloat = 40

  var body: some View {
    let accent = model.accent(space.id)
    RoundedRectangle(cornerRadius: size * 0.3, style: .continuous)
      .fill(accent.gradient)
      .frame(width: size, height: size)
      .overlay {
        Text(Theme.initials(space.title))
          .font(.system(size: size * 0.36, weight: .bold, design: .rounded))
          .foregroundStyle(.white)
      }
      .shadow(color: accent.opacity(0.35), radius: 6, y: 3)
      .accessibilityHidden(true)  // the Space's name is next to it
  }
}

/// A chat waiting for you (or just finished), as a card on the home screen.
private struct InboxCard: View {
  @Environment(AppModel.self) private var model
  @Environment(\.dynamicTypeSize) private var typeSize
  let agent: Agent

  var body: some View {
    let needs = agent.status == "needs_input"
    VStack(alignment: .leading, spacing: 6) {
      HStack(spacing: 8) {
        if needs {
          StatusDot(status: agent.status)
        } else {
          Image(systemName: "checkmark.circle.fill").foregroundStyle(Theme.open).font(.subheadline)
        }
        Text(agent.title).font(.body.weight(.semibold)).lineLimit(typeSize.isAccessibilitySize ? 2 : 1)
        Spacer(minLength: 8)
        if !typeSize.isAccessibilitySize {
          Text(needs ? "Needs you" : "Finished")
            .font(.caption.weight(.semibold))
            .foregroundStyle(needs ? Theme.needs : Theme.open)
        }
      }
      if let text = agent.lastReply ?? agent.lastPrompt, !text.isEmpty {
        Text(MarkdownText.preview(text)).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
      }
      if let space = model.space(agent.spaceId) {
        HStack(spacing: 5) {
          Circle().fill(model.accent(space.id)).frame(width: 6, height: 6)
          Text(agent.projectId == nil ? space.title : "\(space.title) · \(model.projectTitle(space, agent.projectId))")
        }
        .font(.caption)
        .foregroundStyle(.secondary)
      }
    }
    .padding(14)
    .background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 20))
    .overlay {
      RoundedRectangle(cornerRadius: 20).strokeBorder((needs ? Theme.needs : Theme.open).opacity(0.45), lineWidth: 1)
    }
    .contentShape(.rect(cornerRadius: 20))
  }
}

/// One Space: pinned chats, then each project with its newest chats, then General (web MobileSpace).
struct SpaceView: View {
  @Environment(AppModel.self) private var model
  let spaceId: String
  /// Chats shown per project before "All N chats".
  private let perProject = 3

  private struct Group: Identifiable {
    let id: String?
    let title: String
    let chats: [Agent]
  }

  var body: some View {
    let space = model.space(spaceId)
    let chats = model.chats(in: spaceId)
    let pinned = chats.filter { $0.pinned == true }
    List {
      if !pinned.isEmpty {
        Section("Pinned") {
          ForEach(pinned) { a in row(a) }
        }
      }
      ForEach(groups(space, chats)) { g in
        Section {
          ForEach(g.chats.prefix(perProject)) { a in row(a) }
          if g.chats.count > perProject {
            NavigationLink(value: Route.project(space: spaceId, project: g.id)) {
              Text("All \(g.chats.count) chats").foregroundStyle(.tint)
            }
          }
        } header: {
          HStack(spacing: 6) {
            Text(g.title)
            Text("\(g.chats.count)").foregroundStyle(.tertiary)
          }
        }
      }
    }
    .listStyle(.insetGrouped)
    .overlay {
      if chats.isEmpty { ContentUnavailableView("No chats in this Space", systemImage: "bubble.left.and.bubble.right") }
    }
    .refreshable { await model.refresh() }
    .navigationTitle(space?.title ?? "Space")
    .navigationSubtitle(shortPath(space?.root) ?? "")
    .toolbar {
      ToolbarItem(placement: .topBarTrailing) { NewChatButton(spaceId: spaceId) }
      ToolbarSpacer(.fixed, placement: .topBarTrailing)
      ToolbarItem(placement: .topBarTrailing) {
        Button("Show on Map", systemImage: "map") {
          model.mapFocus = spaceId
          model.tab = .map
        }
      }
    }
  }

  private func row(_ a: Agent) -> some View {
    NavigationLink(value: Route.chat(a.id)) { ChatRow(agent: a) }
      .modifier(ChatSwipes(agent: a))
  }

  /// Projects by their latest chat, General last.
  private func groups(_ space: Space?, _ chats: [Agent]) -> [Group] {
    let byProject = Dictionary(grouping: chats) { $0.projectId }
    var out = byProject.compactMap { pid, list -> Group? in
      guard let pid else { return nil }
      return Group(id: pid, title: model.projectTitle(space, pid), chats: list)
    }
    out.sort { ($0.chats.first?.lastActive ?? 0) > ($1.chats.first?.lastActive ?? 0) }
    if let general = byProject[nil] { out.append(Group(id: nil, title: "General", chats: general)) }
    return out
  }
}

/// Every chat of one project (or of the Space's General).
struct ProjectView: View {
  @Environment(AppModel.self) private var model
  let spaceId: String
  let projectId: String?

  var body: some View {
    let space = model.space(spaceId)
    let chats = model.chats(in: spaceId).filter { $0.projectId == projectId }
    List(chats) { a in
      NavigationLink(value: Route.chat(a.id)) { ChatRow(agent: a) }
        .modifier(ChatSwipes(agent: a))
    }
    .listStyle(.insetGrouped)
    .navigationTitle(model.projectTitle(space, projectId))
    .navigationSubtitle(space?.title ?? "")
    .toolbar {
      ToolbarItem(placement: .topBarTrailing) { NewChatButton(spaceId: spaceId, projectId: projectId) }
    }
  }
}

/// Search every chat by name, prompt or reply; recent chats while the field is empty.
struct SearchTab: View {
  @Environment(AppModel.self) private var model
  @State private var query = ""
  @State private var path: [Route] = []

  var body: some View {
    NavigationStack(path: $path) {
      List {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        if q.isEmpty {
          Section("Recent") {
            ForEach(model.live.sorted { ($0.lastActive ?? 0) > ($1.lastActive ?? 0) }.prefix(20)) { a in row(a) }
          }
        } else {
          let hits = model.live.filter { a in
            [a.title, a.lastPrompt ?? "", a.lastReply ?? ""].contains { $0.lowercased().contains(q) }
          }
          ForEach(model.spaces) { sp in
            let list = hits.filter { $0.spaceId == sp.id }.sorted { ($0.lastActive ?? 0) > ($1.lastActive ?? 0) }
            if !list.isEmpty {
              Section(sp.title) { ForEach(list) { a in row(a) } }
            }
          }
        }
      }
      .listStyle(.insetGrouped)
      .overlay {
        if !query.isEmpty && !model.live.contains(where: { $0.title.lowercased().contains(query.lowercased()) || ($0.lastPrompt ?? "").lowercased().contains(query.lowercased()) || ($0.lastReply ?? "").lowercased().contains(query.lowercased()) }) {
          ContentUnavailableView.search(text: query)
        }
      }
      .navigationTitle("Search")
      .searchable(text: $query, prompt: "Chats, prompts, replies")
      .routes()
    }
  }

  private func row(_ a: Agent) -> some View {
    NavigationLink(value: Route.chat(a.id)) { ChatRow(agent: a, showPlace: true) }
  }
}

/// "1 chat", "3 chats"
func plural(_ n: Int, _ word: String) -> String { n == 1 ? "1 \(word)" : "\(n) \(word)s" }
