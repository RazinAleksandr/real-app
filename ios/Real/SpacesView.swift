import RealKit
import SwiftUI

/// Home: every live chat by what it needs from you (Needs you, Working, Open), the few that slept last (Recent), then
/// your Spaces. Chips over the list narrow it to one Space; this iPhone remembers the choice.
struct SpacesTab: View {
  @Environment(AppModel.self) private var model
  @State private var path: [Route] = []
  /// The Space the lists show, "" for all of them.
  @AppStorage("homeSpace") private var filter = ""
  /// Groups opened past their first rows.
  @State private var more: Set<String> = []
  /// Rows a group shows before "Show N more".
  private let rows = 8
  @State private var newSpace = false

  var body: some View {
    NavigationStack(path: $path) {
      ScrollView {
        VStack(alignment: .leading, spacing: 26) {
          let space = model.visibleSpaces.contains { $0.id == filter } ? filter : nil
          let home = ChatOrder.home(model.ordering.filter { space == nil || $0.spaceId == space })
          let first = (home.needs + home.working + home.open + home.recent).first?.id  // the tour's chat step
          if model.visibleSpaces.count > 1 { SpaceChips(selected: $filter, current: space) }
          // AJournal notes whose reminder came wait here too, before the chats (reminders are on hold: journalActions)
          let due = model.journalActions ? model.journal.due().filter { space == nil || $0.spaceId == space } : []
          group("Needs you", home.needs, color: Theme.needs, inSpace: space != nil, first: first, reminders: due)
          group("Working", home.working, inSpace: space != nil, first: first)
          group("Open", home.open, inSpace: space != nil, first: first)
          group("Recent", home.recent, inSpace: space != nil, first: first)
          if !model.visibleSpaces.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
              HStack {
                SectionTitle(text: "Spaces")
                Spacer()
                Button("New Space", systemImage: "plus") { newSpace = true }
                  .labelStyle(.iconOnly)
                  .font(.title3.weight(.semibold))
                  .padding(.horizontal, 4)
                  .disabled(!model.isReady)
              }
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
        .padding(.bottom, 40)  // the last card clears the floating tab bar
      }
      .onScrollPhaseChange { _, phase in model.holdOrder(phase != .idle) }
      #if DEBUG
        .defaultScrollAnchor(Fixtures.bottom ? .bottom : nil)
      #endif
      .background(Color(.systemGroupedBackground))
      .overlay {
        if model.visibleSpaces.isEmpty {
          if model.loaded {
            ContentUnavailableView {
              Label("No Spaces yet", systemImage: "square.stack.3d.up")
            } description: {
              Text("A Space is a folder on your Mac; its folders are its projects.")
            } actions: {
              Button("New Space") { newSpace = true }.disabled(!model.isReady)
            }
          } else {
            ProgressView()
          }
        }
      }
      .refreshable { await model.refresh() }
      .navigationTitle("Real")
      // next to the orb and the buttons there is no room for the Mac's name: only under the large title
      .navigationSubtitle(subtitle(name: false))
      .toolbar {
        ToolbarItem(placement: .largeSubtitle) {
          Text(subtitle(name: true)).font(.caption).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading)
        }
        if model.proactive.picture != nil { ToolbarItem(placement: .topBarLeading) { OrbButton() } }
        ToolbarItem(placement: .topBarTrailing) { NewChatButton(spaceId: filter.isEmpty ? nil : filter) }
        ToolbarSpacer(.fixed, placement: .topBarTrailing)
        ToolbarItem(placement: .topBarTrailing) { SettingsButton() }
      }
      // initial: a chat opened from another tab before this one was first shown (Add to Chat, a note's Open Chat)
      .onChange(of: model.opening, initial: true) { _, id in
        guard let id else { return }
        model.opening = nil
        model.tab = .spaces
        if path.last != .chat(id) { path.append(.chat(id)) }
      }
      .safeAreaInset(edge: .top, spacing: 0) { ConnectionBanner() }
      .routes()
    }
    .environment(\.openChat, OpenChat { path.open($0) })
    .followsRenames($path)
    .sheet(isPresented: $newSpace) {
      NewSpaceSheet { id in path = [.space(id)] }
    }
    #if DEBUG
      .onAppear {
        if Fixtures.newSpace != nil { newSpace = true }
        if Fixtures.orb { model.proactive.showing = true }
        if let s = Fixtures.newChat { model.newChat = .init(spaceId: s, projectId: UserDefaults.standard.string(forKey: "RealNewChatProject")) }
        if let id = Fixtures.open, path.isEmpty { path = [.chat(id)] }
        if let r = Fixtures.route, r.hasPrefix("space:"), path.isEmpty { path = [.space(String(r.dropFirst(6)))] }
        if let r = Fixtures.route, r.hasPrefix("project:"), path.isEmpty {
          // project:<space>/<project or general>
          let parts = r.dropFirst(8).split(separator: "/").map(String.init)
          if parts.count == 2 { path = [.space(parts[0]), .project(parts[0], parts[1] == "general" ? nil : parts[1])] }
        }
      }
    #endif
  }

