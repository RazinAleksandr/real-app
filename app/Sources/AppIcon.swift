// Settings → App Icon: the icon Real wears in the Dock, ⌘Tab and Mission Control. Kept in the app's defaults (`appIcon`, none for
// Classic, the app's own), so updates keep it. While Real runs the app sets it; while it is closed its Dock tile
// plugin does (app/DockTile). Nothing is written into Real.app: that would break the signature, which updates and the
// permissions macOS gave depend on. Finder and Spotlight therefore keep showing Classic.
import AppKit

@MainActor
struct AppIcon {
    static let defaultsKey = "appIcon"
    static let classic = "classic"
    static var notification: Notification.Name { Notification.Name("\(Bundle.main.bundleIdentifier ?? "local.orbit.app").appIcon") }

    var defaults: UserDefaults = .standard

    /// The pictures, the same files Settings shows (web/public/app-icons).
    static func picture(_ id: String) -> NSImage? {
        guard id.allSatisfy({ $0.isASCII && $0.isLetter }),
              let url = Bundle.main.url(forResource: id, withExtension: "png", subdirectory: "web/app-icons") else { return nil }
        return NSImage(contentsOf: url)
    }

    /// The one chosen; Classic when this version has no such picture.
    var current: String {
        guard let id = defaults.string(forKey: Self.defaultsKey), Self.picture(id) != nil else { return Self.classic }
        return id
    }

    /// False: no such icon, nothing changed.
    @discardableResult
    func choose(_ id: String) -> Bool {
        guard Self.picture(id) != nil else { return false }
        if id == Self.classic { defaults.removeObject(forKey: Self.defaultsKey) } else { defaults.set(id, forKey: Self.defaultsKey) }
        return true
    }

    /// The running app's icon; again after each change of the activation policy, which draws a new Dock tile.
    func apply() {
        let id = current
        NSApp.applicationIconImage = id == Self.classic ? nil : Self.picture(id)
    }

    /// Tells the Dock's plugin.
    func announce() {
        CFPreferencesAppSynchronize(kCFPreferencesCurrentApplication)
        DistributedNotificationCenter.default().postNotificationName(Self.notification, object: nil, userInfo: nil, deliverImmediately: true)
    }
}
