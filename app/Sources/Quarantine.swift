// A copy downloaded from the web (the release DMG) carries com.apple.quarantine on every file of the bundle. Gatekeeper
// asks about the app once, when the user first opens it, but it would also kill the unsigned helpers the server runs
// later, such as node-pty's spawn-helper, which every terminal needs. So once the user has let Real start, Real
// releases its own bundle from quarantine, as Sparkle does with the updates it installs. A bundle without the attribute
// (a local build, or after `xattr -dr`) is left alone, and so is one Real cannot write (a translocated copy).
import Foundation

enum Quarantine {
    static let attribute = "com.apple.quarantine"

    static func isQuarantined(_ path: String) -> Bool {
        getxattr(path, attribute, nil, 0, 0, XATTR_NOFOLLOW) >= 0
    }

    /// Removes the attribute from `root` and everything under it; returns how many items had it.
    @discardableResult
    static func release(_ root: String) -> Int {
        var released = 0
        func strip(_ path: String) {
            if isQuarantined(path), removexattr(path, attribute, XATTR_NOFOLLOW) == 0 { released += 1 }
        }
        let items = FileManager.default.enumerator(atPath: root)
        while let relative = items?.nextObject() as? String { strip((root as NSString).appendingPathComponent(relative)) }
        strip(root) // last: a failed run is retried at the next launch, because the bundle itself still has it
        return released
    }

    /// At launch: Real's own bundle, only when it (or its Resources, should approval have cleared only the top) is
    /// quarantined.
    static func releaseOwnBundle() {
        let bundle = Bundle.main.bundlePath
        guard isQuarantined(bundle) || isQuarantined("\(bundle)/Contents/Resources") else { return }
        let released = release(bundle)
        NSLog("Real: released %d items of %@ from quarantine", released, bundle)
    }
}
