import Foundation

/// A finger on the chat's terminal, as mouse-wheel ticks. Full-screen terminal apps (Claude Code's full-screen mode)
/// draw on the alternate screen, which has no scrollback, and scroll their own history on mouse-wheel events, the way
/// a trackpad sends them on the Mac. A swipe becomes the same: one tick per row the finger travels (the app speeds up
/// long runs itself), then a few more while the swipe coasts after the finger lifts.
public struct TerminalWheel: Sendable {
  /// Travel not sent yet: less than a row.
  private var carried: Double = 0

  public init() {}

  /// The finger moved `dy` points (down is positive) over rows `rowHeight` tall. Returns the ticks to send: positive
  /// is wheel up (earlier lines, so the text follows the finger), negative wheel down.
  public mutating func move(_ dy: Double, rowHeight: Double) -> Int {
    guard rowHeight > 0 else { return 0 }
    carried += dy
    let ticks = Int(carried / rowHeight)
    carried -= Double(ticks) * rowHeight
    return ticks
  }

  /// A new touch starts from nothing.
  public mutating func reset() { carried = 0 }

  /// One frame of coasting, in seconds.
  public static let frame = 1.0 / 60

  /// After the finger lifts at `velocity` points per second: the ticks to send in each following frame, slowing down
  /// like a scroll view does. A slow lift does not coast; a fast one stops after `maxTicks`.
  public static func coast(velocity: Double, rowHeight: Double, maxTicks: Int = 40) -> [Int] {
    guard rowHeight > 0, abs(velocity) >= 300 else { return [] }
    var v = velocity
    var wheel = TerminalWheel()
    var frames: [Int] = []
    var sent = 0
    while abs(v) >= 60, sent < maxTicks {
      var n = wheel.move(v * frame, rowHeight: rowHeight)
      n = n.signum() * min(abs(n), maxTicks - sent)
      sent += abs(n)
      frames.append(n)
      v *= 0.95
    }
    while frames.last == 0 { frames.removeLast() }
    return frames
  }
}
