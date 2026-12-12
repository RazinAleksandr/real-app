// File paths in a chat's messages as links, the rules of web/src/filelinks.js: what looks like a path is a candidate
// (a "/" or a file extension, an optional :line:col; a whole inline code span or one-line code block, spaces and all;
// a quoted path with spaces; a Markdown link to file:// or to a path), the Mac says which exist (POST
// /api/agents/:id/paths, with the folders named in the same message as `bases`), and only those become links. The
// phone opens a file read-only (GET /api/files, inside a Space only) and makes no links of folders.
import Foundation

/// The Mac's answer for one text (server lib/files.js checkPaths).
public struct FileLink: Decodable, Sendable, Hashable, Identifiable {
  public let text: String
  public let path: String
  public let line: Int?
  public let col: Int?
  /// Inside a Space's folders: the phone can read it.
  public let space: Bool
  public let code: Bool?
  public let dir: Bool

  public var id: String { path + ":" + String(line ?? 0) }
  /// A folder is a link only in Real.app on the Mac; the phone has nothing to show for it.
  public var shown: Bool { !dir }
  public var name: String { (path as NSString).lastPathComponent }
  public var isMarkdown: Bool { ["md", "markdown", "mdx"].contains((path as NSString).pathExtension.lowercased()) }

  public init(text: String, path: String, line: Int? = nil, col: Int? = nil, space: Bool, code: Bool? = nil, dir: Bool = false) {
    (self.text, self.path, self.line, self.col, self.space, self.code, self.dir) = (text, path, line, col, space, code, dir)
  }
}

/// A Chat-view message's blocks, as MarkdownText draws them (the same split finds the paths in them).
public enum MarkdownBlock: Hashable, Sendable {
  case paragraph(String)
  case heading(String, Int)
  case item(String, String, Int)  // marker, text, indent
  case quote(String)
  case code(String)
  case table(String)

  public static func parse(_ text: String) -> [MarkdownBlock] {
    var out: [MarkdownBlock] = []
    var para: [String] = []
    var code: [String]?
    var table: [String] = []
    func flush() {
      if !para.isEmpty { out.append(.paragraph(para.joined(separator: "\n"))) }
      if !table.isEmpty { out.append(.table(table.joined(separator: "\n"))) }
      para = []
      table = []
    }
    for raw in text.split(separator: "\n", omittingEmptySubsequences: false) {
      let line = String(raw)
      let t = line.trimmingCharacters(in: .whitespaces)
      if t.hasPrefix("```") {
        if let c = code {
          out.append(.code(c.joined(separator: "\n")))
          code = nil
        } else {
          flush()
          code = []
        }
        continue
      }
      if code != nil {
        code!.append(line)
        continue
      }
      if t.isEmpty {
        flush()
        continue
      }
      if t.hasPrefix("|") {
        if !para.isEmpty { out.append(.paragraph(para.joined(separator: "\n"))); para = [] }
        table.append(t)
        continue
      }
      if let m = t.wholeMatch(of: #/(#{1,6})\s+(.+)/#) {
        flush()
        out.append(.heading(String(m.2), m.1.count))
        continue
      }
      if let m = line.wholeMatch(of: #/(\s*)([-*+]|\d+[.)])\s+(.+)/#) {
        flush()
        let marker = m.2.first?.isNumber == true ? String(m.2) : "•"
        out.append(.item(marker, String(m.3), min(m.1.count / 2, 3)))
        continue
      }
      if t.hasPrefix(">") {
        flush()
        out.append(.quote(String(t.drop { $0 == ">" || $0 == " " })))
        continue
      }
      para.append(line)
    }
    if let c = code { out.append(.code(c.joined(separator: "\n"))) }
    flush()
    return out
  }

  /// Inline Markdown as the Chat view reads it (bold, `code`, links), before any styling.
  public static func inline(_ s: String) -> AttributedString {
    (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
  }
}

public enum FileLinks {
  /// A candidate: its text and where it is (in Characters of the string it was found in, end exclusive).
  public struct Found: Hashable, Sendable {
    public let text: String
    public let start: Int
    public let end: Int
    public init(text: String, start: Int, end: Int) { (self.text, self.start, self.end) = (text, start, end) }
  }

