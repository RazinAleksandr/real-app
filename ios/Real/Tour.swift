import RealKit
import SwiftUI

/// Getting started on the iPhone, the short version of the Mac's (web/src/tour.js): after the first pairing a
/// spotlight shows the next step, and doing it checks it off. A tap outside the spotlight or Skip hands over to the
/// "Get started" list over the tab bar, which stays until every step is done or it is closed. About Real brings either
/// back. One record, kept on this iPhone.
enum TourStep: String, CaseIterable, Codable {
  case pair, chat, map
}

@Observable @MainActor final class GettingStarted {
  /// tour: the spotlight · list: the checklist · closed: × on the list · done: every step · off: never shown
  /// (an iPhone paired before this version) · new: waiting for the first pairing.
  enum Mode: String, Codable { case new, tour, list, closed, done, off }
  private struct Record: Codable {
    var mode: Mode
    var done: [TourStep]
    var collapsed: Bool
  }

  private(set) var mode: Mode
  private(set) var done: Set<TourStep>
  var collapsed: Bool { didSet { save() } }
  /// Where each step's control is on screen (global), reported by `.tourTarget`.
  var frames: [TourStep: CGRect] = [:]
  /// Chats on screen: a chat's composer owns the bottom, so the tour and the list wait.
  var chats = 0

  private static let key = "gettingStarted"

  init(paired: Bool) {
    if let data = UserDefaults.standard.data(forKey: Self.key), let r = try? JSONDecoder().decode(Record.self, from: data) {
      (mode, done, collapsed) = (r.mode, Set(r.done), r.collapsed)
    } else {
      (mode, done, collapsed) = (paired ? .off : .new, paired ? [.pair] : [], false)
    }
    #if DEBUG
      // `-RealTour tour | map | list`: start in the tour at its first step, at the Map step, or in the list
      switch Fixtures.tour {
      case "tour": (mode, done, collapsed) = (.tour, [.pair], false)
      case "map": (mode, done, collapsed) = (.tour, [.pair, .chat], false)
      case "list": (mode, done, collapsed) = (.list, [.pair], false)
      default: break
      }
    #endif
  }

  /// The first step not done yet.
  var next: TourStep? { TourStep.allCases.first { !done.contains($0) } }

  /// A step was done for real, in the tour, from the list or on one's own.
  func mark(_ step: TourStep) {
    guard !done.contains(step) else { return }
    done.insert(step)
    if next == nil, mode == .tour || mode == .list { mode = .done }
    save()
  }

  /// The first pairing (or the demo) starts the tour once.
  func paired() {
    mark(.pair)
    if mode == .new { mode = next == nil ? .done : .tour }
    save()
  }

  /// Cut short (a tap outside, Skip): the list takes over.
  func leave() {
    mode = next == nil ? .done : .list
    collapsed = false
    save()
  }

  /// Take the Tour: the spotlight again, from the first step after pairing.
  func take() {
    done = [.pair]
    mode = .tour
    save()
  }

  func showMe() {
    mode = .tour
    save()
  }

  func showList() {
    mode = .list
    collapsed = false
    save()
  }

  func close() {
    mode = .closed
    save()
  }

  private func save() {
    let r = Record(mode: mode, done: TourStep.allCases.filter { done.contains($0) }, collapsed: collapsed)
    if let data = try? JSONEncoder().encode(r) { UserDefaults.standard.set(data, forKey: Self.key) }
  }
}

extension View {
  /// This view is the control of a step: the spotlight finds it here.
  func tourTarget(_ step: TourStep, _ on: Bool = true) -> some View { modifier(TourTarget(step: step, on: on)) }
}

private struct TourTarget: ViewModifier {
  @Environment(GettingStarted.self) private var tour
  let step: TourStep
  let on: Bool

  func body(content: Content) -> some View {
    content
      .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { if on { tour.frames[step] = $0 } }
      .onChange(of: on) { _, now in if !now { tour.frames[step] = nil } }
      .onDisappear { if on { tour.frames[step] = nil } }
  }
}

/// The spotlight and the list, over the tabs.
struct TourLayer: View {
  @Environment(AppModel.self) private var model
  @Environment(GettingStarted.self) private var tour
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    ZStack {
      if let step = tour.next, tour.chats == 0, model.isReady || model.isDemo {
        if tour.mode == .tour {
          Spotlight(step: step)
            .transition(.opacity)
        } else if tour.mode == .list {
          Checklist(step: step)
            .transition(.move(edge: .bottom).combined(with: .opacity))
        }
      }
    }
    .animation(reduceMotion ? nil : .smooth(duration: 0.3), value: tour.mode)
    .animation(reduceMotion ? nil : .smooth(duration: 0.3), value: tour.next)
  }
}

