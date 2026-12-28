// The Map's drawing (ios/Real/MapView.swift): regions, chats, a team's lines and marks, and the names over them. Three
// layers, so that a blink redraws only the blinking dots and a finger only what moves. A name is measured once and drawn
// at any zoom.
package local.real.phone

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculateCentroidSize
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.PointMode
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.VectorPath
import androidx.compose.ui.graphics.vector.toPath
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFontFamilyResolver
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextMotion
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlinx.coroutines.delay
import realkit.Agent
import realkit.MapBox
import realkit.MapLayout
import realkit.MapState as Status
import realkit.Pt
import realkit.Space
import realkit.houses
import realkit.mapAge
import realkit.mapRecency
import realkit.mapState

/** The Map's status colours (web styles.css), dark and light. */
private fun mapColor(s: Status, dark: Boolean) = Color(
    when (s) {
        Status.WORKING -> if (dark) 0xFF3794FF else 0xFF268BD2
        Status.NEEDS -> if (dark) 0xFFCCA700 else 0xFFB58900
        Status.FAILED -> if (dark) 0xFFF14C4C else 0xFFDC322F
        Status.OPEN, Status.ELSEWHERE -> if (dark) 0xFF3FB950 else 0xFF6C9A00
        Status.OFF -> if (dark) 0xFF737373 else 0xFF93A1A1
    },
)

private fun halo(s: Status, dark: Boolean) = when (s) {
    Status.OPEN, Status.ELSEWHERE -> if (dark) 0.24f else 0.2f
    Status.WORKING -> 0.26f
    Status.NEEDS -> 0.36f
    else -> 0f
}

private val Status.blinks get() = this == Status.WORKING || this == Status.NEEDS

/** 1 = bright, 0 = the dim half of a blink: working every 1.2 s, needs input every 0.8 s. */
private fun blink(s: Status, ms: Long): Float {
    val period = if (s == Status.WORKING) 1200 else 800
    return 0.5f + 0.5f * cos(2 * PI * (ms % period) / period).toFloat()
}

/** Measured words, kept: a zoom draws the same ones larger. */
private class Lettering(private val measurer: TextMeasurer) {
    private val kept = HashMap<Any, TextLayoutResult>()

    /** One line; `width` in the measurer's pixels, cut with an ellipsis. */
    fun of(text: String, style: TextStyle, width: Int = Constraints.Infinity): TextLayoutResult = kept.getOrPut(Triple(text, style, width)) {
        if (kept.size > 2_000) kept.clear()
        measurer.measure(text, style, TextOverflow.Ellipsis, softWrap = false, maxLines = 1, constraints = Constraints(maxWidth = width))
    }

    /** As wide as it is, or cut to `room`, in steps, so a slow zoom does not measure it anew at every frame. */
    fun fitted(text: String, style: TextStyle, room: Float, step: Int): TextLayoutResult {
        val whole = of(text, style)
        return if (whole.size.width <= room) whole else of(text, style, max(1, (room / step).toInt()) * step)
    }
}

/** The world's words are measured at this many pixels a unit. */
private const val FINE = 4f
private fun world(size: Double, weight: FontWeight = FontWeight.Normal) = TextStyle(fontSize = size.sp, fontWeight = weight, textMotion = TextMotion.Animated)
private val NAME = world(11.0, FontWeight.Medium)
private val AGE = world(10.0).copy(fontFeatureSettings = "tnum")
private val COUNT = world(10.0, FontWeight.SemiBold)
private val DOT_NAME = world(5.5)

/** A chat as drawn. */
private class Mark(val chat: MapLayout.Chat, val agent: Agent, now: Double) {
    val status = agent.mapState
    val age = mapAge(agent.lastActive, now)
    val fade = if (!chat.chip && status == Status.OFF) mapRecency(agent.lastActive, now) else 1f
}

