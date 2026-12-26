// The proactive layer on screen (web/src/components/Proactive.jsx): the orb at the top of the home, its sheet (the
// moments waiting, each Space's level, quiet hours, what comes later and what was answered), and a moment's card over
// the composer of its chat. Nothing is sent without the Yes.
import RealKit
import SwiftUI

// MARK: the orb

/// The sphere. It moves only while a look runs (with Reduce Motion an arc around it says so); the state is also in
/// the words next to it or in its button's label.
struct Orb: View {
  @Environment(\.accessibilityReduceMotion) private var still
  var state: Proactive.Orb = .has
  var size: CGFloat = 22

  var body: some View {
    Group {
      switch state {
      case .off:
        Circle()
          .strokeBorder(.secondary, lineWidth: max(1.2, size * 0.09))
          .overlay { Circle().fill(.secondary.opacity(0.35)).padding(size * 0.34) }
      case .looking where !still:
        TimelineView(.animation(minimumInterval: 1 / 30)) { ctx in
          sphere(.degrees(ctx.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 2.4) / 2.4 * 360))
        }
      case .looking:
        sphere(.zero).padding(size * 0.16).overlay {
          Circle().trim(from: 0, to: 0.7).stroke(Theme.orb[1], style: .init(lineWidth: max(1.2, size * 0.08), lineCap: .round))
        }
      case .quiet:
        sphere(.zero).saturation(0.7).opacity(0.8)
      case .has:
        sphere(.zero).shadow(color: Theme.orb[1].opacity(0.55), radius: size * 0.22)
      case .paused:
        sphere(.zero).saturation(0).opacity(0.7).overlay {
          if size >= 18 { Image(systemName: "moon.fill").font(.system(size: size * 0.42)).foregroundStyle(.white) }
        }
      }
    }
    .frame(width: size, height: size)
    .accessibilityHidden(true)
  }

  private func sphere(_ turn: Angle) -> some View {
    Circle()
      .fill(AngularGradient(colors: [Theme.orb[0], Theme.orb[1], Theme.orb[2], Theme.orb[0]], center: .center, angle: turn))
      .overlay {
        // light from the upper left, shade at the lower right: a ball, not a disc
        Circle().fill(
          RadialGradient(
            stops: [.init(color: .white.opacity(0.75), location: 0), .init(color: .white.opacity(0.1), location: 0.4), .init(color: .black.opacity(0.28), location: 1)],
            center: UnitPoint(x: 0.34, y: 0.28), startRadius: 0, endRadius: size * 0.75))
      }
  }
}

/// The one entry point: the orb at the top of the home, with how many moments wait. Not there at all when the Mac has
/// no proactive layer; dimmed while the Mac is away.
struct OrbButton: View {
  @Environment(AppModel.self) private var model

  var body: some View {
    if let p = model.proactive.picture {
      TimelineView(.everyMinute) { ctx in  // quiet hours begin and end by the clock
        let state = p.orb(now: ctx.date), n = p.waiting.count
        Button {
          model.proactive.showing = true
        } label: {
          HStack(spacing: 6) {
            Orb(state: state)
            if n > 0 {
              Text("\(n)").font(.callout.weight(.semibold)).monospacedDigit().contentTransition(.numericText())
            }
          }
          .padding(.horizontal, n > 0 ? 4 : 0)
          .opacity(model.proactiveAway(nil) ? 0.45 : 1)
        }
        .tint(.primary)
        .accessibilityLabel("Proactive")
        .accessibilityValue(model.proactiveAway(nil) ? model.proactiveAwayTitle : Self.words(state, n))
        .accessibilityHint("Shows what Real noticed and how much it looks.")
        .accessibilityIdentifier("orb")
      }
    }
  }

  static func words(_ state: Proactive.Orb, _ n: Int) -> String {
    switch state {
    case .off: "Off"
    case .looking: n > 0 ? "\(plural(n, "moment")) for you. Looking at your chats" : "Looking at your chats"
    case .has: "\(plural(n, "moment")) for you"
    case .paused: "Quiet hours"
    case .quiet: "Nothing waits for you"
    }
  }
}

/// A chat row's mark: a moment waits in this chat.
struct MomentMark: View {
  @Environment(AppModel.self) private var model
  let chat: String

  var body: some View {
    if let mo = model.proactive.moment(in: chat) {
      Orb(size: 11)
        .accessibilityHidden(false)
        .accessibilityLabel("Real noticed: \(mo.kindName)")
        .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 5 }
    }
  }
}

