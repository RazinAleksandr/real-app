import RealKit
import SwiftUI

/// Whose notes a page of AJournal lists: all, the unplaced ones, a Space's, its General's, a project's.
enum JScope: Hashable {
  case all
  case unsorted
  case space(String)
  case general(String)
  case project(String, String)

  var key: String {
    switch self {
    case .all: "all"
    case .unsorted: "unsorted"
    case .space(let s): "space:\(s)"
    case .general(let s): "general:\(s)"
    case .project(let s, let p): "project:\(s)/\(p)"
    }
  }

  func contains(_ n: Note) -> Bool {
    switch self {
    case .all: true
    case .unsorted: n.spaceId == nil  // one Auto is placing too, until it has its Space
    case .space(let s): n.spaceId == s
    case .general(let s): n.spaceId == s && n.projectId == nil
    case .project(let s, let p): n.spaceId == s && n.projectId == p
    }
  }

  /// A new note written here: Auto, or Auto inside the Space, or this place.
  var compose: Compose {
    switch self {
    case .all, .unsorted: Compose()
    case .space(let s): Compose(place: .within(s), lockedSpace: s)
    case .general(let s): Compose(place: .general(s), lockedSpace: s)
    case .project(let s, let p): Compose(place: .project(s, p), lockedSpace: s)
    }
  }
}

/// A note to open: a new one in a place (locked to a Space when written in its notes), an existing one, or a new one
/// keeping words from a chat (Remember This). `recording`: open it at that part of its recording.
struct Compose: Identifiable {
  let id = UUID()
  var note: Note?
  var place: NotePlace = .auto
  var lockedSpace: String?
  var recording: Note.Recording?
  var source: Note.Source?
  /// The chat it was opened from (Remember This, the chat's Notes): Add to This Chat comes first.
  var chat: Agent?
}

/// AJournal: what waits (reminders that came, notes for the Mac), then the notes by place: every Space in a row, and
/// each Space with notes as a card with its projects. A place opens as a page of its notes; a note opens over it; the
/// round + writes one. Notes live on the Mac; written while it is away, they wait on this iPhone.
struct JournalTab: View {
  @Environment(AppModel.self) private var model
  @State private var path: [JScope] = []
  @State private var compose: Compose?
  @State private var query = ""
  /// Each Space's projects as the Spaces tab orders them, taken when AJournal comes on screen: nothing moves while
  /// you look, and a new note moves nothing at all.
  @State private var order: [String: [String]] = [:]
  @AppStorage("projectSort") private var sortRaw = ChatOrder.ProjectSort.phoneDefault.rawValue
  /// The Spaces folded here, one per line.
  @AppStorage("journalFolded") private var foldedRaw = ""

