// The tour and its "Get started" list, over the tabs (ios/Real/Tour.swift).
// The rules are core's GettingStarted.kt.
package local.real.phone

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.max
import androidx.navigation3.runtime.NavBackStack
import androidx.navigation3.runtime.NavKey
import kotlinx.serialization.encodeToString
import realkit.ChatOrder
import realkit.RealJson
import realkit.TourRecord
import realkit.TourRecord.Mode
import realkit.TourStep

val LocalTour = staticCompositionLocalOf<GettingStarted> { error("no tour") }

/** The tour's record on this phone, where its controls are, and the new feature on the screen. Made at the start, so it
 * knows if a computer was paired before. */
class GettingStarted(private val model: AppModel) {
    private val newcomer = model.machines.isEmpty()
    var record by mutableStateOf(model.remembered(TOUR)?.let { runCatching { RealJson.decodeFromString<TourRecord>(it) }.getOrNull() } ?: TourRecord.first(!newcomer)); private set
    /** Where each step's control is in the window, from `tourTarget`. */
    val frames = mutableStateMapOf<TourStep, Rect>()

    fun update(change: TourRecord.() -> TourRecord) {
        val next = record.change()
        if (next == record) return
        record = next
        model.remember(TOUR, RealJson.encodeToString(next))
    }

    /** A page of Settings to open: the screenshots. */
    var page by mutableStateOf<Page?>(null)

    /** Screenshots and tests of debug builds: tour, map or list; anything else keeps the screen free of them. */
    fun debug(name: String?) {
        val pair = setOf(TourStep.PAIR)
        record = when (name) {
            "tour" -> TourRecord(Mode.TOUR, pair)
            "map" -> TourRecord(Mode.TOUR, pair + TourStep.CHAT)
            "list" -> TourRecord(Mode.LIST, pair)
            else -> TourRecord(Mode.OFF, pair)
        }
    }

    private companion object {
        const val TOUR = "gettingStarted"
    }
}

/** This is the control of a step: the spotlight finds it here. */
@Composable
fun Modifier.tourTarget(step: TourStep, on: Boolean = true): Modifier {
    val tour = LocalTour.current
    DisposableEffect(on) { onDispose { if (on) tour.frames -= step } }
    return if (on) onGloballyPositioned { tour.frames[step] = it.boundsInRoot() } else this
}

/** What comes over the tabs by itself. `tabs`: their bar shows, so no chat, New chat or page of Settings is open. */
@Composable
fun GettingStartedLayer(stack: NavBackStack<NavKey>, tabs: Boolean) {
    val model = LocalModel.current
    val tour = LocalTour.current
    val t = tour.record
    LaunchedEffect(model.paired) { if (model.paired) tour.update(TourRecord::paired) }
    LaunchedEffect(stack.last()) {
        if (stack.last() is Route.Chat) tour.update { mark(TourStep.CHAT) }
        if (stack.last() == Route.Map) tour.update { mark(TourStep.MAP) }
    }
    LaunchedEffect(tour.page) {
        val page = tour.page ?: return@LaunchedEffect
        tour.page = null
        for (p in listOf(Page.Settings, page)) if (p !in stack) stack += p
    }
    val step = t.next?.takeIf { tabs && model.ready }
    // what fades away keeps its words
    var last by remember { mutableStateOf(TourStep.CHAT) }
    if (step != null) last = step
    AnimatedVisibility(step != null && t.mode == Mode.LIST, enter = slideInVertically { it / 3 } + fadeIn(), exit = slideOutVertically { it / 3 } + fadeOut()) { Checklist(last) }
    AnimatedVisibility(step != null && t.mode == Mode.TOUR, enter = fadeIn(), exit = fadeOut()) { Spotlight(last) }
}

/** A step's words, for the spotlight's card and the list. */
private class StepText(val kicker: String, val title: String, val body: String, val hint: String? = null)

@Composable
private fun words(step: TourStep) = when (step) {
    TourStep.PAIR -> StepText("Computer", "Pair with your computer", "Real on your computer shows a code to scan.")
    TourStep.CHAT ->
        if (LocalModel.current.live.any { it.status == "needs_input" }) StepText("Needs you", "Answer from your phone", "Amber means a chat waits for you. Tap it to see the question; your answer types into the session on your computer.")
        else StepText("Chat", "Open a chat", "Each chat is an agent’s session on your computer. What you send here types into it.")
    TourStep.MAP -> StepText("Who needs you", "See every chat on the Map", "When a chat needs an answer, it turns amber and Real tells you.", "Tap Map below.")
}

