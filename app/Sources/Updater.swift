// Real updates itself from its GitHub releases: Real-update.dmg, a copy of the Real.dmg the website links to (the same
// bytes under another name, so GitHub's count of Real.dmg is new installs only); a release without it gives Real.dmg.
//   check:    the latest release (api.github.com, every 6 hours while Real runs from an Applications folder, and from
//             Real → Check for Updates…); newer than this copy → "available", which the page offers as a toast.
//   download: only when the user says so. Real.dmg goes to ~/Library/Caches/<bundle id>/Update, its Real.app is
//             copied out, and it must be signed like this copy: the same designated requirement (every release is
//             signed with the same certificate), or, once, a Developer ID signature with the same bundle identifier
//             (the move to a notarized build). The bundle identifier and the version must match the release too.
//   install:  "Restart to update": Real quits (stopping its server), a small shell script waits for it, swaps the
//             bundle in place (the old one is put back if the copy fails) and opens the new one.
// An ad-hoc signed copy (a local build without the signing identity) is never replaced: nothing could prove an update.
import AppKit
import Security

/// A release version, compared part by part ("0.10.0" > "0.9.9", "1.0" == "1.0.0").
struct Version: Comparable, Sendable, CustomStringConvertible {
    let parts: [Int]

    init?(_ text: String) {
        let raw = text.hasPrefix("v") ? String(text.dropFirst()) : text
        let parts = raw.split(separator: ".", omittingEmptySubsequences: false).map { Int($0) }
        guard !parts.isEmpty, parts.count <= 4, parts.allSatisfy({ $0 != nil && $0! >= 0 }) else { return nil }
        self.parts = parts.map { $0! }
    }

    var description: String { parts.map(String.init).joined(separator: ".") }

    private func part(_ i: Int) -> Int { i < parts.count ? parts[i] : 0 }

    static func < (a: Version, b: Version) -> Bool {
        for i in 0..<max(a.parts.count, b.parts.count) where a.part(i) != b.part(i) { return a.part(i) < b.part(i) }
        return false
    }

    static func == (a: Version, b: Version) -> Bool { !(a < b) && !(b < a) }
}

/// The latest release, as the GitHub API describes it.
struct Release: Equatable, Sendable {
    let version: String
    let pageURL: URL
    let dmgURL: URL
    /// The release text (markdown, from CHANGELOG.md): the page shows its New / Improved / Fixed in What's New.
    var notes = ""

    /// The image the updater downloads, first found first: the update copy, then the one older releases have.
    static let assetNames = ["Real-update.dmg", "Real.dmg"]

    /// `GET /repos/<owner>/<repo>/releases/latest` → the release, if it is final and has an https Real-update.dmg or
    /// Real.dmg.
    static func parse(_ data: Data) -> Release? {
        guard let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let tag = o["tag_name"] as? String, let version = Version(tag),
              (o["draft"] as? Bool) != true, (o["prerelease"] as? Bool) != true,
              let page = (o["html_url"] as? String).flatMap(URL.init(string:)),
              let assets = o["assets"] as? [[String: Any]],
              let link = assetNames.lazy.compactMap({ name in assets.first(where: { ($0["name"] as? String) == name }) })
                .first?["browser_download_url"] as? String,
              let dmg = URL(string: link), dmg.scheme == "https" else { return nil }
        return Release(version: version.description, pageURL: page, dmgURL: dmg, notes: String((o["body"] as? String ?? "").prefix(20_000)))
    }
}

/// Code signature checks with the Security framework (no codesign process).
enum CodeSignature {
    static func staticCode(_ url: URL) -> SecStaticCode? {
        var code: SecStaticCode?
        guard SecStaticCodeCreateWithPath(url as CFURL, [], &code) == errSecSuccess else { return nil }
        return code
    }

    /// The designated requirement of the bundle at `url`.
    static func designatedRequirement(of url: URL) -> SecRequirement? {
        guard let code = staticCode(url) else { return nil }
        var requirement: SecRequirement?
        guard SecCodeCopyDesignatedRequirement(code, [], &requirement) == errSecSuccess else { return nil }
        return requirement
    }