  var body: some View {
    let store = model.journal
    NavigationStack(path: $path) {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 16) {
          if query.isEmpty { home } else { NoteCards(notes: store.notes.filter { $0.matches(query) }, scope: .all, byMonth: false, open: open) }
        }
        .padding(.horizontal, 16)
        .padding(.top, 4)
        .padding(.bottom, NewNoteButton.room)
      }
      #if DEBUG
        .defaultScrollAnchor(Fixtures.bottom ? .bottom : nil)
      #endif
      .background(Color(.systemGroupedBackground))
      .overlay {
        if !query.isEmpty {
          if !store.notes.contains(where: { $0.matches(query) }) { ContentUnavailableView.search(text: query) }
        } else if store.notes.isEmpty && store.outbox.isEmpty {
          if store.loaded {
            ContentUnavailableView(
              "No Notes", systemImage: "book.pages",
              description: Text("Write an idea down, add a photo or record your voice. Tap + to start."))
          } else {
            ProgressView()
          }
        }
      }
      .searchable(text: $query, prompt: "Search Notes")
      .refreshable { await store.load(model.api) }
      .navigationTitle("AJournal")
      .navigationDestination(for: JScope.self) { JournalPage(scope: $0, order: order, compose: $compose) }
      .overlay(alignment: .bottomTrailing) { if query.isEmpty { NewNoteButton { compose = Compose() } } }
    }
    .sheet(item: $compose) { c in NoteEditor(compose: c) }
    .onChange(of: model.tab, initial: true) { _, tab in if tab == .journal { takeOrder() } }
    .onChange(of: model.loaded) { takeOrder() }
    .onChange(of: JournalNotificationInbox.shared.entry, initial: true) { _, entry in
      guard let entry, let note = store.note(entry) ?? JournalNotificationInbox.cached(entry, host: model.machines.first?.id) else { return }
      model.tab = .journal
      compose = Compose(note: note)
      JournalNotificationInbox.shared.entry = nil
    }
    #if DEBUG
      .onAppear {
        // -RealRoute journal:all | journal:<space id> | journal:<space id>/<project id or general> | note:<note id> | note:new
        guard let r = Fixtures.route else { return }
        if r.hasPrefix("journal:") {
          let ids = r.dropFirst(8).split(separator: "/").map(String.init)
          path = ids == ["all"] ? [.all] : ids.count == 1 ? [.space(ids[0])] : ids.count == 2 ? [ids[1] == "general" ? .general(ids[0]) : .project(ids[0], ids[1])] : []
        }
        if r == "note:new" { compose = Compose() } else if r.hasPrefix("note:"), let n = model.journal.note(String(r.dropFirst(5))) { compose = Compose(note: n) }
      }
    #endif
  }

  @ViewBuilder private var home: some View {
    let store = model.journal
    let index = JournalIndex(store.notes, spaces: model.journalSpaces, order: order)
    let kept = store.outbox.map(\.note)
    // reminders are on hold (journalActions): without them a note is only in its place
    let due = !model.journalActions ? [] : store.due().filter { n in !kept.contains { $0.id == n.id } }
    let folded = Set(foldedRaw.split(separator: "\n").map(String.init))
    if !store.notes.isEmpty || !kept.isEmpty {
      InsightsLine(insights: JournalHome.insights((store.notes + kept).map(\.date)))
    }
    if !kept.isEmpty {
      WaitingCard(title: "Waiting for your Mac", icon: store.sending ? "arrow.up.circle" : "icloud.and.arrow.up", color: Theme.accent, notes: kept, open: open)
    }
    if !due.isEmpty { WaitingCard(title: "Reminders", icon: "clock.fill", color: Theme.needs, notes: due, reminders: true, open: open) }
    if !store.notes.isEmpty {
      SpacesStrip(index: index)
      ForEach(index.shelves.filter { !$0.notes.isEmpty }) { s in
        ShelfCard(shelf: s, folded: folded.contains(s.id)) {
          withAnimation(.snappy) { foldedRaw = folded.symmetricDifference([s.id]).sorted().joined(separator: "\n") }
        }
      }
      if let unsorted = index.unsorted {
        VStack(spacing: 0) { PlaceRows(places: [unsorted], accent: .gray) }
          .background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 22))
      }
    }
  }

  private func open(_ n: Note) { compose = Compose(note: n) }

  private func takeOrder() {
    let sort = ChatOrder.ProjectSort(rawValue: sortRaw) ?? .phoneDefault
    order = Dictionary(uniqueKeysWithValues: model.journalSpaces.map { sp in
      let chats = model.live.filter { $0.spaceId == sp.id }
      return (sp.id, ChatOrder.spaceProjects((sp.projects ?? []).map(\.id), chats: chats, sort: sort) { model.projectTitle(sp, $0) }.compactMap { $0 })
    })
  }
}

/// A place's notes as cards, newest first, by month; a Space's page starts with its projects. The + writes a note here.
private struct JournalPage: View {
  @Environment(AppModel.self) private var model
  let scope: JScope
  let order: [String: [String]]
  @Binding var compose: Compose?
  @State private var query = ""

