import AVFoundation
import RealKit
import SwiftUI
import VisionKit

/// First start (or after the Mac removed this phone): scan the QR code of + → Connect iPhone… on the Mac. `adding`: Add
/// Computer…, one more computer (a Mac, or Real on a server, whose `orbit pair` prints the code and its link).
struct PairView: View {
  var adding = false
  @Environment(AppModel.self) private var model
  @State private var scanning = false
  @State private var badCode = false
  @State private var cameraOff = false
  @State private var about = false

  var body: some View {
    // scrolls only when the text is too large for the screen
    GeometryReader { geo in
      ScrollView {
        content.frame(minHeight: geo.size.height)
      }
      .scrollBounceBehavior(.basedOnSize)
    }
    .background {
      RadialGradient(colors: [Theme.accent.opacity(0.22), .clear], center: .init(x: 0.5, y: 0.28), startRadius: 0, endRadius: 360)
        .ignoresSafeArea()
    }
    .overlay(alignment: .topTrailing) {
      if !adding {
        Button("About Real", systemImage: "info.circle") { about = true }
        .labelStyle(.iconOnly)
        .font(.title3)
        .frame(width: 44, height: 44)
        .padding(.trailing, 16)
      }
    }
    .fullScreenCover(isPresented: $scanning) {
      ScannerSheet { code in
        scanning = false
        use(code)
      }
    }
    .sheet(isPresented: $about) { AboutSheet() }
    .alert("Camera access is off", isPresented: $cameraOff) {
      Button("Open Settings") { UIApplication.shared.open(URL(string: UIApplication.openSettingsURLString)!) }
      Button("Cancel", role: .cancel) {}
    } message: {
      Text("Allow the camera in Settings → Real to scan the code. Or copy the pairing link (on your Mac: + → Connect iPhone…, the copy button) and tap Paste Link.")
    }
    .sensoryFeedback(.error, trigger: model.pairError)
    .animation(.smooth, value: model.isPairing)
  }

  private var content: some View {
    VStack(spacing: 0) {
      Spacer()
      Image("Mark")
        .resizable()
        .frame(width: 96, height: 96)
        .clipShape(.rect(cornerRadius: 22, style: .continuous))
        .shadow(color: Theme.accent.opacity(0.35), radius: 28, y: 10)
        .padding(.bottom, 28)
      Text(adding ? "Add a Computer" : "Pair with your Mac")
        .font(.largeTitle.weight(.bold))
        .multilineTextAlignment(.center)
      Text(adding
        ? "On a Mac: **+ → Connect iPhone…** On a server: run **orbit pair** there. Scan the code, or copy the link under it and tap Paste Link."
        : "On your Mac: **+ → Connect iPhone…**, then scan the code.")
        .font(.body)
        .foregroundStyle(.secondary)
        .multilineTextAlignment(.center)
        .padding(.top, 10)
        .padding(.horizontal, 12)
      if !adding {
      Link(destination: Links.site) {
        Text("No Real on your Mac yet? It’s free: **Get Real for Mac**")
          .font(.footnote)
          .multilineTextAlignment(.center)
          .frame(minHeight: 44)
          .contentShape(.rect)
      }
      .padding(.top, 2)
      }
      Spacer()
      VStack(spacing: 14) {
        if model.isPairing {
          HStack(spacing: 10) {
            ProgressView()
            Text(adding ? "Pairing…" : "Pairing with your Mac…").foregroundStyle(.secondary)
          }
          .frame(height: 56)
        } else {
          if let error = badCode ? "That isn’t a Real pairing code." : model.pairError {
            Text(error)
              .font(.subheadline)
              .foregroundStyle(Theme.failed)
              .multilineTextAlignment(.center)
              .transition(.opacity)
          }
          Button {
            Task { await scan() }
          } label: {
            Label("Scan QR Code", systemImage: "qrcode.viewfinder")
              .font(.headline)
              .frame(maxWidth: .infinity)
              .frame(height: 30)
          }
          .buttonStyle(.glassProminent)
          .controlSize(.large)
          // The link `orbit pair` prints, for a phone that is itself the terminal (an SSH app) and cannot scan its
          // own screen. iOS asks once before an app reads what was copied.
          Button {
            use(UIPasteboard.general.string ?? "")
          } label: {
            Label("Paste Link", systemImage: "doc.on.clipboard")
              .frame(minHeight: 30)
          }
          .buttonStyle(.glass)
          .buttonBorderShape(.capsule)
          .tint(.secondary)
          if !adding {
            Button { model.startDemo() } label: {
              Text("Try the Demo").frame(minWidth: 120, minHeight: 44).contentShape(.rect)
            }
            .font(.subheadline.weight(.semibold))
            .accessibilityHint("Opens sample Spaces, chats and notes. Nothing is sent anywhere.")
          }
        }
        Label("End-to-end encrypted", systemImage: "lock.fill")
          .font(.footnote)
          .foregroundStyle(.tertiary)
          .padding(.top, 6)
      }
    }
    .padding(.horizontal, 28)
    .padding(.bottom, 12)
    .frame(maxWidth: 520)
    .frame(maxWidth: .infinity)
  }

