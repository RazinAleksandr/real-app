// A recording in a note (web Journal.jsx RecordingCard): the player, what the Mac is doing with it (Stop, Transcribe),
// its transcript (each passage plays from its time), Add Transcript to Note, and the offer to split its ideas.
import RealKit
import SwiftUI

func recordingRange(_ start: Double, _ end: Double) -> String {
  [start, end].map { Duration.seconds($0.rounded(.down)).formatted(.time(pattern: .minuteSecond)) }.joined(separator: "–")
}

func recordingProgress(_ voice: Note.Voice?) -> String {
  if voice?.status == "queued" { return "Waiting to transcribe…" }
  if voice?.status == "publishing" { return "Making the notes…" }
  if voice?.stage == "placing" { return "Choosing the project…" }
  if voice?.stage == "matching" { return "Matching files…" }
  if voice?.passages != nil { return "Finding the ideas…" }
  return voice?.provider.map { "Transcribing · " + $0 } ?? "Transcribing…"
}

private let working = ["queued", "processing", "publishing"]

/// Several ideas in one recording, not split or kept as one yet.
func splitOffer(_ file: Note.Attachment) -> Bool {
  guard let v = file.voice, v.status == "ready", v.kept != true, let e = v.entries else { return false }
  return e.count > 1 && e.contains { $0.saved != true }
}

struct RecordingCard: View {
  @Environment(AppModel.self) private var model
  let note: Note
  let file: Note.Attachment
  var start: Double?
  /// Add Transcript to Note: the words go into the note's text.
  let addText: (String) -> Void
  let remove: () -> Void
  let openNote: (Note) -> Void
  @State private var error: String?
  @State private var busy = false

  var body: some View {
    let v = file.voice
    let passages = v?.passages ?? []
    VStack(alignment: .leading, spacing: 10) {
      HStack {
        VoiceTile(noteId: note.id, name: file.name, start: start)
        RemoveButton(action: remove)
      }
      if let v, working.contains(v.status) {
        HStack(spacing: 8) {
          ProgressView().controlSize(.small)
          Text(recordingProgress(v)).font(.footnote).foregroundStyle(.secondary)
          Spacer()
          Button("Stop") { run { await model.journal.stopTranscribing(note, file, api: model.api) } }
            .font(.footnote.weight(.semibold))
        }
      } else if file.excerpt != true && (v == nil || v?.status == "stopped" || v?.status == "error") {
        HStack(spacing: 8) {
          Text(v?.status == "error" ? (v?.error ?? "The recording could not be transcribed.") : v?.status == "stopped" ? "Transcription stopped." : "Not transcribed.")
            .font(.footnote).foregroundStyle(.secondary)
          Spacer()
          Button(v?.status == "error" ? "Try Again" : "Transcribe") { run { await model.journal.transcribe(note, file, api: model.api) } }
            .font(.footnote.weight(.semibold))
        }
      }
      if !passages.isEmpty {
        DisclosureGroup("Transcript") {
          VStack(alignment: .leading, spacing: 6) {
            ForEach(Array(passages.enumerated()), id: \.offset) { _, p in
              Button {
                Task { await play(from: p.start) }
              } label: {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                  Text(Duration.seconds(p.start.rounded(.down)).formatted(.time(pattern: .minuteSecond)))
                    .font(.caption.monospacedDigit()).foregroundStyle(.tint)
                  Text(p.text).font(.subheadline).foregroundStyle(.primary).multilineTextAlignment(.leading)
                }
              }
              .buttonStyle(.plain)
            }
            Button("Add Transcript to Note", systemImage: "text.badge.plus") {
              addText(passages.map { $0.text.trimmingCharacters(in: .whitespaces) }.joined(separator: " "))
            }
            .font(.footnote.weight(.semibold))
            .padding(.top, 4)
          }
          .padding(.top, 6)
        }
        .font(.footnote.weight(.semibold))
      }
      if splitOffer(file) {
        SplitOffer(note: note, file: file, busy: $busy, error: $error, play: { s in Task { await play(from: s) } }, openNote: openNote)
      }
      if let error { Text(error).font(.footnote).foregroundStyle(.red) }
    }
    .disabled(busy)
  }

  private func play(from s: Double) async {
    guard let data = await NoteFiles.shared.data(note.id, file.name, api: model.api) else { return }
    VoicePlayer.shared.play("\(note.id)/\(file.name)", data: data, from: s)
  }

  private func run(_ job: @escaping () async -> String?) {
    Task {
      busy = true
      defer { busy = false }
      error = await job()
    }
  }
}

