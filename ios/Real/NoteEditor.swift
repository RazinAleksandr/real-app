import AVFoundation
import PhotosUI
import RealKit
import SwiftUI
import UniformTypeIdentifiers

/// A note (web Journal.jsx NoteSheet): when it was written and its reminder, the words it keeps from a chat, its title
/// and text, then its attachments in one list (pictures, recordings, files, the project files a recording mentions).
/// Remind Me and More at the top; Attach, the mic and where it goes at the foot. Done keeps it.
struct NoteEditor: View {
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  let compose: Compose

  @State private var title = ""
  @State private var text = ""
  @State private var place: NotePlace = .auto
  @State private var added: [NewFile] = []
  @State private var removed: Set<String> = []
  /// A new note saved while open (a recording, Add to Chat): it is that note now.
  @State private var savedId: String?
  /// A new note's reminder, until it is saved.
  @State private var remindAt: Double?
  @State private var picking = false
  @State private var pickDate = Date.now.addingTimeInterval(3600)
  @State private var choosingFiles = false
  @State private var choosingPhotos = false
  @State private var picked: [PhotosPickerItem] = []
  @State private var recorder = VoiceRecorder()
  @State private var confirmCancel = false
  @State private var saving = false
  @State private var error: String?
  @State private var confirmDelete = false
  /// A note opened from this one: the whole recording of an idea, or an idea's own note.
  @State private var other: Compose?
  @State private var viewing: FileLink?  // a file of the note, as a path in a chat opens
  /// The note's words when the fields last took them: a change from the Mac (Split, Keep One Note, another device)
  /// fills a field only while it still has them, so nothing typed here is lost.
  @State private var base = (title: "", text: "")
  @FocusState private var focus: Field?

  private enum Field { case title, text }

  private var note: Note? { (savedId ?? compose.note?.id).flatMap { model.journal.note($0) } ?? compose.note }
  private var isNew: Bool { note == nil }
  private var source: Note.Source? { note?.source ?? compose.source }
  private var reminder: Double? { isNew ? remindAt : note?.remindAt }
  private var dirty: Bool {
    title != (note?.title ?? "") || text != (note?.text ?? "") || !added.isEmpty || !removed.isEmpty || recorder.isRecording
  }

  var body: some View {
    NavigationStack {
      ScrollViewReader { scroll in
        ScrollView {
          VStack(alignment: .leading, spacing: 14) {
            header
            attachments.id("attachments")  // above the words, as in Apple's Journal
            TextField("Title", text: $title, axis: .vertical)
              .font(.title2.weight(.bold))
              .focused($focus, equals: .title)
              .accessibilityIdentifier("Title")
            TextField(source == nil ? "Start writing…" : "Why it matters, what to do…", text: $text, axis: .vertical)
              .font(.body)
              .lineSpacing(3)
              .focused($focus, equals: .text)
              .frame(minHeight: 100, alignment: .top)
          }
          .padding(.horizontal, 20)
          .padding(.top, 6)
          .padding(.bottom, 20)
        }
        .scrollDismissesKeyboard(.interactively)
        // a new picture or recording comes into view where it lands
        .onChange(of: added.count) { old, new in
          if new > old { withAnimation(.snappy) { scroll.scrollTo("attachments", anchor: .top) } }
        }
      }
      .safeAreaInset(edge: .bottom, spacing: 0) { bar }
      .navigationTitle(heading)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { toolbar }
      .alert("Couldn’t save the note", isPresented: .constant(error != nil)) {
        Button("OK") { error = nil }
      } message: {
        Text(error ?? "")
      }
      .alert("Microphone access is off", isPresented: $recorder.micOff) {
        Button("Open Settings") { UIApplication.shared.open(URL(string: UIApplication.openSettingsURLString)!) }
        Button("Cancel", role: .cancel) {}
      } message: {
        Text("Allow the microphone in Settings → Real to record in a note. You can still write it and add photos.")
      }
      .confirmationDialog("Delete this note?", isPresented: $confirmDelete, titleVisibility: .visible) {
        Button("Delete", role: .destructive) {
          if let note { Task { await model.journal.delete(note, api: model.api) } }
          dismiss()
        }
      } message: {
        Text("It will be gone from every device.")
      }
      .confirmationDialog("Discard this recording?", isPresented: $confirmCancel, titleVisibility: .visible) {
        Button("Discard Recording", role: .destructive) { recorder.discard() }
      }
    }
    .onChange(of: note?.title) { _, new in
      let new = new ?? ""
      if title == base.title { title = new }
      base.title = new
    }
    .onChange(of: note?.text) { _, new in
      let new = new ?? ""
      if text == base.text { text = new }
      base.text = new
    }
    .onAppear {
      if let n = compose.note {
        title = n.title ?? ""
        text = n.text ?? ""
        base = (title, text)
        place = NotePlace(spaceId: n.spaceId, projectId: n.projectId)
      } else {
        place = compose.place
        focus = compose.source == nil ? .text : .title
      }
    }
    .sheet(item: $other) { NoteEditor(compose: $0) }
    .sheet(item: $viewing) { FileViewer(link: $0, noteId: note?.id) }
    .fileImporter(isPresented: $choosingFiles, allowedContentTypes: [.item], allowsMultipleSelection: true, onCompletion: importFiles)
    .photosPicker(isPresented: $choosingPhotos, selection: $picked, maxSelectionCount: 10, matching: .images)
    .onChange(of: picked) { _, items in Task { await addPhotos(items) } }
    // Deleted on another device while open.
    .onChange(of: model.journal.notes.map(\.id)) { old, ids in
      if let id = compose.note?.id, old.contains(id), !ids.contains(id), model.journal.note(id) == nil { dismiss() }
    }
    .interactiveDismissDisabled(dirty || (isNew && source != nil))
  }