  /// One group of chats in a card; nothing when it is empty. `inSpace`: one Space's chip is on, so a row names only
  /// the project. `first`: the chat on top of the home, which the tour points at; `reminders`: notes whose reminder came.
  @ViewBuilder private func group(_ title: String, _ chats: [Agent], color: Color = .primary, inSpace: Bool, first: String?, reminders: [Note] = []) -> some View {
    if !chats.isEmpty || !reminders.isEmpty {
      let open = more.contains(title) || chats.count <= rows
      VStack(alignment: .leading, spacing: 10) {
        SectionTitle(text: title, color: color)
        VStack(spacing: 0) {
          ForEach(Array(reminders.enumerated()), id: \.element.id) { i, n in
            if i > 0 { Divider().padding(.leading, 38) }
            ReminderRow(note: n, inSpace: inSpace)
          }
          ForEach(Array((open ? chats : Array(chats.prefix(rows))).enumerated()), id: \.element.id) { i, a in
            if i > 0 || !reminders.isEmpty { Divider().padding(.leading, 38) }
            NavigationLink(value: Route.chat(a.id)) { LiveRow(agent: model.current(a), inSpace: inSpace) }
              .buttonStyle(.plain)
              .tourTarget(.chat, a.id == first)
          }
          if !open {
            Divider().padding(.leading, 38)
            Button("Show \(chats.count - rows) more") { _ = withAnimation(.snappy) { more.insert(title) } }
              .font(.subheadline.weight(.medium))
              .frame(maxWidth: .infinity, alignment: .leading)
              .padding(.leading, 38)
              .padding(.vertical, 12)
          }
        }
        .background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 20))
      }
    }
  }

  private func subtitle(name: Bool) -> String {
    let working = model.live.filter { $0.status == "working" }.count
    let needs = model.live.filter { $0.status == "needs_input" }.count
    let names = model.machineCount.all > 1 ? machinesLine : model.macName
    guard model.isReady, name || working + needs > 0 else { return names }
    var parts = name ? [names] : []
    if working > 0 { parts.append("\(working) working") }
    if needs > 0 { parts.append("\(needs) waiting") }
    return parts.joined(separator: " · ")
  }

  /// Several machines: how many answer now.
  private var machinesLine: String {
    let (all, online) = model.machineCount
    return online == all ? "\(all) computers" : "\(online) of \(all) computers online"
  }
}

/// "All · Northwind · Research …": narrows the home's lists to one Space, with how many of its chats need you.
private struct SpaceChips: View {
  @Environment(AppModel.self) private var model
  @Binding var selected: String
  let current: String?

  var body: some View {
    ScrollView(.horizontal) {
      HStack(spacing: 8) {
        chip("All", id: "", needs: 0, accent: nil)
        ForEach(model.visibleSpaces) { sp in
          chip(sp.title, id: sp.id, needs: model.live.filter { $0.spaceId == sp.id && $0.state == .needs }.count, accent: model.accent(sp.id))
        }
      }
      .padding(.horizontal, 16)
    }
    .scrollIndicators(.hidden)
    .padding(.horizontal, -16)
  }

  private func chip(_ title: String, id: String, needs: Int, accent: Color?) -> some View {
    let on = (current ?? "") == id
    return Button {
      withAnimation(.snappy) { selected = id }
    } label: {
      HStack(spacing: 6) {
        if let accent { Circle().fill(accent).frame(width: 8, height: 8) }
        Text(title).font(.subheadline.weight(.semibold))
        if needs > 0 {
          Text("\(needs)")
            .font(.caption.weight(.bold))
            .monospacedDigit()
            .foregroundStyle(.black)
            .padding(.horizontal, 6)
            .padding(.vertical, 1)
            .background(Theme.needs, in: .capsule)
        }
      }
      .foregroundStyle(on ? Color(.systemBackground) : .primary)
      .padding(.horizontal, 14)
      .frame(minHeight: 36)
      .background(on ? AnyShapeStyle(Color.primary) : AnyShapeStyle(Color(.secondarySystemGroupedBackground)), in: .capsule)
      .contentShape(.capsule)
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(on ? .isSelected : [])
    .accessibilityValue(needs > 0 ? "\(needs) need you" : "")
  }
}

/// A live chat on the home: status, name and when; where it lives (only the project when one Space's chip is on);
/// one line of what happened last.
/// A note whose reminder came, in Needs you: what it is, where, when it was due. A tap opens it in AJournal; its menu
/// and a swipe mark it Done or remind later.
private struct ReminderRow: View {
  @Environment(AppModel.self) private var model
  let note: Note
  var inSpace = false

