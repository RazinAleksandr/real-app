// Lines between chats on the Map that keep to the gaps of its layout: between Spaces, blocks, columns and rows, never over
// a chat or a name (as ios/RealKit MapRoutes.swift and the web's map/routes.js). All free gaps are lanes; one
// shortest-path pass (Dijkstra, few turns) from the lead reaches every helper, so the lines share a trunk and part where
// they have to. World coordinates.
package realkit

import java.util.PriorityQueue
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

class MapLanes(spaces: List<Named>, blocks: List<Block>, private val chipW: Float = MapLayout.CHIP_W, chipH: Float = MapLayout.CHIP_H) {
    /** A Space. `name`: where its name stands at the zoom the lines are for. */
    class Named(val box: MapBox, val name: MapBox)
    /** A chat: a chip with its name, or an older one's dot. */
    class Slot(val id: String, val center: Pt, val chip: Boolean)
    /** A project or General. */
    class Block(val box: MapBox, val name: MapBox, val slots: List<Slot>)

    private class Port(val laneX: Float, val laneY: Float, val at: Pt)
    private class Step(val cost: Double, val state: Int)

    private val half = chipW / 2
    private val slots = blocks.flatMap { it.slots }.associateBy { it.id }
    private val blocks = blocks.map { it.box }
    /** Nothing may cross them. */
    private val walls = mutableListOf<MapBox>()
    private val xs = mutableListOf<Float>()
    private val ys = mutableListOf<Float>()

    init {
        val wideX = mutableListOf<Float>()
        val wideY = mutableListOf<Float>()
        for (b in blocks) {
            val r = b.box
            walls += b.name
            wideX += listOf(r.x - 6, r.right + 6)
            wideY += listOf(r.y - 6, r.bottom + 6)
            // the first column's gap is the one beside its block: a second lane there would draw a second trunk
            val firstX = b.slots.filter { it.chip }.minOfOrNull { it.center.x } ?: 0f
            for (s in b.slots) {
                val c = s.center
                if (s.chip) {
                    walls += MapBox(c.x - half, c.y - chipH / 2, chipW, chipH)
                    if (c.x > firstX + 1) xs += c.x - half - 4
                    xs += c.x + half + 4
                    ys += c.y + chipH / 2 + 3
                } else {
                    walls += MapBox(c.x - 9, c.y - 9, 18f, 18f)
                    ys += c.y - 12
                }
            }
        }
        for (s in spaces) {
            walls += s.name
            wideX += listOf(s.box.x - 16, s.box.right + 16)
            wideY += listOf(s.box.y - 16, s.box.bottom + 16, s.box.bottom + 8)
        }
        xs += wideX
        ys.addAll(0, wideY)
    }

    /** Lanes closer than 2.5 points are one. The first ones given win: they are the narrow gaps, with no room to move. */
    private fun lanes(values: List<Float>): FloatArray {
        val out = mutableListOf<Float>()
        for (v in values) if (out.none { abs(it - v) < 2.5f }) out += v
        return out.sorted().toFloatArray()
    }

    private fun near(list: FloatArray, v: Float) = list.indices.minBy { abs(list[it] - v) }

    /** Where a line meets a chat: a chip at its left or right edge, a dot from above. */
    private fun ports(s: Slot): List<Port> {
        val c = s.center
        if (!s.chip) return listOf(Port(c.x, c.y - 12, Pt(c.x, c.y - 7)))
        return listOf(-1, 1).map { Port(c.x + it * (half + 4), c.y, Pt(c.x + it * half, c.y)) }
    }

