// The Map tab (ios/Real/MapView.swift): every Space as a region, its projects as blocks, the newest chats as chips and the
// older ones as dots. Tap a region to zoom into it, a chat for its card. A chat that gave work to others has a mark with
// their number: tap it for its team; Team lists that work. For TalkBack the Map is a list (MapList.kt).
package local.real.phone

import android.content.Context
import android.provider.Settings
import android.view.accessibility.AccessibilityManager
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.BottomSheetScaffold
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Surface
import androidx.compose.material3.rememberBottomSheetScaffoldState
import androidx.compose.material3.rememberStandardBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.traversalIndex
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.withContext
import realkit.MapLayout
import realkit.MapRange
import realkit.Team

/** Debug builds: the Map as TalkBack gets it, without TalkBack. */
var mapReader by mutableStateOf(false)

@Composable
fun MapScreen(go: (Route) -> Unit) {
    val model = LocalModel.current
    // it outlives the screen and a turn of the phone; the demo has its own
    val state = viewModel<MapState>(key = if (model.demo == null) "map" else "demo-map")
    val scope = rememberCoroutineScope()
    val still = stillMotion()
    DisposableEffect(state, scope, still) { state.enter(scope, still); onDispose {} }

    val range = MapRange.entries.firstOrNull { it.name == model.mapRange } ?: MapRange.ALL
    val spaces = model.visibleSpaces
    val now = LocalNow.current.toDouble()
    val chats = remember(model.agents, spaces, range, now) {
        val ids = spaces.mapTo(mutableSetOf()) { it.id }
        model.live.filter { it.spaceId in ids && range.includes(it, now) }
    }
    val byId = remember(chats) { chats.associateBy { it.id } }
    val groups = remember(chats, spaces) { MapLayout.groups(spaces, chats) }

    LaunchedEffect(model.agents, spaces, model.links) {
        val ids = spaces.mapTo(mutableSetOf()) { it.id }
        val live = model.live.filter { it.spaceId in ids }
        val links = model.links
        state.showTeams(withContext(Dispatchers.Default) { Team.all(live, links) })
    }
    LaunchedEffect(model.agents.map { it.id }, model.machines.filter { it.ready }.map { it.id }) {
        // when chats come or go they often do in groups
        if (model.links.isNotEmpty()) delay(1_200)
        model.loadLinks()
    }

    Sheet(state.selected, { state.selected = null }, { id -> ChatCard(id) { state.selected = null; go(Route.Chat(id)) } }) { covered ->
        // Back undoes what a tap opened, one step at a time; a visit from Show on Map goes back at once
        BackHandler(state.focus != null && !state.visiting && !state.listing) { state.showAll() }
        BackHandler(state.picked != null && !state.listing) { state.pick(null) }
        BackHandler(state.selected != null) { state.selected = null }
        Column(Modifier.fillMaxSize().background(palette.page).statusBarsPadding()) {
            MapBar(state, "${plural(chats.size, "chat")} · ${plural(spaces.size, "Space")}")
            ConnectionBanner()
            when {
                state.listing -> TeamList(state.teams, state.lead, { state.lead = it }, covered) { state.selected = it }
                !model.loaded -> Busy()
                else -> BoxWithConstraints(Modifier.fillMaxSize()) {
                    val reader = reads()
                    var top by remember { mutableIntStateOf(0) }
                    val density = LocalDensity.current
                    // the layout for the shape of the screen, made off the main thread
                    val aspect = ((maxWidth.value - 56) / (maxHeight.value - 120).coerceAtLeast(1f)).coerceIn(0.6f, 3f)
                    LaunchedEffect(maxWidth, maxHeight, top) { state.resize(maxWidth.value, maxHeight.value, with(density) { top.toDp().value } + 24) }
                    LaunchedEffect(groups, spaces.map { it.id to it.title }, (aspect * 100).toInt()) { state.place(withContext(Dispatchers.Default) { MapLayout.build(spaces, groups, aspect) }) }
                    val focus = model.mapFocus
                    val ready = state.layout != null && top > 0
                    LaunchedEffect(focus, ready) {
                        if (focus == null || !ready) return@LaunchedEffect
                        model.mapFocus = null
                        state.layout?.region("S:$focus")?.let { state.zoom(it, visit = true) }
                    }
                    if (chats.isEmpty()) Empty(Icons.map, "Nothing here", "No chats in this time window.")
                    else if (reader) MapList(state, byId, with(density) { top.toDp() }, covered)
                    else MapCanvas(state, byId, spaces, "Map, ${plural(chats.size, "chat")} in ${plural(spaces.size, "Space")}")
                    // read before the Map under it
                    Controls(state, range, Modifier.semantics { isTraversalGroup = true; traversalIndex = -1f }.onSizeChanged { top = it.height }) { model.mapRange = it.name }
                }
            }
        }
    }
    LaunchedEffect(model.mapFocus) { if (model.mapFocus != null) state.list(false) }
}

