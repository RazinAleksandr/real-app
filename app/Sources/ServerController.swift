// Supervises the Orbit server (APP.md "Bundle layout"):
// - a healthy server already on the port (a dev server run from the repo) is used and never managed;
// - otherwise the bundled `Resources/node Resources/server/index.js` is started, restarted with backoff when it
//   exits, and stopped with SIGTERM (then SIGKILL after 3 s) when the app quits.
import Darwin
import Foundation

@MainActor
final class ServerController {
    enum State: Equatable {
        case checking
        /// Someone else's server answers on the port (dev mode): used, never started or stopped by the app.
        case external
        /// The external server stopped answering; the bundled one starts if it stays away.
        case externalMissing
        case starting
        /// The bundled server is up.
        case running
        case restarting(inSeconds: Int)
        case failed(String)
        case stopped

        var isUsable: Bool { self == .external || self == .running }

        /// One line for the menu; nil while everything is fine.
        var problem: String? {
            switch self {
            case .external, .running: return nil
            case .checking: return "Connecting to the Real server…"
            case .externalMissing: return "The dev server stopped answering"
            case .starting: return "Starting the Real server…"
            case .restarting(let seconds): return "Server stopped, restarting in \(seconds) s"
            case .failed(let message): return message
            case .stopped: return "Server stopped"
            }
        }
    }

    private(set) var state: State = .checking {
        didSet { if state != oldValue { onStateChange?(state) } }
    }
    var onStateChange: ((State) -> Void)?
    /// Called each time a server becomes reachable: at start, after a restart, when attaching to a dev server.
    var onReachable: (() -> Void)?

    /// True while the app owns a server process (it must be stopped on quit).
    var managesProcess: Bool { child != nil }
    var childPid: pid_t? { child?.processIdentifier }

    private let client: OrbitClient
    private let paths: AppPaths
    private var child: Process?
    private var childStartedAt = Date.distantPast
    private var backoff = Backoff()
    /// The restart timer or the dev-server watcher; at most one runs.
    private var pending: Task<Void, Never>?
    private var isStopping = false
    private var environment: [String: String]?

    init(client: OrbitClient, paths: AppPaths) {
        self.client = client
        self.paths = paths
    }

    /// Attaches to a running server or starts the bundled one. Returns once a server answers, or false when the
    /// first attempt failed (a restart may already be scheduled).
    @discardableResult
    func start() async -> Bool {
        isStopping = false
        pending?.cancel()
        pending = nil
        return await attachOrLaunch()
    }

    /// Stops the bundled server. An external server is left alone.
    func stop(grace: TimeInterval = 3) async {
        isStopping = true
        pending?.cancel()
        pending = nil
        await stopChild(grace: grace)
        state = .stopped
    }

    // MARK: - Attach or launch

    private func attachOrLaunch() async -> Bool {
        state = .checking
        if let process = child, process.isRunning {
            if await client.health() != nil {
                state = .running
                watchManaged(process)
                onReachable?()
                return true
            }
            await stopChild(grace: 3) // ours, but not answering: replace it
        }
        if await client.health() != nil {
            guard let stale = ServerPidFile.read(paths.serverPidFile), ServerPidFile.isBundledServer(stale) else {
                state = .external
                watchExternal()
                onReachable?()
                return true
            }
            // A server that an earlier run of the app started and could not stop (crash, force quit).
            Log.server.info("stopping the bundled server left by an earlier run (pid \(stale))")
            await terminate(pid: stale, grace: 3) { kill(stale, 0) == 0 }
            ServerPidFile.remove(paths.serverPidFile)
        }
        guard paths.hasBundledServer else {
            state = .failed("No Real server answers on port \(client.endpoint.port), and this build has no bundled server.")
            return false
        }
        return await launch()
    }

    private func launch() async -> Bool {
        state = .starting
        let process = Process()
        process.executableURL = paths.node
        process.arguments = [paths.serverEntry.path]
        process.currentDirectoryURL = paths.serverDirectory
        process.environment = await serverEnvironment()
        process.standardInput = FileHandle.nullDevice
        process.terminationHandler = { [weak self] exited in
            let pid = exited.processIdentifier
            let status = exited.terminationStatus
            Task { @MainActor in self?.childExited(pid: pid, status: status) }
        }
        do {
            let log = try ServerLog.open(paths.serverLog)
            ServerLog.note(log, "starting the bundled server on port \(client.endpoint.port)")
            process.standardOutput = log
            process.standardError = log
            try process.run()
        } catch {
            state = .failed("Could not start the Real server: \(error.localizedDescription)")
            scheduleRestart()
            return false
        }
        child = process
        childStartedAt = Date()
        ServerPidFile.write(process.processIdentifier, to: paths.serverPidFile)
        Log.server.info("bundled server started (pid \(process.processIdentifier))")

        let deadline = Date().addingTimeInterval(30)
        while Date() < deadline {
            guard child === process, process.isRunning else { return false } // childExited schedules a restart
            if await client.health(timeout: 1) != nil, child === process {
                state = .running
                watchManaged(process)
                onReachable?()
                return true
            }
            try? await Task.sleep(for: .milliseconds(250))
        }
        state = .failed("The Real server started but does not answer. See \(paths.serverLog.path).")
        watchManaged(process) // it may still come up; if not, it is replaced
        return false
    }

