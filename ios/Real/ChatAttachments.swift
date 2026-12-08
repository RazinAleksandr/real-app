import RealKit
import SwiftUI
import UniformTypeIdentifiers

/// A photo or a file for the message being written. It goes to the Mac as soon as it is picked (`/api/uploads`), so
/// Send has only the path to paste, as a file dropped on the Mac's terminal: Claude Code and Codex attach an image
/// (`[Image #1]`) and read any other file at its path.
struct ChatAttachment: Identifiable {
  let id = UUID()
  /// The file's name on the Mac's side (a photo gets `photo-<time>-<n>.jpg`).
  let name: String
  /// A photo's thumbnail; nil for a file.
  let thumb: UIImage?
  var path: String?
  var failed = false

  var isImage: Bool { thumb != nil }

  /// At most 10 per message, and 30 MB each (the Mac's limit for an upload, server/lib/uploads.js).
  static let most = 10
  static let maxBytes = 30 * 1024 * 1024

  /// A JPEG no larger than 2048 px on its long side: what the agent needs, and quick through the relay.
  static func jpeg(_ data: Data) -> (Data, UIImage)? {
    guard let image = UIImage(data: data) else { return nil }
    let long = max(image.size.width, image.size.height)
    let scaled: UIImage
    if long > 2048 {
      let k = 2048 / long
      let size = CGSize(width: (image.size.width * k).rounded(), height: (image.size.height * k).rounded())
      let format = UIGraphicsImageRendererFormat()
      format.scale = 1
      scaled = UIGraphicsImageRenderer(size: size, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
    } else {
      scaled = image
    }
    guard let jpeg = scaled.jpegData(compressionQuality: 0.8) else { return nil }
    return (jpeg, scaled)
  }

  static func mime(_ name: String) -> String {
    UTType(filenameExtension: (name as NSString).pathExtension)?.preferredMIMEType ?? "application/octet-stream"
  }

  /// "[Image #1] [report.pdf] text": how the message reads in the chat until the transcript has it.
  static func label(_ text: String, _ items: [ChatAttachment]) -> String {
    var n = 0
    let marks = items.map { a -> String in
      if a.isImage {
        n += 1
        return "[Image #\(n)]"
      }
      return "[\(a.name)]"
    }
    return (marks + [text]).filter { !$0.isEmpty }.joined(separator: " ")
  }

  /// The path as a shell word, as the Mac pastes a dropped file (web terminals.js quotePath).
  static func quoted(_ path: String) -> String {
    path.range(of: #"^[\w@%+=:,./-]+$"#, options: .regularExpression) != nil
      ? path : "'" + path.replacingOccurrences(of: "'", with: #"'\''"#) + "'"
  }
}

/// The attachments above the composer: a photo's thumbnail or a file's name, each with a spinner while it goes to the
/// Mac, and × to take it out.
struct ChatAttachmentStrip: View {
  @Binding var items: [ChatAttachment]

  var body: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: 8) {
        ForEach(items) { a in
          tile(a)
            .frame(height: 64)
            .clipShape(.rect(cornerRadius: 12))
            .overlay {
              if a.failed {
                Image(systemName: "exclamationmark.triangle.fill")
                  .foregroundStyle(.white, Theme.failed)
                  .font(.title3)
              } else if a.path == nil {
                ProgressView().tint(.white)
              }
            }
            .overlay(alignment: .topTrailing) {
              Button {
                withAnimation(.snappy) { items.removeAll { $0.id == a.id } }
              } label: {
                Image(systemName: "xmark.circle.fill")
                  .font(.system(size: 20))
                  .foregroundStyle(.white, .black.opacity(0.6))
              }
              .padding(3)
              .accessibilityLabel(a.isImage ? "Remove Photo" : "Remove \(a.name)")
            }
            .transition(.scale.combined(with: .opacity))
        }
      }
      .padding(.horizontal, 16)
      .padding(.top, 4)
    }
  }

  @ViewBuilder private func tile(_ a: ChatAttachment) -> some View {
    if let thumb = a.thumb {
      Image(uiImage: thumb).resizable().scaledToFill().frame(width: 64)
    } else {
      HStack(spacing: 8) {
        Image(systemName: "doc.fill").font(.title3).foregroundStyle(.secondary)
        Text(a.name).font(.footnote.weight(.medium)).lineLimit(2).frame(maxWidth: 130, alignment: .leading)
      }
      .padding(.leading, 12)
      .padding(.trailing, 28)
      .frame(maxHeight: .infinity)
      .background(.fill.tertiary)
    }
  }
}
