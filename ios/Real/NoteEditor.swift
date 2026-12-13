import AVFoundation
import PhotosUI
import RealKit
import SwiftUI
import UniformTypeIdentifiers

/// The note sheet (web Journal.jsx NoteSheet): title, words, photos, a voice memo, and where the note goes.
struct NoteEditor: View {
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  let compose: Compose

  @State private var title = ""
  @State private var text = ""
  @State private var place: NotePlace = .auto
  @State private var added: [NewFile] = []
  @State private var removed: Set<String> = []
  @State private var savedRecordingId: String?
  @State private var choosingFiles = false
  @State private var originalRecording: Compose?
  @State private var picked: [PhotosPickerItem] = []
  @State private var recorder = VoiceRecorder()
  @State private var saving = false
  @State private var error: String?
  @State private var action: EntryAction?
  @State private var due: Double?
  private enum EntryAction: String, Identifiable {
    case work, conversation, source, reminder
    var id: String { rawValue }
  }
  @State private var confirmDelete = false
  @FocusState private var focus: Field?

  private enum Field { case title, text }

  private var note: Note? { (savedRecordingId ?? compose.note?.id).flatMap { model.journal.note($0) } ?? compose.note }
  private var isNew: Bool { note == nil }

  var body: some View {
    NavigationStack {
      editorContent
      .scrollDismissesKeyboard(.interactively)
      .safeAreaInset(edge: .bottom, spacing: 0) { bar }
      .navigationTitle(heading)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel", systemImage: "xmark") {
            recorder.discard()
            dismiss()
          }
        }
        if !isNew {
          ToolbarItem(placement: .primaryAction) {
            Menu("More", systemImage: "ellipsis") {
              Button("Copy Text", systemImage: "doc.on.doc") {
                UIPasteboard.general.string = [title, text].filter { !$0.isEmpty }.joined(separator: "\n\n")
              }
              if model.journalActions { Button("Set Reminder…", systemImage: "bell") { action = .reminder } }
              Button("Delete…", systemImage: "trash", role: .destructive) { confirmDelete = true }
            }
          }
        }
        ToolbarItem(placement: .confirmationAction) {
          Button("Done", systemImage: "checkmark") { Task { await save() } }
            .buttonStyle(.glassProminent)
            .disabled(saving)
        }
      }
      .alert("Couldn’t save the note", isPresented: .constant(error != nil)) {
        Button("OK") { error = nil }
      } message: {
        Text(error ?? "")
      }
      .alert("Microphone access is off", isPresented: $recorder.micOff) {
        Button("Open Settings") { UIApplication.shared.open(URL(string: UIApplication.openSettingsURLString)!) }
        Button("Cancel", role: .cancel) {}
      } message: {
        Text("Allow the microphone in Settings → Real to record voice memos. You can still write the note and add photos.")
      }
      .confirmationDialog("Delete this note?", isPresented: $confirmDelete, titleVisibility: .visible) {
        Button("Delete", role: .destructive) {
          if let note { Task { await model.journal.delete(note, api: model.api) } }
          dismiss()
        }
      } message: {
        Text("It will be gone from every device.")
      }
    }
    .onAppear {
      if let n = compose.note {
        title = n.title ?? ""
        text = n.text ?? ""
        place = NotePlace(spaceId: n.spaceId, projectId: n.projectId)
      } else {
        place = compose.place
        focus = .text
      }
    }
    .sheet(item: $originalRecording) { NoteEditor(compose: $0) }
    .fileImporter(isPresented: $choosingFiles, allowedContentTypes: [.item], allowsMultipleSelection: true, onCompletion: importFiles)
    .sheet(item: $action) { selected in
      if let note {
        switch selected {
        case .reminder: JournalReminderSheet(source: nil, note: note)
        case .work: EmptyView()
        case .conversation, .source: JournalTurnSheet(note: note, original: selected == .source) { id in
          action = nil
          dismiss()
          model.tab = .spaces
          model.opening = id
        }
        }
      }
    }
    .task(id: action) {
      if let note, action == nil { due = await JournalReminders.scheduled(note.id) }
    }
    .onChange(of: picked) { _, items in Task { await addPhotos(items) } }
    // Deleted on another device while open.
    .onChange(of: model.journal.notes.map(\.id)) { old, ids in
      if let id = compose.note?.id, old.contains(id), !ids.contains(id), model.journal.note(id) == nil { dismiss() }
    }
    .interactiveDismissDisabled(!title.isEmpty || !text.isEmpty || !added.isEmpty)
  }

  private var editorContent: some View {
      // The words first, the photos and voice memos at the foot of the page (over the bar that adds them), however
      // short the note: as an e-mail's attachments, not in the middle of what is being written.
      GeometryReader { page in
        ScrollViewReader { scroll in
          ScrollView {
            VStack(alignment: .leading, spacing: 14) {
              TextField("Title", text: $title, axis: .vertical)
                .font(.title2.weight(.bold))
                .focused($focus, equals: .title)
              TextField("Start writing…", text: $text, axis: .vertical)
                .font(.body)
                .lineSpacing(3)
                .focused($focus, equals: .text)
                .frame(minHeight: 120, alignment: .top)
              Spacer(minLength: 0)
              VStack(alignment: .leading, spacing: 14) { attachments }.id("attachments")
              if let note {
                if note.suggestedFiles?.paths.isEmpty == false { Text("Suggested project files").font(.headline) }
                ForEach(note.suggestedFiles?.paths ?? [], id: \.self) { path in
                  Button("Attach " + path) {
                    Task {
                      guard let api = model.api else { error = "Connect to the Mac to attach this file."; return }
                      do { model.journal.apply(note: try await api.attachSuggested(note.id, path: path), deletedId: nil) }
                      catch { self.error = error.localizedDescription }
                    }
                  }
                }
                if let topic = note.topic, note.recording == nil { Text(topic).font(.subheadline.weight(.semibold)) }
                if let recording = note.recording {
                  Text(note.topic ?? "").font(.subheadline.weight(.semibold))
                  Text(recording.quote).foregroundStyle(.secondary)
                  if let original = model.journal.note(recording.noteId) {
                    Button("Original recording · " + recordingRange(recording.start, recording.end)) { originalRecording = Compose(note: original, recording: recording) }
                  }
                }
                if let source = note.source {
                  Button(source.role == "user" ? "Original message · You" : "Original message · Assistant") { action = .source }
                }
                if let due {
                  Button { action = .reminder } label: { Label(Date(timeIntervalSince1970: due / 1000).formatted() + " · iPhone", systemImage: "bell") }
                }
                Button(note.work == nil ? "Work on this" : "Open conversation") {
                  Task { await save(then: note.work == nil ? .work : .conversation) }
                }
                .buttonStyle(.glassProminent)
                .disabled(saving)
              }
            }
            .padding(.horizontal, 22)
            .padding(.top, 8)
            .padding(.bottom, 16)
            .frame(minHeight: page.size.height, alignment: .top)
          }
          // a new photo or memo comes into view where it lands
          .onChange(of: added.count) { old, new in
            if new > old { withAnimation(.snappy) { scroll.scrollTo("attachments", anchor: .bottom) } }
          }
        }
      }
  }

  private func importFiles(_ result: Result<[URL], Error>) {
      do {
        for url in try result.get() {
          let scoped = url.startAccessingSecurityScopedResource()
          defer { if scoped { url.stopAccessingSecurityScopedResource() } }
          let info = try url.resourceValues(forKeys: [.fileSizeKey, .contentTypeKey, .isRegularFileKey])
          guard info.isRegularFile == true, (info.fileSize ?? 0) <= 30 * 1024 * 1024 else {
            error = "Choose a file up to 30 MB."
            continue
          }
          added.append(NewFile(name: url.lastPathComponent, data: try Data(contentsOf: url), mime: info.contentType?.preferredMIMEType ?? "application/octet-stream"))
        }
      } catch let e as CocoaError where e.code == .userCancelled { }
      catch { self.error = error.localizedDescription }
  }

  private var heading: String {
    let d = note?.date ?? .now
    return Calendar.current.isDateInToday(d) ? "Today, \(d.formatted(date: .omitted, time: .shortened))" : d.formatted(date: .abbreviated, time: .shortened)
  }

  // MARK: attachments

  @ViewBuilder private var attachments: some View {
    let images = (note?.images ?? []).filter { !removed.contains($0.name) }
    let voices = (note?.voices ?? []).filter { !removed.contains($0.name) }
    let newImages = added.filter { $0.kind == "image" }
    let newVoices = added.filter { $0.kind == "audio" }
    if !images.isEmpty || !newImages.isEmpty {
      ScrollView(.horizontal, showsIndicators: false) {
        HStack(spacing: 8) {
          ForEach(images, id: \.name) { a in
            thumb(AnyView(NoteImage(noteId: note?.id ?? "", name: a.name))) { removed.insert(a.name) }
          }
          ForEach(newImages) { f in
            thumb(AnyView(Image(uiImage: UIImage(data: f.data) ?? UIImage()).resizable().scaledToFill())) {
              added.removeAll { $0.id == f.id }
            }
          }
        }
      }
    }
    ForEach(voices, id: \.name) { a in
      HStack {
        VoiceTile(noteId: note?.id ?? "", name: a.name, start: compose.recording?.name == a.name ? compose.recording?.start : nil)
        removeButton { removed.insert(a.name) }
      }
      if let note, a.excerpt != true { RecordingTopics(note: note, file: a) }
    }
    ForEach((note?.attachments ?? []).filter { $0.kind == "file" && !removed.contains($0.name) }, id: \.name) { file in
      HStack { Label(file.name, systemImage: "doc"); Spacer(); removeButton { removed.insert(file.name) } }
    }
    ForEach(added.filter { $0.kind == "file" }) { file in
      HStack { Label(file.name, systemImage: "doc"); Spacer(); removeButton { added.removeAll { $0.id == file.id } } }
    }
    if recorder.isRecording || !newVoices.isEmpty {
      Text("Your signed-in Codex account transcribes recordings through Codex Voice or an audio-capable model. Real can also use a configured OpenAI transcription API. Whisper is the local fallback.").font(.footnote).foregroundStyle(.secondary)
    }
    ForEach(newVoices) { f in
      HStack {
        VoiceTile(noteId: "", name: f.name, local: f.data)
        removeButton { added.removeAll { $0.id == f.id } }
      }
    }
  }

  private func thumb(_ content: AnyView, remove: @escaping () -> Void) -> some View {
    content
      .frame(width: 96, height: 96)
      .clipShape(.rect(cornerRadius: 14))
      .overlay(alignment: .topTrailing) {
        removeButton(remove).padding(4)
      }
  }

  private func removeButton(_ action: @escaping () -> Void) -> some View {
    Button(action: { withAnimation(.snappy) { action() } }) {
      Image(systemName: "xmark.circle.fill")
        .font(.title3)
        .symbolRenderingMode(.palette)
        .foregroundStyle(.white, .black.opacity(0.55))
    }
    .buttonStyle(.plain)
    .accessibilityLabel("Remove")
  }

  // MARK: the bar: photo, voice, place

  private var bar: some View {
    GlassEffectContainer(spacing: 10) {
      HStack(spacing: 10) {
        if recorder.isRecording {
          HStack(spacing: 10) {
            Circle().fill(.red).frame(width: 10, height: 10).symbolEffect(.pulse)
            Text(Duration.seconds(recorder.elapsed).formatted(.time(pattern: .minuteSecond)))
              .font(.body.monospacedDigit().weight(.medium))
            Spacer()
            Button("Discard") { recorder.discard() }
              .foregroundStyle(.secondary)
            Button("Save") { Task { await save() } }.disabled(saving)
              .fontWeight(.semibold)
          }
          .padding(.horizontal, 16)
          .frame(height: 48)
          .glassEffect(.regular, in: .capsule)
        } else {
          Button { choosingFiles = true } label: { Image(systemName: "paperclip").frame(width: 36, height: 48) }
            .accessibilityLabel("Add files")
          PhotosPicker(selection: $picked, maxSelectionCount: 10, matching: .images) {
            Image(systemName: "photo.on.rectangle.angled").font(.title3).frame(width: 48, height: 48)
          }
          .glassEffect(.regular.interactive(), in: .circle)
          .accessibilityLabel("Add Photos")
          Button {
            Task { await recorder.start() }
          } label: {
            Image(systemName: "mic.fill").font(.title3).frame(width: 48, height: 48)
          }
          .glassEffect(.regular.interactive(), in: .circle)
          .accessibilityLabel("Record a Voice Memo")
          Spacer(minLength: 4)
          PlaceMenu(place: $place, lockedSpace: compose.lockedSpace)
        }
      }
      .padding(.horizontal, 16)
      .padding(.vertical, 10)
    }
  }

  private func keepRecording() {
    if let f = recorder.stop() { withAnimation(.snappy) { added.append(f) } }
  }

  private func addPhotos(_ items: [PhotosPickerItem]) async {
    guard !items.isEmpty else { return }
    let stamp = Date.now.formatted(.iso8601.year().month().day().time(includingFractionalSeconds: false).dateTimeSeparator(.standard))
      .replacingOccurrences(of: ":", with: "-")
    for (i, item) in items.enumerated() {
      guard let data = try? await item.loadTransferable(type: Data.self), let image = UIImage(data: data),
        let jpeg = image.jpegData(compressionQuality: 0.85)
      else { continue }
      withAnimation(.snappy) { added.append(NewFile(name: "photo-\(stamp)-\(i + 1).jpg", data: jpeg, mime: "image/jpeg")) }
    }
    picked = []
  }

  // MARK: saving

  private func save(then next: EntryAction? = nil) async {
    guard !saving else { return }
    let recorded = recorder.isRecording
    if recorded { keepRecording() }
    let t = title.trimmingCharacters(in: .whitespacesAndNewlines)
    let body = text.trimmingCharacters(in: .whitespacesAndNewlines)
    saving = true
    defer { saving = false }
    if let note {
      let placeChanged = place != NotePlace(spaceId: note.spaceId, projectId: note.projectId)
      let changed = t != (note.title ?? "") || body != (note.text ?? "") || placeChanged || !added.isEmpty || !removed.isEmpty
      if changed {
        if let e = await model.journal.update(
          note, title: t, text: body, place: placeChanged ? place : nil, add: added, remove: Array(removed), api: model.api)
        {
          error = e
          return
        }
      }
      if recorded && next == nil {
        added.removeAll()
        removed.removeAll()
        focus = nil
        return
      }
    } else if !t.isEmpty || !body.isEmpty || !added.isEmpty {
      let id = UUID().uuidString
      if let e = await model.journal.create(id: id, title: t, text: body, place: place, files: added, api: model.api, ready: model.isReady(for: nil)) {
        error = e
        return
      }
      if added.contains(where: { $0.kind == "audio" }), let saved = model.journal.notes.first(where: { $0.id == id }) {
        savedRecordingId = id
        place = NotePlace(spaceId: saved.spaceId, projectId: saved.projectId)
        added.removeAll()
        focus = nil
        return
      }
    }
    if next == .work, let entry = self.note {
      dismiss()
      model.journalDraft = entry
    } else if let next { action = next } else { dismiss() }
  }
}