  var body: some View {
    let all = model.journal.notes.filter(scope.contains)
    let notes = query.isEmpty ? all : all.filter { $0.matches(query) }
    let kept = query.isEmpty ? model.journal.outbox.map(\.note).filter { scope == .all || scope.contains($0) } : []
    let open = { (n: Note) in compose = Compose(note: n) }
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 14) {
        ForEach(kept) { n in NoteCard(note: n, scope: scope, waiting: true) { open(n) } }
        if case .space(let id) = scope, query.isEmpty, let shelf = JournalIndex(all, spaces: model.journalSpaces, order: order).shelves.first(where: { $0.id == id }),
          shelf.places.count > 1
        {
          VStack(spacing: 0) { PlaceRows(places: shelf.places, accent: model.accent(id)) }
            .background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 22))
        }
        NoteCards(notes: notes, scope: scope, byMonth: query.isEmpty, open: open)
      }
      .padding(.horizontal, 16)
      .padding(.top, 4)
      .padding(.bottom, NewNoteButton.room)
      .animation(.snappy, value: notes.map(\.id))
    }
    .background(Color(.systemGroupedBackground))
    .overlay {
      if notes.isEmpty && kept.isEmpty {
        if query.isEmpty {
          ContentUnavailableView("No Notes", systemImage: "book.pages", description: Text("Tap + to write one here."))
        } else {
          ContentUnavailableView.search(text: query)
        }
      }
    }
    .searchable(text: $query, prompt: "Search Notes")
    .refreshable { await model.journal.load(model.api) }
    .navigationTitle(title)
    .navigationSubtitle([spaceTitle, all.isEmpty ? nil : noteCount(all.count)].compactMap { $0 }.joined(separator: " · "))
    .overlay(alignment: .bottomTrailing) { if query.isEmpty { NewNoteButton { compose = scope.compose } } }
  }

  private var title: String {
    switch scope {
    case .all: "All Notes"
    case .unsorted: "Unsorted"
    case .space(let s): model.space(s)?.title ?? s
    case .general: "General"
    case .project(let s, let p): model.projectTitle(model.space(s), p)
    }
  }

  /// The Space of a project's page, or of its General's.
  private var spaceTitle: String? {
    switch scope {
    case .general(let s), .project(let s, _): model.space(s)?.title ?? s
    default: nil
    }
  }
}

/// Notes as cards, newest first; under their months, another year's with the year.
private struct NoteCards: View {
  let notes: [Note]
  let scope: JScope
  let byMonth: Bool
  let open: (Note) -> Void

  var body: some View {
    if byMonth {
      ForEach(months, id: \.title) { m in
        Text(m.title).font(.title3.weight(.bold)).padding(.horizontal, 4).padding(.top, 8).accessibilityAddTraits(.isHeader)
        ForEach(m.notes) { n in NoteCard(note: n, scope: scope) { open(n) } }
      }
    } else {
      ForEach(notes) { n in NoteCard(note: n, scope: scope) { open(n) } }
    }
  }

  private var months: [(title: String, notes: [Note])] {
    let cal = Calendar.current
    var out: [(title: String, notes: [Note])] = []
    for n in notes {
      let title = n.date.formatted(cal.isDate(n.date, equalTo: .now, toGranularity: .year) ? .dateTime.month(.wide) : .dateTime.month(.wide).year())
      if out.last?.title == title { out[out.count - 1].notes.append(n) } else { out.append((title, [n])) }
    }
    return out
  }
}

func noteCount(_ n: Int) -> String { n == 1 ? "1 note" : "\(n) notes" }

// MARK: reminders

/// Remind Me's times, as Mail offers them: in an hour, tonight (before 8 PM), tomorrow and next week at 9 AM.
func remindPresets(_ now: Date = .now) -> [(label: String, at: Date)] {
  let cal = Calendar.current
  let day = cal.startOfDay(for: now)
  let at = { (days: Int, hour: Int) in cal.date(byAdding: DateComponents(day: days, hour: hour), to: day) ?? now }
  let weekday = cal.component(.weekday, from: now)  // Sunday 1 … Saturday 7
  let toMonday = (9 - weekday) % 7 == 0 ? 7 : (9 - weekday) % 7
  var out: [(String, Date)] = [("In 1 Hour", now.addingTimeInterval(3600))]
  if cal.component(.hour, from: now) < 20 { out.append(("Tonight", at(0, 21))) }
  out.append(("Tomorrow", at(1, 9)))
  out.append(("Next Week", at(toMonday, 9)))
  return out
}