    static func text(_ requirement: SecRequirement) -> String {
        var text: CFString?
        _ = SecRequirementCopyString(requirement, [], &text)
        return (text as String?) ?? "?"
    }

    /// The bundle's whole signature (every architecture, nested code, strict) is valid and satisfies `requirement`.
    static func check(_ url: URL, satisfies requirement: SecRequirement?) -> OSStatus {
        guard let code = staticCode(url) else { return errSecCSUnsigned }
        let flags = SecCSFlags(rawValue: SecCSFlags.RawValue(kSecCSCheckAllArchitectures | kSecCSStrictValidate | kSecCSCheckNestedCode))
        return SecStaticCodeCheckValidity(code, flags, requirement)
    }

    static func developerID(identifier: String) -> SecRequirement? {
        let text = "anchor apple generic and identifier \"\(identifier)\" and certificate 1[field.1.2.840.113635.100.6.2.6] exists"
            + " and certificate leaf[field.1.2.840.113635.100.6.1.13] exists"
        var requirement: SecRequirement?
        guard SecRequirementCreateWithString(text as CFString, [], &requirement) == errSecSuccess else { return nil }
        return requirement
    }

    /// May `candidate` replace the app at `current`? → nil when yes, else why not.
    static func refusal(candidate: URL, current: URL) -> String? {
        guard let own = designatedRequirement(of: current) else { return "this copy of Real is not signed" }
        let ownText = text(own)
        if ownText.hasPrefix("cdhash") { return "this copy of Real is signed ad hoc (a local build), so no update can prove where it comes from" }
        let status = check(candidate, satisfies: own)
        if status == errSecSuccess { return nil }
        if let identifier = Bundle(url: current)?.bundleIdentifier, let developerID = developerID(identifier: identifier),
           check(candidate, satisfies: developerID) == errSecSuccess { return nil }
        let why = SecCopyErrorMessageString(status, nil) as String? ?? "error \(status)"
        return "the update is not signed like this copy of Real (\(why))"
    }
}

struct UpdateError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

@MainActor
final class Updater {
    enum Phase: Equatable, Sendable {
        case idle
        case checking
        case upToDate
        case available(Release)
        case downloading(Release)
        case ready(Release)
        case failed(String)

        var name: String {
            switch self {
            case .idle: "idle"
            case .checking: "checking"
            case .upToDate: "upToDate"
            case .available: "available"
            case .downloading: "downloading"
            case .ready: "ready"
            case .failed: "failed"
            }
        }

        var release: Release? {
            switch self {
            case .available(let r), .downloading(let r), .ready(let r): r
            default: nil
            }
        }
    }

    nonisolated static let defaultFeed = URL(string: "https://api.github.com/repos/RazinAleksandr/real-app/releases/latest")!
    nonisolated static let interval: Duration = .seconds(6 * 3600)

    /// The phase and whether the user asked for it (a check from the menu says "up to date"; a background one does not).
    var onChange: ((Phase, _ announce: Bool) -> Void)?
    private(set) var phase: Phase = .idle
    let currentVersion: String
    private let feed: URL
    private let bundleURL: URL
    private let stagingRoot: URL
    private var staged: URL?
    private var loop: Task<Void, Never>?

    init(feed: URL = Updater.defaultFeed, bundleURL: URL = Bundle.main.bundleURL, currentVersion: String = Bundle.main.shortVersion,
         stagingRoot: URL? = nil) {
        self.feed = feed
        self.bundleURL = bundleURL
        self.currentVersion = currentVersion
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        self.stagingRoot = stagingRoot ?? caches.appendingPathComponent(Bundle.main.bundleIdentifier ?? "local.orbit.app").appendingPathComponent("Update")
    }