/// Where the note goes: Auto, or a Space (Auto inside it, General, a project). Locked to one Space in its journal.
struct PlaceMenu: View {
  @Environment(AppModel.self) private var model
  @Binding var place: NotePlace
  var lockedSpace: String?

  var body: some View {
    Menu {
      if let s = lockedSpace, let sp = model.space(s) {
        spaceItems(sp)
      } else {
        Button { place = .auto } label: { Label("Auto", systemImage: "sparkles") }
        Text("Real picks the Space and project")
        ForEach(model.journalSpaces.filter { !$0.isOther }) { sp in
          Menu(sp.title) { spaceItems(sp) }
        }
      }
    } label: {
      HStack(spacing: 6) {
        switch place {
        case .auto:
          Image(systemName: "sparkles")
          Text("Auto")
        case .within(let s):
          Circle().fill(model.accent(s)).frame(width: 8, height: 8)
          Text("\(model.space(s)?.title ?? s) · Auto")
        case .general(let s):
          Circle().fill(model.accent(s)).frame(width: 8, height: 8)
          Text("\(model.space(s)?.title ?? s) › General")
        case .project(let s, let p):
          Circle().fill(model.accent(s)).frame(width: 8, height: 8)
          Text("\(model.space(s)?.title ?? s) › \(model.projectTitle(model.space(s), p))")
        }
        Image(systemName: "chevron.up.chevron.down").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
      }
      .font(.subheadline.weight(.medium))
      .lineLimit(1)
      .padding(.horizontal, 14)
      .frame(height: 48)
    }
    .glassEffect(.regular.interactive(), in: .capsule)
  }

