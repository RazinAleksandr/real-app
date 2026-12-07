import RealKit
import SwiftUI

@main
struct RealApp: App {
  @State private var model = AppModel()
  @Environment(\.scenePhase) private var phase

  var body: some Scene {
    WindowGroup {
      RootView()
        .environment(model)
        .tint(Theme.accent)
    }
    .onChange(of: phase) { _, now in
      if now == .active { model.foreground() }
    }
  }
}

struct RootView: View {
  @Environment(AppModel.self) private var model

  var body: some View {
    Group {
      if model.pairing == nil {
        PairView()
          .transition(.opacity)
      } else {
        HomeView()
          .transition(.opacity)
      }
    }
    .animation(.smooth, value: model.pairing == nil)
  }
}