// MARK: the sheet

struct ProactiveSheet: View {
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  @AppStorage("homeSpace") private var homeSpace = ""
  /// The Space whose slider is out.
  @State private var open: String?
  @State private var error: String?
  /// What the last Look Now said, by Space.
  @State private var looked: [String: String] = [:]
  @State private var commenting: Moment?
  /// The idea whose card is open.
  @State private var idea: String?

  private var spaces: [Space] { model.spaces.filter { !$0.isOther && model.hasProactive($0.id) } }

  var body: some View {
    NavigationStack {
      if let p = model.proactive.picture {
        List {
          Section { header(p) }
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets(top: 0, leading: 4, bottom: 0, trailing: 4))
          if !p.waiting.isEmpty {
            Section("Now") { ForEach(p.waiting) { now($0) } }
          }
          Section {
            if spaces.isEmpty { Text("Make a Space first: you turn this on for each Space.").foregroundStyle(.secondary) }
            ForEach(spaces) { SpaceLevel(space: $0, picture: p, open: $open, looked: $looked, error: $error) }
          } header: {
            Text("Spaces")
          } footer: {
            Text("How much Real looks for forgotten and half-done work. It never sends anything without your Yes.")
          }
          ForEach(model.proactiveQuiets) { QuietHours(machine: $0, error: $error) }
          if !p.later.isEmpty {
            Section("Later") { ForEach(p.later) { row($0, note: "Back \(whenLabel($0.snoozedUntil ?? 0))") } }
          }
          if !p.answered.isEmpty {
            Section("Earlier") {
              ForEach(p.answered.prefix(6)) { mo in
                HStack(spacing: 12) {
                  row(mo, note: mo.answerName)
                  Spacer(minLength: 0)
                  RateMenu(moment: mo) { commenting = mo }
                }
              }
            }
          }
        }
        .listSectionSpacing(.compact)
        .contentMargins(.top, 4, for: .scrollContent)
        .navigationTitle("Proactive")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button(role: .close) { dismiss() } }
        }
        .onAppear { if open == nil { open = p.startSpace(spaces.map(\.id), chosen: homeSpace.isEmpty ? nil : homeSpace) } }
      }
    }
    .alert("Not changed", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
      Button("OK", role: .cancel) {}
    } message: {
      Text(error ?? "")
    }
    .momentComment($commenting)
    // turned off on the Mac while the sheet was open
    .onChange(of: model.proactive.picture == nil) { _, none in if none { dismiss() } }
  }

  private func header(_ p: Proactive) -> some View {
    TimelineView(.everyMinute) { ctx in
      let state = p.orb(now: ctx.date)
      HStack(spacing: 14) {
        Orb(state: state, size: 38).opacity(model.proactiveAway(nil) ? 0.45 : 1)
        VStack(alignment: .leading, spacing: 2) {
          Text(model.proactiveAway(nil) ? model.proactiveAwayTitle : OrbButton.words(p.waiting.isEmpty ? state : .has, p.waiting.count)).font(.headline)
          Text(explain(state, p)).font(.subheadline).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        }
      }
      .accessibilityElement(children: .combine)
    }
  }

  private func explain(_ state: Proactive.Orb, _ p: Proactive) -> String {
    if model.proactiveAway(nil) { return "This is what it last said. You can answer and change things when it is back." }
    switch state {
    case .off: return "Turn it on for a Space, and Real points out forgotten or half-done work right in its chat."
    case .paused: return "No looks and no notifications until \(hourLabel(p.quiet?.to ?? 9))."
    case .looking: return "Looking at \(spaces.filter { p.looking?.contains($0.id) == true }.map(\.title).formatted(.list(type: .and))) now."
    case .has: return "Nothing is sent until you say Yes."
    case .quiet: return "When a chat looks forgotten or half-done, its card appears here and in the chat."
    }
  }

  /// A moment waiting: a chat's opens that chat, where its card is; an idea has no chat yet, so its card opens here.
  @ViewBuilder private func now(_ mo: Moment) -> some View {
    if idea == mo.id {
      MomentCard(moment: mo, place: true, fold: { withAnimation(.snappy) { idea = nil } }) { model.ideaPlan($0, of: mo) }
        .padding(.vertical, 4)
    } else {
      Button {
        if let chat = mo.agentId {
          model.proactive.folded.remove(mo.id)
          model.proactive.showing = false
          model.tab = .spaces
          model.opening = chat
        } else {
          withAnimation(.snappy) { idea = mo.id }
        }
      } label: {
        HStack(spacing: 12) {
          VStack(alignment: .leading, spacing: 3) {
            MomentKind(moment: mo)
            Text(mo.title).font(.body.weight(.semibold)).foregroundStyle(.primary)
            MomentPlace(moment: mo)
          }
          Spacer(minLength: 0)
          Image(systemName: mo.agentId == nil ? "chevron.down" : "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
        }
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityHint(mo.agentId == nil ? "Opens its card." : "Opens the chat with its card.")
      .accessibilityIdentifier("moment-\(mo.id)")
    }
  }

  private func row(_ mo: Moment, note: String) -> some View {
    VStack(alignment: .leading, spacing: 3) {
      Text(mo.title).font(.subheadline.weight(.medium))
      Text(note).font(.footnote).foregroundStyle(.secondary)
      MomentPlace(moment: mo)
      if let text = model.proactive.problems[mo.id] { Text(text).font(.footnote).foregroundStyle(Theme.failed) }
    }
    .accessibilityElement(children: .combine)
  }
}

/// A Space in the sheet: its level at the right; opened, the slider with what the level does, the kinds not wanted
/// there, and Look Now with the day's looks.
private struct SpaceLevel: View {
  @Environment(AppModel.self) private var model
  let space: Space
  let picture: Proactive
  @Binding var open: String?
  @Binding var looked: [String: String]
  @Binding var error: String?

  var body: some View {
    let level = picture.level(space.id)
    let n = picture.waiting.filter { $0.spaceId == space.id }.count
    let looking = picture.looking?.contains(space.id) == true
    let away = model.proactiveAway(space.id)
    DisclosureGroup(isExpanded: Binding(get: { open == space.id }, set: { on in withAnimation(.snappy) { open = on ? space.id : nil } })) {
      LevelSlider(level: level) { lv in
        Task { if let e = await model.setProactiveLevel(space.id, lv) { error = e } }
      }
      .disabled(away)
      .listRowSeparator(.hidden, edges: .top)
      if away, !model.proactiveAway(nil) {
        Text("\(model.proactiveMac(space.id)) is offline. You can change this when it is back.").font(.footnote).foregroundStyle(.secondary)
      }
      let own = picture.ownLevels(space.id)
      if !own.isEmpty {
        Text("Set on the Mac: " + own.map { "\(model.projectTitle(space, $0.projectId)) is on \($0.level.name)" }.formatted(.list(type: .and)))
          .font(.footnote)
          .foregroundStyle(.secondary)
      }
      ForEach(picture.muted?[space.id] ?? [], id: \.self) { kind in
        HStack {
          Text("No “\(Moment.name(ofKind: kind))” here").font(.subheadline)
          Spacer()
          Button("Turn On") { Task { if let e = await model.unmuteProactive(space.id, kind: kind) { error = e } } }
            .font(.subheadline)
            .buttonStyle(.borderless)
            .disabled(away)
        }
      }
      if level != .off || !own.isEmpty {
        let today = picture.today?.spaces[space.id]
        VStack(alignment: .leading, spacing: 4) {
          HStack {
            Button("Look Now") {
              looked[space.id] = nil
              Task {
                let said = await model.proactiveLook(space.id)
                looked[space.id] = said
                AccessibilityNotification.Announcement(said).post()
              }
            }
            .font(.subheadline.weight(.medium))
            .buttonStyle(.borderless)
            .disabled(looking || away)
            if looking { ProgressView().controlSize(.small) }
            Spacer()
            Text("Today \(plural(today?.looks ?? 0, "look")) · \(Self.dollars(today?.costUsd ?? 0))")
              .font(.footnote)
              .foregroundStyle(.secondary)
              .monospacedDigit()
          }
          if let said = looked[space.id] { Text(said).font(.footnote).foregroundStyle(.secondary) }
        }
      }
    } label: {
      HStack(spacing: 12) {
        SpaceMark(space: space, size: 28)
        Text(model.spaceLabel(space))
        Spacer(minLength: 8)
        if n > 0 {
          HStack(spacing: 4) {
            Orb(size: 10)
            Text("\(n)").font(.footnote.weight(.semibold)).monospacedDigit()
          }
          .accessibilityElement()
          .accessibilityLabel("\(plural(n, "moment")) waiting")
        }
        Text(level.name).foregroundStyle(.secondary)
      }
    }
    .tint(Theme.proactive)
    .accessibilityIdentifier("level-\(space.id)")
  }

  /// "$0.021": what the day's looks would cost at API prices.
  private static func dollars(_ d: Double) -> String { "$" + d.formatted(.number.precision(.fractionLength(3)).locale(Locale(identifier: "en_US"))) }
}

/// Off · Light · Medium · High, and what the level under the thumb does. The level changes when the thumb is let go:
/// on the way to another one nothing is turned off.
struct LevelSlider: View {
  let level: ProactiveLevel
  let set: (ProactiveLevel) -> Void
  @State private var value = 0.0
  @State private var dragging = false

  private static let levels = ProactiveLevel.allCases
  private var shown: ProactiveLevel { Self.levels[min(3, max(0, Int(value.rounded())))] }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Slider(value: $value, in: 0...3, step: 1) {
        Text("Level")
      } onEditingChanged: { on in
        dragging = on
        if !on { commit() }
      }
      .tint(Theme.proactive)
      .accessibilityValue(shown.name)
      .accessibilityHint(shown.text)
      // the names under the stops, each a tap target; VoiceOver has the slider itself
      LevelNames {
        ForEach(Self.levels, id: \.self) { lv in
          Button {
            withAnimation(.snappy) { value = Double(Self.levels.firstIndex(of: lv)!) }
            commit()
          } label: {
            Text(lv.name)
              .font(.footnote.weight(lv == shown ? .semibold : .regular))
              .foregroundStyle(lv == shown ? Color.primary : Color.secondary)
              .padding(.vertical, 6)
              .contentShape(.rect)
          }
          .buttonStyle(.plain)
        }
      }
      .accessibilityHidden(true)
      Text(shown.text)
        .font(.footnote)
        .foregroundStyle(.secondary)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
    .padding(.vertical, 4)
    .sensoryFeedback(.selection, trigger: shown)
    .onChange(of: level, initial: true) { _, lv in
      if !dragging { withAnimation(.snappy) { value = Double(Self.levels.firstIndex(of: lv)!) } }
    }
    // VoiceOver's and a keyboard's steps end no drag
    .onChange(of: value) { _, _ in if !dragging { commit() } }
  }

  private func commit() { if shown != level { set(shown) } }
}