@Composable
fun MapCanvas(state: MapState, chats: Map<String, Agent>, spaces: List<Space>, description: String) {
    val p = palette
    val density = LocalDensity.current
    val now = LocalNow.current.toDouble()
    val resolver = LocalFontFamilyResolver.current
    // names of regions keep their size at any zoom and grow with the system's font a little; a chat's grows with the zoom
    val labels = remember(density, resolver) { Lettering(TextMeasurer(resolver, Density(density.density, min(density.fontScale, 1.3f)), LayoutDirection.Ltr, 0)) }
    val names = remember(resolver) { Lettering(TextMeasurer(resolver, Density(FINE), LayoutDirection.Ltr, 0)) }
    val layout = state.layout ?: return
    val marks = remember(layout, chats, now) { layout.chats.values.mapNotNull { c -> chats[c.id]?.let { Mark(c, it, now) } } }
    val needs = remember(chats) { chats.values.filter { it.status == "needs_input" }.groupingBy { it.spaceId }.eachCount() }
    val accents = remember(spaces, p) { spaces.associate { it.id to p.space(it.id, spaces) } }
    val house = remember { (Icons.home.root.first() as VectorPath).pathData.toPath() }
    val latest by rememberUpdatedState(chats)

    Box(
        Modifier.fillMaxSize().clipToBounds().semantics { contentDescription = description }
            .pointerInput(state) { fingers(state) { latest } },
    ) {
        Box(Modifier.fillMaxSize().graphicsLayer().dotGrid(p.text.copy(alpha = 0.07f)))
        Canvas(Modifier.fillMaxSize().graphicsLayer()) {
            Drawing(this, state, p, accents).run {
                inWorld {
                    regions(layout)
                    lines()
                    val signs = state.signs(zoom, chats).associateBy { it.team.id }
                    for (m in marks) if (m.chat.chip) chip(m, signs[m.chat.id], names, house) else dot(m, names)
                }
                for (r in layout.regions) label(r, needs[r.spaceId] ?: 0, labels)
            }
        }
        val blinking = marks.filter { it.status.blinks }
        var beat by remember { mutableLongStateOf(0) }
        // 20 times a second is smooth for a slow blink, and lets the phone rest between
        LaunchedEffect(blinking.isEmpty(), state.still) { while (blinking.isNotEmpty() && !state.still) { delay(50); beat = withFrameMillis { it } } }
        Canvas(Modifier.fillMaxSize().graphicsLayer()) {
            Drawing(this, state, p, accents).run { inWorld { for (m in blinking) status(m, if (state.still) 1f else blink(m.status, beat)) } }
        }
    }
}

/** One or two fingers move the Map while they zoom it; a touch that does not move is a tap. */
private suspend fun PointerInputScope.fingers(state: MapState, chats: () -> Map<String, Agent>) = awaitEachGesture {
    val down = awaitFirstDown()
    val caught = state.catch()
    val speed = VelocityTracker()
    var travel = Offset.Zero
    var spread = 1f
    var moving = false
    val slop = viewConfiguration.touchSlop
    speed.addPosition(down.uptimeMillis, travel)
    while (true) {
        val e = awaitPointerEvent()
        val pressed = e.changes.any { it.pressed }
        if (e.changes.any { it.isConsumed }) { if (moving || caught) state.release(0f, 0f); return@awaitEachGesture }
        if (!pressed) {
            val v = speed.calculateVelocity()
            when {
                moving -> state.release(v.x.toDp().value, v.y.toDp().value)
                caught -> state.release(0f, 0f)
                e.changes[0].uptimeMillis - down.uptimeMillis < viewConfiguration.longPressTimeoutMillis -> down.position.let { state.tap(Pt(it.x.toDp().value, it.y.toDp().value), chats()) }
            }
            return@awaitEachGesture
        }
        val pan = e.calculatePan()
        val zoom = e.calculateZoom()
        travel += pan
        speed.addPosition(e.changes[0].uptimeMillis, travel)
        if (!moving) {
            spread *= zoom
            if (travel.getDistance() <= slop && abs(1 - spread) * e.calculateCentroidSize() <= slop) continue
            moving = true
        }
        val at = e.calculateCentroid()
        if (at != Offset.Unspecified) state.moveBy(Pt(at.x.toDp().value, at.y.toDp().value), zoom, pan.x.toDp().value, pan.y.toDp().value)
        e.changes.forEach { if (it.positionChanged()) it.consume() }
    }
}

/** The dot grid, fixed to the screen. */
private fun Modifier.dotGrid(color: Color) = drawWithCache {
    val step = 22.dp.toPx()
    val (w, h) = size
    val points = buildList { var y = step / 2; while (y < h) { var x = step / 2; while (x < w) { add(Offset(x, y)); x += step }; y += step } }
    onDrawBehind { drawPoints(points, PointMode.Points, color, 1.2.dp.toPx()) }
}

private class Drawing(val on: DrawScope, val state: MapState, val p: Palette, val accents: Map<String, Color>) {
    val cam = state.camera
    val zoom = cam.scale
    private val dark = p.dark
    /** What the screen shows of the world. */
    private val view = on.run { MapBox(-cam.x / zoom, -cam.y / zoom, size.width / density / zoom, size.height / density / zoom) }

    /** A line of this many dp at any zoom. */
    private fun line(dp: Float) = Stroke(dp / zoom)
    private fun accent(id: String) = accents[id] ?: p.secondary

