// The palette's shortcut over any app (APP.md "Palette shortcut"): a system-wide hot key through Carbon's
// RegisterEventHotKey. Unlike an event tap it needs no Accessibility permission: the window server delivers the key to
// the app as a Carbon event. The user can change it or turn it off in Settings; the choice is kept in the app's defaults.
import AppKit
import Carbon.HIToolbox

/// A key with modifiers, as Carbon registers it: a virtual key code (the key's place, not its letter) and Carbon's
/// modifier flags (cmdKey, optionKey, controlKey, shiftKey).
struct KeyCombo: Equatable, Sendable {
    let keyCode: Int
    let modifiers: Int

    static let optionSpace = KeyCombo(keyCode: kVK_Space, modifiers: optionKey)
    static let allModifiers = cmdKey | optionKey | controlKey | shiftKey

    /// The keys Real accepts: the page's KeyboardEvent.code, Carbon's key code, the name shown and the menu's key.
    private struct Key {
        let code: String
        let keyCode: Int
        let label: String
        let menuKey: String
    }

    private static let keys: [Key] = {
        let letters = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ")
        let letterCodes = [kVK_ANSI_A, kVK_ANSI_B, kVK_ANSI_C, kVK_ANSI_D, kVK_ANSI_E, kVK_ANSI_F, kVK_ANSI_G, kVK_ANSI_H,
                           kVK_ANSI_I, kVK_ANSI_J, kVK_ANSI_K, kVK_ANSI_L, kVK_ANSI_M, kVK_ANSI_N, kVK_ANSI_O, kVK_ANSI_P,
                           kVK_ANSI_Q, kVK_ANSI_R, kVK_ANSI_S, kVK_ANSI_T, kVK_ANSI_U, kVK_ANSI_V, kVK_ANSI_W, kVK_ANSI_X,
                           kVK_ANSI_Y, kVK_ANSI_Z]
        let digitCodes = [kVK_ANSI_0, kVK_ANSI_1, kVK_ANSI_2, kVK_ANSI_3, kVK_ANSI_4, kVK_ANSI_5, kVK_ANSI_6, kVK_ANSI_7,
                          kVK_ANSI_8, kVK_ANSI_9]
        let fKeys = [kVK_F1, kVK_F2, kVK_F3, kVK_F4, kVK_F5, kVK_F6, kVK_F7, kVK_F8, kVK_F9, kVK_F10, kVK_F11, kVK_F12]
        var keys = [Key(code: "Space", keyCode: kVK_Space, label: "Space", menuKey: " ")]
        keys += zip(letters, letterCodes).map { Key(code: "Key\($0)", keyCode: $1, label: "\($0)", menuKey: "\($0)".lowercased()) }
        keys += digitCodes.enumerated().map { Key(code: "Digit\($0)", keyCode: $1, label: "\($0)", menuKey: "\($0)") }
        keys += fKeys.enumerated().map {
            Key(code: "F\($0 + 1)", keyCode: $1, label: "F\($0 + 1)", menuKey: String(Character(UnicodeScalar(NSF1FunctionKey + $0)!)))
        }
        keys += [("Minus", kVK_ANSI_Minus, "-"), ("Equal", kVK_ANSI_Equal, "="), ("BracketLeft", kVK_ANSI_LeftBracket, "["),
                 ("BracketRight", kVK_ANSI_RightBracket, "]"), ("Backslash", kVK_ANSI_Backslash, "\\"),
                 ("Semicolon", kVK_ANSI_Semicolon, ";"), ("Quote", kVK_ANSI_Quote, "'"), ("Comma", kVK_ANSI_Comma, ","),
                 ("Period", kVK_ANSI_Period, "."), ("Slash", kVK_ANSI_Slash, "/"), ("Backquote", kVK_ANSI_Grave, "`")]
            .map { Key(code: $0, keyCode: $1, label: $2, menuKey: $2) }
        return keys
    }()

    private var key: Key? { Self.keys.first { $0.keyCode == keyCode } }

    init(keyCode: Int, modifiers: Int) {
        self.keyCode = keyCode
        self.modifiers = modifiers & Self.allModifiers
    }

    /// From the page: a KeyboardEvent's code and modifier keys. Nil for a key Real does not take (Tab, arrows, Escape…).
    init?(code: String, command: Bool, option: Bool, control: Bool, shift: Bool) {
        guard let key = Self.keys.first(where: { $0.code == code }) else { return nil }
        self.init(keyCode: key.keyCode, modifiers: (command ? cmdKey : 0) | (option ? optionKey : 0)
                  | (control ? controlKey : 0) | (shift ? shiftKey : 0))
    }