/// Several ideas in one recording: their headlines (editable), a check each, their times. Split makes a note of each
/// (the first goes in this note when it was empty); Keep One Note leaves it whole.
private struct SplitOffer: View {
  @Environment(AppModel.self) private var model
  let note: Note
  let file: Note.Attachment
  @Binding var busy: Bool
  @Binding var error: String?
  let play: (Double) -> Void
  let openNote: (Note) -> Void
  @State private var rows: [Row] = []

  struct Row: Identifiable, Hashable {
    let id: String
    var title: String
    var on: Bool
  }

  var body: some View {
    let entries = file.voice?.entries ?? []
    let passages = file.voice?.passages ?? []
    let chosen = rows.filter { r in r.on && entries.first { $0.id == r.id }?.saved != true }
    VStack(alignment: .leading, spacing: 10) {
      Text("\(entries.count) ideas in this recording").font(.subheadline.weight(.semibold))
      ForEach($rows) { $r in
        if let e = entries.first(where: { $0.id == r.id }) {
          HStack(spacing: 10) {
            Toggle("Make a note of this idea", isOn: $r.on)
              .toggleStyle(CheckToggle())
              .disabled(e.saved == true)
            TextField("Headline", text: $r.title)
              .font(.subheadline)
              .disabled(e.saved == true)
            if e.id == note.id { Text("this note").font(.caption).foregroundStyle(.secondary) }
            if e.saved == true, e.id != note.id, let n = model.journal.note(e.id) {
              Button("Open") { openNote(n) }.font(.caption.weight(.semibold))
            }
            if passages.indices.contains(e.first), passages.indices.contains(e.last) {
              Button(recordingRange(passages[e.first].start, passages[e.last].end)) { play(passages[e.first].start) }
                .font(.caption.monospacedDigit())
                .accessibilityLabel("Play this idea")
            }
          }
        }
      }
      HStack(spacing: 10) {
        Button(chosen.count == 1 ? "Split into 1 Note" : "Split into \(chosen.count) Notes") { split(chosen, entries) }
          .buttonStyle(.borderedProminent)
          .disabled(busy || chosen.isEmpty)
        Button("Keep One Note") {
          Task {
            busy = true
            defer { busy = false }
            error = await model.journal.keepOne(note, file, api: model.api)
          }
        }
        .buttonStyle(.bordered)
        .disabled(busy)
      }
      .controlSize(.small)
    }
    .padding(12)
    .background(Color(.tertiarySystemGroupedBackground), in: .rect(cornerRadius: 12))
    .onAppear {
      rows = entries.map { Row(id: $0.id, title: $0.title, on: $0.saved != true) }
    }
  }

  private func split(_ chosen: [Row], _ entries: [Note.VoiceEntry]) {
    let ideas = entries.compactMap { e -> Note.VoiceEntry? in
      guard let r = chosen.first(where: { $0.id == e.id }) else { return nil }
      var idea = e
      let t = r.title.trimmingCharacters(in: .whitespacesAndNewlines)
      if !t.isEmpty { idea.title = t }
      return idea
    }
    Task {
      busy = true
      defer { busy = false }
      error = await model.journal.split(note, file, ideas, api: model.api)
    }
  }
}

/// A round check, as Reminders marks one.
private struct CheckToggle: ToggleStyle {
  func makeBody(configuration: Configuration) -> some View {
    Button {
      configuration.isOn.toggle()
    } label: {
      Image(systemName: configuration.isOn ? "checkmark.circle.fill" : "circle")
        .font(.title3)
        .foregroundStyle(configuration.isOn ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
    }
    .buttonStyle(.plain)
    .accessibilityLabel(Text("Make a note of this idea"))
    .accessibilityIdentifier("Make a note of this idea")
    .accessibilityValue(configuration.isOn ? "1" : "0")
    .accessibilityAddTraits(.isToggle)
  }
}

/// The × that takes an attachment off a note.
struct RemoveButton: View {
  let action: () -> Void

  var body: some View {
    Button(action: { withAnimation(.snappy) { action() } }) {
      Image(systemName: "xmark.circle.fill")
        .font(.title3)
        .symbolRenderingMode(.palette)
        .foregroundStyle(.white, .black.opacity(0.55))
    }
    .buttonStyle(.plain)
    .accessibilityLabel("Remove")
  }
}
