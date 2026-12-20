// Notifications from the Mac (SPEC.md "iPhone app notifications"): the Mac seals each one with a key this phone made
// (ChaCha20-Poly1305, CryptoKit's combined form: nonce ‖ ciphertext ‖ tag, base64 in the push's `e`), so the relay and
// Apple carry only a generic alert. The app and its Notification Service Extension share the key through the Keychain.
import CryptoKit
import Foundation
import Security

/// What a notification says, once opened: title, text, the chat it is about (nil for a test), its kind
/// (needs_input · done · moment · test) and the machine that sent it (its hostId; nil from an older Real).
public struct PushMessage: Decodable, Sendable, Equatable {
  public let t: String
  public let b: String
  public let a: String?
  public let k: String?
  public let h: String?

  public init(t: String, b: String, a: String?, k: String?, h: String? = nil) { (self.t, self.b, self.a, self.k, self.h) = (t, b, a, k, h) }
}

public enum PushBox {
  public static func open(_ e: String, key: Data) throws -> PushMessage {
    guard let sealed = Data(base64Encoded: e) else { throw CocoaError(.coderReadCorrupt) }
    let plain = try ChaChaPoly.open(try ChaChaPoly.SealedBox(combined: sealed), using: SymmetricKey(data: key))
    return try JSONDecoder().decode(PushMessage.self, from: plain)
  }

  /// The chat a notification is about, and the machine it is on (its hostId): what the extension put in, or the
  /// sealed payload opened here (when the extension did not run).
  public static func chat(_ userInfo: [AnyHashable: Any], key: Data?) -> (id: String, host: String?)? {
    if let id = userInfo["agentId"] as? String { return (id, userInfo["hostId"] as? String) }
    guard let e = userInfo["e"] as? String, let key, let m = try? open(e, key: key), let id = m.a else { return nil }
    return (id, m.h)
  }

  /// What a notification is about (`moment`: its chat opens with the card), found the same way.
  public static func kind(_ userInfo: [AnyHashable: Any], key: Data?) -> String? {
    if let k = userInfo["kind"] as? String { return k }
    guard let e = userInfo["e"] as? String, let key else { return nil }
    return (try? open(e, key: key))?.k
  }

  /// The device token as APNs and the Mac write it.
  public static func hex(_ token: Data) -> String { token.map { String(format: "%02x", $0) }.joined() }
}

/// This phone's notification key, in the Keychain group the app shares with its extension (the first entry of
/// keychain-access-groups in both, so no group is named here). This device only, readable after the first unlock.
public enum PushKey {
  private static var query: [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "app.real.push",
      kSecAttrAccount as String: "key",
    ]
  }

  public static func load() -> Data? {
    var q = query
    q[kSecReturnData as String] = true
    q[kSecMatchLimit as String] = kSecMatchLimitOne
    var out: CFTypeRef?
    guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data, data.count == 32 else { return nil }
    return data
  }

  public static func loadOrCreate() -> Data {
    if let k = load() { return k }
    let k = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }
    var q = query
    q[kSecValueData as String] = k
    q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    SecItemAdd(q as CFDictionary, nil)
    return k
  }

  public static func delete() { SecItemDelete(query as CFDictionary) }
}