  var body: some View {
    let space = model.space(note.spaceId)
    Button {
      model.tab = .journal
      JournalNotificationInbox.shared.entry = note.id
    } label: {
      HStack(alignment: .firstTextBaseline, spacing: 12) {
        Image(systemName: "clock.fill")
          .font(.caption)
          .foregroundStyle(Theme.needs)
          .frame(width: 9)
        VStack(alignment: .leading, spacing: 3) {
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(title).font(.body.weight(.semibold)).lineLimit(1)
            Spacer(minLength: 8)
            TimelineView(.everyMinute) { ctx in
              Text(Theme.ago(note.remindAt.map { Date(timeIntervalSince1970: $0 / 1000) }, now: ctx.date))
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .monospacedDigit()
            }
          }
          if let space {
            HStack(spacing: 5) {
              if !inSpace { Circle().fill(model.accent(space.id)).frame(width: 6, height: 6) }
              Text(inSpace ? model.projectTitle(space, note.projectId) : note.projectId == nil ? space.title : "\(space.title) › \(model.projectTitle(space, note.projectId))")
            }
            .font(.caption)
            .foregroundStyle(.secondary)
            .lineLimit(1)
          }
          Text("Reminder · " + (note.remindAt.map { whenLabel($0) } ?? ""))
            .font(.subheadline)
            .foregroundStyle(Theme.needs)
            .lineLimit(1)
        }
      }
      .padding(.horizontal, 14)
      .padding(.vertical, 12)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .contextMenu {
      Button("Mark Done", systemImage: "checkmark") { remind(nil) }
      Menu("Later", systemImage: "clock") { RemindPresets(current: nil) { remind($0) } }
      Button("Add to Chat…", systemImage: "text.bubble") { model.addingToChat = note }
    }
    .accessibilityIdentifier("reminder-\(note.id)")
  }

  private var title: String {
    if let t = note.title, !t.isEmpty { return t }
    return (note.text ?? "").split(separator: "\n").first.map(String.init) ?? note.source?.quote ?? "Note"
  }

  private func remind(_ at: Double?) {
    Task { _ = await model.journal.remind(note, at: at, api: model.api) }
  }
}

private struct LiveRow: View {
  @Environment(AppModel.self) private var model
  let agent: Agent
  var inSpace = false

  var body: some View {
    let space = model.space(agent.spaceId)
    HStack(alignment: .firstTextBaseline, spacing: 12) {
      StatusDot(status: agent.dot)
        .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 4 }
      VStack(alignment: .leading, spacing: 3) {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
          Text(agent.title).font(.body.weight(.semibold)).lineLimit(1)
          MomentMark(chat: agent.id)
          Spacer(minLength: 8)
          TimelineView(.everyMinute) { ctx in
            Text(Theme.ago(agent.lastActiveDate, now: ctx.date))
              .font(.subheadline)
              .foregroundStyle(.secondary)
              .monospacedDigit()
          }
        }
        if let space, inSpace {
          Text(model.projectTitle(space, agent.projectId))
            .font(.caption)
            .foregroundStyle(.secondary)
            .lineLimit(1)
        } else if let space {
          HStack(spacing: 5) {
            Circle().fill(model.accent(space.id)).frame(width: 6, height: 6)
            Text(agent.projectId == nil ? space.title : "\(space.title) › \(model.projectTitle(space, agent.projectId))")
            if let m = model.machineInfo(for: space.id) { Text("· \(m.name)").foregroundStyle(.tertiary) }
          }
          .font(.caption)
          .foregroundStyle(.secondary)
          .lineLimit(1)
        }
        if model.done[agent.id] != nil {
          Text(AttributedString("Finished · ") + MarkdownText.preview(agent.lastReply ?? agent.lastPrompt ?? "")).font(.subheadline).foregroundStyle(Theme.open).lineLimit(1)
        } else if let event = agent.lastReply ?? agent.lastPrompt, !event.isEmpty {
          Text(MarkdownText.preview(event)).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
        }
      }
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 12)
    .contentShape(.rect)
    .opacity(model.machineInfo(for: agent.id)?.online == false ? 0.5 : 1)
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
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(space.title).font(.headline)
            if let m = model.machineInfo(for: space.id) {
              Text(m.name).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
            }
          }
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
          StatusDot(status: latest.dot, size: 7)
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
    .opacity(model.machineInfo(for: space.id)?.online == false ? 0.5 : 1)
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

