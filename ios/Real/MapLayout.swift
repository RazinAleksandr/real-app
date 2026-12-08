import CoreGraphics
import Foundation
import RealKit

/// The Map's layout, ported from web/src/components/map/layout.js: deterministic, no physics.
///   Block (a project, or General) = header, then the newest chats as label chips (name + age) in reading order, then
///                                   the older chats as a compact grid of dots.
///   Space region                  = skyline-packed blocks: General first, then projects; gaps are filled so blocks
///                                   line up as tiles.
///   Spaces                        = skyline-packed in their order, arranged to fit the map's shape.
/// Positions are world coordinates; rects are top-left based. A block's size depends only on how many chats it holds,
/// so a chat that becomes active just moves to the front of its block.
enum MapLayout {
  static let chipW: CGFloat = 168
  static let chipH: CGFloat = 22
  static let dotW: CGFloat = 26
  static let dotH: CGFloat = 24
  static let head: CGFloat = 28
  static let spaceHead: CGFloat = 40
  private static let chipGX: CGFloat = 8
  private static let chipGY: CGFloat = 6
  private static let padX: CGFloat = 10
  private static let padB: CGFloat = 10
  private static let sep: CGFloat = 10
  private static let spacePad: CGFloat = 14
  private static let gap: CGFloat = 12
  private static let spaceGap: CGFloat = 60

  enum Kind { case space, project, general }

  /// A project or General with its chats, newest first.
  struct Group {
    let id: String
    let general: Bool
    let spaceId: String
    let projectId: String?
    let title: String
    let ids: [String]
  }

  struct Region: Identifiable {
    let id: String
    let kind: Kind
    let spaceId: String
    let projectId: String?
    let title: String
    let rect: CGRect
    /// chats in it (for a Space: all of its chats)
    let count: Int
  }

  struct Chat {
    let id: String
    let center: CGPoint
    let chip: Bool
    let regionId: String
  }

  struct Model {
    var regions: [Region] = []
    var chats: [String: Chat] = [:]
    /// The Space root's anchor in each General header.
    var hubs: [String: CGPoint] = [:]
    var bounds: CGRect = .zero

    func region(_ id: String?) -> Region? { id.flatMap { rid in regions.first { $0.id == rid } } }
  }

  // MARK: blocks

  private struct Slot {
    var x: CGFloat
    var y: CGFloat
    let chip: Bool
  }

  private struct Block {
    var x: CGFloat = 0
    var y: CGFloat = 0
    var w: CGFloat
    var h: CGFloat
    var slots: [Slot]
    let hub: CGPoint?
    let group: Group
  }

  private static func titleWidth(_ t: String) -> CGFloat { min(250, 44 + CGFloat(t.count) * 6.8) }
  private static func colsW(_ c: Int) -> CGFloat { CGFloat(c) * chipW + CGFloat(c - 1) * chipGX }

  /// One block: its chats, the first `recent` of them as chips in up to `maxCols` columns, the rest as dots.
  private static func block(_ g: Group, maxCols: Int) -> Block {
    let n = g.ids.count
    let r = min(n, g.general ? 4 : 6)
    let m = n - r
    let cols = max(1, min(max(r, 1), maxCols, 3))
    let chipRows = Int(ceil(Double(r) / Double(cols)))
    let chipsW = colsW(cols)
    let dotCols = max(1, Int(floor((chipsW + 0.5) / dotW)))
    let dotRows = m > 0 ? Int(ceil(Double(m) / Double(dotCols))) : 0
    let w = chipsW + 2 * padX
    let chipsH = chipRows > 0 ? CGFloat(chipRows) * chipH + CGFloat(chipRows - 1) * chipGY : 0
    let dotsTop = head + chipsH + (chipRows > 0 ? sep : 0)
    let h = (m > 0 ? dotsTop + CGFloat(dotRows) * dotH - 2 : head + chipsH) + padB
    var slots: [Slot] = []
    let cx0 = (w - chipsW) / 2
    for i in 0..<r {
      let row = CGFloat(i / cols)
      let col = CGFloat(i % cols)
      slots.append(Slot(x: cx0 + col * (chipW + chipGX) + chipW / 2, y: head + row * (chipH + chipGY) + chipH / 2, chip: true))
    }
    let dx0 = min(cx0, (w - CGFloat(dotCols) * dotW) / 2)
    for i in 0..<m {
      let row = CGFloat(i / dotCols)
      let col = CGFloat(i % dotCols)
      slots.append(Slot(x: dx0 + col * dotW + dotW / 2, y: dotsTop + row * dotH + dotH / 2 - 3, chip: false))
    }
    return Block(
      w: w, h: max(h, head + padB + 8), slots: slots, hub: g.general ? CGPoint(x: padX + 6, y: head / 2) : nil, group: g)
  }

