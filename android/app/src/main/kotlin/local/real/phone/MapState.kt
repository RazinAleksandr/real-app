// What the Map remembers and does (the state of ios/Real/MapView.swift): its layout and camera, the fingers, the zoom to a
// Space or project, a lead's team. It outlives the screen, so the Map is where you left it after a chat or another tab.
// Sizes are in dp; world coordinates are MapLayout's.
package local.real.phone

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.graphics.Path
import androidx.lifecycle.ViewModel
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import realkit.Agent
import realkit.Camera
import realkit.MapBox
import realkit.MapLanes
import realkit.MapLayout
import realkit.MapWindow
import realkit.Pt
import realkit.Team
import realkit.houses

/** A lead's team on the Map: who stays bright, and the lines to them (world coordinates). */
class ShownTeam(val lead: String, val ids: Set<String>, val regions: Set<String>, val lines: Path)

/** A lead's mark on its chip (world coordinates): a sign and the number of its helpers. */
class LeadSign(val team: Team, val box: MapBox, val scale: Float)

class MapState : ViewModel() {
    /** Null until the first one is made. */
    var layout by mutableStateOf<MapLayout.Model?>(null); private set
    var camera by mutableStateOf(Camera()); private set
    /** The region zoomed into (S:…, P:…, G:…); the rest fades. */
    var focus by mutableStateOf<String?>(null); private set
    /** It was opened here with Show on Map: Back leaves at once. */
    var visiting by mutableStateOf(false); private set
    /** The chat whose card is open. */
    var selected by mutableStateOf<String?>(null)
    /** The lead whose mark was tapped, and its team as drawn. */
    var picked by mutableStateOf<String?>(null); private set
    var shown by mutableStateOf<ShownTeam?>(null); private set
    /** The team before it, fading out, and how far the new one has come. */
    var before: ShownTeam? = null; private set
    var turn by mutableFloatStateOf(1f); private set
    /** Where the chats were before a new layout, and how far they have come to their new places. */
    var from: Map<String, Pt> = emptyMap(); private set
    var glide by mutableFloatStateOf(1f); private set
    /** Team instead of the Map, and whose team it lists. */
    var listing by mutableStateOf(false); private set
    var lead by mutableStateOf<String?>(null)
    /** The chats that gave work to others, with their helpers (none: no marks, no Team). */
    var teams by mutableStateOf(emptyList<Team>()); private set

    private var window = MapWindow(0f, 0f, MapBox(0f, 0f, 0f, 0f))
    private var top = 72f
    /** The user moved the Map: a new layout no longer fits it again. */
    private var touched = false
    /** The screen changed its shape: the layout made for it fits the region zoomed into again. */
    private var turned = false
    /** Where the fingers have put the camera, before it gives way at the edges. */
    private var held: Camera? = null
    /** Where the Map was before it moved to show the whole team, until the fingers move it. */
    private var home: Pair<Camera, String?>? = null
    private var scope: CoroutineScope? = null
    /** The system's animations are off. */
    var still = false; private set
    private var flight: Job? = null
    private var gliding = false
    private var target: Camera? = null
    private var chatsJob: Job? = null
    private var turnJob: Job? = null
    private var linesJob: Job? = null
    private var linesOf: Any? = null

    /** The screen is there: its scope runs the moves. What was in the air when it left has landed. */
    fun enter(scope: CoroutineScope, still: Boolean) {
        this.scope = scope
        this.still = still
        target?.let { camera = it }
        target = null
        glide = 1f
        turn = 1f
        held = null
    }

    // the camera

    private suspend fun frames(ms: Int, step: (Float) -> Unit) {
        val start = withFrameNanos { it }
        do {
            val t = withFrameNanos { min(1f, (it - start) / 1e6f / ms) }
            step(t)
        } while (t < 1)
    }

    /** Speeds up, then slows; a flick's glide only slows down. */
    private fun move(to: Camera, slows: Boolean = false, ms: Int = 480) {
        flight?.cancel()
        val s = scope
        if (still || s == null) { camera = to; return }
        val start = camera
        target = to
        gliding = slows
        flight = s.launch {
            frames(ms) { t -> camera = start.mix(to, if (slows) 1 - (1 - t).pow(3) else ease(t)) }
            target = null
        }
    }

    private fun stop() {
        flight?.cancel()
        flight = null
        target = null
    }

    fun resize(width: Float, height: Float, top: Float) {
        val old = window
        if (width == old.width && height == old.height && top == this.top) return
        this.top = top
        window = MapWindow(width, height, layout?.bounds ?: MapBox(0f, 0f, 0f, 0f), top)
        stop()
        turned = old.width > 0
        // turned or resized: the whole Map, the region zoomed into, or the same middle
        val region = layout?.region(focus)?.let { window.fit(it.box) }
        camera = when {
            !touched -> window.whole
            region != null -> region
            else -> window.settled(camera.copy(x = camera.x + (width - old.width) / 2, y = camera.y + (height - old.height) / 2))
        }
        showTeam(false)
    }

