import PhotosUI
import RealKit
import SwiftUI

/// A photo for the message being written. It goes to the Mac as soon as it is picked (`/api/uploads`), so Send has
/// only the path to paste; the chat turns that path into an attachment, as a screenshot pasted on the Mac.
struct ChatPhoto: Identifiable {
  let id = UUID()
  let thumb: UIImage
  var path: String?
  var failed = false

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

  /// "[Image #1] [Image #2] text": how the message reads in the chat until the transcript has it.
  static func label(_ text: String, count: Int) -> String {
    ((0..<count).map { "[Image #\($0 + 1)]" } + [text]).filter { !$0.isEmpty }.joined(separator: " ")
  }

  /// The path as a shell word, as the Mac pastes a dropped file (web terminals.js quotePath).
  static func quoted(_ path: String) -> String {
    path.range(of: #"^[\w@%+=:,./-]+$"#, options: .regularExpression) != nil
      ? path : "'" + path.replacingOccurrences(of: "'", with: #"'\''"#) + "'"
  }
}

/// The photos above the composer: each with a spinner while it goes to the Mac, and × to take it out.
struct ChatPhotoStrip: View {
  @Binding var photos: [ChatPhoto]

  var body: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: 8) {
        ForEach(photos) { p in
          Image(uiImage: p.thumb)
            .resizable()
            .scaledToFill()
            .frame(width: 64, height: 64)
            .clipShape(.rect(cornerRadius: 12))
            .overlay {
              if p.failed {
                Image(systemName: "exclamationmark.triangle.fill")
                  .foregroundStyle(.white, Theme.failed)
                  .font(.title3)
              } else if p.path == nil {
                ProgressView().tint(.white)
              }
            }
            .overlay(alignment: .topTrailing) {
              Button {
                withAnimation(.snappy) { photos.removeAll { $0.id == p.id } }
              } label: {
                Image(systemName: "xmark.circle.fill")
                  .font(.system(size: 20))
                  .foregroundStyle(.white, .black.opacity(0.6))
              }
              .padding(3)
              .accessibilityLabel("Remove Photo")
            }
            .transition(.scale.combined(with: .opacity))
        }
      }
      .padding(.horizontal, 16)
      .padding(.top, 4)
    }
  }
}