/// The four names centred under the slider's stops, the outer two kept inside its edges.
private struct LevelNames: Layout {
  /// Half the slider's thumb: its first and last stops are that far from the edges.
  private let inset: CGFloat = 18

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    CGSize(width: proposal.width ?? 300, height: subviews.map { $0.sizeThatFits(.unspecified).height }.max() ?? 0)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    for (i, s) in subviews.enumerated() {
      let w = s.sizeThatFits(.unspecified).width
      let x = inset + (bounds.width - 2 * inset) * CGFloat(i) / CGFloat(max(1, subviews.count - 1))
      s.place(at: CGPoint(x: bounds.minX + min(max(0, x - w / 2), bounds.width - w), y: bounds.minY), proposal: .unspecified)
    }
  }
}

/// "9:00 AM" or "09:00", as the phone writes the time.
private func hourLabel(_ h: Int) -> String {
  (Calendar.current.date(bySettingHour: h, minute: 0, second: 0, of: .now) ?? .now).formatted(date: .omitted, time: .shortened)
}

/// Quiet hours: on or off, and whole hours from and to (the Mac keeps whole hours).
private struct QuietHours: View {
  @Environment(AppModel.self) private var model
  let machine: AppModel.MachineQuiet
  @Binding var error: String?

  private var quiet: Proactive.Quiet? { machine.quiet }