/// One Space, as Slack and Linear group their channels and projects: **Now** (the chats that wait for you, then the
/// ones that work), **Active** (projects with a chat in the last two weeks, in the order picked in the ↑↓ menu; when
/// none moved lately, **Recent**: the three with the newest chats), **Older** (the quiet and empty ones, folded at
/// first) and General. A tap on a section's header folds or opens it; this iPhone remembers that per Space. The search
/// field finds a project by name in every section, folded or not, as one list. A project opens its chats on a screen
/// of its own (`ProjectView`).
struct SpaceView: View {
  @Environment(AppModel.self) private var model
  let spaceId: String
  /// How the projects are ordered (ChatOrder.ProjectSort).
  @AppStorage("projectSort") private var sortRaw = ChatOrder.ProjectSort.phoneDefault.rawValue
  /// Sections whose folding differs from their default ("<space>/<section>", one per line): Older starts folded,
  /// the others open.
  @AppStorage("spaceFolds") private var folds = ""
  @Environment(\.dynamicTypeSize) private var typeSize
  /// Archived is open: folded each time the screen opens.
  @State private var showsArchived = false
  /// The New project field is out, at the top of Active.
  @State private var addingProject = false
  /// Projects made on this screen: they stay in view though they have no chats yet.
  @State private var made: Set<String> = []
  @State private var query = ""

  /// The Space's folder; with several machines, its machine first (offline: and since when).
  private var spaceSubtitle: String {
    let path = shortPath(model.space(spaceId)?.root) ?? ""
    guard let m = model.machineInfo(for: spaceId) else { return path }
    return [m.online ? m.name : "\(m.name) · \(m.status.lowercased())", path].filter { !$0.isEmpty }.joined(separator: " · ")
  }

  var body: some View {
    let space = model.space(spaceId)
    let chats = model.ordering.filter { $0.spaceId == spaceId }
    let archived = ChatOrder.archived(model.agents, in: spaceId)
    let byProject = Dictionary(grouping: chats) { $0.projectId }
    let sort = ChatOrder.ProjectSort(rawValue: sortRaw) ?? .phoneDefault
    let projects = ChatOrder.spaceProjects((space?.projects ?? []).map(\.id), chats: chats, sort: sort) {
      model.projectTitle(space, $0)
    }
    let rows = ChatOrder.spaceRows(projects, chats: chats, now: Date.now.timeIntervalSince1970 * 1000, keep: made)
    let home = ChatOrder.home(chats)
    let live = home.needs + home.working
    let q = query.trimmingCharacters(in: .whitespaces)
    // searching: every project whose name has each word, in the list's order (General last), with no sections
    let hits = q.isEmpty ? [] : (rows.shown + rows.older + (rows.general ? [nil] : [])).filter {
      ChatOrder.match(q, names: [model.projectTitle(space, $0)], text: []) > 0
    }
    let row = { (pid: String?) in projectRow(space, pid, byProject[pid] ?? []) }
    ScrollViewReader { scroller in
      List {
        if !q.isEmpty {
          Section {
            ForEach(hits, id: \.self) { row($0) }
          }
        } else {
          if chats.isEmpty && archived.isEmpty {
            Section {
              Text("No chats here yet. Start one with + at a project.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
            }
          }
          if !live.isEmpty {
            section("now", "Now", count: nil) {
              ForEach(live) { a in
                let a = model.current(a)
                NavigationLink(value: Route.chat(a.id)) { WholePoints { ChatRow(agent: a, showPlace: true, compact: true, inSpace: true) } }
                  .modifier(ChatSwipes(agent: a))
                  .modifier(BranchHint(agent: a))
                  .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] + 21 }  // under the name, after the dot
              }
            }
          }
          if space?.isOther == false || !rows.shown.isEmpty {
            section("active", rows.quiet ? "Recent" : "Active", count: rows.shown.count, tools: space) {
              if addingProject {
                NewProjectField(spaceId: spaceId) { id in
                  withAnimation(.snappy) {
                    if let id { made.insert(id) }
                    addingProject = false
                  }
                }
              } else if projects.allSatisfy({ $0 == nil }) && space?.root != nil && space?.isOther == false {
                Button { withAnimation(.snappy) { addingProject = true } } label: { Label("New project", systemImage: "plus") }
              }
              ForEach(rows.shown, id: \.self) { row($0) }
            }
          }
          if !rows.older.isEmpty {
            section("older", "Older", count: rows.older.count) {
              ForEach(rows.older, id: \.self) { row($0) }
            }
          }
          if rows.general {
            Section { row(nil).id("general") }
          }
          if !archived.isEmpty { archivedRows(archived) }
          if let space, let closed = space.closed, !space.isOther { ClosedSwitch(spaceId: spaceId, closed: closed) }
        }
      }
      .listStyle(.insetGrouped)
      .contentMargins(.bottom, 24, for: .scrollContent)  // at the end, the last row stands clear of the floating tab bar
      .overlay {
        if !q.isEmpty && hits.isEmpty {
          ContentUnavailableView("No projects match", systemImage: "magnifyingglass", description: Text("No project in \(space?.title ?? "this Space") has “\(q)” in its name."))
        }
      }
      #if DEBUG
        .task {
          // -RealScrollTo <row id>, or -RealBottom: a List takes no default anchor, so scroll to that row
          try? await Task.sleep(for: .milliseconds(400))
          if let id = UserDefaults.standard.string(forKey: "RealScrollTo") {
            scroller.scrollTo(id, anchor: UnitPoint(x: 0.5, y: 0.3))
          } else if Fixtures.bottom {
            scroller.scrollTo(rows.general ? "general" : isOpen("older") ? rows.older.last ?? "" : rows.shown.last ?? "", anchor: .bottom)
          }
        }
      #endif
    }
    .animation(.snappy, value: projects)
    .animation(.snappy, value: live.map(\.id))
    .animation(.snappy, value: folds)  // a stored value takes no withAnimation: fold and open in a motion
    .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Find a project")
    .onScrollPhaseChange { _, phase in model.holdOrder(phase != .idle) }
    #if DEBUG
      .onAppear {
        if Fixtures.newProject != nil { addingProject = true }
        if UserDefaults.standard.object(forKey: "RealShowOlder") != nil { setOpen("older", Fixtures.showOlder) }
        if let q = Fixtures.search { query = q }
      }
    #endif
    .refreshable { await model.refresh() }
    .navigationTitle(space?.title ?? "Space")
    .navigationSubtitle(spaceSubtitle)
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

