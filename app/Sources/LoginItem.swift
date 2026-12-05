// "Launch at Login" through SMAppService.mainApp. Off by default; only the user's menu click turns it on.
import ServiceManagement

@MainActor
final class LoginItem {
    enum State: Equatable {
        case enabled
        case disabled
        /// Registered, but the user has to allow it in System Settings → General → Login Items.
        case requiresApproval
    }

    /// The last failure, shown in the menu until the next successful toggle.
    private(set) var lastError: String?

    var state: State {
        switch SMAppService.mainApp.status {
        case .enabled: return .enabled
        case .requiresApproval: return .requiresApproval
        default: return .disabled // .notRegistered, .notFound
        }
    }

    func toggle() {
        do {
            if state == .disabled {
                try SMAppService.mainApp.register()
                if state == .requiresApproval { SMAppService.openSystemSettingsLoginItems() }
            } else {
                try SMAppService.mainApp.unregister()
            }
            lastError = nil
        } catch {
            lastError = error.localizedDescription
            Log.app.error("login item: \(error.localizedDescription)")
        }
    }
}