  // MARK: packing

  private struct Seg {
    var x: CGFloat
    var w: CGFloat
    var y: CGFloat
  }

  /// Skyline bottom-left packing inside `width`: the origin of each size, and the bounding size.
  private static func skyline(_ sizes: [CGSize], width targetW: CGFloat, gap: CGFloat) -> (origins: [CGPoint], size: CGSize) {
    var sky = [Seg(x: 0, w: max(targetW, 1) + gap, y: 0)]
    var origins: [CGPoint] = []
    var bound = CGSize.zero
    for s in sizes {
      let bw = s.width + gap
      let bh = s.height + gap
      var best: CGPoint?
      for i in sky.indices {
        let x = sky[i].x
        if x + bw > targetW + gap + 0.5 && x > 0 { break }
        var y: CGFloat = 0
        var j = i
        var covered: CGFloat = 0
        while covered < bw - 0.5 && j < sky.count {
          y = max(y, sky[j].y)
          covered = sky[j].x + sky[j].w - x
          j += 1
        }
        if covered < bw - 0.5 && x > 0 { break }
        if best == nil || y < best!.y - 0.5 { best = CGPoint(x: x, y: y) }
      }
      let p = best ?? CGPoint(x: 0, y: sky.map(\.y).max() ?? 0)
      origins.append(p)
      sky = raise(sky, x: p.x, w: bw, y: p.y + bh)
      bound.width = max(bound.width, p.x + s.width)
      bound.height = max(bound.height, p.y + s.height)
    }
    return (origins, bound)
  }

  private static func raise(_ sky: [Seg], x: CGFloat, w: CGFloat, y: CGFloat) -> [Seg] {
    let end = x + w
    var out: [Seg] = []
    for s in sky {
      let sEnd = s.x + s.w
      if sEnd <= x || s.x >= end {
        out.append(s)
      } else {
        if s.x < x { out.append(Seg(x: s.x, w: x - s.x, y: s.y)) }
        if sEnd > end { out.append(Seg(x: end, w: sEnd - end, y: s.y)) }
      }
    }
    out.append(Seg(x: x, w: w, y: y))
    out.sort { $0.x < $1.x }
    var merged: [Seg] = []
    for s in out {
      if let last = merged.last, abs(last.y - s.y) < 0.5, abs(last.x + last.w - s.x) < 0.5 {
        merged[merged.count - 1].w += s.w
      } else {
        merged.append(s)
      }
    }
    return merged
  }

  /// Grows blocks into the empty space to their right, then below, so a Space reads as tidy tiles instead of a
  /// staircase. A block only grows up to its nearest neighbour (minus the gap); chips stay centred.
  private static func fillGaps(_ blocks: inout [Block], width: CGFloat, height: CGFloat) {
    for i in blocks.indices {
      let b = blocks[i]
      var limit = width
      for (k, o) in blocks.enumerated() where k != i && o.x >= b.x + b.w - 0.5 {
        if o.y < b.y + b.h - 0.5 && o.y + o.h > b.y + 0.5 { limit = min(limit, o.x - gap) }
      }
      if limit > b.x + b.w + 0.5 {
        let dw = limit - b.x - b.w
        blocks[i].w += dw
        for s in blocks[i].slots.indices { blocks[i].slots[s].x += dw / 2 }
      }
    }
    for i in blocks.indices {
      let b = blocks[i]
      var limit = height
      for (k, o) in blocks.enumerated() where k != i && o.y >= b.y + b.h - 0.5 {
        if o.x < b.x + b.w - 0.5 && o.x + o.w > b.x + 0.5 { limit = min(limit, o.y - gap) }
      }
      if limit > b.y + b.h + 0.5 { blocks[i].h = limit - b.y }
    }
  }

