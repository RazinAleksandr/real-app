import RealKit
import SwiftUI

/// AJournal's notes by place: Spaces in the Mac's order, in each its projects as the Spaces tab orders them, General
/// last; then the notes without a Space.
struct JournalIndex {
  /// A project, or a Space's General, with its notes (newest first).
  struct Place: Identifiable {
    let scope: JScope
    let title: String
    let notes: [Note]
    var id: JScope { scope }
  }

  struct Shelf: Identifiable {
    let id: String
    let space: Space?
    let title: String
    let notes: [Note]
    let places: [Place]
  }

  let shelves: [Shelf]
  /// The notes without a Space; nil when there are none.
  let unsorted: Place?

  /// `order`: each Space's projects in the Spaces tab's order.
  init(_ notes: [Note], spaces: [Space], order: [String: [String]]) {
    let bySpace = Dictionary(grouping: notes.filter { $0.spaceId != nil }) { $0.spaceId! }
    let known = spaces.filter { !$0.isOther }
    let gone = bySpace.keys.filter { id in !known.contains { $0.id == id } }.sorted()  // its Space was removed on the Mac
    shelves = (known.map { ($0.id, $0) } + gone.map { ($0, nil) }).map { (id: String, space: Space?) in
      let mine = bySpace[id] ?? []
      let title = { (p: String) in space?.projects?.first { $0.id == p }?.title ?? p }
      let places = JournalHome.places(mine, order: order[id] ?? [], title: title).map { p in
        Place(scope: p.map { .project(id, $0) } ?? .general(id), title: p.map(title) ?? "General", notes: mine.filter { $0.projectId == p })
      }
      return Shelf(id: id, space: space, title: space?.title ?? id, notes: mine, places: places)
    }
    let loose = notes.filter(JScope.unsorted.contains)
    unsorted = loose.isEmpty ? nil : Place(scope: .unsorted, title: "Unsorted", notes: loose)
  }
}

/// Insights in one quiet line: "5 weeks in a row · 50 notes this year on 21 days".
struct InsightsLine: View {
  let insights: JournalHome.Insights

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 5) {
      if insights.weeks > 0 { Image(systemName: "flame.fill").font(.caption).foregroundStyle(.orange).accessibilityHidden(true) }
      Text(line).fixedSize(horizontal: false, vertical: true)
    }
    .font(.footnote)
    .foregroundStyle(.secondary)
    .padding(.horizontal, 4)
  }

  private var line: AttributedString {
    var out = AttributedString()
    let add = { (n: Int, one: String, many: String) in
      var number = AttributedString("\(n)")
      number.font = .footnote.weight(.semibold)
      number.foregroundColor = .primary
      out += number + AttributedString(" " + (n == 1 ? one : many))
    }
    if insights.weeks > 0 { add(insights.weeks, "week", "weeks in a row"); out += AttributedString(" · ") }
    add(insights.notes, "note this year", "notes this year")
    if insights.days > 0 { out += AttributedString(" on "); add(insights.days, "day", "days") }
    return out
  }
}

/// Every journal at a glance: All, each Space with its mark (dimmed without notes), Unsorted. A tap opens it.
struct SpacesStrip: View {
  let index: JournalIndex

  var body: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(alignment: .top, spacing: 10) {
        item(.all, "All") { symbol("book.pages.fill", Theme.accent) }
        ForEach(index.shelves) { s in
          item(.space(s.id), s.title, empty: s.notes.isEmpty) {
            if let sp = s.space { SpaceMark(space: sp, size: 46) } else { symbol("folder.fill", .gray) }
          }
        }
        if index.unsorted != nil { item(.unsorted, "Unsorted") { symbol("tray.fill", .gray) } }
      }
      .padding(.horizontal, 14)
    }
    .scrollClipDisabled()
    .padding(.horizontal, -16)  // to the screen's edges: it scrolls sideways
    .dynamicTypeSize(...DynamicTypeSize.xxLarge)
  }

  private func symbol(_ name: String, _ color: Color) -> some View {
    RoundedRectangle(cornerRadius: 13.8, style: .continuous)
      .fill(color.opacity(0.18))
      .frame(width: 46, height: 46)
      .overlay { Image(systemName: name).font(.system(size: 19, weight: .semibold)).foregroundStyle(color) }
  }

  private func item(_ scope: JScope, _ title: String, empty: Bool = false, @ViewBuilder mark: () -> some View) -> some View {
    NavigationLink(value: scope) {
      VStack(spacing: 6) {
        mark().opacity(empty ? 0.4 : 1)
        // one line: a long word would break in the middle on two
        Text(title).font(.caption2.weight(.medium)).foregroundStyle(empty ? .secondary : .primary).lineLimit(1).truncationMode(.tail)
      }
      .frame(minWidth: 52, maxWidth: 84)
      .fixedSize(horizontal: true, vertical: false)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(empty ? "\(title), no notes" : title)
    .accessibilityIdentifier("journal-\(scope.key)")
  }
}