  var body: some View {
    Section {
      Toggle(machine.name.map { "Quiet Hours on \($0)" } ?? "Quiet Hours", isOn: Binding(get: { quiet != nil }, set: { set($0 ? .init(from: 22, to: 9) : nil) }))
        .tint(Theme.proactive)
      if let quiet {
        hours("From", quiet.from, but: quiet.to) { set(.init(from: $0, to: quiet.to)) }
        hours("To", quiet.to, but: quiet.from) { set(.init(from: quiet.from, to: $0)) }
      }
    } footer: {
      Text("No looks and no notifications. What comes up waits for the morning.")
    }
    .disabled(model.proactiveAway(machine.id))
  }

  private func hours(_ title: String, _ value: Int, but other: Int, pick: @escaping (Int) -> Void) -> some View {
    Picker(title, selection: Binding(get: { value }, set: pick)) {
      ForEach((0..<24).filter { $0 != other }, id: \.self) { Text(hourLabel($0)).tag($0) }
    }
  }

  private func set(_ q: Proactive.Quiet?) {
    Task { if let e = await model.setProactiveQuiet(q, on: machine.id) { error = e } }
  }
}

// MARK: a moment

/// "◉ Left unfinished · 5h"
private struct MomentKind: View {
  let moment: Moment

  var body: some View {
    HStack(spacing: 6) {
      Orb(size: 11)
      TimelineView(.everyMinute) { ctx in
        Text("\(Text(moment.kindName).foregroundStyle(Theme.proactive)) · \(Theme.ago(moment.date, now: ctx.date))")
          .font(.footnote.weight(.semibold))
          .foregroundStyle(.secondary)
      }
    }
  }
}

