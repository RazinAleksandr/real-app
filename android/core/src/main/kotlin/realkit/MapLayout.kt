// The Map's layout, the same as ios/Real/MapLayout.swift and web/src/components/map/layout.js: deterministic, no physics.
//   Block (a project, or General) = header, then the newest chats as label chips (name + age) in reading order, then
//                                   the older chats as a compact grid of dots.
//   Space region                  = skyline-packed blocks: General first, then projects; gaps are filled so blocks
//                                   line up as tiles.
//   Spaces                        = skyline-packed in their order, arranged to fit the map's shape.
// Positions are world coordinates; boxes are top-left based. A block's size depends only on how many chats it holds, so
// a chat that becomes active just moves to the front of its block.
package realkit

import kotlin.math.abs
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min

data class Pt(val x: Float, val y: Float)

data class MapBox(val x: Float, val y: Float, val w: Float, val h: Float) {
    val right get() = x + w
    val bottom get() = y + h
    val center get() = Pt(x + w / 2, y + h / 2)
    operator fun contains(p: Pt) = p.x >= x && p.x < right && p.y >= y && p.y < bottom
    operator fun contains(b: MapBox) = b.x >= x && b.right <= right && b.y >= y && b.bottom <= bottom
    fun meets(b: MapBox) = x < b.right && right > b.x && y < b.bottom && bottom > b.y
    fun grown(dx: Float, dy: Float = dx) = MapBox(x - dx, y - dy, w + 2 * dx, h + 2 * dy)
    fun union(b: MapBox): MapBox {
        val (l, t) = min(x, b.x) to min(y, b.y)
        return MapBox(l, t, max(right, b.right) - l, max(bottom, b.bottom) - t)
    }
}

object MapLayout {
    const val CHIP_W = 168f
    const val CHIP_H = 22f
    private const val DOT_W = 26f
    private const val DOT_H = 24f
    const val HEAD = 28f
    const val SPACE_HEAD = 40f
    private const val CHIP_GX = 8f
    private const val CHIP_GY = 6f
    private const val PAD_X = 10f
    private const val PAD_B = 10f
    private const val SEP = 10f
    private const val SPACE_PAD = 14f
    private const val GAP = 12f
    private const val SPACE_GAP = 60f

    enum class Kind { SPACE, PROJECT, GENERAL }

    /** A project or General with its chats, newest first. */
    data class Group(val id: String, val general: Boolean, val spaceId: String, val projectId: String?, val title: String, val ids: List<String>)

    /** `count`: chats in it (for a Space: all of its chats). */
    data class Region(val id: String, val kind: Kind, val spaceId: String, val projectId: String?, val title: String, val box: MapBox, val count: Int)

    /** A chip with its name, or an older chat's dot. */
    data class Chat(val id: String, val center: Pt, val chip: Boolean, val regionId: String)

    data class Model(
        val regions: List<Region> = emptyList(), val chats: Map<String, Chat> = emptyMap(),
        /** The Space root's anchor in each General header. */
        val hubs: Map<String, Pt> = emptyMap(),
        val bounds: MapBox = MapBox(0f, 0f, 0f, 0f),
    ) {
        fun region(id: String?) = regions.firstOrNull { it.id == id }
    }

    // blocks

    private class Slot(var x: Float, val y: Float, val chip: Boolean)

    private class Block(var w: Float, var h: Float, val slots: List<Slot>, val hub: Pt?, val group: Group) {
        var x = 0f
        var y = 0f
    }

    private fun titleWidth(t: String) = min(250f, 44 + t.length * 6.8f)

    /** One block: its chats, the first ones as chips in up to `maxCols` columns, the rest as dots. */
    private fun block(g: Group, maxCols: Int): Block {
        val r = min(g.ids.size, if (g.general) 4 else 6)
        val m = g.ids.size - r
        val cols = max(1, minOf(max(r, 1), maxCols, 3))
        val chipRows = (r + cols - 1) / cols
        val chipsW = cols * CHIP_W + (cols - 1) * CHIP_GX
        val dotCols = max(1, ((chipsW + 0.5f) / DOT_W).toInt())
        val dotRows = (m + dotCols - 1) / dotCols
        val w = chipsW + 2 * PAD_X
        val chipsH = if (chipRows > 0) chipRows * CHIP_H + (chipRows - 1) * CHIP_GY else 0f
        val dotsTop = HEAD + chipsH + if (chipRows > 0) SEP else 0f
        val h = (if (m > 0) dotsTop + dotRows * DOT_H - 2 else HEAD + chipsH) + PAD_B
        val dx = min(PAD_X, (w - dotCols * DOT_W) / 2)
        val slots = List(r) { Slot(PAD_X + it % cols * (CHIP_W + CHIP_GX) + CHIP_W / 2, HEAD + it / cols * (CHIP_H + CHIP_GY) + CHIP_H / 2, true) } +
            List(m) { Slot(dx + it % dotCols * DOT_W + DOT_W / 2, dotsTop + it / dotCols * DOT_H + DOT_H / 2 - 3, false) }
        return Block(w, max(h, HEAD + PAD_B + 8), slots, if (g.general) Pt(PAD_X + 6, HEAD / 2) else null, g)
    }

