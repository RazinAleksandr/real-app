import RealKit
import SwiftUI
import UniformTypeIdentifiers

/// A photo, a file or an AJournal note for the message being written. A photo or file goes to the Mac as soon as it
/// is picked (`/api/uploads`), so Send has only the path to paste, as a file dropped on the Mac's terminal: Claude Code
/// and Codex attach an image (`[Image #1]`) and read any other file at its path. A note goes in as its file, which the
/// Mac writes (`/api/notes/:id/for-chat`), as the Mac's own Add to chat does (web attachments.js).
struct ChatAttachment: Identifiable {
  let id = UUID()
  /// The file's name on the Mac's side (a photo gets `photo-<time>-<n>.jpg`); a note's title.
  let name: String
  /// A photo's thumbnail (a note's first picture); nil for a file.
  var thumb: UIImage?
  var path: String?
  var failed = false
  /// An AJournal note: its file's path as a chat names it, its pictures on the Mac (sent beside it), its voice notes.
  var note: NoteRef?

  struct NoteRef {
    let id: String
    var chatPath: String?
    let images: [String]
    let voices: Int
  }

  var isImage: Bool { thumb != nil && note == nil }

  /// A note, waiting for its file's path from the Mac (the demo makes one up).
  static func note(_ n: Note, demo: Bool) -> ChatAttachment {
    let first = (n.title ?? "").isEmpty ? (n.text ?? "").split(separator: "\n").first.map(String.init) ?? "" : n.title ?? ""
    let title = first.trimmingCharacters(in: .whitespaces)
    let images = n.images.compactMap { $0.path ?? (demo ? "/Users/dev/.config/orbit/journal/\(n.id)/\($0.name)" : nil) }
    var a = ChatAttachment(name: title.isEmpty ? "Untitled note" : title, thumb: nil, note: NoteRef(id: n.id, images: images, voices: n.voices.count))
    if demo {
      a.path = "/Users/dev/.config/orbit/journal/\(n.id)/note.md"
      a.note?.chatPath = "~/.config/orbit/journal/\(n.id)/note.md"
    }
    return a
  }

  /// What it adds to a message: a note's reference and its pictures' paths, a photo's or file's path.
  func words(codex: Bool) -> [String] {
    guard let path else { return [] }
    guard let note else { return [MessageAttachments.quoted(path)] }
    return [MessageAttachments.noteWord(chatPath: note.chatPath ?? path, path: path, codex: codex)] + note.images.map(MessageAttachments.quoted)
  }

  /// "Note · 2 images · 1 voice note" under a note's title.
  var noteLine: String {
    guard let note else { return "" }
    var out = ["Note"]
    if !note.images.isEmpty { out.append(note.images.count == 1 ? "1 image" : "\(note.images.count) images") }
    if note.voices > 0 { out.append(note.voices == 1 ? "1 voice note" : "\(note.voices) voice notes") }
    return out.joined(separator: " · ")
  }

  /// At most 10 per message, and 30 MB each (the Mac's limit for an upload, server/lib/uploads.js).
  static let most = 10
  static let maxBytes = 30 * 1024 * 1024

