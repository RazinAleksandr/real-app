import RealKit
import SwiftUI

/// One note as a card: its photos, title, words, quote and recordings; then where it is, its reminder and when it was
/// written. A tap opens it; "…" and a long press have its menu. `waiting`: written while the Mac was away.
struct NoteCard: View {
  @Environment(AppModel.self) private var model
  let note: Note
  /// Which notes the list holds: a card says its place when they come from more than one.
  let scope: JScope
  var waiting = false
  let open: () -> Void
  @State private var confirmDelete = false

  var body: some View {
    let words = (note.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let titled = note.title?.isEmpty == false
    VStack(alignment: .leading, spacing: 10) {
      Button(action: open) {
        VStack(alignment: .leading, spacing: 10) {
          if !note.images.isEmpty { PhotoMosaic(noteId: note.id, images: note.images) }
          if titled { Text(note.title ?? "").font(.headline) }
          if !words.isEmpty { Text(bulleted(words)).font(.subheadline).foregroundStyle(titled ? .secondary : .primary).lineLimit(6) }
          if let q = note.source?.quote, !q.isEmpty {
            Text(q)
              .font(.subheadline)
              .foregroundStyle(.secondary)
              .lineLimit(3)
              .padding(.leading, 10)
              .overlay(alignment: .leading) { Capsule().fill(.tertiary).frame(width: 2.5) }
              .accessibilityLabel("Quote: \(q)")
          }
          if !titled && words.isEmpty && note.source == nil && note.images.isEmpty { Text(note.headline).font(.headline) }
        }
        .multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      ForEach(note.voices, id: \.name) { v in VoiceTile(noteId: note.id, name: v.name) }
      foot
    }
    .padding(.horizontal, 14)
    .padding(.top, 14)
    .padding(.bottom, 8)
    .background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 22))
    .overlay { if waiting { RoundedRectangle(cornerRadius: 22).strokeBorder(Theme.accent.opacity(0.4), style: StrokeStyle(lineWidth: 1, dash: [5, 4])) } }
    .contentShape(.rect(cornerRadius: 22))
    .onTapGesture(perform: open)
    .contextMenu { NoteMenu(note: note, waiting: waiting, open: open) { confirmDelete = true } }
    .modifier(DeleteNote(note: note, asking: $confirmDelete))
  }

  private var foot: some View {
    let now = Date.now
    let ideas = note.voices.compactMap(\.voice).filter { $0.kept != true && ($0.entries?.count ?? 0) > 1 }.first?.entries?.count
    let files = (note.attachments ?? []).filter { $0.kind == "file" }.count
    return HStack(spacing: 8) {
      if waiting { Label(AIConsent.shared.allowed ? "Waiting for your Mac" : "Not sent: sending is off", systemImage: "icloud.and.arrow.up").foregroundStyle(.tint) }
      switch scope {
      case .all: PlaceName(note: note)
      case .space: PlaceName(note: note, inSpace: true)
      default: if note.placing == true { PlaceName(note: note) }
      }
      if model.journalActions, let at = note.remindAt { Label(whenLabel(at, now: now), systemImage: "clock").foregroundStyle(note.isDue(now) ? AnyShapeStyle(Theme.needs) : AnyShapeStyle(.secondary)) }
      if let ideas { Label("\(ideas) ideas", systemImage: "waveform").foregroundStyle(.tint) }
      if files > 0 { Label("\(files)", systemImage: "paperclip").accessibilityLabel(plural(files, "file")) }
      Spacer(minLength: 0)
      Text(note.date.formatted(.dateTime.month(.abbreviated).day().hour().minute())).layoutPriority(1)
      Menu {
        NoteMenu(note: note, waiting: waiting, open: open) { confirmDelete = true }
      } label: {
        Image(systemName: "ellipsis").font(.subheadline.weight(.semibold)).frame(width: 34, height: 34).contentShape(.rect)
      }
      .padding(.trailing, -8)
      .accessibilityLabel("More")
    }
    .labelStyle(TightLabel())
    .font(.caption)
    .foregroundStyle(.secondary)
    .lineLimit(1)
  }
}