  /// The camera's permission first: a scanner without it is a black screen.
  private func scan() async {
    switch AVCaptureDevice.authorizationStatus(for: .video) {
    case .authorized: scanning = true
    case .notDetermined:
      if await AVCaptureDevice.requestAccess(for: .video) { scanning = true } else { cameraOff = true }
    default: cameraOff = true
    }
  }

  private func use(_ text: String) {
    guard let offer = Offer.parse(text) else {
      badCode = true
      return
    }
    badCode = false
    model.pair(with: offer)
  }
}

/// The camera, full screen, with a hint; a QR code with a Real pairing link closes it.
private struct ScannerSheet: View {
  let onCode: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var found = false

  var body: some View {
    ZStack {
      if DataScannerViewController.isSupported && DataScannerViewController.isAvailable {
        QRScanner { code in
          guard !found, Offer.parse(code) != nil else { return }
          found = true
          onCode(code)
        }
        .ignoresSafeArea()
      } else {
        ContentUnavailableView(
          "Camera unavailable", systemImage: "camera.fill",
          description: Text("Allow camera access in Settings → Real, or copy the pairing link and tap Paste Link."))
      }
      VStack {
        HStack {
          Spacer()
          Button("Close", systemImage: "xmark") { dismiss() }
            .labelStyle(.iconOnly)
            .font(.title3.weight(.semibold))
            .frame(width: 44, height: 44)
            .glassEffect(.regular.interactive(), in: .circle)
        }
        Spacer()
        Text("Point at the code: + → Connect iPhone… on your Mac, or orbit pair")
          .font(.subheadline.weight(.medium))
          .padding(.horizontal, 18)
          .padding(.vertical, 12)
          .glassEffect(.regular, in: .capsule)
      }
      .padding(20)
    }
    .sensoryFeedback(.success, trigger: found)
  }
}

private struct QRScanner: UIViewControllerRepresentable {
  let onCode: (String) -> Void

  func makeUIViewController(context: Context) -> DataScannerViewController {
    let vc = DataScannerViewController(
      recognizedDataTypes: [.barcode(symbologies: [.qr])], qualityLevel: .balanced, recognizesMultipleItems: false,
      isHighFrameRateTrackingEnabled: false, isHighlightingEnabled: true)
    vc.delegate = context.coordinator
    try? vc.startScanning()
    return vc
  }

  func updateUIViewController(_ vc: DataScannerViewController, context: Context) {}

  func makeCoordinator() -> Coordinator { Coordinator(onCode: onCode) }

  @MainActor
  final class Coordinator: NSObject, DataScannerViewControllerDelegate {
    let onCode: (String) -> Void
    init(onCode: @escaping (String) -> Void) { self.onCode = onCode }

    func dataScanner(_ scanner: DataScannerViewController, didAdd items: [RecognizedItem], allItems: [RecognizedItem]) {
      for item in items {
        if case .barcode(let code) = item, let text = code.payloadStringValue {
          onCode(text)
          return
        }
      }
    }
  }
}
