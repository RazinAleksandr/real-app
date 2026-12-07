import RealKit
import SwiftUI
import VisionKit

/// First start (or after the Mac removed this phone): scan the QR code from the Mac's Remote panel.
struct PairView: View {
  @Environment(AppModel.self) private var model
  @State private var scanning = false
  @State private var badCode = false

  var body: some View {
    VStack(spacing: 0) {
      Spacer()
      Image("Mark")
        .resizable()
        .frame(width: 96, height: 96)
        .clipShape(.rect(cornerRadius: 22, style: .continuous))
        .shadow(color: Theme.accent.opacity(0.35), radius: 28, y: 10)
        .padding(.bottom, 28)
      Text("Pair with your Mac")
        .font(.largeTitle.weight(.bold))
        .multilineTextAlignment(.center)
      Text("On your Mac, open **Real → Remote**, turn on **Use from anywhere**, and scan the code.")
        .font(.body)
        .foregroundStyle(.secondary)
        .multilineTextAlignment(.center)
        .padding(.top, 10)
        .padding(.horizontal, 12)
      Spacer()
      VStack(spacing: 14) {
        if model.isPairing {
          HStack(spacing: 10) {
            ProgressView()
            Text("Pairing with your Mac…").foregroundStyle(.secondary)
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
            scanning = true
          } label: {
            Label("Scan QR Code", systemImage: "qrcode.viewfinder")
              .font(.headline)
              .frame(maxWidth: .infinity)
              .frame(height: 30)
          }
          .buttonStyle(.glassProminent)
          .controlSize(.large)
          PasteButton(payloadType: String.self) { strings in
            Task { @MainActor in use(strings.first ?? "") }
          }
          .labelStyle(.titleAndIcon)
          .buttonBorderShape(.capsule)
          .tint(.secondary)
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
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background {
      RadialGradient(colors: [Theme.accent.opacity(0.22), .clear], center: .init(x: 0.5, y: 0.28), startRadius: 0, endRadius: 360)
        .ignoresSafeArea()
    }
    .fullScreenCover(isPresented: $scanning) {
      ScannerSheet { code in
        scanning = false
        use(code)
      }
    }
    .sensoryFeedback(.error, trigger: model.pairError)
    .animation(.smooth, value: model.isPairing)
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
          description: Text("Allow camera access in Settings → Real, or copy the pairing link on your Mac and paste it here."))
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
        Text("Point at the code in Real → Remote on your Mac")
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