    /// Detaches the child first, so its exit is not taken for a crash, then stops it.
    private func stopChild(grace: TimeInterval) async {
        guard let process = child else { return }
        child = nil
        ServerPidFile.remove(paths.serverPidFile)
        Log.server.info("stopping the bundled server (pid \(process.processIdentifier))")
        await terminate(pid: process.processIdentifier, grace: grace) { process.isRunning }
    }

    /// Health-checks the bundled server every 10 s. Marks it running when it answers; replaces it when it has not
    /// answered for 30 s although the process is alive (hung).
    private func watchManaged(_ process: Process) {
        pending?.cancel()
        pending = Task { [weak self] in
            var misses = 0
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(10))
                guard !Task.isCancelled, let self, self.child === process, process.isRunning else { return }
                if await self.client.health(timeout: 3) != nil {
                    misses = 0
                    if self.state != .running {
                        self.state = .running
                        self.onReachable?()
                    }
                    continue
                }
                misses += 1
                guard misses >= 3 else { continue }
                Log.server.error("the bundled server stopped answering; restarting it")
                self.pending = nil
                await self.stopChild(grace: 3)
                self.scheduleRestart()
                return
            }
        }
    }

    private func childExited(pid: pid_t, status: Int32) {
        guard let process = child, process.processIdentifier == pid else { return }
        child = nil
        ServerPidFile.remove(paths.serverPidFile)
        let uptime = Date().timeIntervalSince(childStartedAt)
        Log.server.error("bundled server exited with status \(status) after \(Int(uptime)) s")
        guard !isStopping else { return }
        if uptime > 60 { backoff.reset() }
        scheduleRestart()
    }

    private func scheduleRestart() {
        let delay = backoff.next()
        state = .restarting(inSeconds: Int(delay))
        pending?.cancel()
        pending = Task { [weak self] in
            try? await Task.sleep(for: .seconds(delay))
            guard !Task.isCancelled, let self, !self.isStopping else { return }
            self.pending = nil
            _ = await self.attachOrLaunch()
        }
    }

    /// Polls the dev server every 5 s; after ~15 s without an answer the bundled server takes over the port.
    private func watchExternal() {
        pending?.cancel()
        pending = Task { [weak self] in
            var misses = 0
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(5))
                guard !Task.isCancelled, let self else { return }
                if await self.client.health() != nil {
                    misses = 0
                    if self.state != .external {
                        self.state = .external
                        self.onReachable?()
                    }
                    continue
                }
                misses += 1
                self.state = .externalMissing
                if misses >= 3 {
                    self.pending = nil
                    _ = await self.attachOrLaunch()
                    return
                }
            }
        }
    }

    /// SIGTERM, then SIGKILL if the process is still alive after `grace` seconds.
    private func terminate(pid: pid_t, grace: TimeInterval, isAlive: () -> Bool) async {
        guard kill(pid, SIGTERM) == 0 else { return }
        let deadline = Date().addingTimeInterval(grace)
        while isAlive(), Date() < deadline {
            try? await Task.sleep(for: .milliseconds(50))
        }
        if isAlive() {
            Log.server.error("server pid \(pid) ignored SIGTERM; sending SIGKILL")
            kill(pid, SIGKILL)
        }
    }

    // MARK: - Environment

    private func serverEnvironment() async -> [String: String] {
        if let environment { return environment }
        var env = ProcessInfo.processInfo.environment
        env.removeValue(forKey: "__CFBundleIdentifier") // children are not Orbit.app
        env["PATH"] = await LoginShell.path() ?? LoginShell.fallbackPath
        env["ORBIT_WEB_DIST"] = paths.webDist.path
        env["ORBIT_CTX_BIN"] = paths.ctxBin.path
        env["ORBIT_NO_OSNOTIFY"] = "1" // the app posts notifications itself
        env["ORBIT_APP"] = "1"
        env["ORBIT_PARENT_PID"] = String(getpid()) // the server exits if the app dies without stopping it
        env.removeValue(forKey: "CLAUDE_CONFIG_DIR") // each Space picks its Claude account itself
        env["ORBIT_PORT"] = String(client.endpoint.port)
        if env["LANG"] == nil { env["LANG"] = "en_US.UTF-8" }
        environment = env
        return env
    }
}

// MARK: - Login shell PATH

/// Reads PATH from the user's login shell once, so the server finds `claude`, `code` and `python3` as a terminal
/// does. Apps started from Finder only get /usr/bin:/bin:/usr/sbin:/sbin.
enum LoginShell {
    static var fallbackPath: String {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        return "\(home)/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
    }