  /// A section whose header folds and opens it: a chevron before the name, then how many rows it has. `tools`: the
  /// Space whose ↑↓ and + go at the header's end (under the name at the accessibility text sizes).
  @ViewBuilder private func section<Rows: View>(_ key: String, _ title: String, count: Int?, tools space: Space? = nil, @ViewBuilder rows: () -> Rows) -> some View {
    let open = isOpen(key)
    Section {
      if open { rows() }
    } header: {
      let stack = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10)) : AnyLayout(HStackLayout(spacing: 18))
      WholePoints {
        stack {
          Button { withAnimation(.snappy) { setOpen(key, !open) } } label: {
            HStack(spacing: 6) {
              Image(systemName: "chevron.right")
                .font(.footnote.weight(.bold))
                .foregroundStyle(.secondary)
                .rotationEffect(.degrees(open ? 90 : 0))
                .frame(minWidth: 16)  // grows with the text size, so it never runs into the name
              Text(title).foregroundStyle(.primary).lineLimit(1).layoutPriority(1)
              if let count, count > 0 { Text("\(count)").foregroundStyle(.secondary).monospacedDigit().lineLimit(1) }
              Spacer(minLength: 8)
            }
            .contentShape(.rect)
          }
          .buttonStyle(.plain)
          .accessibilityLabel(count.map { "\(title), \($0)" } ?? title)
          .accessibilityValue(open ? "Open" : "Folded")
          .accessibilityHint(open ? "Folds the section." : "Opens the section.")
          .accessibilityIdentifier("section-\(key)")
          if let space { HStack(spacing: 18) { headerTools(space) } }
        }
      }
    }
  }

  /// ↑↓ (the order of the projects) and + (a new project) at the end of Active's header.
  @ViewBuilder private func headerTools(_ space: Space) -> some View {
    let sort = ChatOrder.ProjectSort(rawValue: sortRaw) ?? .phoneDefault
    Menu {
      Picker("Sort Projects", selection: $sortRaw) {
        ForEach(ChatOrder.ProjectSort.allCases, id: \.self) { Text($0.label).tag($0.rawValue) }
      }
    } label: {
      Label("Sort Projects", systemImage: "arrow.up.arrow.down")
    }
    .labelStyle(.iconOnly)
    .font(.body.weight(.semibold))
    .foregroundStyle(.tint)
    .accessibilityValue(sort.label)
    if space.isOther == false && space.root != nil {
      Button("New project", systemImage: "plus") { withAnimation(.snappy) { addingProject = true } }
        .labelStyle(.iconOnly)
        .font(.body.weight(.semibold))
        .disabled(addingProject || !model.isReady(for: spaceId))
        .accessibilityHint("A folder in \(shortPath(space.root) ?? "the Space's folder").")
    }
  }

  /// Under the projects: the Space's archived chats, folded, as Archived on the web phone page; none, no row.
  private func archivedRows(_ list: [Agent]) -> some View {
    Section {
      Button { withAnimation(.snappy) { showsArchived.toggle() } } label: {
        HStack(spacing: 10) {
          Image(systemName: "chevron.right")
            .font(.footnote.weight(.semibold))
            .foregroundStyle(.tertiary)
            .rotationEffect(.degrees(showsArchived ? 90 : 0))
            .frame(width: 12)
          Text("Archived").foregroundStyle(.secondary)
          Spacer(minLength: 8)
          Text("\(list.count)").font(.subheadline).foregroundStyle(.secondary).monospacedDigit()
        }
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityElement(children: .ignore)
      .accessibilityLabel("Archived")
      .accessibilityValue("\(plural(list.count, "chat")), \(showsArchived ? "Expanded" : "Collapsed")")
      .accessibilityHint(showsArchived ? "Hides its chats." : "Shows its chats.")
      .accessibilityAddTraits(.isButton)
      .accessibilityIdentifier("archived")
      if showsArchived {
        ForEach(list) { a in
          NavigationLink(value: Route.chat(a.id)) { ChatRow(agent: a, showPlace: true, compact: true, inSpace: true).padding(.leading, 14) }
            .modifier(ArchivedMenu(agent: a))
        }
      }
    }
  }

  private func isOpen(_ key: String) -> Bool {
    folds.split(separator: "\n").map(String.init).contains("\(spaceId)/\(key)") == (key == "older")
  }

  private func setOpen(_ key: String, _ open: Bool) {
    var set = Set(folds.split(separator: "\n").map(String.init))
    let token = "\(spaceId)/\(key)"
    if open == (key != "older") { set.remove(token) } else { set.insert(token) }
    folds = set.sorted().joined(separator: "\n")
  }

  /// A project's row (nil: General), which opens its chats, with + for a new one.
  private func projectRow(_ space: Space?, _ pid: String?, _ list: [Agent]) -> some View {
    NavigationLink(value: Route.project(spaceId, pid)) {
      HStack(spacing: 4) {
        ProjectRow(title: model.projectTitle(space, pid), general: pid == nil, chats: list.map(model.current))
        // a button of its own at the row's end: a new chat there, without opening the project
        if space?.isOther == false && space?.root != nil {
          Button { model.newChat = .init(spaceId: spaceId, projectId: pid, exact: true) } label: {
            Image(systemName: "plus").font(.body.weight(.semibold)).frame(minWidth: 44, minHeight: 44).contentShape(.rect)
          }
          .buttonStyle(.borderless)
          .disabled(!model.isReachable(spaceId))
          .accessibilityLabel("New Chat in \(model.projectTitle(space, pid))")
          .accessibilityIdentifier("new-chat-in-\(model.projectTitle(space, pid))")
        }
      }
    }
    .listRowInsets(.vertical, 11)  // whole points, as the row's height (WholePoints)
  }
}

/// One project's chats (nil: General): the pinned ones first, then the newest; chats asleep for more than two days
/// wait behind "Show N older". The pencil above starts one.
struct ProjectView: View {
  @Environment(AppModel.self) private var model
  let spaceId: String
  let projectId: String?
  @State private var older = false

  var body: some View {
    let space = model.space(spaceId)
    let list = model.ordering.filter { $0.spaceId == spaceId && $0.projectId == projectId }
    let order = ChatOrder.project(list, now: Date.now.timeIntervalSince1970 * 1000)
    List {
      if list.isEmpty {
        Text(space?.isOther == false ? "No chats here yet. Start one with the pencil above." : "No chats here yet.")
          .font(.subheadline)
          .foregroundStyle(.secondary)
      }
      ForEach(order.shown) { row($0) }
      if older {
        ForEach(order.older) { row($0) }
      } else if !order.older.isEmpty {
        Button("Show \(order.older.count) older") { _ = withAnimation(.snappy) { older = true } }
      }
    }
    .listStyle(.insetGrouped)
    .contentMargins(.bottom, 24, for: .scrollContent)  // at the end, the last row stands clear of the floating tab bar
    .animation(.snappy, value: list.map(\.id))
    .onScrollPhaseChange { _, phase in model.holdOrder(phase != .idle) }
    .refreshable { await model.refresh() }
    .navigationTitle(model.projectTitle(space, projectId))
    .navigationSubtitle(space?.title ?? "")
    .toolbar {
      ToolbarItem(placement: .topBarTrailing) { NewChatButton(spaceId: spaceId, projectId: projectId, exact: true) }
    }
  }

  private func row(_ a: Agent) -> some View {
    let a = model.current(a)
    return NavigationLink(value: Route.chat(a.id)) { ChatRow(agent: a) }
      .modifier(ChatSwipes(agent: a))
      .modifier(BranchHint(agent: a))
  }
}

/// Closed to other Spaces, at the end of a Space (the Mac's Space Settings has the same switch and words). It shows
/// what the Mac says: moved, it waits for the answer, and goes back with the Mac's reason when refused.
private struct ClosedSwitch: View {
  @Environment(AppModel.self) private var model
  let spaceId: String
  let closed: Bool
  /// Asked of the Mac, not answered yet.
  @State private var asked: Bool?
  @State private var error: String?

  var body: some View {
    Section {
      Toggle("Closed to other Spaces", isOn: Binding(get: { asked ?? closed }, set: { set($0) }))
        .disabled(asked != nil || !model.isReady(for: spaceId))
        .accessibilityIdentifier("space-closed")
    } footer: {
      VStack(alignment: .leading, spacing: 6) {
        if let error { Text(error).foregroundStyle(Theme.failed) }
        Text("Chats of other Spaces do not see this Space in Real and cannot write to it. Its own chats work as before. Agents run under your user account, so they can still read this Space’s files on disk.")
      }
    }
  }

  private func set(_ on: Bool) {
    (asked, error) = (on, nil)
    Task {
      do { try await model.setClosed(spaceId, on) } catch { self.error = error.localizedDescription }
      asked = nil
    }
  }
}

/// A project in a Space's list, as a folder in Files: its icon (a tray for General), name and its newest chat with
/// when under it; who waits for you (amber) and who works (blue), then how many chats it has. Without chats it is dimmed. At the largest text sizes the counts go under the name. The separator under it starts
/// at the name, on every row (the system's guess jumped as the list changed).
private struct ProjectRow: View {
  @Environment(\.dynamicTypeSize) private var typeSize
  static let iconWidth: CGFloat = 28
  let title: String
  let general: Bool
  let chats: [Agent]

  var body: some View {
    let newest = ChatOrder.newestFirst(chats).first
    let needs = chats.filter { $0.state == .needs }.count
    let working = chats.filter { $0.state == .working }.count
    let big = typeSize.isAccessibilitySize
    WholePoints {
    HStack(spacing: 12) {
      if !big {
        Image(systemName: general ? "tray" : "folder")
          .font(.title3)
          .foregroundStyle(chats.isEmpty ? .tertiary : .secondary)
          .frame(width: Self.iconWidth)
      }
      VStack(alignment: .leading, spacing: 3) {
        Text(title)
          .font(.body.weight(needs + working > 0 ? .semibold : .regular))
          .foregroundStyle(chats.isEmpty ? .secondary : .primary)
          .lineLimit(big ? 2 : 1)
          .truncationMode(.middle)  // as Files: long names differ at their end as often as at their start
        if let newest {
          TimelineView(.everyMinute) { ctx in
            Text("\(newest.title) · \(Theme.ago(newest.lastActiveDate, now: ctx.date))")
              .font(.subheadline)
              .foregroundStyle(.secondary)
              .lineLimit(1)
          }
        }
        if big { counts(needs, working).padding(.top, 2) }
      }
      Spacer(minLength: 8)
      if !big { counts(needs, working) }
    }
    .padding(.vertical, 6)
    }
    .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] + (big ? 0 : Self.iconWidth + 12) }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(title)
    .accessibilityValue([
      chats.isEmpty ? "No chats" : plural(chats.count, "chat"), needs > 0 ? "\(needs) need you" : nil,
      working > 0 ? "\(working) working" : nil, newest.map { "Newest: \($0.title)" },
    ].compactMap { $0 }.joined(separator: ", "))
    .accessibilityAddTraits(.isButton)
  }

  private func counts(_ needs: Int, _ working: Int) -> some View {
    HStack(spacing: 10) {
      if needs > 0 { DotCount(count: needs, color: Theme.needs) }
      if working > 0 { DotCount(count: working, color: Theme.working) }
      if !chats.isEmpty {
        Text("\(chats.count)").font(.subheadline).foregroundStyle(.secondary).monospacedDigit()
      }
    }
  }
}