    /// Updates happen only to a copy in an Applications folder that this user can replace.
    var canInstall: Bool {
        let parent = bundleURL.deletingLastPathComponent().path
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        return (parent == "/Applications" || parent == "\(home)/Applications") && FileManager.default.isWritableFile(atPath: parent)
    }

    private func set(_ phase: Phase, announce: Bool = false) {
        self.phase = phase
        onChange?(phase, announce)
    }

    /// Checks 30 s after launch, then every 6 hours. Only for an installed copy.
    func start() {
        guard canInstall, loop == nil else { return }
        loop = Task { [weak self] in
            try? await Task.sleep(for: .seconds(30))
            while !Task.isCancelled {
                await self?.check()
                try? await Task.sleep(for: Updater.interval)
            }
        }
    }

    func check(announce: Bool = false) async {
        switch phase {
        case .checking, .downloading, .ready: return set(phase, announce: announce)
        default: break
        }
        set(.checking, announce: announce)
        do {
            var request = URLRequest(url: feed, timeoutInterval: 20)
            request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
            request.setValue("Real/\(currentVersion)", forHTTPHeaderField: "User-Agent")
            let (data, response) = try await URLSession.shared.data(for: request)
            if let http = response as? HTTPURLResponse, http.statusCode != 200 { throw UpdateError("GitHub answered \(http.statusCode)") }
            guard let release = Release.parse(data) else { throw UpdateError("the latest release has no Real.dmg") }
            if let mine = Version(currentVersion), let latest = Version(release.version), mine < latest {
                set(.available(release), announce: announce)
            } else {
                set(.upToDate, announce: announce)
            }
        } catch {
            set(.failed("Could not check for updates: \(error.localizedDescription)"), announce: announce)
        }
    }

    /// Downloads the available release, copies its app out of the image and checks it. → .ready or .failed.
    func download() async {
        guard case .available(let release) = phase else { return }
        guard canInstall else {
            return set(.failed("Real updates itself only in an Applications folder you can write to. Download it from \(release.pageURL.absoluteString)."), announce: true)
        }
        set(.downloading(release), announce: true)
        let dir = stagingRoot.appendingPathComponent("Real-\(release.version)")
        let current = bundleURL
        do {
            var request = URLRequest(url: release.dmgURL, timeoutInterval: 60)
            request.setValue("Real/\(currentVersion)", forHTTPHeaderField: "User-Agent")
            let (file, response) = try await URLSession.shared.download(for: request)
            if let http = response as? HTTPURLResponse, http.statusCode != 200 { throw UpdateError("the download answered \(http.statusCode)") }
            let app = try await Task.detached { try Updater.stage(dmg: file, into: dir) }.value
            if let why = Updater.refusal(app: app, release: release, current: current) { throw UpdateError(why) }
            staged = app
            set(.ready(release), announce: true)
        } catch {
            try? FileManager.default.removeItem(at: dir)
            set(.failed("The update failed: \(error.localizedDescription)"), announce: true)
        }
    }

    /// Why `app` may not replace `current` as `release`, or nil.
    nonisolated static func refusal(app: URL, release: Release, current: URL) -> String? {
        guard let info = Bundle(url: app)?.infoDictionary else { return "the image holds no app" }
        let identifier = info["CFBundleIdentifier"] as? String
        guard identifier == Bundle(url: current)?.bundleIdentifier else { return "the update is another app (\(identifier ?? "no identifier"))" }
        guard (info["CFBundleShortVersionString"] as? String) == release.version else { return "the app in the image is not version \(release.version)" }
        return CodeSignature.refusal(candidate: app, current: current)
    }