  private struct SpaceLayout {
    let space: Space
    var blocks: [Block]
    let w: CGFloat
    let h: CGFloat
  }

  /// One Space laid out for a target inner width (its chip columns follow from it).
  private static func layoutSpace(_ space: Space, _ groups: [Group], width t: CGFloat) -> SpaceLayout {
    let maxCols = max(1, Int(floor((t - 2 * padX + chipGX) / (chipW + chipGX))))
    let blocks = groups.map { block($0, maxCols: maxCols) }
    let general = blocks.filter(\.group.general)
    let projects = blocks.filter { !$0.group.general }.sorted {
      if $0.h != $1.h { return $0.h > $1.h }
      if $0.w != $1.w { return $0.w > $1.w }
      return $0.group.title.localizedCompare($1.group.title) == .orderedAscending
    }
    let target = max(t, titleWidth(space.title) + 140, blocks.map(\.w).max() ?? 0)
    // Skyline cannot fill holes, so the projects that fit beside General (no taller than it) go next to it first.
    var first: [Block] = []
    if let g = general.first {
      var x = g.w + gap
      for b in projects where b.h <= g.h + 8 && x + b.w <= target {
        first.append(b)
        x += b.w + gap
      }
    }
    let firstIds = Set(first.map(\.group.id))
    var ordered = general + first + projects.filter { !firstIds.contains($0.group.id) }
    var size = CGSize.zero
    if !ordered.isEmpty {
      let packed = skyline(ordered.map { CGSize(width: $0.w, height: $0.h) }, width: target, gap: gap)
      for (i, o) in packed.origins.enumerated() {
        ordered[i].x = o.x
        ordered[i].y = o.y
      }
      size = packed.size
      fillGaps(&ordered, width: size.width, height: size.height)
    }
    let w = max(size.width, titleWidth(space.title) + 140) + 2 * spacePad
    return SpaceLayout(space: space, blocks: ordered, w: w, h: spaceHead + size.height + spacePad)
  }

  /// Spaces keep their order; picks the row width that fits the map's shape best.
  private static func arrange(_ sizes: [CGSize], aspect: CGFloat) -> (zoom: CGFloat, width: CGFloat) {
    let maxW = sizes.map(\.width).max() ?? 0
    var candidates: [CGFloat] = [maxW]
    var run: CGFloat = 0
    for s in sizes {
      run += (run > 0 ? spaceGap : 0) + s.width
      if run >= maxW && !candidates.contains(run) { candidates.append(run) }
    }
    // Score = the zoom that fits it; within 6% of the best, the shape closest to the map's wins.
    let trials = candidates.map { t -> (t: CGFloat, zoom: CGFloat, shape: CGFloat) in
      let size = skyline(sizes, width: t, gap: spaceGap).size
      let zoom = min(aspect / max(1, size.width), 1 / max(1, size.height))
      return (t, zoom, abs(log(max(1, size.width) / max(1, size.height) / aspect)))
    }
    let top = trials.map(\.zoom).max() ?? 0
    let pick = trials.filter { $0.zoom >= top * 0.94 }.sorted { $0.shape != $1.shape ? $0.shape < $1.shape : $0.zoom > $1.zoom }.first
    return pick.map { ($0.zoom, $0.t) } ?? (0, 0)
  }