/// Where it is: the chat and its project; for an idea, the project it would start in.
private struct MomentPlace: View {
  @Environment(AppModel.self) private var model
  let moment: Moment

  var body: some View {
    let space = model.space(moment.spaceId)
    let project = model.projectTitle(space, moment.projectId)
    HStack(spacing: 5) {
      Circle().fill(model.accent(moment.spaceId)).frame(width: 6, height: 6)
      Text(
        (moment.agentId.flatMap { model.agent($0)?.title }.map { "\($0) · \(project)" } ?? "New chat in \(project)")
          + (model.machineInfo(for: moment.spaceId).map { " · \($0.name)" } ?? ""))
    }
    .font(.caption)
    .foregroundStyle(.secondary)
    .lineLimit(1)
  }
}

/// What was found and why, the message a Yes sends, and the answers. In its chat it can be folded to one line.
struct MomentCard: View {
  @Environment(AppModel.self) private var model
  let moment: Moment
  /// In the sheet: says where it is.
  var place = false
  var fold: (() -> Void)? = nil
  /// How tall it may be: what is over the buttons scrolls, the answers stay in reach.
  var limit: CGFloat = .infinity
  /// What a Yes led to.
  let onPlan: (MomentPlan) -> Void
  @State private var why = false
  @State private var whole = false

  private var busy: Bool { model.proactive.busy.contains(moment.id) }
  private var away: Bool { model.proactiveAway(moment.spaceId) }
  /// A working chat gets the message too, the way it gets one sent from the composer while it works.
  private var chatWorks: Bool { moment.canEdit && moment.agentId.flatMap { model.agent($0)?.status } == "working" }

  var body: some View {
    CardStack(limit: limit) {
      HStack(spacing: 8) {
        MomentKind(moment: moment).dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        Spacer(minLength: 0)
        if let fold {
          Button("Fold", systemImage: "chevron.down", action: fold)
            .labelStyle(.iconOnly)
            .font(.footnote.weight(.semibold))
            .foregroundStyle(.secondary)
            .frame(width: 44, height: 28)
            .contentShape(.rect)
            .padding(.trailing, -12)
            .accessibilityHint("The card stays in the orb.")
        }
      }
      ViewThatFits(in: .vertical) {
        words
        // the last lines fade: there is more under them
        ScrollView { words }
          .contentMargins(.bottom, 16, for: .scrollContent)
          .scrollIndicatorsFlash(onAppear: true)
          .mask { VStack(spacing: 0) { Color.black; LinearGradient(colors: [.black, .clear], startPoint: .top, endPoint: .bottom).frame(height: 18) } }
      }
      .layoutValue(key: Gives.self, value: true)
      note
      answers
    }
    .buttonStyle(.borderless)
    .dynamicTypeSize(...DynamicTypeSize.accessibility2)
  }

