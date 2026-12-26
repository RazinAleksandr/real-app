// A file from a chat's link, read-only (GET /api/files, through the relay): Markdown rendered (Preview) or as text
// (Raw), other text and code with line numbers (a `:line` link starts there), and the rest (images, PDF, audio,
// video) in Quick Look. Real never edits a file; only files inside a Space's folders open from the phone.
import QuickLook
import RealKit
import SwiftUI

struct FileViewer: View {
  let link: FileLink
  /// The chat whose message names it: the file is read from that chat's machine.
  let chat: String?
  /// A note's own file: the note gives it, so it need not be inside a Space's folder.
  let noteId: String?
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  @AppStorage("fileRaw") private var rawChoice = false
  @State private var raw: Bool
  @State private var phase: Phase = .loading

  private enum Phase {
    case loading
    case text(String)
    case quickLook(URL)
    case failed(String, String)
  }

  init(link: FileLink, chat: String? = nil, noteId: String? = nil) {
    self.link = link
    self.chat = chat
    self.noteId = noteId
    // a `:line` link starts at that line, so in the text
    _raw = State(initialValue: link.line != nil || UserDefaults.standard.bool(forKey: "fileRaw"))
  }

  var body: some View {
    NavigationStack {
      content
        .navigationTitle(link.name)
        .navigationSubtitle(Self.folder(link.path))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button("Close", systemImage: "xmark") { dismiss() }
          }
          if link.isMarkdown, case .text = phase {
            ToolbarItem(placement: .bottomBar) {
              Picker("View", selection: $raw) {
                Text("Preview").tag(false)
                Text("Raw").tag(true)
              }
              .pickerStyle(.segmented)
              .frame(width: 220)
            }
          }
        }
    }
    .onChange(of: raw) { _, on in rawChoice = on }
    .task { await load() }
  }

  @ViewBuilder private var content: some View {
    switch phase {
    case .loading:
      ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
    case .text(let s):
      if link.isMarkdown && !raw {
        ScrollView {
          MarkdownText(text: s)
            .padding(.horizontal, 18)
            .padding(.vertical, 16)
        }
      } else {
        TextLines(text: s, line: link.line)
      }
    case .quickLook(let url):
      QuickLookView(url: url).ignoresSafeArea(edges: .bottom)
    case .failed(let title, let why):
      ContentUnavailableView(title, systemImage: "desktopcomputer", description: Text(why))
    }
  }

  private func load() async {
    guard link.space || noteId != nil else {
      phase = .failed("Open it on the Mac", "Only files inside a Space’s folders can be opened from the phone.")
      return
    }
    do {
      let (type, data) = if let noteId { try await model.noteFile(noteId, link) } else { try await model.file(link, chat: chat) }
      if type.hasPrefix("text/") {
        phase = .text(String(decoding: data, as: UTF8.self))
        return
      }
      // Quick Look reads a file: a copy under its own name in a folder of its own, gone with the app's caches.
      let dir = FileManager.default.temporaryDirectory.appending(path: "files/\(UUID().uuidString)")
      try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
      let url = dir.appending(path: link.name)
      try data.write(to: url)
      phase = .quickLook(url)
    } catch {
      phase = .failed("Can’t open the file", error.localizedDescription)
    }
  }

  /// The file's folder as the Mac names it, the home folder as ~.
  static func folder(_ path: String) -> String {
    let dir = (path as NSString).deletingLastPathComponent
    guard let m = dir.firstMatch(of: #/^/Users/[^/]+/#) else { return dir }
    return "~" + dir[m.range.upperBound...]
  }
}

/// Text or code, its lines numbered; a `:line` link scrolls to its line and marks it.
private struct TextLines: View {
  let text: String
  let line: Int?

  var body: some View {
    let lines = text.split(separator: "\n", omittingEmptySubsequences: false)
    let width = CGFloat(String(lines.count).count) * 9 + 4
    ScrollViewReader { proxy in
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 0) {
          ForEach(lines.indices, id: \.self) { i in
            HStack(alignment: .firstTextBaseline, spacing: 12) {
              Text("\(i + 1)")
                .foregroundStyle(.tertiary)
                .frame(width: width, alignment: .trailing)
              Text(String(lines[i]))
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 1.5)
            .background(i + 1 == line ? Color.secondary.opacity(0.18) : .clear)
            .id(i + 1)
          }
        }
        .font(.system(.footnote, design: .monospaced))
        .textSelection(.enabled)
        .padding(.vertical, 12)
      }
      .onAppear {
        if let line { proxy.scrollTo(line, anchor: .center) }
      }
    }
  }
}

/// Quick Look for one file: images, PDF, audio, video. Markup is off: the copy here is not the Mac's file.
private struct QuickLookView: UIViewControllerRepresentable {
  let url: URL

  func makeUIViewController(context: Context) -> QLPreviewController {
    let c = QLPreviewController()
    c.dataSource = context.coordinator
    c.delegate = context.coordinator
    return c
  }

  func updateUIViewController(_ c: QLPreviewController, context: Context) {}

  func makeCoordinator() -> Coordinator { Coordinator(url: url) }

  final class Coordinator: NSObject, QLPreviewControllerDataSource, @preconcurrency QLPreviewControllerDelegate {
    let url: URL
    init(url: URL) { self.url = url }
    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }
    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> any QLPreviewItem { url as NSURL }
    func previewController(_ controller: QLPreviewController, editingModeFor previewItem: any QLPreviewItem) -> QLPreviewItemEditingMode {
      .disabled
    }
  }
}
