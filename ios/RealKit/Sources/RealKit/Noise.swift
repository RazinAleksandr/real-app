// Noise_NK_25519_ChaChaPoly_SHA256 (https://noiseprotocol.org/noise.html) on CryptoKit: the same handshake as
// server/lib/noise.js. The phone is the initiator and knows the Mac's static key from the QR code; the Mac answers.
// `realkit-check` runs it against the cacophony test vector, like server/test/noise.mjs.
import CryptoKit
import Foundation

public enum NoiseError: Error, Equatable {
  case lowOrder, outOfOrder, shortMessage, nonceExhausted, badKey, decrypt
}

/// A key and a counter. `encrypt`/`decrypt` throw on a forged, altered, replayed or reordered message.
public struct CipherState: Sendable {
  private let key: SymmetricKey?
  private var n: UInt64 = 0

  init(_ key: Data? = nil) {
    self.key = key.map { SymmetricKey(data: $0) }
  }

  private func nonce() -> ChaChaPoly.Nonce {
    var bytes = Data(count: 4)
    withUnsafeBytes(of: n.littleEndian) { bytes.append(contentsOf: $0) }
    return try! ChaChaPoly.Nonce(data: bytes) // always 12 bytes
  }

  public mutating func encrypt(_ plaintext: Data, ad: Data = Data()) throws -> Data {
    guard let key else { return plaintext }
    guard n < UInt64.max else { throw NoiseError.nonceExhausted }
    let box = try ChaChaPoly.seal(plaintext, using: key, nonce: nonce(), authenticating: ad)
    n += 1
    return box.ciphertext + box.tag
  }

  public mutating func decrypt(_ ciphertext: Data, ad: Data = Data()) throws -> Data {
    guard let key else { return ciphertext }
    guard n < UInt64.max else { throw NoiseError.nonceExhausted }
    guard ciphertext.count >= 16 else { throw NoiseError.decrypt }
    do {
      let box = try ChaChaPoly.SealedBox(nonce: nonce(), ciphertext: ciphertext.dropLast(16), tag: ciphertext.suffix(16))
      let plaintext = try ChaChaPoly.open(box, using: key, authenticating: ad)
      n += 1
      return plaintext
    } catch {
      throw NoiseError.decrypt
    }
  }
}

private func sha256(_ d: Data) -> Data { Data(SHA256.hash(data: d)) }
private func hmac(_ key: Data, _ d: Data) -> Data {
  Data(HMAC<SHA256>.authenticationCode(for: d, using: SymmetricKey(data: key)))
}
private func hkdf2(_ ck: Data, _ ikm: Data) -> (Data, Data) {
  let t = hmac(ck, ikm)
  let o1 = hmac(t, Data([1]))
  return (o1, hmac(t, o1 + Data([2])))
}
private func dh(_ priv: Curve25519.KeyAgreement.PrivateKey, _ pub: Data) throws -> Data {
  guard pub.count == 32, let key = try? Curve25519.KeyAgreement.PublicKey(rawRepresentation: pub) else { throw NoiseError.badKey }
  guard let shared = try? priv.sharedSecretFromKeyAgreement(with: key) else { throw NoiseError.lowOrder }
  let out = shared.withUnsafeBytes { Data($0) }
  if out.allSatisfy({ $0 == 0 }) { throw NoiseError.lowOrder }
  return out
}
private func privateKey(_ raw: Data?) throws -> Curve25519.KeyAgreement.PrivateKey {
  guard let raw else { return Curve25519.KeyAgreement.PrivateKey() }
  do { return try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: raw) } catch { throw NoiseError.badKey }
}

private struct SymmetricState {
  var h: Data
  var ck: Data
  var cs = CipherState()