/** The dim with a hole over the step's control, and a card under (or over) it. A tap in the hole reaches the control; a
 * tap anywhere else, or Back, hands over to the list. */
@Composable
private fun Spotlight(step: TourStep) = BoxWithConstraints(Modifier.fillMaxSize()) {
    val tour = LocalTour.current
    val density = LocalDensity.current
    val leave = { tour.update(TourRecord::leave) }
    BackHandler(onBack = leave)
    val hole = tour.frames[step]?.takeIf { it.height > 0 }?.inflate(with(density) { 4.dp.toPx() })
    val accent = palette.accent
    // the drawing takes no taps: four plates around the hole do
    Canvas(Modifier.fillMaxSize()) {
        val r = CornerRadius(22.dp.toPx())
        val path = Path().apply {
            fillType = PathFillType.EvenOdd
            addRect(Rect(0f, 0f, size.width, size.height))
            hole?.let { addRoundRect(RoundRect(it, r)) }
        }
        drawPath(path, Color.Black.copy(alpha = 0.42f))
        hole?.let { drawRoundRect(accent, it.topLeft, it.size, r, Stroke(2.dp.toPx())) }
    }
    val (w, h) = with(density) { maxWidth.toPx() to maxHeight.toPx() }
    @Composable
    fun plate(l: Float, t: Float, r: Float, b: Float) {
        if (r > l && b > t) with(density) { Box(Modifier.offset(l.toDp(), t.toDp()).size((r - l).toDp(), (b - t).toDp()).clearAndSetSemantics {}.clickable(null, null, onClick = leave)) }
    }
    if (hole == null) plate(0f, 0f, w, h) else {
        plate(0f, 0f, w, hole.top)
        plate(0f, hole.bottom, w, h)
        plate(0f, hole.top, hole.left, hole.bottom)
        plate(hole.right, hole.top, w, hole.bottom)
    }
    val below = hole != null && hole.bottom < h * 0.58f
    val edge = with(density) { if (below) hole.bottom.toDp() + 14.dp else maxHeight - (hole ?: tour.frames[TourStep.MAP])?.top.let { it?.toDp() ?: (maxHeight - 90.dp) } + 14.dp }
    StepCard(step, leave, Modifier.align(if (below) Alignment.TopCenter else Alignment.BottomCenter).statusBarsPadding().padding(top = if (below) max(edge - 24.dp, 0.dp) else 0.dp, bottom = if (below) 16.dp else edge))
}

private fun Modifier.floating(ground: Color, max: Dp) = padding(horizontal = 14.dp).widthIn(max = max).fillMaxWidth().shadow(12.dp, RoundedCornerShape(24.dp)).background(ground, RoundedCornerShape(24.dp))

@Composable
private fun StepCard(step: TourStep, leave: () -> Unit, modifier: Modifier) {
    val t = words(step)
    val done = LocalTour.current.record.done
    Column(modifier.floating(palette.menu, 460.dp).clickable(null, null) {}.semantics { paneTitle = "Tour: ${t.title}" }.verticalScroll(rememberScrollState()).padding(start = 18.dp, end = 18.dp, top = 16.dp, bottom = 6.dp), Arrangement.spacedBy(6.dp)) {
        Row {
            Words(t.kicker.uppercase(), Type.note.copy(fontWeight = FontWeight.SemiBold), Modifier.weight(1f), palette.link)
            Words("${step.ordinal + 1} of ${TourStep.entries.size}", Type.note, color = palette.secondary)
        }
        Words(t.title, Type.title, Modifier.semantics { heading() })
        Words(t.body, Type.sub, color = palette.secondary)
        if (step == TourStep.MAP) Legend()
        t.hint?.let { Words(it, Type.note, color = palette.quiet) }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.weight(1f).clearAndSetSemantics {}, Arrangement.spacedBy(6.dp)) { TourStep.entries.forEach { Dot(if (it in done || it == step) palette.accent else palette.faint, 7.dp) } }
            Link("Skip", palette.secondary, onClick = leave)
        }
    }
}