  private var words: some View {
    VStack(alignment: .leading, spacing: 8) {
      VStack(alignment: .leading, spacing: 4) {
        Text(moment.title).font(.headline)
        if place { MomentPlace(moment: moment) }
        if let w = moment.why, !w.isEmpty { Text(w).font(.subheadline).foregroundStyle(.secondary) }
      }
      .accessibilityElement(children: .combine)
      if let d = moment.draft, !d.isEmpty { draft(d) }
      if let e = moment.evidence, !e.isEmpty {
        if why {
          Text("Found in the chat: “\(e)”")
            .font(.footnote)
            .foregroundStyle(.secondary)
            .transition(.opacity)
        }
        Button(why ? "Hide why" : "Why this?") { withAnimation(.snappy) { why.toggle() } }
          .font(.footnote.weight(.medium))
          .tint(Theme.proactive)
      }
    }
    .fixedSize(horizontal: false, vertical: true)
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  /// The message as it will go, word for word; a long one opens with a tap.
  private func draft(_ text: String) -> some View {
    Button {
      withAnimation(.snappy) { whole.toggle() }
    } label: {
      VStack(alignment: .leading, spacing: 2) {
        Text(moment.draftLabel).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
        Text(text).font(.subheadline).foregroundStyle(.primary).lineLimit(whole ? nil : 3).multilineTextAlignment(.leading)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.vertical, 8)
      .padding(.horizontal, 12)
      .background(Color(.tertiarySystemFill), in: .rect(cornerRadius: 12, style: .continuous))
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel("\(moment.draftLabel): \(text)")
    .accessibilityHint(whole ? "Shows less." : "Shows all of it.")
  }

  /// Why it cannot be answered now, or why the answer did not go through.
  @ViewBuilder private var note: some View {
    if let text = away ? model.proactiveAwayText(moment.spaceId) : model.proactive.problems[moment.id] {
      Label(text, systemImage: away ? "wifi.slash" : "exclamationmark.triangle.fill")
        .font(.footnote)
        .foregroundStyle(away ? AnyShapeStyle(.secondary) : AnyShapeStyle(Theme.failed))
        .accessibilityIdentifier("moment-problem")
    } else if chatWorks {
      Text("The chat is working. It gets the message the way it gets one you send while it works.").font(.footnote).foregroundStyle(.secondary)
    }
  }

  private var answers: some View {
    ViewThatFits(in: .horizontal) {
      HStack(spacing: 8) {
        yes(wide: false)
        edit
        Spacer(minLength: 0)
        later
        no
      }
      VStack(spacing: 8) {
        yes(wide: true)
        HStack(spacing: 8) {
          edit
          Spacer(minLength: 0)
          later
          no
        }
      }
      VStack(spacing: 8) {
        yes(wide: true)
        edit.frame(maxWidth: .infinity, alignment: .leading)
        HStack(spacing: 8) {
          later
          Spacer(minLength: 0)
          no
        }
      }
    }
    .font(.subheadline.weight(.semibold))
    .dynamicTypeSize(...DynamicTypeSize.xxxLarge)  // the room is for the message they send
    .buttonBorderShape(.capsule)
    .disabled(busy || away)
  }

  private func yes(wide: Bool) -> some View {
    Button {
      Task { if let plan = await model.answer(moment, .yes(edit: false)) { onPlan(plan) } }
    } label: {
      Text(moment.yesLabel)
        .fixedSize()
        .opacity(busy ? 0 : 1)
        .overlay { if busy { ProgressView().controlSize(.small) } }
        .frame(maxWidth: wide ? .infinity : nil)
    }
    .buttonStyle(.borderedProminent)
    .tint(Theme.proactive)
    .accessibilityHint(moment.yesHint)
    .accessibilityIdentifier("moment-yes")
  }

  @ViewBuilder private var edit: some View {
    if moment.canEdit {
      Button {
        Task { if let plan = await model.answer(moment, .yes(edit: true)) { onPlan(plan) } }
      } label: {
        Text("Edit first").fixedSize()
      }
      .buttonStyle(.bordered)
      .tint(.primary)
      .accessibilityHint("Types the message into the chat for you to change. Nothing is sent.")
      .accessibilityIdentifier("moment-edit")
    }
  }

  private var later: some View {
    Menu {
      ForEach(LaterChoice.all(quiet: model.proactiveQuiet(moment.spaceId))) { c in
        Button {
          Task { await model.answer(moment, .later(c.at)) }
        } label: {
          Text(c.title)
          Text(c.at.formatted(date: .omitted, time: .shortened))
        }
      }
    } label: {
      Text("Later").fixedSize()
    }
    .buttonStyle(.bordered)
    .tint(.primary)
    .accessibilityIdentifier("moment-later")
  }

  private var no: some View {
    Menu {
      Button { Task { await model.answer(moment, .no("done")) } } label: {
        Text("Already Done")
        Text("Real checks harder next time.")
      }
      Button { Task { await model.answer(moment, .no("not_useful")) } } label: {
        Text("Not Useful")
        Text("Real learns this is less useful here.")
      }
      Divider()
      Button(role: .destructive) { Task { await model.answer(moment, .no("mute")) } } label: {
        Text("No More “\(moment.kindName)” Here")
        Text("In this Space. The orb turns it back on.")
      }
    } label: {
      Text("No").fixedSize()
    }
    .buttonStyle(.bordered)
    .tint(.primary)
    .accessibilityIdentifier("moment-no")
  }
}

/// The card's part that gives way when the card would be taller than it may be.
private struct Gives: LayoutValueKey { static let defaultValue = false }

/// A column as tall as its parts, up to a limit: then the part that `Gives` is shorter (it scrolls), the others whole.
private struct CardStack: Layout {
  let limit: CGFloat
  private let spacing: CGFloat = 10

  init(limit: CGFloat) { self.limit = limit }

  private func heights(_ width: CGFloat?, _ subviews: Subviews) -> [CGFloat] {
    let ideal = subviews.map { $0.sizeThatFits(ProposedViewSize(width: width, height: nil)).height }
    let over = ideal.reduce(0, +) + spacing * CGFloat(max(0, ideal.count - 1)) - limit
    guard over > 0 else { return ideal }
    return zip(ideal, subviews).map { h, v in v[Gives.self] ? max(min(h, 80), h - over) : h }
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let all = heights(proposal.width, subviews)
    let width = proposal.width ?? subviews.map { $0.sizeThatFits(.unspecified).width }.max() ?? 0
    return CGSize(width: width, height: all.reduce(0, +) + spacing * CGFloat(max(0, all.count - 1)))
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    var y = bounds.minY
    for (h, v) in zip(heights(bounds.width, subviews), subviews) {
      v.place(at: CGPoint(x: bounds.minX, y: y), proposal: ProposedViewSize(width: bounds.width, height: h))
      y += h + spacing
    }
  }
}

extension AppModel {
  /// An idea's Yes: New chat opens with its message once the sheet is gone; the idea waits until that chat starts.
  func ideaPlan(_ plan: MomentPlan, of mo: Moment) {
    ideaChat = NewChat(spaceId: plan.spaceId, projectId: plan.projectId, prompt: plan.draft ?? "", name: plan.name ?? "", momentId: mo.id)
    proactive.showing = false
  }
}

// MARK: in the chat

/// The moment of a chat over its composer: the card; one line while it is folded or you type; after a Yes, how useful
/// it was. The card counts as seen when it shows.
struct ChatMoment: View {
  @Environment(AppModel.self) private var model
  let chat: String
  /// The keyboard is up: the card makes room for what you write.
  let typing: Bool
  /// It lies over the terminal's last lines: folded it is only the orb, at the side.
  var overTerminal = false
  /// The chat screen's height: at least 290 points of it stay for the messages, the composer and the bar on top.
  let room: CGFloat
  let onPlan: (MomentPlan) -> Void
  let unfold: () -> Void
  @State private var commenting: Moment?

  var body: some View {
    let store = model.proactive
    Group {
      if let mo = store.moment(in: chat) {
        if typing || store.folded.contains(mo.id) {
          pill(mo)
        } else {
          MomentCard(moment: mo, fold: { _ = withAnimation(.snappy) { store.folded.insert(mo.id) } }, limit: min(400, room - 290) - 28, onPlan: onPlan)
            .padding(14)
            .modifier(Plate())
            .task(id: mo.id) { if mo.seenAt == nil { await model.answer(mo, .seen) } }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("moment-card")
        }
      } else if let said = store.said[chat] {
        line { Text(said).font(.footnote.weight(.medium)) }
      } else if let mo = store.picture?.toRate(in: chat), !store.unrated.contains(mo.id), !typing {
        rate(mo)
      } else if store.isGone(in: chat) {
        line {
          Text("That moment is gone: it was answered, or the chat moved on.").font(.footnote.weight(.medium))
          close { store.forgetAsked() }
        }
      }
    }
    .padding(.horizontal, 12)
    .transition(.move(edge: .bottom).combined(with: .opacity))
    .momentComment($commenting)
  }

  private func pill(_ mo: Moment) -> some View {
    Button {
      withAnimation(.snappy) { _ = model.proactive.folded.remove(mo.id) }
      unfold()
    } label: {
      if overTerminal {
        Orb(size: 18).frame(width: 44, height: 44).modifier(Plate(radius: 22)).contentShape(.circle)
      } else {
        line {
          Orb(size: 12)
          Text(mo.title).font(.footnote.weight(.semibold)).lineLimit(1)
          Spacer(minLength: 0)
          Image(systemName: "chevron.up").font(.caption2.weight(.bold)).foregroundStyle(.secondary)
        }
      }
    }
    .buttonStyle(.plain)
    .frame(maxWidth: .infinity, alignment: .trailing)
    .accessibilityLabel("\(mo.kindName): \(mo.title)")
    .accessibilityHint("Opens the card.")
    .accessibilityIdentifier("moment-pill")
  }

  private func line(@ViewBuilder _ content: () -> some View) -> some View {
    HStack(spacing: 8) { content() }
      .padding(.horizontal, 14)
      .frame(minHeight: 36)
      .modifier(Plate(radius: 18))
  }

  private func close(_ action: @escaping () -> Void) -> some View {
    Button("Close", systemImage: "xmark") { withAnimation(.snappy) { action() } }
      .labelStyle(.iconOnly)
      .font(.caption.weight(.bold))
      .foregroundStyle(.secondary)
      .buttonStyle(.plain)
      .frame(width: 32, height: 36)
      .contentShape(.rect)
  }

  /// 0–5: Real learns what is useful here.
  private func rate(_ mo: Moment) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(spacing: 8) {
        Orb(state: .quiet, size: 12)
        Text("\(mo.answerName). How useful was it?").font(.footnote.weight(.semibold))
        Spacer(minLength: 0)
        Button("Comment…") { commenting = mo }.font(.footnote).buttonStyle(.borderless).tint(Theme.proactive)
        close { model.proactive.unrated.insert(mo.id) }
      }
      HStack(spacing: 6) {
        ForEach(0..<6) { n in
          Button { Task { await model.answer(mo, .rate(n)) } } label: {
            Text("\(n)").font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 22)
          }
          .buttonStyle(.bordered)
          .tint(.primary)
          .accessibilityLabel("\(n) of 5")
        }
      }
      .disabled(model.proactiveAway(mo.spaceId))
      if let text = model.proactive.problems[mo.id] { Text(text).font(.footnote).foregroundStyle(Theme.failed) }
    }
    .padding(.leading, 14)
    .padding(.trailing, 10)
    .padding(.bottom, 10)
    .padding(.top, 2)
    .modifier(Plate())
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("moment-rate")
  }
}