    inline fun inWorld(draw: () -> Unit) = on.withTransform({
        translate(cam.x * on.density, cam.y * on.density)
        scale(zoom * on.density, zoom * on.density, Offset.Zero)
    }) { draw() }

    /** World words: `x` is their left end, or right one, `y` their middle (or top). */
    private fun words(t: TextLayoutResult, x: Float, y: Float, color: Color, alpha: Float, align: Float = 0f, top: Boolean = false) = on.withTransform({
        translate(x - t.size.width / FINE * align, if (top) y else y - t.size.height / FINE / 2)
        scale(1 / FINE, 1 / FINE, Offset.Zero)
    }) { drawText(t, color, alpha = alpha) }

    /** Spaces under their blocks. */
    fun regions(layout: MapLayout.Model) = on.run {
        val dashes = Stroke(1 / zoom, pathEffect = PathEffect.dashPathEffect(floatArrayOf(4 / zoom, 3 / zoom)))
        for (r in layout.regions) {
            if (!r.box.meets(view)) continue
            val fade = if (state.faded(r)) 0.35f else 1f
            val (radius, fill, border) = when (r.kind) {
                MapLayout.Kind.SPACE -> Triple(18f, if (dark) 0.045f else 0.06f, if (dark) 0.26f else 0.34f)
                MapLayout.Kind.PROJECT -> Triple(10f, if (dark) 0.085f else 0.1f, if (dark) 0.18f else 0.24f)
                MapLayout.Kind.GENERAL -> Triple(10f, if (dark) 0.025f else 0.035f, if (dark) 0.38f else 0.45f)
            }
            val at = Offset(r.box.x, r.box.y)
            val size = Size(r.box.w, r.box.h)
            drawRoundRect(accent(r.spaceId), at, size, CornerRadius(radius), alpha = fill * fade)
            drawRoundRect(accent(r.spaceId), at, size, CornerRadius(radius), if (r.kind == MapLayout.Kind.GENERAL) dashes else line(1f), border * fade)
            // the Space root's anchor in its General header
            if (r.kind == MapLayout.Kind.GENERAL && MapLayout.HEAD * zoom >= 19) layout.hubs[r.spaceId]?.let { drawRoundRect(accent(r.spaceId), Offset(it.x - 5, it.y - 5), Size(10f, 10f), CornerRadius(3f), alpha = 0.9f * fade) }
        }
    }

    /** The picked team's lines, under the chats; they come back once the chats have moved. */
    fun lines() {
        val turn = state.turn
        if (turn < 1) state.before?.let { lines(it, 1 - turn) }
        state.shown?.let { lines(it, turn * state.glide * state.glide) }
    }

    private fun lines(team: ShownTeam, alpha: Float) = on.run {
        val w = (1.4f * zoom).coerceIn(1.2f, 2f)
        drawPath(team.lines, p.page, alpha, Stroke((w + 2.6f) / zoom, cap = StrokeCap.Round, join = StrokeJoin.Round))
        drawPath(team.lines, p.secondary, alpha, Stroke(w / zoom, cap = StrokeCap.Round, join = StrokeJoin.Round))
    }

    /** A chat new on the Map comes in as the others move. */
    private fun alpha(m: Mark) = state.level(m.chat, m.agent.spaceId) * if (state.glide < 1 && m.chat.id !in state.from) state.glide else 1f

