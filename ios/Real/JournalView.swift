import RealKit
import SwiftUI

/// A journal: every note, the unplaced ones, a Space (its index or all of it), or one project (nil: General).
enum JRoute: Hashable {
  case all
  case unsorted
  case space(String)
  case spaceAll(String)
  case project(space: String, project: String?)
}

/// A note sheet to open: a new note in a place (locked to a Space when written in its journal), or an existing one.
struct Compose: Identifiable {
  let id = UUID()
  var note: Note?
  var place: NotePlace = .auto
  var lockedSpace: String?
}

/// The Journal (web Journal.jsx): insights, places, the journals; new notes with the + button. Notes are written here
/// first and live on the Mac; while it is away they wait on this iPhone.
struct JournalTab: View {
  @Environment(AppModel.self) private var model
  @State private var path: [JRoute] = []
  @State private var compose: Compose?

  var body: some View {
    let store = model.journal
    NavigationStack(path: $path) {
      ScrollView {
        VStack(alignment: .leading, spacing: 22) {
          if !store.outbox.isEmpty { OutboxBanner() }
          InsightsCard()
          if !places.isEmpty { PlacesCard(places: places) }
          VStack(alignment: .leading, spacing: 10) {
            SectionTitle(text: "Journals")
            JournalsCard()
          }
        }
        .padding(.horizontal, 16)
        .padding(.top, 4)
        .padding(.bottom, 96)
      }
      .background(Color(.systemGroupedBackground))
      .refreshable { await store.load(model.api) }
      .navigationTitle("AJournal")
      .navigationSubtitle(entries(store.notes.count + store.outbox.count))
      .navigationDestination(for: JRoute.self) { route in
        switch route {
        case .space(let id): JournalSpaceView(spaceId: id, compose: $compose)
        default: NoteList(route: route, compose: $compose)
        }
      }
      .overlay(alignment: .bottomTrailing) {
        NewNoteButton { compose = Compose() }
      }
    }
    .sheet(item: $compose) { c in NoteEditor(compose: c) }
    #if DEBUG
      .onAppear {
        // -RealRoute journal:all | journal:<space id> | note:<note id> | note:new
        guard let r = Fixtures.route else { return }
        if r == "journal:all" { path = [.all] } else if r.hasPrefix("journal:") { path = [.space(String(r.dropFirst(8)))] }
        if r == "note:new" { compose = Compose() } else if r.hasPrefix("note:"), let n = model.journal.note(String(r.dropFirst(5))) { compose = Compose(note: n) }
      }
    #endif
  }

  /// The Spaces with the most notes, for the bubbles.
  private var places: [(space: Space, count: Int)] {
    model.visibleSpaces.filter { !$0.isOther }
      .map { ($0, model.journal.count(space: $0.id)) }
      .filter { $0.1 > 0 }
      .sorted { $0.1 > $1.1 }
      .prefix(6)
      .map { $0 }
  }
}

func entries(_ n: Int) -> String { n == 1 ? "1 entry" : "\(n) entries" }

/// The round + that starts a note.
struct NewNoteButton: View {
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      Image(systemName: "plus")
        .font(.title2.weight(.semibold))
        .frame(width: 58, height: 58)
    }
    .buttonStyle(.glassProminent)
    .buttonBorderShape(.circle)
    .shadow(color: Theme.accent.opacity(0.3), radius: 12, y: 6)
    .padding(.trailing, 20)
    .padding(.bottom, 12)
    .accessibilityLabel("New Note")
  }
}

/// Notes written while the Mac was away.
private struct OutboxBanner: View {
  @Environment(AppModel.self) private var model

  var body: some View {
    let n = model.journal.outbox.count
    HStack(spacing: 12) {
      Image(systemName: model.journal.sending ? "arrow.up.circle" : "icloud.and.arrow.up")
        .font(.title3)
        .foregroundStyle(.tint)
        .symbolEffect(.pulse, isActive: model.journal.sending)
      VStack(alignment: .leading, spacing: 2) {
        Text(n == 1 ? "1 note is waiting for your Mac" : "\(n) notes are waiting for your Mac").font(.subheadline.weight(.semibold))
        Text(model.journal.sending ? "Sending…" : "They go to \(model.macName) as soon as it is reachable.")
          .font(.caption)
          .foregroundStyle(.secondary)
      }
      Spacer(minLength: 0)
    }
    .padding(14)
    .background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 20))
  }
}

