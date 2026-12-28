// The proactive layer on screen (ios/Real/ProactiveViews.swift): the orb at the top of the home, its sheet (the moments
// waiting, each Space's level, quiet hours, what comes later and what was answered), and a moment's card over the message
// field of its chat. Nothing is sent without the Yes.
package local.real.phone

import android.provider.Settings
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import java.util.Locale
import kotlin.math.roundToInt
import kotlinx.coroutines.launch
import realkit.LaterChoice
import realkit.Moment
import realkit.MomentAnswer
import realkit.MomentPlan
import realkit.Proactive
import realkit.ProactiveLevel
import realkit.Space

// the orb

/** The sphere. It moves only while a look runs (with animations off an arc around it says so); the state is also in the
 * words next to it or in its button's label. */
@Composable
fun Orb(state: Proactive.Orb = Proactive.Orb.HAS, size: Dp = 22.dp, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val still = remember { Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f }
    val looking = state == Proactive.Orb.LOOKING
    val turn = if (looking && !still) rememberInfiniteTransition(label = "orb").animateFloat(0f, 360f, infiniteRepeatable(tween(2_400, easing = LinearEasing)), label = "turn").value else 0f
    val hues = palette.orb
    val grey = palette.secondary
    Box(modifier.size(size).clearAndSetSemantics {}, contentAlignment = Alignment.Center) {
        Canvas(Modifier.size(size)) {
            val d = this.size.minDimension
            fun sphere(r: Float, colors: List<Color>, alpha: Float) {
                rotate(turn) { drawCircle(Brush.sweepGradient(colors + colors[0], center), r, alpha = alpha) }
                // light from the upper left, shade at the lower right: a ball, not a disc
                val o = Offset(center.x - r + 2 * r * 0.34f, center.y - r + 2 * r * 0.28f)
                drawCircle(Brush.radialGradient(0f to Color.White.copy(alpha = 0.75f), 0.4f to Color.White.copy(alpha = 0.1f), 1f to Color.Black.copy(alpha = 0.28f), center = o, radius = 2 * r * 0.75f), r, alpha = alpha)
            }
            when (state) {
                Proactive.Orb.OFF -> {
                    val w = maxOf(1.2.dp.toPx(), d * 0.09f)
                    drawCircle(grey, d / 2 - w / 2, style = Stroke(w))
                    drawCircle(grey.copy(alpha = 0.35f), d * 0.16f)
                }
                Proactive.Orb.LOOKING -> if (still) {
                    sphere(d * 0.34f, hues, 1f)
                    val w = maxOf(1.2.dp.toPx(), d * 0.08f)
                    drawArc(hues[1], -90f, 252f, false, Offset(w / 2, w / 2), androidx.compose.ui.geometry.Size(d - w, d - w), style = Stroke(w))
                } else sphere(d / 2, hues, 1f)
                Proactive.Orb.QUIET -> sphere(d / 2, hues, 0.75f)
                Proactive.Orb.HAS -> {
                    drawCircle(Brush.radialGradient(0.6f to hues[1].copy(alpha = 0.5f), 1f to Color.Transparent, center = center, radius = d * 0.72f), d * 0.72f)
                    sphere(d / 2, hues, 1f)
                }
                Proactive.Orb.PAUSED -> sphere(d / 2, listOf(grey, grey), 0.7f)
            }
        }
        if (state == Proactive.Orb.PAUSED && size >= 18.dp) Glyph(Icons.moon, size * 0.55f, Color.White)
    }
}

/** Dimmed without a layer of its own: a layer cuts the orb's glow into a square. */
private fun Modifier.dim(on: Boolean) = graphicsLayer { alpha = if (on) 0.45f else 1f; compositingStrategy = CompositingStrategy.ModulateAlpha }

private fun words(state: Proactive.Orb, n: Int) = when (state) {
    Proactive.Orb.OFF -> "Off"
    Proactive.Orb.LOOKING -> if (n > 0) "${plural(n, "moment")} for you. Looking at your chats" else "Looking at your chats"
    Proactive.Orb.HAS -> "${plural(n, "moment")} for you"
    Proactive.Orb.PAUSED -> "Quiet hours"
    Proactive.Orb.QUIET -> "Nothing waits for you"
}