    fun place(next: MapLayout.Model) {
        val old = layout
        if (old != null && old.chats.isNotEmpty() && !still && old.chats != next.chats) {
            from = old.chats.mapValues { it.value.center }
            glide = 0f
            chatsJob?.cancel()
            chatsJob = scope?.launch { frames(520) { glide = ease(it) } }
        }
        layout = next
        window = MapWindow(window.width, window.height, next.bounds, top)
        if (next.region(focus) == null) focus = null
        if (picked != null && picked !in next.chats) clearTeam() else showTeam(false)
        val region = if (turned) next.region(focus) else null
        turned = false
        if (old?.regions?.map { it.box } == next.regions.map { it.box }) return
        if (!touched) { stop(); camera = window.whole } else if (region != null) window.fit(region.box)?.let(::move) else if (held == null) window.settled(target ?: camera).let { if (it != (target ?: camera)) move(it) }
    }

    fun showAll() {
        clearTeam()
        touched = true
        visiting = false
        focus = null
        move(window.whole)
    }

    fun zoom(r: MapLayout.Region, visit: Boolean = false) {
        clearTeam()
        focus = r.id
        touched = true
        visiting = visit
        window.fit(r.box)?.let(::move)
    }

    // the fingers

    /** A finger is down: it catches a gliding Map (true: this touch is no tap). */
    fun catch(): Boolean = (flight?.isActive == true && gliding).also { if (it) stop() }

    /** Zooms around the point between the fingers, then follows them. */
    fun moveBy(anchor: Pt, k: Float, dx: Float, dy: Float) {
        val c = held ?: camera
        stop()
        touched = true
        home = null
        val z = c.zoomed(window.pinched(c.scale * k), anchor)
        held = z.copy(x = z.x + dx, y = z.y + dy).also { camera = window.banded(it) }
    }

    /** Fingers up: a flick (dp a second) glides on and slows down; then the Map settles back on screen. */
    fun release(vx: Float, vy: Float) {
        val c = held ?: camera
        held = null
        val flick = hypot(vx, vy) > 200 && !still
        val to = window.settled(if (flick) c.copy(x = c.x + vx * 0.33f, y = c.y + vy * 0.33f) else c)
        if (hypot(to.x - camera.x, to.y - camera.y) > 0.5f || abs(to.scale - camera.scale) > 0.001f) move(to, slows = true, ms = if (flick) 700 else 350)
        if (to.scale <= window.whole.scale * 1.001f) focus = null
    }

    /** A lead's mark shows its team, again hides it; a chat opens its card. With a team on, any other place hides it; else
     * a project or General zooms to it, a Space's margin to the Space, and the background closes the card. */
    fun tap(at: Pt, chats: Map<String, Agent>) {
        val l = layout ?: return
        val s = camera.scale
        val w = camera.world(at)
        val signs = signs(s, chats)
        // the nearest mark within `reach` of the finger
        fun sign(reach: Float) = signs.filter { w in it.box.grown(reach / s) }.minByOrNull { hypot(it.box.center.x - w.x, it.box.center.y - w.y) }
        sign(4f)?.let { return pick(it.team.id) }
        l.chats.values.firstOrNull { c ->
            c.id in chats && if (c.chip) w in chip(c.center).grown(6 / s) else hypot(c.center.x - w.x, c.center.y - w.y) <= max(12 / s, 9f)
        }?.let { selected = it.id; return }
        sign(10f)?.let { return pick(it.team.id) }
        if (picked != null) return pick(null)
        val region = l.regions.firstOrNull { it.kind != MapLayout.Kind.SPACE && w in it.box } ?: l.regions.firstOrNull { w in it.box }
        if (region != null) zoom(region) else selected = null
    }

    // teams

    fun showTeams(next: List<Team>) {
        teams = next
        if (next.isEmpty()) listing = false
        showTeam(false)
    }

    /** Team opens on the team that shows on the Map, else on that of the chat whose card is open. */
    fun list(on: Boolean) {
        if (on) Team.of(picked ?: selected, teams)?.let { lead = it.id }
        selected = null
        listing = on
    }

    /** The marks of the leads whose chats have their name on the Map (an older one is a dot, without room for it).
     * Zoomed out they shrink less than the Map does, so they can still be read and tapped. */
    fun signs(zoom: Float, chats: Map<String, Agent>): List<LeadSign> = teams.mapNotNull { t ->
        val c = layout?.chats?.get(t.id)?.takeIf { it.chip } ?: return@mapNotNull null
        val a = chats[t.id] ?: return@mapNotNull null
        val k = max(1f, 0.8f / zoom)
        val w = (23 + 6.2f * "${t.helpers.size}".length) * k
        LeadSign(t, MapBox(c.center.x + MapLayout.CHIP_W / 2 - (if (a.houses) 20 else 5) - w, c.center.y - 7.5f * k, w, 15 * k), k)
    }