/// Streak, entries and days this year.
private struct InsightsCard: View {
  @Environment(AppModel.self) private var model

  var body: some View {
    let store = model.journal
    VStack(alignment: .leading, spacing: 10) {
      SectionTitle(text: "Insights")
      HStack(spacing: 0) {
        stat(store.streak, store.streak == 1 ? "week" : "weeks", "Streak", "flame.fill", .orange)
        Divider().frame(height: 44)
        stat(store.entriesThisYear, store.entriesThisYear == 1 ? "entry" : "entries", "This year", "text.quote", Theme.accent)
        Divider().frame(height: 44)
        stat(store.daysThisYear, store.daysThisYear == 1 ? "day" : "days", "Journaled", "calendar", Theme.open)
      }
      .padding(.vertical, 16)
      .background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 22))
    }
  }

  private func stat(_ n: Int, _ unit: String, _ label: String, _ icon: String, _ color: Color) -> some View {
    VStack(spacing: 4) {
      Label(label, systemImage: icon)
        .font(.caption.weight(.semibold))
        .foregroundStyle(color)
      Text("\(n)")
        .font(.system(size: 30, weight: .bold, design: .rounded))
        .contentTransition(.numericText())
      Text(unit).font(.caption).foregroundStyle(.secondary)
    }
    .frame(maxWidth: .infinity)
  }
}

/// The Spaces with notes, as bubbles sized by how many.
private struct PlacesCard: View {
  @Environment(AppModel.self) private var model
  let places: [(space: Space, count: Int)]

  var body: some View {
    let most = Double(places.map(\.count).max() ?? 1)
    VStack(alignment: .leading, spacing: 10) {
      SectionTitle(text: "Places")
      HStack(alignment: .bottom, spacing: 14) {
        ForEach(places, id: \.space.id) { p in
          let d = 44 + 48 * sqrt(Double(p.count) / most)
          NavigationLink(value: JRoute.space(p.space.id)) {
            VStack(spacing: 6) {
              Circle()
                .fill(model.accent(p.space.id).gradient)
                .frame(width: d, height: d)
                .overlay {
                  Text("\(p.count)")
                    .font(.system(size: d * 0.3, weight: .bold, design: .rounded))
                    .foregroundStyle(.white)
                }
                .shadow(color: model.accent(p.space.id).opacity(0.35), radius: 8, y: 4)
              Text(p.space.title).font(.caption.weight(.medium)).lineLimit(1)
            }
            .frame(maxWidth: .infinity)
          }
          .buttonStyle(.plain)
        }
      }
      .padding(16)
      .frame(maxWidth: .infinity)
      .background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 22))
    }
  }
}

/// All Entries, each Space, Unsorted.
private struct JournalsCard: View {
  @Environment(AppModel.self) private var model

  var body: some View {
    let store = model.journal
    let unsorted = store.notes.filter { $0.spaceId == nil && $0.placing != true }.count
    VStack(spacing: 0) {
      row(.all, icon: AnyView(Icon(symbol: "book.closed.fill", color: Theme.accent)), "All Entries", store.notes.count + store.outbox.count)
      ForEach(model.visibleSpaces.filter { !$0.isOther }) { sp in
        Divider().padding(.leading, 60)
        row(.space(sp.id), icon: AnyView(SpaceMark(space: sp, size: 32)), sp.title, store.count(space: sp.id))
      }
      if unsorted > 0 {
        Divider().padding(.leading, 60)
        row(.unsorted, icon: AnyView(Icon(symbol: "tray.fill", color: .gray)), "Unsorted", unsorted)
      }
    }
    .background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 22))
  }

  private func row(_ route: JRoute, icon: AnyView, _ title: String, _ count: Int) -> some View {
    NavigationLink(value: route) {
      HStack(spacing: 14) {
        icon
        Text(title).font(.body.weight(.medium))
        Spacer()
        Text("\(count)").foregroundStyle(.secondary).monospacedDigit()
        Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
      }
      .padding(.horizontal, 14)
      .padding(.vertical, 11)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
  }

  private struct Icon: View {
    let symbol: String
    let color: Color
    var body: some View {
      RoundedRectangle(cornerRadius: 9.6, style: .continuous)
        .fill(color.gradient)
        .frame(width: 32, height: 32)
        .overlay { Image(systemName: symbol).font(.system(size: 15, weight: .semibold)).foregroundStyle(.white) }
    }
  }
}