  @ViewBuilder private func spaceItems(_ sp: Space) -> some View {
    Button { place = .within(sp.id) } label: { Label("Auto", systemImage: "sparkles") }
    Button { place = .general(sp.id) } label: { Label("General", systemImage: "square.dashed") }
    ForEach(sp.projects ?? []) { p in
      Button { place = .project(sp.id, p.id) } label: { Label(p.title, systemImage: "folder") }
    }
  }
}

// MARK: voice

/// Records one voice memo (m4a, AAC mono).
@MainActor
@Observable
final class VoiceRecorder {
  private(set) var isRecording = false
  private(set) var elapsed: Double = 0
  /// The microphone is off for Real (Settings): the editor says where to turn it on.
  var micOff = false
  @ObservationIgnored private var recorder: AVAudioRecorder?
  @ObservationIgnored private var timer: Timer?
  @ObservationIgnored private var url: URL?

  func start() async {
    guard await AVAudioApplication.requestRecordPermission() else {
      micOff = true
      return
    }
    let session = AVAudioSession.sharedInstance()
    try? session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker])
    try? session.setActive(true)
    let name = "voice-" + Date.now.formatted(.iso8601.year().month().day().time(includingFractionalSeconds: false).dateTimeSeparator(.standard))
      .replacingOccurrences(of: ":", with: "-") + ".m4a"
    let url = URL.temporaryDirectory.appending(path: name)
    let settings: [String: Any] = [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44_100, AVNumberOfChannelsKey: 1]
    guard let r = try? AVAudioRecorder(url: url, settings: settings), r.record() else { return }
    (recorder, self.url, isRecording, elapsed) = (r, url, true, 0)
    timer = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in
      Task { @MainActor in self?.elapsed = self?.recorder?.currentTime ?? 0 }
    }
  }

  /// Stops and returns the memo.
  func stop() -> NewFile? {
    guard let recorder, let url else { return nil }
    recorder.stop()
    finish()
    guard let data = try? Data(contentsOf: url) else { return nil }
    try? FileManager.default.removeItem(at: url)
    return NewFile(name: url.lastPathComponent, data: data, mime: "audio/mp4")
  }

  func discard() {
    recorder?.stop()
    recorder?.deleteRecording()
    finish()
  }

  private func finish() {
    timer?.invalidate()
    (timer, recorder, isRecording) = (nil, nil, false)
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }
}