  private var heading: String {
    let d = note?.date ?? .now
    return Calendar.current.isDateInToday(d) ? "Today, \(d.formatted(date: .omitted, time: .shortened))" : d.formatted(date: .abbreviated, time: .shortened)
  }

  // MARK: the top: Discard, Remind Me, More, Done

  @ToolbarContentBuilder private var toolbar: some ToolbarContent {
    if isNew {
      ToolbarItem(placement: .cancellationAction) {
        Button("Discard Note", systemImage: "xmark") {
          recorder.discard()
          dismiss()
        }
      }
    }
    // Remind Me and Add to Chat are on hold: only when the Mac's server has them on (journalActions)
    if model.journalActions {
      ToolbarItem(placement: .primaryAction) {
        Menu {
          RemindPresets(current: reminder, pick: { picking = true }) { setReminder($0) }
        } label: {
          Label("Remind Me", systemImage: reminder == nil ? "clock" : "clock.fill")
        }
      }
    }
    ToolbarItem(placement: .primaryAction) {
      Menu("More", systemImage: "ellipsis") {
        if model.journalActions {
          // Opened from a chat: that chat first, then any other.
          if let chat = compose.chat {
            Button("Add to This Chat", systemImage: "text.bubble") { Task { await addToChat(chat) } }
              .disabled(isEmpty)
          }
          Button(compose.chat == nil ? "Add to Chat…" : "Add to Another Chat…", systemImage: compose.chat == nil ? "text.bubble" : "bubble.left.and.bubble.right") {
            Task { await addToChat(nil) }
          }
          .disabled(isEmpty)
        }
        Button("Copy Text", systemImage: "doc.on.doc") {
          UIPasteboard.general.string = [title, text].filter { !$0.isEmpty }.joined(separator: "\n\n")
        }
        if let note {
          Button("Place Automatically", systemImage: "sparkles") { Task { await model.journal.placeAutomatically(note, api: model.api) } }
            .disabled(note.placing == true || title.isEmpty && text.isEmpty)
          Divider()
          Button("Delete…", systemImage: "trash", role: .destructive) { confirmDelete = true }
        } else {
          Divider()
          Button("Discard Note", systemImage: "trash", role: .destructive) {
            recorder.discard()
            dismiss()
          }
        }
      }
      .accessibilityIdentifier("note-more") // a chat's own More is under the sheet
    }
    ToolbarItem(placement: .confirmationAction) {
      Button("Done", systemImage: "checkmark") { Task { await save(close: true) } }
        .buttonStyle(.glassProminent)
        .disabled(saving)
    }
  }

