import RealKit
import SwiftTerm
import SwiftUI
import UIKit

/// A chat's terminal, as on the Mac (web terminals.js Session): SwiftTerm draws the screen the Mac's `/ws/term` sends
/// through the relay, and what you type goes back as keys. The view lives as long as the chat is open, so switching
/// Chat ↔ Terminal keeps the screen.
@MainActor
@Observable
final class TerminalSession: NSObject {
  enum Phase: Equatable {
    case idle, connecting, open
    /// 1000: the session ended or detached on the Mac; anything else: the connection dropped.
    case closed(Int)
  }

  let agentId: String
  private(set) var phase: Phase = .idle
  /// Something came from the Mac on this connection (until then: a spinner).
  private(set) var hasOutput = false
  /// The keyboard types straight into the terminal (it was tapped): the composer steps aside until it goes away.
  private(set) var typing = false

  @ObservationIgnored private var view: TerminalView?
  @ObservationIgnored private var socket: RelaySocket?
  @ObservationIgnored private var api: RealAPI?
  @ObservationIgnored private var size: (cols: Int, rows: Int)?
  @ObservationIgnored private var wanted = false
  @ObservationIgnored private var dark: Bool?
  /// The last output, for `waking` (web Session.tail).
  @ObservationIgnored private var tail = ""
  @ObservationIgnored private var fixture = false
  /// Typed while the app asks for permission to send: it goes once that is given.
  @ObservationIgnored private var held: String?

  init(agentId: String) { self.agentId = agentId }

  /// SwiftTerm's view, made once.
  func hostView() -> TerminalView {
    if let view { return view }
    let v = RealTerminalView(frame: CGRect(x: 0, y: 0, width: 360, height: 480), font: Self.font)
    v.terminalDelegate = self
    v.keyboardAppearance = .default
    v.onFocus = { [weak self] on in self?.typing = on }
    view = v
    return v
  }

  /// The web terminal's colors (terminals.js THEMES): VS Code dark, Solarized light.
  func apply(dark: Bool) {
    guard let view, self.dark != dark else { return }
    self.dark = dark
    let t = dark ? TermTheme.dark : TermTheme.light
    view.installColors(t.ansi.map(Self.color))
    view.nativeForegroundColor = UIColor(rgb: t.foreground)
    view.nativeBackgroundColor = UIColor(rgb: t.background)
    view.backgroundColor = UIColor(rgb: t.background)
    view.caretColor = UIColor(rgb: t.cursor)
    view.selectedTextBackgroundColor = UIColor(rgb: t.selection)
    view.keyboardAppearance = dark ? .dark : .light
  }

  // MARK: connection

  /// Show the chat's terminal; the socket opens once the view knows its size.
  func start(_ api: RealAPI?, fixture: Bool = false) {
    wanted = true
    self.fixture = fixture
    if let api { self.api = api }
    connectIfReady()
  }

  /// The chat closed: detach (the session keeps running on the Mac).
  func stop() {
    wanted = false
    socket?.close()
    socket = nil
    phase = .idle
  }

  /// Again after the relay came back, or after "Reconnect".
  func reconnect(_ api: RealAPI?) {
    guard wanted else { return }
    if case .open = phase, socket?.isClosed == false { return }
    if case .connecting = phase, socket?.isClosed == false { return }
    socket?.close()
    socket = nil
    start(api, fixture: fixture)
  }

  private func connectIfReady() {
    guard wanted, socket == nil, let size, phase != .open else { return }
    if fixture {
      feed(Data(Fixtures.terminal(agentId, cols: size.cols).utf8))
      phase = .open
      #if DEBUG
        if Fixtures.termKeys { _ = view?.becomeFirstResponder() }
      #endif
      return
    }
    guard let api else { return }
    // a new `claude attach` draws the whole screen again: start from a clean one (the theme stays)
    if hasOutput { view?.getTerminal().resetToInitialState() }
    phase = .connecting
    hasOutput = false
    tail = ""
    let s = api.terminal(agentId, cols: size.cols, rows: size.rows)
    s.onOpen = { [weak self] in self?.phase = .open }
    s.onData = { [weak self] data in self?.feed(data) }
    s.onClose = { [weak self, weak s] code in
      guard let self, let s, self.socket === s else { return }
      self.socket = nil
      self.phase = self.wanted ? .closed(code) : .idle
    }
    socket = s
  }

