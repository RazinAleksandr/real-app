// Files dragged onto the main window from Finder (or any app that drags file URLs), taken the way a terminal app
// takes them: their own paths go to the page (orbitApp.dropFiles) with the drop point, and the page pastes them
// into the chat under the pointer. Claude Code and Codex turn a pasted image path into an attachment. A drag that only
// promises its files (the screenshot thumbnail in the corner of the screen, Photos, Mail) has them written to a new
// folder under ORBIT_HOME/uploads first (the server clears uploads after a week). Other drags (tabs inside the page,
// text, links, images from a browser) stay WebKit's.
import AppKit
import WebKit

final class FileDropWebView: WKWebView {
    /// The dropped files' paths and the drop point in page (CSS) pixels.
    var onDropFiles: (([String], CGPoint) -> Void)?
    /// Where promised files are written (ORBIT_HOME/uploads).
    var uploadsFolder = AppPaths().orbitHome.appendingPathComponent("uploads", isDirectory: true)
    private let promiseQueue = OperationQueue()

    override init(frame: CGRect, configuration: WKWebViewConfiguration) {
        super.init(frame: frame, configuration: configuration)
        // WebKit registers file URLs, not file promises: the screenshot thumbnail would not be offered to this view.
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

    /// A point in this view's coordinates as page pixels: from the top left, divided by the interface zoom.
    static func pagePoint(_ point: CGPoint, height: CGFloat, flipped: Bool, zoom: CGFloat) -> CGPoint {
        let z = zoom > 0 ? zoom : 1
        return CGPoint(x: point.x / z, y: (flipped ? point.y : height - point.y) / z)
    }

    private func carriesFiles(_ info: NSDraggingInfo) -> Bool {
        guard onDropFiles != nil else { return false }
        let pasteboard = info.draggingPasteboard
        return !Self.fileURLs(in: pasteboard).isEmpty || !Self.promises(in: pasteboard).isEmpty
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
        let urls = Self.fileURLs(in: sender.draggingPasteboard)
        if !urls.isEmpty {
            onDropFiles(urls.map(\.path), point)
            return true
        }
        // Promised files: each goes to the page once it is written.
        let stamp = ISO8601DateFormatter().string(from: Date()).prefix(10)
        let folder = uploadsFolder.appendingPathComponent("\(stamp)-\(UUID().uuidString.prefix(8).lowercased())", isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        } catch {
            return false
        }
        for receiver in Self.promises(in: sender.draggingPasteboard) {
            receiver.receivePromisedFiles(atDestination: folder, options: [:], operationQueue: promiseQueue) { url, error in
                guard error == nil else { return }
                DispatchQueue.main.async { onDropFiles([url.path], point) }
            }
        }
        return true
    }

    override func concludeDragOperation(_ sender: NSDraggingInfo?) {
        if let sender, carriesFiles(sender) { return }
        super.concludeDragOperation(sender)
    }
}