  // MARK: over the title: the reminder, the quote, where it went, the recording it came from

  @ViewBuilder private var header: some View {
    let now = Date.now
    let due = model.journalActions && note?.isDue(now) == true
    if let at = reminder, !due, model.journalActions {
      HStack(spacing: 6) {
        Label(whenLabel(at, now: now), systemImage: "clock")
          .font(.footnote.weight(.medium))
        Button("Remove Reminder", systemImage: "xmark") { setReminder(nil) }
          .labelStyle(.iconOnly)
          .font(.caption2.weight(.bold))
      }
      .foregroundStyle(.secondary)
      .padding(.horizontal, 10)
      .padding(.vertical, 5)
      .background(.quaternary.opacity(0.6), in: .capsule)
    }
    if due, let at = note?.remindAt {
      HStack(spacing: 10) {
        Image(systemName: "clock.fill").foregroundStyle(Theme.needs)
        VStack(alignment: .leading, spacing: 1) {
          Text("Reminder").font(.subheadline.weight(.semibold))
          Text(whenLabel(at, now: now)).font(.caption).foregroundStyle(.secondary)
        }
        Spacer()
        Menu("Later") { RemindPresets(current: nil, pick: { picking = true }) { setReminder($0) } }
          .buttonStyle(.bordered)
        Button("Done") { setReminder(nil) }
          .buttonStyle(.borderedProminent)
          .tint(Theme.needs)
      }
      .controlSize(.small)
      .padding(12)
      .background(Theme.needs.opacity(0.12), in: .rect(cornerRadius: 12))
    }
    if picking {
      VStack(alignment: .leading, spacing: 8) {
        DatePicker("Remind Me", selection: $pickDate, in: Date.now...)
        HStack {
          Spacer()
          Button("Cancel") { picking = false }
          Button("Set Reminder") {
            setReminder(pickDate.timeIntervalSince1970 * 1000)
            picking = false
          }
          .buttonStyle(.borderedProminent)
        }
        .controlSize(.small)
      }
      .padding(12)
      .background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 12))
    }
    if let source {
      VStack(alignment: .leading, spacing: 6) {
        Text(source.quote)
          .font(.callout)
          .foregroundStyle(.secondary)
          .lineLimit(12)
          .textSelection(.enabled)
          .padding(.leading, 12)
          .overlay(alignment: .leading) { Capsule().fill(.tint.opacity(0.6)).frame(width: 3) }
        HStack(spacing: 6) {
          Text("From \(chatName(source.agentId))").font(.caption).foregroundStyle(.secondary)
          Button("Open Chat") { openChat(source.agentId) }.font(.caption.weight(.semibold))
        }
      }
    }
    if let work = note?.work {
      HStack(spacing: 6) {
        Image(systemName: "arrow.up.forward.app").foregroundStyle(.secondary)
        Text("Sent to \(chatName(work.agentId))" + (work.at.map { " · " + whenLabel($0, now: now) } ?? ""))
          .font(.caption).foregroundStyle(.secondary)
        Button("Open Chat") { openChat(work.agentId) }.font(.caption.weight(.semibold))
      }
    }
    if let recording = note?.recording {
      HStack(spacing: 6) {
        Image(systemName: "waveform").foregroundStyle(.secondary)
        Text("Part of a longer recording · " + recordingRange(recording.start, recording.end))
          .font(.caption).foregroundStyle(.secondary)
        if let original = model.journal.note(recording.noteId) {
          Button("Open It") { other = Compose(note: original, recording: recording) }.font(.caption.weight(.semibold))
        }
      }
    }
  }

  private func chatName(_ id: String) -> String { model.agent(id)?.title ?? "a chat" }

  private func openChat(_ id: String) {
    Task {
      if model.agent(id) == nil, let api = model.api, let agent: Agent = try? await api.get("/api/agents/" + id) {
        dismiss()
        model.showJournalChat(agent)
        return
      }
      guard let agent = model.agent(id) else { error = "That chat is no longer here."; return }
      dismiss()
      model.showJournalChat(agent)
    }
  }

  // MARK: attachments: pictures, recordings, files, the project files a recording mentions

  @ViewBuilder private var attachments: some View {
    let images = (note?.images ?? []).filter { !removed.contains($0.name) }
    let voices = (note?.voices ?? []).filter { !removed.contains($0.name) }
    let files = (note?.attachments ?? []).filter { $0.kind == "file" && !removed.contains($0.name) }
    let photos =
      images.map { a in
        tile(a.name, open: { view(a) }) { NoteImage(noteId: note?.id ?? "", name: a.name) } remove: { removed.insert(a.name) }
      }
      + added.filter { $0.kind == "image" }.map { f in
        tile(f.name) { Image(uiImage: UIImage(data: f.data) ?? UIImage()).resizable().scaledToFill() } remove: { added.removeAll { $0.id == f.id } }
      }
    let papers =
      files.map { f in
        tile(f.name, open: { view(f) }) { FileFace(name: f.name, size: f.size) } remove: { removed.insert(f.name) }
      }
      + added.filter { $0.kind == "file" }.map { f in
        tile(f.name) { FileFace(name: f.name, size: f.data.count) } remove: { added.removeAll { $0.id == f.id } }
      }
    if !photos.isEmpty || !papers.isEmpty {
      VStack(spacing: 4) {
        tiles(photos, height: photos.count == 1 ? 220 : 150)
        tiles(papers, height: 76)
      }
      .clipShape(.rect(cornerRadius: 16))
    }
    if let note {
      ForEach(voices, id: \.name) { a in
        RecordingCard(
          note: note, file: a, start: compose.recording?.name == a.name ? compose.recording?.start : nil,
          addText: { words in text = text.isEmpty ? words : text + "\n\n" + words },
          remove: { removed.insert(a.name) },
          openNote: { other = Compose(note: $0) })
      }
    }
    ForEach(added.filter { $0.kind == "audio" }) { f in
      HStack {
        VoiceTile(noteId: "", name: f.name, local: f.data)
        RemoveButton { added.removeAll { $0.id == f.id } }
      }
    }
    if let note, note.suggestedFiles?.paths.isEmpty == false {
      FlowLayout(spacing: 8) {
        ForEach(note.suggestedFiles?.paths ?? [], id: \.self) { path in
          Button {
            Task { if let e = await model.journal.attachSuggested(note, path: path, api: model.api) { error = e } }
          } label: {
            Label(URL(fileURLWithPath: path).lastPathComponent, systemImage: "plus")
              .font(.footnote)
              .padding(.horizontal, 10)
              .padding(.vertical, 6)
              .overlay(Capsule().strokeBorder(.secondary.opacity(0.6), style: StrokeStyle(lineWidth: 1, dash: [4, 3])))
          }
          .buttonStyle(.plain)
          .foregroundStyle(.secondary)
          .accessibilityHint("A project file the recording mentions: attach it to the note.")
        }
      }
    }
  }

  private func view(_ a: Note.Attachment) { viewing = FileLink(text: a.name, path: a.name, space: false) }

  /// A picture or a file of the note: a tap opens it (one just added opens once it is in the note), ✕ takes it out.
  private func tile(_ name: String, open: (() -> Void)? = nil, @ViewBuilder face: () -> some View, remove: @escaping () -> Void) -> AnyView {
    AnyView(
      Button(action: { open?() }) { Color.clear.overlay { face() }.clipped().contentShape(.rect) }
        .buttonStyle(.plain)
        .allowsHitTesting(open != nil)
        .accessibilityLabel(name)
        .overlay(alignment: .topTrailing) { RemoveButton(action: remove).padding(8).accessibilityLabel("Remove \(name)") })
  }

  /// Two in a row; an odd one out is first, over the whole width.
  @ViewBuilder private func tiles(_ all: [AnyView], height: CGFloat) -> some View {
    let odd = all.count % 2
    if odd == 1 { all[0].frame(height: height) }
    ForEach(Array(stride(from: odd, to: all.count, by: 2)), id: \.self) { i in
      HStack(spacing: 4) {
        all[i]
        all[i + 1]
      }
      .frame(height: height)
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
    } catch let e as CocoaError where e.code == .userCancelled {
    } catch { self.error = error.localizedDescription }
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

  // MARK: the foot: Attach, the mic, where it goes; the recorder while recording

  private var bar: some View {
    GlassEffectContainer(spacing: 10) {
      HStack(spacing: 10) {
        if recorder.isRecording {
          HStack(spacing: 10) {
            Circle().fill(.red).frame(width: 10, height: 10).symbolEffect(.pulse)
            Text(Duration.seconds(recorder.elapsed).formatted(.time(pattern: .minuteSecond)))
              .font(.body.monospacedDigit().weight(.medium))
            LevelMeter(level: recorder.level)
            Spacer(minLength: 4)
            Button("Cancel") { if recorder.elapsed > 30 { confirmCancel = true } else { recorder.discard() } }
              .foregroundStyle(.secondary)
            Button("Done") { Task { await keepRecording() } }
              .fontWeight(.semibold)
              .disabled(saving)
          }
          .padding(.horizontal, 16)
          .frame(height: 48)
          .glassEffect(.regular, in: .capsule)
        } else {
          Menu {
            Button("Photo Library…", systemImage: "photo.on.rectangle") { choosingPhotos = true }
            Button("File…", systemImage: "doc") { choosingFiles = true }
            Button("Voice Recording", systemImage: "mic") { Task { await recorder.start() } }
          } label: {
            Image(systemName: "paperclip").font(.title3).frame(width: 48, height: 48)
          }
          .glassEffect(.regular.interactive(), in: .circle)
          .accessibilityLabel("Attach")
          Button {
            Task { await recorder.start() }
          } label: {
            Image(systemName: "mic").font(.title3).frame(width: 48, height: 48)
          }
          .glassEffect(.regular.interactive(), in: .circle)
          .accessibilityLabel("Record Voice")
          Spacer(minLength: 4)
          PlaceMenu(place: $place, lockedSpace: compose.lockedSpace)
        }
      }
      .padding(.horizontal, 16)
      .padding(.vertical, 10)
    }
  }

  // MARK: saving

  private func setReminder(_ at: Double?) {
    guard let note else {
      remindAt = at
      if at != nil { Task { await JournalReminders.askToNotify() } }
      return
    }
    Task { if let e = await model.journal.remind(note, at: at, api: model.api) { error = e } }
  }

  /// Done on the recorder: the note is kept with the recording, which the Mac transcribes at once.
  private func keepRecording() async {
    guard let f = recorder.stop() else { return }
    withAnimation(.snappy) { added.append(f) }
    focus = nil
    await save(close: false)
  }

  private var isEmpty: Bool { isNew && title.isEmpty && text.isEmpty && added.isEmpty && source == nil }

  /// Add to This Chat (`chat`) or Add to Chat… (nil: pick one): the note is saved, then goes into the chat's message;
  /// nothing is sent.
  private func addToChat(_ chat: Agent?) async {
    await save(close: false)
    // not saved, or kept on this iPhone only (Not Now): the Mac has no file of it for the message
    guard let note, error == nil, model.isDemo || AIConsent.shared.allowed else { return }
    dismiss()
    if let chat {
      Task { await model.journal.handoff(note, to: chat.id, api: model.api) }
      model.attach(note, to: chat)
    } else {
      model.addingToChat = note
    }
  }

  /// Keeps the note: a new one is made (with its reminder and quote), an existing one changed. `close`: and the sheet
  /// closes.
  private func save(close: Bool) async {
    guard !saving else { return }
    if recorder.isRecording, let f = recorder.stop() { added.append(f) }
    let t = title.trimmingCharacters(in: .whitespacesAndNewlines)
    let body = text.trimmingCharacters(in: .whitespacesAndNewlines)
    saving = true
    defer { saving = false }
    if let note {
      let placeChanged = place != NotePlace(spaceId: note.spaceId, projectId: note.projectId)
      if t != (note.title ?? "") || body != (note.text ?? "") || placeChanged || !added.isEmpty || !removed.isEmpty {
        if let e = await model.journal.update(
          note, title: t, text: body, place: placeChanged ? place : nil, add: added, remove: Array(removed), api: model.api)
        {
          error = e
          return
        }
      }
      added.removeAll()
      removed.removeAll()
    } else if !t.isEmpty || !body.isEmpty || !added.isEmpty || compose.source != nil {
      let id = UUID().uuidString
      if let e = await model.journal.create(
        id: id, source: compose.source, title: t, text: body, place: place, files: added, remindAt: remindAt, api: model.api, ready: model.isReady(for: nil))
      {
        error = e
        return
      }
      savedId = id
      added.removeAll()
      if let saved = model.journal.note(id) { place = NotePlace(spaceId: saved.spaceId, projectId: saved.projectId) }
    }
    if close { dismiss() }
  }
}