  private func feed(_ data: Data) {
    guard let view else { return }
    view.feed(byteArray: Self.drawable(data))
    if !hasOutput {
      hasOutput = true
      #if DEBUG
        if Fixtures.termScroll != 0, let v = view as? RealTerminalView {
          Task { @MainActor in
            try? await Task.sleep(for: .seconds(1))
            v.scrollWheel(Fixtures.termScroll, at: CGPoint(x: v.bounds.midX, y: v.bounds.midY))
          }
        }
      #endif
    }
    tail = String((tail + String(decoding: data, as: UTF8.self)).suffix(4000))
  }

  // MARK: input

  /// The keyboard goes away.
  func endTyping() { if typing { _ = view?.resignFirstResponder() } }

  /// A message from the composer, as web Session.submitText: a paste (bracketed when it has lines), then Enter.
  /// `files`: photos, files and notes on the Mac, each its own bracketed paste a moment apart first, as web
  /// pasteAttachments does: Claude Code and Codex turn an image into `[Image #1]` and read any other file (a note's
  /// file: Claude Code's `@~/…/note.md`). False: not open here (the caller sends it through the Mac's /send instead).
  func submit(_ text: String, files: [ChatAttachment] = [], codex: Bool = false) -> Bool {
    guard phase == .open, !waking, socket != nil || fixture else { return false }
    if fixture {
      // the demo: the message shows as typed, and what would happen with a Mac
      let typed = ChatAttachment.label(text, files).replacingOccurrences(of: "\n", with: "\r\n  ")
      feed(Data("\r\n\r\n\u{1B}[90m> \(typed)\u{1B}[0m\r\n\r\n\u{1B}[1m⏺\u{1B}[0m \(Fixtures.reply)\r\n".utf8))
      return true
    }
    Task { @MainActor [weak self] in
      let (steps, spaced) = ChatAttachment.steps(files, codex: codex)
      for step in steps {
        switch step {
        case .paste(let word):
          self?.send("\u{1B}[200~\(word)\u{1B}[201~")
          try? await Task.sleep(for: .milliseconds(250))
        case .type(let keys): self?.send(keys)
        }
      }
      let typed = spaced || codex || text.isEmpty ? text : " " + text
      if !typed.isEmpty { self?.send(typed.contains("\n") ? "\u{1B}[200~\(typed)\u{1B}[201~" : typed) }
      try? await Task.sleep(for: .milliseconds(60))
      self?.send("\r")
    }
    return true
  }

  /// A key from the composer's keys menu (Esc, arrows, Ctrl-C…).
  func key(_ sequence: String) -> Bool {
    guard phase == .open, socket != nil || fixture else { return false }
    send(sequence)
    return true
  }

  private func send(_ text: String) {
    socket?.send(text)
  }

  /// While a stopped session wakes, `claude attach` shows a preview with a prompt of its own; text typed there is lost.
  private var waking: Bool {
    let markers = ["Waking session", "Session is starting"]
    guard let i = markers.compactMap({ tail.range(of: $0, options: .backwards)?.upperBound }).max() else { return false }
    return !tail[i...].contains("\u{276F}")
  }

  /// Claude Code marks each step with ⏺ (U+23FA), which only the emoji font has on iOS (it draws as a box); ● (U+25CF)
  /// is what it draws on other systems. Same length in UTF-8, so it is swapped in place.
  static func drawable(_ data: Data) -> ArraySlice<UInt8> {
    var b = [UInt8](data)
    var i = 0
    while i + 2 < b.count {
      if b[i] == 0xE2, b[i + 1] == 0x8F, b[i + 2] == 0xBA {
        (b[i + 1], b[i + 2]) = (0x97, 0x8F)
        i += 3
      } else {
        i += 1
      }
    }
    return ArraySlice(b)
  }

  // MARK: theme

  static let font = UIFont.monospacedSystemFont(ofSize: 12, weight: .regular)

  private static func color(_ rgb: UInt32) -> SwiftTerm.Color {
    SwiftTerm.Color(red: UInt16((rgb >> 16) & 0xFF) * 257, green: UInt16((rgb >> 8) & 0xFF) * 257, blue: UInt16(rgb & 0xFF) * 257)
  }
}