/// Its content, a whole number of points high. A List row of a fractional height leaves a hairline of the background
/// across the row under a section's first one, which moves as the list changes.
struct WholePoints: Layout {
  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let size = subviews.first?.sizeThatFits(proposal) ?? .zero
    return CGSize(width: size.width, height: size.height.rounded(.up))
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    subviews.first?.place(at: CGPoint(x: bounds.minX, y: bounds.midY), anchor: .leading, proposal: ProposedViewSize(width: bounds.width, height: nil))
  }
}

/// How many chats wait for you or work: a dot and the number in its status color.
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

/// Search, the tab: the switcher's lists (needs you, the chats you opened last), and every chat by Space, project,
/// name, prompt or reply as you type.
struct SearchTab: View {
  @State private var query = ""
  @State private var path: [Route] = []

  var body: some View {
    NavigationStack(path: $path) {
      SwitcherList(current: nil, query: query) { path.open($0) }
        .navigationTitle("Search")
        .searchable(text: $query, prompt: "Search chats")
        .routes()
    }
    .environment(\.openChat, OpenChat { path.open($0) })
    .followsRenames($path)
  }
}

/// Jump to a chat from a chat: tap its title. Its project's other chats, back to the one before, the ones waiting for
/// you, the ones you opened last; typing searches them all. A pick opens on top, so Back returns here.
struct ChatSwitcher: View {
  @Environment(\.dismiss) private var dismiss
  @Environment(\.openChat) private var openChat
  let current: String
  @State private var query = ""

