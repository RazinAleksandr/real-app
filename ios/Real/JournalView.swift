import RealKit
import SwiftUI

/// Which notes AJournal lists (web Journal.jsx scope menu): all, the unplaced ones, a Space, its General, a project.
enum JScope: Hashable {
  case all
  case unsorted
  case space(String)
  case general(String)
  case project(String, String)

  init(key: String) {
    let parts = key.split(separator: ":", maxSplits: 1).map(String.init)
    switch (parts.first, parts.count > 1 ? parts[1] : "") {
    case ("unsorted", _): self = .unsorted
    case ("space", let s) where !s.isEmpty: self = .space(s)
    case ("general", let s) where !s.isEmpty: self = .general(s)
    case ("project", let sp):
      let ids = sp.split(separator: "/", maxSplits: 1).map(String.init)
      self = ids.count == 2 ? .project(ids[0], ids[1]) : .all
    default: self = .all
    }
  }

  var key: String {
    switch self {
    case .all: "all"
    case .unsorted: "unsorted"
    case .space(let s): "space:\(s)"
    case .general(let s): "general:\(s)"
    case .project(let s, let p): "project:\(s)/\(p)"
    }
  }

  var spaceId: String? {
    switch self {
    case .all, .unsorted: nil
    case .space(let s), .general(let s), .project(let s, _): s
    }
  }

