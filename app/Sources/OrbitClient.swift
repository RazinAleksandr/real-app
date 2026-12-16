// Talks to the local Orbit server: async HTTP for the API (SPEC.md) and a self-healing WebSocket to /ws/events.
// Loopback requests need no token; URLSession sends no Origin header, which the server accepts.
import Foundation

enum OrbitClientError: LocalizedError, Equatable {
    case unreachable(String)
    case server(status: Int, message: String)
    case badResponse(String)

    var errorDescription: String? {
        switch self {
        case .unreachable(let detail): return "The Real server is not reachable (\(detail))."
        case .server(_, let message): return message
        case .badResponse(let detail): return "Unexpected answer from the Real server: \(detail)"
        }
    }
}

enum WindowsAction: String, Sendable {
    case open, close, save, focus, autosave
}

/// The answer of `POST /api/spaces/:id/windows/:action`: ctx's exit status and its output.
struct WindowsActionResult: Decodable, Sendable, Equatable {
    /// A window Close left open because it has unsaved changes (VS Code or Cursor).
    struct Need: Decodable, Sendable, Equatable {
        let app: String
        let title: String
    }

    let ok: Bool
    let output: String
    let need: [Need]

    init(ok: Bool, output: String, need: [Need] = []) {
        self.ok = ok
        self.output = output
        self.need = need
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        ok = (try? c.decodeIfPresent(Bool.self, forKey: .ok)) ?? false
        output = (try? c.decodeIfPresent(String.self, forKey: .output)) ?? ""
        need = ((try? c.decodeIfPresent([Lossy<Need>].self, forKey: .need)) ?? []).compactMap(\.value)
    }

    private enum CodingKeys: String, CodingKey { case ok, output, need }

    /// ctx prints its summary or its error last.
    var summary: String {
        output.split(whereSeparator: \.isNewline).last.map(String.init)?
            .trimmingCharacters(in: .whitespaces) ?? ""
    }
}

/// The server's error shape: `{error, message}`.
private struct APIErrorBody: Decodable {
    let error: String?
    let message: String?
}

/// What SpaceController needs from the server; a protocol so the self-test can substitute a fake.
protocol SpaceWindowsAPI: Sendable {
    func spaces() async throws -> [Space]
    /// `desktop` (open): only the windows saved on that desktop of the Space.
    func windows(_ action: WindowsAction, space spaceId: String, desktop: Int?) async throws -> WindowsActionResult
}

extension SpaceWindowsAPI {
    func windows(_ action: WindowsAction, space spaceId: String) async throws -> WindowsActionResult {
        try await windows(action, space: spaceId, desktop: nil)
    }
}

/// Stateless HTTP client for the Orbit API.
final class OrbitClient: SpaceWindowsAPI, NoteRemindersAPI {
    let endpoint: ServerEndpoint
    private let session: URLSession

    init(endpoint: ServerEndpoint) {
        self.endpoint = endpoint
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 15
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.httpShouldSetCookies = false
        configuration.waitsForConnectivity = false
        session = URLSession(configuration: configuration)
    }

    /// `GET /api/health`; nil when no healthy server answers within `timeout`.
    func health(timeout: TimeInterval = 1.5) async -> Health? {
        guard let health = try? await request("api/health", timeout: timeout, as: Health.self), health.ok else { return nil }
        return health
    }

    func spaces() async throws -> [Space] {
        try await request("api/spaces", as: [Lossy<Space>].self).compactMap(\.value)
    }

    /// The other machines this server is connected to, for the names of their Spaces.
    func machines() async throws -> [Machine] {
        try await request("api/machines", as: [Lossy<Machine>].self).compactMap(\.value)
    }

    /// Runs `ctx <action> <space>` through the server. ctx may take up to a minute (the server's own limit).
    func windows(_ action: WindowsAction, space spaceId: String, desktop: Int?) async throws -> WindowsActionResult {
        var allowed = CharacterSet.urlPathAllowed
        allowed.remove("/")
        let id = spaceId.addingPercentEncoding(withAllowedCharacters: allowed) ?? spaceId
        let body = desktop.flatMap { try? JSONEncoder().encode(["desktop": $0]) }
        return try await request("api/spaces/\(id)/windows/\(action.rawValue)", method: "POST", data: body, timeout: 90,
                                 as: WindowsActionResult.self)
    }

    /// `PATCH /api/notes/:id {remindAt}`: a note's reminder moved (ms) or taken off (nil: Done).
    func remind(note id: String, at ms: Double?) async throws {
        struct Ack: Decodable { let id: String }
        var allowed = CharacterSet.urlPathAllowed
        allowed.remove("/")
        let path = id.addingPercentEncoding(withAllowedCharacters: allowed) ?? id
        let body = try JSONSerialization.data(withJSONObject: ["remindAt": ms.map { $0 as Any } ?? NSNull()])
        _ = try await request("api/notes/\(path)", method: "PATCH", data: body, as: Ack.self)
    }