/** The system's animations are off: nothing glides or blinks. */
@Composable
private fun stillMotion(): Boolean {
    val context = LocalContext.current
    return remember { Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f }
}

/** A screen reader is on: the drawing has nothing for it to read. */
@Composable
private fun reads(): Boolean {
    val manager = LocalContext.current.run { remember { getSystemService(Context.ACCESSIBILITY_SERVICE) as AccessibilityManager } }
    var on by remember { mutableStateOf(manager.isTouchExplorationEnabled) }
    DisposableEffect(manager) {
        val listener = AccessibilityManager.TouchExplorationStateChangeListener { on = it }
        manager.addTouchExplorationStateChangeListener(listener)
        onDispose { manager.removeTouchExplorationStateChangeListener(listener) }
    }
    return on || mapReader
}

/** Map or Team, once some chat leads others; the title and how much there is. */
@Composable
private fun MapBar(state: MapState, subtitle: String) {
    val scale = LocalDensity.current.fontScale
    @Composable
    fun Modes(modifier: Modifier) = Segments(listOf("map" to "Map", "team" to "Team"), if (state.listing) "team" else "map", modifier) { state.list(it == "team") }
    @Composable
    fun Title(modifier: Modifier) = Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        Words("Map", Type.headline, Modifier.semantics { heading() }, lines = 1)
        Words(subtitle, Type.small, color = palette.secondary, lines = 1)
    }
    val teams = state.teams.isNotEmpty()
    if (largeText) return Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), Arrangement.spacedBy(6.dp)) {
        Title(Modifier.fillMaxWidth())
        if (teams) Modes(Modifier)
    }
    BoxWithConstraints(Modifier.fillMaxWidth().padding(horizontal = 16.dp).heightIn(min = 56.dp), Alignment.Center) {
        val modes = 128.dp * scale
        // in the middle when there is room, as on the iPhone, else in what the switch leaves
        val middle = maxWidth >= modes * 2 + 110.dp * scale
        if (teams) Modes(Modifier.align(Alignment.CenterStart).width(modes))
        Title(if (teams && !middle) Modifier.fillMaxWidth().padding(start = modes) else Modifier)
    }
}

// the controls over the Map

@Composable
private fun Pill(modifier: Modifier = Modifier, content: @Composable RowScope.() -> Unit) =
    Surface(modifier, CircleShape, if (palette.dark) palette.card else palette.menu, border = BorderStroke(0.7.dp, palette.line), shadowElevation = if (palette.dark) 0.dp else 3.dp) {
        Row(verticalAlignment = Alignment.CenterVertically, content = content)
    }

/** All › Space › Project, and the time window. */
@Composable
private fun Controls(state: MapState, range: MapRange, modifier: Modifier, pick: (MapRange) -> Unit) {
    val style = Type.sub.copy(fontWeight = FontWeight.Medium)
    val r = state.layout?.region(state.focus)
    val space = r?.let { state.layout?.region("S:${it.spaceId}") }
    @Composable
    fun Crumbs(modifier: Modifier) = Pill(modifier) {
        Row(
            Modifier.clickable(onClickLabel = "Show the whole Map", role = Role.Button) { state.showAll() }.heightIn(min = 44.dp).padding(start = 14.dp, end = if (space == null) 14.dp else 6.dp),
            Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
        ) { Glyph(Icons.grid, 17.dp, palette.text); Words("All", style, lines = 1) }
        if (r == null || space == null) return@Pill
        Glyph(Icons.chevronRight, 11.dp, palette.faint)
        val project = r.kind != MapLayout.Kind.SPACE
        Box(Modifier.weight(1f, fill = false).clickable(role = Role.Button) { state.zoom(space) }.heightIn(min = 44.dp).padding(start = 6.dp, end = if (project) 6.dp else 14.dp), Alignment.CenterStart) {
            Words(space.title, style, color = if (project) palette.secondary else palette.text, lines = 1)
        }
        if (project) {
            Glyph(Icons.chevronRight, 11.dp, palette.faint)
            Words(r.title, style, Modifier.weight(1f, fill = false).padding(start = 6.dp, end = 14.dp), lines = 1)
        }
    }
    @Composable
    fun Range() {
        var open by remember { mutableStateOf(false) }
        Box {
            Pill {
                Row(
                    Modifier.clickable(role = Role.DropdownList) { open = true }.clearAndSetSemantics { contentDescription = "Show chats of"; stateDescription = range.title }
                        .heightIn(min = 44.dp).padding(horizontal = 14.dp),
                    Arrangement.spacedBy(7.dp), Alignment.CenterVertically,
                ) { Glyph(Icons.clock, 17.dp, palette.text); Words(range.title, style, lines = 1) }
            }
            Menu(open, { open = false }, MapRange.entries.map { MenuItem(it.title, if (it == range) Icons.check else Icons.clock) { pick(it) } })
        }
    }
    val pad = modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 2.dp)
    if (largeText) Column(pad, Arrangement.spacedBy(6.dp)) { Crumbs(Modifier); Range() }
    else Row(pad, Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        Box(Modifier.weight(1f)) { Crumbs(Modifier) }
        Range()
    }
}