/** The one entry point: the orb at the top of the home, with how many moments wait. Not there at all when no computer has
 * a proactive layer; dimmed while they are away. */
@Composable
fun OrbButton() {
    val store = LocalModel.current.proactive
    val p = store.picture ?: return
    val state = p.orb(LocalNow.current)
    val n = p.waiting.size
    val away = store.away(null)
    val says = if (away) store.awayTitle else words(state, n)
    Row(
        Modifier.heightIn(min = 48.dp).clip(CircleShape).clickable(role = Role.Button, onClickLabel = "Show what Real noticed and how much it looks") { store.showing = true }
            .clearAndSetSemantics { contentDescription = "Proactive"; stateDescription = says; liveRegion = LiveRegionMode.Polite }.dim(away).padding(horizontal = 13.dp),
        Arrangement.spacedBy(6.dp), Alignment.CenterVertically,
    ) {
        Orb(state)
        if (n > 0) Words("$n", Type.body.copy(fontWeight = FontWeight.SemiBold, fontFeatureSettings = "tnum"), lines = 1)
    }
}

// the sheet

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ProactiveSheet() {
    val model = LocalModel.current
    val store = model.proactive
    val p = store.picture ?: return
    if (!store.showing) return
    ModalBottomSheet({ store.showing = false }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = p.waiting.isNotEmpty()), containerColor = if (palette.dark) palette.card else palette.ground) {
        Raised { SheetContent(p) }
    }
}

@Composable
private fun Section(title: String?, footer: String? = null, content: @Composable ColumnScope.() -> Unit) = Column(Modifier.padding(horizontal = 16.dp).padding(bottom = 18.dp)) {
    if (title != null) Words(title, Type.sub.copy(fontWeight = FontWeight.SemiBold), Modifier.padding(horizontal = 14.dp).padding(bottom = 7.dp).semantics { heading() }, palette.secondary)
    Card(content = content)
    if (footer != null) Words(footer, Type.note, Modifier.padding(horizontal = 14.dp).padding(top = 7.dp), palette.secondary)
}

@Composable
private fun SheetContent(p: Proactive) {
    val model = LocalModel.current
    val store = model.proactive
    val now = LocalNow.current
    val times = times
    val spaces = model.spaces.filter { !it.isOther && store.covers(it.id) }
    var open by rememberSaveable { mutableStateOf(p.startSpace(spaces.map { it.id }, model.homeSpace.ifEmpty { null })) }
    var error by remember { mutableStateOf<String?>(null) }
    val looked = remember { mutableStateMapOf<String, String>() }
    var commenting by remember { mutableStateOf<Moment?>(null) }
    var idea by rememberSaveable { mutableStateOf<String?>(null) }
    val state = p.orb(now)
    val away = store.away(null)
    Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Words("Proactive", Type.title, Modifier.weight(1f).semantics { heading() })
        IconButton(Icons.close, "Close", tint = palette.text) { store.showing = false }
    }
    Column(Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding()) {
        Row(Modifier.padding(horizontal = 20.dp).padding(top = 6.dp, bottom = 20.dp).semantics(mergeDescendants = true) {}, Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
            Orb(state, 38.dp, Modifier.dim(away))
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Words(if (away) store.awayTitle else words(if (p.waiting.isEmpty()) state else Proactive.Orb.HAS, p.waiting.size), Type.headline)
                Words(when {
                    away -> "This is what it last said. You can answer and change things when it is back."
                    state == Proactive.Orb.OFF -> "Turn it on for a Space, and Real points out forgotten or half-done work right in its chat."
                    state == Proactive.Orb.PAUSED -> "No looks and no notifications until ${times.hour(p.quiet?.to ?: 9)}."
                    state == Proactive.Orb.LOOKING -> "Looking at ${listed(spaces.filter { it.id in p.looking.orEmpty() }.map { it.title })} now."
                    state == Proactive.Orb.HAS -> "Nothing is sent until you say Yes."
                    else -> "When a chat looks forgotten or half-done, its card appears here and in the chat."
                }, Type.sub, color = palette.secondary)
            }
        }
        if (p.waiting.isNotEmpty()) Section("Now") {
            p.waiting.forEachIndexed { i, mo ->
                if (i > 0) Line(14.dp)
                if (idea == mo.id) Box(Modifier.padding(14.dp)) { MomentCard(mo, place = true, fold = { idea = null }) { model.startIdea(it, mo) } }
                else NowRow(mo) {
                    if (mo.agentId == null) idea = mo.id else {
                        store.folded -= mo.id
                        store.showing = false
                        model.tab = Tab.SPACES
                        model.opening = mo.agentId
                    }
                }
            }
        }
        Section("Spaces", "How much Real looks for forgotten and half-done work. It never sends anything without your Yes.") {
            if (spaces.isEmpty()) Words("Make a Space first: you turn this on for each Space.", Type.sub, Modifier.padding(14.dp), palette.secondary)
            spaces.forEachIndexed { i, s ->
                if (i > 0) Line(54.dp)
                SpaceLevel(s, p, open == s.id, { open = if (open == s.id) null else s.id }, looked) { error = it }
            }
        }
        for (q in store.quiets) QuietHours(q) { error = it }
        if (p.later.isNotEmpty()) Section("Later") {
            p.later.forEachIndexed { i, mo -> if (i > 0) Line(14.dp); PastRow(mo, "Back " + ProactiveStore.inside(times.label(mo.snoozedUntil ?: 0.0, now))) }
        }
        if (p.answered.isNotEmpty()) Section("Earlier") {
            p.answered.take(6).forEachIndexed { i, mo -> if (i > 0) Line(14.dp); PastRow(mo, mo.answerName) { RateMenu(mo) { commenting = mo } } }
        }
    }
    error?.let { e -> AlertDialog({ error = null }, { TextButton({ error = null }) { Words("OK", Type.headline, color = palette.link) } }, title = { Words("Not changed", Type.title) }, text = { Words(e, Type.sub) }, containerColor = palette.menu) }
    commenting?.let { MomentComment(it) { commenting = null } }
}