  /// The whole Map. Each Space can be laid out narrow or wide (1–6 chip columns); a few rounds of coordinate descent
  /// pick the widths that let everything fit the map's shape at the largest zoom.
  static func build(spaces: [Space], groups: [Group], aspect: CGFloat) -> Model {
    // k one-column blocks side by side
    let options: [CGFloat] = (1...6).map { k -> CGFloat in
      let n = CGFloat(k)
      return n * (chipW + 2 * padX) + (n - 1) * gap
    }
    let per = spaces.map { sp in groups.filter { $0.spaceId == sp.id } }
    var cache: [[Int: SpaceLayout]] = Array(repeating: [:], count: spaces.count)
    func lay(_ i: Int, _ k: Int) -> SpaceLayout {
      if let hit = cache[i][k] { return hit }
      let l = layoutSpace(spaces[i], per[i], width: options[k])
      cache[i][k] = l
      return l
    }
    var pick = Array(repeating: 1, count: spaces.count)
    func score(_ p: [Int]) -> CGFloat {
      arrange(p.enumerated().map { i, k in let l = lay(i, k); return CGSize(width: l.w, height: l.h) }, aspect: aspect).zoom
    }
    var best = score(pick)
    for _ in 0..<3 {
      var improved = false
      for i in spaces.indices {
        for k in options.indices where k != pick[i] {
          var trial = pick
          trial[i] = k
          let z = score(trial)
          if z > best * 1.02 {
            best = z
            pick[i] = k
            improved = true
          }
        }
      }
      if !improved { break }
    }
    let laid = pick.enumerated().map { i, k in lay(i, k) }
    let sizes = laid.map { CGSize(width: $0.w, height: $0.h) }
    let width = arrange(sizes, aspect: aspect).width
    let packed = skyline(sizes, width: width, gap: spaceGap)

    var out = Model()
    out.bounds = CGRect(origin: .zero, size: packed.size)
    for (sb, origin) in zip(laid, packed.origins) {
      let count = sb.blocks.reduce(0) { $0 + $1.group.ids.count }
      out.regions.append(
        Region(
          id: "S:\(sb.space.id)", kind: .space, spaceId: sb.space.id, projectId: nil, title: sb.space.title,
          rect: CGRect(x: origin.x, y: origin.y, width: sb.w, height: sb.h), count: count))
      for b in sb.blocks {
        let x = origin.x + spacePad + b.x
        let y = origin.y + spaceHead + b.y
        out.regions.append(
          Region(
            id: b.group.id, kind: b.group.general ? .general : .project, spaceId: sb.space.id, projectId: b.group.projectId,
            title: b.group.title, rect: CGRect(x: x, y: y, width: b.w, height: b.h), count: b.group.ids.count))
        for (i, id) in b.group.ids.enumerated() {
          let s = b.slots[i]
          out.chats[id] = Chat(id: id, center: CGPoint(x: s.x + x, y: s.y + y), chip: s.chip, regionId: b.group.id)
        }
        if let hub = b.hub { out.hubs[sb.space.id] = CGPoint(x: hub.x + x, y: hub.y + y) }
      }
    }
    return out
  }

  /// The blocks of the visible chats (web MapView.jsx): a General block per Space, a block per project with chats;
  /// newest first; an empty General is dropped unless it is the Space's only block.
  static func groups(spaces: [Space], chats: [Agent], projectTitle: (Space, String?) -> String) -> [Group] {
    var out: [Group] = []
    for sp in spaces {
      let mine = chats.filter { $0.spaceId == sp.id }.sorted {
        let a = $0.lastActive ?? 0
        let b = $1.lastActive ?? 0
        return a != b ? a > b : $0.title.localizedCompare($1.title) == .orderedAscending
      }
      var order: [String] = []
      var byProject: [String: [String]] = [:]
      for a in mine {
        guard let pid = a.projectId else { continue }
        if byProject[pid] == nil { order.append(pid) }
        byProject[pid, default: []].append(a.id)
      }
      let general = mine.filter { $0.projectId == nil }.map(\.id)
      if !general.isEmpty || order.isEmpty {
        out.append(Group(id: "G:\(sp.id)", general: true, spaceId: sp.id, projectId: nil, title: "General", ids: general))
      }
      for pid in order {
        out.append(
          Group(id: "P:\(sp.id)/\(pid)", general: false, spaceId: sp.id, projectId: pid, title: projectTitle(sp, pid), ids: byProject[pid]!))
      }
    }
    return out
  }
}
