import Foundation
import RealKit
import SwiftUI
import UIKit

/// Where a note goes (web Journal.jsx place menu): Auto, Auto inside one Space, a Space's General, or a project.
enum NotePlace: Hashable {
  case auto
  case within(String)
  case general(String)
  case project(String, String)

  init(spaceId: String?, projectId: String?) {
    switch (spaceId, projectId) {
    case (let s?, let p?): self = .project(s, p)
    case (let s?, nil): self = .general(s)
    default: self = .auto
    }
  }

  var spaceId: String? {
    switch self {
    case .auto: nil
    case .within(let s), .general(let s), .project(let s, _): s
    }
  }

  /// The place fields of a new note (none: Auto).
  var createBody: [String: Any] {
    switch self {
    case .auto: [:]
    case .within(let s): ["within": s]
    case .general(let s): ["spaceId": s, "projectId": NSNull()]
    case .project(let s, let p): ["spaceId": s, "projectId": p]
    }
  }
}

/// A file picked or recorded in the note sheet, not on the Mac yet.
struct NewFile: Identifiable, Hashable {
  let id = UUID()
  let name: String
  let data: Data
  let mime: String
  var kind: String { mime.hasPrefix("image/") ? "image" : mime.hasPrefix("audio/") ? "audio" : "file" }
}

/// The Journal: every note of the Mac, kept fresh by its `note` events, and the notes written while the Mac was away
/// (the outbox, sent when the session is back). Reminders to come are scheduled on this iPhone too.
@MainActor
@Observable
final class JournalStore {
  private(set) var notes: [Note] = []
  private(set) var loaded = false
  /// Written on this iPhone while the Mac was away; sent, with their files, when it is back.
  private(set) var outbox: [Kept] = []
  private(set) var sending = false

  /// A note kept here. Notes kept by earlier builds (a `dictation` flag) load as ordinary notes: the Mac transcribes
  /// their recording when it arrives.
  struct Kept: Codable, Identifiable, Hashable {
    let id: String
    var title: String
    var text: String
    var spaceId: String?
    var projectId: String?
    var within: String?
    let createdAt: Double
    var files: [Note.Attachment]
    var source: Note.Source?
    var remindAt: Double?
    var note: Note {
      var n = Note(id: id, title: title, text: text, createdAt: createdAt, spaceId: spaceId ?? within, projectId: projectId, attachments: files, source: source)
      n.remindAt = remindAt
      return n
    }
  }

  private static let dir = URL.applicationSupportDirectory.appending(path: "outbox", directoryHint: .isDirectory)
  private static let index = dir.appending(path: "outbox.json")

  /// The demo's Journal: the fixture notes, and new ones in memory only (no outbox: nothing reaches a Mac later).
  let demo: Bool

  init(demo: Bool = false) {
    self.demo = demo
    NoteFiles.shared.demo = demo
    guard !demo else { return }
    if let data = try? Data(contentsOf: Self.index), let list = try? JSONDecoder().decode([Kept].self, from: data) { outbox = list }
  }

  func set(_ list: [Note]) {
    notes = list.sorted { $0.createdAt > $1.createdAt }
    loaded = true
    syncReminders()
  }

  func load(_ api: RealAPI?) async {
    guard !demo, let api, let list = try? await api.notes() else { return }
    withAnimation(.snappy) { set(list) }
  }

  /// A `note` event from the Mac: a saved note, or the id of a deleted one.
  func apply(note: Note?, deletedId: String?) {
    withAnimation(.snappy) {
      if let id = deletedId {
        JournalNotificationInbox.clear(id, host: host)
        notes.removeAll { $0.id == id }
      } else if let note {
        if let i = notes.firstIndex(where: { $0.id == note.id }) { notes[i] = note } else { notes.insert(note, at: 0) }
        notes.sort { $0.createdAt > $1.createdAt }
      }
    }
    syncReminders()
  }

  func note(_ id: String) -> Note? {
    notes.first { $0.id == id } ?? outbox.first { $0.id == id }?.note
  }

