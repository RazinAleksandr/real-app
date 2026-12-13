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
/// (the outbox, sent when the session is back).
@MainActor
@Observable
final class JournalStore {
  private(set) var notes: [Note] = []
  private(set) var loaded = false
  /// Written on this iPhone while the Mac was away; sent, with their files, when it is back.
  private(set) var outbox: [Kept] = []
  private(set) var sending = false

  struct Kept: Codable, Identifiable, Hashable {
    let id: String
    var title: String
    var text: String
    var spaceId: String?
    var projectId: String?
    var within: String?
    var dictation: Bool?
    var cancelRequested: Bool?
    var transferStarted: Bool?
    let createdAt: Double
    var files: [Note.Attachment]
    var source: Note.Source?
    var note: Note {
      Note(id: id, title: title, text: text, createdAt: createdAt, spaceId: spaceId ?? within, projectId: projectId, attachments: files, source: source)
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
  }

  func load(_ api: RealAPI?) async {
    guard !demo, let api, let list = try? await api.notes() else { return }
    withAnimation(.snappy) { set(list) }
  }

  /// A `note` event from the Mac: a saved note, or the id of a deleted one.
  func apply(note: Note?, deletedId: String?) {
    withAnimation(.snappy) {
      if let id = deletedId {
        JournalReminders.remove(id)
        JournalNotificationInbox.clear(id, host: demo ? Fixtures.pairing.hostId : MachineStore.load().first?.pairing.hostId)
        notes.removeAll { $0.id == id }
      } else if let note {
        let host = demo ? Fixtures.pairing.hostId : MachineStore.load().first?.pairing.hostId
        if JournalNotificationInbox.cached(note.id, host: host) != nil { JournalNotificationInbox.cache(note, host: host) }
        if let i = notes.firstIndex(where: { $0.id == note.id }) { notes[i] = note } else { notes.insert(note, at: 0) }
        notes.sort { $0.createdAt > $1.createdAt }
      }
    }
  }

  func note(_ id: String) -> Note? {
    notes.first { $0.id == id } ?? outbox.first { $0.id == id }?.note
  }

  // MARK: saving