/** "a, b and c" */
private fun listed(all: List<String>) = if (all.size < 2) all.joinToString() else all.dropLast(1).joinToString(", ") + " and " + all.last()

/** A moment waiting: a chat's opens that chat, where its card is; an idea has no chat yet, so its card opens here. */
@Composable
private fun NowRow(mo: Moment, onClick: () -> Unit) = Row(
    Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = if (mo.agentId == null) "Open its card" else "Open the chat with its card", onClick = onClick).padding(horizontal = 14.dp, vertical = 11.dp),
    Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
) {
    Column(Modifier.weight(1f), Arrangement.spacedBy(3.dp)) {
        MomentKind(mo)
        Words(mo.title, Type.body.copy(fontWeight = FontWeight.SemiBold))
        MomentPlace(mo)
    }
    Glyph(if (mo.agentId == null) Icons.chevronDown else Icons.chevronRight, 16.dp, palette.faint)
}

@Composable
private fun PastRow(mo: Moment, note: String, end: @Composable () -> Unit = {}) = Row(Modifier.fillMaxWidth().padding(start = 14.dp, end = 6.dp, top = 9.dp, bottom = 9.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
    Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}, Arrangement.spacedBy(3.dp)) {
        Words(mo.title, Type.sub.copy(fontWeight = FontWeight.Medium))
        Words(note, Type.note, color = palette.secondary)
        MomentPlace(mo)
        LocalModel.current.proactive.problems[mo.id]?.let { Words(it, Type.note, color = palette.failed) }
    }
    end()
}

/** A Space in the sheet: its level at the right; opened, the slider with what the level does, the kinds not wanted there,
 * and Look Now with the day's looks. */