/// A Space with notes: its head in its colour, then its projects. The head opens all its notes; the chevron folds it.
struct ShelfCard: View {
  @Environment(AppModel.self) private var model
  let shelf: JournalIndex.Shelf
  let folded: Bool
  let fold: () -> Void

  var body: some View {
    let accent = shelf.space == nil ? .gray : model.accent(shelf.id)
    let projects = shelf.places.filter { $0.scope != .general(shelf.id) }.count
    VStack(spacing: 0) {
      HStack(spacing: 0) {
        NavigationLink(value: JScope.space(shelf.id)) {
          HStack(spacing: 12) {
            if let sp = shelf.space { SpaceMark(space: sp, size: 36) }
            VStack(alignment: .leading, spacing: 1) {
              Text(shelf.title).font(.headline).lineLimit(2)
              Text(projects == 0 ? noteCount(shelf.notes.count) : "\(noteCount(shelf.notes.count)) · \(plural(projects, "project"))")
                .font(.footnote)
                .foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
          }
          .contentShape(.rect)
        }
        .accessibilityIdentifier("shelf-\(shelf.id)")
        Button(action: fold) {
          Image(systemName: "chevron.down")
            .font(.footnote.weight(.bold))
            .foregroundStyle(accent)
            .rotationEffect(.degrees(folded ? -90 : 0))
            .frame(width: 44, height: 44)
            .contentShape(.rect)
        }
        .accessibilityLabel(folded ? "Show projects of \(shelf.title)" : "Hide projects of \(shelf.title)")
      }
      .buttonStyle(.plain)
      .padding(.leading, 14)
      .padding(.trailing, 4)
      .padding(.vertical, 10)
      .background(accent.opacity(0.17))
      if !folded { PlaceRows(places: shelf.places, accent: accent) }
    }
    .background(Color(.secondarySystemGroupedBackground))
    .clipShape(.rect(cornerRadius: 22))
  }
}

/// A Space's projects (or Unsorted): each its last photo (or what its notes are), its name, when and what the last note is, and how
/// many it has.
struct PlaceRows: View {
  let places: [JournalIndex.Place]
  let accent: Color

  var body: some View {
    ForEach(places) { p in
      if p.id != places.first?.id { Divider().padding(.leading, 66) }
      NavigationLink(value: p.scope) { row(p) }
        .buttonStyle(.plain)
        .accessibilityIdentifier("place-\(p.scope.key)")
    }
  }

  private func row(_ p: JournalIndex.Place) -> some View {
    HStack(spacing: 12) {
      cover(p)
        .frame(width: 40, height: 40)
        .clipShape(.rect(cornerRadius: 10))
        .accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 2) {
        Text(p.title).font(.callout.weight(.medium)).lineLimit(2)
        if let last = p.notes.first {
          TimelineView(.everyMinute) { ctx in
            Text("\(Theme.ago(last.date, now: ctx.date)) · \(last.headline)").font(.footnote).foregroundStyle(.secondary).lineLimit(1)
          }
        }
      }
      Spacer(minLength: 4)
      Text("\(p.notes.count)").font(.subheadline).foregroundStyle(.secondary).monospacedDigit().accessibilityLabel(noteCount(p.notes.count))
      Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.tertiary).accessibilityHidden(true)
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 9)
    .contentShape(.rect)
  }

  @ViewBuilder private func cover(_ p: JournalIndex.Place) -> some View {
    if let n = p.notes.first(where: { !$0.images.isEmpty }), let photo = n.images.first {
      NoteImage(noteId: n.id, name: photo.name).hairline(10)
    } else {
      Rectangle().fill(accent.opacity(0.16)).overlay {
        Image(systemName: p.scope == .unsorted ? "tray.fill" : p.notes.contains { !$0.voices.isEmpty } ? "waveform" : "text.alignleft")
          .font(.system(size: 15, weight: .semibold))
          .foregroundStyle(accent)
      }
    }
  }
}