    /// A moment's notification was closed unopened (the proactive layer learns from it).
    func closeSuggestion(_ id: String) async throws {
        struct Closed: Decodable { let id: String }
        var allowed = CharacterSet.urlPathAllowed
        allowed.remove("/")
        let path = id.addingPercentEncoding(withAllowedCharacters: allowed) ?? id
        _ = try await request("api/proactive/moments/\(path)/closed", method: "POST", as: Closed.self)
    }

    /// Raw GET, for checks of static files (self-test).
    func text(_ path: String) async throws -> (status: Int, body: String) {
        let (data, response) = try await load(URLRequest(url: endpoint.url(path), timeoutInterval: 5))
        return (response.statusCode, String(decoding: data, as: UTF8.self))
    }

    /// body: a small JSON object of numbers; data: a JSON body made by the caller (a reminder's time or null).
    private func request<T: Decodable>(_ path: String, method: String = "GET", body: [String: Int]? = nil, data: Data? = nil,
                                       timeout: TimeInterval = 15, as type: T.Type) async throws -> T {
        var request = URLRequest(url: endpoint.url(path), timeoutInterval: timeout)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if method != "GET" {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = data ?? (try? JSONEncoder().encode(body ?? [:])) ?? Data("{}".utf8)
        }
        let (data, response) = try await load(request)
        guard (200..<300).contains(response.statusCode) else {
            let body = try? JSONDecoder().decode(APIErrorBody.self, from: data)
            let message = body?.message ?? body?.error ?? "HTTP \(response.statusCode)"
            throw OrbitClientError.server(status: response.statusCode, message: message)
        }
        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            throw OrbitClientError.badResponse("\(path): \(error.localizedDescription)")
        }
    }

    private func load(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        do {
            let (data, response) = try await session.data(for: request)
            guard let http = response as? HTTPURLResponse else { throw OrbitClientError.badResponse("not HTTP") }
            return (data, http)
        } catch let error as OrbitClientError {
            throw error
        } catch {
            throw OrbitClientError.unreachable(error.localizedDescription)
        }
    }
}

/// Keeps a WebSocket to `/ws/events` open and delivers decoded frames on the main actor. Reconnects with backoff
/// (1, 2, 4 … 30 s) whenever the connection drops, e.g. while the server restarts.
@MainActor
final class EventStream {
    var onEvent: ((ServerEvent) -> Void)?
    var onConnectionChange: ((Bool) -> Void)?
    private(set) var isConnected = false

    private let url: URL
    private let session: URLSession
    private var loop: Task<Void, Never>?
    private var socket: URLSessionWebSocketTask?

    init(endpoint: ServerEndpoint) {
        url = endpoint.eventsURL
        session = URLSession(configuration: .ephemeral)
    }

    func start() {
        guard loop == nil else { return }
        loop = Task { [weak self] in await self?.run() }
    }

    func stop() {
        loop?.cancel()
        loop = nil
        socket?.cancel(with: .goingAway, reason: nil)
        socket = nil
        setConnected(false)
    }

    /// Starts, or skips the backoff wait of a disconnected stream (e.g. as soon as a restarted server answers).
    func reconnectNow() {
        guard loop == nil || !isConnected else { return }
        stop()
        start()
    }

    private func run() async {
        var backoff = Backoff()
        while !Task.isCancelled {
            let socket = session.webSocketTask(with: url)
            socket.maximumMessageSize = 64 << 20 // the agents list is ~150 KB today; leave headroom
            self.socket = socket
            socket.resume()
            do {
                while !Task.isCancelled {
                    let message = try await socket.receive()
                    if !isConnected {
                        setConnected(true)
                        backoff.reset()
                    }
                    if let event = await Self.decode(message) { onEvent?(event) }
                }
            } catch {
                if !Task.isCancelled { Log.events.debug("events socket closed: \(error.localizedDescription)") }
            }
            socket.cancel(with: .goingAway, reason: nil)
            if self.socket === socket { self.socket = nil }
            setConnected(false)
            guard !Task.isCancelled else { break }
            try? await Task.sleep(for: .seconds(backoff.next()))
        }
    }

    /// JSON decoding runs off the main actor.
    nonisolated private static func decode(_ message: URLSessionWebSocketTask.Message) async -> ServerEvent? {
        switch message {
        case .string(let text): return ServerEvent.decode(Data(text.utf8))
        case .data(let data): return ServerEvent.decode(data)
        @unknown default: return nil
        }
    }

    private func setConnected(_ connected: Bool) {
        guard connected != isConnected else { return }
        isConnected = connected
        onConnectionChange?(connected)
    }
}