  func contains(_ n: Note) -> Bool {
    switch self {
    case .all: true
    case .unsorted: n.spaceId == nil && n.placing != true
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

/// AJournal (web Journal.jsx): the notes of a scope, the ones whose reminder came first, then by day. A note opens
/// over it; the pencil writes one. Notes live on the Mac; written while it is away, they wait on this iPhone.
struct JournalTab: View {
  @Environment(AppModel.self) private var model
  @AppStorage("journalScope") private var scopeKey = "all"
  @State private var compose: Compose?
  @State private var query = ""

  var body: some View {
    let store = model.journal
    let scope = JScope(key: scopeKey)
    let now = Date.now
    let notes = store.notes.filter { scope.contains($0) && matches($0) }
    // reminders are on hold (journalActions): without them every note is in its day
    let isDue = { (n: Note) in model.journalActions && n.isDue(now) }
    let due = notes.filter(isDue).sorted { ($0.remindAt ?? 0) < ($1.remindAt ?? 0) }
    let rest = notes.filter { !isDue($0) }
    let kept = query.isEmpty ? store.outbox.filter { scope == .all || scope.contains($0.note) } : []
    NavigationStack {
      List {
        if !kept.isEmpty {
          Section {
            ForEach(kept) { k in NoteRow(note: k.note, waiting: true, showPlace: true) { compose = Compose(note: k.note) } }
          } header: {
            Label(kept.count == 1 ? "Waiting for your Mac" : "\(kept.count) waiting for your Mac", systemImage: "icloud.and.arrow.up")
          }
        }
        if !due.isEmpty {
          Section {
            ForEach(due) { n in NoteRow(note: n, showPlace: spans(scope)) { compose = Compose(note: n) } }
          } header: {
            Text("Reminders").foregroundStyle(Theme.needs)
          }
        }
        ForEach(days(rest), id: \.title) { day in
          Section(day.title) {
            ForEach(day.notes) { n in NoteRow(note: n, showPlace: spans(scope)) { compose = Compose(note: n) } }
          }
        }
      }
      .listStyle(.insetGrouped)
      .animation(.snappy, value: notes.map(\.id))
      .overlay {
        if notes.isEmpty && kept.isEmpty {
          if !query.isEmpty {
            ContentUnavailableView.search(text: query)
          } else if store.loaded || model.isDemo {
            ContentUnavailableView("No Notes", systemImage: "book.pages", description: Text("Notes, voice recordings and words kept from chats, for your projects. Tap the pencil to write one."))
          } else {
            ProgressView()
          }
        }
      }
      .searchable(text: $query, prompt: "Search Notes")
      .refreshable { await store.load(model.api) }
      .navigationTitle(title(scope))
      .navigationSubtitle(noteCount(notes.count + kept.count))
      .toolbarTitleMenu { ScopeMenu(scopeKey: $scopeKey) }
      .toolbar {
        ToolbarItem(placement: .topBarTrailing) {
          Menu {
            ScopeMenu(scopeKey: $scopeKey)
          } label: {
            Label("Which Notes", systemImage: scope == .all ? "line.3.horizontal.decrease" : "line.3.horizontal.decrease.circle.fill")
          }
        }
        ToolbarSpacer(.fixed, placement: .topBarTrailing)
        ToolbarItem(placement: .topBarTrailing) {
          Button("New Note", systemImage: "square.and.pencil") { compose = scope.compose }
        }
      }
    }
    .sheet(item: $compose) { c in NoteEditor(compose: c) }
    .onChange(of: JournalNotificationInbox.shared.entry, initial: true) { _, entry in
      guard let entry, let note = store.note(entry) ?? JournalNotificationInbox.cached(entry, host: model.machines.first?.id) else { return }
      model.tab = .journal
      compose = Compose(note: note)
      JournalNotificationInbox.shared.entry = nil
    }
    #if DEBUG
      .onAppear {
        // -RealRoute journal:all | journal:<space id> | note:<note id> | note:new
        guard let r = Fixtures.route else { return }
        if r == "journal:all" { scopeKey = "all" } else if r.hasPrefix("journal:") { scopeKey = "space:" + r.dropFirst(8) }
        if r == "note:new" { compose = Compose() } else if r.hasPrefix("note:"), let n = model.journal.note(String(r.dropFirst(5))) { compose = Compose(note: n) }
      }
    #endif
  }

  private func title(_ scope: JScope) -> String {
    switch scope {
    case .all: "AJournal"
    case .unsorted: "Unsorted"
    case .space(let s): model.space(s)?.title ?? "AJournal"
    case .general(let s): "\(model.space(s)?.title ?? s) › General"
    case .project(let s, let p): model.projectTitle(model.space(s), p)
    }
  }

  /// The list spans more than one place: a row says where its note is.
  private func spans(_ scope: JScope) -> Bool {
    switch scope {
    case .all, .space: true
    default: false
    }
  }

  private func matches(_ n: Note) -> Bool {
    let words = query.lowercased().split(separator: " ").map(String.init)
    guard !words.isEmpty else { return true }
    let transcript = n.voices.flatMap { $0.voice?.passages ?? [] }.map(\.text).joined(separator: " ")
    let hay = [n.title ?? "", n.topic ?? "", n.text ?? "", n.source?.quote ?? "", n.recording?.quote ?? "", transcript,
               (n.attachments ?? []).map(\.name).joined(separator: " ")].joined(separator: " ").lowercased()
    return words.allSatisfy { hay.contains($0) }
  }

  /// Today, Yesterday, then each day ("Monday, December 8"; another year's with the year).
  private func days(_ notes: [Note]) -> [(title: String, notes: [Note])] {
    let cal = Calendar.current
    var out: [(title: String, notes: [Note])] = []
    for n in notes {
      let title =
        cal.isDateInToday(n.date) ? "Today"
        : cal.isDateInYesterday(n.date) ? "Yesterday"
        : n.date.formatted(cal.isDate(n.date, equalTo: .now, toGranularity: .year)
          ? .dateTime.weekday(.wide).month(.wide).day() : .dateTime.month(.wide).day().year())
      if out.last?.title == title { out[out.count - 1].notes.append(n) } else { out.append((title, [n])) }
    }
    return out
  }
}

func noteCount(_ n: Int) -> String { n == 1 ? "1 note" : "\(n) notes" }

/// Which notes AJournal lists, in its title's menu: All Notes, each Space (all of it, General, its projects with
/// notes), Unsorted; with counts.
private struct ScopeMenu: View {
  @Environment(AppModel.self) private var model
  @Binding var scopeKey: String

  var body: some View {
    let notes = model.journal.notes
    Button { scopeKey = JScope.all.key } label: { Label("All Notes · \(notes.count)", systemImage: "book.pages") }
    ForEach(model.visibleSpaces.filter { !$0.isOther }) { sp in
      let mine = notes.filter { $0.spaceId == sp.id }
      Menu {
        Button("All of \(sp.title) · \(mine.count)") { scopeKey = JScope.space(sp.id).key }
        let general = mine.filter { $0.projectId == nil }.count
        Button("General · \(general)") { scopeKey = JScope.general(sp.id).key }
        ForEach(sp.projects ?? []) { p in
          let n = mine.filter { $0.projectId == p.id }.count
          if n > 0 { Button("\(p.title) · \(n)") { scopeKey = JScope.project(sp.id, p.id).key } }
        }
      } label: {
        Label("\(sp.title) · \(mine.count)", systemImage: "square.stack.3d.up")
      }
    }
    let unsorted = notes.filter { JScope.unsorted.contains($0) }.count
    if unsorted > 0 { Button { scopeKey = JScope.unsorted.key } label: { Label("Unsorted · \(unsorted)", systemImage: "tray") } }
  }
}

/// One note in the list: its title (or first line), two lines of it, then when, its reminder and what it carries;
/// a picture's thumbnail at the side. Its menu: Open, Add to Chat, Remind Me, Copy, Move, Place, Delete.
struct NoteRow: View {
  @Environment(AppModel.self) private var model
  let note: Note
  var waiting = false
  var showPlace = false
  let open: () -> Void
  @State private var confirmDelete = false

  var body: some View {
    let now = Date.now
    let due = model.journalActions && note.isDue(now)
    Button(action: open) {
      HStack(alignment: .top, spacing: 12) {
        if due {
          Image(systemName: "clock.fill").foregroundStyle(Theme.needs).font(.subheadline).padding(.top, 2)
        }
        VStack(alignment: .leading, spacing: 3) {
          Text(headline).font(.body.weight(.semibold)).foregroundStyle(.primary).lineLimit(1)
          if !preview.isEmpty {
            Text(preview).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
          }
          meta(now: now, due: due)
        }
        Spacer(minLength: 0)
        if let image = note.images.first {
          NoteImage(noteId: note.id, name: image.name)
            .frame(width: 52, height: 52)
            .clipShape(.rect(cornerRadius: 8))
        }
      }
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .contextMenu { if !waiting { menu(due: due) } }
    .swipeActions(edge: .leading) {
      if due && !waiting {
        Button("Done", systemImage: "checkmark") { remind(nil) }.tint(Theme.open)
      }
    }
    .swipeActions(edge: .trailing) {
      Button("Delete", systemImage: "trash") { confirmDelete = true }.tint(.red)
    }
    .confirmationDialog("Delete this note?", isPresented: $confirmDelete, titleVisibility: .visible) {
      Button("Delete", role: .destructive) { Task { await model.journal.delete(note, api: model.api) } }
    } message: {
      let n = note.attachments?.count ?? 0
      Text(n > 0 ? "The note and its \(n) attachments will be gone from every device." : "The note will be gone from every device.")
    }
  }

  private var lines: [String] {
    (note.text ?? "").split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
  }

  private var headline: String {
    if let t = note.title, !t.isEmpty { return t }
    if let first = lines.first { return first }
    if let q = note.source?.quote, !q.isEmpty { return "“\(q)”" }
    if !note.voices.isEmpty { return "Voice recording" }
    return "New Note"
  }

  private var preview: String {
    let rest = note.title?.isEmpty == false ? lines : Array(lines.dropFirst())
    if !rest.isEmpty { return rest.joined(separator: " ") }
    if let q = note.source?.quote, !q.isEmpty, headline != "“\(q)”" { return "“\(q)”" }
    return ""
  }

  @ViewBuilder private func meta(now: Date, due: Bool) -> some View {
    let ideas = note.voices.compactMap(\.voice).filter { $0.kept != true && ($0.entries?.count ?? 0) > 1 }.first?.entries?.count
    HStack(spacing: 8) {
      if waiting {
        Label("Waiting for your Mac", systemImage: "icloud.and.arrow.up").foregroundStyle(.tint)
      } else if due, let at = note.remindAt {
        Text("Reminder · \(whenLabel(at, now: now))").foregroundStyle(Theme.needs)
      } else {
        Text(note.date.formatted(date: .omitted, time: .shortened))
        if model.journalActions, let at = note.remindAt { Label(whenLabel(at, now: now), systemImage: "clock") }
      }
      if note.source != nil { Image(systemName: "quote.opening").accessibilityLabel("Quote from a chat") }
      if let ideas { Label("\(ideas) ideas", systemImage: "waveform").foregroundStyle(.tint) }
      else if !note.voices.isEmpty { Image(systemName: "waveform").accessibilityLabel("Voice recording") }
      if note.images.count > 1 { Label("\(note.images.count)", systemImage: "photo") }
      let files = (note.attachments ?? []).filter { $0.kind == "file" }.count
      if files > 0 { Label("\(files)", systemImage: "paperclip") }
      if showPlace, let place = placeName { Text(place).lineLimit(1) }
    }
    .labelStyle(TightLabel())
    .font(.caption)
    .foregroundStyle(.secondary)
    .lineLimit(1)
  }

  private var placeName: String? {
    if note.placing == true { return "Placing…" }
    guard let sp = model.space(note.spaceId) else { return note.spaceId == nil ? "Unsorted" : nil }
    return "\(sp.title) › \(note.projectId == nil ? "General" : model.projectTitle(sp, note.projectId))"
  }

  @ViewBuilder private func menu(due: Bool) -> some View {
    Button("Open", systemImage: "doc.text", action: open)
    if model.journalActions {
      Button("Add to Chat…", systemImage: "text.bubble") { model.addingToChat = note }
      if due {
        Button("Mark Done", systemImage: "checkmark") { remind(nil) }
        Menu("Later", systemImage: "clock") { RemindPresets(current: nil) { remind($0) } }
      } else {
        Menu("Remind Me", systemImage: "clock") { RemindPresets(current: note.remindAt) { remind($0) } }
      }
    }
    Button("Copy Text", systemImage: "doc.on.doc") {
      UIPasteboard.general.string = [note.title, note.text].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: "\n\n")
    }
    MoveMenu(note: note)
    Button("Place Automatically", systemImage: "sparkles") { Task { await model.journal.placeAutomatically(note, api: model.api) } }
      .disabled(note.placing == true || (note.text ?? "").isEmpty && (note.title ?? "").isEmpty)
    Divider()
    Button("Delete…", systemImage: "trash", role: .destructive) { confirmDelete = true }
  }

  private func remind(_ at: Double?) {
    Task { _ = await model.journal.remind(note, at: at, api: model.api) }
  }
}

/// An icon and a short text close together, for the row's meta line.
private struct TightLabel: LabelStyle {
  func makeBody(configuration: Configuration) -> some View {
    HStack(spacing: 3) {
      configuration.icon
      configuration.title
    }
  }
}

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
      .task(id: name) {
        let i = await NoteFiles.shared.image(noteId, name, api: model.api)
        withAnimation(.easeOut(duration: 0.2)) { image = i }
      }
  }
}
