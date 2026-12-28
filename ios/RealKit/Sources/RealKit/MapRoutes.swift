// Lines between chats on the Map that keep to the gaps of its layout: between Spaces, blocks, columns and rows, never over
// a chat or a name (a port of the web's map/routes.js). All free gaps are lanes; one shortest-path pass (Dijkstra, few
// turns) from the lead reaches every helper, so the lines share a trunk and part where they have to. World coordinates.
import CoreGraphics
import Foundation

public struct MapLanes {
  /// A chat: a chip with its name, or an older one's dot.
  public struct Slot {
    public let id: String
    public let center: CGPoint
    public let chip: Bool
    public init(id: String, center: CGPoint, chip: Bool) { (self.id, self.center, self.chip) = (id, center, chip) }
  }
  /// A project or General. `name`: where its name stands at the zoom the lines are for.
  public struct Block {
    public let rect, name: CGRect
    public let slots: [Slot]
    public init(rect: CGRect, name: CGRect, slots: [Slot]) { (self.rect, self.name, self.slots) = (rect, name, slots) }
  }

  private struct Wall {
    let x1, y1, x2, y2: CGFloat
    init(_ r: CGRect) { (x1, y1, x2, y2) = (r.minX, r.minY, r.maxX, r.maxY) }
  }
  private struct Port { let laneX, laneY: CGFloat; let at: CGPoint }

  private static let turn = 26.0  // a turn costs as much as this many points of line
  private static let inside = 1.7  // a lane through a block costs more than one between blocks

  private let half: CGSize
  private let slots: [String: Slot]
  private let blocks: [Wall]
  private var walls: [Wall] = []  // nothing may cross them
  private var xs: [CGFloat] = []
  private var ys: [CGFloat] = []

