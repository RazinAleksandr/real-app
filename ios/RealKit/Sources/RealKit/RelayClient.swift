// The phone side of the Real relay, as web/src/relay.js: one WebSocket to the relay, a Noise NK handshake against the
// Mac's key from the QR code, then the device token (or, the first time, the one-time secret), then HTTP requests and
// WebSockets multiplexed inside the encrypted session. The relay sees only ciphertext.
import Foundation
import Observation

/// What the app keeps (in the Keychain) after the first pairing.
public struct Pairing: Codable, Sendable, Equatable {
  public var base: URL
  public var hostId: String
  public var key: Data
  public var token: String
  public var mac: String?
  public var deviceId: String?

  public init(base: URL, hostId: String, key: Data, token: String, mac: String? = nil, deviceId: String? = nil) {
    self.base = base
    self.hostId = hostId
    self.key = key
    self.token = token
    self.mac = mac
    self.deviceId = deviceId
  }
}

public enum RelayAuth: Sendable {
  case token(String)
  case pair(secret: String, label: String)
}

public struct RelayResponse: Sendable {
  public let status: Int
  public let contentType: String
  public let body: Data
}

public enum RelayError: Error, LocalizedError, Equatable {
  case notReachable(String?)
  case timeout
  case connectionLost
  /// Held back: sending to the agents' AI services is not allowed on this iPhone (`AIConsent`).
  case notAllowed

  public var errorDescription: String? {
    switch self {
    case .notReachable(let why): why.map { "The Mac is not reachable (\($0))" } ?? "The Mac is not reachable"
    case .timeout: "The Mac did not answer"
    case .connectionLost: "The connection to the Mac was lost"
    case .notAllowed: "Not sent. Allow sending in About Real → AI Services."
    }
  }
}

@MainActor
@Observable
public final class RelayClient {
  public enum State: String, Sendable {
    case idle, connecting, waiting, handshake, auth, ready, failed, stopped
  }

  /// Errors after which reconnecting cannot help: the phone must scan the QR code again.
  public static let fatal: Set<String> = ["unknown_device", "offer_expired", "bad_secret", "too_many_devices", "auth_required"]

  public private(set) var state: State = .idle
  public private(set) var error: String?
  public private(set) var mac: String?
  /// Connection attempts in a row that failed to reach the relay (0 once the Mac answers): the app tells a network or
  /// relay problem apart from a Mac that is away.
  public private(set) var retries = 0
  @ObservationIgnored public var onPaired: ((Pairing) -> Void)?
  /// Every state change (after `state` and `error` are set).
  @ObservationIgnored public var onStateChange: ((State) -> Void)?
  /// Permission for what goes on to an AI: without it `send` holds that back.
  @ObservationIgnored public var consent: AIConsent = .shared

  @ObservationIgnored private let base: URL
  @ObservationIgnored private let hostId: String
  @ObservationIgnored private let key: Data
  @ObservationIgnored private var auth: RelayAuth
  @ObservationIgnored private let urlSession = URLSession(configuration: .default)
  @ObservationIgnored private var task: URLSessionWebSocketTask?
  @ObservationIgnored private var generation = 0
  @ObservationIgnored private var stopped = false
  @ObservationIgnored private var handshake: NoiseInitiator?
  @ObservationIgnored private var tx: CipherState?
  @ObservationIgnored private var rx: CipherState?
  @ObservationIgnored private var reassembler = Wire.Reassembler()
  @ObservationIgnored private var attempt = 0
  @ObservationIgnored private var retry: Task<Void, Never>?
  @ObservationIgnored private var pinger: Task<Void, Never>?
  @ObservationIgnored private var lastSeen = Date()
  @ObservationIgnored private var nextId = 1
  @ObservationIgnored private var pending: [Int: CheckedContinuation<RelayResponse, Error>] = [:]
  @ObservationIgnored private var waiters: [Int: CheckedContinuation<Void, Never>] = [:]
  @ObservationIgnored private var sockets: [Int: RelaySocket] = [:]

