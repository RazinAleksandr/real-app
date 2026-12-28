import RealKit
import SwiftUI

/// One large new feature, shown once in a small sheet. The entries are web/src/intros.json, the same file as on the Mac;
/// the picture is "Intro-<id>" in the asset catalog. The rules are web/src/intro.js: at most one per launch, only the
/// newest, never to someone new, in a quiet moment, and never again once it was on screen.
struct Intro: Decodable, Identifiable {
  let id: String
  let version: String
  let title: String
  let text: String
  let button: String
  let action: String
  let clients: [String]
  let needs: String?

  /// What this app has of the entries' `needs`.
  private static let has: Set<String> = ["appIcon"]

  /// This app's entries, the newest first.
  static let all: [Intro] = {
    guard let url = Bundle.main.url(forResource: "intros", withExtension: "json"), let data = try? Data(contentsOf: url),
      let list = try? JSONDecoder().decode([Intro].self, from: data)
    else { return [] }
    return list.filter { $0.clients.contains("iphone") && $0.needs.map(has.contains) ?? true }
      .sorted { $0.version.compare($1.version, options: .numeric) == .orderedDescending }
  }()
}

@Observable @MainActor final class Intros {
  var showing: Intro?
  /// Try It was tapped: the screen that has the feature takes it from here.
  var action: String?
  private var used = false
  private static let key = "introsSeen"

  private var seen: [String] {
    get { UserDefaults.standard.stringArray(forKey: Self.key) ?? [] }
    set { UserDefaults.standard.set(newValue, forKey: Self.key) }
  }

  /// newcomer: this iPhone had no pairing at launch, so the tour is theirs and what exists counts as seen.
  init(newcomer: Bool) {
    if newcomer { seen = Array(Set(seen + Intro.all.map(\.id))) }
  }

  /// Waits for a quiet moment: 20 seconds after the start, then `quiet` for 4 seconds in a row.
  func wait(quiet: () -> Bool) async {
    guard !used, let next = Intro.all.first, !seen.contains(next.id) else { return }
    try? await Task.sleep(for: .seconds(20))
    var calm = 0
    while !Task.isCancelled {
      calm = quiet() ? calm + 1 : 0
      if calm >= 4 { return show(next) }
      try? await Task.sleep(for: .seconds(1))
    }
  }

  func show(_ intro: Intro) {
    used = true
    seen = Array(Set(seen + [intro.id]))  // when it opens: quitting under it does not bring it back
    showing = intro
  }
}

struct IntroSheet: View {
  @Environment(\.dismiss) private var dismiss
  let intro: Intro
  let run: () -> Void

  var body: some View {
    ScrollView {
      VStack(spacing: 0) {
        Image("Intro-\(intro.id)").resizable().scaledToFit().frame(maxWidth: 400).accessibilityHidden(true)
        Text(intro.title).font(.title.weight(.bold)).padding(.top, 14).accessibilityAddTraits(.isHeader)
        Text(intro.text).foregroundStyle(.secondary).padding(.top, 8).padding(.horizontal, 12)
      }
      .multilineTextAlignment(.center)
      .padding(.top, 34)
    }
    .scrollBounceBehavior(.basedOnSize)
    .safeAreaInset(edge: .bottom) {
      VStack(spacing: 14) {
        Button {
          dismiss()
          run()
        } label: {
          Text(intro.button).font(.headline).frame(maxWidth: .infinity).padding(.vertical, 6)
        }
        .buttonStyle(.glassProminent)
        Button("Not Now") { dismiss() }
      }
      .padding(.bottom, 14)
    }
    .padding(.horizontal, 24)
    .presentationDetents([.height(470), .large])
    .presentationDragIndicator(.visible)
    .presentationBackground(Color(uiColor: .systemBackground))
  }
}