/// The card's ground: plain, as the messages (glass is for the controls), with a thin line in the orb's colours.
private struct Plate: ViewModifier {
  var radius: CGFloat = 20

  func body(content: Content) -> some View {
    let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
    content
      .background(Color(.secondarySystemGroupedBackground), in: shape)
      .overlay { shape.strokeBorder(LinearGradient(colors: Theme.orb, startPoint: .topLeading, endPoint: .bottomTrailing), lineWidth: 1).opacity(0.7) }
  }
}

/// The rating of an answered moment in the sheet: 0–5 and a comment.
private struct RateMenu: View {
  @Environment(AppModel.self) private var model
  let moment: Moment
  let comment: () -> Void

  var body: some View {
    Menu {
      Picker("How useful was it?", selection: Binding(get: { moment.rating }, set: { n in if let n { Task { await model.answer(moment, .rate(n)) } } })) {
        ForEach((0...5).reversed(), id: \.self) { n in Text(n == 5 ? "5 · Exactly right" : n == 0 ? "0 · Useless" : "\(n)").tag(Optional(n)) }
      }
      Button("Comment…", systemImage: "text.bubble", action: comment)
    } label: {
      Text(moment.rating.map { "\($0) of 5" } ?? "Rate").font(.subheadline)
    }
    .tint(Theme.proactive)
    .disabled(model.proactiveAway(moment.spaceId))
  }
}

extension View {
  /// What Real should do differently, in the user's words; its next looks read it.
  fileprivate func momentComment(_ moment: Binding<Moment?>) -> some View { modifier(MomentComment(moment: moment)) }
}

private struct MomentComment: ViewModifier {
  @Environment(AppModel.self) private var model
  @Binding var moment: Moment?
  @State private var text = ""

  func body(content: Content) -> some View {
    content.alert("Comment", isPresented: Binding(get: { moment != nil }, set: { if !$0 { moment = nil } }), presenting: moment) { mo in
      TextField("What should Real do differently?", text: $text)
      Button("Cancel", role: .cancel) { text = "" }
      Button("Send") {
        let said = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !said.isEmpty else { return text = "" }
        Task {
          // Not Now: the comment is still there to send
          if await model.maySend() {
            text = ""
            await model.answer(mo, .comment(said))
          } else {
            moment = mo
          }
        }
      }
    } message: { mo in
      Text(mo.title)
    }
  }
}
