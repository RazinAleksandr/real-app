import RealKit
import SwiftUI

@main
struct RealApp: App {
  @UIApplicationDelegateAdaptor(PushDelegate.self) private var notifications
  @State private var model = AppModel()
  @State private var tour = GettingStarted(paired: Keychain.load() != nil)
  @Environment(\.scenePhase) private var phase

  var body: some Scene {
    WindowGroup {
      RootView()
        .environment(model)
        .environment(tour)
        .tint(Theme.accent)
    }
    .onChange(of: phase) { _, now in
      if now == .active { model.foreground() }
    }
  }
}

struct RootView: View {
  @Environment(AppModel.self) private var model
  @Environment(GettingStarted.self) private var tour

  var body: some View {
    Group {
      if model.pairing == nil {
        PairView()
          .transition(.opacity)
      } else {
        MainView()
          .transition(.opacity)
      }
    }
    .animation(.smooth, value: model.pairing == nil)
    // the first pairing (or the demo) starts the tour once
    .onChange(of: model.pairing == nil) { _, none in if !none { tour.paired() } }
  }
}

/// The tabs: Spaces (home), Journal, Map, and Search in the tab bar's search slot.
struct MainView: View {
  @Environment(AppModel.self) private var model
  @Environment(GettingStarted.self) private var tour

  var body: some View {
    @Bindable var model = model
    TabView(selection: $model.tab) {
      Tab("Spaces", systemImage: "square.stack.3d.up.fill", value: AppTab.spaces) { SpacesTab() }
        .badge(model.live.filter { $0.status == "needs_input" }.count)
      Tab("AJournal", systemImage: "book.pages.fill", value: AppTab.journal) { JournalTab() }
      Tab("Map", systemImage: "map.fill", value: AppTab.map) { MapTab() }
      Tab(value: AppTab.search, role: .search) { SearchTab() }
    }
    .onChange(of: PushInbox.shared.chat, initial: true) { _, chat in
      guard let chat else { return }
      PushInbox.shared.chat = nil
      model.tab = .spaces
      if model.opening != chat { model.opening = chat }
    }
    .onChange(of: PushInbox.shared.token) { Task { await model.sendPushToken() } }
    .tabBarMinimizeBehavior(.onScrollDown)
    .overlay { TourLayer() }
    .onChange(of: model.tab, initial: true) { _, t in if t == .map { tour.mark(.map) } }
    // New chat, from any Spaces screen; the chat it starts opens in the Spaces tab
    .sheet(item: $model.newChat) { NewChatSheet(start: $0) }
    #if DEBUG
      .onAppear { if let t = AppTab.launch { model.tab = t } }
    #endif
  }
}