    /// "⌥Space", "⌥⌘P": the modifiers in the Mac's order (⌃⌥⇧⌘), then the key.
    var name: String {
        var name = ""
        if modifiers & controlKey != 0 { name += "⌃" }
        if modifiers & optionKey != 0 { name += "⌥" }
        if modifiers & shiftKey != 0 { name += "⇧" }
        if modifiers & cmdKey != 0 { name += "⌘" }
        return name + (key?.label ?? "?")
    }

    /// The menu item's key equivalent, so the menu-bar item shows the same shortcut.
    var menuKey: String { key?.menuKey ?? "" }

    var menuModifiers: NSEvent.ModifierFlags {
        var flags: NSEvent.ModifierFlags = []
        if modifiers & controlKey != 0 { flags.insert(.control) }
        if modifiers & optionKey != 0 { flags.insert(.option) }
        if modifiers & shiftKey != 0 { flags.insert(.shift) }
        if modifiers & cmdKey != 0 { flags.insert(.command) }
        return flags
    }

    /// Shortcuts of macOS itself: Spotlight, input sources, the emoji viewer, screenshots, lock screen. Carbon would
    /// accept them, and both would fire.
    private static let system: [KeyCombo] = [
        KeyCombo(keyCode: kVK_Space, modifiers: cmdKey), KeyCombo(keyCode: kVK_Space, modifiers: controlKey),
        KeyCombo(keyCode: kVK_Space, modifiers: controlKey | optionKey), KeyCombo(keyCode: kVK_Space, modifiers: optionKey | cmdKey),
        KeyCombo(keyCode: kVK_Space, modifiers: controlKey | cmdKey), KeyCombo(keyCode: kVK_ANSI_Q, modifiers: controlKey | cmdKey),
        KeyCombo(keyCode: kVK_ANSI_3, modifiers: shiftKey | cmdKey), KeyCombo(keyCode: kVK_ANSI_4, modifiers: shiftKey | cmdKey),
        KeyCombo(keyCode: kVK_ANSI_5, modifiers: shiftKey | cmdKey),
    ]

    /// Why this combination cannot be the palette's shortcut, as the sentence Settings shows; nil when it can be tried.
    var refusal: String? {
        if key == nil { return "That key cannot be used. Pick another." }
        if modifiers & (cmdKey | optionKey | controlKey) == 0 { return "Add ⌘, ⌥ or ⌃ to the key." }
        if Self.system.contains(self) { return "macOS uses \(name). Pick another." }
        // ⌘ and a key alone (⌘Q, ⌘C, ⌘W) is every app's own shortcut: taken over everywhere, it would break them.
        if modifiers == cmdKey && keyCode != kVK_Space && !(key?.code.hasPrefix("F") ?? false) {
            return "Every app uses \(name). Pick another."
        }
        return nil
    }

    /// For the defaults: "keyCode,modifiers".
    var stored: String { "\(keyCode),\(modifiers)" }

    init?(stored: String) {
        let parts = stored.split(separator: ",").compactMap { Int($0) }
        guard parts.count == 2 else { return nil }
        self.init(keyCode: parts[0], modifiers: parts[1])
        guard key != nil else { return nil }
    }
}

@MainActor
final class HotKey {
    let combo: KeyCombo
    /// "⌥Space", for menus.
    var displayName: String { combo.name }
    private(set) var isRegistered = false
    /// The last Carbon status; eventHotKeyExistsErr means another app owns the combination.
    private(set) var lastStatus: OSStatus = noErr

    private let action: () -> Void
    private let id: UInt32
    private var hotKeyRef: EventHotKeyRef?
    private var handlerRef: EventHandlerRef?

    /// eventHotKeyExistsErr (CarbonEvents.h), not exported to Swift.
    static let alreadyTaken: OSStatus = -9878

    private static var nextId: UInt32 = 1
    private static let signature: OSType = 0x4F52_4254 // 'ORBT'

    init(_ combo: KeyCombo, action: @escaping () -> Void) {
        self.combo = combo
        self.action = action
        id = Self.nextId
        Self.nextId += 1
    }

    static func optionSpace(_ action: @escaping () -> Void) -> HotKey {
        HotKey(.optionSpace, action: action)
    }

    /// Exclusive: Carbon tells only an exclusive registration that another app holds the same combination
    /// (eventHotKeyExistsErr) and keeps it from firing in both. An app that registers without it goes unnoticed.
    @discardableResult
    func register() -> Bool {
        guard !isRegistered else { return true }
        guard installHandler() else { return false }
        var ref: EventHotKeyRef?
        let hotKeyId = EventHotKeyID(signature: Self.signature, id: id)
        lastStatus = RegisterEventHotKey(UInt32(combo.keyCode), UInt32(combo.modifiers), hotKeyId, GetApplicationEventTarget(),
                                         OptionBits(kEventHotKeyExclusive), &ref)
        guard lastStatus == noErr, let ref else {
            Log.app.error("\(self.displayName) is not available (Carbon status \(self.lastStatus))")
            if let handlerRef { RemoveEventHandler(handlerRef) }
            handlerRef = nil
            return false
        }
        hotKeyRef = ref
        isRegistered = true
        return true
    }