@Composable
private fun SpaceLevel(space: Space, p: Proactive, open: Boolean, toggle: () -> Unit, looked: MutableMap<String, String>, error: (String) -> Unit) {
    val model = LocalModel.current
    val store = model.proactive
    val scope = rememberCoroutineScope()
    val level = p.level(space.id)
    val n = p.waiting.count { it.spaceId == space.id }
    val looking = space.id in p.looking.orEmpty()
    val away = store.away(space.id)
    Row(
        Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = if (open) "Hide its level" else "Change its level", onClick = toggle)
            .semantics(mergeDescendants = true) { stateDescription = level.title }.heightIn(min = 52.dp).padding(horizontal = 14.dp, vertical = 8.dp),
        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
    ) {
        SpaceMark(space, 28.dp)
        Words(space.title + (model.placeName(space.id)?.let { " · $it" } ?: ""), Type.body, Modifier.weight(1f), lines = 2)
        if (n > 0) Row(Modifier.clearAndSetSemantics { contentDescription = "${plural(n, "moment")} waiting" }, Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
            Orb(size = 10.dp)
            Words("$n", Type.note.copy(fontWeight = FontWeight.SemiBold))
        }
        Words(level.title, Type.body, Modifier.clearAndSetSemantics {}, palette.secondary, 1)
        Glyph(Icons.chevronRight, 15.dp, palette.proactive, modifier = Modifier.rotate(if (open) 90f else 0f))
    }
    AnimatedVisibility(open) {
        Column(Modifier.padding(horizontal = 14.dp).padding(bottom = 6.dp), Arrangement.spacedBy(6.dp)) {
            LevelSlider(level, !away) { lv -> scope.launch { store.setLevel(space.id, lv)?.let(error) } }
            if (away && !store.away(null)) Words("${model.nameFor(space.id)} is offline. You can change this when it is back.", Type.note, color = palette.secondary)
            val own = p.ownLevels(space.id)
            if (own.isNotEmpty()) Words("Set on the computer: " + listed(own.map { (id, l) -> "${space.projectTitle(id)} is on ${l.title}" }), Type.note, color = palette.secondary)
            for (kind in p.muted?.get(space.id).orEmpty()) Row(verticalAlignment = Alignment.CenterVertically) {
                Words("No “${Moment.nameOf(kind)}” here", Type.sub, Modifier.weight(1f))
                TextButton({ scope.launch { store.unmute(space.id, kind)?.let(error) } }, enabled = !away) { Words("Turn On", Type.sub.copy(fontWeight = FontWeight.Medium), color = palette.proactive) }
            }
            if (level != ProactiveLevel.OFF || own.isNotEmpty()) {
                val today = p.today?.spaces?.get(space.id)
                FlowBetween {
                    Row(Modifier.clip(CircleShape).clickable(!looking && !away, role = Role.Button) { looked -= space.id; model.scope.launch { looked[space.id] = store.look(space.id) } }.heightIn(min = 48.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                        Words("Look Now", Type.sub.copy(fontWeight = FontWeight.Medium), color = palette.proactive.copy(alpha = if (looking || away) 0.5f else 1f))
                        if (looking) CircularProgressIndicator(Modifier.size(15.dp), palette.secondary, 2.dp)
                    }
                    Words("Today ${plural(today?.looks ?: 0, "look")} · $" + String.format(Locale.US, "%.3f", today?.costUsd ?: 0.0), Type.note.copy(fontFeatureSettings = "tnum"), Modifier.align(Alignment.CenterVertically), palette.secondary)
                }
                looked[space.id]?.let { Words(it, Type.note, Modifier.padding(bottom = 8.dp).semantics { liveRegion = LiveRegionMode.Polite }, palette.secondary) }
            }
        }
    }
}

