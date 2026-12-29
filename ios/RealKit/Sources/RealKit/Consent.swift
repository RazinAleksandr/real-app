// Permission to send what you write, pick and record to your agents' AI services: asked once, before the first such
// thing leaves the iPhone. `AISharing` says which messages of a session need it; `RelayClient` holds those back until
// it is given, whatever screen they come from. Reading, pairing, notifications and marks don't need it.
import Foundation
import Observation

@MainActor
@Observable
public final class AIConsent {
  /// Goes up when what is sent, or the services it goes to, change: the app asks again.
  nonisolated public static let version = 1
  /// The app's one answer, for every computer.
  public static let shared = AIConsent()

  private static let key = "aiConsentVersion"
  @ObservationIgnored private let store: UserDefaults
  @ObservationIgnored private let version: Int
  private var given: Int
  public var allowed: Bool { given == version }

  /// Shows the question; its answer comes back in `answer`. Without one (tests, no screen) `ask` answers no.
  @ObservationIgnored public var onAsk: (() -> Void)?
  /// Allowed just now, in the question or in the settings: what waited can go.
  @ObservationIgnored public var onAllowed: (() -> Void)?
  @ObservationIgnored private var waiter: CheckedContinuation<Bool, Never>?

  public init(store: UserDefaults = .standard, version: Int = AIConsent.version) {
    self.store = store
    self.version = version
    given = store.integer(forKey: Self.key)
  }

  /// True at once when allowed; else asks and waits for the answer. While the question is open a second action gets
  /// no: only the one that asked goes on, once.
  public func ask() async -> Bool {
    if allowed { return true }
    guard waiter == nil, let onAsk else { return false }
    return await withCheckedContinuation { c in
      waiter = c
      onAsk()
    }
  }

  /// Allow or Not Now in the question.
  public func answer(_ yes: Bool) {
    if yes { allow() }
    let w = waiter
    waiter = nil
    w?.resume(returning: yes)
  }

  public func allow() {
    set(version)
    onAllowed?()
  }

  /// Nothing more is sent until it is allowed again.
  public func revoke() { set(0) }

  private func set(_ v: Int) {
    given = v
    store.set(v, forKey: Self.key)
  }
}

/// Which messages of a session carry something of yours to an AI, or have the computer send it to one. The calls that
/// don't are listed; anything else needs consent, so a call added later does too until it is listed here.
public enum AISharing {
  static func needsConsent(_ msg: WireMessage) -> Bool {
    switch msg.t {
    case "auth", "pair", "wso", "wsc": false
    case "wsm": msg.b64 != nil || !isPassive(msg.d ?? "")
    case "req": needsConsent(msg.m ?? "", msg.p ?? "", body: msg.b)
    default: true
    }
  }

  public static func needsConsent(_ method: String, _ path: String, body: String? = nil) -> Bool {
    // reading and deleting carry nothing of yours
    if method == "GET" || (method == "DELETE" && body == nil) { return false }
    let parts = path.prefix { $0 != "?" }.split(separator: "/").map(String.init)
    guard parts.count > 1, parts[0] == "api" else { return true }
    let json = body.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) } as? [String: Any] ?? [:]
    func has(_ key: String) -> Bool { (json[key] as? String)?.isEmpty == false }
    func only(_ keys: Set<String>) -> Bool { !json.isEmpty && keys.isSuperset(of: json.keys) }

    switch (method, parts.count, parts[1], parts[parts.count - 1]) {
    // this phone's notifications; the search, which the computer does itself; a folder trusted for an agent
    case ("POST", 3, "push", "apns"), ("POST", 3, "push", "test"), ("POST", 3, "agents", "search"), ("POST", 2, "trust", _): return false
    // a chat opened, started again, its files looked up
    case ("POST", 4, "agents", "seen"), ("POST", 4, "agents", "resume"), ("POST", 4, "agents", "paths"): return false
    // a chat with nothing written yet (its name goes along in the lists Real gives an AI)
    case ("POST", 2, "agents", _): return has("prompt") || has("name")
    case ("POST", 4, "agents", "branch"): return has("name")
    case ("PATCH", 3, "agents", _): return !only(["pinned", "archived"])
    // a Space closed to other Spaces or opened; its new name goes along in the lists Real gives an AI
    case ("PATCH", 3, "spaces", _): return !only(["closed"])
    // a note's reminder and place; where it went; its file on the computer
    case ("PATCH", 3, "notes", _): return !only(["remindAt", "spaceId", "projectId", "within"])
    case ("POST", 4, "notes", "work"), ("POST", 4, "notes", "suggested-files"): return false
    case ("POST", 4, "notes", "for-chat"): return has("text")
    // Proactive: Off, quiet hours, a kind wanted again; answers that send nothing
    case ("PUT", 3, "proactive", "level"): return json["level"] as? String != "off"
    case ("PUT", 3, "proactive", "quiet"), ("POST", 3, "proactive", "unmute"): return false
    case ("POST", 5, "proactive", "yes"): return json["edit"] as? Bool != true && !has("started")
    case ("POST", 5, "proactive", "no"), ("POST", 5, "proactive", "feedback"): return json["comment"] != nil
    case ("POST", 5, "proactive", "later"), ("POST", 5, "proactive", "seen"): return false
    default: return true
    }
  }

  /// What a terminal sends without anyone typing: its new size, a swipe as the mouse wheel, and its own answers to the
  /// program's questions (its kind, colours, where the cursor is). Keys, pastes and taps are not.
  public static func isPassive(_ text: String) -> Bool {
    passive.firstMatch(in: text, range: NSRange(location: 0, length: (text as NSString).length)) != nil
  }

  private static let passive: NSRegularExpression = {
    let end = #"(?:\x07|\x1B\\)"#
    let parts = [
      #"\x1B\[<6[45];\d+;\d+[Mm]"#, #"\x1B\[9[67];\d+;\d+M"#, #"\x1B\[M[`a][\s\S]{2}"#,  // the wheel: SGR, urxvt, X10
      #"\x1B\[[?>]?[\d;]*[cnt]"#, #"\x1B\[\??\d+;\d+(?:;\d+)?R"#, #"\x1B\[\??[\d;]*\$y"#, #"\x1B\[0\*\{"#,
      #"\x1B\](?:4;\d+|1\d);rgb:[0-9A-Fa-f/]+"# + end, #"\x1B\][Ll]"# + end,
      #"\x1BP[01]\$r[\d;:?<>= "'$|A-Za-z]{0,40}\x1B\\"#, #"\x1BP\d+!~[0-9A-Fa-f]*\x1B\\"#,
    ]
    let resize = #"\{"type":"resize","cols":\d+,"rows":\d+\}"#
    // the pattern is fixed: it compiles, or every check fails
    return try! NSRegularExpression(pattern: #"\A(?:"# + resize + "|(?:" + parts.joined(separator: "|") + #")+)\z"#)
  }()
}
