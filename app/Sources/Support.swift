// Launch options, file locations, the server endpoint and small shared utilities, resolved once at launch.
import AppKit
import os

/// Command-line switches. A normal launch (Finder, Dock, login item) passes none.
struct LaunchOptions: Sendable {
    /// Run headless checks, print the results and exit (SelfTest.swift).
    var selfTest = false
    /// Print Mission Control's accessibility tree and exit (diagnostics for Desktops.swift).
    var desktopsDump = false
    /// Use this port instead of the configured one; the bundled server is started on it too. For tests.
    var port: Int?
    /// Run the full app for this many seconds, print its state and quit. For tests.
    var uiSmokeSeconds: Double?

    static func parse(_ arguments: [String]) -> LaunchOptions {
        var options = LaunchOptions()
        var rest = arguments.dropFirst().makeIterator()
        while let argument = rest.next() {
            switch argument {
            case "--self-test": options.selfTest = true
            case "--desktops-dump": options.desktopsDump = true
            case "--port": options.port = rest.next().flatMap(Int.init)
            case "--ui-smoke": options.uiSmokeSeconds = rest.next().flatMap(Double.init)
            default: break // e.g. -psn_… from older Finder versions
            }
        }
        return options
    }
}

/// Where the app's files and the bundled runtime live.
struct AppPaths: Sendable {
    /// `$ORBIT_HOME` (tests) or `~/.config/orbit`, the same directory the server uses.
    let orbitHome: URL
    /// `Orbit.app/Contents/Resources`.
    let resources: URL

    init(environment: [String: String] = ProcessInfo.processInfo.environment, bundle: Bundle = .main) {
        if let home = environment["ORBIT_HOME"], !home.isEmpty {
            orbitHome = URL(fileURLWithPath: (home as NSString).expandingTildeInPath, isDirectory: true)
        } else {
            orbitHome = FileManager.default.homeDirectoryForCurrentUser
                .appendingPathComponent(".config/orbit", isDirectory: true)
        }
        resources = bundle.resourceURL ?? bundle.bundleURL
        // ctx's folder: the server's contexts.json lives there (a test points ORBIT_CONTEXTS_FILE elsewhere).
        if let file = environment["ORBIT_CONTEXTS_FILE"], !file.isEmpty {
            contextsHome = URL(fileURLWithPath: (file as NSString).expandingTildeInPath).deletingLastPathComponent()
        } else if let home = environment["CONTEXTS_HOME"], !home.isEmpty {
            contextsHome = URL(fileURLWithPath: (home as NSString).expandingTildeInPath, isDirectory: true)
        } else {
            contextsHome = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".config/contexts", isDirectory: true)
        }
    }

    /// ctx's folder (contexts.json, snapshots); Real.app writes desktops.json there for ctx.
    let contextsHome: URL
    var desktopMap: URL { contextsHome.appendingPathComponent("desktops.json") }

    var serverLog: URL { orbitHome.appendingPathComponent("server.log") }
    var configFile: URL { orbitHome.appendingPathComponent("config.json") }

    var node: URL { resources.appendingPathComponent("node") }
    var serverDirectory: URL { resources.appendingPathComponent("server", isDirectory: true) }
    var serverEntry: URL { serverDirectory.appendingPathComponent("index.js") }
    var webDist: URL { resources.appendingPathComponent("web", isDirectory: true) }
    var ctxBin: URL { resources.appendingPathComponent("ctx/ctx") }

    var hasBundledServer: Bool {
        FileManager.default.isExecutableFile(atPath: node.path)
            && FileManager.default.fileExists(atPath: serverEntry.path)
    }
}

/// Features on hold (the server's `CONFIG_DEFAULTS.features`): on only with `"features": {"<name>": true}` in
/// `config.json`, the file the server reads too.
enum HeldFeature: String {
    case journalActions, sessionSearch

    func isOn(configFile: URL) -> Bool {
        guard let data = try? Data(contentsOf: configFile),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let value = (object["features"] as? [String: Any])?[rawValue] as? NSNumber else { return false }
        return CFGetTypeID(value) == CFBooleanGetTypeID() && value.boolValue
    }
}

/// The local Orbit server's address. Always loopback; the port comes from `--port`, `$ORBIT_PORT`,
/// `config.json` or the default, in that order (the server resolves it the same way).
struct ServerEndpoint: Sendable, Equatable {
    static let defaultPort = 47800

    let port: Int
    let origin: URL

    init(port: Int) {
        let valid = (1...65535).contains(port) ? port : Self.defaultPort
        self.port = valid
        guard let url = URL(string: "http://127.0.0.1:\(valid)/") else { preconditionFailure("loopback URL") }
        origin = url
    }

    func url(_ path: String) -> URL {
        URL(string: path, relativeTo: origin)?.absoluteURL ?? origin
    }

    var eventsURL: URL {
        var components = URLComponents(url: url("ws/events"), resolvingAgainstBaseURL: false)
        components?.scheme = "ws"
        return components?.url ?? origin
    }

    var paletteURL: URL { url("/?palette=1") }

    static func resolve(override: Int?, environment: [String: String], configFile: URL) -> ServerEndpoint {
        if let override { return ServerEndpoint(port: override) }
        if let raw = environment["ORBIT_PORT"], let port = Int(raw) { return ServerEndpoint(port: port) }
        if let data = try? Data(contentsOf: configFile),
           let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let port = object["port"] as? Int {
            return ServerEndpoint(port: port)
        }
        return ServerEndpoint(port: defaultPort)
    }

    /// True for pages served by this server (the only origin the bridge trusts).
    func isOwnOrigin(scheme: String, host: String, port: Int) -> Bool {
        scheme == "http" && (host == "127.0.0.1" || host == "localhost") && port == self.port
    }
}

enum Log {
    static let app = Logger(subsystem: "local.orbit.app", category: "app")
    static let server = Logger(subsystem: "local.orbit.app", category: "server")
    static let bridge = Logger(subsystem: "local.orbit.app", category: "bridge")
    static let events = Logger(subsystem: "local.orbit.app", category: "events")
    static let spaces = Logger(subsystem: "local.orbit.app", category: "spaces")
    static let drop = Logger(subsystem: "local.orbit.app", category: "drop")
}

/// Exponential backoff: 1, 2, 4, 8, 16, 30, 30, … seconds.
struct Backoff: Sendable {
    private(set) var attempt = 0
    var base: Double = 1
    var cap: Double = 30

    mutating func next() -> Double {
        defer { attempt += 1 }
        return min(cap, base * pow(2, Double(min(attempt, 16))))
    }

    mutating func reset() { attempt = 0 }
}

extension NSApplication {
    /// Brings the app to the front (cooperative activation on macOS 14+).
    func activateApp() {
        if #available(macOS 14.0, *) { activate() } else { activate(ignoringOtherApps: true) }
    }

    /// Quits as ⌘Q does, also from inside a Task. `terminate(_:)` called there never returns: it waits for the app
    /// delegate's answer, which comes from another Task, while this one holds the main queue. So the run loop calls it.
    func quit() {
        perform(#selector(NSApplication.terminate(_:)), with: nil, afterDelay: 0)
    }
}

extension String {
    /// Single-line, at most `limit` characters, with an ellipsis when cut.
    func clipped(_ limit: Int) -> String {
        let flat = split(whereSeparator: \.isNewline).joined(separator: " ")
            .trimmingCharacters(in: .whitespaces)
        return flat.count > limit ? String(flat.prefix(limit - 1)) + "…" : flat
    }
}