  // A token: no spaces, quotes, brackets or the like. Trailing punctuation and a dangling ":" are not part of a path.
  private static let token = try! NSRegularExpression(pattern: #"[^\s'"`()<>\[\]{},;|]+"#)
  // A path in quotes or backticks may have spaces; an apostrophe inside a word (don't) opens nothing.
  private static let quoted = try! NSRegularExpression(pattern: #"(?<![\p{L}\p{N}])(['"`])([^'"`\n]{3,512}?)\1"#)
  private static let ext = try! NSRegularExpression(pattern: #"\.[A-Za-z][\w-]{0,11}$"#)

  private static func stripLine(_ t: String) -> String { t.replacingOccurrences(of: #"(?::\d+){0,2}$"#, with: "", options: .regularExpression) }
  private static func hasExt(_ t: String) -> Bool { ext.firstMatch(in: t, range: NSRange(t.startIndex..., in: t)) != nil }
  private static func lineAt(_ t: String) -> Bool { t.range(of: #":\d+$"#, options: .regularExpression) != nil }

  /// Text that may be a path as it is, spaces and all: a "/" or a file extension, no URL.
  public static func pathLike(_ t: String) -> Bool {
    let file = stripLine(t)
    return t.count >= 3 && t.count <= 512 && !t.contains("://") && !t.contains("\n") && !file.isEmpty && file != "/"
      && (file.contains("/") || hasExt(file))
  }

  private static func offset(_ s: String, _ r: NSRange) -> (Int, Int)? {
    guard let range = Range(r, in: s) else { return nil }
    let start = s.distance(from: s.startIndex, to: range.lowerBound)
    return (start, start + s[range].count)
  }

  /// What looks like a path in a piece of text: a token with a "/" (a folder may end with one) or a file extension,
  /// with an optional :line:col, and a quoted text with spaces that looks like a path. Candidates may overlap.
  public static func findPaths(_ s: String) -> [Found] {
    var out: [Found] = []
    let all = NSRange(s.startIndex..., in: s)
    for m in token.matches(in: s, range: all) {
      guard let (start, _) = offset(s, m.range), let r = Range(m.range, in: s) else { continue }
      var t = String(s[r])
      while t.range(of: #"[.:!?]+$"#, options: .regularExpression) != nil && !lineAt(t) {
        t = t.replacingOccurrences(of: #"[.:!?]+$"#, with: "", options: .regularExpression)
      }
      if t.hasPrefix("www.") || t.contains(where: { "*?$=".contains($0) }) || !pathLike(t) { continue }
      out.append(Found(text: t, start: start, end: start + t.count))
    }
    for m in quoted.matches(in: s, range: all) {
      guard let r = Range(m.range(at: 2), in: s), let (inner, _) = offset(s, m.range(at: 2)) else { continue }
      let raw = String(s[r])
      let t = raw.trimmingCharacters(in: .whitespaces)
      guard t.contains(where: \.isWhitespace), pathLike(t), let lead = raw.range(of: t) else { continue }
      let start = inner + raw.distance(from: raw.startIndex, to: lead.lowerBound)
      out.append(Found(text: t, start: start, end: start + t.count))
    }
    return out
  }

  /// The candidates that are links, without overlaps: the longest wins where two overlap.
  public static func pickHits(_ found: [Found], _ ok: [String: FileLink]) -> [Found] {
    let hits = found.filter { ok[$0.text]?.shown == true }.sorted { $0.start != $1.start ? $0.start < $1.start : $0.end > $1.end }
    var out: [Found] = []
    for f in hits {
      if let last = out.last, f.start < last.end {
        if f.end - f.start > last.end - last.start { out[out.count - 1] = f }
        continue
      }
      out.append(f)
    }
    return out
  }

  /// A Markdown link's target as a path to check: file:///… (this Mac only) or a path, absolute or relative; nil for
  /// any other protocol or an anchor in the page.
  public static func hrefPath(_ href: String) -> String? {
    if href.isEmpty || href.hasPrefix("#") { return nil }
    if href.lowercased().hasPrefix("file:") {
      guard let url = URL(string: href), url.host == nil || url.host == "" || url.host == "localhost" else { return nil }
      let p = url.path(percentEncoded: false)
      return p.isEmpty ? nil : p
    }
    if href.range(of: #"^(?:[a-zA-Z][a-zA-Z0-9+.-]*:|[/\\]{2})"#, options: .regularExpression) != nil { return nil }
    let bare = String(href.prefix { $0 != "?" && $0 != "#" })
    let p = bare.removingPercentEncoding ?? bare
    return p.isEmpty ? nil : p
  }

  /// The folders among found paths (no extension, or a "/" at the end): where the bare file names next to them may be.
  public static func namedFolders(_ found: [Found]) -> [String] {
    Array(Set(found.map(\.text).filter { $0.contains("/") && !lineAt($0) && ($0.hasSuffix("/") || !hasExt($0)) }).sorted().prefix(20))
  }

  /// A bare file name's answer depends on the folders named next to it.
  public static func isBare(_ t: String) -> Bool { !stripLine(t).contains("/") }

  // MARK: a message

  /// What a message asks the Mac: every candidate in its text (as the Chat view shows it) and in its links' targets,
  /// and the folders named in it.
  public static func request(_ text: String) -> (paths: [String], bases: [String]) {
    var found: [Found] = []
    var hrefs: [String] = []
    for block in MarkdownBlock.parse(text) {
      switch block {
      case .paragraph(let s), .heading(let s, _), .item(_, let s, _), .quote(let s):
        let a = MarkdownBlock.inline(s)
        for run in a.runs {
          let piece = String(a[run.range].characters)
          if let url = run.link {
            if let p = hrefPath(url.absoluteString) { hrefs.append(p) }
            continue
          }
          found += findPaths(piece) + whole(piece, code: run.inlinePresentationIntent?.contains(.code) == true)
        }
      case .code(let s):
        found += findPaths(s) + whole(s, code: true)
      case .table(let s):
        found += findPaths(s)
      }
    }
    var seen = Set<String>()
    let paths = (found.map(\.text) + hrefs).filter { seen.insert($0).inserted }
    return (paths, namedFolders(found))
  }

  /// A whole inline code span (or code block) is a candidate as it is, spaces and all.
  private static func whole(_ s: String, code: Bool) -> [Found] {
    guard code else { return [] }
    let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
    guard pathLike(t), let r = s.range(of: t) else { return [] }
    let start = s.distance(from: s.startIndex, to: r.lowerBound)
    return [Found(text: t, start: start, end: start + t.count)]
  }

  /// The URL a link carries in the text: the Chat view opens it itself.
  public static let scheme = "real-file"
  public static func url(_ text: String) -> URL {
    var c = URLComponents()
    c.scheme = scheme
    c.host = "open"
    c.queryItems = [URLQueryItem(name: "p", value: text)]
    return c.url!
  }
  public static func text(of url: URL) -> String? {
    guard url.scheme == scheme else { return nil }
    return URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "p" }?.value
  }

  /// The text with the paths the Mac knows as links (`real-file:` URLs); a Markdown link to a file that exists opens
  /// as a file link, and a `file:` link to one that does not opens nothing.
  public static func linked(_ input: AttributedString, _ ok: [String: FileLink], wholeCode: Bool = false) -> AttributedString {
    var a = input
    var marks: [(Range<AttributedString.Index>, URL?)] = []
    for run in a.runs {
      let piece = String(a[run.range].characters)
      if let href = run.link {
        if let p = hrefPath(href.absoluteString), ok[p]?.shown == true {
          marks.append((run.range, url(p)))
        } else if href.scheme?.lowercased() == "file" {
          marks.append((run.range, nil))
        }
        continue
      }
      let code = wholeCode || run.inlinePresentationIntent?.contains(.code) == true
      for f in pickHits(findPaths(piece) + whole(piece, code: code), ok) {
        let lo = a.characters.index(run.range.lowerBound, offsetBy: f.start)
        let hi = a.characters.index(run.range.lowerBound, offsetBy: f.end)
        marks.append((lo..<hi, url(f.text)))
      }
    }
    for (r, u) in marks { a[r].link = u }
    return a
  }
}

/// text → link per chat, asked in batches (the messages on screen at once). A bare file name's answer depends on the
/// folders named next to it, so it is remembered per set of bases.
@MainActor
public final class FileLinkCache {
  public typealias Fetch = @MainActor (_ agentId: String, _ paths: [String], _ bases: [String]) async throws -> [FileLink]
  private let fetch: Fetch
  private var known: [String: FileLink?] = [:]
  private var waiting: [String: (agentId: String, bases: [String], texts: Set<String>, done: [CheckedContinuation<Void, Never>])] = [:]

  public init(fetch: @escaping Fetch) { self.fetch = fetch }

  private func key(_ agentId: String, _ bases: String, _ text: String) -> String {
    "\(agentId)\n\(FileLinks.isBare(text) ? bases : "")\n\(text)"
  }

  /// The links among `paths` (text → link); none when the Mac can't be asked now (asked again next time).
  public func links(_ agentId: String, paths: [String], bases: [String]) async -> [String: FileLink] {
    let basesKey = bases.joined(separator: "\n")
    let need = paths.filter { known[key(agentId, basesKey, $0)] == nil }
    if !need.isEmpty {
      let wk = "\(agentId)\n\(basesKey)"
      await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
        if waiting[wk] == nil {
          waiting[wk] = (agentId, bases, [], [])
          Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(30))
            await self.flush(wk, basesKey)
          }
        }
        waiting[wk]!.texts.formUnion(need)
        waiting[wk]!.done.append(c)
      }
    }
    var out: [String: FileLink] = [:]
    for p in paths { if let l = known[key(agentId, basesKey, p)] ?? nil { out[p] = l } }
    return out
  }

  private func flush(_ wk: String, _ basesKey: String) async {
    guard let w = waiting.removeValue(forKey: wk) else { return }
    let texts = Array(w.texts)
    do {
      var links: [FileLink] = []
      for start in stride(from: 0, to: texts.count, by: 200) {
        links += try await fetch(w.agentId, Array(texts[start..<min(start + 200, texts.count)]), w.bases)
      }
      if known.count > 5000 { known.removeAll() }
      for t in texts { known[key(w.agentId, basesKey, t)] = .some(nil) }
      for l in links { known[key(w.agentId, basesKey, l.text)] = .some(l) }
    } catch {
      // Not now (offline, the chat gone): no links, and asked again next time.
    }
    w.done.forEach { $0.resume() }
  }
}
