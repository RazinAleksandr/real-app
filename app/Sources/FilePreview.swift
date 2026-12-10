// Files from a chat's links (web/src/filelinks.js, bridge messages previewFile, openFile and openFolder): Quick Look
// shows one, NSWorkspace opens it in its app, a folder opens in Finder. Real never shows or edits a file itself.
import AppKit
import Quartz

@MainActor
final class FilePreview: NSObject, QLPreviewPanelDataSource, QLPreviewPanelDelegate {
    static let shared = FilePreview()
    private var url: URL?

    /// An absolute path (or ~/…) to a file that exists, else nil: the page sends paths the server found, checked again.
    nonisolated static func existingFile(_ path: String) -> URL? {
        let expanded = (path as NSString).expandingTildeInPath
        var isDirectory: ObjCBool = false
        guard expanded.hasPrefix("/"),
              FileManager.default.fileExists(atPath: expanded, isDirectory: &isDirectory),
              !isDirectory.boolValue else { return nil }
        return URL(fileURLWithPath: expanded).standardizedFileURL
    }

    /// An absolute path (or ~/…) to a folder that exists, else nil.
    nonisolated static func existingFolder(_ path: String) -> URL? {
        let expanded = (path as NSString).expandingTildeInPath
        var isDirectory: ObjCBool = false
        guard expanded.hasPrefix("/"),
              FileManager.default.fileExists(atPath: expanded, isDirectory: &isDirectory),
              isDirectory.boolValue else { return nil }
        return URL(fileURLWithPath: expanded, isDirectory: true).standardizedFileURL
    }

    /// Quick Look, over the window; a second file replaces the first. Space or Esc closes it.
    func preview(_ path: String) {
        guard let url = Self.existingFile(path) else { return Log.bridge.error("previewFile: no such file") }
        self.url = url
        guard let panel = QLPreviewPanel.shared() else { return }
        if panel.isVisible {
            panel.reloadData()
        } else {
            panel.makeKeyAndOrderFront(nil)
        }
    }

    /// The file in its own app (the one Finder would use).
    func open(_ path: String) {
        guard let url = Self.existingFile(path) else { return Log.bridge.error("openFile: no such file") }
        NSWorkspace.shared.open(url)
    }

    /// The folder in Finder. A package (an .app, a .bundle) is selected in its parent rather than opened: opening one
    /// would launch the app.
    func openFolder(_ path: String) {
        guard let url = Self.existingFolder(path) else { return Log.bridge.error("openFolder: no such folder") }
        if NSWorkspace.shared.isFilePackage(atPath: url.path) {
            NSWorkspace.shared.activateFileViewerSelecting([url])
        } else {
            NSWorkspace.shared.open(url)
        }
    }

    // MARK: QLPreviewPanelDataSource (called on the main thread)

    nonisolated func numberOfPreviewItems(in panel: QLPreviewPanel!) -> Int {
        MainActor.assumeIsolated { url == nil ? 0 : 1 }
    }

    nonisolated func previewPanel(_ panel: QLPreviewPanel!, previewItemAt index: Int) -> (any QLPreviewItem)! {
        MainActor.assumeIsolated { url as NSURL? }
    }
}

// The panel asks the responder chain, which ends at the application's delegate, who controls it.
extension AppDelegate {
    override func acceptsPreviewPanelControl(_ panel: QLPreviewPanel!) -> Bool { true }

    override func beginPreviewPanelControl(_ panel: QLPreviewPanel!) {
        panel.dataSource = FilePreview.shared
        panel.delegate = FilePreview.shared
    }

    override func endPreviewPanelControl(_ panel: QLPreviewPanel!) {
        panel.dataSource = nil
        panel.delegate = nil
    }
}