/** Two things at the ends of a line, the second under the first when they do not fit. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FlowBetween(content: @Composable androidx.compose.foundation.layout.FlowRowScope.() -> Unit) = FlowRow(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, content = content)

/** Off · Light · Medium · High, and what the level under the thumb does. The level changes when the thumb is let go: on the
 * way to another one nothing is turned off. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun LevelSlider(level: ProactiveLevel, enabled: Boolean, set: (ProactiveLevel) -> Unit) {
    val haptic = LocalHapticFeedback.current
    val all = ProactiveLevel.entries
    var value by remember { mutableStateOf(level.ordinal.toFloat()) }
    LaunchedEffect(level) { value = level.ordinal.toFloat() }
    val shown = all[value.roundToInt().coerceIn(0, 3)]
    val latest by rememberUpdatedState(level)
    fun commit(l: ProactiveLevel) { if (l != latest) set(l) }
    fun move(v: Float) { if (v.roundToInt() != value.roundToInt()) haptic.performHapticFeedback(HapticFeedbackType.SegmentTick); value = v }
    val colors = SliderDefaults.colors(thumbColor = palette.proactiveButton, activeTrackColor = palette.proactiveButton, inactiveTrackColor = palette.fill, activeTickColor = Color.White.copy(alpha = 0.6f), inactiveTickColor = palette.secondary)
    Column {
        Slider(
            value, ::move, Modifier.semantics { contentDescription = "Level"; stateDescription = "${shown.title}. ${shown.text}" }, enabled, 0f..3f, 2,
            onValueChangeFinished = { commit(all[value.roundToInt().coerceIn(0, 3)]) }, colors = colors,
        )
        // each name a tap target; TalkBack has the slider itself
        Row(Modifier.fillMaxWidth().clearAndSetSemantics {}, Arrangement.SpaceBetween) {
            for (l in all) Words(
                l.title, Type.note.copy(fontWeight = if (l == shown) FontWeight.SemiBold else FontWeight.Normal),
                Modifier.clip(CircleShape).clickable(enabled) { move(l.ordinal.toFloat()); commit(l) }.padding(horizontal = 6.dp, vertical = 14.dp), if (l == shown) palette.text else palette.secondary, 1,
            )
        }
        Words(shown.text, Type.note, Modifier.fillMaxWidth().clearAndSetSemantics {}, palette.secondary)
    }
}

/** Quiet hours: on or off, and whole hours from and to (the computer keeps whole hours). */
@Composable
private fun QuietHours(m: ProactiveStore.MachineQuiet, error: (String) -> Unit) {
    val store = LocalModel.current.proactive
    val scope = rememberCoroutineScope()
    val away = store.away(m.id.ifEmpty { null })
    fun set(q: Proactive.Quiet?) { scope.launch { store.setQuiet(m.id, q)?.let(error) } }
    @Composable
    fun hours(title: String, value: Int, other: Int, pick: (Int) -> Unit) {
        var open by remember { mutableStateOf(false) }
        Line(14.dp)
        Box {
            Row(Modifier.fillMaxWidth().clickable(!away, role = Role.DropdownList) { open = true }.semantics(mergeDescendants = true) {}.heightIn(min = 50.dp).padding(horizontal = 14.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                Words(title, Type.body, Modifier.weight(1f))
                Words(times.hour(value), Type.body, color = palette.secondary)
                Glyph(Icons.updown, 15.dp)
            }
            Box(Modifier.align(Alignment.CenterEnd)) { if (open) Menu(true, { open = false }, (0..23).filter { it != other }.map { h -> MenuItem(times.hour(h), if (h == value) Icons.check else Icons.clock) { pick(h) } }) }
        }
    }
    Section(null, "No looks and no notifications. What comes up waits for the morning.") {
        val q = m.quiet
        Row(Modifier.fillMaxWidth().toggleable(q != null, !away, Role.Switch) { set(if (it) Proactive.Quiet(22, 9) else null) }.heightIn(min = 54.dp).padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Words(m.name?.let { "Quiet Hours on $it" } ?: "Quiet Hours", Type.body, Modifier.weight(1f))
            Switch(q != null, null, enabled = !away, colors = SwitchDefaults.colors(checkedTrackColor = palette.proactiveButton, checkedThumbColor = Color.White))
        }
        if (q != null) {
            hours("From", q.from, q.to) { set(Proactive.Quiet(it, q.to)) }
            hours("To", q.to, q.from) { set(Proactive.Quiet(q.from, it)) }
        }
    }
}

// a moment

/** "◉ Left unfinished · 5h" */
@Composable
private fun MomentKind(mo: Moment, modifier: Modifier = Modifier) = Row(modifier, Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
    Orb(size = 11.dp)
    val violet = palette.proactive
    Words(buildAnnotatedString { withStyle(SpanStyle(violet)) { append(mo.kindName) }; append(" · " + ago(mo.at, LocalNow.current)) }, Type.note.copy(fontWeight = FontWeight.SemiBold), color = palette.secondary)
}

/** Where it is: the chat and its project; for an idea, the project it would start in. */
@Composable
private fun MomentPlace(mo: Moment) {
    val model = LocalModel.current
    val project = model.space(mo.spaceId)?.projectTitle(mo.projectId) ?: "General"
    Row(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
        Dot(palette.space(mo.spaceId, model.spaces))
        Words((mo.agentId?.let(model::agent)?.let { "${it.title} · $project" } ?: "New chat in $project") + (model.placeName(mo.spaceId)?.let { " · $it" } ?: ""), Type.small, color = palette.secondary, lines = 1)
    }
}

/** What was found and why, the message a Yes sends, and the answers. In its chat it can be folded to one line. `place`: in
 * the sheet, it says where it is. `limit`: how tall it may be: what is over the buttons scrolls, the answers stay in reach. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun MomentCard(mo: Moment, place: Boolean = false, limit: Dp = Dp.Unspecified, fold: (() -> Unit)? = null, onPlan: (MomentPlan) -> Unit) {
    val model = LocalModel.current
    val store = model.proactive
    val times = times
    val busy = store.busy[mo.id] == true
    val away = store.away(mo.spaceId)
    var why by rememberSaveable(mo.id) { mutableStateOf(false) }
    var whole by rememberSaveable(mo.id) { mutableStateOf(false) }
    // it goes on when the card goes with its answer
    fun answer(a: MomentAnswer) { model.scope.launch { store.answer(mo, a, times)?.let(onPlan) } }

    @Composable
    fun button(text: String, main: Boolean = false, hint: String? = null, run: () -> Unit) = Box(
        Modifier.heightIn(min = 48.dp).clip(CircleShape).clickable(!busy && !away, role = Role.Button, onClickLabel = hint, onClick = run).alpha(if (away || (busy && !main)) 0.45f else 1f), contentAlignment = Alignment.Center,
    ) {
        Box(Modifier.background(if (main) palette.proactiveButton else palette.fill, CircleShape).padding(horizontal = 14.dp, vertical = 8.dp), contentAlignment = Alignment.Center) {
            Words(text, Type.sub.copy(fontWeight = FontWeight.SemiBold), Modifier.alpha(if (main && busy) 0f else 1f), if (main) Color.White else palette.text, 1)
            if (main && busy) CircularProgressIndicator(Modifier.size(18.dp), Color.White, 2.dp)
        }
    }

    Column(if (limit == Dp.Unspecified) Modifier else Modifier.heightIn(max = limit), Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            MomentKind(mo, Modifier.weight(1f))
            if (fold != null) IconButton(Icons.chevronDown, "Fold", tint = palette.secondary, modifier = Modifier.heightIn(max = 32.dp), onClick = fold)
        }
        Column((if (limit == Dp.Unspecified) Modifier else Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState())).fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
            Column(Modifier.semantics(mergeDescendants = true) {}, Arrangement.spacedBy(4.dp)) {
                Words(mo.title, Type.headline)
                if (place) MomentPlace(mo)
                mo.why?.ifEmpty { null }?.let { Words(it, Type.sub, color = palette.secondary) }
            }
            // the message as it will go, word for word; a long one opens with a tap
            mo.draft?.ifEmpty { null }?.let { d ->
                Column(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(palette.fill).clickable(onClickLabel = if (whole) "Show less" else "Show all of it") { whole = !whole }.semantics(mergeDescendants = true) {}.padding(horizontal = 12.dp, vertical = 8.dp),
                    Arrangement.spacedBy(2.dp),
                ) {
                    Words(mo.draftLabel, Type.small.copy(fontWeight = FontWeight.SemiBold), color = palette.secondary)
                    Words(d, Type.sub, lines = if (whole) Int.MAX_VALUE else 3)
                }
            }
            mo.evidence?.ifEmpty { null }?.let { e ->
                if (why) Words("Found in the chat: “$e”", Type.note, color = palette.secondary)
                Words(if (why) "Hide why" else "Why this?", Type.note.copy(fontWeight = FontWeight.Medium), Modifier.clip(CircleShape).clickable(role = Role.Button) { why = !why }.padding(vertical = 10.dp, horizontal = 2.dp), palette.proactive)
            }
        }
        // why it cannot be answered now, or why the answer did not go through
        val problem = if (away) store.awayText(mo.spaceId) else store.problems[mo.id]
        if (problem != null) Words(problem, Type.note, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, if (away) palette.secondary else palette.failed)
        else if (mo.canEdit && mo.agentId?.let(model::agent)?.status == "working") Words("The chat is working. It gets the message the way it gets one you send while it works.", Type.note, color = palette.secondary)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            button(mo.yesLabel, true, mo.yesHint) { answer(MomentAnswer.Yes()) }
            if (mo.canEdit) button("Edit first", hint = "Type the message into the chat for you to change; nothing is sent") { answer(MomentAnswer.Yes(edit = true)) }
            var later by remember { mutableStateOf(false) }
            Box {
                button("Later") { later = true }
                if (later) Menu(true, { later = false }, LaterChoice.all(System.currentTimeMillis(), store.quiet(mo.spaceId)).map { c -> MenuItem("${c.title} · ${times.time(c.at.toDouble())}", Icons.clock) { answer(MomentAnswer.Later(c.at)) } })
            }
            var no by remember { mutableStateOf(false) }
            Box {
                button("No") { no = true }
                if (no) Menu(true, { no = false }, listOf(
                    MenuItem("Already Done", Icons.check) { answer(MomentAnswer.No("done")) },
                    MenuItem("Not Useful", Icons.close) { answer(MomentAnswer.No("not_useful")) },
                    null,
                    MenuItem("No More “${mo.kindName}” Here", Icons.moon, danger = true) { answer(MomentAnswer.No("mute")) },
                ))
            }
        }
    }
}

// in the chat

/** The card's ground: plain, with a thin line in the orb's colours. */
@Composable
private fun Modifier.plate(radius: Dp = 20.dp): Modifier {
    val shape = RoundedCornerShape(radius)
    return clip(shape).background(if (palette.dark) palette.card else Color.White).border(1.dp, Brush.linearGradient(palette.orb.map { it.copy(alpha = 0.7f) }), shape)
}

/** The moment of a chat over its message field: the card; one line while it is folded or you type; after a Yes, how useful
 * it was. The card counts as seen when it shows. `overTerminal`: folded it is only the orb, at the side. `room`: the chat's
 * height: at least 290 dp of it stay for the messages, the field and the bar on top. */
@Composable
fun ChatMoment(chat: String, typing: Boolean, overTerminal: Boolean, room: Dp, unfold: () -> Unit, onPlan: (MomentPlan) -> Unit) {
    val model = LocalModel.current
    val store = model.proactive
    val times = times
    val now = LocalNow.current
    var commenting by remember { mutableStateOf<Moment?>(null) }
    @Composable
    fun line(modifier: Modifier = Modifier, content: @Composable RowScope.() -> Unit) = Row(modifier.fillMaxWidth().plate(18.dp).heightIn(min = 40.dp).padding(start = 14.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically, content)

    val mo = store.moment(chat)
    val said = store.said[chat]
    val rate = store.picture?.toRate(chat, now)?.takeIf { it.id !in store.unrated && !typing }
    Box(Modifier.fillMaxWidth().padding(horizontal = 12.dp)) {
        when {
            mo != null && (typing || mo.id in store.folded) -> {
                val open = Modifier.clickable(role = Role.Button, onClickLabel = "Open the card") { store.folded -= mo.id; unfold() }.semantics { contentDescription = "${mo.kindName}: ${mo.title}" }
                if (overTerminal) Box(Modifier.align(Alignment.CenterEnd).plate(24.dp).then(open).size(48.dp), contentAlignment = Alignment.Center) { Orb(size = 18.dp) }
                else line(open.heightIn(min = 48.dp)) {
                    Orb(size = 12.dp)
                    Words(mo.title, Type.note.copy(fontWeight = FontWeight.SemiBold), Modifier.weight(1f).clearAndSetSemantics {}, lines = 1)
                    Glyph(Icons.chevronDown, 14.dp, modifier = Modifier.padding(end = 14.dp).rotate(180f))
                }
            }
            mo != null -> {
                LaunchedEffect(mo.id) { if (mo.seenAt == null) model.scope.launch { store.answer(mo, MomentAnswer.Seen, times) } }
                Box(Modifier.plate().padding(14.dp)) { MomentCard(mo, limit = (minOf(400.dp, room - 290.dp) - 28.dp).coerceAtLeast(150.dp), fold = { store.folded[mo.id] = true }, onPlan = onPlan) }
            }
            said != null -> line { Words(said, Type.note.copy(fontWeight = FontWeight.Medium), Modifier.padding(end = 14.dp, top = 10.dp, bottom = 10.dp).semantics { liveRegion = LiveRegionMode.Polite }) }
            rate != null -> Column(Modifier.plate().padding(start = 14.dp, end = 6.dp, bottom = 6.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Orb(Proactive.Orb.QUIET, 12.dp)
                    Words("${rate.answerName}. How useful was it?", Type.note.copy(fontWeight = FontWeight.SemiBold), Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite })
                    Words("Comment…", Type.note, Modifier.clip(CircleShape).clickable(role = Role.Button) { commenting = rate }.padding(horizontal = 6.dp, vertical = 15.dp), palette.proactive)
                    IconButton(Icons.close, "Close", tint = palette.secondary) { store.unrated[rate.id] = true }
                }
                val can = !store.away(rate.spaceId)
                Row(Modifier.padding(end = 8.dp), Arrangement.spacedBy(6.dp)) {
                    for (n in 0..5) Box(
                        Modifier.weight(1f).heightIn(min = 48.dp).clip(CircleShape).clickable(can, role = Role.Button) { model.scope.launch { store.answer(rate, MomentAnswer.Rate(n), times) } }.semantics(mergeDescendants = true) { contentDescription = "$n of 5" }, contentAlignment = Alignment.Center,
                    ) { Words("$n", Type.sub.copy(fontWeight = FontWeight.SemiBold), Modifier.fillMaxWidth().background(palette.fill, CircleShape).padding(vertical = 7.dp).clearAndSetSemantics {}, palette.text.copy(alpha = if (can) 1f else 0.4f), align = androidx.compose.ui.text.style.TextAlign.Center) }
                }
                store.problems[rate.id]?.let { Words(it, Type.note, color = palette.failed) }
            }
            store.isGone(chat) -> line {
                Words("That moment is gone: it was answered, or the chat moved on.", Type.note.copy(fontWeight = FontWeight.Medium), Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite })
                IconButton(Icons.close, "Close", tint = palette.secondary) { store.forgetAsked() }
            }
        }
    }
    commenting?.let { MomentComment(it) { commenting = null } }
}

