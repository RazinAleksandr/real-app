// What the Map shows and from where (ios/Real/MapView.swift): the camera that fits the Map, keeps it on the screen and
// springs back at its edges; which chats a time window shows; a chat's state and age as the Map writes them.
package realkit

import java.time.Instant
import java.time.ZoneId
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sign

/** world → screen: `p * scale + (x, y)` */
data class Camera(val scale: Float = 1f, val x: Float = 0f, val y: Float = 0f) {
    fun screen(p: Pt) = Pt(p.x * scale + x, p.y * scale + y)
    fun screen(b: MapBox) = MapBox(b.x * scale + x, b.y * scale + y, b.w * scale, b.h * scale)
    fun world(p: Pt) = Pt((p.x - x) / scale, (p.y - y) / scale)
    /** Zoomed to `s`; the point `p` of the screen stays where it is. */
    fun zoomed(s: Float, p: Pt) = (s / scale).let { k -> Camera(s, p.x - (p.x - x) * k, p.y - (p.y - y) * k) }
    fun mix(b: Camera, t: Float) = Camera(scale + (b.scale - scale) * t, x + (b.x - x) * t, y + (b.y - y) * t)
}

/** The screen the Map is on, in dp, and the Map's own size (world). */
/** `top`: the height of the controls over it, with room for a Space’s name under them. */
class MapWindow(val width: Float, val height: Float, private val bounds: MapBox, top: Float = 72f) {
    /** Where the Map has to stay. */
    val view = MapBox(10f, top, max(0f, width - 20), max(0f, height - top - 12))

    fun fit(b: MapBox): Camera? {
        if (b.w <= 0 || b.h <= 0 || view.w <= 0 || view.h <= 0) return null
        val s = minOf(view.w / b.w, view.h / b.h, READ_ZOOM)
        return Camera(s, view.center.x - b.center.x * s, view.center.y - b.center.y * s)
    }

    val whole = fit(bounds) ?: Camera()

    /** Two fingers may pass the limits a little; `settled` brings the zoom back. */
    fun pinched(scale: Float) = scale.coerceIn(whole.scale * 0.5f, MAX_ZOOM * 1.4f)

    /** The camera nearest to `c` that keeps the Map on screen, as a scrolling list keeps its content: zoomed out to the
     * whole Map it is the whole Map; a side smaller than the screen stays inside it, a larger one leaves no gap. */
    fun settled(c: Camera): Camera {
        val s = c.scale.coerceIn(whole.scale, max(whole.scale, MAX_ZOOM))
        if (s <= whole.scale * 1.001f) return whole
        val cam = if (s == c.scale) c else c.zoomed(s, Pt(width / 2, height / 2))
        val r = cam.screen(bounds)
        return cam.copy(x = cam.x + pull(r.x, r.right, view.x, view.right), y = cam.y + pull(r.y, r.bottom, view.y, view.bottom))
    }

    /** Past the edge the Map follows the fingers less and less. */
    fun banded(c: Camera): Camera {
        val r = c.screen(bounds)
        val dx = pull(r.x, r.right, view.x, view.right)
        val dy = pull(r.y, r.bottom, view.y, view.bottom)
        return c.copy(x = c.x + dx + band(-dx, width), y = c.y + dy + band(-dy, height))
    }

    private fun band(d: Float, size: Float) = if (d == 0f || size <= 0) 0f else (1 - 1 / (abs(d) * 0.55f / size + 1)) * size * sign(d)

    private fun pull(lo: Float, hi: Float, a: Float, b: Float) =
        if (hi - lo <= b - a) { if (lo < a) a - lo else if (hi > b) b - hi else 0f } else if (lo > a) a - lo else if (hi < b) b - hi else 0f

    companion object {
        /** A tap zooms in to where the chats read well, no further. */
        const val READ_ZOOM = 1.3f
        const val MAX_ZOOM = 3f
    }
}

/** Which chats the Map shows; pinned, working and waiting chats always show. */
enum class MapRange(val title: String) {
    TODAY("Today"), WEEK("7 days"), MONTH("30 days"), ALL("All time");

    fun includes(a: Agent, now: Double, zone: ZoneId = ZoneId.systemDefault()): Boolean {
        if (this == ALL || a.pinned == true || a.status == "working" || a.status == "needs_input") return true
        val t = a.lastActive ?: 0.0
        return when (this) {
            TODAY -> t >= Instant.ofEpochMilli(now.toLong()).atZone(zone).toLocalDate().atStartOfDay(zone).toInstant().toEpochMilli()
            WEEK -> now - t <= 7 * DAY
            else -> now - t <= 30 * DAY
        }
    }
}

private const val DAY = 86_400_000.0

/** A chat's state on the Map: an idle session nobody can attach to is off, as a stopped one. */
enum class MapState { WORKING, NEEDS, FAILED, OPEN, ELSEWHERE, OFF }

val Agent.mapState get() = when (status) {
    "working" -> MapState.WORKING
    "needs_input" -> MapState.NEEDS
    "failed" -> MapState.FAILED
    "live_elsewhere" -> MapState.ELSEWHERE
    "idle" -> if (attachable == false) MapState.OFF else MapState.OPEN
    else -> MapState.OFF
}

/** Runs in the Space's folder though it is about a project: its chip has a house. */
val Agent.houses get() = runsIn == "root" && projectId != null

/** "now", "5m", "3h", "2d", "3w", "2mo" */
fun mapAge(ms: Double?, now: Double): String {
    val s = ((now - (ms ?: return "")) / 1000).coerceAtLeast(0.0).toLong()
    return when {
        s < 60 -> "now"
        s < 3600 -> "${s / 60}m"
        s < 86_400 -> "${s / 3600}h"
        s < 14 * 86_400 -> "${s / 86_400}d"
        s < 60 * 86_400 -> "${s / (7 * 86_400)}w"
        else -> "${s / (30 * 86_400)}mo"
    }
}

/** Older chats that are not running fade with age: 1 to 0.5. */
fun mapRecency(ms: Double?, now: Double): Float {
    val days = (now - (ms ?: 0.0)) / DAY
    return when { days < 1 -> 1f; days < 3 -> 0.9f; days < 7 -> 0.8f; days < 14 -> 0.7f; days < 30 -> 0.6f; else -> 0.5f }
}