  var body: some View {
    NavigationStack {
      SwitcherList(current: current, query: query) { id in
        dismiss()
        openChat(id)
      }
      .navigationTitle("Go to Chat")
      .navigationBarTitleDisplayMode(.inline)
      .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search chats")
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Close", systemImage: "xmark") { dismiss() } }
      }
    }
  }
}

/// The switcher's lists. Before typing: Back to the chat before, this chat's project, Needs you, Recent (opened here).
/// Typing: every word in the Space, project or chat name first, then in a prompt or reply, at once; then the Mac's chat
/// search puts its chats first (conversations and older chats too), each with the passage that matched.
struct SwitcherList: View {
  @Environment(AppModel.self) private var model
  let current: String?
  let query: String
  let pick: (String) -> Void
  @State private var found: (q: String, hits: [ChatHit]) = ("", [])

  var body: some View {
    let q = query.trimmingCharacters(in: .whitespaces)
    List {
      if q.isEmpty { start } else { hits(q) }
    }
    .listStyle(.insetGrouped)
    .overlay {
      if !q.isEmpty && results(q).isEmpty { ContentUnavailableView.search(text: q) }
    }
    .task(id: q) {
      guard !q.isEmpty else { return }
      try? await Task.sleep(for: .milliseconds(150))
      if Task.isCancelled { return }
      let hits = await model.searchChats(q)
      if !Task.isCancelled { found = (q, hits) }
    }
  }

