import RealKit
import SwiftUI

/// The Map (web MapView.jsx, phone mode): every Space as a region, its projects as blocks, the newest chats as chips and
/// the older ones as dots. Tap a region to zoom into it, a chat for its card. A chat that gave work to others has a mark
/// with their number: tap it for its team, with lines to its chats, while the others step back; Team lists that work.
struct MapTab: View {
  @State private var path: [Route] = []

  var body: some View {
    NavigationStack(path: $path) {
      MapScreen(path: $path)
        .routes()
    }
    .followsRenames($path)
  }
}

/// Which chats the Map shows; pinned, working and waiting chats always show.
enum MapRange: String, CaseIterable, Identifiable {
  case today, week, month, all

  var id: String { rawValue }
  var title: String {
    switch self {
    case .today: "Today"
    case .week: "7 days"
    case .month: "30 days"
    case .all: "All time"
    }
  }

  func includes(_ a: Agent, now: Date) -> Bool {
    if self == .all || a.pinned == true || a.status == "working" || a.status == "needs_input" { return true }
    let t = Date(timeIntervalSince1970: (a.lastActive ?? 0) / 1000)
    switch self {
    case .today: return t >= Calendar.current.startOfDay(for: now)
    case .week: return now.timeIntervalSince(t) <= 7 * 86400
    default: return now.timeIntervalSince(t) <= 30 * 86400
    }
  }
}

/// world → screen: `p * scale + (x, y)`
private struct Camera: Equatable {
  var scale: CGFloat = 1
  var x: CGFloat = 0
  var y: CGFloat = 0

  func screen(_ p: CGPoint) -> CGPoint { CGPoint(x: p.x * scale + x, y: p.y * scale + y) }
  func screen(_ r: CGRect) -> CGRect { CGRect(x: r.minX * scale + x, y: r.minY * scale + y, width: r.width * scale, height: r.height * scale) }
  func world(_ p: CGPoint) -> CGPoint { CGPoint(x: (p.x - x) / scale, y: (p.y - y) / scale) }

  static func mix(_ a: Camera, _ b: Camera, _ t: CGFloat) -> Camera {
    Camera(scale: a.scale + (b.scale - a.scale) * t, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t)
  }
}

private func ease(_ t: Double) -> CGFloat {
  let c = min(1, max(0, t))
  return CGFloat(c < 0.5 ? 4 * c * c * c : 1 - pow(-2 * c + 2, 3) / 2)
}

/// A chat's state on the Map (web lib.js stateOf): an idle background session is open, a stopped one is off.
private func mapState(_ a: Agent) -> String {
  switch a.status {
  case "working", "needs_input", "failed": a.status
  case "live_elsewhere": "elsewhere"
  case "idle": a.attachable == false ? "off" : "open"
  default: "off"
  }
}

/// "now", "5m", "3h", "2d", "3w", "2mo"
func mapAge(_ ms: Double?, now: Date) -> String {
  guard let ms else { return "" }
  let s = max(0, now.timeIntervalSince1970 - ms / 1000)
  if s < 60 { return "now" }
  if s < 3600 { return "\(Int(s / 60))m" }
  if s < 86400 { return "\(Int(s / 3600))h" }
  if s < 14 * 86400 { return "\(Int(s / 86400))d" }
  if s < 60 * 86400 { return "\(Int(s / (7 * 86400)))w" }
  return "\(Int(s / (30 * 86400)))mo"
}

/// The Map's status colors (web styles.css), dark and light.
private struct MapColors {
  let dark: Bool

  func of(_ state: String) -> Color {
    switch state {
    case "working": Color(hex: dark ? 0x3794FF : 0x268BD2)
    case "needs_input": Color(hex: dark ? 0xCCA700 : 0xB58900)
    case "failed": Color(hex: dark ? 0xF14C4C : 0xDC322F)
    case "open", "elsewhere": Color(hex: dark ? 0x3FB950 : 0x6C9A00)
    default: Color(hex: dark ? 0x737373 : 0x93A1A1)
    }
  }

  func halo(_ state: String) -> Double {
    switch state {
    case "open", "elsewhere": dark ? 0.24 : 0.2
    case "working": 0.26
    case "needs_input": 0.36
    default: 0
    }
  }
}

private struct Selection: Identifiable {
  let id: String
}

/// A lead's team on the Map: who stays bright, and the lines to them (world coordinates).
private struct Shown {
  let lead: String
  let ids: Set<String>
  let regions: Set<String>
  let lines: Path
}

private struct MapScreen: View {
  @Environment(AppModel.self) private var model
  @Environment(\.colorScheme) private var scheme
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Binding var path: [Route]
  @Environment(\.scenePhase) private var phase
  @AppStorage("mapRange") private var range: MapRange = .all

  @State private var layout = MapLayout.Model()
  @State private var camera = Camera()
  /// A camera move in flight (tap to zoom, fit, the glide after a flick): drawn between `from` and `camera`.
  @State private var flight: Flight?
  /// Chats gliding to their new places after a relayout.
  @State private var glide: (from: [String: CGPoint], start: Date)?
  /// Where the fingers have put the camera, before the rubber band at the edges.
  @State private var held: Camera?
  @State private var fingers = MapFingers()
  /// The region zoomed into (S:…, P:…, G:…); the rest fades.
  @State private var focus: String?
  @State private var selection: Selection?
  /// The card's content height: its sheet opens just that tall.
  @State private var cardHeight: CGFloat = 300
  /// The user moved the Map: a relayout no longer re-fits it.
  @State private var touched = false
  @State private var area: CGRect = .zero

  /// The chats that gave work to others, with their helpers (none: no marks, no Team).
  @State private var teams: [Team] = []
  /// The lead whose mark was tapped, and its team as drawn.
  @State private var picked: String?
  @State private var shown: Shown?
  /// The team that shows now fading over the one before it.
  @State private var turn: (from: Shown?, start: Date)?
  /// Where the Map was before it moved to show the whole team, until the fingers move it.
  @State private var home: (camera: Camera, focus: String?)?
  /// Team instead of the Map, and whose team it lists.
  @State private var listing = false
  @State private var lead: String?

  nonisolated private static let flightTime = 0.48
  private static let glideTime = 0.52
  private static let turnTime = 0.22
  private static let readZoom: CGFloat = 1.3
  private static let maxZoom: CGFloat = 3

  var body: some View {
    let now = Date()
    let spaces = model.visibleSpaces
    let chats = model.live.filter { a in spaces.contains { $0.id == a.spaceId } && range.includes(a, now: now) }
    let groups = MapLayout.groups(spaces: spaces, chats: chats) { model.projectTitle($0, $1) }
    let byId = Dictionary(chats.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })

    let list = listing && !teams.isEmpty

    ZStack {
      if list {
        TeamList(teams: Team.bySize(teams), lead: $lead) { selection = Selection(id: $0) }
      } else {
        map(spaces: spaces, chats: chats, groups: groups, byId: byId)
      }
    }
    .background(Color(.systemBackground))
    .overlay(alignment: .top) { if !list { controls } }
    .overlay {
      if list {
        EmptyView()
      } else if layout.regions.isEmpty && !model.spaces.isEmpty {
        ContentUnavailableView("Nothing here", systemImage: "map", description: Text("No chats in this time window."))
      } else if model.spaces.isEmpty {
        ProgressView()
      }
    }
    .navigationTitle("Map")
    .navigationBarTitleDisplayMode(.inline)
    .navigationSubtitle("\(chats.count) chats · \(spaces.count) Spaces")
    .toolbar {
      if !teams.isEmpty {
        ToolbarItem(placement: .topBarLeading) { modes }.sharedBackgroundVisibility(.hidden)
      }
    }
    .onChange(of: TeamKey(agents: model.agents, spaces: model.spaces, links: model.links), initial: true) { _, _ in
      teams = model.teams
      showTeam(turning: false)
    }
    .task(id: LinksKey(chats: model.agents.map(\.id), ready: model.machines.filter(\.isReady).map(\.id), active: phase == .active)) {
      // when chats come or go they often do in groups
      if !model.links.isEmpty { try? await Task.sleep(for: .seconds(1.2)) }
      if !Task.isCancelled, phase == .active { await model.loadLinks() }
    }
    .onChange(of: model.mapFocus) { _, _ in applyMapFocus() }
    .sheet(item: $selection) { sel in
      ChatCard(agentId: sel.id, height: $cardHeight) {
        selection = nil
        path.append(.chat(sel.id))
      }
      .presentationDetents([.height(cardHeight), .large])
      .presentationBackgroundInteraction(.enabled(upThrough: .height(cardHeight)))
    }
    .task(id: flight?.start) {
      guard let f = flight else { return }
      try? await Task.sleep(for: .seconds(f.time))
      if flight?.start == f.start { flight = nil }
    }
    .task(id: turn?.start) {
      guard turn != nil else { return }
      try? await Task.sleep(for: .seconds(Self.turnTime))
      if !Task.isCancelled { turn = nil }
    }
    .task(id: glide?.start) {
      guard glide != nil else { return }
      try? await Task.sleep(for: .seconds(Self.glideTime))
      glide = nil
    }
    #if DEBUG
      .task {
        // `-RealMapFocus <space id>` and `-RealMapChat <chat id>`: screenshots of a zoomed Space and of a chat's card.
        // `-RealMapAfter <seconds>`: later, so the app preview shows the zoom
        let after = UserDefaults.standard.double(forKey: "RealMapAfter")
        try? await Task.sleep(for: .seconds(after > 0 ? after : 0.6))
        if let sid = UserDefaults.standard.string(forKey: "RealMapFocus") { model.mapFocus = sid }
        if let id = UserDefaults.standard.string(forKey: "RealMapChat") { selection = Selection(id: id) }
        // `-RealMapTeam <chat id>`: that lead's mark tapped; `-RealMapList YES`: Team, of that lead when both are given
        if let id = UserDefaults.standard.string(forKey: "RealMapTeam") { pick(id) }
        if UserDefaults.standard.bool(forKey: "RealMapList") { showList(true) }
      }
    #endif
  }

  private struct TeamKey: Equatable {
    let agents: [Agent]
    let spaces: [Space]
    let links: [TeamLink]
  }

  private struct LinksKey: Equatable {
    let chats, ready: [String]
    let active: Bool
  }

  /// Map or Team, once some chat leads others.
  private var modes: some View {
    Picker("View", selection: Binding(get: { listing }, set: { showList($0) })) {
      Text("Map").tag(false)
      Text("Team").tag(true)
    }
    .pickerStyle(.segmented)
    .fixedSize()
  }

  /// Team opens on the team that shows on the Map, else on that of the chat whose card is open.
  private func showList(_ on: Bool) {
    if on, let t = Team.of(picked ?? selection?.id, in: teams) { lead = t.id }
    selection = nil
    listing = on
  }

  private func map(spaces: [Space], chats: [Agent], groups: [MapLayout.Group], byId: [String: Agent]) -> some View {
    GeometryReader { geo in
      let insets = geo.safeAreaInsets
      let full = CGSize(width: geo.size.width + insets.leading + insets.trailing, height: geo.size.height + insets.top + insets.bottom)
      let visible = CGRect(x: insets.leading, y: insets.top, width: geo.size.width, height: geo.size.height)
      let aspect = max(0.6, min(3, (visible.width - 56) / max(1, visible.height - 120)))
      let key = LayoutKey(groups: groups.map { "\($0.id):\($0.ids.joined(separator: ","))" }, spaces: spaces.map(\.id), aspect: Int(aspect * 100))
      let blinking = !reduceMotion && chats.contains { $0.status == "working" || $0.status == "needs_input" }

      TimelineView(.animation(minimumInterval: 1.0 / 60, paused: flight == nil && glide == nil && turn == nil && !blinking)) { tl in
        let cam = currentCamera(tl.date)
        ZStack(alignment: .topLeading) {
          Canvas { ctx, size in
            draw(&ctx, size: size, cam: cam, byId: byId, spaces: spaces, now: tl.date)
          }
          labels(cam: cam, full: full, byId: byId)
          marks(cam: cam, full: full, byId: byId)
        }
        // zoomed in, the labels are wider than the screen: without a fixed frame the stack grows and centres itself,
        // and the whole Map slides off its camera
        .frame(width: full.width, height: full.height, alignment: .topLeading)
        .clipped()
      }
      .frame(width: full.width, height: full.height)
      .contentShape(.rect)
      // UIKit's pinch and pan, recognized together: one or two fingers move the Map while they zoom it
      .gesture(MapFingerGesture(fingers: fingers, pinch: false))
      .gesture(MapFingerGesture(fingers: fingers, pinch: true))
      .onTapGesture(coordinateSpace: .local) { tap($0, byId: byId) }
      .onAppear(perform: wireFingers)
      .ignoresSafeArea()
      .onChange(of: key, initial: true) { old, _ in
        area = visible
        relayout(spaces: spaces, groups: groups, aspect: aspect, animate: old != key)
      }
      .onChange(of: visible) { _, v in
        // the first layout pass can be smaller than the screen: fit again until the user moves the Map
        area = v
        if !touched { camera = fit(layout.bounds) }
      }
    }
  }

  private struct LayoutKey: Equatable {
    let groups: [String]
    let spaces: [String]
    let aspect: Int
  }

  // MARK: camera

  private struct Flight {
    let from: Camera
    let start: Date
    var time = 0.48
    /// A flick's glide only slows down; a jump to a place speeds up, then slows.
    var glide = false
  }

  private func currentCamera(_ now: Date) -> Camera {
    guard let flight else { return camera }
    let t = min(1, max(0, now.timeIntervalSince(flight.start) / flight.time))
    return Camera.mix(flight.from, camera, flight.glide ? CGFloat(1 - pow(1 - t, 3)) : ease(t))
  }

  private func move(to target: Camera, glide: Bool = false, time: Double = MapScreen.flightTime) {
    if reduceMotion {
      camera = target
    } else {
      flight = Flight(from: currentCamera(.now), start: .now, time: time, glide: glide)
      camera = target
    }
  }

  private func fit(_ rect: CGRect, bottom: CGFloat = 12) -> Camera {
    // top: the controls, and a Space's name above it when the zoom is too small for its header
    let a = area.inset(by: UIEdgeInsets(top: 72, left: 10, bottom: bottom, right: 10))
    guard rect.width > 0, rect.height > 0, a.width > 0, a.height > 0 else { return camera }
    let s = min(a.width / rect.width, a.height / rect.height, Self.readZoom)
    return Camera(scale: s, x: a.midX - rect.midX * s, y: a.midY - rect.midY * s)
  }

  /// Out to the whole Map, no further.
  private var minZoom: CGFloat { fit(layout.bounds).scale }

  /// The camera nearest to `c` that keeps the Map on screen, as a scroll view keeps its content: zoomed out to the
  /// whole Map it is the whole Map; a side smaller than the screen stays inside it, a larger one leaves no gap.
  private func settled(_ c: Camera) -> Camera {
    let whole = fit(layout.bounds)
    let s = min(Self.maxZoom, max(whole.scale, c.scale))
    if s <= whole.scale * 1.001 { return whole }
    var cam = c
    if s != c.scale {
      // back inside the zoom range around the screen's centre
      let mid = CGPoint(x: area.midX, y: area.midY)
      let k = s / c.scale
      cam = Camera(scale: s, x: mid.x - (mid.x - c.x) * k, y: mid.y - (mid.y - c.y) * k)
    }
    let r = cam.screen(layout.bounds)
    let a = viewport
    cam.x += Self.pull(r.minX, r.maxX, a.minX, a.maxX)
    cam.y += Self.pull(r.minY, r.maxY, a.minY, a.maxY)
    return cam
  }

  /// The screen less the controls on top, where the Map has to stay.
  private var viewport: CGRect { area.inset(by: UIEdgeInsets(top: 72, left: 10, bottom: 12, right: 10)) }

  private static func pull(_ lo: CGFloat, _ hi: CGFloat, _ a: CGFloat, _ b: CGFloat) -> CGFloat {
    if hi - lo <= b - a { return lo < a ? a - lo : hi > b ? b - hi : 0 }
    return lo > a ? a - lo : hi < b ? b - hi : 0
  }

  /// Past the edge the Map follows the fingers less and less (UIScrollView's rubber band). Zoom past its limits shows
  /// as is (the fingers are held to half and 1.4 times them) and springs back on release.
  private func banded(_ c: Camera) -> Camera {
    func band(_ d: CGFloat, _ size: CGFloat) -> CGFloat {
      guard d != 0, size > 0 else { return 0 }
      return (1 - 1 / (abs(d) * 0.55 / size + 1)) * size * (d < 0 ? -1 : 1)
    }
    let r = c.screen(layout.bounds)
    let a = viewport
    let dx = Self.pull(r.minX, r.maxX, a.minX, a.maxX)
    let dy = Self.pull(r.minY, r.maxY, a.minY, a.maxY)
    var cam = c
    cam.x += dx + band(-dx, area.width)
    cam.y += dy + band(-dy, area.height)
    return cam
  }

  private func fitAll() {
    clearTeam()
    focus = nil
    move(to: fit(layout.bounds))
  }

  private func zoom(to region: MapLayout.Region) {
    clearTeam()
    focus = region.id
    touched = true
    move(to: fit(region.rect))
  }

  private func applyMapFocus() {
    guard let sid = model.mapFocus, let r = layout.region("S:\(sid)") else { return }
    model.mapFocus = nil
    zoom(to: r)
  }

  private func relayout(spaces: [Space], groups: [MapLayout.Group], aspect: CGFloat, animate: Bool) {
    let next = MapLayout.build(spaces: spaces, groups: groups, aspect: aspect)
    let reshaped = next.regions.map(\.rect) != layout.regions.map(\.rect)
    if animate && !reduceMotion && !layout.chats.isEmpty {
      glide = (layout.chats.mapValues(\.center), .now)
    }
    layout = next
    if let f = focus, layout.region(f) == nil { focus = nil }
    if let p = picked, layout.chats[p] == nil { clearTeam() } else { showTeam(turning: false) }
    if model.mapFocus != nil {
      applyMapFocus()
    } else if reshaped && !touched {
      camera = fit(layout.bounds)
    }
  }

  // MARK: gestures

  private func wireFingers() {
    fingers.on = { touch in
      switch touch {
      case let .move(anchor, k, delta): moveBy(anchor: anchor, k: k, delta: delta)
      case let .end(velocity): release(velocity)
      }
    }
  }

  private func moveBy(anchor: CGPoint, k: CGFloat, delta: CGPoint) {
    var c = held ?? currentCamera(.now)
    flight = nil
    touched = true
    home = nil
    // zoom around the point between the fingers, then follow them
    let s = min(Self.maxZoom * 1.4, max(minZoom * 0.5, c.scale * k))
    let f = s / c.scale
    c = Camera(scale: s, x: anchor.x - (anchor.x - c.x) * f + delta.x, y: anchor.y - (anchor.y - c.y) * f + delta.y)
    held = c
    camera = banded(c)
  }

  /// Fingers up: a flick glides on and slows down; then the Map settles back on screen.
  private func release(_ velocity: CGPoint) {
    guard var c = held else { return }
    held = nil
    let fling = hypot(velocity.x, velocity.y) > 200 && !reduceMotion
    if fling {
      // how far UIScrollView's normal deceleration carries it
      c.x += velocity.x * 0.33
      c.y += velocity.y * 0.33
    }
    let target = settled(c)
    let d = hypot(target.x - camera.x, target.y - camera.y)
    guard d > 0.5 || abs(target.scale - camera.scale) > 0.001 else { return }
    move(to: target, glide: true, time: fling ? 0.7 : 0.35)
    if target.scale <= minZoom * 1.001 { focus = nil }
  }

  /// A lead's mark shows its team, again hides it; a chat opens its card. With a team on, any other place hides it;
  /// else a project or General zooms to it, a Space's margin to the Space, and the background closes the card.
  private func tap(_ p: CGPoint, byId: [String: Agent]) {
    let cam = currentCamera(.now)
    let w = cam.world(p)
    let slack = 6 / cam.scale
    let signs = signs(cam: cam, byId: byId)
    // the nearest mark within `reach` points of the finger
    func sign(_ reach: CGFloat) -> Sign? {
      signs.filter { $0.rect.insetBy(dx: -reach, dy: -reach).contains(p) }
        .min { hypot($0.rect.midX - p.x, $0.rect.midY - p.y) < hypot($1.rect.midX - p.x, $1.rect.midY - p.y) }
    }
    if let s = sign(4) { return pick(s.team.id) }
    if let hit = layout.chats.values.first(where: { c in
      c.chip
        ? CGRect(x: c.center.x - MapLayout.chipW / 2, y: c.center.y - MapLayout.chipH / 2, width: MapLayout.chipW, height: MapLayout.chipH)
          .insetBy(dx: -slack, dy: -slack).contains(w)
        : hypot(c.center.x - w.x, c.center.y - w.y) <= max(12 / cam.scale, 9)
    }), byId[hit.id] != nil {
      selection = Selection(id: hit.id)
      return
    }
    if let s = sign(10) { return pick(s.team.id) }
    if picked != nil { return pick(nil) }
    if let block = layout.regions.first(where: { $0.kind != .space && $0.rect.contains(w) }) {
      zoom(to: block)
    } else if let space = layout.regions.first(where: { $0.kind == .space && $0.rect.contains(w) }) {
      zoom(to: space)
    } else {
      selection = nil
    }
  }

  // MARK: teams

  /// A lead's mark on its chip, in screen space: a sign and the number of its helpers.
  private struct Sign: Identifiable {
    let team: Team
    let rect: CGRect
    let scale: CGFloat
    var id: String { team.id }
  }

  /// The marks of the leads whose chats have their name on the Map (an older one is a dot, without room for it). Zoomed
  /// out they shrink less than the Map does, so they can still be read and tapped.
  private func signs(cam: Camera, byId: [String: Agent]) -> [Sign] {
    teams.compactMap { t in
      guard let c = layout.chats[t.id], c.chip, let a = byId[t.id] else { return nil }
      let k = max(cam.scale, 0.8)
      let size = CGSize(width: (23 + 6.2 * CGFloat("\(t.helpers.count)".count)) * k, height: 15 * k)
      let p = cam.screen(CGPoint(x: c.center.x + MapLayout.chipW / 2 - (houses(a) ? 20 : 5), y: c.center.y))
      return Sign(team: t, rect: CGRect(x: p.x - size.width, y: p.y - size.height / 2, width: size.width, height: size.height), scale: k)
    }
  }

  /// Runs in the Space root though it is about a project: its chip has a house.
  private func houses(_ a: Agent) -> Bool { a.runsIn == "root" && a.projectId != nil }

  /// The team of a tapped mark; the same mark again, or nil: the whole Map, back where it was.
  private func pick(_ id: String?) {
    let id = id == picked ? nil : id
    guard id != picked else { return }
    picked = id
    if let id, let t = teams.first(where: { $0.id == id }) {
      bring(t)
    } else if let h = home {
      home = nil
      focus = h.focus
      move(to: h.camera)
    }
    showTeam(turning: true)
  }

  private func clearTeam() {
    home = nil
    guard picked != nil else { return }
    picked = nil
    showTeam(turning: true)
  }

  /// A team partly off screen comes into view, without zooming in; the chats keep their places.
  private func bring(_ team: Team) {
    let half = CGSize(width: MapLayout.chipW / 2, height: MapLayout.chipH / 2)
    let box = team.ids.compactMap { layout.chats[$0] }.reduce(CGRect.null) { r, c in
      r.union(CGRect(x: c.center.x, y: c.center.y, width: 0, height: 0).insetBy(dx: c.chip ? -half.width : -10, dy: c.chip ? -half.height : -10))
    }
    guard !box.isNull, !viewport.contains(camera.screen(box)) else { return }
    // room for the names over the blocks and the lines beside them
    var to = fit(CGRect(x: box.minX - 24, y: box.minY - 40, width: box.width + 48, height: box.height + 60))
    if to.scale > camera.scale {
      let mid = CGPoint(x: box.midX, y: box.midY)
      to = Camera(scale: camera.scale, x: viewport.midX - mid.x * camera.scale, y: viewport.midY - mid.y * camera.scale)
    }
    if home == nil { home = (camera, focus) }
    focus = nil
    touched = true
    move(to: settled(to))
  }

  /// Draws the picked team anew: its helpers, the layout or the pick changed. `turning`: over the one before.
  private func showTeam(turning: Bool) {
    let before = shown
    if let t = teams.first(where: { $0.id == picked }), layout.chats[t.id] != nil {
      shown = Shown(lead: t.id, ids: t.ids, regions: Set(t.ids.compactMap { layout.chats[$0]?.regionId }), lines: lines(t))
    } else {
      (picked, shown) = (nil, nil)
    }
    if turning, !reduceMotion, before?.lead != shown?.lead { turn = (before, .now) }
  }

  /// The lines from a lead to its helpers, in the gaps of the layout, clear of the names at the zoom of the whole Map
  /// (where they cover the most).
  private func lines(_ team: Team) -> Path {
    let s = max(0.1, minZoom)
    var slots: [String: [MapLanes.Slot]] = [:]
    for c in layout.chats.values { slots[c.regionId, default: []].append(.init(id: c.id, center: c.center, chip: c.chip)) }
    let spaces = layout.regions.filter { $0.kind == .space }.map { r in
      let over = MapLayout.spaceHead * s >= 30 ? 0 : min(25 / s, 52)
      return (rect: r.rect, name: CGRect(x: r.rect.minX, y: r.rect.minY - over, width: r.rect.width, height: over + MapLayout.spaceHead - 9))
    }
    let blocks = layout.regions.filter { $0.kind != .space }.map { r in
      let inside = MapLayout.head * s >= 19
      let width = min(r.rect.width - 3, (CGFloat(r.title.count) * (inside ? 7.4 : 5.8) + (inside ? 52 : 16)) / s)
      let over = inside ? 2 : min(8 / s, 20)
      let name = CGRect(x: r.rect.minX + 3, y: r.rect.minY - over, width: width, height: over + MapLayout.head - 3)
      return MapLanes.Block(rect: r.rect, name: name, slots: (slots[r.id] ?? []).sorted { $0.id < $1.id })
    }
    let lanes = MapLanes(spaces: spaces, blocks: blocks, chip: CGSize(width: MapLayout.chipW, height: MapLayout.chipH))
    var path = Path()
    for pts in lanes.routes(from: team.id, to: team.helpers.map(\.id)).values where pts.count > 1 {
      path.move(to: pts[0])
      for i in pts.indices.dropFirst().dropLast() {
        let r = min(7, hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y) / 2, hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y) / 2)
        path.addArc(tangent1End: pts[i], tangent2End: pts[i + 1], radius: r)
      }
      path.addLine(to: pts[pts.count - 1])
    }
    return path
  }

  /// How far the team that shows now has come over the one before.
  private func turned(_ now: Date) -> Double { turn.map { Double(ease(now.timeIntervalSince($0.start) / Self.turnTime)) } ?? 1 }

  /// Whether a chat steps back: it is not in the team that shows, or without one outside the zoomed-in region.
  private func stepsBack(_ c: MapLayout.Chat, spaceId: String?, team: Shown?) -> Bool {
    team.map { !$0.ids.contains(c.id) } ?? chatFaded(c, spaceId: spaceId)
  }

  private func draw(lines team: Shown, _ ctx: inout GraphicsContext, cam: Camera, opacity: Double) {
    let path = team.lines.applying(CGAffineTransform(a: cam.scale, b: 0, c: 0, d: cam.scale, tx: cam.x, ty: cam.y))
    let w = min(2, max(1.2, 1.4 * cam.scale))
    let round = { (w: CGFloat) in StrokeStyle(lineWidth: w, lineCap: .round, lineJoin: .round) }
    ctx.stroke(path, with: .color(Color(.systemBackground).opacity(opacity)), style: round(w + 2.6))
    ctx.stroke(path, with: .color(Color(.secondaryLabel).opacity(opacity)), style: round(w))
  }

  /// The mark: one point that parts in two (web HubSign), and the number of helpers; filled while its team shows.
  private func draw(_ sign: Sign, _ ctx: inout GraphicsContext, on: Bool, opacity: Double) {
    let (r, k) = (sign.rect, sign.scale)
    let back = Color(.systemBackground)
    let ink = on ? back : Color.primary
    let pill = Path(roundedRect: r, cornerRadius: r.height / 2)
    ctx.fill(pill, with: .color(back.opacity(opacity)))
    ctx.fill(pill, with: .color(Color.primary.opacity((on ? 1 : 0.16) * opacity)))
    let at = { (x: CGFloat, y: CGFloat) in CGPoint(x: r.minX + x * k, y: r.minY + y * k) }
    var fork = Path()
    fork.move(to: at(6.4, 7.5))
    fork.addLine(to: at(9.6, 7.5))
    fork.move(to: at(13.4, 4.2))
    fork.addLine(to: at(11.4, 4.2))
    fork.addQuadCurve(to: at(9.6, 6), control: at(9.6, 4.2))
    fork.addLine(to: at(9.6, 9))
    fork.addQuadCurve(to: at(11.4, 10.8), control: at(9.6, 10.8))
    fork.addLine(to: at(13.4, 10.8))
    ctx.stroke(fork, with: .color(ink.opacity(opacity)), lineWidth: 1.1 * k)
    for (x, y, d) in [(6, 7.5, 1.7), (13.8, 4.2, 1.3), (13.8, 10.8, 1.3)] as [(CGFloat, CGFloat, CGFloat)] {
      let c = at(x, y)
      ctx.fill(Path(ellipseIn: CGRect(x: c.x - d * k, y: c.y - d * k, width: 2 * d * k, height: 2 * d * k)), with: .color(ink.opacity(opacity)))
    }
    ctx.draw(
      Text("\(sign.team.helpers.count)").font(.system(size: 10 * k, weight: .semibold)).foregroundStyle(ink.opacity(opacity)),
      at: at(18, 7.5), anchor: .leading)
  }

  /// The marks for VoiceOver: the Map itself is one drawing.
  private func marks(cam: Camera, full: CGSize, byId: [String: Agent]) -> some View {
    let screen = CGRect(origin: .zero, size: full)
    return ForEach(signs(cam: cam, byId: byId).filter { $0.rect.intersects(screen) }) { s in
      let on = picked == s.id
      Color.clear
        .frame(width: s.rect.width, height: s.rect.height)
        .accessibilityElement()
        .accessibilityLabel("\(s.team.lead.title) leads \(s.team.helpers.count) \(s.team.helpers.count == 1 ? "chat" : "chats")")
        .accessibilityValue(s.team.summary)
        .accessibilityHint(on ? "Shows every chat again." : "Shows its team on the Map.")
        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
        .accessibilityAction { pick(s.id) }
        .accessibilityIdentifier("lead-\(s.id)")
        .offset(x: s.rect.minX, y: s.rect.minY)
    }
    .allowsHitTesting(false)
  }

  // MARK: drawing

  /// Whether a region or chat is outside the zoomed-in region.
  private func faded(regionId: String, spaceId: String) -> Bool {
    guard let focus, shown?.regions.contains(regionId) != true else { return false }
    if focus.hasPrefix("S:") { return focus != "S:\(spaceId)" }
    return regionId != focus && regionId != "S:\(spaceId)"
  }

  private func chatFaded(_ c: MapLayout.Chat, spaceId: String?) -> Bool {
    guard let focus else { return false }
    if focus.hasPrefix("S:") { return focus != "S:\(spaceId ?? "")" }
    return c.regionId != focus
  }

  private func draw(
    _ ctx: inout GraphicsContext, size: CGSize, cam: Camera, byId: [String: Agent], spaces: [Space], now: Date
  ) {
    let dark = scheme == .dark
    let colors = MapColors(dark: dark)
    let s = cam.scale
    let screen = CGRect(origin: .zero, size: size)
    let ink = Color.primary

    // the dot grid, fixed to the screen
    let step: CGFloat = 22
    let grid = ink.opacity(0.07)
    var gy = step / 2
    while gy < size.height {
      var gx = step / 2
      while gx < size.width {
        ctx.fill(Path(CGRect(x: gx, y: gy, width: 1.2, height: 1.2)), with: .color(grid))
        gx += step
      }
      gy += step
    }

    // regions: Spaces under their blocks
    for r in layout.regions {
      let rect = cam.screen(r.rect)
      guard rect.intersects(screen) else { continue }
      let accent = model.accent(r.spaceId)
      let fade = faded(regionId: r.id, spaceId: r.spaceId) ? 0.35 : 1
      let (radius, fill, border): (CGFloat, Double, Double) =
        switch r.kind {
        case .space: (18, dark ? 0.045 : 0.06, dark ? 0.26 : 0.34)
        case .project: (10, dark ? 0.085 : 0.1, dark ? 0.18 : 0.24)
        case .general: (10, dark ? 0.025 : 0.035, dark ? 0.38 : 0.45)
        }
      let path = Path(roundedRect: rect, cornerRadius: radius * s, style: .continuous)
      ctx.fill(path, with: .color(accent.opacity(fill * fade)))
      ctx.stroke(
        path, with: .color(accent.opacity(border * fade)),
        style: StrokeStyle(lineWidth: 1, dash: r.kind == .general ? [4, 3] : []))
    }
    // the Space root's anchor in each General header
    for (sid, hub) in layout.hubs {
      let c = cam.screen(hub)
      let fade = focus != nil && focus != "S:\(sid)" && !(focus ?? "").hasPrefix("G:\(sid)") ? 0.35 : 1
      ctx.fill(
        Path(roundedRect: CGRect(x: c.x - 5 * s, y: c.y - 5 * s, width: 10 * s, height: 10 * s), cornerRadius: 3 * s),
        with: .color(model.accent(sid).opacity(0.9 * fade)))
    }

    let glideT = glide.map { ease(now.timeIntervalSince($0.start) / Self.glideTime) } ?? 1
    // the picked team's lines, under the chats; they come back once the chats have moved
    let turnT = turned(now)
    if let from = turn?.from, turnT < 1 { draw(lines: from, &ctx, cam: cam, opacity: 1 - turnT) }
    if let shown { draw(lines: shown, &ctx, cam: cam, opacity: turnT * (glide == nil ? 1 : Double(glideT * glideT))) }
    let signs = Dictionary(signs(cam: cam, byId: byId).map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })

    // chats
    for c in layout.chats.values {
      guard let a = byId[c.id] else { continue }
      var center = c.center
      if let from = glide?.from[c.id], glideT < 1 {
        center = CGPoint(x: from.x + (c.center.x - from.x) * glideT, y: from.y + (c.center.y - from.y) * glideT)
      }
      let p = cam.screen(center)
      let half = c.chip ? CGSize(width: MapLayout.chipW / 2 * s, height: MapLayout.chipH / 2 * s) : CGSize(width: 10 * s, height: 10 * s)
      guard screen.insetBy(dx: -half.width, dy: -half.height).contains(p) else { continue }
      let state = mapState(a)
      let color = colors.of(state)
      let level = { (team: Shown?) in stepsBack(c, spaceId: a.spaceId, team: team) ? 0.22 : 1.0 }
      var opacity = level(shown)
      if let turn, turnT < 1 { opacity = level(turn.from) + (opacity - level(turn.from)) * turnT }
      let sign = signs[c.id]
      if glide != nil, glide?.from[c.id] == nil { opacity *= Double(glideT) }
      let pulse = blink(state, now: now)
      let selected = selection?.id == c.id

      if c.chip {
        let rect = CGRect(x: p.x - half.width, y: p.y - half.height, width: half.width * 2, height: half.height * 2)
        let chip = Path(roundedRect: rect, cornerRadius: 6 * s, style: .continuous)
        let (fill, border): (Color, Color) =
          switch state {
          case "needs_input": (color.opacity(dark ? 0.1 : 0.12), color.opacity(0.75))
          case "working", "failed": (ink.opacity(dark ? 0.06 : 0.055), color.opacity(0.5))
          default: (ink.opacity(dark ? 0.06 : 0.055), ink.opacity(dark ? 0.1 : 0.13))
          }
        ctx.fill(chip, with: .color(fill.opacity(opacity)))
        ctx.stroke(chip, with: .color(border.opacity(opacity)), lineWidth: 1)
        if selected {
          ctx.stroke(
            Path(roundedRect: rect.insetBy(dx: -2.5, dy: -2.5), cornerRadius: 6 * s + 2.5, style: .continuous),
            with: .color(ink.opacity(0.85)), lineWidth: 2)
        }
        dot(&ctx, at: CGPoint(x: rect.minX + 11 * s, y: p.y), size: 8 * s, state: state, colors: colors, opacity: opacity, pulse: pulse)
        if s >= 0.5 {
          let left = rect.minX + 22 * s
          // a lead's name ends before its mark, which stands in place of the age
          let fits = sign.map { min(16, max(1, Int(($0.rect.minX - left - 3 * s) / (6.4 * s)))) } ?? 16
          let name = a.title.count > fits ? a.title.prefix(fits - 1) + "…" : a.title
          ctx.draw(
            Text(name).font(.system(size: 11 * s, weight: .medium)).foregroundStyle(ink.opacity((state == "off" ? 0.75 : 1) * opacity)),
            at: CGPoint(x: left, y: p.y), anchor: .leading)
          let root = houses(a)
          if sign == nil {
            ctx.draw(
              Text(mapAge(a.lastActive, now: now)).font(.system(size: 10 * s)).monospacedDigit().foregroundStyle(.secondary.opacity(opacity)),
              at: CGPoint(x: rect.maxX - (root ? 21 : 8) * s, y: p.y), anchor: .trailing)
          }
          if root {
            ctx.draw(
              Text(Image(systemName: "house")).font(.system(size: 8 * s)).foregroundStyle(.secondary.opacity(opacity)),
              at: CGPoint(x: rect.maxX - 10 * s, y: p.y))
          }
        }
        if let sign { draw(sign, &ctx, on: picked == c.id, opacity: opacity) }
      } else {
        let size: CGFloat = 9 * s
        let fade = state == "off" ? recency(a, now: now) : 1
        if selected {
          ctx.stroke(
            Path(ellipseIn: CGRect(x: p.x - size / 2 - 4, y: p.y - size / 2 - 4, width: size + 8, height: size + 8)),
            with: .color(ink.opacity(0.85)), lineWidth: 2)
        }
        dot(&ctx, at: p, size: size, state: state, colors: colors, opacity: opacity * fade, pulse: pulse)
        if s >= 1.8 {
          let name = a.title.count > 18 ? a.title.prefix(17) + "…" : a.title
          ctx.draw(
            Text(name).font(.system(size: 5.5 * s)).foregroundStyle(.secondary.opacity(opacity)),
            at: CGPoint(x: p.x, y: p.y + size / 2 + 2 * s), anchor: .top)
        }
      }
    }
  }

  /// A status dot with its halo; "off" is a hollow ring.
  private func dot(
    _ ctx: inout GraphicsContext, at p: CGPoint, size: CGFloat, state: String, colors: MapColors, opacity: Double, pulse: Double
  ) {
    let color = colors.of(state)
    let rect = CGRect(x: p.x - size / 2, y: p.y - size / 2, width: size, height: size)
    if state == "off" {
      ctx.stroke(Path(ellipseIn: rect.insetBy(dx: 0.65, dy: 0.65)), with: .color(color.opacity(opacity)), lineWidth: size >= 10 ? 1.6 : 1.3)
      return
    }
    let halo = colors.halo(state)
    if halo > 0 {
      let h = max(2, size * 0.32)
      ctx.fill(Path(ellipseIn: rect.insetBy(dx: -h, dy: -h)), with: .color(color.opacity(halo * opacity * (0.15 + 0.85 * pulse))))
    }
    ctx.fill(Path(ellipseIn: rect), with: .color(color.opacity(opacity * (0.22 + 0.78 * pulse))))
    if state == "elsewhere" {
      ctx.stroke(Path(ellipseIn: rect.insetBy(dx: -1.8, dy: -1.8)), with: .color(color.opacity(0.8 * opacity)), lineWidth: 1.2)
    }
  }

  /// 1 = bright, 0 = the dim half of a blink: working every 1.2 s, needs input every 0.8 s.
  private func blink(_ state: String, now: Date) -> Double {
    guard !reduceMotion else { return 1 }
    let period = state == "working" ? 1.2 : state == "needs_input" ? 0.8 : 0
    guard period > 0 else { return 1 }
    let phase = now.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: period) / period
    return 0.5 + 0.5 * cos(2 * .pi * phase)
  }

  /// Older chats that are not running fade with age.
  private func recency(_ a: Agent, now: Date) -> Double {
    let age = now.timeIntervalSince1970 - (a.lastActive ?? 0) / 1000
    let day = 86400.0
    return age < day ? 1 : age < 3 * day ? 0.9 : age < 7 * day ? 0.8 : age < 14 * day ? 0.7 : age < 30 * day ? 0.6 : 0.5
  }

  // MARK: labels

  /// Space and block names, in screen space: inside the header when there is room, otherwise just above the region.
  @ViewBuilder
  private func labels(cam: Camera, full: CGSize, byId: [String: Agent]) -> some View {
    let screen = CGRect(origin: .zero, size: full)
    ForEach(layout.regions) { r in
      let rect = cam.screen(r.rect)
      if rect.intersects(screen) {
        let fade = faded(regionId: r.id, spaceId: r.spaceId) ? 0.35 : 1
        Group {
          if r.kind == .space {
            spaceLabel(r, rect: rect, scale: cam.scale, byId: byId)
          } else {
            blockLabel(r, rect: rect, scale: cam.scale)
          }
        }
        .opacity(fade)
      }
    }
    .allowsHitTesting(false)
  }

  @ViewBuilder
  private func spaceLabel(_ r: MapLayout.Region, rect: CGRect, scale s: CGFloat, byId: [String: Agent]) -> some View {
    if rect.width >= 60 {
      let inside = MapLayout.spaceHead * s >= 30
      let needs = byId.values.filter { $0.spaceId == r.spaceId && $0.status == "needs_input" }.count
      HStack(spacing: 6) {
        RoundedRectangle(cornerRadius: 3).fill(model.accent(r.spaceId)).frame(width: 9, height: 9)
        Text(r.title).font(rect.width < 360 ? .footnote.weight(.semibold) : .subheadline.weight(.semibold))
        if rect.width >= 200 {
          Text("\(r.count)").font(.caption).foregroundStyle(.secondary)
        }
        if needs > 0 {
          Text("\(needs)")
            .font(.system(size: 10, weight: .bold))
            .foregroundStyle(Color(hex: 0x1F1F1F))
            .padding(.horizontal, 5)
            .frame(height: 15)
            .background(MapColors(dark: scheme == .dark).of("needs_input"), in: .capsule)
        }
      }
      .lineLimit(1)
      .frame(width: max(0, rect.width - 28), height: inside ? MapLayout.spaceHead * s : 22, alignment: .leading)
      .offset(x: rect.minX + 14, y: inside ? rect.minY : rect.minY - 25)
    }
  }

  @ViewBuilder
  private func blockLabel(_ r: MapLayout.Region, rect: CGRect, scale s: CGFloat) -> some View {
    let accent = model.accent(r.spaceId)
    let general = r.kind == .general
    if MapLayout.head * s >= 19 && rect.width >= 58 && rect.height >= 28 {
      HStack(spacing: 5) {
        if !general {
          RoundedRectangle(cornerRadius: 2).fill(accent).frame(width: 7, height: 7)
        }
        Text(r.title).font(.system(size: 12, weight: .semibold))
        Text("\(r.count)").font(.system(size: 11)).foregroundStyle(.secondary)
      }
      .lineLimit(1)
      .frame(width: max(0, rect.width - (general ? 34 : 18) * min(s, 1.4)), height: MapLayout.head * s, alignment: .leading)
      .offset(x: rect.minX + (general ? 26 * s : 10 * s), y: rect.minY)
    } else if rect.width >= 30 {
      Text(r.title)
        .font(.system(size: 9, weight: .semibold))
        .foregroundStyle(accent)
        .lineLimit(1)
        .padding(.horizontal, 4)
        .frame(height: 13)
        .background(Color(.systemBackground).opacity(0.9), in: .capsule)
        .frame(maxWidth: rect.width - 8, alignment: .leading)
        .offset(x: rect.minX + 6, y: rect.minY - 7)
    }
  }

  // MARK: controls

  /// All › Space › Project, and the time window.
  private var controls: some View {
    HStack(spacing: 8) {
      HStack(spacing: 6) {
        Button {
          touched = true
          fitAll()
        } label: {
          Label("All", systemImage: "square.grid.2x2").labelStyle(.titleAndIcon)
        }
        if let focus, let r = layout.region(focus) {
          let space = layout.region("S:\(r.spaceId)")
          if let space {
            Image(systemName: "chevron.right").font(.caption2.weight(.bold)).foregroundStyle(.tertiary)
            Button(space.title) { zoom(to: space) }
              .foregroundStyle(r.kind == .space ? .primary : .secondary)
          }
          if r.kind != .space {
            Image(systemName: "chevron.right").font(.caption2.weight(.bold)).foregroundStyle(.tertiary)
            Text(r.title)
          }
        }
      }
      .font(.subheadline.weight(.medium))
      .lineLimit(1)
      .buttonStyle(.plain)
      .padding(.horizontal, 14)
      .padding(.vertical, 9)
      // the whole capsule takes the tap (the text alone is 18 points tall, and a miss went to the Map under it):
      // off the Space's name it is All
      .contentShape(.capsule)
      .onTapGesture {
        touched = true
        fitAll()
      }
      .glassEffect(.regular.interactive(), in: .capsule)

      Spacer(minLength: 0)

      Menu {
        Picker("Show", selection: $range) {
          ForEach(MapRange.allCases) { Text($0.title).tag($0) }
        }
      } label: {
        HStack(spacing: 5) {
          Image(systemName: "clock")
          Text(range.title)
        }
        .font(.subheadline.weight(.medium))
        .padding(.horizontal, 14)
        .padding(.vertical, 9)
        .contentShape(.capsule)
        .glassEffect(.regular.interactive(), in: .capsule)
      }
      .buttonStyle(.plain)
    }
    .padding(.horizontal, 12)
    .padding(.top, 6)
  }
}