/// Lays chips out in rows, wrapping as text does.
struct FlowLayout: Layout {
  var spacing: CGFloat = 8

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let rows = arrange(proposal.width ?? .infinity, subviews)
    return CGSize(width: proposal.width ?? rows.map(\.width).max() ?? 0, height: rows.last.map { $0.y + $0.height } ?? 0)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    for row in arrange(bounds.width, subviews) {
      var x = bounds.minX
      for i in row.items {
        let size = subviews[i].sizeThatFits(.unspecified)
        subviews[i].place(at: CGPoint(x: x, y: bounds.minY + row.y), proposal: ProposedViewSize(size))
        x += size.width + spacing
      }
    }
  }

  private func arrange(_ width: CGFloat, _ subviews: Subviews) -> [(items: [Int], y: CGFloat, width: CGFloat, height: CGFloat)] {
    var rows: [(items: [Int], y: CGFloat, width: CGFloat, height: CGFloat)] = []
    var y: CGFloat = 0
    var current: (items: [Int], width: CGFloat, height: CGFloat) = ([], 0, 0)
    for (i, v) in subviews.enumerated() {
      let s = v.sizeThatFits(.unspecified)
      if !current.items.isEmpty && current.width + spacing + s.width > width {
        rows.append((current.items, y, current.width, current.height))
        y += current.height + spacing
        current = ([], 0, 0)
      }
      current.width += (current.items.isEmpty ? 0 : spacing) + s.width
      current.height = max(current.height, s.height)
      current.items.append(i)
    }
    if !current.items.isEmpty { rows.append((current.items, y, current.width, current.height)) }
    return rows
  }
}