    /// Mounts the image read-only, copies Real.app into `dir`, unmounts. → the copy.
    nonisolated static func stage(dmg: URL, into dir: URL) throws -> URL {
        let fm = FileManager.default
        try? fm.removeItem(at: dir)
        let mount = dir.appendingPathComponent("mnt")
        try fm.createDirectory(at: mount, withIntermediateDirectories: true)
        try run("/usr/bin/hdiutil", ["attach", "-nobrowse", "-readonly", "-noautoopen", "-quiet", "-mountpoint", mount.path, dmg.path])
        defer {
            if (try? run("/usr/bin/hdiutil", ["detach", "-quiet", mount.path])) == nil {
                _ = try? run("/usr/bin/hdiutil", ["detach", "-quiet", "-force", mount.path])
            }
            try? fm.removeItem(at: mount)
        }
        let source = mount.appendingPathComponent("Real.app")
        guard fm.fileExists(atPath: source.path) else { throw UpdateError("the image holds no Real.app") }
        let copy = dir.appendingPathComponent("Real.app")
        try run("/usr/bin/ditto", [source.path, copy.path])
        return copy
    }

    @discardableResult
    nonisolated static func run(_ tool: String, _ arguments: [String], environment: [String: String]? = nil) throws -> Int32 {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: tool)
        process.arguments = arguments
        if let environment { process.environment = environment }
        process.standardOutput = FileHandle.nullDevice
        let errors = Pipe()
        process.standardError = errors
        try process.run()
        let message = errors.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        guard process.terminationStatus == 0 else {
            let text = String(decoding: message, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
            throw UpdateError("\((tool as NSString).lastPathComponent) failed (\(process.terminationStatus))\(text.isEmpty ? "" : ": \(text)")")
        }
        return process.terminationStatus
    }

    /// Waits for `pid` to exit, puts `new` where `dest` is (the old bundle comes back if the copy fails), opens it.
    /// $1 pid, $2 new app, $3 destination, $4 where the old one waits. REAL_UPDATE_NO_OPEN=1 skips the open (tests).
    nonisolated static let installScript = """
    pid="$1"; new="$2"; dest="$3"; aside="$4"
    n=0
    while kill -0 "$pid" 2>/dev/null; do n=$((n+1)); [ "$n" -gt 600 ] && exit 1; sleep 0.1; done
    rm -rf "$aside"
    if mv "$dest" "$aside"; then
      if ditto "$new" "$dest"; then rm -rf "$aside" "$new"; else rm -rf "$dest"; mv "$aside" "$dest"; fi
    fi
    [ -n "$REAL_UPDATE_NO_OPEN" ] || open "$dest"
    """

    /// Starts the install script for `pid` (it outlives this process). → the script's process.
    @discardableResult
    nonisolated static func launchInstall(pid: Int32, new: URL, dest: URL, aside: URL, environment: [String: String]? = nil) throws -> Process {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/sh")
        process.arguments = ["-c", installScript, "real-update", String(pid), new.path, dest.path, aside.path]
        if let environment { process.environment = environment }
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        try process.run()
        return process
    }

    /// "Restart to update": hand over to the script, then quit (the app delegate stops the server first).
    func installAndRelaunch() {
        guard case .ready(let release) = phase, let staged else { return }
        do {
            try Updater.launchInstall(pid: ProcessInfo.processInfo.processIdentifier, new: staged, dest: bundleURL,
                                      aside: staged.deletingLastPathComponent().appendingPathComponent("Real-old.app"))
            Log.app.info("installing Real \(release.version, privacy: .public) on quit")
            NSApp.terminate(nil)
        } catch {
            set(.failed("Could not start the update: \(error.localizedDescription)"), announce: true)
        }
    }
}

/// What the page gets (orbitApp.updateState): Settings → About and the update toasts.
struct UpdateState: Encodable, Equatable, Sendable {
    let phase: String
    let current: String
    let version: String?
    let notesUrl: String?
    let notes: String?
    let message: String?
    let canInstall: Bool
    let announce: Bool

    init(_ phase: Updater.Phase, current: String, canInstall: Bool, announce: Bool) {
        self.phase = phase.name
        self.current = current
        version = phase.release?.version
        notesUrl = phase.release?.pageURL.absoluteString
        notes = phase.release.map(\.notes).flatMap { $0.isEmpty ? nil : $0 }
        if case .failed(let text) = phase { message = text } else { message = nil }
        self.canInstall = canInstall
        self.announce = announce
    }
}