/** The rating of an answered moment in the sheet: 0–5 and a comment. */
@Composable
private fun RateMenu(mo: Moment, comment: () -> Unit) {
    val model = LocalModel.current
    val times = times
    var open by remember { mutableStateOf(false) }
    Box {
        TextButton({ open = true }, enabled = !model.proactive.away(mo.spaceId)) { Words(mo.rating?.let { "$it of 5" } ?: "Rate", Type.sub, Modifier.semantics { contentDescription = "How useful was it? " + (mo.rating?.let { "$it of 5" } ?: "Not rated") }, palette.proactive, 1) }
        if (open) Menu(true, { open = false }, (5 downTo 0).map { n ->
            MenuItem(when (n) { 5 -> "5 · Exactly right"; 0 -> "0 · Useless"; else -> "$n" }, if (mo.rating == n) Icons.check else Icons.circle) { model.scope.launch { model.proactive.answer(mo, MomentAnswer.Rate(n), times) } }
        } + null + MenuItem("Comment…", Icons.pencil, run = comment))
    }
}

/** What Real should do differently, in the user's words; its next looks read it. */
@Composable
private fun MomentComment(mo: Moment, onClose: () -> Unit) {
    val model = LocalModel.current
    val times = times
    var text by rememberSaveable { mutableStateOf("") }
    AlertDialog(
        onClose,
        {
            // Not Now: the comment is still here to send
            TextButton({ model.scope.launch { if (model.maySend()) { onClose(); model.proactive.answer(mo, MomentAnswer.Comment(text.trim()), times) } } }, enabled = text.isNotBlank()) { Words("Send", Type.headline, color = if (text.isBlank()) palette.faint else palette.link) }
        },
        dismissButton = { TextButton(onClose) { Words("Cancel", Type.headline, color = palette.link) } },
        title = { Words("Comment", Type.title) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Words(mo.title, Type.sub)
                BasicTextField(
                    text, { text = it }, Modifier.fillMaxWidth(), textStyle = Type.body.copy(color = palette.text), cursorBrush = SolidColor(palette.link),
                    decorationBox = { field -> Box(Modifier.background(palette.fill, RoundedCornerShape(12.dp)).padding(12.dp)) { if (text.isEmpty()) Words("What should Real do differently?", Type.body, color = palette.secondary); field() } },
                )
            }
        },
        containerColor = palette.menu,
    )
}
