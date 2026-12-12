import Foundation

/// The chat's reply text on the phone: how a reply that arrives while you watch comes out, and the text Select Text
/// offers.
///
/// Claude Code writes a block of its answer to the transcript only when the block is complete, so a reply arrives
/// whole. It comes out the way Happy's iPhone app shows a reply arriving (its `TextReveal` and `RevealFocus`, from
/// Telegram's streaming bot replies): only the one newest message, never history or a burst, at least 40 characters a
/// second and out within half a second, so words that are already here never crawl out.
public enum ChatText {
  /// Seconds to show `count` characters: 40 a second for a few words, never more than half a second.
  public static func revealDuration(_ count: Int) -> Double {
    min(0.5, Double(count) / 40)
  }

  /// A new row in one update of the transcript: `assistant` and with text, it may come out as it arrives.
  public struct Arrival: Sendable {
    public let id: String
    public let revealable: Bool
    public init(id: String, revealable: Bool) {
      self.id = id
      self.revealable = revealable
    }
  }

  /// Which of one update's new rows comes out as it arrives: the only one, when it is the agent's text. Several rows
  /// at once (a reconnect's catch-up, a burst) show whole.
  public static func toReveal(_ arrived: [Arrival]) -> String? {
    arrived.count == 1 && arrived[0].revealable ? arrived[0].id : nil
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