/// "Today, 9:00 PM", "Tomorrow, 9:00 AM", "Mon, Dec 15, 9:00 AM".
func whenLabel(_ ms: Double, now: Date = .now) -> String {
  let d = Date(timeIntervalSince1970: ms / 1000)
  let cal = Calendar.current
  let time = d.formatted(date: .omitted, time: .shortened)
  if cal.isDate(d, inSameDayAs: now) { return "Today, \(time)" }
  if let t = cal.date(byAdding: .day, value: 1, to: now), cal.isDate(d, inSameDayAs: t) { return "Tomorrow, \(time)" }
  if let y = cal.date(byAdding: .day, value: -1, to: now), cal.isDate(d, inSameDayAs: y) { return "Yesterday, \(time)" }
  let year = cal.component(.year, from: d) != cal.component(.year, from: now)
  return d.formatted(year ? .dateTime.weekday(.abbreviated).month(.abbreviated).day().year() : .dateTime.weekday(.abbreviated).month(.abbreviated).day()) + ", \(time)"
}

/// The Remind Me menu's items: the presets with their times, a date of your own, Remove Reminder when one is set.
struct RemindPresets: View {
  let current: Double?
  var pick: (() -> Void)?
  let set: (Double?) -> Void

  init(current: Double?, pick: (() -> Void)? = nil, set: @escaping (Double?) -> Void) {
    (self.current, self.pick, self.set) = (current, pick, set)
  }

  var body: some View {
    ForEach(remindPresets(), id: \.label) { p in
      Button {
        set(p.at.timeIntervalSince1970 * 1000)
      } label: {
        Text(p.label)
        Text(p.at.formatted(Calendar.current.isDateInToday(p.at) ? .dateTime.hour().minute() : .dateTime.weekday(.abbreviated).hour().minute()))
      }
    }
    if let pick { Button("Pick a Date & Time…", systemImage: "calendar", action: pick) }
    if current != nil {
      Divider()
      Button("Remove Reminder", systemImage: "bell.slash", role: .destructive) { set(nil) }
    }
  }
}

// MARK: shared pieces

/// "- item" and "1. item" lines as list lines.
func bulleted(_ text: String) -> String {
  text.split(separator: "\n", omittingEmptySubsequences: false).map { line in
    let t = line.unindented
    if t.hasPrefix("- ") || t.hasPrefix("* ") || t.hasPrefix("• ") { return "•  " + t.dropFirst(2) }
    return String(line)
  }.joined(separator: "\n")
}

extension Substring {
  fileprivate var unindented: Substring { drop { $0 == " " } }
}

/// Move a note: a Space's General or one of its projects.
struct MoveMenu: View {
  @Environment(AppModel.self) private var model
  let note: Note

  var body: some View {
    Menu("Move to", systemImage: "folder") {
      ForEach(model.journalSpaces.filter { !$0.isOther }) { sp in
        Menu(sp.title) {
          Button("General") { move(.general(sp.id)) }
          ForEach(sp.projects ?? []) { p in Button(p.title) { move(.project(sp.id, p.id)) } }
        }
      }
    }
  }

  private func move(_ place: NotePlace) {
    Task {
      _ = await model.journal.update(
        note, title: note.title ?? "", text: note.text ?? "", place: place, add: [], remove: [], api: model.api)
    }
  }
}

/// A note's photo, filling its frame.
struct NoteImage: View {
  @Environment(AppModel.self) private var model
  let noteId: String
  let name: String
  @State private var image: UIImage?

  var body: some View {
    Rectangle()
      .fill(.quaternary)
      .overlay {
        if let image {
          Image(uiImage: image).resizable().scaledToFill().transition(.opacity)
        }
      }
      .clipped()
      .task(id: "\(noteId)/\(name)") {
        let i = await NoteFiles.shared.image(noteId, name, api: model.api)
        withAnimation(.easeOut(duration: 0.2)) { image = i }
      }
  }
}