// a chat's card

/** A sheet over the screen that leaves it in use: as tall as its content, or dragged up to the whole screen; dragged down
 * it closes. `screen` gets how much of it the sheet covers. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Sheet(shown: String?, close: () -> Unit, card: @Composable (String) -> Unit, screen: @Composable (Dp) -> Unit) = BoxWithConstraints(Modifier.fillMaxSize()) {
    val sheet = rememberStandardBottomSheetState(SheetValue.Hidden, skipHiddenState = false)
    val density = LocalDensity.current
    var content by remember { mutableIntStateOf(0) }
    // the one that is closing stays drawn until it is down
    var last by remember { mutableStateOf(shown) }
    if (shown != null && shown != last) last = shown
    // up to the status bar
    val all = maxHeight - with(density) { WindowInsets.statusBars.getTop(this).toDp() } - GRIP
    val peek = if (content == 0) 300.dp else (with(density) { content.toDp() } + GRIP).coerceAtMost(maxHeight * 0.62f)
    LaunchedEffect(shown) { if (shown != null) sheet.partialExpand() else sheet.hide() }
    LaunchedEffect(sheet) { snapshotFlow { sheet.currentValue }.drop(1).collect { if (it == SheetValue.Hidden) close() } }
    BottomSheetScaffold(
        sheetContent = {
            Raised {
                Box(Modifier.fillMaxWidth().height(all).verticalScroll(rememberScrollState())) {
                    Box(Modifier.onSizeChanged { content = it.height }.semantics { if (shown != null) paneTitle = "Chat" }) { last?.let { card(it) } }
                }
            }
        },
        scaffoldState = rememberBottomSheetScaffoldState(sheet), sheetPeekHeight = peek, sheetContainerColor = if (palette.dark) palette.card else palette.page,
        sheetShadowElevation = 12.dp, containerColor = palette.page, sheetDragHandle = { Grip() },
    ) { screen(if (shown != null) peek else 0.dp) }
}

private val GRIP = 24.dp

@Composable
private fun Grip() = Box(Modifier.fillMaxWidth().height(GRIP), Alignment.Center) { Spacer(Modifier.width(36.dp).height(5.dp).background(palette.faint, CircleShape)) }

/** What the chat is doing, where it lives, its last exchange; Open and Pin. */
@Composable
private fun ChatCard(id: String, open: () -> Unit) {
    val model = LocalModel.current
    val a = model.agent(id) ?: return Empty(Icons.chat, "Chat not found", modifier = Modifier.height(200.dp))
    Column(Modifier.fillMaxWidth().padding(start = 24.dp, end = 24.dp, bottom = 16.dp), Arrangement.spacedBy(16.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                StatusDot(a.dot, 10.dp)
                Words(a.title, Type.title.copy(fontWeight = FontWeight.SemiBold), Modifier.semantics { heading() }, lines = if (largeText) 2 else 1)
            }
            val now = LocalNow.current
            val spoken = "${statusLabel(a.dot)}, ${spokenAgo(a.lastActive, now)}"
            Words("${statusLabel(a.dot)} · ${ago(a.lastActive, now).let { if (it == "now") "just now" else "$it ago" }}", Type.sub, Modifier.semantics { contentDescription = spoken }, palette.secondary)
            model.space(a.spaceId)?.let { space ->
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Dot(palette.space(space.id, model.spaces), 7.dp)
                    Words("${space.title} · ${space.projectTitle(a.projectId)}", Type.sub, color = palette.secondary)
                }
            }
        }
        a.lastPrompt?.takeIf { it.isNotEmpty() }?.let { Excerpt("Last prompt", it) }
        a.lastReply?.takeIf { it.isNotEmpty() }?.let { Excerpt("Last reply", it) }
        val pinned = a.pinned == true
        @Composable
        fun buttons(m: Modifier) {
            MainButton("Open", m, Icons.chat, onClick = open)
            MainButton(if (pinned) "Unpin" else "Pin", m, Icons.pin, quiet = true) { model.pin(a) }
        }
        if (largeText) Column(verticalArrangement = Arrangement.spacedBy(10.dp)) { buttons(Modifier.fillMaxWidth()) }
        else Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) { buttons(Modifier.weight(1f)) }
    }
}

@Composable
private fun Excerpt(title: String, text: String) = Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(4.dp)) {
    Words(title.uppercase(), Type.small.copy(fontWeight = FontWeight.SemiBold), Modifier.semantics { contentDescription = title }, palette.secondary)
    Markdown(text)
}