/// A chat's card on the Map: what it is doing, where it lives, its last exchange; Open and Pin.
private struct ChatCard: View {
  @Environment(AppModel.self) private var model
  let agentId: String
  @Binding var height: CGFloat
  let open: () -> Void

  var body: some View {
    if let a = model.agent(agentId) {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
              StatusDot(status: a.dot, size: 10)
              Text(a.title).font(.title3.weight(.semibold)).lineLimit(1)
            }
            TimelineView(.everyMinute) { ctx in
              let ago = Theme.ago(a.lastActiveDate, now: ctx.date)
              Text("\(Theme.label(a.status)) · \(ago == "now" ? "just now" : "\(ago) ago")")
                .font(.subheadline)
                .foregroundStyle(.secondary)
            }
            if let space = model.space(a.spaceId) {
              HStack(spacing: 6) {
                Circle().fill(model.accent(space.id)).frame(width: 7, height: 7)
                Text("\(space.title) · \(model.projectTitle(space, a.projectId))")
              }
              .font(.subheadline)
              .foregroundStyle(.secondary)
            }
          }
          if let p = a.lastPrompt, !p.isEmpty { excerpt("Last prompt", p) }
          if let r = a.lastReply, !r.isEmpty { excerpt("Last reply", r) }
          HStack(spacing: 10) {
            Button(action: open) {
              Label("Open", systemImage: "bubble.left.and.text.bubble.right").frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            Button {
              Task { await model.patch(a.id, ["pinned": a.pinned != true]) }
            } label: {
              Label(a.pinned == true ? "Unpin" : "Pin", systemImage: a.pinned == true ? "pin.slash" : "pin")
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
          }
          .buttonBorderShape(.capsule)
          .controlSize(.large)
        }
        .padding(.horizontal, 24)
        .padding(.top, 28)
        .padding(.bottom, 16)
        .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { height = $0 }
      }
    } else {
      ContentUnavailableView("Chat not found", systemImage: "bubble.left")
    }
  }

  private func excerpt(_ title: String, _ text: String) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(title).font(.caption.weight(.semibold)).foregroundStyle(.secondary).textCase(.uppercase)
      MarkdownText(text: text).font(.callout)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