/// A Space's journal: all of it, General, then its projects with notes.
private struct JournalSpaceView: View {
  @Environment(AppModel.self) private var model
  let spaceId: String
  @Binding var compose: Compose?

  var body: some View {
    let space = model.space(spaceId)
    let notes = model.journal.notes.filter { $0.spaceId == spaceId }
    let general = notes.filter { $0.projectId == nil }.count
    let projects = Dictionary(grouping: notes.compactMap(\.projectId)) { $0 }.map { ($0.key, $0.value.count) }
      .sorted { $0.1 != $1.1 ? $0.1 > $1.1 : model.projectTitle(space, $0.0) < model.projectTitle(space, $1.0) }
    List {
      Section {
        link(.spaceAll(spaceId), "All Entries", notes.count, "book.closed")
        if general > 0 { link(.project(space: spaceId, project: nil), "General", general, "square.dashed") }
        ForEach(projects, id: \.0) { pid, n in link(.project(space: spaceId, project: pid), model.projectTitle(space, pid), n, "folder") }
      }
    }
    .listStyle(.insetGrouped)
    .overlay {
      if notes.isEmpty {
        ContentUnavailableView("No entries yet", systemImage: "book.closed", description: Text("Notes you write in \(space?.title ?? "this Space") show up here."))
      }
    }
    .navigationTitle(space?.title ?? "AJournal")
    .navigationSubtitle(entries(notes.count))
    .overlay(alignment: .bottomTrailing) {
      NewNoteButton { compose = Compose(place: .within(spaceId), lockedSpace: spaceId) }
    }
  }

  private func link(_ route: JRoute, _ title: String, _ n: Int, _ icon: String) -> some View {
    NavigationLink(value: route) {
      HStack {
        Label {
          Text(title)
        } icon: {
          Image(systemName: icon).foregroundStyle(model.accent(spaceId))
        }
        Spacer()
        Text("\(n)").foregroundStyle(.secondary).monospacedDigit()
      }
    }
  }
}

/// The notes of one journal, newest first, by month; searchable.
private struct NoteList: View {
  @Environment(AppModel.self) private var model
  let route: JRoute
  @Binding var compose: Compose?
  @State private var query = ""