/// The step's words, shared by the spotlight's card and the list.
private struct StepText {
  let kicker: String
  let title: String
  let body: String
  let hint: String?

  @MainActor init(_ step: TourStep, model: AppModel) {
    switch step {
    case .pair:
      (kicker, title, body, hint) = ("Mac", "Pair with your Mac", "Real on your Mac shows a code to scan.", nil)
    case .chat:
      if model.live.contains(where: { $0.status == "needs_input" }) {
        (kicker, title, body, hint) = (
          "Needs you", "Answer from your iPhone",
          "Amber means a chat waits for you. Tap it to see the question; your answer types into the session on your Mac.",
          nil
        )
      } else {
        (kicker, title, body, hint) = (
          "Chat", "Open a chat",
          "Each chat is an agent’s session on your Mac. What you send here types into it.", nil
        )
      }
    case .map:
      (kicker, title, body, hint) = (
        "Who needs you", "See every chat on the Map", "When a chat needs an answer, it turns amber and Real tells you.",
        "Tap Map below."
      )
    }
  }
}

private struct Legend: View {
  var body: some View {
    HStack(spacing: 14) {
      dot(Theme.working, "working")
      dot(Theme.needs, "waits for you")
      dot(Theme.open, "open")
    }
    .font(.subheadline)
    .foregroundStyle(.secondary)
  }

  private func dot(_ c: Color, _ s: String) -> some View {
    HStack(spacing: 5) {
      Circle().fill(c).frame(width: 8, height: 8)
      Text(s)
    }
  }
}

/// The dim with a hole over the step's control and a card under (or over) it. Taps in the hole reach the control; a
/// tap anywhere else hands over to the list.
private struct Spotlight: View {
  @Environment(AppModel.self) private var model
  @Environment(GettingStarted.self) private var tour
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  let step: TourStep

  var body: some View {
    GeometryReader { geo in
      let origin = geo.frame(in: .global).origin
      let hole = tour.frames[step].map { $0.offsetBy(dx: -origin.x, dy: -origin.y).insetBy(dx: -4, dy: -4) }
      let below = hole.map { $0.maxY < geo.size.height * 0.58 } ?? false
      ZStack(alignment: below ? .top : .bottom) {
        // the Map's tab is the system's tab bar: no dim over it, only the card above it
        if step != .map { dim(hole) }
        if let h = hole {
          RoundedRectangle(cornerRadius: 22, style: .continuous)
            .stroke(Theme.accent, lineWidth: 2)
            .frame(width: h.width, height: h.height)
            .position(x: h.midX, y: h.midY)
            .allowsHitTesting(false)
        }
        card
          .padding(.horizontal, 16)
          .padding(.top, below ? (hole?.maxY ?? 0) + 14 : 0)
          // above the hole, or (the Map's tab has no frame to find) above the tab bar
          .padding(.bottom, below ? 0 : hole.map { geo.size.height - $0.minY + 14 } ?? 104)  // the home indicator and the floating tab bar
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: below ? .top : .bottom)
      .animation(reduceMotion ? nil : .smooth(duration: 0.28), value: hole)
    }
    .ignoresSafeArea()
  }

  private func dim(_ hole: CGRect?) -> some View {
    Color.black.opacity(0.42)
      .mask {
        Rectangle()
          .overlay {
            if let h = hole {
              RoundedRectangle(cornerRadius: 22, style: .continuous)
                .frame(width: h.width, height: h.height)
                .position(x: h.midX, y: h.midY)
                .blendMode(.destinationOut)
            }
          }
          .compositingGroup()
      }
      .contentShape(Hole(hole: hole), eoFill: true)
      .onTapGesture { tour.leave() }
      .accessibilityHidden(true)
  }

  private var card: some View {
    let t = StepText(step, model: model)
    let steps = TourStep.allCases
    return VStack(alignment: .leading, spacing: 6) {
      HStack {
        Text(t.kicker.uppercased())
          .font(.footnote.weight(.semibold))
          .tracking(0.4)
          .foregroundStyle(Theme.accent)
        Spacer()
        Text("\((steps.firstIndex(of: step) ?? 0) + 1) of \(steps.count)")
          .font(.footnote)
          .foregroundStyle(.secondary)
      }
      Text(t.title).font(.title3.weight(.semibold))
      Text(t.body)
        .font(.callout)
        .foregroundStyle(.secondary)
        .fixedSize(horizontal: false, vertical: true)
      if step == .map { Legend().padding(.top, 2) }
      if let hint = t.hint {
        Text(hint).font(.footnote).foregroundStyle(.tertiary).padding(.top, 2)
      }
      HStack {
        HStack(spacing: 6) {
          ForEach(steps, id: \.self) { s in
            Circle()
              .fill(tour.done.contains(s) || s == step ? Theme.accent : Color.secondary.opacity(0.3))
              .frame(width: 7, height: 7)
          }
        }
        Spacer()
        Button("Skip") { tour.leave() }
          .font(.callout)
          .foregroundStyle(.secondary)
      }
      .padding(.top, 8)
    }
    .padding(.horizontal, 18)
    .padding(.vertical, 16)
    .background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 24, style: .continuous))
    .shadow(color: .black.opacity(0.25), radius: 20, y: 8)
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Tour: \(t.title)")
  }
}

