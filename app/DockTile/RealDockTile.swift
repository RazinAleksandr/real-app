// Real's Dock tile plugin (NSDockTilePlugIn): the Dock loads it for a Real that stays in the Dock and asks it for the
// icon while Real is closed. It shows the icon chosen in Settings → App Icon (Sources/AppIcon.swift) and nothing
// else; for Classic it shows nothing of its own, so the app's icon is drawn as always. The app bundle never changes:
// an icon written into it would break its signature.
import AppKit

@objc(RealDockTile)
final class RealDockTile: NSObject, NSDockTilePlugIn {
    private var observer: NSObjectProtocol?

    /// The app this plugin is in: Real.app/Contents/PlugIns/RealDockTile.docktileplugin.
    private let app = Bundle(url: Bundle(for: RealDockTile.self).bundleURL
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent())

    func setDockTile(_ dockTile: NSDockTile?) {
        if let observer { DistributedNotificationCenter.default().removeObserver(observer) }
        observer = nil
        guard let dockTile, let id = app?.bundleIdentifier else { return }
        show(on: dockTile, bundleID: id)
        observer = DistributedNotificationCenter.default().addObserver(
            forName: Notification.Name("\(id).appIcon"), object: nil, queue: .main) { [weak self] _ in
            self?.show(on: dockTile, bundleID: id)
        }
    }

    private func show(on tile: NSDockTile, bundleID: String) {
        CFPreferencesAppSynchronize(bundleID as CFString)
        let id = CFPreferencesCopyAppValue("appIcon" as CFString, bundleID as CFString) as? String
        let image = id.flatMap { app?.url(forResource: $0, withExtension: "png", subdirectory: "web/app-icons") }.flatMap(NSImage.init(contentsOf:))
        tile.contentView = image.map { NSImageView(image: $0) } // nil: the app's own icon
        (tile.contentView as? NSImageView)?.imageScaling = .scaleProportionallyUpOrDown
        tile.display()
    }
}