    /** The team of a tapped mark; the same mark again, or null: the whole Map, back where it was. */
    fun pick(id: String?) {
        val next = if (id == picked) null else id
        if (next == picked) return
        picked = next
        val team = teams.firstOrNull { it.id == next }
        if (team != null) bring(team) else home?.let { (c, f) -> home = null; focus = f; move(c) }
        showTeam(true)
    }

    private fun clearTeam() {
        home = null
        if (picked == null) return
        picked = null
        showTeam(true)
    }

    /** A team partly off screen comes into view, without zooming in; the chats keep their places. */
    private fun bring(team: Team) {
        val box = team.ids.mapNotNull { layout?.chats?.get(it) }.map { if (it.chip) chip(it.center) else MapBox(it.center.x - 10, it.center.y - 10, 20f, 20f) }
            .reduceOrNull(MapBox::union) ?: return
        val now = target ?: camera
        if (now.screen(box) in window.view) return
        // room for the names over the blocks and the lines beside them
        val fit = window.fit(MapBox(box.x - 24, box.y - 40, box.w + 48, box.h + 60)) ?: return
        val view = window.view.center
        val to = if (fit.scale <= now.scale) fit else Camera(now.scale, view.x - box.center.x * now.scale, view.y - box.center.y * now.scale)
        if (home == null) home = now to focus
        focus = null
        touched = true
        move(window.settled(to))
    }

    /** Draws the picked team anew: its helpers, the layout or the pick changed. `turning`: over the one before. */
    private fun showTeam(turning: Boolean) {
        val l = layout
        val t = teams.firstOrNull { it.id == picked }
        if (l == null || t == null || t.id !in l.chats) {
            picked = null
            linesJob?.cancel()
            linesOf = null
            if (shown != null) show(null, turning)
            return
        }
        val zoom = window.whole.scale
        val key = Triple(t.ids, l, zoom)
        if (key == linesOf) return
        linesOf = key
        linesJob?.cancel()
        linesJob = scope?.launch {
            val routes = withContext(Dispatchers.Default) { MapLanes.of(l, zoom).routes(t.id, t.helpers.map { it.id }) }
            show(ShownTeam(t.id, t.ids, t.ids.mapNotNullTo(mutableSetOf()) { l.chats[it]?.regionId }, path(routes.values)), turning)
        }
    }

    private fun show(next: ShownTeam?, turning: Boolean) {
        before = shown
        shown = next
        turnJob?.cancel()
        turn = 1f
        if (!turning || still || before?.lead == next?.lead) return
        turn = 0f
        turnJob = scope?.launch { frames(220) { turn = ease(it) } }
    }

    /** The lines with round corners. */
    private fun path(lines: Collection<List<Pt>>) = Path().apply {
        for (pts in lines) {
            if (pts.size < 2) continue
            moveTo(pts[0].x, pts[0].y)
            for (i in 1..<pts.size - 1) {
                val (a, p, b) = Triple(pts[i - 1], pts[i], pts[i + 1])
                val (da, db) = hypot(p.x - a.x, p.y - a.y) to hypot(b.x - p.x, b.y - p.y)
                val r = minOf(7f, da / 2, db / 2)
                lineTo(p.x + (a.x - p.x) / da * r, p.y + (a.y - p.y) / da * r)
                quadraticTo(p.x, p.y, p.x + (b.x - p.x) / db * r, p.y + (b.y - p.y) / db * r)
            }
            lineTo(pts.last().x, pts.last().y)
        }
    }

    // what steps back

    /** Whether a region is outside the one zoomed into. */
    fun faded(r: MapLayout.Region): Boolean {
        val f = focus ?: return false
        if (shown?.regions?.contains(r.id) == true) return false
        // the region itself, a Space's blocks, and the Space around a block
        return r.id != f && f != "S:${r.spaceId}" && r.id != "S:${layout?.region(f)?.spaceId}"
    }

    /** How bright a chat is: less when it is not in the team that shows, or without one outside the region zoomed into. */
    fun level(c: MapLayout.Chat, spaceId: String?): Float {
        fun of(team: ShownTeam?): Float {
            val f = focus
            val back = if (team != null) c.id !in team.ids else if (f == null) false else if (f.startsWith("S:")) f != "S:$spaceId" else c.regionId != f
            return if (back) 0.22f else 1f
        }
        val now = of(shown)
        return if (turn >= 1) now else of(before).let { it + (now - it) * turn }
    }

    /** Where a chat is drawn now. */
    fun at(c: MapLayout.Chat): Pt {
        val g = glide
        val was = from[c.id]
        return if (g >= 1 || was == null) c.center else Pt(was.x + (c.center.x - was.x) * g, was.y + (c.center.y - was.y) * g)
    }

    companion object {
        fun chip(c: Pt) = MapBox(c.x - MapLayout.CHIP_W / 2, c.y - MapLayout.CHIP_H / 2, MapLayout.CHIP_W, MapLayout.CHIP_H)
        private fun ease(t: Float) = if (t < 0.5f) 4 * t * t * t else 1 - (-2 * t + 2).pow(3) / 2
    }
}