  /// Notes whose reminder has come, the longest waiting first: Needs you, and the top of AJournal.
  func due(_ now: Date = .now) -> [Note] {
    (notes + outbox.map(\.note)).filter { $0.isDue(now) }.sorted { ($0.remindAt ?? 0) < ($1.remindAt ?? 0) }
  }

  private var host: String? { demo ? Fixtures.pairing.hostId : MachineStore.load().first?.pairing.hostId }

  /// The reminders to come, scheduled on this iPhone (with Later and Done from a notification not sent yet); a note
  /// with one is kept here too, so its notification opens it while the Mac is away.
  private func syncReminders() {
    guard !demo else { return }
    let queued = ReminderQueue.shared.changes
    var coming: [NoteReminder] = []
    for n in notes + outbox.map(\.note) {
      let at = queued[n.id].map { $0 > 0 ? $0 : nil } ?? n.remindAt
      guard let at else { continue }
      JournalNotificationInbox.cache(n, host: host)
      coming.append(NoteReminder(noteId: n.id, title: n.title ?? "", text: n.text ?? "", due: at))
    }
    Task { await JournalReminders.sync(coming) }
  }

  // MARK: saving

  /// A new note: to the Mac now, or kept here until it is reachable. Returns an error to show, or nil.
  func create(
    id: String = UUID().uuidString, source: Note.Source? = nil, title: String, text: String, place: NotePlace, files: [NewFile],
    remindAt: Double? = nil, api: RealAPI?, ready: Bool
  ) async -> String? {
    let createdAt = Date().timeIntervalSince1970 * 1000
    if demo {
      for f in files { NoteFiles.shared.demoFiles["\(id)/\(f.name)"] = f.data }
      // Auto lands in the first Space the demo has, as the Mac's Auto would pick one
      let space = place.spaceId ?? "northwind"
      var project: String?
      if case .project(_, let p) = place { project = p }
      var n = Note(
        id: id, title: title, text: text, createdAt: createdAt, spaceId: space, projectId: project,
        placedBy: place == .auto ? "auto" : "user", attachments: files.map { Note.Attachment(name: $0.name, kind: $0.kind, mime: $0.mime) }, source: source)
      n.remindAt = remindAt
      apply(note: n, deletedId: nil)
      for f in files where f.kind == "audio" { Fixtures.transcribe(id: id, name: f.name, store: self) }
      return nil
    }
    // Not Now: the note stays on this iPhone, as when the Mac is away
    if await AIConsent.shared.ask(), ready, let api {
      var created: Note?
      do {
        var body = place.createBody
        body["id"] = id
        body["source"] = source?.body
        body["createdAt"] = createdAt
        body["title"] = title
        body["text"] = text
        body["remindAt"] = remindAt
        let n = try await api.createNote(body)
        created = n
        apply(note: n, deletedId: nil)
        for f in files { apply(note: try await api.addFile(n.id, name: f.name, data: f.data, mime: f.mime), deletedId: nil) }
        return nil
      } catch let e as APIError where e.status < 500 {
        return e.message ?? e.code ?? "The Mac could not save the note."
      } catch {
        // The session dropped on the way: keep the note here, unless the Mac has it already.
        if created != nil { return "The note is saved, but a file did not reach your Mac. Add it again." }
      }
    }
    do {
      try keep(id: id, source: source, title: title, text: text, place: place, files: files, createdAt: createdAt, remindAt: remindAt)
      return nil
    } catch { return error.localizedDescription }
  }

