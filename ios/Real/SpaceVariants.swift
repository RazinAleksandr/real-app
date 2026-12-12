#if DEBUG
  import RealKit
  import SwiftUI

  /// Prototypes of the Space screen for the owner to choose from (-RealSpaceVariant A|B|C). Not shipped.
  enum SpaceVariant: String {
    case a = "A", b = "B", c = "C"
    static var chosen: SpaceVariant? { UserDefaults.standard.string(forKey: "RealSpaceVariant").flatMap(SpaceVariant.init) }
    /// -RealProject <id>: open that project's page (A, C).
    static var project: String? { UserDefaults.standard.string(forKey: "RealProject") }
  }

  struct SpaceVariantView: View {
    @Environment(AppModel.self) private var model
    let spaceId: String
    let variant: SpaceVariant
    @State private var openProject: ProjectKey?

    struct ProjectKey: Hashable, Identifiable {
      let id: String?
      var key: String { id ?? "general" }
    }

    struct Group {
      let id: String?
      let title: String
      let chats: [Agent]
      var needs: Int { chats.filter { $0.state == .needs }.count }
      var working: Int { chats.filter { $0.state == .working }.count }
      var newest: Agent? { ChatOrder.newestFirst(chats).first }
    }

    private var groups: [Group] {
      let space = model.space(spaceId)
      let chats = model.ordering.filter { $0.spaceId == spaceId }.map(model.current)
      let by = Dictionary(grouping: chats) { $0.projectId }
      return ChatOrder.spaceProjects((space?.projects ?? []).map(\.id), chats: chats, sort: .recent) { model.projectTitle(space, $0) }
        .map { Group(id: $0, title: model.projectTitle(space, $0), chats: by[$0] ?? []) }
    }

    var body: some View {
      let space = model.space(spaceId)
      Group_ {
        switch variant {
        case .a: liveFirst
        case .b: sections
        case .c: cards
        }
      }
      .navigationTitle(space?.title ?? "Space")
      .navigationSubtitle(shortPath(space?.root) ?? "")
      .toolbar {
        ToolbarItem(placement: .topBarTrailing) { NewChatButton(spaceId: spaceId) }
        ToolbarSpacer(.fixed, placement: .topBarTrailing)
        ToolbarItem(placement: .topBarTrailing) { Button("Show on Map", systemImage: "map") {} }
      }
      .navigationDestination(item: $openProject) { p in
        ProjectPage(spaceId: spaceId, projectId: p.id)
      }
      .onAppear {
        if let p = SpaceVariant.project { openProject = ProjectKey(id: p == "general" ? nil : p) }
      }
    }

    private var projectsHeader: some View {
      HStack(spacing: 18) {
        Text("Projects")
        Spacer()
        Image(systemName: "arrow.up.arrow.down").font(.body.weight(.semibold)).foregroundStyle(.tint)
        Image(systemName: "plus").font(.body.weight(.semibold)).foregroundStyle(.tint)
      }
      .font(.footnote.weight(.semibold))
    }

    // MARK: A: live chats first, then projects as one-line rows that open a project page (Mail, Slack, Files)

    private var liveFirst: some View {
      let live = groups.flatMap(\.chats).filter { $0.state == .needs || $0.state == .working }
        .sorted { ($0.state == .needs ? 0 : 1, -($0.lastActive ?? 0)) < ($1.state == .needs ? 0 : 1, -($1.lastActive ?? 0)) }
      return List {
        if !live.isEmpty {
          Section("Now") {
            ForEach(live) { a in
              NavigationLink(value: Route.chat(a.id)) { LiveChatRow(agent: a, place: model.projectTitle(model.space(spaceId), a.projectId)) }
            }
          }
        }
        Section {
          ForEach(groups, id: \.id) { g in
            Button { openProject = ProjectKey(id: g.id) } label: { FolderRow(group: g) }
              .buttonStyle(.plain)
          }
        } header: {
          projectsHeader
        }
      }
      .listStyle(.insetGrouped)
      .contentMargins(.bottom, 28, for: .scrollContent)
    }

    // MARK: B: every project as a section with its newest chats, one line each (Things 3, Linear)

    private var sections: some View {
      let full = groups.filter { !$0.chats.isEmpty }
      let empty = groups.filter { $0.chats.isEmpty }
      return List {
        ForEach(full, id: \.id) { g in
          Section {
            let order = ChatOrder.newestFirst(g.chats)
            let live = order.filter { $0.state == .needs || $0.state == .working }
            let rest = order.filter { !($0.state == .needs || $0.state == .working) }
            let shown = Array((live + rest).prefix(max(3, live.count)))
            ForEach(shown) { a in
              NavigationLink(value: Route.chat(a.id)) { LineChatRow(agent: a) }
            }
            if g.chats.count > shown.count {
              Button { openProject = ProjectKey(id: g.id) } label: {
                Text("\(g.chats.count - shown.count) more")
                  .font(.subheadline)
                  .foregroundStyle(Color.secondary)
                  .padding(.leading, 21)
              }
            }
          } header: {
            VStack(alignment: .leading, spacing: 14) {
            if g.id == full.first?.id { projectsHeader.foregroundStyle(Color.secondary) }
            HStack(alignment: .firstTextBaseline, spacing: 8) {
              Text(g.title).font(.headline).foregroundStyle(Color.primary)
              Text("\(g.chats.count)").font(.subheadline).foregroundStyle(.secondary).monospacedDigit()
              Spacer()
              if g.needs > 0 { Text("\(g.needs) need you").foregroundStyle(Theme.needs) }
              if g.working > 0 { Text("\(g.working) working").foregroundStyle(Theme.working) }
            }
            .font(.footnote.weight(.semibold))
            .textCase(nil)
            }
          }
        }
        if !empty.isEmpty {
          Section {
            ForEach(empty, id: \.id) { g in
              HStack {
                Text(g.title).foregroundStyle(.secondary)
                Spacer()
                Image(systemName: "square.and.pencil").foregroundStyle(.tint)
              }
            }
          } header: {
            Text("No chats yet").font(.footnote.weight(.semibold))
          }
        }
      }
      .listStyle(.insetGrouped)
      .listSectionSpacing(14)
      .contentMargins(.bottom, 28, for: .scrollContent)
    }

    // MARK: C: projects as cards in two columns, then the newest chats of the Space (ChatGPT/Claude projects)

    private var cards: some View {
      let recent = Array(ChatOrder.newestFirst(groups.flatMap(\.chats)).prefix(5))
      return ScrollView {
        VStack(alignment: .leading, spacing: 10) {
          projectsHeader.foregroundStyle(.secondary).padding(.horizontal, 6)
          LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
            ForEach(groups, id: \.id) { g in
              Button { openProject = ProjectKey(id: g.id) } label: { ProjectCard(group: g) }
                .buttonStyle(.plain)
            }
          }
          Text("Recent")
            .font(.footnote.weight(.semibold))
            .foregroundStyle(.secondary)
            .padding(.horizontal, 6)
            .padding(.top, 14)
          VStack(spacing: 0) {
            ForEach(Array(recent.enumerated()), id: \.element.id) { i, a in
              NavigationLink(value: Route.chat(a.id)) {
                LiveChatRow(agent: a, place: model.projectTitle(model.space(spaceId), a.projectId))
                  .padding(.horizontal, 16)
                  .padding(.vertical, 10)
              }
              .buttonStyle(.plain)
              if i < recent.count - 1 { Divider().padding(.leading, 37) }
            }
          }
          .background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 22, style: .continuous))
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 40)
      }
      .background(Color(.systemGroupedBackground))
    }
  }

  /// SwiftUI's Group, under another name: `Group` is the project above.
  private typealias Group_ = SwiftUI.Group

  /// A live chat: dot, name, its project, when; the prompt on one line.
  private struct LiveChatRow: View {
    let agent: Agent
    let place: String

    var body: some View {
      HStack(alignment: .firstTextBaseline, spacing: 12) {
        StatusDot(status: agent.dot).alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 4 }
        VStack(alignment: .leading, spacing: 2) {
          HStack(alignment: .firstTextBaseline) {
            Text(agent.title).font(.body.weight(.semibold)).lineLimit(1)
            Text(place).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
            Spacer(minLength: 6)
            Text(Theme.ago(agent.lastActiveDate)).font(.subheadline).foregroundStyle(.secondary).monospacedDigit()
          }
          if let p = agent.lastPrompt {
            Text(MarkdownText.preview(p)).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
          }
        }
      }
      .contentShape(.rect)
    }
  }

  /// A chat on one line: dot, name, when.
  private struct LineChatRow: View {
    let agent: Agent

    var body: some View {
      HStack(spacing: 12) {
        StatusDot(status: agent.dot)
        Text(agent.title).lineLimit(1)
        if agent.isCodex {
          Text("Codex").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
            .padding(.horizontal, 5).padding(.vertical, 1).background(.quaternary, in: .capsule)
        }
        Spacer(minLength: 6)
        Text(Theme.ago(agent.lastActiveDate)).font(.subheadline).foregroundStyle(.secondary).monospacedDigit()
      }
    }
  }

  /// A project on one line: folder, name (bold when something is live), the live counts as dots, the chat count.
  private struct FolderRow: View {
    let group: SpaceVariantView.Group

    var body: some View {
      HStack(spacing: 12) {
        Image(systemName: group.id == nil ? "tray" : "folder")
          .font(.body)
          .foregroundStyle(group.chats.isEmpty ? .tertiary : .secondary)
          .frame(width: 24)
        VStack(alignment: .leading, spacing: 1) {
          Text(group.title)
            .fontWeight(group.needs + group.working > 0 ? .semibold : .regular)
            .foregroundStyle(group.chats.isEmpty ? .secondary : .primary)
          if let n = group.newest {
            Text("\(n.title) · \(Theme.ago(n.lastActiveDate))").font(.footnote).foregroundStyle(.secondary).lineLimit(1)
          }
        }
        Spacer(minLength: 8)
        if group.needs > 0 { DotCount(count: group.needs, color: Theme.needs) }
        if group.working > 0 { DotCount(count: group.working, color: Theme.working) }
        if !group.chats.isEmpty {
          Text("\(group.chats.count)").foregroundStyle(.secondary).monospacedDigit()
        }
        Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
      }
      .contentShape(.rect)
    }
  }

  private struct DotCount: View {
    let count: Int
    let color: Color
    var body: some View {
      HStack(spacing: 4) {
        Circle().fill(color).frame(width: 8, height: 8)
        Text("\(count)").font(.subheadline.weight(.semibold)).foregroundStyle(color).monospacedDigit()
      }
    }
  }

  /// A project as a card: name, what is live (or when it last moved), how many chats.
  private struct ProjectCard: View {
    let group: SpaceVariantView.Group

    var body: some View {
      VStack(alignment: .leading, spacing: 6) {
        Text(group.title)
          .font(.headline)
          .foregroundStyle(group.chats.isEmpty ? .secondary : .primary)
          .lineLimit(1)
        Spacer(minLength: 0)
        if group.needs > 0 {
          Label("\(group.needs) needs you", systemImage: "circle.fill").foregroundStyle(Theme.needs)
        } else if group.working > 0 {
          Label("\(group.working) working", systemImage: "circle.fill").foregroundStyle(Theme.working)
        } else if let n = group.newest {
          Text(Theme.ago(n.lastActiveDate) + " ago").foregroundStyle(.secondary)
        } else {
          Label("New chat", systemImage: "square.and.pencil").foregroundStyle(.tint)
        }
        Text(group.chats.isEmpty ? "No chats" : plural(group.chats.count, "chat"))
          .foregroundStyle(.secondary)
      }
      .font(.subheadline)
      .labelStyle(DotLabel())
      .frame(maxWidth: .infinity, minHeight: 92, alignment: .topLeading)
      .padding(14)
      .background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 18, style: .continuous))
    }
  }

  private struct DotLabel: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
      HStack(spacing: 6) {
        configuration.icon.font(.system(size: 7))
        configuration.title.fontWeight(.semibold)
      }
    }
  }

  /// One project's chats (A, C): live first, then the newest.
  private struct ProjectPage: View {
    @Environment(AppModel.self) private var model
    let spaceId: String
    let projectId: String?

    var body: some View {
      let space = model.space(spaceId)
      let chats = model.ordering.filter { $0.spaceId == spaceId && $0.projectId == projectId }.map(model.current)
      let order = ChatOrder.project(chats, now: Date.now.timeIntervalSince1970 * 1000)
      List {
        Section {
          ForEach(order.shown + order.older) { a in
            NavigationLink(value: Route.chat(a.id)) { ChatRow(agent: a, compact: true) }
          }
        }
      }
      .listStyle(.insetGrouped)
      .navigationTitle(model.projectTitle(space, projectId))
      .navigationSubtitle(space?.title ?? "")
      .toolbar { ToolbarItem(placement: .topBarTrailing) { NewChatButton(spaceId: spaceId) } }
    }
  }
#endif