extension View {
  /// A thin edge on a photo: a white page stands apart from a white card.
  func hairline(_ radius: CGFloat) -> some View {
    overlay { RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(.primary.opacity(0.14), lineWidth: 0.75) }
  }
}

/// The notes over the Spaces that wait for something: reminders that came (amber; the circle marks one done), or
/// notes written while the Mac was away. The first few, then "Show N more".
struct WaitingCard: View {
  @Environment(AppModel.self) private var model
  let title: String
  let icon: String
  let color: Color
  let notes: [Note]
  var reminders = false
  let open: (Note) -> Void
  @State private var all = false
  private let rows = 3

  var body: some View {
    let shown = all || notes.count <= rows + 1 ? notes : Array(notes.prefix(rows))
    VStack(alignment: .leading, spacing: 0) {
      Label(title, systemImage: icon)
        .font(.footnote.weight(.semibold))
        .foregroundStyle(color)
        .padding(.horizontal, 14)
        .padding(.top, 11)
        .padding(.bottom, 3)
        .accessibilityAddTraits(.isHeader)
      ForEach(shown) { n in
        if n.id != shown.first?.id { Divider().padding(.leading, reminders ? 48 : 14) }
        row(n)
      }
      if shown.count < notes.count {
        Divider().padding(.leading, 14)
        Button("Show \(notes.count - shown.count) more") { withAnimation(.snappy) { all = true } }
          .font(.subheadline.weight(.medium))
          .padding(.horizontal, 14)
          .padding(.vertical, 11)
      }
    }
    .padding(.bottom, 3)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(color.opacity(0.13))
    .background(Color(.secondarySystemGroupedBackground))
    .clipShape(.rect(cornerRadius: 22))
  }

  private func row(_ n: Note) -> some View {
    HStack(spacing: 0) {
      if reminders {
        Button { Task { _ = await model.journal.remind(n, at: nil, api: model.api) } } label: {
          Image(systemName: "circle").font(.title3).foregroundStyle(color).frame(width: 48, height: 48).contentShape(.rect)
        }
        .accessibilityLabel("Mark Done: \(n.headline)")
      }
      Button { open(n) } label: {
        VStack(alignment: .leading, spacing: 2) {
          Text(n.headline).font(.callout.weight(.semibold)).lineLimit(1)
          HStack(spacing: 6) {
            if reminders, let at = n.remindAt { Text(whenLabel(at)).foregroundStyle(color) }
            PlaceName(note: n)
          }
          .font(.caption)
          .lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.leading, reminders ? 0 : 14)
        .padding(.trailing, 14)
        .padding(.vertical, 8)
        .contentShape(.rect)
      }
      .modifier(NoteMenuPress(note: n, waiting: !reminders, open: { open(n) }))
    }
    .buttonStyle(.plain)
  }
}

/// Where a note is: its project in its Space's colour, or the Space for General.
struct PlaceName: View {
  @Environment(AppModel.self) private var model
  let note: Note
  /// In one Space's notes the project alone, "General" too.
  var inSpace = false

  var body: some View {
    if note.placing == true {
      Text("Placing…").foregroundStyle(.secondary)
    } else if let sp = model.space(note.spaceId) {
      let accent = model.accent(sp.id)
      HStack(spacing: 5) {
        Circle().fill(accent).frame(width: 6, height: 6)
        Text(note.projectId == nil ? (inSpace ? "General" : sp.title) : model.projectTitle(sp, note.projectId)).foregroundStyle(accent).fontWeight(.medium)
      }
    } else if note.spaceId == nil {
      Label("Unsorted", systemImage: "tray").labelStyle(TightLabel()).foregroundStyle(.secondary)
    }
  }
}

/// The round + that starts a note, over the end of a list (which keeps room for it: `NewNoteButton.room`).
struct NewNoteButton: View {
  static let room: CGFloat = 92
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      Image(systemName: "plus").font(.title2.weight(.semibold)).frame(width: 42, height: 46)
    }
    .buttonStyle(.glassProminent)
    .buttonBorderShape(.circle)
    .padding(.trailing, 18)
    .padding(.bottom, 12)
    .accessibilityLabel("New Note")
  }
}