/// Plays one voice memo at a time.
@MainActor
@Observable
final class VoicePlayer: NSObject, AVAudioPlayerDelegate {
  static let shared = VoicePlayer()
  private(set) var playing: String?
  @ObservationIgnored private var player: AVAudioPlayer?

  func toggle(_ key: String, data: Data, start: Double? = nil) {
    if playing == key {
      player?.stop()
      playing = nil
      return
    }
    try? AVAudioSession.sharedInstance().setCategory(.playback)
    try? AVAudioSession.sharedInstance().setActive(true)
    player = try? AVAudioPlayer(data: data)
    player?.delegate = self
    if let start { player?.currentTime = start }
    if player?.play() == true { playing = key }
  }

  nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
    Task { @MainActor in self.playing = nil }
  }
}

/// A voice memo: play, a waveform, its length.
struct VoiceTile: View {
  @Environment(AppModel.self) private var model
  let noteId: String
  let name: String
  var local: Data?
  var start: Double?
  @State private var data: Data?
  @State private var length: Double?

  var body: some View {
    let key = "\(noteId)/\(name)"
    let playing = VoicePlayer.shared.playing == key
    HStack(spacing: 12) {
      Button {
        if let data { VoicePlayer.shared.toggle(key, data: data, start: start) }
      } label: {
        Image(systemName: playing ? "pause.fill" : "play.fill")
          .font(.body.weight(.semibold))
          .foregroundStyle(.white)
          .frame(width: 36, height: 36)
          .background(Theme.accent.gradient, in: .circle)
      }
      .buttonStyle(.plain)
      .disabled(data == nil)
      Waveform(seed: name, active: playing)
      Text(length.map { Duration.seconds($0).formatted(.time(pattern: .minuteSecond)) } ?? "Voice")
        .font(.footnote.monospacedDigit())
        .foregroundStyle(.secondary)
    }
    .padding(8)
    .padding(.trailing, 6)
    .background(.quaternary.opacity(0.5), in: .capsule)
    .task(id: key) {
      let d = local != nil ? local : await NoteFiles.shared.data(noteId, name, api: model.api)
      data = d
      if let d { length = (try? AVAudioPlayer(data: d))?.duration }
    }
  }
}

/// 28 bars, the same for the same memo.
private struct Waveform: View {
  let seed: String
  let active: Bool

  var body: some View {
    var h = UInt64(5381)
    for b in seed.utf8 { h = h &* 33 &+ UInt64(b) }
    let bars = (0..<28).map { i -> CGFloat in
      h = h &* 6364136223846793005 &+ 1442695040888963407
      let r = CGFloat((h >> 33) % 100) / 100
      return 0.25 + 0.75 * r * (0.6 + 0.4 * sin(CGFloat(i) / 3))
    }
    return HStack(alignment: .center, spacing: 2) {
      ForEach(Array(bars.enumerated()), id: \.offset) { _, v in
        Capsule().fill(active ? AnyShapeStyle(Theme.accent) : AnyShapeStyle(.secondary.opacity(0.6))).frame(width: 2.5, height: 4 + 20 * v)
      }
    }
    .frame(height: 26)
  }
}