    fun chip(m: Mark, sign: LeadSign?, names: Lettering, house: Path) = on.run {
        val c = state.at(m.chat)
        val b = MapState.chip(c)
        if (!b.meets(view)) return@run
        val a = alpha(m)
        val color = mapColor(m.status, dark)
        val at = Offset(b.x, b.y)
        val size = Size(b.w, b.h)
        val round = CornerRadius(6f)
        if (m.status == Status.NEEDS) drawRoundRect(color, at, size, round, alpha = (if (dark) 0.1f else 0.12f) * a)
        else drawRoundRect(p.text, at, size, round, alpha = (if (dark) 0.06f else 0.055f) * a)
        when (m.status) {
            Status.NEEDS -> drawRoundRect(color, at, size, round, line(1f), 0.75f * a)
            Status.WORKING, Status.FAILED -> drawRoundRect(color, at, size, round, line(1f), 0.5f * a)
            else -> drawRoundRect(p.text, at, size, round, line(1f), (if (dark) 0.1f else 0.13f) * a)
        }
        if (state.selected == m.chat.id) {
            val o = b.grown(2.5f / zoom)
            drawRoundRect(p.text, Offset(o.x, o.y), Size(o.w, o.h), CornerRadius(6 + 2.5f / zoom), line(2f), 0.85f)
        }
        if (!m.status.blinks) status(m, 1f)
        if (zoom >= 0.5f) {
            val left = b.x + 22
            val houses = m.agent.houses
            // a lead's mark stands in place of the age
            val age = if (sign == null && m.age.isNotEmpty()) names.of(m.age, AGE) else null
            val ageEnd = b.right - if (houses) 21 else 8
            val end = sign?.let { it.box.x + c.x - m.chat.center.x - 3 } ?: (ageEnd - (age?.let { it.size.width / FINE } ?: 0f) - 6)
            words(names.fitted(m.agent.title, NAME, (end - left) * FINE, 16), left, c.y, p.text, (if (m.status == Status.OFF) 0.75f else 1f) * a)
            if (age != null) words(age, ageEnd, c.y, p.secondary, a, align = 1f)
            if (houses) withTransform({ translate(b.right - 15, c.y - 5); scale(10 / 16f, 10 / 16f, Offset.Zero) }) { drawPath(house, p.secondary, a, Stroke(1.3f, cap = StrokeCap.Round, join = StrokeJoin.Round)) }
        }
        if (sign != null) withTransform({ translate(c.x - m.chat.center.x, c.y - m.chat.center.y) }) { sign(sign, state.picked == m.chat.id, a, names) }
    }

    fun dot(m: Mark, names: Lettering) = on.run {
        val c = state.at(m.chat)
        if (!MapBox(c.x - 26, c.y - 10, 52f, 26f).meets(view)) return@run
        if (state.selected == m.chat.id) drawCircle(p.text, 4.5f + 4 / zoom, Offset(c.x, c.y), 0.85f, line(2f))
        if (!m.status.blinks) status(m, 1f)
        // as wide as its place in the grid: two names never run into each other
        if (zoom >= 1.8f) words(names.fitted(m.agent.title, DOT_NAME, 24 * FINE, 16), c.x, c.y + 6.5f, p.secondary, alpha(m), align = 0.5f, top = true)
    }

    /** A status dot with its halo; "off" is a hollow ring. */
    fun status(m: Mark, pulse: Float) = on.run {
        val c = state.at(m.chat)
        val at = Offset(if (m.chat.chip) c.x - MapLayout.CHIP_W / 2 + 11 else c.x, c.y)
        if (!MapBox(at.x - 8, at.y - 8, 16f, 16f).meets(view)) return@run
        val r = if (m.chat.chip) 4f else 4.5f
        val a = alpha(m) * m.fade
        val color = mapColor(m.status, dark)
        if (m.status == Status.OFF) return@run drawCircle(color, r - 0.65f / zoom, at, a, line(1.3f))
        val glow = halo(m.status, dark)
        if (glow > 0) drawCircle(color, r + max(2 / zoom, r * 0.64f), at, glow * a * (0.15f + 0.85f * pulse))
        drawCircle(color, r, at, a * (0.22f + 0.78f * pulse))
        if (m.status == Status.ELSEWHERE) drawCircle(color, r + 1.8f / zoom, at, 0.8f * a, line(1.2f))
    }

    /** The mark: one point that parts in two (web HubSign), and the number of helpers; filled while its team shows. */
    private fun sign(s: LeadSign, isOn: Boolean, a: Float, names: Lettering) = on.run {
        val ink = if (isOn) p.page else p.text
        withTransform({ translate(s.box.x, s.box.y); scale(s.scale, s.scale, Offset.Zero) }) {
            val size = Size(s.box.w / s.scale, 15f)
            drawRoundRect(p.page, Offset.Zero, size, CornerRadius(7.5f), alpha = a)
            drawRoundRect(p.text, Offset.Zero, size, CornerRadius(7.5f), alpha = (if (isOn) 1f else 0.16f) * a)
            drawPath(FORK, ink, a, Stroke(1.1f))
            drawCircle(ink, 1.7f, Offset(6f, 7.5f), a)
            drawCircle(ink, 1.3f, Offset(13.8f, 4.2f), a)
            drawCircle(ink, 1.3f, Offset(13.8f, 10.8f), a)
        }
        words(names.of("${s.team.helpers.size}", COUNT.copy(fontSize = COUNT.fontSize * s.scale)), s.box.x + 18 * s.scale, s.box.center.y, ink, a)
    }

    // names, in dp: inside the header when there is room, otherwise just above the region

    fun label(r: MapLayout.Region, needs: Int, words: Lettering) = on.run {
        val b = cam.screen(r.box)
        if (!r.box.grown(26 / zoom).meets(view)) return@run
        val a = if (state.faded(r)) 0.35f else 1f
        if (r.kind == MapLayout.Kind.SPACE) spaceLabel(r, b, needs, words, a) else blockLabel(r, b, words, a)
    }