  var body: some View {
    let notes = filtered
    let kept = route == .all && query.isEmpty ? model.journal.outbox : []
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 14, pinnedViews: []) {
        ForEach(kept) { k in KeptCard(kept: k) }
        ForEach(months(notes), id: \.title) { month in
          if !month.title.isEmpty {
            Text(month.title)
              .font(.title3.weight(.bold))
              .padding(.horizontal, 4)
              .padding(.top, 10)
          }
          ForEach(month.notes) { n in
            NoteCard(note: n) { compose = Compose(note: n) }
          }
        }
      }
      .padding(.horizontal, 16)
      .padding(.bottom, 96)
      .animation(.snappy, value: notes.map(\.id))
    }
    .background(Color(.systemGroupedBackground))
    .overlay {
      if notes.isEmpty && kept.isEmpty {
        if query.isEmpty {
          ContentUnavailableView("No entries yet", systemImage: "book.closed", description: Text("Tap + to write the first one."))
        } else {
          ContentUnavailableView.search(text: query)
        }
      }
    }
    .searchable(text: $query, prompt: "Search entries")
    .navigationTitle(title)
    .navigationSubtitle(entries(notes.count + kept.count))
    .overlay(alignment: .bottomTrailing) {
      NewNoteButton { compose = newNote }
    }
  }

  private var title: String {
    switch route {
    case .all: "All Entries"
    case .unsorted: "Unsorted"
    case .space(let s), .spaceAll(let s): model.space(s)?.title ?? "AJournal"
    case .project(let s, let p): model.projectTitle(model.space(s), p)
    }
  }

  private var newNote: Compose {
    switch route {
    case .all, .unsorted: Compose()
    case .space(let s), .spaceAll(let s): Compose(place: .within(s), lockedSpace: s)
    case .project(let s, let p?): Compose(place: .project(s, p), lockedSpace: s)
    case .project(let s, nil): Compose(place: .general(s), lockedSpace: s)
    }
  }

  private var filtered: [Note] {
    let all = model.journal.notes
    let inRoute: [Note] =
      switch route {
      case .all: all
      case .unsorted: all.filter { $0.spaceId == nil && $0.placing != true }
      case .space(let s), .spaceAll(let s): all.filter { $0.spaceId == s }
      case .project(let s, let p): all.filter { $0.spaceId == s && $0.projectId == p }
      }
    let words = query.lowercased().split(separator: " ").map(String.init)
    guard !words.isEmpty else { return inRoute }
    return inRoute.filter { n in
      let hay = [n.title ?? "", n.text ?? "", (n.attachments ?? []).map(\.name).joined(separator: " ")].joined(separator: " ").lowercased()
      return words.allSatisfy { hay.contains($0) }
    }
  }

  /// Month groups; this month has no heading, another year's months carry the year.
  private func months(_ notes: [Note]) -> [(title: String, notes: [Note])] {
    let cal = Calendar.current
    var out: [(title: String, notes: [Note])] = []
    for n in notes {
      let title: String =
        cal.isDate(n.date, equalTo: .now, toGranularity: .month)
        ? ""
        : n.date.formatted(cal.isDate(n.date, equalTo: .now, toGranularity: .year) ? .dateTime.month(.wide) : .dateTime.month(.wide).year())
      if out.last?.title == title { out[out.count - 1].notes.append(n) } else { out.append((title, [n])) }
    }
    return out
  }
}

/// One note: title, words, photos, voice memos; when and where.
struct NoteCard: View {
  @Environment(AppModel.self) private var model
  let note: Note
  let open: () -> Void
  @State private var confirmDelete = false

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      if let t = note.title, !t.isEmpty {
        Text(t).font(.headline)
      }
      if let text = note.text, !text.isEmpty {
        Text(bulleted(text)).font(.body).lineLimit(8)
      }
      if !note.images.isEmpty { PhotoMosaic(noteId: note.id, images: note.images) }
      ForEach(note.voices, id: \.name) { v in VoiceTile(noteId: note.id, name: v.name) }
      HStack(spacing: 8) {
        Text(note.date.formatted(.dateTime.month(.abbreviated).day().hour().minute()))
          .font(.caption)
          .foregroundStyle(.secondary)
        Spacer(minLength: 6)
        PlaceChip(spaceId: note.spaceId, projectId: note.projectId, placing: note.placing == true, auto: note.placedBy == "auto")
          .layoutPriority(1)
        Menu {
          Button("Edit", systemImage: "pencil", action: open)
          MoveMenu(note: note)
          Button("Place Automatically", systemImage: "sparkles") { Task { await model.journal.placeAutomatically(note, api: model.api) } }
            .disabled(note.placing == true || (note.text ?? "").isEmpty && (note.title ?? "").isEmpty)
          Button("Copy Text", systemImage: "doc.on.doc") {
            UIPasteboard.general.string = [note.title, note.text].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: "\n\n")
          }
          Divider()
          Button("Delete…", systemImage: "trash", role: .destructive) { confirmDelete = true }
        } label: {
          Image(systemName: "ellipsis")
            .font(.body.weight(.semibold))
            .foregroundStyle(.secondary)
            .frame(width: 30, height: 26)
            .contentShape(.rect)
        }
      }
    }
    .padding(16)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 22))
    .contentShape(.rect(cornerRadius: 22))
    .onTapGesture(perform: open)
    .confirmationDialog("Delete this note?", isPresented: $confirmDelete, titleVisibility: .visible) {
      Button("Delete", role: .destructive) { Task { await model.journal.delete(note, api: model.api) } }
    } message: {
      let n = note.attachments?.count ?? 0
      Text(n > 0 ? "The note and its \(n) attachments will be gone from every device." : "The note will be gone from every device.")
    }
  }
}