  public init(spaces: [(rect: CGRect, name: CGRect)], blocks: [Block], chip: CGSize) {
    half = CGSize(width: chip.width / 2, height: chip.height / 2)
    slots = Dictionary(blocks.flatMap(\.slots).map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    self.blocks = blocks.map { Wall($0.rect) }
    var wideX: [CGFloat] = []
    var wideY: [CGFloat] = []
    for b in blocks {
      let r = b.rect
      walls.append(Wall(b.name))
      wideX += [r.minX - 6, r.maxX + 6]
      wideY += [r.minY - 6, r.maxY + 6]
      // the first column's gap is the one beside its block: a second lane there would draw a second trunk
      let firstX = b.slots.filter(\.chip).map(\.center.x).min() ?? 0
      for s in b.slots {
        let c = s.center
        if s.chip {
          walls.append(Wall(CGRect(x: c.x - half.width, y: c.y - half.height, width: chip.width, height: chip.height)))
          if c.x > firstX + 1 { xs.append(c.x - half.width - 4) }
          xs.append(c.x + half.width + 4)
          ys.append(c.y + half.height + 3)
        } else {
          walls.append(Wall(CGRect(x: c.x - 9, y: c.y - 9, width: 18, height: 18)))
          ys.append(c.y - 12)
        }
      }
    }
    for s in spaces {
      walls.append(Wall(s.name))
      wideX += [s.rect.minX - 16, s.rect.maxX + 16]
      wideY += [s.rect.minY - 16, s.rect.maxY + 16, s.rect.maxY + 8]
    }
    xs += wideX
    ys = wideY + ys
  }

  /// Lanes closer than 2.5 points are one. The first ones given win: they are the narrow gaps, with no room to move.
  private static func lanes(_ values: [CGFloat]) -> [CGFloat] {
    var out: [CGFloat] = []
    for v in values where !out.contains(where: { abs($0 - v) < 2.5 }) { out.append(v) }
    return out.sorted()
  }

  private static func near(_ list: [CGFloat], _ v: CGFloat) -> Int {
    list.indices.min { abs(list[$0] - v) < abs(list[$1] - v) } ?? 0
  }

  /// Where a line meets a chat: a chip at its left or right edge, a dot from above.
  private func ports(_ s: Slot) -> [Port] {
    let c = s.center
    if !s.chip { return [Port(laneX: c.x, laneY: c.y - 12, at: CGPoint(x: c.x, y: c.y - 7))] }
    return [-1, 1].map { side in
      Port(laneX: c.x + side * (half.width + 4), laneY: c.y, at: CGPoint(x: c.x + side * half.width, y: c.y))
    }
  }

  /// The corners of each line, from the lead's edge to the helper's; helpers that are not on the Map have none.
  public func routes(from source: String, to targets: [String]) -> [String: [CGPoint]] {
    let ends = targets.compactMap { slots[$0] }
    guard let from = slots[source], !ends.isEmpty else { return [:] }
    let own = [from] + ends
    let X = Self.lanes(own.filter { !$0.chip }.map(\.center.x) + xs)
    let Y = Self.lanes(own.filter(\.chip).map(\.center.y) + ys)
    let nx = X.count
    // the lane a port opens to: the closest one on the chip's own side, or the dot's own
    func lane(_ s: Slot, _ p: Port) -> Int? {
      if !s.chip { return Self.near(X, p.laneX) }
      return p.laneX > s.center.x
        ? X.firstIndex { $0 >= s.center.x + half.width + 2 } : X.lastIndex { $0 <= s.center.x - half.width - 2 }
    }
    // to the next node right or down; infinite when something is in the way
    var costs = [Double](repeating: -1, count: nx * Y.count * 2)
    func cost(_ i: Int, _ j: Int, right: Bool) -> Double {
      let k = (j * nx + i) * 2 + (right ? 0 : 1)
      if costs[k] >= 0 { return costs[k] }
      let (x1, y1) = (X[i], Y[j])
      let (x2, y2) = (right ? X[i + 1] : x1, right ? y1 : Y[j + 1])
      let (mx, my) = ((x1 + x2) / 2, (y1 + y2) / 2)
      let c: Double =
        walls.contains { x1 < $0.x2 && x2 > $0.x1 && y1 < $0.y2 && y2 > $0.y1 }
        ? .infinity
        : Double(x2 - x1 + y2 - y1) * (blocks.contains { mx > $0.x1 && mx < $0.x2 && my > $0.y1 && my < $0.y2 } ? Self.inside : 1)
      costs[k] = c
      return c
    }
    // Dijkstra over (node, direction): a state is node * 2, + 1 when it was reached up or down
    var dist = [Double](repeating: .infinity, count: nx * Y.count * 2)
    var prev = [Int](repeating: -1, count: dist.count)
    var heap = Heap()
    var starts: [Int: CGPoint] = [:]
    for p in ports(from) {
      guard let x = lane(from, p) else { continue }
      let s = (Self.near(Y, p.laneY) * nx + x) * 2 + (from.chip ? 0 : 1)
      dist[s] = 0
      starts[s] = p.at
      heap.push(0, s)
    }
    while let (d, s) = heap.pop() {
      if d > dist[s] { continue }
      let up = s & 1
      let (i, j) = ((s >> 1) % nx, (s >> 1) / nx)
      func go(_ ni: Int, _ nj: Int, _ c: Double, _ v: Int) {
        let t = (nj * nx + ni) * 2 + v
        let nd = d + c + (v != up ? Self.turn : 0)
        if nd < dist[t] {
          dist[t] = nd
          prev[t] = s
          heap.push(nd, t)
        }
      }
      if i + 1 < nx { go(i + 1, j, cost(i, j, right: true), 0) }
      if i > 0 { go(i - 1, j, cost(i - 1, j, right: true), 0) }
      if j + 1 < Y.count { go(i, j + 1, cost(i, j, right: false), 1) }
      if j > 0 { go(i, j - 1, cost(i, j - 1, right: false), 1) }
    }
    var out: [String: [CGPoint]] = [:]
    for s in ends {
      var best: (cost: Double, state: Int, at: CGPoint)?
      for (side, p) in ports(s).enumerated() {
        guard let x = lane(s, p) else { continue }
        let n = Self.near(Y, p.laneY) * nx + x
        for v in 0...1 {
          // the left edge (the status dot's side) unless the right one is clearly shorter
          let c = dist[n * 2 + v] + (v == (s.chip ? 0 : 1) ? 0 : Self.turn) + Double(side) * 60
          if c < (best?.cost ?? .infinity) { best = (c, n * 2 + v, p.at) }
        }
      }
      guard let best else { continue }
      var pts = [best.at]
      var k = best.state
      var first = k
      while k != -1 {
        pts.append(CGPoint(x: X[(k >> 1) % nx], y: Y[(k >> 1) / nx]))
        first = k
        k = prev[k]
      }
      if let start = starts[first] { pts.append(start) }
      out[s.id] = Self.simplify(pts.reversed())
    }
    return out
  }

  /// Without the points that do not turn.
  private static func simplify(_ pts: [CGPoint]) -> [CGPoint] {
    var out: [CGPoint] = []
    for p in pts {
      if let b = out.last, abs(b.x - p.x) < 0.5, abs(b.y - p.y) < 0.5 { continue }
      if out.count > 1, case let (a, b) = (out[out.count - 2], out[out.count - 1]),
        (abs(a.x - b.x) < 0.5 && abs(b.x - p.x) < 0.5) || (abs(a.y - b.y) < 0.5 && abs(b.y - p.y) < 0.5)
      {
        out[out.count - 1] = p
      } else {
        out.append(p)
      }
    }
    return out
  }

  /// The closest state first.
  private struct Heap {
    private var items: [(cost: Double, state: Int)] = []

    mutating func push(_ cost: Double, _ state: Int) {
      items.append((cost, state))
      var i = items.count - 1
      while i > 0, items[(i - 1) / 2].cost > items[i].cost {
        items.swapAt(i, (i - 1) / 2)
        i = (i - 1) / 2
      }
    }

    mutating func pop() -> (Double, Int)? {
      guard let top = items.first else { return nil }
      let last = items.removeLast()
      if !items.isEmpty {
        items[0] = last
        var i = 0
        while true {
          var c = 2 * i + 1
          if c >= items.count { break }
          if c + 1 < items.count, items[c + 1].cost < items[c].cost { c += 1 }
          if items[c].cost >= items[i].cost { break }
          items.swapAt(i, c)
          i = c
        }
      }
      return (top.cost, top.state)
    }
  }
}