  public static let requestTimeout: Duration = .seconds(45)
  private static let pingEvery: Duration = .seconds(20)

  public init(base: URL, hostId: String, key: Data, auth: RelayAuth) {
    self.base = base
    self.hostId = hostId
    self.key = key
    self.auth = auth
  }

  public convenience init(pairing p: Pairing) {
    self.init(base: p.base, hostId: p.hostId, key: p.key, auth: .token(p.token))
    mac = p.mac
  }

  public func start() {
    guard state == .idle || state == .stopped else { return }
    stopped = false
    connect()
  }

  public func stop() {
    stopped = true
    retry?.cancel()
    drop()
    setState(.stopped)
  }

  /// The app came to the foreground or the network came back: reconnect now instead of waiting out the backoff.
  public func kick() {
    guard !stopped, state != .failed else { return }
    if state == .ready, let task {
      task.send(.string("ping")) { _ in }
      return
    }
    retry?.cancel()
    if task == nil { connect() }
  }

  /// Waits until the session is ready, failed or stopped (or the timeout passes).
  public func whenSettled(timeout: Duration = .seconds(10)) async {
    if state == .ready || state == .failed || state == .stopped { return }
    nextId += 1
    let wid = nextId
    await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
      waiters[wid] = c
      Task { @MainActor [weak self] in
        try? await Task.sleep(for: timeout)
        self?.waiters.removeValue(forKey: wid)?.resume()
      }
    }
  }

  // MARK: requests

  /// An HTTP request to the Mac's /api, through the session. Waits for the session when it is not ready yet.
  public func request(_ method: String, _ path: String, body: Data? = nil, contentType: String = "application/json") async throws
    -> RelayResponse
  {
    var msg = WireMessage(t: "req")
    msg.m = method
    msg.p = path
    if let body {
      msg.ct = contentType
      let isText = contentType.hasPrefix("application/json") || contentType.hasPrefix("text/")
      if isText, let text = String(data: body, encoding: .utf8) { msg.b = text } else { msg.b64 = body.base64EncodedString() }
    }
    guard allows(msg) else { throw RelayError.notAllowed }
    if state != .ready { await whenSettled(timeout: Self.requestTimeout) }
    guard state == .ready else { throw RelayError.notReachable(error) }
    nextId += 1
    let id = nextId
    msg.id = id
    return try await withCheckedThrowingContinuation { (c: CheckedContinuation<RelayResponse, Error>) in
      pending[id] = c
      guard send(msg) else {
        pending.removeValue(forKey: id)?.resume(throwing: RelayError.connectionLost)
        return
      }
      Task { @MainActor [weak self] in
        try? await Task.sleep(for: Self.requestTimeout)
        self?.pending.removeValue(forKey: id)?.resume(throwing: RelayError.timeout)
      }
    }
  }

  /// A WebSocket to the Mac (/ws/events), through the session.
  public func socket(_ path: String) -> RelaySocket {
    nextId += 1
    let s = RelaySocket(id: nextId, path: path, client: self)
    sockets[s.id] = s
    if state == .ready {
      s.sendOpen()
    } else {
      Task { @MainActor [weak self, weak s] in
        try? await Task.sleep(for: .seconds(12))
        guard let self, let s, !s.sent, !s.isClosed else { return }
        self.sockets.removeValue(forKey: s.id)
        s.closed(1006)
      }
    }
    return s
  }

  // MARK: connection

  private func setState(_ s: State, error: String? = nil, keepError: Bool = true) {
    let changed = s != state
    state = s
    if error != nil || !keepError { self.error = error }
    if s == .ready || s == .failed || s == .stopped {
      let ws = waiters
      waiters = [:]
      for c in ws.values { c.resume() }
    }
    if changed { onStateChange?(s) }
  }

  private func connect() {
    guard !stopped else { return }
    generation += 1
    let gen = generation
    var c = URLComponents(url: base, resolvingAgainstBaseURL: false)!
    c.scheme = base.scheme == "https" ? "wss" : "ws"
    c.path = "/relay/client"
    c.queryItems = [URLQueryItem(name: "id", value: hostId)]
    let task = urlSession.webSocketTask(with: c.url!)
    self.task = task
    handshake = nil
    tx = nil
    rx = nil
    reassembler = Wire.Reassembler()
    lastSeen = Date()
    setState(.connecting)
    task.resume()
    Task { @MainActor [weak self] in
      while true {
        let msg: URLSessionWebSocketTask.Message
        do {
          msg = try await task.receive()
        } catch {
          self?.closed(gen)
          return
        }
        guard let self, self.generation == gen else { return }
        self.lastSeen = Date()
        switch msg {
        case .string(let s): self.text(s)
        case .data(let d): self.binary(d)
        @unknown default: break
        }
      }
    }
    pinger?.cancel()
    pinger = Task { @MainActor [weak self] in
      while !Task.isCancelled {
        try? await Task.sleep(for: Self.pingEvery)
        guard let self, self.generation == gen, let t = self.task else { return }
        if Date().timeIntervalSince(self.lastSeen) > 70 {
          t.cancel(with: .goingAway, reason: nil)
          return
        }
        t.send(.string("ping")) { _ in }
      }
    }
  }

  private func closed(_ gen: Int) {
    guard gen == generation else { return }
    drop()
    if stopped || state == .failed { return }
    attempt += 1
    retries = attempt
    let wait = min(15, 0.4 * pow(2, Double(min(attempt - 1, 5)))) + Double.random(in: 0..<0.3)
    setState(.connecting)
    retry?.cancel()
    retry = Task { @MainActor [weak self] in
      try? await Task.sleep(for: .seconds(wait))
      guard !Task.isCancelled else { return }
      self?.connect()
    }
  }

  /// The connection is gone: fail what waits on it and close the sockets (their owners reconnect).
  private func drop() {
    generation += 1
    pinger?.cancel()
    task?.cancel(with: .goingAway, reason: nil)
    task = nil
    handshake = nil
    tx = nil
    rx = nil
    let p = pending
    pending = [:]
    for c in p.values { c.resume(throwing: RelayError.connectionLost) }
    let s = sockets
    sockets = [:]
    for sock in s.values { sock.closed(1006) }
  }

  private struct HostFrame: Decodable {
    var t: String
    var online: Bool?
  }

  private func text(_ s: String) {
    if s == "pong" { return }
    guard let f = try? JSONDecoder().decode(HostFrame.self, from: Data(s.utf8)), f.t == "host" else { return }
    if f.online != true {
      setState(.waiting)
      return
    }
    guard state == .waiting || state == .connecting else { return }
    do {
      var hs = try NoiseInitiator(remoteStatic: key, prologue: Wire.prologue(hostId))
      let m1 = try hs.writeMessage1(Data(#"{"v":1}"#.utf8))
      handshake = hs
      task?.send(.data(m1)) { _ in }
      setState(.handshake)
    } catch {
      fail(session: error)
    }
  }

  private func binary(_ d: Data) {
    do {
      if state == .handshake, var hs = handshake {
        let r = try hs.readMessage2(d)
        handshake = nil
        tx = r.send
        rx = r.recv
        setState(.auth)
        var m: WireMessage
        switch auth {
        case .token(let token):
          m = WireMessage(t: "auth")
          m.token = token
        case .pair(let secret, let label):
          m = WireMessage(t: "pair")
          m.secret = secret
          m.label = label
        }
        _ = send(m)
        return
      }
      guard rx != nil else { return }
      let plain = try rx!.decrypt(d)
      if let msg = try reassembler.push(plain) { message(msg) }
    } catch {
      fail(session: error)
    }
  }

  private func fail(session error: Error) {
    self.error = "session: \(error)"
    task?.cancel(with: .protocolError, reason: nil)
  }

  private func allows(_ msg: WireMessage) -> Bool { consent.allowed || !AISharing.needsConsent(msg) }

  /// The one way out of the phone: every request, key and answer is encrypted and sent here.
  @discardableResult
  func send(_ msg: WireMessage) -> Bool {
    guard allows(msg), let task, tx != nil else { return false }
    do {
      for chunk in try Wire.encode(msg) {
        let ct = try tx!.encrypt(chunk)
        task.send(.data(ct)) { _ in }
      }
      return true
    } catch {
      return false
    }
  }

  private func message(_ m: WireMessage) {
    switch m.t {
    case "auth-ok":
      attempt = 0
      retries = 0
      if let name = m.mac { mac = name }
      if let token = m.token {
        auth = .token(token)
        onPaired?(Pairing(base: base, hostId: hostId, key: key, token: token, mac: m.mac, deviceId: m.device?.id))
      }
      setState(.ready, keepError: false)
      for s in sockets.values where !s.sent { s.sendOpen() }
    case "auth-fail":
      let e = m.error ?? "auth_failed"
      if Self.fatal.contains(e) {
        setState(.failed, error: e)
        drop()
      }
    case "res":
      guard let id = m.id, let c = pending.removeValue(forKey: id) else { return }
      let body = m.b64.flatMap { Data(base64Encoded: $0) } ?? Data((m.b ?? "").utf8)
      c.resume(returning: RelayResponse(status: m.s ?? 0, contentType: m.ct ?? "", body: body))
    case "wsopen":
      if let id = m.id { sockets[id]?.opened() }
    case "wsm":
      guard let id = m.id, let s = sockets[id] else { return }
      if let d = m.d { s.received(Data(d.utf8), text: d) } else if let b = m.b64.flatMap({ Data(base64Encoded: $0) }) { s.received(b, text: nil) }
    case "wsclose":
      if let id = m.id, let s = sockets.removeValue(forKey: id) { s.closed(m.code ?? 1000) }
    default:
      break
    }
  }

  fileprivate func forget(_ socket: RelaySocket) {
    sockets.removeValue(forKey: socket.id)
  }
}

/// A WebSocket to the Mac inside the session: /ws/events (text, `onText`) or /ws/term (bytes, `onData`).
@MainActor
public final class RelaySocket {
  public let id: Int
  let path: String
  private weak var client: RelayClient?
  public private(set) var isOpen = false
  public private(set) var isClosed = false
  private(set) var sent = false
  public var onOpen: (() -> Void)?
  public var onText: ((String) -> Void)?
  /// Every message as bytes, text frames included: a terminal's output (UTF-8 may split across frames).
  public var onData: ((Data) -> Void)?
  public var onClose: ((Int) -> Void)?

  init(id: Int, path: String, client: RelayClient) {
    self.id = id
    self.path = path
    self.client = client
  }

  func sendOpen() {
    guard !sent, !isClosed, let client else { return }
    var m = WireMessage(t: "wso")
    m.id = id
    m.p = path
    sent = client.send(m)
  }

  func opened() {
    guard !isOpen, !isClosed else { return }
    isOpen = true
    onOpen?()
  }

  func received(_ data: Data, text: String?) {
    guard isOpen else { return }
    onData?(data)
    if let onText { onText(text ?? String(decoding: data, as: UTF8.self)) }
  }

  func closed(_ code: Int) {
    guard !isClosed else { return }
    isClosed = true
    isOpen = false
    onClose?(code)
  }

  public func send(_ text: String) {
    guard isOpen, let client else { return }
    var m = WireMessage(t: "wsm")
    m.id = id
    m.d = text
    client.send(m)
  }

  public func close() {
    guard !isClosed else { return }
    if sent, let client {
      var m = WireMessage(t: "wsc")
      m.id = id
      client.send(m)
    }
    client?.forget(self)
    closed(1000)
  }
}
