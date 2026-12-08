// What travels inside a relay session, as in server/lib/relay-wire.js: JSON messages, each split into chunks of one
// flag byte (1 = more chunks follow) and up to 60000 bytes of the JSON text. Binary bodies ride as base64.
import Foundation

/// One message of the session (server/lib/relay-wire.js lists them). Absent fields are left out of the JSON.
public struct WireMessage: Codable, Sendable, Equatable {
  public struct Device: Codable, Sendable, Equatable {
    public var id: String
    public var label: String
  }

  public var t: String
  public var id: Int?
  public var m: String?
  public var p: String?
  public var ct: String?
  public var b: String?
  public var b64: String?
  public var d: String?
  public var s: Int?
  public var code: Int?
  public var token: String?
  public var secret: String?
  public var label: String?
  public var error: String?
  public var mac: String?
  public var device: Device?

  public init(t: String) { self.t = t }
}

public enum Wire {
  public static let chunk = 60000
  public static let maxMessage = 32 * 1024 * 1024

  private static let encoder: JSONEncoder = {
    let e = JSONEncoder()
    e.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
    return e
  }()

  public static func encode(_ msg: WireMessage) throws -> [Data] {
    let bytes = try encoder.encode(msg)
    var out: [Data] = []
    var o = 0
    repeat {
      let end = min(o + chunk, bytes.count)
      var part = Data([end < bytes.count ? 1 : 0])
      part.append(bytes[o..<end])
      out.append(part)
      o = end
    } while o < bytes.count
    return out
  }

  /// Feed decrypted chunks in order; a message comes back with its last chunk.
  public struct Reassembler {
    private var parts = Data()
    public init() {}
    public mutating func push(_ chunk: Data) throws -> WireMessage? {
      guard let flag = chunk.first, flag <= 1 else { throw WireError.badChunk }
      parts.append(chunk.dropFirst())
      if parts.count > Wire.maxMessage { throw WireError.tooLarge }
      if flag == 1 { return nil }
      defer { parts = Data() }
      do { return try JSONDecoder().decode(WireMessage.self, from: parts) } catch { throw WireError.badMessage }
    }
  }

  public enum WireError: Error { case badChunk, tooLarge, badMessage }

  /// Bound into every handshake, so a session for one Mac never verifies as another's.
  public static func prologue(_ hostId: String) -> Data { Data("real-relay/1 \(hostId)".utf8) }
}

public enum Base64URL {
  public static func encode(_ d: Data) -> String {
    d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }
  public static func decode(_ s: String) -> Data? {
    var t = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    t += String(repeating: "=", count: (4 - t.count % 4) % 4)
    return Data(base64Encoded: t)
  }
}

/// What the Mac's QR code carries: `https://<relay>/#pair=v1.<hostId>.<Mac key>.<one-time secret>`.
public struct Offer: Sendable, Equatable {
  public let base: URL
  public let hostId: String
  public let key: Data
  public let secret: String

  /// From the scanned text: the whole link (its `#pair=` or `?pair=`), as the camera reads it.
  public static func parse(_ text: String) -> Offer? {
    let s = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let url = URL(string: s), let scheme = url.scheme, let host = url.host(),
      scheme == "https" || (scheme == "http" && (host == "127.0.0.1" || host == "localhost"))
    else { return nil }
    let pattern = #/v1\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{22,64})/#
    let fragment = url.fragment(percentEncoded: false) ?? ""
    let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "pair" }?.value ?? ""
    let raw = fragment.hasPrefix("pair=") ? String(fragment.dropFirst(5)) : query
    guard let m = raw.wholeMatch(of: pattern), let key = Base64URL.decode(String(m.2)), key.count == 32 else { return nil }
    var origin = URLComponents()
    origin.scheme = scheme
    origin.host = host
    origin.port = url.port
    guard let base = origin.url else { return nil }
    return Offer(base: base, hostId: String(m.1), key: key, secret: String(m.3))
  }
}