  /// A JPEG no larger than 2048 px on its long side: what the agent needs, and quick through the relay.
  static func jpeg(_ data: Data) -> (Data, UIImage)? {
    guard let image = UIImage(data: data) else { return nil }
    let long = max(image.size.width, image.size.height)
    let scaled: UIImage
    if long > 2048 {
      let k = 2048 / long
      let size = CGSize(width: (image.size.width * k).rounded(), height: (image.size.height * k).rounded())
      let format = UIGraphicsImageRendererFormat()
      format.scale = 1
      scaled = UIGraphicsImageRenderer(size: size, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
    } else {
      scaled = image
    }
    guard let jpeg = scaled.jpegData(compressionQuality: 0.8) else { return nil }
    return (jpeg, scaled)
  }

  static func mime(_ name: String) -> String {
    UTType(filenameExtension: (name as NSString).pathExtension)?.preferredMIMEType ?? "application/octet-stream"
  }

  /// "[Image #1] [report.pdf] text": how the message reads in the chat until the transcript has it (a note: its
  /// reference, which the bubble shows as a chip).
  static func label(_ text: String, _ items: [ChatAttachment]) -> String {
    var n = 0
    let marks = items.map { a -> String in
      if a.note != nil { return a.words(codex: false).joined(separator: " ") }
      if a.isImage {
        n += 1
        return "[Image #\(n)]"
      }
      return "[\(a.name)]"
    }
    return (marks + [text]).filter { !$0.isEmpty }.joined(separator: " ")
  }

  /// The path as a shell word, as the Mac pastes a dropped file (web terminals.js quotePath).
  static func quoted(_ path: String) -> String { MessageAttachments.quoted(path) }

  /// The steps that put the attachments into a chat's input, as the Mac's terminal does (web pasteAttachments): each
  /// its own bracketed paste; a note's reference with a space after it (it closes Claude Code's "@" file list). Claude
  /// Code puts no space after `[Image #1]`, so one is typed before what follows it; Codex adds its own.
  static func steps(_ items: [ChatAttachment], codex: Bool) -> (steps: [Step], spaced: Bool) {
    var out: [Step] = []
    var spaced = true
    for a in items {
      for (k, word) in a.words(codex: codex).enumerated() {
        if a.note != nil && k == 0 {
          out.append(.paste((spaced ? "" : " ") + word + " "))
          spaced = true
        } else {
          if !spaced && !codex { out.append(.type(" ")) }
          out.append(.paste(word))
          spaced = codex
        }
      }
    }
    return (out, spaced)
  }

  enum Step: Equatable {
    case paste(String)
    case type(String)
  }
}

/// The attachments above the composer: a photo's thumbnail or a file's name, each with a spinner while it goes to the
/// Mac, and × to take it out.
struct ChatAttachmentStrip: View {
  @Binding var items: [ChatAttachment]

  var body: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: 8) {
        ForEach(items) { a in
          tile(a)
            .frame(height: 64)
            .clipShape(.rect(cornerRadius: 12))
            .overlay {
              if a.failed {
                Image(systemName: "exclamationmark.triangle.fill")
                  .foregroundStyle(.white, Theme.failed)
                  .font(.title3)
              } else if a.path == nil {
                ProgressView().tint(a.isImage ? .white : .secondary)
              }
            }
            .overlay(alignment: .topTrailing) {
              Button {
                withAnimation(.snappy) { items.removeAll { $0.id == a.id } }
              } label: {
                Image(systemName: "xmark.circle.fill")
                  .font(.system(size: 20))
                  .foregroundStyle(.white, .black.opacity(0.6))
              }
              .padding(3)
              .accessibilityLabel(a.isImage ? "Remove Photo" : "Remove \(a.name)")
            }
            .transition(.scale.combined(with: .opacity))
        }
      }
      .padding(.horizontal, 16)
      .padding(.top, 4)
    }
  }

  @ViewBuilder private func tile(_ a: ChatAttachment) -> some View {
    if a.note != nil {
      // a note: its first picture (or the Journal's book), its title, and what it carries
      HStack(spacing: 10) {
        Group {
          if let thumb = a.thumb {
            Image(uiImage: thumb).resizable().scaledToFill()
          } else {
            Image(systemName: "book.closed").font(.title3).foregroundStyle(.secondary)
          }
        }
        .frame(width: 44, height: 44)
        .background(.fill.secondary)
        .clipShape(.rect(cornerRadius: 8))
        .overlay(alignment: .bottomTrailing) {
          if a.thumb != nil {
            Image(systemName: "book.closed.fill")
              .font(.system(size: 9, weight: .semibold))
              .padding(4)
              .background(.regularMaterial, in: .circle)
              .offset(x: 4, y: 4)
          }
        }
        VStack(alignment: .leading, spacing: 2) {
          Text(a.name).font(.footnote.weight(.semibold)).lineLimit(1)
          Text(a.noteLine).font(.caption).foregroundStyle(.secondary).lineLimit(1)
        }
        .frame(maxWidth: 150, alignment: .leading)
      }
      .padding(.leading, 10)
      .padding(.trailing, 28)
      .frame(maxHeight: .infinity)
      .background(.fill.tertiary)
    } else if let thumb = a.thumb {
      Image(uiImage: thumb).resizable().scaledToFill().frame(width: 64)
    } else {
      HStack(spacing: 8) {
        Image(systemName: "doc.fill").font(.title3).foregroundStyle(.secondary)
        Text(a.name).font(.footnote.weight(.medium)).lineLimit(2).frame(maxWidth: 130, alignment: .leading)
      }
      .padding(.leading, 12)
      .padding(.trailing, 28)
      .frame(maxHeight: .infinity)
      .background(.fill.tertiary)
    }
  }
}