/// A note kept on this iPhone until the Mac is reachable.
private struct KeptCard: View {
  @Environment(AppModel.self) private var model
  let kept: JournalStore.Kept

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      if !kept.title.isEmpty { Text(kept.title).font(.headline) }
      if !kept.text.isEmpty { Text(bulleted(kept.text)).lineLimit(8) }
      HStack(spacing: 8) {
        Image(systemName: "icloud.and.arrow.up").foregroundStyle(.tint)
        Text("Waiting for your Mac").font(.caption.weight(.semibold)).foregroundStyle(.tint)
        if !kept.files.isEmpty {
          Text("· \(kept.files.count) files").font(.caption).foregroundStyle(.secondary)
        }
        Spacer()
        Menu {
          Button("Delete", systemImage: "trash", role: .destructive) { withAnimation { model.journal.discard(kept) } }
        } label: {
          Image(systemName: "ellipsis").foregroundStyle(.secondary).frame(width: 30, height: 26)
        }
      }
    }
    .padding(16)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 22))
    .overlay { RoundedRectangle(cornerRadius: 22).strokeBorder(Theme.accent.opacity(0.35), style: StrokeStyle(lineWidth: 1, dash: [5, 4])) }
  }
}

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
      ForEach(model.spaces.filter { !$0.isOther }) { sp in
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

/// Where a note is: "Northwind › atlas" with the Space's color; Auto's pick with a sparkle; a spinner while placing.
struct PlaceChip: View {
  @Environment(AppModel.self) private var model
  let spaceId: String?
  let projectId: String?
  var placing = false
  var auto = false

  var body: some View {
    HStack(spacing: 5) {
      if placing {
        ProgressView().controlSize(.mini)
        Text("Placing…")
      } else if let sp = model.space(spaceId) {
        if auto { Image(systemName: "sparkles").font(.caption2) }
        Circle().fill(model.accent(sp.id)).frame(width: 7, height: 7)
        Text(projectId == nil ? "\(sp.title) › General" : "\(sp.title) › \(model.projectTitle(sp, projectId))")
      } else {
        Image(systemName: "tray")
        Text("Unsorted")
      }
    }
    .font(.caption.weight(.medium))
    .foregroundStyle(.secondary)
    .lineLimit(1)
    .padding(.horizontal, 9)
    .padding(.vertical, 4)
    .background(.quaternary.opacity(0.6), in: .capsule)
  }
}

/// Up to four photos: one wide, two side by side, or a grid with "+N" on the last.
struct PhotoMosaic: View {
  let noteId: String
  let images: [Note.Attachment]

  var body: some View {
    let shown = Array(images.prefix(4))
    let more = images.count - shown.count
    Group {
      switch shown.count {
      case 1:
        NoteImage(noteId: noteId, name: shown[0].name).frame(height: 220)
      case 2:
        HStack(spacing: 4) { ForEach(shown, id: \.name) { NoteImage(noteId: noteId, name: $0.name) } }.frame(height: 160)
      case 3:
        HStack(spacing: 4) {
          NoteImage(noteId: noteId, name: shown[0].name)
          VStack(spacing: 4) { ForEach(shown.dropFirst(), id: \.name) { NoteImage(noteId: noteId, name: $0.name) } }
        }
        .frame(height: 200)
      default:
        Grid(horizontalSpacing: 4, verticalSpacing: 4) {
          GridRow {
            NoteImage(noteId: noteId, name: shown[0].name)
            NoteImage(noteId: noteId, name: shown[1].name)
          }
          GridRow {
            NoteImage(noteId: noteId, name: shown[2].name)
            NoteImage(noteId: noteId, name: shown[3].name)
              .overlay {
                if more > 0 {
                  Rectangle().fill(.black.opacity(0.45))
                  Text("+\(more)").font(.title2.weight(.bold)).foregroundStyle(.white)
                }
              }
          }
        }
        .frame(height: 240)
      }
    }
    .clipShape(.rect(cornerRadius: 14))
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