    private fun text(t: TextLayoutResult, x: Float, middle: Float, color: Color, a: Float) = on.run { drawText(t, color, Offset(x.dp.toPx(), middle.dp.toPx() - t.size.height / 2f), a) }
    private fun width(t: TextLayoutResult) = t.size.width / on.density
    private fun square(color: Color, x: Float, middle: Float, side: Float, radius: Float, a: Float) = on.run {
        drawRoundRect(color, Offset(x.dp.toPx(), (middle - side / 2).dp.toPx()), Size(side.dp.toPx(), side.dp.toPx()), CornerRadius(radius.dp.toPx()), alpha = a)
    }

    private fun spaceLabel(r: MapLayout.Region, b: MapBox, needs: Int, words: Lettering, a: Float) = on.run {
        if (b.w < 60) return@run
        val inside = MapLayout.SPACE_HEAD * zoom >= 30
        val middle = if (inside) b.y + MapLayout.SPACE_HEAD * zoom / 2 else b.y - 14
        val count = if (b.w >= 200) words.of("${r.count}", Type.small) else null
        val badge = if (needs > 0) words.of("$needs", BADGE) else null
        val pill = badge?.let { max(15f, width(it) + 10) } ?: 0f
        var x = b.x + 14
        val room = b.w - 28 - 15 - (count?.let { width(it) + 6 } ?: 0f) - if (badge != null) pill + 6 else 0f
        square(accent(r.spaceId), x, middle, 9f, 3f, a)
        x += 15
        val title = words.fitted(r.title, (if (b.w < 360) Type.note else Type.sub).copy(fontWeight = FontWeight.SemiBold), room.dp.toPx(), 24)
        text(title, x, middle, p.text, a)
        x += width(title) + 6
        if (count != null) { text(count, x, middle, p.secondary, a); x += width(count) + 6 }
        if (badge != null) {
            val h = max(15f, badge.size.height / density + 1)
            drawRoundRect(mapColor(Status.NEEDS, dark), Offset(x.dp.toPx(), (middle - h / 2).dp.toPx()), Size(pill.dp.toPx(), h.dp.toPx()), CornerRadius(h.dp.toPx() / 2), alpha = a)
            text(badge, x + (pill - width(badge)) / 2, middle, Color(0xFF1F1F1F), a)
        }
    }

    private fun blockLabel(r: MapLayout.Region, b: MapBox, words: Lettering, a: Float) = on.run {
        val general = r.kind == MapLayout.Kind.GENERAL
        if (MapLayout.HEAD * zoom >= 19 && b.w >= 58 && b.h >= 28) {
            val middle = b.y + MapLayout.HEAD * zoom / 2
            var x = b.x + (if (general) 26 else 10) * zoom
            val count = words.of("${r.count}", BLOCK_COUNT)
            if (!general) { square(accent(r.spaceId), x, middle, 7f, 2f, a); x += 12 }
            val title = words.fitted(r.title, BLOCK, (b.right - 8 - x - 5 - width(count)).dp.toPx(), 24)
            text(title, x, middle, p.text, a)
            text(count, x + width(title) + 5, middle, p.secondary, a)
        } else if (b.w >= 30) {
            val title = words.fitted(r.title, SMALL, (b.w - 16).dp.toPx(), 12)
            val h = title.size.height / density + 1
            drawRoundRect(p.page, Offset((b.x + 6).dp.toPx(), (b.y - h / 2).dp.toPx()), Size((width(title) + 8).dp.toPx(), h.dp.toPx()), CornerRadius(h.dp.toPx() / 2), alpha = 0.9f * a)
            text(title, b.x + 10, b.y, accent(r.spaceId), a)
        }
    }

    private companion object {
        val FORK = Path().apply {
            moveTo(6.4f, 7.5f); lineTo(9.6f, 7.5f)
            moveTo(13.4f, 4.2f); lineTo(11.4f, 4.2f); quadraticTo(9.6f, 4.2f, 9.6f, 6f); lineTo(9.6f, 9f); quadraticTo(9.6f, 10.8f, 11.4f, 10.8f); lineTo(13.4f, 10.8f)
        }
        val BADGE = TextStyle(fontSize = 10.sp, fontWeight = FontWeight.Bold)
        val BLOCK = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
        val BLOCK_COUNT = TextStyle(fontSize = 11.sp)
        val SMALL = TextStyle(fontSize = 9.sp, fontWeight = FontWeight.SemiBold)
    }
}
