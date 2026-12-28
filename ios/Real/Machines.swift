// The machines this iPhone is paired with (a Mac, a server, a Coder workspace), each through the relay with its own
// pairing, kept in the Keychain. The first one paired is the first in the list: its ids stay as its Real gives them,
// and the AJournal is its. The others' ids get their suffix (RealKit Machines.swift).
import Foundation
import RealKit
import Security
import SwiftUI

/// One paired machine: its pairing, a name given on this phone, the relay session, and its chats and Spaces as its
/// Real lists them (no suffix: AppModel puts the lists together).
@MainActor
@Observable
final class Machine: Identifiable {
  var pairing: Pairing
  /// Rename on this phone; nil: the machine's own name.
  var nickname: String?
  /// "~" + 8 characters of the hostId; nil for the first machine.
  var suffix: String?
  var relay: RelayClient?
  var agents: [Agent] = []
  var spaces: [Space] = []
  /// Who gave work to whom (the Map's teams); nil: not read yet, or a Real from before teams.
  var links: [TeamLink]?
  /// Its proactive layer (ProactiveStore.swift); nil: an older Real there, or the layer is off.
  var proactive: Proactive?
  var loaded = false
  /// When it last answered: an offline machine says how long ago.
  var lastSeen: Date?
  /// Why it can't sign in any more (removed on that machine): it stays listed until it is removed here.
  var problem: String?
  @ObservationIgnored var events: RelaySocket?
  @ObservationIgnored var eventsRetry: Task<Void, Never>?

  let id: String

  init(pairing: Pairing, nickname: String? = nil) {
    id = pairing.hostId
    self.pairing = pairing
    self.nickname = nickname
  }

  var name: String { nickname ?? relay?.mac ?? pairing.mac ?? "Mac" }
  var isReady: Bool { relay?.state == .ready }
  /// Calls with this phone's ids (the suffix comes off on the way).
  var api: RealAPI? { relay.map { RealAPI(relay: $0, suffix: suffix) } }
  /// Calls whose answers are kept as the machine gives them.
  var rawAPI: RealAPI? { relay.map { RealAPI(relay: $0) } }

  /// What the Machines list says under its name.
  var status: String {
    if let problem { return problem }
    guard let relay else { return "Not connected" }
    switch relay.state {
    case .ready: return "Online"
    case .waiting: return lastSeen.map { "Offline · last seen \(Theme.ago($0, now: .now)) ago" } ?? "Offline"
    case .connecting where relay.retries >= 3: return "No connection"
    case .failed: return "Can’t connect"
    default: return "Connecting…"
    }
  }

  func stop() {
    eventsRetry?.cancel()
    events?.close()
    events = nil
    relay?.stop()
    relay = nil
  }
}

/// What the lists show about a chat's or Space's machine: its name, and whether it answers now.
struct MachineInfo: Equatable {
  let name: String
  let online: Bool
  let status: String
}

/// The pairings in the Keychain, this device only, in the order they were paired, with their names on this phone.
/// Before several machines the one pairing was under the account "mac": it becomes the first machine.
enum MachineStore {
  struct Saved: Codable {
    var pairing: Pairing
    var nickname: String?
  }

  private static func query(_ account: String) -> [String: Any] {
    [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "app.real.pairing", kSecAttrAccount as String: account]
  }

  private static func read(_ account: String) -> Data? {
    var q = query(account)
    q[kSecReturnData as String] = true
    q[kSecMatchLimit as String] = kSecMatchLimitOne
    var out: CFTypeRef?
    guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess else { return nil }
    return out as? Data
  }

  static func load() -> [Saved] {
    if let data = read("machines"), let list = try? JSONDecoder().decode([Saved].self, from: data) { return list }
    guard let data = read("mac"), let one = try? JSONDecoder().decode(Pairing.self, from: data) else { return [] }
    let list = [Saved(pairing: one)]
    save(list)
    SecItemDelete(query("mac") as CFDictionary)
    return list
  }

  static func save(_ list: [Saved]) {
    SecItemDelete(query("machines") as CFDictionary)
    guard !list.isEmpty, let data = try? JSONEncoder().encode(list) else { return }
    var q = query("machines")
    q[kSecValueData as String] = data
    q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    SecItemAdd(q as CFDictionary, nil)
  }

  static func deleteAll() {
    SecItemDelete(query("machines") as CFDictionary)
    SecItemDelete(query("mac") as CFDictionary)
  }
}