  /// Changes to a note on the Mac: words, place, files added and removed.
  func update(_ note: Note, title: String, text: String, place: NotePlace?, add: [NewFile], remove: [String], api: RealAPI?) async
    -> String?
  {
    if let index = outbox.firstIndex(where: { $0.id == note.id }) {
      if sending { return "Your note is on its way to the Mac. Try again in a moment." }
      do {
        var kept = outbox[index]
        (kept.title, kept.text) = (title, text)
        if let place {
          kept.spaceId = place.spaceId
          kept.projectId = Self.project(of: place)
          if case .within(let space) = place { kept.within = space; kept.spaceId = nil } else { kept.within = nil }
        }
        kept.files.removeAll { remove.contains($0.name) }
        for f in add {
          var name = f.name
          let url = URL(fileURLWithPath: f.name)
          var suffix = 2
          while FileManager.default.fileExists(atPath: fileURL(kept, name).path) {
            name = url.deletingPathExtension().lastPathComponent + "-\(suffix)" + (url.pathExtension.isEmpty ? "" : "." + url.pathExtension)
            suffix += 1
          }
          try f.data.write(to: fileURL(kept, name), options: .atomic)
          kept.files.append(Note.Attachment(name: name, kind: f.kind, mime: f.mime, size: f.data.count))
        }
        var list = outbox
        list[index] = kept
        try JSONEncoder().encode(list).write(to: Self.index, options: .atomic)
        outbox = list
        for name in remove { try? FileManager.default.removeItem(at: fileURL(kept, name)) }
        return nil
      } catch { return error.localizedDescription }
    }
    if demo {
      var n = note
      (n.title, n.text) = (title, text)
      if let place, place != .auto { (n.spaceId, n.projectId, n.placedBy) = (place.spaceId, Self.project(of: place), "user") }
      for f in add { NoteFiles.shared.demoFiles["\(n.id)/\(f.name)"] = f.data }
      n.attachments = (n.attachments ?? []).filter { !remove.contains($0.name) } + add.map { Note.Attachment(name: $0.name, kind: $0.kind, mime: $0.mime) }
      apply(note: n, deletedId: nil)
      for f in add where f.kind == "audio" { Fixtures.transcribe(id: n.id, name: f.name, store: self) }
      return nil
    }
    guard await AIConsent.shared.ask() else { return "Your change was not sent. It stays here until you allow sending or close the note." }
    guard let api else { return "Your Mac is not reachable. Try again when it is." }
    do {
      var body: [String: Any] = [:]
      if title != (note.title ?? "") { body["title"] = title }
      if text != (note.text ?? "") { body["text"] = text }
      if let place, place != NotePlace(spaceId: note.spaceId, projectId: note.projectId) {
        if case .auto = place {
          apply(note: try await api.placeNote(note.id), deletedId: nil)
        } else {
          body.merge(place.createBody) { $1 }
        }
      }
      if !body.isEmpty { apply(note: try await api.updateNote(note.id, body), deletedId: nil) }
      for name in remove { apply(note: try await api.deleteFile(note.id, name), deletedId: nil) }
      for f in add { apply(note: try await api.addFile(note.id, name: f.name, data: f.data, mime: f.mime), deletedId: nil) }
      return nil
    } catch {
      return (error as? APIError)?.message ?? error.localizedDescription
    }
  }

  private static func project(of place: NotePlace) -> String? {
    if case .project(_, let p) = place { return p }
    return nil
  }

  /// Remind Me at a time (ms), or nil: Done, Remove Reminder. A note kept here keeps it until it goes to the Mac.
  func remind(_ note: Note, at ms: Double?, api: RealAPI?) async -> String? {
    if ms != nil { await JournalReminders.askToNotify() }
    if let i = outbox.firstIndex(where: { $0.id == note.id }) {
      outbox[i].remindAt = ms
      saveOutbox()
      syncReminders()
      return nil
    }
    if demo {
      var n = note
      (n.remindAt, n.reminded) = (ms, nil)
      apply(note: n, deletedId: nil)
      return nil
    }
    guard let api else { return "Your Mac is not reachable. Try again when it is." }
    do {
      apply(note: try await api.remind(note.id, at: ms), deletedId: nil)
      return nil
    } catch { return (error as? APIError)?.message ?? error.localizedDescription }
  }

  /// Add to Chat: the note went into that chat's message; the note records where.
  func handoff(_ note: Note, to agentId: String, api: RealAPI?) async {
    if demo {
      var n = note
      n.work = .init(agentId: agentId, at: Date().timeIntervalSince1970 * 1000)
      return apply(note: n, deletedId: nil)
    }
    if let n = try? await api?.handoff(note.id, to: agentId) { apply(note: n, deletedId: nil) }
  }

