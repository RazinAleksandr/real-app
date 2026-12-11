// Files dragged onto the main window from Finder (or any app that drags files), taken the way a terminal app takes
// them: their paths go to the page (orbitApp.dropFiles) with the drop point, and the page pastes them into the chat
// under the pointer. Claude Code and Codex turn a pasted image path into an attachment.
//
// A file of the user's own (Finder) goes by its own path. Anything else is first written to a new folder under
// ORBIT_HOME/uploads (the server clears uploads after a week), because its path would not outlive the drag:
// - the screenshot thumbnail in the corner of the screen drags a file URL into a temporary folder
//   (…/T/TemporaryItems/NSIRD_screencaptureui_*/Screenshot ….png) that macOS deletes, or moves to the Desktop, as soon
//   as the drop ends, before an agent reads the path. It is copied here, while the drop is still running;
// - a drag that only promises its files (Photos, Mail) has them written there;
// - a drag of bare image data (PNG or TIFF, no file) is saved there as a PNG.
// Other drags (tabs inside the page, text, links, images from a browser) stay WebKit's. Each drop is logged
// (subsystem local.orbit.app, category drop) with the pasteboard types it carried.
import AppKit
import WebKit

final class FileDropWebView: WKWebView {
    /// The dropped files' paths and the drop point in page (CSS) pixels.
    var onDropFiles: (([String], CGPoint) -> Void)?
    /// Where files that cannot go by their own path are written (ORBIT_HOME/uploads).
    var uploadsFolder = AppPaths().orbitHome.appendingPathComponent("uploads", isDirectory: true)
    private let promiseQueue = OperationQueue()

    override init(frame: CGRect, configuration: WKWebViewConfiguration) {
        super.init(frame: frame, configuration: configuration)
        // WebKit registers file URLs, not file promises: a promising drag would not be offered to this view.
        registerForDraggedTypes(registeredDraggedTypes + NSFilePromiseReceiver.readableDraggedTypes.map { NSPasteboard.PasteboardType($0) })
    }

    required init?(coder: NSCoder) {
        super.init(coder: coder)
    }

    static func promises(in pasteboard: NSPasteboard) -> [NSFilePromiseReceiver] {
        (pasteboard.readObjects(forClasses: [NSFilePromiseReceiver.self], options: nil) as? [NSFilePromiseReceiver]) ?? []
    }

    static func fileURLs(in pasteboard: NSPasteboard) -> [URL] {
        let options: [NSPasteboard.ReadingOptionKey: Any] = [.urlReadingFileURLsOnly: true]
        return (pasteboard.readObjects(forClasses: [NSURL.self], options: options) as? [URL]) ?? []
    }

    /// A file that another app keeps only for the drag: in a temporary folder (the screenshot thumbnail's
    /// TemporaryItems/NSIRD_screencaptureui_*), not one of the user's own files.
    static func isTransient(_ url: URL) -> Bool {
        let path = url.resolvingSymlinksInPath().path
        let temp = URL(fileURLWithPath: NSTemporaryDirectory()).resolvingSymlinksInPath().path
        return url.pathComponents.contains("TemporaryItems") || path.hasPrefix(temp.hasSuffix("/") ? temp : temp + "/")
            || path.hasPrefix("/private/var/folders/") || path.hasPrefix("/var/folders/")
    }

    /// The image a drag carries as data (PNG or TIFF) as PNG bytes.
    static func imageData(in pasteboard: NSPasteboard) -> Data? {
        if let png = pasteboard.data(forType: .png) { return png }
        guard let tiff = pasteboard.data(forType: .tiff), let rep = NSBitmapImageRep(data: tiff) else { return nil }
        return rep.representation(using: .png, properties: [:])
    }

    /// Bare image data: a PNG or TIFF with no file and no link.
    static func hasImageData(_ pasteboard: NSPasteboard) -> Bool {
        let types = pasteboard.types ?? []
        return !types.contains(.fileURL) && !types.contains(.URL) && (types.contains(.png) || types.contains(.tiff))
    }

    /// The pasteboard types of each item, for the log.
    static func describe(_ pasteboard: NSPasteboard) -> String {
        (pasteboard.pasteboardItems ?? []).map { "[" + $0.types.map(\.rawValue).joined(separator: ", ") + "]" }.joined(separator: " ")
    }

    /// Whether this drag is one this view takes as files. `external`: it comes from another app (bare image data
    /// is taken only then; an image dragged inside the page stays WebKit's).
    static func carriesFiles(_ pasteboard: NSPasteboard, external: Bool) -> Bool {
        !fileURLs(in: pasteboard).isEmpty || !promises(in: pasteboard).isEmpty || (external && hasImageData(pasteboard))
    }