/// A note's menu: Open, Add to Chat, Remind Me (a due one: Mark Done, Later), Copy, Move, Place, Delete. A note that
/// waits for the Mac can be opened and deleted.
struct NoteMenu: View {
  @Environment(AppModel.self) private var model
  let note: Note
  var waiting = false
  let open: () -> Void
  let delete: () -> Void

  var body: some View {
    Button("Open", systemImage: "doc.text", action: open)
    if !waiting {
      if model.journalActions {
        Button("Add to Chat…", systemImage: "text.bubble") { model.addingToChat = note }
        if note.isDue() {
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
    }
    Divider()
    Button("Delete…", systemImage: "trash", role: .destructive, action: delete)
  }

  private func remind(_ at: Double?) {
    Task { _ = await model.journal.remind(note, at: at, api: model.api) }
  }
}

/// The note's menu on a long press of a row.
struct NoteMenuPress: ViewModifier {
  let note: Note
  var waiting = false
  let open: () -> Void
  @State private var confirmDelete = false

  func body(content: Content) -> some View {
    content
      .contextMenu { NoteMenu(note: note, waiting: waiting, open: open) { confirmDelete = true } }
      .modifier(DeleteNote(note: note, asking: $confirmDelete))
  }
}

private struct DeleteNote: ViewModifier {
  @Environment(AppModel.self) private var model
  let note: Note
  @Binding var asking: Bool

  func body(content: Content) -> some View {
    content.confirmationDialog("Delete this note?", isPresented: $asking, titleVisibility: .visible) {
      Button("Delete", role: .destructive) { Task { await model.journal.delete(note, api: model.api) } }
    } message: {
      let n = note.attachments?.count ?? 0
      Text(n > 0 ? "The note and its \(plural(n, "attachment")) will be gone from every device." : "The note will be gone from every device.")
    }
  }
}

/// Up to four photos: one wide, two side by side, or a large one with the rest beside it, "+N" on the last.
struct PhotoMosaic: View {
  let noteId: String
  let images: [Note.Attachment]

  var body: some View {
    let photo = { (i: Int) in NoteImage(noteId: noteId, name: images[i].name) }
    HStack(spacing: 3) {
      photo(0)
      if images.count == 2 { photo(1) }
      if images.count > 2 {
        VStack(spacing: 3) {
          photo(1)
          if images.count == 3 {
            photo(2)
          } else {
            HStack(spacing: 3) {
              photo(2)
              photo(3).overlay {
                if images.count > 4 {
                  Rectangle().fill(.black.opacity(0.45))
                  Text("+\(images.count - 4)").font(.headline).foregroundStyle(.white)
                }
              }
            }
          }
        }
      }
    }
    .frame(height: images.count == 2 ? 160 : 190)
    .clipShape(.rect(cornerRadius: 14))
    .hairline(14)
    .accessibilityElement()
    .accessibilityLabel(plural(images.count, "photo"))
  }
}

extension Note {
  /// Its title, else its first line, else what it carries.
  var headline: String {
    if let t = title, !t.isEmpty { return t }
    if let first = (text ?? "").split(separator: "\n").map({ $0.trimmingCharacters(in: .whitespaces) }).first(where: { !$0.isEmpty }) { return first }
    if let q = source?.quote, !q.isEmpty { return "“\(q)”" }
    if !voices.isEmpty { return "Voice recording" }
    return images.isEmpty ? "New Note" : "Photo"
  }

  /// Every word of a search is in its title, words, quotes, what its recordings said or its files' names.
  func matches(_ query: String) -> Bool {
    let transcript = voices.flatMap { $0.voice?.passages ?? [] }.map(\.text)
    let hay = ([title, topic, text, source?.quote, recording?.quote].compactMap { $0 } + transcript + (attachments ?? []).map(\.name)).joined(separator: " ").lowercased()
    return query.lowercased().split(separator: " ").allSatisfy { hay.contains($0) }
  }
}

/// An icon and a short text close together, for a card's foot.
struct TightLabel: LabelStyle {
  func makeBody(configuration: Configuration) -> some View {
    HStack(spacing: 3) {
      configuration.icon
      configuration.title
    }
  }
}