  @ViewBuilder private var start: some View {
    let me = current.flatMap(model.agent)
    if let current, let before = model.previous(before: current) {
      Section {
        Button { pick(before.id) } label: {
          Label {
            Text("Back to \(before.title)").foregroundStyle(.primary)
          } icon: {
            Image(systemName: "arrow.uturn.backward")
          }
        }
      }
    }
    if let me {
      let space = model.space(me.spaceId)
      let order = ChatOrder.project(model.live.filter { $0.spaceId == me.spaceId && $0.projectId == me.projectId }, now: Date.now.timeIntervalSince1970 * 1000)
      let near = order.shown.filter { $0.id != me.id }
      if !near.isEmpty {
        Section("\(space?.title ?? "") › \(model.projectTitle(space, me.projectId))") {
          ForEach(near) { row($0, place: false) }
        }
      }
    }
    let needs = ChatOrder.home(model.live).needs.filter { $0.id != current }
    if !needs.isEmpty {
      Section("Needs you") { ForEach(needs) { row($0) } }
    }
    let recent = model.opened.filter { $0 != current }.compactMap(model.agent).filter { $0.archived != true && $0.state != .needs }.prefix(8)
    if !recent.isEmpty {
      Section("Recent") { ForEach(Array(recent)) { row($0) } }
    } else if current == nil {
      Section("Recent") { ForEach(ChatOrder.newestFirst(model.live).prefix(8)) { row($0) } }
    }
  }

  @ViewBuilder private func hits(_ q: String) -> some View {
    ForEach(results(q), id: \.agent.id) { r in row(r.agent, hit: r.hit) }
  }

  /// The search's chats first, then the names and last messages it did not find (archived chats last).
  private func results(_ q: String) -> [(agent: Agent, hit: ChatHit?)] {
    var seen = Set<String>()
    var out: [(agent: Agent, hit: ChatHit?)] = []
    for h in found.q == q ? found.hits : [] where seen.insert(h.agent.id).inserted { out.append((model.agent(h.agent.id) ?? h.agent, h)) }
    for a in matches(q) where seen.insert(a.id).inserted { out.append((a, nil)) }
    return Array(out.prefix(50))
  }

  private func matches(_ q: String) -> [Agent] {
    let scored = model.agents.compactMap { a -> (Agent, Int)? in
      let space = model.space(a.spaceId)
      let names = [space?.title ?? "", a.projectId.map { model.projectTitle(space, $0) } ?? "General", a.title]
      let s = ChatOrder.match(q, names: names, text: [a.lastPrompt ?? "", a.lastReply ?? ""])
      return s > 0 ? (a, s) : nil
    }
    let rank = { (r: (Agent, Int)) in (r.0.archived == true ? 0 : 1, r.1, r.0.lastActive ?? 0) }
    return scored.sorted { rank($0) > rank($1) }.prefix(50).map(\.0)
  }

  private func row(_ a: Agent, place: Bool = true, hit: ChatHit? = nil) -> some View {
    Button {
      if let hit { model.remember(hit.agent) }
      pick(a.id)
    } label: {
      ChatRow(agent: a, showPlace: place, compact: true, passage: hit?.snippet.map(passage))
    }
    .buttonStyle(.plain)
    .modifier(ArchivedMenu(agent: a))
    .disabled(a.id == current)
  }

  /// The passage that matched, the words in bold; "You:" before a prompt of yours.
  private func passage(_ s: ChatHit.Passage) -> AttributedString {
    AttributedString(s.role == "user" ? "You: " : "") + Matched.text(s.text, s.ranges)
  }
}

/// "1 chat", "3 chats"
func plural(_ n: Int, _ word: String) -> String { n == 1 ? "1 \(word)" : "\(n) \(word)s" }