  func delete(_ note: Note, api: RealAPI?) async {
    if let k = outbox.first(where: { $0.id == note.id }) { discard(k); return }
    if demo { return apply(note: nil, deletedId: note.id) }
    guard let api else { return }
    if (try? await api.deleteNote(note.id)) != nil { apply(note: nil, deletedId: note.id) }
  }

  func placeAutomatically(_ note: Note, api: RealAPI?) async {
    guard !demo, await AIConsent.shared.ask(), let api, let n = try? await api.placeNote(note.id) else { return }
    apply(note: n, deletedId: nil)
  }

  // MARK: a recording's ideas

  /// Transcribe a recording again (one stopped, failed or never transcribed).
  func transcribe(_ note: Note, _ file: Note.Attachment, api: RealAPI?) async -> String? {
    if demo { Fixtures.transcribe(id: note.id, name: file.name, store: self); return nil }
    guard await AIConsent.shared.ask() else { return nil }
    return await voice(api) { try await $0.voiceTopics(note.id, name: file.name) }
  }

  func stopTranscribing(_ note: Note, _ file: Note.Attachment, api: RealAPI?) async -> String? {
    if demo { Fixtures.setVoice(id: note.id, name: file.name, store: self) { $0.status = "stopped" }; return nil }
    return await voice(api) { try await $0.stopTranscribing(note.id, name: file.name) }
  }

  /// Split: each chosen idea a note with its part of the audio (the one with this note's id fills it).
  func split(_ note: Note, _ file: Note.Attachment, _ ideas: [Note.VoiceEntry], api: RealAPI?) async -> String? {
    if demo { Fixtures.split(ideas, file: file, note: note, store: self); return nil }
    guard await AIConsent.shared.ask() else { return nil }
    return await voice(api) { try await $0.voiceTopics(note.id, name: file.name, entries: ideas) }
  }

  /// Keep One Note: the recording stays whole.
  func keepOne(_ note: Note, _ file: Note.Attachment, api: RealAPI?) async -> String? {
    if demo { Fixtures.keepOne(file: file, note: note, store: self); return nil }
    guard await AIConsent.shared.ask() else { return nil }
    return await voice(api) { try await $0.keepRecording(note.id, name: file.name) }
  }

  func attachSuggested(_ note: Note, path: String, api: RealAPI?) async -> String? {
    if demo {
      var n = note
      n.attachments = (n.attachments ?? []) + [Note.Attachment(name: URL(fileURLWithPath: path).lastPathComponent, kind: "file")]
      n.suggestedFiles = Note.SuggestedFiles(paths: (note.suggestedFiles?.paths ?? []).filter { $0 != path })
      apply(note: n, deletedId: nil)
      return nil
    }
    return await voice(api) { try await $0.attachSuggested(note.id, path: path) }
  }

  private func voice(_ api: RealAPI?, _ call: (RealAPI) async throws -> Note) async -> String? {
    guard let api else { return "Connect to your Mac first: it transcribes the recording." }
    do {
      apply(note: try await call(api), deletedId: nil)
      return nil
    } catch { return (error as? APIError)?.message ?? error.localizedDescription }
  }

  // MARK: outbox

  private func keep(
    id: String, source: Note.Source?, title: String, text: String, place: NotePlace, files: [NewFile], createdAt: Double, remindAt: Double?
  ) throws {
    if outbox.contains(where: { $0.id == id }) { return }
    let folder = Self.dir.appending(path: id, directoryHint: .isDirectory)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    for f in files { try f.data.write(to: folder.appending(path: f.name), options: .atomic) }
    var k = Kept(
      id: id, title: title, text: text, createdAt: createdAt,
      files: files.map { Note.Attachment(name: $0.name, kind: $0.kind, mime: $0.mime, size: $0.data.count) })
    switch place {
    case .auto: break
    case .within(let s): k.within = s
    case .general(let s): k.spaceId = s
    case .project(let s, let p): (k.spaceId, k.projectId) = (s, p)
    }
    k.source = source
    k.remindAt = remindAt
    let list = [k] + outbox
    try JSONEncoder().encode(list).write(to: Self.index, options: .atomic)
    withAnimation(.snappy) { outbox = list }
    syncReminders()
  }