    func unregister() {
        if let hotKeyRef { UnregisterEventHotKey(hotKeyRef) }
        if let handlerRef { RemoveEventHandler(handlerRef) }
        hotKeyRef = nil
        handlerRef = nil
        isRegistered = false
    }

    fileprivate func handle(_ pressed: EventHotKeyID) {
        guard pressed.signature == Self.signature, pressed.id == id else { return }
        action()
    }

    /// One Carbon handler per hot key; `self` is passed unretained, so call `unregister()` before releasing it.
    private func installHandler() -> Bool {
        guard handlerRef == nil else { return true }
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        let status = InstallEventHandler(GetApplicationEventTarget(), { _, event, userData in
            guard let event, let userData else { return OSStatus(eventNotHandledErr) }
            var pressed = EventHotKeyID()
            let status = GetEventParameter(event, EventParamName(kEventParamDirectObject),
                                           EventParamType(typeEventHotKeyID), nil,
                                           MemoryLayout<EventHotKeyID>.size, nil, &pressed)
            guard status == noErr else { return status }
            // Carbon dispatches application events on the main thread.
            let hotKey = Unmanaged<HotKey>.fromOpaque(userData).takeUnretainedValue()
            MainActor.assumeIsolated { hotKey.handle(pressed) }
            return noErr
        }, 1, &spec, Unmanaged.passUnretained(self).toOpaque(), &handlerRef)
        lastStatus = status
        return status == noErr
    }
}

/// What Settings asks of the palette's shortcut (bridge message `paletteShortcut`).
enum ShortcutChange: Equatable, Sendable {
    case set(KeyCombo)
    /// A key Real does not take: refused with a sentence, nothing changes.
    case unsupported
    case off
    case reset
}

/// The palette's shortcut: ⌥Space unless the user picked another or turned it off. Kept in the defaults
/// (`paletteShortcut`: "keyCode,modifiers" or "off"; none means ⌥Space) and registered again at once on each change.
@MainActor
final class PaletteShortcut {
    enum State: String, Sendable {
        case registered, off, taken
    }

    static let defaultsKey = "paletteShortcut"

    /// The chosen combination; nil when the user turned it off.
    private(set) var combo: KeyCombo?
    private var hotKey: HotKey?
    private let defaults: UserDefaults
    private let action: () -> Void

    init(defaults: UserDefaults = .standard, action: @escaping () -> Void) {
        self.defaults = defaults
        self.action = action
        switch defaults.string(forKey: Self.defaultsKey) {
        case "off": combo = nil
        case let stored?: combo = KeyCombo(stored: stored) ?? .optionSpace
        case nil: combo = .optionSpace
        }
    }

    var state: State {
        guard combo != nil else { return .off }
        return hotKey?.isRegistered == true ? .registered : .taken
    }

    var lastStatus: OSStatus { hotKey?.lastStatus ?? noErr }

    /// What Settings shows under the row while another app holds the shortcut.
    var takenMessage: String? {
        guard state == .taken, let combo else { return nil }
        return Self.taken(combo)
    }

    private static func taken(_ combo: KeyCombo) -> String { "Another app uses \(combo.name). Pick another." }

    func start() {
        guard hotKey == nil, let combo else { return }
        let next = HotKey(combo, action: action)
        next.register()
        hotKey = next
    }

    func stop() {
        hotKey?.unregister()
        hotKey = nil
    }

    /// Applies a change from Settings. Nil when it was made; else why not, as a sentence, and the old shortcut stays.
    func apply(_ change: ShortcutChange) -> String? {
        switch change {
        case .unsupported:
            return "That key cannot be used. Pick another."
        case .off:
            stop()
            combo = nil
            defaults.set("off", forKey: Self.defaultsKey)
            return nil
        case .reset:
            return use(.optionSpace)
        case .set(let next):
            if let refusal = next.refusal { return refusal }
            return use(next)
        }
    }

    /// The new combination is registered before the old one goes, so a combination another app holds leaves the
    /// old one working.
    private func use(_ next: KeyCombo) -> String? {
        if next == combo, state == .registered { return nil }
        if next == combo { stop() } // the same combination, taken before: try it again
        let candidate = HotKey(next, action: action)
        guard candidate.register() else {
            if hotKey == nil { start() } // the old one back (or the same one, still taken)
            return candidate.lastStatus == HotKey.alreadyTaken ? Self.taken(next) : "\(next.name) could not be set. Pick another."
        }
        stop()
        hotKey = candidate
        combo = next
        if next == .optionSpace { defaults.removeObject(forKey: Self.defaultsKey) } else { defaults.set(next.stored, forKey: Self.defaultsKey) }
        return nil
    }
}