#if DEBUG
  extension AppTab {
    /// `-RealTab map|journal|search`: start on that tab (screenshots).
    static var launch: AppTab? {
      switch UserDefaults.standard.string(forKey: "RealTab") {
      case "map": .map
      case "journal": .journal
      case "search": .search
      default: nil
      }
    }
  }
#endif

/// The Map's fingers, through UIKit: pinch and pan at once, a pan following one or two fingers. SwiftUI's
/// MagnifyGesture has no centre that moves, and its drag loses track when a second finger lands.
@MainActor
final class MapFingers {
  enum Touch {
    /// Zoom by `k` around `anchor`, then move by `delta` (screen points)
    case move(anchor: CGPoint, k: CGFloat, delta: CGPoint)
    case end(velocity: CGPoint)
  }

  var on: (Touch) -> Void = { _ in }
  weak var pan: UIPanGestureRecognizer?
  weak var pinch: UIPinchGestureRecognizer?
  private var last: CGPoint?
  private var fingers = 0

  private func active(_ g: UIGestureRecognizer?) -> Bool { g?.state == .began || g?.state == .changed }

  /// `centre`: between the fingers, in the Map's space.
  func changed(_ g: UIGestureRecognizer, centre: CGPoint, velocity: CGPoint) {
    guard active(pan) || active(pinch) else {
      if last != nil {
        last = nil
        fingers = 0
        // both done: a flick's speed carries on
        on(.end(velocity: g is UIPanGestureRecognizer ? velocity : .zero))
      }
      return
    }
    guard active(g) else { return }
    let n = g.numberOfTouches
    let k = (g as? UIPinchGestureRecognizer)?.scale ?? 1
    (g as? UIPinchGestureRecognizer)?.scale = 1
    // a finger landing or lifting moves the centre: start again from there, no jump
    guard let last, n == fingers else {
      self.last = centre
      fingers = n
      return
    }
    self.last = centre
    on(.move(anchor: centre, k: k, delta: CGPoint(x: centre.x - last.x, y: centre.y - last.y)))
  }
}

private struct MapFingerGesture: UIGestureRecognizerRepresentable {
  let fingers: MapFingers
  let pinch: Bool

  func makeUIGestureRecognizer(context: Context) -> UIGestureRecognizer {
    if pinch {
      let g = UIPinchGestureRecognizer()
      fingers.pinch = g
      g.delegate = context.coordinator
      return g
    }
    let g = UIPanGestureRecognizer()
    g.maximumNumberOfTouches = 2
    fingers.pan = g
    g.delegate = context.coordinator
    return g
  }

  func handleUIGestureRecognizerAction(_ g: UIGestureRecognizer, context: Context) {
    fingers.changed(g, centre: context.converter.localLocation, velocity: context.converter.localVelocity ?? .zero)
  }

  func makeCoordinator(converter: CoordinateSpaceConverter) -> Together { Together() }

  final class Together: NSObject, UIGestureRecognizerDelegate {
    func gestureRecognizer(_ a: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith b: UIGestureRecognizer) -> Bool {
      (a is UIPanGestureRecognizer || a is UIPinchGestureRecognizer) && (b is UIPanGestureRecognizer || b is UIPinchGestureRecognizer)
    }
  }
}
