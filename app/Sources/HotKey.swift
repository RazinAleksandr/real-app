// A system-wide hot key through Carbon's RegisterEventHotKey. Unlike an event tap it needs no Accessibility
// permission: the window server delivers the key to the app as a Carbon event.
import Carbon.HIToolbox

@MainActor
final class HotKey {
    /// "⌥Space", for menus.
    let displayName: String
    private(set) var isRegistered = false
    /// The last Carbon status; eventHotKeyExistsErr means another app owns the combination.
    private(set) var lastStatus: OSStatus = noErr

    private let keyCode: UInt32
    private let modifiers: UInt32
    private let action: () -> Void
    private let id: UInt32
    private var hotKeyRef: EventHotKeyRef?
    private var handlerRef: EventHandlerRef?

    /// eventHotKeyExistsErr (CarbonEvents.h), not exported to Swift.
    static let alreadyTaken: OSStatus = -9878

    private static var nextId: UInt32 = 1
    private static let signature: OSType = 0x4F52_4254 // 'ORBT'

    init(keyCode: Int, modifiers: Int, displayName: String, action: @escaping () -> Void) {
        self.keyCode = UInt32(keyCode)
        self.modifiers = UInt32(modifiers)
        self.displayName = displayName
        self.action = action
        id = Self.nextId
        Self.nextId += 1
    }

    static func optionSpace(_ action: @escaping () -> Void) -> HotKey {
        HotKey(keyCode: kVK_Space, modifiers: optionKey, displayName: "⌥Space", action: action)
    }

    @discardableResult
    func register() -> Bool {
        guard !isRegistered else { return true }
        guard installHandler() else { return false }
        var ref: EventHotKeyRef?
        let hotKeyId = EventHotKeyID(signature: Self.signature, id: id)
        lastStatus = RegisterEventHotKey(keyCode, modifiers, hotKeyId, GetApplicationEventTarget(), 0, &ref)
        guard lastStatus == noErr, let ref else {
            Log.app.error("\(self.displayName) is not available (Carbon status \(self.lastStatus))")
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