@Composable
private fun Link(text: String, color: Color = palette.link, onClick: () -> Unit) =
    Box(Modifier.clip(CircleShape).clickable(role = Role.Button, onClick = onClick).heightIn(min = 48.dp).padding(horizontal = 12.dp), Alignment.Center) { Words(text, Type.sub.copy(fontWeight = FontWeight.Medium), color = color) }

@Composable
private fun Legend() {
    val items = listOf("working" to "working", "needs_input" to "waits for you", "idle" to "open")
    @Composable
    fun all() = items.forEach { (status, text) ->
        Row(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) { Dot(palette.status(status), 8.dp); Words(text, Type.sub, color = palette.secondary) }
    }
    if (largeText) Column { all() } else Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) { all() }
}

/** "Get started" over the tab bar: the steps with N of 3, the next one with its buttons. */
@Composable
private fun Checklist(step: TourStep) = BoxWithConstraints(Modifier.fillMaxSize()) {
    val model = LocalModel.current
    val tour = LocalTour.current
    val r = tour.record
    val all = TourStep.entries
    val n = all.count { it in r.done }
    val bar = with(LocalDensity.current) { tour.frames[TourStep.MAP]?.top?.toDp() }?.let { maxHeight - it } ?: 90.dp
    val turn by animateFloatAsState(if (r.collapsed) 180f else 0f, label = "fold")

    /** The step's button does the step: the chat that waits (or the latest), or the Map. */
    fun act() {
        if (step == TourStep.MAP) { model.tab = Tab.MAP; return }
        val home = ChatOrder.home(model.ordering)
        val chat = (home.needs + home.working + home.open + home.recent).firstOrNull() ?: model.ordering.firstOrNull()
        if (chat != null) model.opening = chat.id else { model.tab = Tab.SPACES; tour.update(TourRecord::showMe) }
    }
    Column(
        Modifier.align(Alignment.BottomCenter).padding(bottom = bar + 8.dp).floating(palette.menu, 520.dp).clickable(null, null) {}.semantics { paneTitle = "Get started" }.heightIn(max = maxHeight * 0.7f)
            .verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 16.dp),
        Arrangement.spacedBy(10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Row(
                Modifier.weight(1f).clickable(onClickLabel = if (r.collapsed) "Show the steps" else "Fold the list", role = Role.Button) { tour.update { copy(collapsed = !collapsed) } }.heightIn(min = 48.dp),
                Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
            ) {
                Words("Get started", Type.headline, Modifier.weight(1f))
                Words("$n of ${all.size}", Type.sub, color = palette.secondary)
                Glyph(Icons.chevronDown, 16.dp, modifier = Modifier.rotate(turn))
            }
            IconButton(Icons.close, "Close the List", tint = palette.secondary) { tour.update(TourRecord::close) }
        }
        LinearProgressIndicator({ n / all.size.toFloat() }, Modifier.fillMaxWidth().clearAndSetSemantics {}, palette.accent, palette.fill, drawStopIndicator = {})
        if (!r.collapsed) for (s in all) {
            val (t, done, current) = Triple(words(s), s in r.done, s == step)
            Row(Modifier.fillMaxWidth().semantics(mergeDescendants = !current) { if (done) stateDescription = "Done" }, Arrangement.spacedBy(12.dp)) {
                Box(Modifier.padding(top = 1.dp).size(20.dp).background(if (done) palette.button else Color.Transparent, CircleShape).border(1.5.dp, if (done) palette.button else if (current) palette.accent else palette.faint, CircleShape), Alignment.Center) {
                    if (done) Glyph(Icons.check, 13.dp, Color.White)
                }
                Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) {
                    Words(t.title, if (current) Type.headline else Type.body, color = if (done) palette.secondary else palette.text)
                    if (current) {
                        Words(t.body, Type.sub, color = palette.secondary)
                        Row(Modifier.padding(top = 4.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                            Box(Modifier.clip(CircleShape).background(palette.button).clickable(role = Role.Button, onClick = ::act).heightIn(min = 48.dp).padding(horizontal = 18.dp), Alignment.Center) {
                                Words(if (s == TourStep.MAP) "Open Map" else "Open the Chat", Type.sub.copy(fontWeight = FontWeight.SemiBold), color = Color.White)
                            }
                            Link("Show Me") { if (s == TourStep.CHAT) model.tab = Tab.SPACES; tour.update(TourRecord::showMe) }
                        }
                    }
                }
            }
        }
    }
}