extension TerminalSession: @preconcurrency TerminalViewDelegate {
  func sizeChanged(source: TerminalView, newCols: Int, newRows: Int) {
    guard newCols > 0, newRows > 0 else { return }
    let first = size == nil
    size = (newCols, newRows)
    if first {
      connectIfReady()
    } else if phase == .open {
      send(#"{"type":"resize","cols":\#(newCols),"rows":\#(newRows)}"#)
    }
  }

  func send(source: TerminalView, data: ArraySlice<UInt8>) {
    guard phase == .open, socket != nil else { return }
    let text = String(decoding: data, as: UTF8.self)
    if AIConsent.shared.allowed || AISharing.isPassive(text) { return send(text) }
    if held != nil {
      held? += text
      return
    }
    held = text
    Task {
      let yes = await AIConsent.shared.ask()
      if yes, let held { send(held) }
      held = nil
    }
  }

  func requestOpenLink(source: TerminalView, link: String, params: [String: String]) {
    if let url = URL(string: link), ["http", "https"].contains(url.scheme?.lowercased() ?? "") { UIApplication.shared.open(url) }
  }

  func clipboardCopy(source: TerminalView, content: Data) {
    if let s = String(data: content, encoding: .utf8) { UIPasteboard.general.string = s }
  }

  func setTerminalTitle(source: TerminalView, title: String) {}
  func hostCurrentDirectoryUpdate(source: TerminalView, directory: String?) {}
  func scrolled(source: TerminalView, position: Double) {}
  func bell(source: TerminalView) {}
  func iTermContent(source: TerminalView, content: ArraySlice<UInt8>) {}
  func rangeChanged(source: TerminalView, startY: Int, endY: Int) {}
}

/// SwiftTerm's view, where a finger scrolls full-screen apps too. Claude Code's full-screen mode draws on the alternate
/// screen (no scrollback to pan) and asks for the mouse; SwiftTerm would then send a pan as a mouse drag, which selects
/// text there. Here a vertical pan becomes mouse-wheel ticks instead (TerminalWheel), as a trackpad sends them on the
/// Mac. When the app does not ask for the mouse, the view scrolls its own scrollback as before.
final class RealTerminalView: TerminalView {
  private var wheel = TerminalWheel()
  private var coasting: Task<Void, Never>?
  private let panRules = WheelPanRules()

  override init(frame: CGRect, font: UIFont?) {
    super.init(frame: frame, font: font)
    let pan = UIPanGestureRecognizer(target: self, action: #selector(panned(_:)))
    panRules.view = self
    pan.delegate = panRules
    addGestureRecognizer(pan)
  }

  required init?(coder: NSCoder) { super.init(coder: coder) }

  /// The view took the keyboard (true) or gave it up.
  var onFocus: ((Bool) -> Void)?

  override func becomeFirstResponder() -> Bool {
    let ok = super.becomeFirstResponder()
    if ok { onFocus?(true) }
    return ok
  }

  override func resignFirstResponder() -> Bool {
    let ok = super.resignFirstResponder()
    if ok { onFocus?(false) }
    return ok
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil { onFocus?(false) }
  }

  /// The keyboard key at the end of SwiftTerm's key bar swaps the keyboard for a panel of function keys, so the keyboard
  /// only seemed to drop lower; here it puts the keyboard away, as its icon says.
  override func reloadInputViews() {
    if inputView != nil {
      inputView = nil
      _ = resignFirstResponder()
      return
    }
    super.reloadInputViews()
  }

  /// SwiftTerm adds its drag-as-mouse pan here; leaving it out keeps a pan a scroll. Taps still reach the app as clicks.
  override func mouseModeChanged(source: Terminal) {}

  /// The app asked for the mouse: a pan goes to it as the wheel.
  var wheelScrolls: Bool { getTerminal().mouseMode != .off }

  private var rowHeight: CGFloat { bounds.height / CGFloat(max(getTerminal().rows, 1)) }

  @objc private func panned(_ g: UIPanGestureRecognizer) {
    switch g.state {
    case .began:
      coasting?.cancel()
      wheel.reset()
    case .changed:
      let dy = g.translation(in: self).y
      g.setTranslation(.zero, in: self)
      scrollWheel(wheel.move(dy, rowHeight: rowHeight), at: g.location(in: self))
    case .ended:
      let at = g.location(in: self)
      let frames = TerminalWheel.coast(velocity: g.velocity(in: self).y, rowHeight: rowHeight)
      coasting = Task { @MainActor [weak self] in
        for n in frames {
          try? await Task.sleep(for: .seconds(TerminalWheel.frame))
          guard !Task.isCancelled, let self else { return }
          self.scrollWheel(n, at: at)
        }
      }
    default:
      break
    }
  }

  /// `ticks` wheel events at the cell under `point`: positive scrolls up (earlier lines), negative down.
  func scrollWheel(_ ticks: Int, at point: CGPoint) {
    guard ticks != 0, wheelScrolls else { return }
    let t = getTerminal()
    let col = min(max(Int(point.x / (bounds.width / CGFloat(max(t.cols, 1)))), 0), t.cols - 1)
    let row = min(max(Int((point.y - contentOffset.y) / rowHeight), 0), t.rows - 1)
    let flags = t.encodeButton(button: ticks > 0 ? 4 : 5, release: false, shift: false, meta: false, control: false)
    for _ in 0..<abs(ticks) { t.sendEvent(buttonFlags: flags, x: col, y: row) }
  }
}

/// When the wheel pan starts: the app asked for the mouse and the finger moves up or down more than sideways. It runs
/// beside SwiftTerm's own gestures (taps, long press to select).
private final class WheelPanRules: NSObject, UIGestureRecognizerDelegate {
  weak var view: RealTerminalView?