  func fileURL(_ kept: Kept, _ name: String) -> URL { Self.waitingFile(kept.id, name) }
  static func waitingFile(_ noteId: String, _ name: String) -> URL { dir.appending(path: noteId).appending(path: name) }

  func discard(_ kept: Kept, synced: Bool = false) {
    if !synced { JournalNotificationInbox.clear(kept.id, host: MachineStore.load().first?.pairing.hostId) }
    try? FileManager.default.removeItem(at: Self.dir.appending(path: kept.id))
    outbox.removeAll { $0.id == kept.id }
    saveOutbox()
    if !synced { syncReminders() }
  }

  /// Sends the kept notes, oldest first, with the time they were written; without permission they stay, unasked.
  func flush(_ api: RealAPI?) async {
    guard !demo, AIConsent.shared.allowed, let api, !sending, !outbox.isEmpty else { return }
    sending = true
    defer { sending = false }
    while let k = outbox.last {
      do {
        var body: [String: Any] = ["id": k.id, "title": k.title, "text": k.text, "createdAt": k.createdAt]
        body["source"] = k.source?.body
        body["remindAt"] = k.remindAt
        if let s = k.spaceId { body["spaceId"] = s; body["projectId"] = k.projectId ?? NSNull() } else if let w = k.within { body["within"] = w }
        let n = try await api.createNote(body)
        apply(note: n, deletedId: nil)
        for f in k.files where n.attachments?.contains(where: { $0.name == f.name && $0.size == f.size }) != true {
          let data = try Data(contentsOf: fileURL(k, f.name))
          apply(note: try await api.addFile(n.id, name: f.name, data: data, mime: f.mime ?? "application/octet-stream"), deletedId: nil)
        }
        withAnimation(.snappy) { discard(k, synced: true) }
      } catch {
        return
      }
    }
  }

  /// Later and Done chosen on a notification while the Mac was away, sent now.
  func flushReminders(_ api: RealAPI?) async {
    guard !demo, let api else { return }
    for n in await ReminderQueue.shared.flush(api) { apply(note: n, deletedId: nil) }
  }

  private func saveOutbox() {
    try? FileManager.default.createDirectory(at: Self.dir, withIntermediateDirectories: true)
    try? JSONEncoder().encode(outbox).write(to: Self.index, options: .atomic)
  }
}

/// Note photos and voice memos, fetched through the session once and kept in Caches.
@MainActor
final class NoteFiles {
  static let shared = NoteFiles()
  private let memory = NSCache<NSString, UIImage>()
  private let dir = URL.cachesDirectory.appending(path: "notes", directoryHint: .isDirectory)
  /// The demo: fixture photos are drawn, and files added to its notes stay in memory.
  var demo = false {
    didSet {
      memory.removeAllObjects()
      demoFiles = [:]
    }
  }
  var demoFiles: [String: Data] = [:]

  func data(_ noteId: String, _ name: String, api: RealAPI?) async -> Data? {
    if demo { return demoFiles["\(noteId)/\(name)"] ?? Fixtures.image(name) }
    // a note that waits for the Mac has its files on this iPhone only
    if let d = try? Data(contentsOf: JournalStore.waitingFile(noteId, name)) { return d }
    let url = dir.appending(path: noteId).appending(path: name)
    if let d = try? Data(contentsOf: url) { return d }
    guard let api, let d = try? await api.file(noteId, name) else { return nil }
    try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try? d.write(to: url)
    return d
  }

  func image(_ noteId: String, _ name: String, api: RealAPI?) async -> UIImage? {
    let key = "\(noteId)/\(name)" as NSString
    if let i = memory.object(forKey: key) { return i }
    guard let d = await data(noteId, name, api: api), let full = UIImage(data: d) else { return nil }
    let i = await full.byPreparingThumbnail(ofSize: CGSize(width: 900, height: 900)) ?? full
    memory.setObject(i, forKey: key)
    return i
  }
}