    /// The user's shell if it is zsh or bash (they print PATH the same way), else /bin/zsh.
    static var shell: String {
        if let entry = getpwuid(getuid()), let raw = entry.pointee.pw_shell {
            let shell = String(cString: raw)
            if shell.hasSuffix("/zsh") || shell.hasSuffix("/bash") { return shell }
        }
        return "/bin/zsh"
    }

    static func path(timeout: TimeInterval = 5) async -> String? {
        let started = Date()
        let path = await withCheckedContinuation { (continuation: CheckedContinuation<String?, Never>) in
            ShellProbe(shell: shell) { continuation.resume(returning: $0) }.start(timeout: timeout)
        }
        let elapsed = Int(Date().timeIntervalSince(started) * 1000)
        if let path, path.contains("/usr/bin") {
            Log.server.info("login shell PATH resolved in \(elapsed) ms")
            return path
        }
        Log.server.error("could not read PATH from the login shell (\(elapsed) ms); using a default")
        return nil
    }
}

/// One run of `<shell> -l -i -c 'printf …'`. Interactive startup files may print anything, so PATH is framed by
/// markers; the probe finishes at the closing marker, at exit or at the timeout, whichever comes first.
private final class ShellProbe: @unchecked Sendable { // mutable state is guarded by `lock`
    private static let marker = "__ORBIT_PATH_9f2c__"
    private let process = Process()
    private let output = Pipe()
    private let lock = NSLock()
    private var buffer = Data()
    private var completion: (@Sendable (String?) -> Void)?

    init(shell: String, completion: @escaping @Sendable (String?) -> Void) {
        self.completion = completion
        process.executableURL = URL(fileURLWithPath: shell)
        process.arguments = ["-l", "-i", "-c", "printf '%s%s%s' '\(Self.marker)' \"$PATH\" '\(Self.marker)'"]
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
    }

    func start(timeout: TimeInterval) {
        output.fileHandleForReading.readabilityHandler = { [self] handle in
            let chunk = handle.availableData
            guard !chunk.isEmpty else { return finish(extract()) } // EOF
            lock.withLock { buffer.append(chunk) }
            if let path = extract() { finish(path) }
        }
        process.terminationHandler = { [self] _ in
            // Give the reader a moment to drain the pipe.
            DispatchQueue.global().asyncAfter(deadline: .now() + 0.2) { self.finish(self.extract()) }
        }
        do {
            try process.run()
        } catch {
            return finish(nil)
        }
        DispatchQueue.global().asyncAfter(deadline: .now() + timeout) { [self] in finish(extract()) }
    }

    private func extract() -> String? {
        let text = lock.withLock { String(decoding: buffer, as: UTF8.self) }
        let parts = text.components(separatedBy: Self.marker)
        guard parts.count >= 3 else { return nil }
        let path = parts[1].trimmingCharacters(in: .whitespacesAndNewlines)
        return path.isEmpty ? nil : path
    }

    private func finish(_ path: String?) {
        let done: (@Sendable (String?) -> Void)? = lock.withLock {
            defer { completion = nil }
            return completion
        }
        guard let done else { return }
        output.fileHandleForReading.readabilityHandler = nil
        if process.isRunning { process.terminate() }
        done(path)
    }
}

// MARK: - Files

enum ServerLog {
    static let rotateAt = 5 * 1024 * 1024

    /// Opens the log for appending. O_APPEND keeps concurrent writers (an old server, a dev server) from
    /// overwriting each other. Past 5 MB the old log moves to server.log.1.
    static func open(_ url: URL) throws -> FileHandle {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        if let size = (try? FileManager.default.attributesOfItem(atPath: url.path))?[.size] as? Int, size > rotateAt {
            let old = url.appendingPathExtension("1")
            try? FileManager.default.removeItem(at: old)
            try? FileManager.default.moveItem(at: url, to: old)
        }
        let fd = Darwin.open(url.path, O_WRONLY | O_APPEND | O_CREAT | O_CLOEXEC, 0o644)
        guard fd >= 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        return FileHandle(fileDescriptor: fd, closeOnDealloc: true)
    }

    static func note(_ handle: FileHandle, _ text: String) {
        let stamp = ISO8601DateFormatter().string(from: Date())
        try? handle.write(contentsOf: Data("[orbit-app] \(stamp) \(text)\n".utf8))
    }
}

enum ServerPidFile {
    static func write(_ pid: pid_t, to url: URL) {
        try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? Data("\(pid)\n".utf8).write(to: url, options: .atomic)
    }

    static func read(_ url: URL) -> pid_t? {
        guard let text = try? String(contentsOf: url, encoding: .utf8) else { return nil }
        return pid_t(text.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    static func remove(_ url: URL) {
        try? FileManager.default.removeItem(at: url)
    }

    /// Alive and running some Orbit.app's bundled node (guards against a reused pid).
    static func isBundledServer(_ pid: pid_t) -> Bool {
        guard pid > 0, kill(pid, 0) == 0 else { return false }
        var buffer = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
        guard proc_pidpath(pid, &buffer, UInt32(buffer.count)) > 0 else { return false }
        return String(cString: buffer).hasSuffix(".app/Contents/Resources/node")
    }
}
