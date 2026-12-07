import RealKit
import SwiftUI

/// The app's state: the pairing (Keychain), the relay session to the Mac, and the Mac's chats and Spaces, kept fresh
/// by the Mac's events stream (/ws/events) inside the session.
@MainActor
@Observable
final class AppModel {
  private(set) var pairing: Pairing? = Keychain.load()
  private(set) var relay: RelayClient?
  private(set) var agents: [Agent] = []
  private(set) var spaces: [Space] = []
  private(set) var isPairing = false
  /// Debug builds launched with `-RealFixtures YES`: the fixture world, no Mac.
  private(set) var isFixtures = false
  /// Why the last pairing failed, or why the phone was signed out.
  var pairError: String?

  @ObservationIgnored private var events: RelaySocket?
  @ObservationIgnored private var eventsRetry: Task<Void, Never>?

  init() {
    #if DEBUG
      if Fixtures.enabled {
        (pairing, agents, spaces, isFixtures) = (Fixtures.pairing, Fixtures.agents, Fixtures.spaces, true)
        return
      }
      // `-RealPair <link>`: pair on launch, as if the link was pasted (simulator checks against a scratch Mac).
      if let link = UserDefaults.standard.string(forKey: "RealPair"), let offer = Offer.parse(link) {
        Keychain.delete()
        pairing = nil
        pair(with: offer)
        return
      }
    #endif
    if let p = pairing { connect(RelayClient(pairing: p)) }
  }

  var api: RealAPI? { relay.map { RealAPI(relay: $0) } }
  var macName: String { relay?.mac ?? pairing?.mac ?? "your Mac" }
  var isReady: Bool { isFixtures || relay?.state == .ready }

  func agent(_ id: String) -> Agent? { agents.first { $0.id == id } }
  func space(_ id: String?) -> Space? { id.flatMap { sid in spaces.first { $0.id == sid } } }

  // MARK: pairing

  func pair(with offer: Offer) {
    stop()
    pairError = nil
    isPairing = true
    let c = RelayClient(base: offer.base, hostId: offer.hostId, key: offer.key, auth: .pair(secret: offer.secret, label: "iPhone"))
    c.onPaired = { [weak self] p in
      Keychain.save(p)
      self?.pairing = p
    }
    connect(c)
    Task {
      await c.whenSettled(timeout: .seconds(20))
      isPairing = false
      guard c.state != .ready else { return }
      pairError = Self.explain(c.error, waiting: c.state == .waiting)
      c.stop()
      if pairing == nil { relay = nil }
    }
  }

  /// Forget this Mac (the phone stays listed on the Mac until it is removed there).
  func forget() {
    stop()
    Keychain.delete()
    pairing = nil
    agents = []
    spaces = []
  }

  static func explain(_ error: String?, waiting: Bool = false) -> String {
    switch error {
    case "offer_expired": "This code was already used or is more than 10 minutes old. Show a new one on your Mac."
    case "bad_secret": "This code is no longer valid. Show a new one on your Mac."
    case "unknown_device": "This iPhone was removed on your Mac. Scan the code again to pair."
    case "too_many_devices": "Your Mac already has 20 paired devices. Remove one in its Remote panel."
    default:
      waiting
        ? "Your Mac is offline. Open Real on it, then scan again."
        : "Couldn’t reach your Mac. Check that Real is running and try again."
    }
  }

  // MARK: session

  private func connect(_ c: RelayClient) {
    relay = c
    c.onStateChange = { [weak self, weak c] state in
      guard let self, let c, self.relay === c else { return }
      switch state {
      case .ready:
        self.openEvents()
        Task { await self.refresh() }
      case .failed:
        // Removed on the Mac (or never paired): back to the pairing screen, with the reason.
        if self.pairing != nil, c.error == "unknown_device" {
          self.pairError = Self.explain(c.error)
          self.forget()
        }
      default:
        break
      }
    }
    c.start()
  }

  private func stop() {
    eventsRetry?.cancel()
    events?.close()
    events = nil
    relay?.stop()
    relay = nil
  }

  func foreground() {
    relay?.kick()
    if isReady { Task { await refresh() } }
  }

  func refresh() async {
    guard let api else { return }
    async let a = api.agents()
    async let s = api.spaces()
    if let a = try? await a { agents = a }
    if let s = try? await s { spaces = s }
  }

  private struct Event: Decodable {
    let type: String
    let agents: [Agent]?
  }

  private func openEvents() {
    guard let relay, events == nil || events?.isClosed == true else { return }
    let s = relay.socket("/ws/events")
    s.onText = { [weak self] text in
      guard let e = try? JSONDecoder().decode(Event.self, from: Data(text.utf8)), e.type == "agents", let list = e.agents else { return }
      withAnimation(.snappy) { self?.agents = list }
    }
    s.onClose = { [weak self] _ in
      guard let self else { return }
      self.eventsRetry?.cancel()
      self.eventsRetry = Task {
        try? await Task.sleep(for: .seconds(2))
        guard !Task.isCancelled, self.isReady else { return }
        self.openEvents()
      }
    }
    events = s
  }
}