/// The recording's level: five bars, as a voice memo shows it.
private struct LevelMeter: View {
  let level: Double

  var body: some View {
    HStack(spacing: 2) {
      ForEach(0..<5) { i in
        Capsule()
          .fill(level > Double(i) / 5 ? AnyShapeStyle(.red) : AnyShapeStyle(.secondary.opacity(0.35)))
          .frame(width: 3, height: 6 + CGFloat(i) * 3)
      }
    }
    .animation(.linear(duration: 0.1), value: level)
    .accessibilityHidden(true)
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
  /// The input level, 0…1.
  private(set) var level: Double = 0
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
    guard let r = try? AVAudioRecorder(url: url, settings: settings) else { return }
    r.isMeteringEnabled = true
    guard r.record() else { return }
    (recorder, self.url, isRecording, elapsed) = (r, url, true, 0)
    timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
      Task { @MainActor in
        guard let self, let r = self.recorder else { return }
        r.updateMeters()
        self.elapsed = r.currentTime
        self.level = max(0, min(1, (Double(r.averagePower(forChannel: 0)) + 50) / 50))
      }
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

  /// Plays from a time (a passage of the transcript), from the start when it was playing already.
  func play(_ key: String, data: Data, from start: Double) {
    if playing == key, let player {
      player.currentTime = start
      return
    }
    toggle(key, data: data, start: start)
  }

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

/// A file on its tile: what it is called, its kind and size.
private struct FileFace: View {
  let name: String
  let size: Int?

  var body: some View {
    let kind = (name as NSString).pathExtension.uppercased()
    HStack(spacing: 12) {
      Image(systemName: "doc.text").font(.title2).foregroundStyle(.tint)
      VStack(alignment: .leading, spacing: 2) {
        Text(name).font(.subheadline.weight(.medium)).lineLimit(2).truncationMode(.middle)
        Text([kind, size.map { Int64($0).formatted(.byteCount(style: .file)) } ?? ""].filter { !$0.isEmpty }.joined(separator: " · "))
          .font(.caption).foregroundStyle(.secondary)
      }
      .multilineTextAlignment(.leading)
    }
    .padding(.leading, 14)
    .padding(.trailing, 38)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    .background(Color(.secondarySystemGroupedBackground))
  }
}
