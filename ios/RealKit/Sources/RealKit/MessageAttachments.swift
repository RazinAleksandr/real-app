// What a chat's message carries beside its words, as the Mac's web page has it (web/src/attachments.js): AJournal
// notes by their files, pictures and files by their paths. The phone names them the same way when it sends, and shows
// them as chips in the messages sent.
import Foundation

public enum MessageAttachments {
  /// A path as a terminal takes it, as the Mac pastes a dropped file (web quotePath): as it is when it has no spaces
  /// or quotes, else in single quotes.
  public static func quoted(_ path: String) -> String {
    path.range(of: #"^[\w@%+=:,./-]+$"#, options: .regularExpression) != nil
      ? path : "'" + path.replacingOccurrences(of: "'", with: #"'\''"#) + "'"
  }

  /// How a note's file is named in a message: `@~/…/note.md` in Claude Code, which reads the file into the message as
  /// it is sent; the path in Codex, which reads it itself. A path with spaces goes in whole, in quotes.
  public static func noteWord(chatPath: String, path: String, codex: Bool) -> String {
    let plain = chatPath.range(of: #"^[\w@%+=:,./~-]+$"#, options: .regularExpression) != nil ? chatPath : nil
    if codex { return plain ?? quoted(path) }
    return plain.map { "@" + $0 } ?? "@\"\(path)\""
  }

  /// A note's file in a message: `<ORBIT_HOME>/journal/<id>/note.md` or `…/excerpts/<hash>.md`, with Claude Code's "@".
  static let noteRef = try! NSRegularExpression(pattern: #"@?(?:~|/)[^\s'"`]*/journal/([A-Za-z0-9-]{1,40})/(note|excerpts/([0-9a-f]{6,16}))\.md"#)
  static let imageExt = #"\.(png|jpe?g|gif|webp|heic|heif|avif|bmp|tiff?)$"#

  public static func isImagePath(_ p: String) -> Bool { p.range(of: imageExt, options: [.regularExpression, .caseInsensitive]) != nil }

  public enum Chip: Equatable, Sendable {
    /// A note's file (`excerpt`: words of it), with the number of its own pictures sent beside it.
    case note(id: String, excerpt: Bool, images: Int)
    /// `[Image #1]`, or a picture's file name.
    case image(String)
    case file(String)
  }

  public enum Part: Equatable, Sendable {
    case text(String)
    case note(id: String, excerpt: Bool)
  }

  /// A message as sent → the attachments at its start (as chips) and the rest, where a note's reference is a chip too.
  /// At the start: notes' references (and the pictures of the note before them), Claude Code's `[Image #1]`, and
  /// pictures' and uploaded files' paths, bare or in quotes.
  public static func split(_ text: String) -> (chips: [Chip], parts: [Part]) {
    var chips: [Chip] = []
    var rest = Substring(text)
    while true {
      rest = rest.drop(while: \.isWhitespace)
      guard let word = firstWord(rest) else { break }
      let unq = word.count > 1 && (word.first == "'" || word.first == "\"") ? String(word.dropFirst().dropLast()) : word
      if let r = noteAt(word) {
        chips.append(.note(id: r.id, excerpt: r.excerpt, images: 0))
      } else if case .note(let id, let ex, let n)? = chips.last, unq.contains("/journal/\(id)/"), !unq.hasSuffix(".md") {
        chips[chips.count - 1] = .note(id: id, excerpt: ex, images: n + 1)
      } else if word.range(of: #"^\[Image #\d+\]$"#, options: .regularExpression) != nil {
        chips.append(.image(String(word.dropFirst().dropLast())))
      } else if unq.hasPrefix("/") || unq.hasPrefix("~"), isImagePath(unq) || unq.contains("/uploads/") {
        let name = (unq as NSString).lastPathComponent
        chips.append(isImagePath(unq) ? .image(name) : .file(name))
      } else {
        break
      }
      rest = rest.dropFirst(word.count)
    }
    let s = String(rest).trimmingCharacters(in: .whitespacesAndNewlines)
    var parts: [Part] = []
    var last = s.startIndex
    for m in noteRef.matches(in: s, range: NSRange(s.startIndex..., in: s)) {
      guard let r = Range(m.range, in: s), let id = Range(m.range(at: 1), in: s) else { continue }
      if r.lowerBound > last { parts.append(.text(String(s[last..<r.lowerBound]))) }
      parts.append(.note(id: String(s[id]), excerpt: m.range(at: 3).location != NSNotFound))
      last = r.upperBound
    }
    if last < s.endIndex { parts.append(.text(String(s[last...]))) }
    return (chips, parts)
  }

  /// The next word: in quotes, `[Image #1]`, or up to a space.
  private static func firstWord(_ s: Substring) -> String? {
    guard let c = s.first else { return nil }
    if c == "'" || c == "\"", let end = s.dropFirst().firstIndex(of: c) { return String(s[...end]) }
    if s.hasPrefix("[Image #"), let end = s.firstIndex(of: "]") { return String(s[...end]) }
    return String(s.prefix(while: { !$0.isWhitespace }))
  }

  /// The word is a note's reference, whole.
  private static func noteAt(_ word: String) -> (id: String, excerpt: Bool)? {
    let ns = NSRange(word.startIndex..., in: word)
    guard let m = noteRef.firstMatch(in: word, range: ns), m.range == ns, let id = Range(m.range(at: 1), in: word) else { return nil }
    return (String(word[id]), m.range(at: 3).location != NSNotFound)
  }
}
