// Interface zoom (⌘+ / ⌘− / ⌘0), like a browser's page zoom: one level for the main window and the palette,
// remembered across launches. The View menu and the web Settings tab (bridge message `zoom`) change it.
import Foundation

enum ZoomAction: String, Equatable, Sendable {
    case zoomIn = "in"
    case zoomOut = "out"
    case reset
}

@MainActor
final class InterfaceZoom {
    /// The steps ⌘+ and ⌘− walk through, as in Safari and Chrome.
    static let levels: [Double] = [0.5, 0.67, 0.75, 0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0]
    static let defaultsKey = "interfaceZoom"

    /// Called with the new level after every change.
    var onChange: ((Double) -> Void)?
    private(set) var level: Double
    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        level = Self.clamp(defaults.object(forKey: Self.defaultsKey) as? Double ?? 1)
    }

    var canZoomIn: Bool { level < Self.levels.last! - 0.001 }
    var canZoomOut: Bool { level > Self.levels.first! + 0.001 }
    var isActualSize: Bool { abs(level - 1) < 0.001 }

    func apply(_ action: ZoomAction) {
        switch action {
        case .zoomIn: set(Self.step(from: level, up: true))
        case .zoomOut: set(Self.step(from: level, up: false))
        case .reset: set(1)
        }
    }

    private func set(_ value: Double) {
        let next = Self.clamp(value)
        guard abs(next - level) > 0.0001 else { return }
        level = next
        if isActualSize { defaults.removeObject(forKey: Self.defaultsKey) } else { defaults.set(next, forKey: Self.defaultsKey) }
        onChange?(next)
    }

    /// The next level up or down from any value (a stored value need not be one of the steps).
    static func step(from value: Double, up: Bool) -> Double {
        if up { return levels.first { $0 > value + 0.001 } ?? levels.last! }
        return levels.last { $0 < value - 0.001 } ?? levels.first!
    }

    static func clamp(_ value: Double) -> Double {
        guard value.isFinite else { return 1 }
        return min(max(value, levels.first!), levels.last!)
    }
}