  init(prologue: Data) {
    h = Data("Noise_NK_25519_ChaChaPoly_SHA256".utf8) // exactly 32 bytes: the initial h without hashing
    ck = h
    mixHash(prologue)
  }
  mutating func mixHash(_ d: Data) { h = sha256(h + d) }
  mutating func mixKey(_ ikm: Data) {
    let (next, k) = hkdf2(ck, ikm)
    ck = next
    cs = CipherState(k)
  }
  mutating func encryptAndHash(_ pt: Data) throws -> Data {
    let ct = try cs.encrypt(pt, ad: h)
    mixHash(ct)
    return ct
  }
  mutating func decryptAndHash(_ ct: Data) throws -> Data {
    let pt = try cs.decrypt(ct, ad: h)
    mixHash(ct)
    return pt
  }
  func split() -> (CipherState, CipherState) {
    let (k1, k2) = hkdf2(ck, Data())
    return (CipherState(k1), CipherState(k2))
  }
}

public struct NoiseSession: Sendable {
  public var payload: Data
  public var send: CipherState
  public var recv: CipherState
  public var hash: Data
}

private let minMessage = 32 + 16 // e + an empty payload's tag

/// The phone: -> e, es   <- e, ee. `ephemeral` is for test vectors only.
public struct NoiseInitiator {
  private var ss: SymmetricState
  private let e: Curve25519.KeyAgreement.PrivateKey
  private let remoteStatic: Data
  private var stage = 0

  public init(remoteStatic: Data, prologue: Data, ephemeral: Data? = nil) throws {
    guard remoteStatic.count == 32 else { throw NoiseError.badKey }
    ss = SymmetricState(prologue: prologue)
    ss.mixHash(remoteStatic)
    self.remoteStatic = remoteStatic
    e = try privateKey(ephemeral)
  }

  public mutating func writeMessage1(_ payload: Data = Data()) throws -> Data {
    guard stage == 0 else { throw NoiseError.outOfOrder }
    stage = 1
    let ePub = e.publicKey.rawRepresentation
    ss.mixHash(ePub)
    ss.mixKey(try dh(e, remoteStatic))
    return ePub + (try ss.encryptAndHash(payload))
  }

  public mutating func readMessage2(_ msg: Data) throws -> NoiseSession {
    guard stage == 1 else { throw NoiseError.outOfOrder }
    stage = 2
    guard msg.count >= minMessage else { throw NoiseError.shortMessage }
    let re = Data(msg.prefix(32))
    ss.mixHash(re)
    ss.mixKey(try dh(e, re))
    let payload = try ss.decryptAndHash(Data(msg.dropFirst(32)))
    let (c1, c2) = ss.split()
    return NoiseSession(payload: payload, send: c1, recv: c2, hash: ss.h)
  }
}

/// The Mac's side, for tests: the Mac itself runs server/lib/noise.js.
public struct NoiseResponder {
  private var ss: SymmetricState
  private let s: Curve25519.KeyAgreement.PrivateKey
  private let ephemeral: Data?
  private var re = Data()
  private var stage = 0

  public init(staticPriv: Data, prologue: Data, ephemeral: Data? = nil) throws {
    s = try privateKey(staticPriv)
    ss = SymmetricState(prologue: prologue)
    ss.mixHash(s.publicKey.rawRepresentation)
    self.ephemeral = ephemeral
  }

  public mutating func readMessage1(_ msg: Data) throws -> Data {
    guard stage == 0 else { throw NoiseError.outOfOrder }
    stage = 1
    guard msg.count >= minMessage else { throw NoiseError.shortMessage }
    re = Data(msg.prefix(32))
    ss.mixHash(re)
    ss.mixKey(try dh(s, re))
    return try ss.decryptAndHash(Data(msg.dropFirst(32)))
  }

  /// → the message, and the session (send/recv from the Mac's side)
  public mutating func writeMessage2(_ payload: Data = Data()) throws -> (message: Data, session: NoiseSession) {
    guard stage == 1 else { throw NoiseError.outOfOrder }
    stage = 2
    let e = try privateKey(ephemeral)
    let ePub = e.publicKey.rawRepresentation
    ss.mixHash(ePub)
    ss.mixKey(try dh(e, re))
    let message = ePub + (try ss.encryptAndHash(payload))
    let (c1, c2) = ss.split()
    return (message, NoiseSession(payload: payload, send: c2, recv: c1, hash: ss.h))
  }
}