  func gestureRecognizerShouldBegin(_ g: UIGestureRecognizer) -> Bool {
    guard let view, view.wheelScrolls, let pan = g as? UIPanGestureRecognizer else { return false }
    let v = pan.velocity(in: view)
    return abs(v.y) > abs(v.x)
  }

  func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
    true
  }
}

/// The web terminal's two themes (web/src/terminals.js).
struct TermTheme {
  let background, foreground, cursor, selection: UInt32
  /// black red green yellow blue magenta cyan white, then the bright ones
  let ansi: [UInt32]

  static let dark = TermTheme(
    background: 0x1F1F1F, foreground: 0xCCCCCC, cursor: 0xAEAFAD, selection: 0x264F78,
    ansi: [
      0x000000, 0xCD3131, 0x0DBC79, 0xE5E510, 0x2472C8, 0xBC3FBC, 0x11A8CD, 0xE5E5E5,
      0x666666, 0xF14C4C, 0x23D18B, 0xF5F543, 0x3B8EEA, 0xD670D6, 0x29B8DB, 0xE5E5E5,
    ])
  static let light = TermTheme(
    background: 0xFDF6E3, foreground: 0x657B83, cursor: 0x657B83, selection: 0xD9D2BD,
    ansi: [
      0x073642, 0xDC322F, 0x859900, 0xB58900, 0x268BD2, 0xD33682, 0x2AA198, 0xEEE8D5,
      0x002B36, 0xCB4B16, 0x586E75, 0x657B83, 0x839496, 0x6C71C4, 0x93A1A1, 0xFDF6E3,
    ])

  static func background(dark: Bool) -> SwiftUI.Color { SwiftUI.Color(uiColor: UIColor(rgb: (dark ? Self.dark : Self.light).background)) }
}

extension UIColor {
  convenience init(rgb: UInt32) {
    self.init(red: CGFloat((rgb >> 16) & 0xFF) / 255, green: CGFloat((rgb >> 8) & 0xFF) / 255, blue: CGFloat(rgb & 0xFF) / 255, alpha: 1)
  }
}

/// The terminal in SwiftUI: the session's one view, in the current theme.
struct TerminalPane: UIViewRepresentable {
  let session: TerminalSession
  @Environment(\.colorScheme) private var scheme

  func makeUIView(context: Context) -> TerminalView {
    let v = session.hostView()
    session.apply(dark: scheme == .dark)
    return v
  }

  func updateUIView(_ view: TerminalView, context: Context) {
    session.apply(dark: scheme == .dark)
  }
}
