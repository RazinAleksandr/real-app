import Foundation

/// The chat's reply text on the phone: a reply that arrives whole is shown as if typed (Claude Code writes a block of
/// its answer to the transcript only when the block is complete), and the text Select Text offers.
public enum ChatText {
  /// Seconds to show `count` characters: about 600 a second (a fast model's pace), at least 0.25 s, at most 1.6 s, so
  /// a long reply does not keep you waiting for what is already there.
  public static func revealDuration(_ count: Int) -> Double {
    min(1.6, max(0.25, Double(count) / 600))
  }

  /// What of `text` is on screen `elapsed` seconds after it arrived: whole words only, all of it once the time is up.
  public static func revealed(_ text: String, elapsed: Double) -> String {
    let total = revealDuration(text.count)
    guard elapsed < total else { return text }
    guard elapsed > 0 else { return "" }
    let n = Int(Double(text.count) * elapsed / total)
    let cut = text.index(text.startIndex, offsetBy: n)
    // back to the end of the last whole word, so no word shows half typed
    let head = text[..<cut]
    if cut < text.endIndex, !text[cut].isWhitespace, let space = head.lastIndex(where: \.isWhitespace) {
      return String(text[..<space])
    }
    return String(head)
  }

  /// The text of a message for Select Text: as written, without the ``` lines around code blocks.
  public static func forSelection(_ text: String) -> String {
    text.split(separator: "\n", omittingEmptySubsequences: false)
      .filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("```") }
      .joined(separator: "\n")
      .trimmingCharacters(in: .whitespacesAndNewlines)
  }
}