    /// The files of a drop as paths the page can paste: `deliver` gets them, at once for files on disk (temporary
    /// ones copied first, see the note at the top), later for promised files, one call per file as each is written.
    /// False when the drop carries nothing this view takes.
    func takeFiles(from pasteboard: NSPasteboard, external: Bool, deliver: @escaping ([String]) -> Void) -> Bool {
        Log.drop.info("drop: \(Self.describe(pasteboard), privacy: .public)")
        var folder: URL?
        func newFolder() throws -> URL {
            if let folder { return folder }
            let stamp = ISO8601DateFormatter().string(from: Date()).prefix(10)
            let made = uploadsFolder.appendingPathComponent("\(stamp)-\(UUID().uuidString.prefix(8).lowercased())", isDirectory: true)
            try FileManager.default.createDirectory(at: made, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            folder = made
            return made
        }
        let urls = Self.fileURLs(in: pasteboard)
        if !urls.isEmpty {
            var paths: [String] = []
            for url in urls {
                guard Self.isTransient(url) else { paths.append(url.path); continue }
                do {
                    let copy = try newFolder().appendingPathComponent(url.lastPathComponent)
                    try FileManager.default.copyItem(at: url, to: copy)
                    Log.drop.info("drop: copied a temporary file (\(url.path, privacy: .private))")
                    paths.append(copy.path)
                } catch {
                    Log.drop.error("drop: could not copy \(url.path, privacy: .private): \(error.localizedDescription, privacy: .public)")
                }
            }
            if !paths.isEmpty {
                deliver(paths)
                return true
            }
        }
        let receivers = Self.promises(in: pasteboard)
        if !receivers.isEmpty, let into = try? newFolder() {
            for receiver in receivers {
                receiver.receivePromisedFiles(atDestination: into, options: [:], operationQueue: promiseQueue) { url, error in
                    if let error {
                        Log.drop.error("drop: a promised file failed: \(error.localizedDescription, privacy: .public)")
                        return
                    }
                    DispatchQueue.main.async { deliver([url.path]) }
                }
            }
            return true
        }
        // Bare image data, or the image beside a temporary file that could not be copied.
        if external && Self.hasImageData(pasteboard) || !urls.isEmpty, let png = Self.imageData(in: pasteboard), let into = try? newFolder() {
            let stamp = ISO8601DateFormatter().string(from: Date()).replacingOccurrences(of: ":", with: "-").prefix(19)
            let name = urls.first.map { $0.deletingPathExtension().lastPathComponent } ?? "dropped-\(stamp)"
            let file = into.appendingPathComponent("\(name).png")
            if (try? png.write(to: file, options: .atomic)) != nil {
                deliver([file.path])
                return true
            }
        }
        if let folder { try? FileManager.default.removeItem(at: folder) }
        guard !urls.isEmpty else { return false }
        deliver(urls.map(\.path)) // nothing better: the paths as they are
        return true
    }

    /// A point in this view's coordinates as page pixels: from the top left, divided by the interface zoom.
    static func pagePoint(_ point: CGPoint, height: CGFloat, flipped: Bool, zoom: CGFloat) -> CGPoint {
        let z = zoom > 0 ? zoom : 1
        return CGPoint(x: point.x / z, y: (flipped ? point.y : height - point.y) / z)
    }

    private func carriesFiles(_ info: NSDraggingInfo) -> Bool {
        onDropFiles != nil && Self.carriesFiles(info.draggingPasteboard, external: info.draggingSource == nil)
    }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        carriesFiles(sender) ? .copy : super.draggingEntered(sender)
    }

    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation {
        carriesFiles(sender) ? .copy : super.draggingUpdated(sender)
    }

    override func draggingExited(_ sender: NSDraggingInfo?) {
        if let sender, carriesFiles(sender) { return }
        super.draggingExited(sender)
    }

    override func prepareForDragOperation(_ sender: NSDraggingInfo) -> Bool {
        carriesFiles(sender) ? true : super.prepareForDragOperation(sender)
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        guard let onDropFiles, carriesFiles(sender) else { return super.performDragOperation(sender) }
        let point = Self.pagePoint(convert(sender.draggingLocation, from: nil), height: bounds.height, flipped: isFlipped, zoom: pageZoom)
        return takeFiles(from: sender.draggingPasteboard, external: sender.draggingSource == nil) { onDropFiles($0, point) }
    }

    override func concludeDragOperation(_ sender: NSDraggingInfo?) {
        if let sender, carriesFiles(sender) { return }
        super.concludeDragOperation(sender)
    }
}