    // packing

    private class Size(val w: Float, val h: Float)
    private class Seg(val x: Float, var w: Float, val y: Float)
    private class Packed(val origins: List<Pt>, val w: Float, val h: Float)

    /** Skyline bottom-left packing inside `target`: the origin of each size, and the bounding size. */
    private fun skyline(sizes: List<Size>, target: Float, gap: Float): Packed {
        var sky = listOf(Seg(0f, max(target, 1f) + gap, 0f))
        var w = 0f
        var h = 0f
        val origins = sizes.map { s ->
            val bw = s.w + gap
            var best: Pt? = null
            for (i in sky.indices) {
                val x = sky[i].x
                if (x + bw > target + gap + 0.5f && x > 0) break
                var y = 0f
                var j = i
                var covered = 0f
                while (covered < bw - 0.5f && j < sky.size) {
                    y = max(y, sky[j].y)
                    covered = sky[j].x + sky[j].w - x
                    j++
                }
                if (covered < bw - 0.5f && x > 0) break
                if (best == null || y < best.y - 0.5f) best = Pt(x, y)
            }
            val p = best ?: Pt(0f, sky.maxOf { it.y })
            sky = raise(sky, p.x, bw, p.y + s.h + gap)
            w = max(w, p.x + s.w)
            h = max(h, p.y + s.h)
            p
        }
        return Packed(origins, w, h)
    }

    private fun raise(sky: List<Seg>, x: Float, w: Float, y: Float): List<Seg> {
        val end = x + w
        val out = mutableListOf(Seg(x, w, y))
        for (s in sky) {
            val sEnd = s.x + s.w
            if (sEnd <= x || s.x >= end) out += s
            else {
                if (s.x < x) out += Seg(s.x, x - s.x, s.y)
                if (sEnd > end) out += Seg(end, sEnd - end, s.y)
            }
        }
        val merged = mutableListOf<Seg>()
        for (s in out.sortedBy { it.x }) {
            val last = merged.lastOrNull()
            if (last != null && abs(last.y - s.y) < 0.5f && abs(last.x + last.w - s.x) < 0.5f) last.w += s.w else merged += Seg(s.x, s.w, s.y)
        }
        return merged
    }

    /** Grows blocks into the empty space to their right, then below, so a Space reads as tidy tiles instead of a
     * staircase. A block only grows up to its nearest neighbour (minus the gap); chips stay centred. */
    private fun fillGaps(blocks: List<Block>, width: Float, height: Float) {
        for (b in blocks) {
            var limit = width
            for (o in blocks) if (o !== b && o.x >= b.x + b.w - 0.5f && o.y < b.y + b.h - 0.5f && o.y + o.h > b.y + 0.5f) limit = min(limit, o.x - GAP)
            if (limit > b.x + b.w + 0.5f) {
                val dw = limit - b.x - b.w
                b.w += dw
                b.slots.forEach { it.x += dw / 2 }
            }
        }
        for (b in blocks) {
            var limit = height
            for (o in blocks) if (o !== b && o.y >= b.y + b.h - 0.5f && o.x < b.x + b.w - 0.5f && o.x + o.w > b.x + 0.5f) limit = min(limit, o.y - GAP)
            if (limit > b.y + b.h + 0.5f) b.h = limit - b.y
        }
    }

    private class SpaceLayout(val space: Space, val blocks: List<Block>, val size: Size)

    /** One Space laid out for a target inner width (its chip columns follow from it). */
    private fun layoutSpace(space: Space, groups: List<Group>, t: Float, names: Comparator<String>): SpaceLayout {
        val maxCols = max(1, ((t - 2 * PAD_X + CHIP_GX) / (CHIP_W + CHIP_GX)).toInt())
        val blocks = groups.map { block(it, maxCols) }
        val general = blocks.filter { it.group.general }
        val projects = blocks.filter { !it.group.general }
            .sortedWith(compareByDescending<Block> { it.h }.thenByDescending { it.w }.thenBy(names) { it.group.title })
        val wide = titleWidth(space.title) + 140
        val target = maxOf(t, wide, blocks.maxOfOrNull { it.w } ?: 0f)
        // Skyline cannot fill holes, so the projects that fit beside General (no taller than it) go next to it first.
        val first = mutableListOf<Block>()
        general.firstOrNull()?.let { g ->
            var x = g.w + GAP
            for (b in projects) if (b.h <= g.h + 8 && x + b.w <= target) {
                first += b
                x += b.w + GAP
            }
        }
        val ordered = general + first + projects.filter { it !in first }
        val packed = skyline(ordered.map { Size(it.w, it.h) }, target, GAP)
        ordered.zip(packed.origins) { b, o -> b.x = o.x; b.y = o.y }
        fillGaps(ordered, packed.w, packed.h)
        return SpaceLayout(space, ordered, Size(max(packed.w, wide) + 2 * SPACE_PAD, SPACE_HEAD + packed.h + SPACE_PAD))
    }