/// The whole screen but the hole: what the dim answers taps on.
private struct Hole: Shape {
  let hole: CGRect?
  func path(in rect: CGRect) -> Path {
    var p = Path(rect)
    if let h = hole { p.addRoundedRect(in: h, cornerSize: CGSize(width: 22, height: 22), style: .continuous) }
    return p
  }
}

/// "Get started" over the tab bar: the steps with N of 3, the next one with its button.
private struct Checklist: View {
  @Environment(AppModel.self) private var model
  @Environment(GettingStarted.self) private var tour
  let step: TourStep

  var body: some View {
    @Bindable var tour = tour
    let steps = TourStep.allCases
    let n = steps.filter { tour.done.contains($0) }.count
    VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 8) {
        Button {
          tour.collapsed.toggle()
        } label: {
          HStack {
            Text("Get started").font(.headline)
            Spacer()
            Text("\(n) of \(steps.count)").font(.subheadline).foregroundStyle(.secondary).monospacedDigit()
            Image(systemName: "chevron.down")
              .font(.footnote.weight(.semibold))
              .foregroundStyle(.secondary)
              .rotationEffect(.degrees(tour.collapsed ? 180 : 0))
          }
          .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityHint(tour.collapsed ? "Shows the steps." : "Folds the list.")
        Button("Close the List", systemImage: "xmark") { tour.close() }
          .labelStyle(.iconOnly)
          .font(.footnote.weight(.semibold))
          .foregroundStyle(.secondary)
          .frame(width: 28, height: 28)
          .contentShape(.rect)
      }
      ProgressView(value: Double(n), total: Double(steps.count)).tint(Theme.accent)
      if !tour.collapsed {
        ForEach(steps, id: \.self) { s in row(s, done: tour.done.contains(s), current: s == step) }
      }
    }
    .padding(16)
    .background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 24, style: .continuous))
    .shadow(color: .black.opacity(0.2), radius: 18, y: 6)
    .padding(.horizontal, 12)
    .padding(.bottom, 64)  // over the floating tab bar
    .frame(maxHeight: .infinity, alignment: .bottom)
  }

  private func row(_ s: TourStep, done: Bool, current: Bool) -> some View {
    let t = StepText(s, model: model)
    return HStack(alignment: .top, spacing: 12) {
      ZStack {
        Circle().strokeBorder(done ? Theme.accent : current ? Theme.accent : Color.secondary.opacity(0.5), lineWidth: 1.5)
        if done {
          Circle().fill(Theme.accent)
          Image(systemName: "checkmark").font(.system(size: 10, weight: .bold)).foregroundStyle(.white)
        }
      }
      .frame(width: 20, height: 20)
      VStack(alignment: .leading, spacing: 4) {
        Text(t.title)
          .font(current ? .body.weight(.semibold) : .body)
          .foregroundStyle(done ? .secondary : .primary)
        if current {
          Text(t.body).font(.subheadline).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
          HStack(spacing: 14) {
            Button(action: { act(s) }) { Text(s == .map ? "Open Map" : "Open the Chat") }
              .buttonStyle(.borderedProminent)
              .controlSize(.small)
            Button("Show Me") { tour.showMe() }
              .font(.subheadline)
          }
          .padding(.top, 4)
        }
      }
      Spacer(minLength: 0)
    }
    .accessibilityElement(children: current ? .contain : .combine)
    .accessibilityValue(done ? "Done" : "")
  }

  /// The step's button does the step: the chat that waits (or the latest), or the Map.
  private func act(_ s: TourStep) {
    switch s {
    case .map: model.tab = .map
    case .chat:
      let home = ChatOrder.home(model.ordering)
      if let a = (home.needs + home.working + home.open + home.recent).first ?? model.ordering.first {
        model.opening = a.id
      } else {
        model.tab = .spaces
        tour.showMe()
      }
    case .pair: break
    }
  }
}