  /// A new note: to the Mac now, or kept here until it is reachable. Returns an error to show, or nil.
  func create(id: String = UUID().uuidString, source: Note.Source? = nil, title: String, text: String, place: NotePlace, files: [NewFile], api: RealAPI?, ready: Bool) async -> String? {
    let createdAt = Date().timeIntervalSince1970 * 1000
    if demo {
      for f in files { NoteFiles.shared.demoFiles["\(id)/\(f.name)"] = f.data }
      // Auto lands in the first Space the demo has, as the Mac's Auto would pick one
      let space = place.spaceId ?? "northwind"
      var project: String?
      if case .project(_, let p) = place { project = p }
      apply(
        note: Note(
          id: id, title: title, text: text, createdAt: createdAt, spaceId: space, projectId: project,
          placedBy: place == .auto ? "auto" : "user", attachments: files.map { Note.Attachment(name: $0.name, kind: $0.kind, mime: $0.mime) }, source: source),
        deletedId: nil)
      return nil
    }
    if ready, let api {
      var created: Note?
      do {
        var body = place.createBody
        body["id"] = id
        body["source"] = source?.body
        body["createdAt"] = createdAt
        body["title"] = title
        body["text"] = text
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
      try keep(id: id, source: source, title: title, text: text, place: place, files: files, createdAt: createdAt)
      return nil
    } catch { return error.localizedDescription }
  }

  /// Keep the audio before attempting a network transfer. The same note id is used after a reconnect.
  func dictate(id: String, place: NotePlace, file: NewFile, api: RealAPI?, ready: Bool) async throws {
    if demo {
      _ = await create(id: id, title: "Voice recording", text: "", place: place, files: [file], api: nil, ready: false)
      Fixtures.dictatedTopics(id: id, store: self)
      return
    }
    try keep(id: id, source: nil, title: "Voice recording", text: "", place: place, files: [file],
             createdAt: Date().timeIntervalSince1970 * 1000, dictation: true)
    if ready { await flush(api) }
  }

  func cancelDictation(_ id: String, api: RealAPI?, ready: Bool) async throws {
    if let i = outbox.firstIndex(where: { $0.id == id && $0.dictation == true }) {
      if outbox[i].transferStarted != true { discard(outbox[i]); return }
      outbox[i].cancelRequested = true
      saveOutbox()
      if ready { await flush(api) }
      return
    }
    guard let api, ready else { throw URLError(.notConnectedToInternet) }
    try await api.cancelDictation(id)
    apply(note: nil, deletedId: id)
  }

  /// Changes to a note on the Mac: words, place, files added and removed.
  func update(_ note: Note, title: String, text: String, place: NotePlace?, add: [NewFile], remove: [String], api: RealAPI?) async
    -> String?
  {
    if let index = outbox.firstIndex(where: { $0.id == note.id }) {
      if sending { return "Your entry is syncing. Try saving again shortly." }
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
      return nil
    }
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

  func delete(_ note: Note, api: RealAPI?) async {
    if let k = outbox.first(where: { $0.id == note.id }) { discard(k); return }
    if demo { return apply(note: nil, deletedId: note.id) }
    guard let api else { return }
    if (try? await api.deleteNote(note.id)) != nil { apply(note: nil, deletedId: note.id) }
  }

  func placeAutomatically(_ note: Note, api: RealAPI?) async {
    guard let api, let n = try? await api.placeNote(note.id) else { return }
    apply(note: n, deletedId: nil)
  }

  // MARK: outbox

  private func keep(id: String, source: Note.Source?, title: String, text: String, place: NotePlace, files: [NewFile], createdAt: Double, dictation: Bool = false) throws {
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
    k.dictation = dictation ? true : nil
    let list = [k] + outbox
    try JSONEncoder().encode(list).write(to: Self.index, options: .atomic)
    withAnimation(.snappy) { outbox = list }
  }

  func fileURL(_ kept: Kept, _ name: String) -> URL { Self.dir.appending(path: kept.id).appending(path: name) }

  func discard(_ kept: Kept, synced: Bool = false) {
    if !synced {
      JournalReminders.remove(kept.id)
      JournalNotificationInbox.clear(kept.id, host: MachineStore.load().first?.pairing.hostId)
    }
    try? FileManager.default.removeItem(at: Self.dir.appending(path: kept.id))
    outbox.removeAll { $0.id == kept.id }
    saveOutbox()
  }

  /// Sends the kept notes, oldest first, with the time they were written.
  func flush(_ api: RealAPI?) async {
    guard !demo, let api, !sending, !outbox.isEmpty else { return }
    sending = true
    defer { sending = false }
    while let k = outbox.last {
      do {
        if k.cancelRequested == true {
          do { try await api.cancelDictation(k.id) }
          catch let error as APIError where error.status == 409 { /* Already published before cancellation reached the Mac. */ }
          discard(k, synced: true)
          continue
        }
        if k.dictation == true, k.transferStarted != true, let i = outbox.firstIndex(where: { $0.id == k.id }) {
          outbox[i].transferStarted = true
          saveOutbox()
        }
        var body: [String: Any] = ["id": k.id, "title": k.title, "text": k.text, "createdAt": k.createdAt]
        body["source"] = k.source?.body
        body["dictation"] = k.dictation
        if let s = k.spaceId { body["spaceId"] = s; body["projectId"] = k.projectId ?? NSNull() } else if let w = k.within { body["within"] = w }
        let n = try await api.createNote(body)
        apply(note: n, deletedId: nil)
        for f in k.files {
          if outbox.first(where: { $0.id == k.id })?.cancelRequested == true { break }
          if n.attachments?.contains(where: { $0.name == f.name && $0.size == f.size }) != true {
            let data = try Data(contentsOf: fileURL(k, f.name))
            apply(note: try await api.addFile(n.id, name: f.name, data: data, mime: f.mime ?? "application/octet-stream"), deletedId: nil)
          }
        }
        if outbox.first(where: { $0.id == k.id })?.cancelRequested == true { continue }
        withAnimation(.snappy) { discard(k, synced: true) }
      } catch {
        return
      }
    }
  }

  private func saveOutbox() {
    try? FileManager.default.createDirectory(at: Self.dir, withIntermediateDirectories: true)
    try? JSONEncoder().encode(outbox).write(to: Self.index, options: .atomic)
  }

  // MARK: insights (web Journal.jsx)

  /// Weeks in a row (Monday first) with a note, counting from this week, or from last week while this one is empty.
  var streak: Int {
    var cal = Calendar(identifier: .gregorian)
    cal.firstWeekday = 2
    let weeks = Set(allDates.compactMap { cal.dateInterval(of: .weekOfYear, for: $0)?.start })
    guard var week = cal.dateInterval(of: .weekOfYear, for: .now)?.start else { return 0 }
    if !weeks.contains(week) { week = cal.date(byAdding: .weekOfYear, value: -1, to: week) ?? week }
    var n = 0
    while weeks.contains(week) {
      n += 1
      week = cal.date(byAdding: .weekOfYear, value: -1, to: week) ?? week
    }
    return n
  }

  var entriesThisYear: Int { allDates.filter { Calendar.current.isDate($0, equalTo: .now, toGranularity: .year) }.count }

  var daysThisYear: Int {
    Set(allDates.filter { Calendar.current.isDate($0, equalTo: .now, toGranularity: .year) }.map { Calendar.current.startOfDay(for: $0) }).count
  }

  private var allDates: [Date] { notes.map(\.date) + outbox.map { Date(timeIntervalSince1970: $0.createdAt / 1000) } }

  func count(space: String) -> Int { notes.filter { $0.spaceId == space }.count }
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
