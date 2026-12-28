import RealKit
import SwiftUI

@main
struct RealApp: App {
  @UIApplicationDelegateAdaptor(JournalNotificationDelegate.self) private var notifications
  @State private var model = AppModel()
  @State private var tour = GettingStarted(paired: !MachineStore.load().isEmpty)
  @Environment(\.scenePhase) private var phase

  var body: some Scene {
    WindowGroup {
      RootView()
        .environment(model)
        .environment(tour)
        .tint(Theme.accent)
        .onAppear { AppTheme.saved.apply() }
    }
    .onChange(of: phase) { _, now in
      if now == .active {
        AppTheme.saved.apply()
        model.foreground()
      }
    }
  }
}

struct RootView: View {
  @Environment(AppModel.self) private var model
  @Environment(GettingStarted.self) private var tour

  var body: some View {
    Group {
      if !model.hasMachines {
        PairView()
          .transition(.opacity)
      } else {
        MainView()
          .transition(.opacity)
      }
    }
    .animation(.smooth, value: model.hasMachines)
    // the first pairing (or the demo) starts the tour once
    .onChange(of: model.hasMachines) { _, has in if has { tour.paired() } }
  }
}

/// The tabs: Spaces (home), Journal, Map, and Search in the tab bar's search slot.
struct MainView: View {
  @Environment(AppModel.self) private var model
  @Environment(GettingStarted.self) private var tour

  var body: some View {
    @Bindable var model = model
    @Bindable var proactive = model.proactive
    TabView(selection: $model.tab) {
      Tab("Spaces", systemImage: "square.stack.3d.up.fill", value: AppTab.spaces) { SpacesTab() }
        .badge(model.live.filter { $0.status == "needs_input" }.count)
      Tab("AJournal", systemImage: "book.pages.fill", value: AppTab.journal) { JournalTab() }
        .badge(model.journalActions ? model.journal.due().count : 0)
      Tab("Map", systemImage: "map.fill", value: AppTab.map) { MapTab() }
      Tab(value: AppTab.search, role: .search) { SearchTab() }
    }
    .onChange(of: JournalNotificationInbox.shared.entry, initial: true) { _, entry in
      if entry != nil { model.tab = .journal }
    }
    // Later or Done on a notification: to the Mac now, if it is reachable
    .onChange(of: JournalNotificationInbox.shared.queued) { _, _ in
      if model.isReady { Task { await model.journal.flushReminders(model.api) } }
    }
    .onChange(of: PushInbox.shared.chat, initial: true) { _, chat in
      guard let chat else { return }
      PushInbox.shared.chat = nil
      let id = model.chatId(chat.id, host: chat.host)
      if PushInbox.shared.kind == "moment" { model.proactive.ask(id) }
      model.proactive.showing = false  // its sheet would stay over the chat
      model.tab = .spaces
      if model.opening != id { model.opening = id }
    }
    .onChange(of: PushInbox.shared.idea, initial: true) { _, idea in
      guard idea else { return }
      PushInbox.shared.idea = false
      model.tab = .spaces
      model.proactive.showing = true
    }
    .onChange(of: PushInbox.shared.token) { Task { await model.sendPushToken() } }
    .tabBarMinimizeBehavior(.onScrollDown)
    .overlay { TourLayer() }
    .onChange(of: model.tab, initial: true) { _, t in if t == .map { tour.mark(.map) } }
    // New chat, from any Spaces screen; the chat it starts opens in the Spaces tab
    .sheet(item: $model.addingToChat) { note in
      AddToChatSheet(note: note).presentationDetents([.medium, .large])
    }
    .sheet(item: $model.newChat) { NewChatSheet(start: $0) }
    // the orb's sheet; an idea's Yes closes it and opens New chat
    .sheet(isPresented: $proactive.showing) {
      model.newChat = model.ideaChat ?? model.newChat
      model.ideaChat = nil
    } content: {
      // with moments the whole sheet, so the levels are in sight under them
      ProactiveSheet().presentationDetents(proactive.picture?.waiting.isEmpty == false ? [.large] : [.medium, .large])
    }
    #if DEBUG
      .onAppear {
        if let t = AppTab.launch { model.tab = t }
        if let p = Fixtures.push { _ = PushInbox.shared.tapped(chat: p == "idea" ? nil : .init(id: p, host: nil), kind: "moment") }
      }
      .task { await Fixtures.notify() }
    #endif
  }
}