    private class Trial(val width: Float, val zoom: Float, val shape: Float)

    /** Spaces keep their order; picks the row width that fits the map's shape best. */
    private fun arrange(sizes: List<Size>, aspect: Float): Trial {
        val widest = sizes.maxOfOrNull { it.w } ?: 0f
        val widths = linkedSetOf(widest)
        var run = 0f
        for (s in sizes) {
            run += (if (run > 0) SPACE_GAP else 0f) + s.w
            if (run >= widest) widths += run
        }
        // Score = the zoom that fits it; within 6% of the best, the shape closest to the map's wins.
        val trials = widths.map { t ->
            val p = skyline(sizes, t, SPACE_GAP)
            val (w, h) = max(1f, p.w) to max(1f, p.h)
            Trial(t, min(aspect / w, 1 / h), abs(ln(w / h / aspect)))
        }
        val top = trials.maxOf { it.zoom }
        return trials.filter { it.zoom >= top * 0.94f }.sortedWith(compareBy<Trial> { it.shape }.thenByDescending { it.zoom }).first()
    }

    /** The whole Map. Each Space can be laid out narrow or wide (1–6 chip columns); a few rounds of coordinate descent
     * pick the widths that let everything fit the map's shape at the largest zoom. */
    fun build(spaces: List<Space>, groups: List<Group>, aspect: Float): Model {
        if (spaces.isEmpty()) return Model()
        // k one-column blocks side by side
        val options = (1..6).map { k -> k * (CHIP_W + 2 * PAD_X) + (k - 1) * GAP }
        val names = java.text.Collator.getInstance().let { c -> Comparator<String> { a, b -> c.compare(a, b) } }
        val per = spaces.map { sp -> groups.filter { it.spaceId == sp.id } }
        val cache = List(spaces.size) { arrayOfNulls<SpaceLayout>(options.size) }
        fun lay(i: Int, k: Int) = cache[i][k] ?: layoutSpace(spaces[i], per[i], options[k], names).also { cache[i][k] = it }
        val pick = IntArray(spaces.size) { 1 }
        fun score() = arrange(pick.mapIndexed { i, k -> lay(i, k).size }, aspect).zoom
        var best = score()
        for (round in 0..<3) {
            var improved = false
            for (i in spaces.indices) for (k in options.indices) {
                val was = pick[i]
                if (k == was) continue
                pick[i] = k
                val z = score()
                if (z > best * 1.02f) { best = z; improved = true } else pick[i] = was
            }
            if (!improved) break
        }
        val laid = pick.mapIndexed { i, k -> lay(i, k) }
        val sizes = laid.map { it.size }
        val packed = skyline(sizes, arrange(sizes, aspect).width, SPACE_GAP)

        val regions = mutableListOf<Region>()
        val chats = LinkedHashMap<String, Chat>()
        val hubs = HashMap<String, Pt>()
        laid.zip(packed.origins) { sb, o ->
            val sid = sb.space.id
            regions += Region("S:$sid", Kind.SPACE, sid, null, sb.space.title, MapBox(o.x, o.y, sb.size.w, sb.size.h), sb.blocks.sumOf { it.group.ids.size })
            for (b in sb.blocks) {
                val x = o.x + SPACE_PAD + b.x
                val y = o.y + SPACE_HEAD + b.y
                val g = b.group
                regions += Region(g.id, if (g.general) Kind.GENERAL else Kind.PROJECT, sid, g.projectId, g.title, MapBox(x, y, b.w, b.h), g.ids.size)
                g.ids.zip(b.slots) { id, s -> chats[id] = Chat(id, Pt(s.x + x, s.y + y), s.chip, g.id) }
                b.hub?.let { hubs[sid] = Pt(it.x + x, it.y + y) }
            }
        }
        return Model(regions, chats, hubs, MapBox(0f, 0f, packed.w, packed.h))
    }

    /** The blocks of the visible chats: a General block per Space, a block per project with chats; newest first; an empty
     * General is dropped unless it is the Space's only block. */
    fun groups(spaces: List<Space>, chats: List<Agent>): List<Group> {
        val names = java.text.Collator.getInstance()
        val bySpace = chats.groupBy { it.spaceId }
        return spaces.flatMap { sp ->
            val mine = bySpace[sp.id].orEmpty().sortedWith(compareByDescending<Agent> { it.lastActive ?: 0.0 }.thenComparing { a, b -> names.compare(a.title, b.title) })
            val general = mine.filter { it.projectId == null }.map { it.id }
            val projects = mine.filter { it.projectId != null }.groupBy { it.projectId!! }
            (if (general.isEmpty() && projects.isNotEmpty()) emptyList() else listOf(Group("G:${sp.id}", true, sp.id, null, "General", general))) +
                projects.map { (pid, list) -> Group("P:${sp.id}/$pid", false, sp.id, pid, sp.projectTitle(pid), list.map { it.id }) }
        }
    }
}
