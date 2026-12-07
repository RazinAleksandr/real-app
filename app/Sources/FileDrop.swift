// Files dragged onto the main window from Finder (or any app that drags file URLs), taken the way a terminal app
// takes them: their own paths go to the page (orbitApp.dropFiles) with the drop point, and the page pastes them
// into the chat under the pointer. Claude Code and Codex turn a pasted image path into an attachment. Other drags
// (tabs inside the page, text, links, images from a browser) stay WebKit's.
import AppKit
import WebKit

final class FileDropWebView: WKWebView {
    /// The dropped files' paths and the drop point in page (CSS) pixels.
    var onDropFiles: (([String], CGPoint) -> Void)?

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
        onDropFiles != nil && !Self.fileURLs(in: info.draggingPasteboard).isEmpty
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
        let urls = Self.fileURLs(in: sender.draggingPasteboard)
        guard let onDropFiles, !urls.isEmpty else { return super.performDragOperation(sender) }
        let point = convert(sender.draggingLocation, from: nil)
        onDropFiles(urls.map(\.path), Self.pagePoint(point, height: bounds.height, flipped: isFlipped, zoom: pageZoom))
        return true
    }

    override func concludeDragOperation(_ sender: NSDraggingInfo?) {
        if let sender, carriesFiles(sender) { return }
        super.concludeDragOperation(sender)
    }
}
