// A recording's transcript, editable topic proposals and selected attachments.
import RealKit
import SwiftUI

func recordingRange(_ start: Double, _ end: Double) -> String {
  [start, end].map { Duration.seconds($0.rounded(.down)).formatted(.time(pattern: .minuteSecond)) }.joined(separator: "–")
}

func recordingProgress(_ voice: Note.Voice?) -> String {
  if voice?.status == "queued" { return "Waiting to transcribe…" }
  if voice?.status == "publishing" { return "Saving entries…" }
  if voice?.stage == "placing" { return "Choosing project…" }
  if voice?.stage == "matching" { return "Matching files…" }
  if voice?.passages != nil { return "Finding topics…" }
  return voice?.provider.map { "Transcribing · " + $0 } ?? "Transcribing…"
}

struct RecordingTopics: View {
  @Environment(\.dismiss) private var dismiss
  @Environment(AppModel.self) private var model
  let note: Note
  let file: Note.Attachment
  @State private var review = false
  @State private var error: String?
  @State private var busy = false

  var body: some View {
    let drafts = (file.voice?.entries ?? []).filter { $0.saved != true }
    if let passages = file.voice?.passages {
      DisclosureGroup("Transcript") { Text(passages.map(\.text).joined(separator: " ")).textSelection(.enabled) }
    }
    switch file.voice?.status {
    case "ready":
      if drafts.isEmpty { Text("Topic entries saved").foregroundStyle(.secondary) }
      else {
        Button(drafts.count == 1 ? "Review 1 topic" : "Split into \(drafts.count) topics") { review = true }
          .sheet(isPresented: $review) { RecordingReview(note: note, file: file, drafts: drafts) }
      }
    case "processing", "queued", "publishing":
      ProgressView(recordingProgress(file.voice))
      if file.voice?.automatic == true {
        Button {
          Task {
            guard let api = model.api else { error = "Connect to the Mac to cancel idea creation."; return }
            busy = true
            defer { busy = false }
            do { try await api.cancelDictation(note.id); dismiss() }
            catch { self.error = error.localizedDescription }
          }
        } label: { Image(systemName: "stop.fill") }
        .accessibilityLabel("Cancel idea creation").disabled(busy)
      }
    default:
      if let message = file.voice?.error { Text(message).foregroundStyle(.secondary) }
      Button(file.voice == nil ? "Transcribe recording" : "Retry processing") {
        Task {
          guard let api = model.api else { error = "Connect to the Mac to process the recording."; return }
          busy = true
          defer { busy = false }
          do { model.journal.apply(note: try await api.voiceTopics(note.id, name: file.name), deletedId: nil); error = nil }
          catch { self.error = error.localizedDescription }
        }
      }.disabled(busy)
    }
    if let error { Text(error).foregroundStyle(.red) }
  }
}

private struct RecordingReview: View {
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  let note: Note
  let file: Note.Attachment
  @State var drafts: [Note.VoiceEntry]
  @State private var omitted = Set<String>()
  @State private var saving = false
  @State private var error: String?

  var body: some View {
    let selected = drafts.filter { !omitted.contains($0.id) }
    NavigationStack {
      Form {
        ForEach($drafts) { $d in
          Section {
            if let passages = file.voice?.passages, passages.indices.contains(d.first), passages.indices.contains(d.last), d.first <= d.last {
              Toggle(recordingRange(passages[d.first].start, passages[d.last].end), isOn: Binding(
                get: { !omitted.contains(d.id) }, set: { keep in if keep { omitted.remove(d.id) } else { omitted.insert(d.id) } }))
              Text(passages[d.first...d.last].map(\.text).joined(separator: " ")).foregroundStyle(.secondary)
            }
            TextField("Headline", text: $d.title, axis: .vertical)
            TextField("Topic", text: $d.topic)
            TextField("Entry text", text: $d.text, axis: .vertical)
            ForEach((note.attachments ?? []).filter { $0.kind != "audio" }, id: \.name) { f in
              Toggle(f.name, isOn: Binding(get: { d.files.contains(f.name) }, set: { keep in
                d.files.removeAll { $0 == f.name }
                if keep { d.files.append(f.name) }
              }))
            }
            if let files = d.projectFiles, !files.isEmpty {
              Text("Suggested project files").font(.subheadline)
              ForEach(files, id: \.self) { name in
                Toggle(name, isOn: Binding(get: { d.selectedProjectFiles?.contains(name) == true }, set: { keep in
                  var names = (d.selectedProjectFiles ?? []).filter { $0 != name }
                  if keep { names.append(name) }
                  d.selectedProjectFiles = names
                }))
              }
            }
          }
        }
        if let error { Text(error).foregroundStyle(.red) }
      }
      .disabled(saving)
      .navigationTitle("Review topics")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button(selected.count == 1 ? "Save 1 entry" : "Save \(selected.count) entries") {
            Task {
              if model.journal.demo {
                Fixtures.saveVoiceTopics(selected, file: file, note: note, store: model.journal)
                dismiss()
                return
              }
              guard let api = model.api else { error = "Reconnect to the Mac to save these entries."; return }
              saving = true
              defer { saving = false }
              do {
                model.journal.apply(note: try await api.voiceTopics(note.id, name: file.name, entries: selected), deletedId: nil)
                dismiss()
              } catch { self.error = error.localizedDescription }
            }
          }.disabled(saving || selected.isEmpty || selected.contains { [$0.title, $0.topic, $0.text].contains { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty } })
        }
      }
    }
  }
}