    /** The corners of each line, from the lead's edge to the helper's; helpers that are not on the Map have none. */
    fun routes(source: String, targets: Collection<String>): Map<String, List<Pt>> {
        val ends = targets.mapNotNull { slots[it] }
        val from = slots[source]
        if (from == null || ends.isEmpty()) return emptyMap()
        val own = listOf(from) + ends
        val lx = lanes(own.filter { !it.chip }.map { it.center.x } + xs)
        val ly = lanes(own.filter { it.chip }.map { it.center.y } + ys)
        val nx = lx.size
        val ny = ly.size
        // the lane a port opens to: the closest one on the chip's own side, or the dot's own
        fun lane(s: Slot, p: Port): Int = when {
            !s.chip -> near(lx, p.laneX)
            p.laneX > s.center.x -> lx.indexOfFirst { it >= s.center.x + half + 2 }
            else -> lx.indexOfLast { it <= s.center.x - half - 2 }
        }
        // to the next node right or down; infinite when something is in the way
        val costs = DoubleArray(nx * ny * 2) { -1.0 }
        fun cost(i: Int, j: Int, right: Boolean): Double {
            val k = (j * nx + i) * 2 + if (right) 0 else 1
            if (costs[k] >= 0) return costs[k]
            val (x1, y1) = lx[i] to ly[j]
            val x2 = if (right) lx[i + 1] else x1
            val y2 = if (right) y1 else ly[j + 1]
            val mx = (x1 + x2) / 2
            val my = (y1 + y2) / 2
            val c = if (walls.any { x1 < it.right && x2 > it.x && y1 < it.bottom && y2 > it.y }) Double.POSITIVE_INFINITY
            else (x2 - x1 + y2 - y1) * if (blocks.any { mx > it.x && mx < it.right && my > it.y && my < it.bottom }) INSIDE else 1.0
            costs[k] = c
            return c
        }
        // Dijkstra over (node, direction): a state is node * 2, + 1 when it was reached up or down
        val dist = DoubleArray(nx * ny * 2) { Double.POSITIVE_INFINITY }
        val prev = IntArray(dist.size) { -1 }
        val heap = PriorityQueue<Step>(64) { a, b -> a.cost.compareTo(b.cost) }
        val starts = HashMap<Int, Pt>()
        for (p in ports(from)) {
            val x = lane(from, p)
            if (x < 0) continue
            val s = (near(ly, p.laneY) * nx + x) * 2 + if (from.chip) 0 else 1
            dist[s] = 0.0
            starts[s] = p.at
            heap += Step(0.0, s)
        }
        while (true) {
            val step = heap.poll() ?: break
            val s = step.state
            if (step.cost > dist[s]) continue
            val up = s and 1
            val i = (s shr 1) % nx
            val j = (s shr 1) / nx
            fun go(ni: Int, nj: Int, c: Double, v: Int) {
                val t = (nj * nx + ni) * 2 + v
                val nd = step.cost + c + if (v != up) TURN else 0.0
                if (nd < dist[t]) {
                    dist[t] = nd
                    prev[t] = s
                    heap += Step(nd, t)
                }
            }
            if (i + 1 < nx) go(i + 1, j, cost(i, j, true), 0)
            if (i > 0) go(i - 1, j, cost(i - 1, j, true), 0)
            if (j + 1 < ny) go(i, j + 1, cost(i, j, false), 1)
            if (j > 0) go(i, j - 1, cost(i, j - 1, false), 1)
        }
        val out = LinkedHashMap<String, List<Pt>>()
        for (s in ends) {
            var best = Double.POSITIVE_INFINITY
            var state = -1
            var at = s.center
            ports(s).forEachIndexed { side, p ->
                val x = lane(s, p)
                if (x < 0) return@forEachIndexed
                val n = near(ly, p.laneY) * nx + x
                for (v in 0..1) {
                    // the left edge (the status dot's side) unless the right one is clearly shorter
                    val c = dist[n * 2 + v] + (if (v == (if (s.chip) 0 else 1)) 0.0 else TURN) + side * 60
                    if (c < best) { best = c; state = n * 2 + v; at = p.at }
                }
            }
            if (state < 0) continue
            val pts = mutableListOf(at)
            var first = state
            var k = state
            while (k != -1) {
                pts += Pt(lx[(k shr 1) % nx], ly[(k shr 1) / nx])
                first = k
                k = prev[k]
            }
            starts[first]?.let { pts += it }
            out[s.id] = simplify(pts.asReversed())
        }
        return out
    }

    /** Without the points that do not turn. */
    private fun simplify(pts: List<Pt>): List<Pt> {
        val out = mutableListOf<Pt>()
        fun near(a: Float, b: Float) = abs(a - b) < 0.5f
        for (p in pts) {
            val b = out.lastOrNull()
            if (b != null && near(b.x, p.x) && near(b.y, p.y)) continue
            val a = out.getOrNull(out.size - 2)
            if (a != null && b != null && ((near(a.x, b.x) && near(b.x, p.x)) || (near(a.y, b.y) && near(b.y, p.y)))) out[out.size - 1] = p else out += p
        }
        return out
    }

    companion object {
        /** A turn costs as much as this many points of line. */
        private const val TURN = 26.0
        /** A lane through a block costs more than one between blocks. */
        private const val INSIDE = 1.7

        /** The lanes of a layout, clear of the names at this zoom (the whole Map's, where they cover the most). */
        fun of(layout: MapLayout.Model, zoom: Float): MapLanes {
            val s = max(0.1f, zoom)
            val slots = layout.chats.values.groupBy { it.regionId }
            return MapLanes(
                layout.regions.filter { it.kind == MapLayout.Kind.SPACE }.map { r ->
                    val over = if (MapLayout.SPACE_HEAD * s >= 30) 0f else min(25 / s, 52f)
                    Named(r.box, MapBox(r.box.x, r.box.y - over, r.box.w, over + MapLayout.SPACE_HEAD - 9))
                },
                layout.regions.filter { it.kind != MapLayout.Kind.SPACE }.map { r ->
                    val inside = MapLayout.HEAD * s >= 19
                    val width = min(r.box.w - 3, (r.title.length * (if (inside) 7.4f else 5.8f) + if (inside) 52 else 16) / s)
                    val over = if (inside) 2f else min(8 / s, 20f)
                    Block(r.box, MapBox(r.box.x + 3, r.box.y - over, width, over + MapLayout.HEAD - 3), slots[r.id].orEmpty().map { Slot(it.id, it.center, it.chip) }.sortedBy { it.id })
                },
            )
        }
    }
}
