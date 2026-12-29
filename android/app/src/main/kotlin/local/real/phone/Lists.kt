// The lists of chats: Home, a Space, a project, Search and the switcher (ios/Real/SpacesView.swift).
package local.real.phone

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyItemScope
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import realkit.Agent
import realkit.ChatOrder
import realkit.ChatState
import realkit.RealApi
import realkit.Space
import realkit.TourStep

/** A list screen: the bar whose title appears as the large one scrolls away, pull to refresh, the rows held still under
 * a finger. */
@Composable
fun ListScreen(title: String, subtitle: String?, onBack: (() -> Unit)?, actions: @Composable RowScope.() -> Unit = {}, leading: (@Composable () -> Unit)? = null, bottom: Dp = 32.dp, refresh: (suspend () -> Unit)? = null, rows: LazyListScope.() -> Unit) {
    val model = LocalModel.current
    val scope = rememberCoroutineScope()
    val list = rememberLazyListState()
    var refreshing by remember { mutableStateOf(false) }
    val scrolled by remember { derivedStateOf { list.firstVisibleItemIndex > 0 || list.firstVisibleItemScrollOffset > 90 } }
    LaunchedEffect(list.isScrollInProgress) { model.holdOrder(list.isScrollInProgress) }
    Column(Modifier.fillMaxSize().background(palette.ground)) {
        TopBar(if (scrolled) title else null, onBack, leading = leading, actions = actions)
        ConnectionBanner()
        PullToRefreshBox(refreshing, { scope.launch { refreshing = true; refresh?.invoke() ?: model.refresh(); refreshing = false } }, Modifier.weight(1f)) {
            LazyColumn(Modifier.fillMaxSize(), list, PaddingValues(bottom = bottom)) {
                item("title") { LargeTitle(title, subtitle) }
                rows()
            }
        }
    }
}

/** Rows drawn as one card, each a row of the list, so a long card scrolls well. */
private fun <T> LazyListScope.card(items: List<T>, key: (T) -> Any, line: Dp = 35.dp, more: (@Composable () -> Unit)? = null, row: @Composable LazyItemScope.(T) -> Unit) {
    itemsIndexed(items, { _, x -> key(x) }) { i, x ->
        Column(Modifier.animateItem().padding(horizontal = 16.dp).clip(cardShape(i == 0, i == items.size - 1 && more == null)).background(palette.card)) {
            if (i > 0) Line(line)
            row(x)
        }
    }
    if (more != null) item(key = "more:" + items.firstOrNull()?.let(key)) {
        Column(Modifier.animateItem().padding(horizontal = 16.dp).clip(cardShape(items.isEmpty(), true)).background(palette.card)) { if (items.isNotEmpty()) Line(line); more() }
    }
}

@Composable
private fun More(text: String, onClick: () -> Unit) =
    Words(text, Type.sub.copy(fontWeight = FontWeight.Medium), Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onClick).padding(start = 35.dp, top = 15.dp, bottom = 15.dp), palette.link)

private fun LazyListScope.title(text: String, color: @Composable () -> Color = { palette.text }) =
    item("section:$text") { SectionTitle(text, color(), Modifier.animateItem().padding(start = 16.dp, end = 16.dp, top = 22.dp, bottom = 10.dp)) }

// Home

private const val ROWS = 8

@Composable
fun HomeScreen(go: (Route) -> Unit, actions: @Composable RowScope.() -> Unit) {
    val model = LocalModel.current
    val spaces = model.visibleSpaces
    val space = spaces.firstOrNull { it.id == model.homeSpace }?.id
    val home = ChatOrder.home(model.ordering.filter { space == null || it.spaceId == space })
    val due = model.journal.due(LocalNow.current).filter { space == null || it.spaceId == space }
    // the chat on top, which the tour points at
    val first = (home.needs + home.working + home.open + home.recent).firstOrNull()?.id
    var open by rememberSaveable { mutableStateOf("") }
    ListScreen("Real", homeSubtitle(model), null, { NewChatButton(space); actions() }, if (model.proactive.picture == null) null else ({ OrbButton() })) {
        if (spaces.size > 1) item("chips") { SpaceChips(spaces, space) }
        // notes whose reminder came wait here too, before the chats
        fun group(name: String, chats: List<Agent>, amber: Boolean = false, reminders: List<realkit.Note> = emptyList()) {
            if (chats.isEmpty() && reminders.isEmpty()) return
            title(name) { if (amber) palette.needsTitle else palette.text }
            val all = name in open || chats.size <= ROWS
            card(reminders + if (all) chats else chats.take(ROWS), { if (it is Agent) it.id else "note:" + (it as realkit.Note).id }, more = if (all) null else ({ More("Show ${chats.size - ROWS} more") { open += name } })) { a ->
                if (a !is Agent) return@card ReminderRow(a as realkit.Note, inSpace = space != null)
                val now = model.current(a)
                ChatItem(now, { go(Route.Chat(a.id)) }, Modifier.tourTarget(TourStep.CHAT, a.id == first)) {
                    Box(Modifier.dimmed(a.id)) { ChatRow(now, if (space == null) PlaceText.FULL else PlaceText.PROJECT, RowText.EVENT) }
                }
            }
        }
        group("Needs you", home.needs, amber = true, due)
        group("Working", home.working)
        group("Open", home.open)
        group("Recent", home.recent)
        if (spaces.isNotEmpty()) {
            item("section:Spaces") {
                Row(Modifier.animateItem().padding(start = 16.dp, end = 8.dp, top = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    SectionTitle("Spaces", modifier = Modifier.weight(1f))
                    IconButton(Icons.plus, "New Space", enabled = model.ready) { go(Route.NewSpace) }
                }
            }
            itemsIndexed(spaces, { _, s -> "space:" + s.id }) { _, s -> SpaceCard(s) { go(Route.Space(s.id)) } }
        } else item("empty") {
            if (model.loaded) Empty(Icons.layers, "No Spaces yet", "A Space is a folder on your computer; its folders are its projects.", Modifier.padding(top = 80.dp)) { MainButton("New Space", icon = Icons.plus, enabled = model.ready) { go(Route.NewSpace) } }
            else Busy(Modifier.padding(top = 160.dp))
        }
    }
}

/** The pencil of a list: a new chat in its Space (and project). Off while no computer answers or there is no Space. */
@Composable
private fun NewChatButton(spaceId: String?, projectId: String? = null, exact: Boolean = false) {
    val model = LocalModel.current
    IconButton(Icons.compose, "New Chat", enabled = model.ready && model.spaces.any { !it.isOther }) { model.newChat = NewChat(spaceId, projectId, exact) }
}

private fun homeSubtitle(model: AppModel): String {
    val (all, on) = model.machineCount
    val name = if (!model.manyMachines) model.computerName else if (on == all) "$all computers" else "$on of $all computers online"
    if (!model.ready) return name
    val working = model.live.count { it.status == "working" }
    val needs = model.live.count { it.status == "needs_input" }
    return listOfNotNull(name, "$working working".takeIf { working > 0 }, "$needs waiting".takeIf { needs > 0 }).joinToString(" · ")
}

/** "All · Northwind · Research …": narrows the lists to one Space, with how many of its chats need you. */
@Composable
private fun SpaceChips(spaces: List<Space>, current: String?) {
    val model = LocalModel.current
    @Composable
    fun chip(title: String, id: String, accent: Color?) {
        val needs = if (id.isEmpty()) 0 else model.live.count { it.spaceId == id && it.state == ChatState.NEEDS }
        SpaceChip(title, accent, current.orEmpty() == id, Modifier.semantics { if (needs > 0) stateDescription = "$needs need you" }, {
            if (needs > 0) Words("$needs", Type.small.copy(fontWeight = FontWeight.Bold), Modifier.clearAndSetSemantics {}.background(palette.needs, CircleShape).padding(horizontal = 7.dp, vertical = 1.dp), Color.Black)
        }) { model.homeSpace = id }
    }
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), Arrangement.spacedBy(8.dp)) {
        chip("All", "", null)
        spaces.forEach { chip(it.title, it.id, palette.space(it.id, model.spaces)) }
    }
}

/** A Space's mark: its initials on its accent colour. */
@Composable
fun SpaceMark(space: Space, size: Dp = 46.dp) {
    val c = palette.space(space.id, LocalModel.current.spaces)
    Box(
        Modifier.size(size).background(Brush.verticalGradient(listOf(c.copy(alpha = 0.88f), c)), RoundedCornerShape(size * 0.3f)).clearAndSetSemantics {}, contentAlignment = Alignment.Center,
    ) { androidx.compose.material3.Text(initials(space.title), color = Color.White, fontSize = (size.value * 0.36f / androidx.compose.ui.platform.LocalDensity.current.fontScale).sp, fontWeight = FontWeight.Bold) }
}

@Composable
private fun SpaceCard(space: Space, onOpen: () -> Unit) {
    val model = LocalModel.current
    val chats = model.chats(space.id)
    val projects = (chats.mapNotNull { it.projectId } + space.projects.orEmpty().map { it.id }).toSet().size
    val big = largeText
    Column(
        Modifier.dimmed(space.id).padding(horizontal = 16.dp, vertical = 6.dp).fillMaxWidth().clip(RoundedCornerShape(22.dp)).background(palette.card).clickable(role = Role.Button, onClick = onOpen)
            .semantics(mergeDescendants = true) {}.padding(16.dp),
        Arrangement.spacedBy(12.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
            if (!big) SpaceMark(space)
            Column(Modifier.weight(1f)) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Words(space.title, Type.headline, Modifier.alignByBaseline(), lines = if (big) 2 else 1)
                    model.placeName(space.id)?.let { Words(it, Type.sub, Modifier.weight(1f, fill = false).alignByBaseline(), palette.secondary, 1) }
                }
                Words(plural(chats.size, "chat") + if (projects > 0) " · " + plural(projects, "project") else "", Type.sub, color = palette.quiet)
                if (big) Counts(chats, Modifier.padding(top = 4.dp))
            }
            if (!big) Counts(chats)
            Glyph(Icons.chevronRight, 16.dp, palette.faint)
        }
        val latest = chats.firstOrNull()
        if (latest != null && !big) {
            Line()
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                StatusDot(latest.dot, 7.dp)
                Row(Modifier.weight(1f), Arrangement.spacedBy(8.dp)) {
                    Words(latest.title, Type.sub.copy(fontWeight = FontWeight.Medium), lines = 1)
                    Words(preview(latest.lastPrompt.orEmpty()), Type.sub, Modifier.weight(1f), palette.quiet, 1)
                }
                Words(ago(latest.lastActive, LocalNow.current), Type.note, color = palette.quiet)
            }
        }
    }
}

/** How many chats need you and how many work: a dot and the number in its colour. */
@Composable
private fun Counts(chats: List<Agent>, modifier: Modifier = Modifier, total: Boolean = false) {
    val needs = chats.count { it.state == ChatState.NEEDS }
    val working = chats.count { it.state == ChatState.WORKING }
    // a Space also counts its open chats; a project says how many it has in all
    val open = if (total) 0 else chats.count { it.state == ChatState.OPEN }
    if (needs + working + open == 0 && !(total && chats.isNotEmpty())) return
    Row(
        modifier.clearAndSetSemantics { contentDescription = listOfNotNull("$needs need you".takeIf { needs > 0 }, "$working working".takeIf { working > 0 }, "$open open".takeIf { open > 0 }, plural(chats.size, "chat").takeIf { total }).joinToString(", ") },
        Arrangement.spacedBy(10.dp), Alignment.CenterVertically,
    ) {
        @Composable
        fun count(n: Int, dot: Color, ink: Color) = Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
            Dot(dot, 8.dp)
            Words("$n", Type.sub.copy(fontWeight = FontWeight.SemiBold), color = ink)
        }
        if (needs > 0) count(needs, palette.needs, if (total) palette.needsText else palette.text)
        if (working > 0) count(working, palette.accent, if (total) palette.link else palette.text)
        if (open > 0) count(open, palette.open, palette.text)
        if (total) Words("${chats.size}", Type.sub, color = palette.secondary)
    }
}

// a Space

@Composable
fun SpaceScreen(spaceId: String, go: (Route) -> Unit, onBack: () -> Unit) {
    val model = LocalModel.current
    val space = model.space(spaceId)
    val chats = model.ordering.filter { it.spaceId == spaceId }
    val archived = ChatOrder.archived(model.agents, spaceId)
    val byProject = chats.groupBy { it.projectId }
    val sort = ChatOrder.ProjectSort.entries.firstOrNull { it.name == model.projectSort } ?: ChatOrder.ProjectSort.RECENT
    /** Projects made on this screen: they stay in view though they have no chats yet. */
    var made by rememberSaveable { mutableStateOf("") }
    var adding by rememberSaveable { mutableStateOf(false) }
    var query by rememberSaveable { mutableStateOf("") }
    val own = space != null && !space.isOther && space.root != null
    val projects = ChatOrder.spaceProjects(space?.projects.orEmpty().map { it.id }, chats, sort) { space?.projectTitle(it) ?: it }
    val rows = ChatOrder.spaceRows(projects, chats, LocalNow.current.toDouble(), made.lines().filter { it.isNotEmpty() }.toSet())
    val home = ChatOrder.home(chats)
    val live = home.needs + home.working
    var showsArchived by rememberSaveable { mutableStateOf(false) }
    val closing = remember(spaceId) { Closing() }

    val folds = model.spaceFolds.lines().filter { it.isNotEmpty() }.toSet()
    fun isOpen(key: String) = ("$spaceId/$key" in folds) == (key == "older")
    fun toggle(key: String) { model.spaceFolds = "$spaceId/$key".let { if (it in folds) folds - it else folds + it }.sorted().joinToString("\n") }

    val place = listOfNotNull(model.placeName(spaceId)?.let { if (model.readyFor(spaceId)) it else "$it · offline" }, shortPath(space?.root)).joinToString(" · ")
    // searching: every project whose name has each word, in the list's order (General last), with no sections
    val q = query.trim()
    val hits = if (q.isEmpty()) emptyList() else (rows.shown + rows.older + if (rows.general) listOf(null) else emptyList()).filter { ChatOrder.match(q, listOf(space?.projectTitle(it) ?: it ?: "General"), emptyList()) > 0 }
    ListScreen(space?.title ?: "Space", place, onBack, {
        IconButton(Icons.map, "Show on Map") { model.mapFocus = spaceId }
        if (space?.isOther == false) NewChatButton(spaceId)
    }) {
        fun projectRows(ids: List<String?>) = card(ids, { "project:" + (it ?: "") }, 56.dp) { id ->
            val title = space?.projectTitle(id) ?: id ?: "General"
            ProjectRow(title, id == null, byProject[id].orEmpty().map(model::current), if (space?.isOther != false) null else ({ model.newChat = NewChat(spaceId, id, exact = true) }), model.readyFor(spaceId)) { go(Route.Project(spaceId, id)) }
        }
        if (projects.size > 1) item("find") { SearchField(query, { query = it }, Modifier.padding(horizontal = 16.dp).padding(bottom = 4.dp), "Find a project") }
        if (q.isNotEmpty()) {
            if (hits.isEmpty()) item("no match") { Empty(Icons.search, "No projects match", "No project in ${space?.title ?: "this Space"} has “$q” in its name.", Modifier.padding(top = 40.dp)) }
            else { item("gap") { Spacer(Modifier.size(12.dp)) }; projectRows(hits) }
            return@ListScreen
        }
        if (live.isNotEmpty()) {
            section("now", "Now", null, isOpen("now"), { toggle("now") })
            if (isOpen("now")) card(live, { it.id }) { a ->
                val now = model.current(a)
                ChatItem(now, { go(Route.Chat(a.id)) }) { ChatRow(now, PlaceText.INLINE, lines = 1, chevron = true) }
            }
        }
        if (own || rows.shown.isNotEmpty()) {
            // a Space without projects has a New project row: no second button for it
            val none = own && projects.all { it == null }
            section("active", if (rows.quiet) "Recent" else "Active", rows.shown.size, isOpen("active"), { toggle("active") }) {
                Row {
                    if (!none) SortButton(sort) { model.projectSort = it.name }
                    if (own && !none) IconButton(Icons.plus, "New Project", enabled = !adding && model.readyFor(spaceId)) { adding = true; if (!isOpen("active")) toggle("active") }
                }
            }
            if (isOpen("active")) {
                if (adding) item("new project") { Card(Modifier.animateItem().padding(horizontal = 16.dp).padding(bottom = 10.dp)) { NewProjectField(spaceId) { id -> if (id != null) made += "\n$id"; adding = false } } }
                else if (none) item("first project") {
                    Card(Modifier.animateItem().padding(horizontal = 16.dp)) {
                        Row(Modifier.fillMaxWidth().clickable(model.readyFor(spaceId), role = Role.Button) { adding = true }.heightIn(min = 56.dp).padding(horizontal = 14.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
                            Glyph(Icons.plus, 24.dp, palette.link); Words("New project", Type.body, color = palette.link)
                        }
                    }
                }
                projectRows(rows.shown)
            }
        }
        if (rows.older.isNotEmpty()) {
            section("older", "Older", rows.older.size, isOpen("older"), { toggle("older") })
            if (isOpen("older")) projectRows(rows.older)
        }
        if (rows.general) {
            item("gap") { Spacer(Modifier.size(20.dp)) }
            projectRows(listOf(null))
        }
        if (archived.isNotEmpty()) {
            section("archived", "Archived", archived.size, showsArchived, { showsArchived = !showsArchived })
            if (showsArchived) card(archived, { it.id }) { a -> ChatItem(a, { go(Route.Chat(a.id)) }) { ChatRow(a, PlaceText.INLINE, lines = 1, chevron = true) } }
        }
        val closed = space?.closed
        if (closed != null && !space.isOther) item("closed") { ClosedSwitch(spaceId, closed, closing) }
    }
}

/** What was asked of the computer and not answered yet, and its last refusal: kept while the switch is scrolled away. */
private class Closing {
    var asked by mutableStateOf<Boolean?>(null)
    var refused by mutableStateOf<String?>(null)
}

/** Closed to other Spaces, at the end of a Space (the computer's Space Settings has the same switch and words). It
 * shows what the computer says: moved, it waits for the answer, and goes back with the reason when refused. */
@Composable
private fun ClosedSwitch(spaceId: String, closed: Boolean, state: Closing) = Column(Modifier.padding(horizontal = 16.dp).padding(top = 10.dp)) {
    val model = LocalModel.current
    Group(null, null, {
        SwitchRow("Closed to other Spaces", state.asked ?: closed, state.asked == null && model.readyFor(spaceId)) { on ->
            state.asked = on
            state.refused = null
            model.scope.launch {
                try {
                    model.setClosed(spaceId, on)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    state.refused = AppModel.describe(e)
                } finally {
                    state.asked = null
                }
            }
        }
    })
    state.refused?.let { Words(it, Type.note, Modifier.padding(horizontal = 16.dp).padding(top = 8.dp).semantics { liveRegion = LiveRegionMode.Polite }, palette.failed) }
    Words(
        "Chats of other Spaces do not see this Space in Real and cannot write to it. Its own chats work as before. Agents run under your user account, so they can still read this Space’s files on disk.",
        Type.note, Modifier.padding(horizontal = 16.dp, vertical = 8.dp), palette.secondary,
    )
}

@Composable
private fun Note(text: String) = Card(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) { Words(text, Type.sub, Modifier.padding(16.dp), palette.secondary) }

/** A section whose header folds and opens it: a chevron, the name, how many rows it has. */
private fun LazyListScope.section(key: String, title: String, count: Int?, open: Boolean, toggle: () -> Unit, tools: (@Composable () -> Unit)? = null) = item("section:$key") { Column(Modifier.animateItem()) {
    val turn by animateFloatAsState(if (open) 90f else 0f, label = "chevron")
    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 12.dp, top = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(
            Modifier.weight(1f).heightIn(min = 48.dp).clip(RoundedCornerShape(12.dp)).clickable(onClickLabel = if (open) "Fold" else "Open", role = Role.Button, onClick = toggle)
                .semantics(mergeDescendants = true) { heading(); stateDescription = if (open) "Open" else "Folded" }.padding(horizontal = 4.dp),
            Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
        ) {
            Glyph(Icons.chevronRight, 16.dp, palette.secondary, modifier = Modifier.rotate(turn))
            Words(title, Type.headline, lines = 1)
            if (count != null) Words("$count", Type.sub, color = palette.secondary)
        }
        if (!largeText) tools?.invoke()
    }
    // the largest text: the header's buttons go under its name
    if (largeText) Box(Modifier.padding(start = 16.dp)) { tools?.invoke() }
} }

@Composable
private fun SortButton(sort: ChatOrder.ProjectSort, pick: (ChatOrder.ProjectSort) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        IconButton(Icons.sort, "Sort Projects", Modifier.semantics { stateDescription = sort.label }) { open = true }
        Menu(open, { open = false }, ChatOrder.ProjectSort.entries.map { s -> MenuItem(s.label, if (s == sort) Icons.check else Icons.sort) { pick(s) } })
    }
}

/** A project, as a folder: its name and newest chat with when; who waits and who works, how many chats. */
@Composable
private fun ProjectRow(title: String, general: Boolean, chats: List<Agent>, newChat: (() -> Unit)?, ready: Boolean, onOpen: () -> Unit) {
    val newest = ChatOrder.newestFirst(chats).firstOrNull()
    val now = LocalNow.current
    val busy = chats.any { it.state == ChatState.NEEDS || it.state == ChatState.WORKING }
    Row(
        Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onOpen).semantics(mergeDescendants = true) { if (chats.isEmpty()) stateDescription = "No chats" }
            .heightIn(min = 60.dp).padding(start = 14.dp, end = if (newChat != null) 4.dp else 14.dp, top = 6.dp, bottom = 6.dp),
        Arrangement.spacedBy(14.dp), Alignment.CenterVertically,
    ) {
        if (!largeText) Glyph(if (general) Icons.inbox else Icons.folder, 24.dp, if (chats.isEmpty()) palette.faint else palette.secondary)
        Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
            androidx.compose.material3.Text(
                title, color = if (chats.isEmpty()) palette.secondary else palette.text, maxLines = 1, overflow = TextOverflow.MiddleEllipsis,
                style = Type.headline.copy(fontWeight = if (busy) FontWeight.SemiBold else FontWeight.Normal),
            )
            if (newest != null) Words("${newest.title} · ${ago(newest.lastActive, now)}", Type.sub, color = palette.quiet, lines = 1)
            if (largeText) Counts(chats, total = true)
        }
        if (!largeText) Counts(chats, total = true)
        // + starts a chat there without opening the project
        if (newChat != null) IconButton(Icons.plus, "New Chat in $title", enabled = ready, onClick = newChat) else Glyph(Icons.chevronRight, 16.dp, palette.faint)
    }
}

/** One project's chats (null: General): the pinned first, then the newest; the ones asleep for days wait. */
@Composable
fun ProjectScreen(spaceId: String, projectId: String?, go: (Route) -> Unit, onBack: () -> Unit) {
    val model = LocalModel.current
    val space = model.space(spaceId)
    val (shown, older) = ChatOrder.project(model.ordering.filter { it.spaceId == spaceId && it.projectId == projectId }, LocalNow.current.toDouble())
    var all by rememberSaveable { mutableStateOf(false) }
    ListScreen(space?.projectTitle(projectId) ?: "Project", space?.title, onBack, { if (space?.isOther == false) NewChatButton(spaceId, projectId, exact = true) }) {
        if (shown.isEmpty()) item("none") { Note("No chats here yet.") }
        card(if (all) shown + older else shown, { it.id }, more = if (all || older.isEmpty()) null else ({ More("Show ${older.size} older") { all = true } })) { a ->
            val now = model.current(a)
            ChatItem(now, { go(Route.Chat(a.id)) }) { ChatRow(now, chevron = true) }
        }
    }
}

// Search and the switcher

@Composable
fun SearchField(text: String, onText: (String) -> Unit, modifier: Modifier = Modifier, hint: String = "Search chats") = BasicTextField(
    text, onText, modifier.fillMaxWidth().semantics { contentDescription = hint }, textStyle = Type.body.copy(color = palette.text), singleLine = true, cursorBrush = SolidColor(palette.link),
    decorationBox = { field ->
        Row(Modifier.clip(CircleShape).background(palette.fill).heightIn(min = 48.dp).padding(start = 14.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            Glyph(Icons.search)
            Box(Modifier.weight(1f)) {
                if (text.isEmpty()) Words(hint, Type.body, color = palette.secondary, lines = 1)
                field()
            }
            if (text.isNotEmpty()) IconButton(Icons.close, "Clear", tint = palette.secondary) { onText("") } else Spacer(Modifier.size(48.dp))
        }
    },
)

@Composable
fun SearchScreen(go: (Route) -> Unit) {
    var query by rememberSaveable { mutableStateOf("") }
    Column(Modifier.fillMaxSize().background(palette.ground)) {
        TopBar(null, null)
        LargeTitle("Search", null)
        SearchField(query, { query = it }, Modifier.padding(horizontal = 16.dp))
        ChatFinder(null, query, Modifier.weight(1f)) { go(Route.Chat(it)) }
    }
}

/** The passage that matched, its words in bold; "You:" before your own. */
private fun passage(s: RealApi.Hit.Passage) = buildAnnotatedString {
    if (s.role == "user") append("You: ")
    val at = length
    append(s.text)
    for (r in s.ranges) if (r.size == 2 && r[0] in 0..r[1] && r[1] <= s.text.length) addStyle(SpanStyle(fontWeight = FontWeight.Bold), at + r[0], at + r[1])
}

/** Before typing: Back to the chat before, this chat's project, Needs you, Recent. Typing: every word in the Space,
 * project or chat name first, then in a prompt or reply. */
@Composable
fun ChatFinder(current: String?, query: String, modifier: Modifier = Modifier, pick: (String) -> Unit) {
    val model = LocalModel.current
    val q = query.trim()
    val me = current?.let(model::agent)
    val live = model.live
    // the computers' own search: conversations and older chats too, each with the passage that matched
    var deep by remember { mutableStateOf("" to emptyList<RealApi.Hit>()) }
    var asking by remember { mutableStateOf(false) }
    LaunchedEffect(q) {
        if (q.isEmpty()) return@LaunchedEffect
        asking = true
        delay(150)
        deep = q to model.search(q)
        asking = false
    }
    val hits = if (deep.first == q) deep.second.associateBy { it.agent.id } else emptyMap()
    val found = if (q.isEmpty()) emptyList() else {
        fun rank(a: Agent) = model.space(a.spaceId).let { s -> ChatOrder.match(q, listOfNotNull(s?.title, s?.projectTitle(a.projectId), a.title), listOfNotNull(a.lastPrompt, a.lastReply)) }
        val here = ChatOrder.newestFirst(model.agents).map { it to rank(it) }.filter { it.second > 0 }.sortedWith(compareBy({ it.first.archived == true }, { -it.second })).map { it.first }
        (hits.values.map { model.agent(it.agent.id) ?: it.agent } + here).distinctBy { it.id }.take(50)
    }
    fun LazyListScope.chats(name: String?, list: List<Agent>, place: PlaceText?) {
        if (list.isEmpty()) return
        if (name != null) item("title:$name") { Words(name, Type.sub.copy(fontWeight = FontWeight.SemiBold), Modifier.padding(start = 20.dp, top = 20.dp, bottom = 8.dp, end = 20.dp).semantics { heading() }, palette.secondary) }
        card(list, { "$name:${it.id}" }) { a ->
            // the chat you are in cannot be picked
            if (a.id == current) return@card Box(Modifier.alpha(0.45f)) { ChatRow(a, place, lines = 1) }
            ChatItem(a, { hits[a.id]?.let { model.remember(it.agent) }; pick(a.id) }, swipes = false) { ChatRow(a, place, lines = 1, passage = hits[a.id]?.snippet?.let(::passage)) }
        }
    }
    if (q.isNotEmpty() && found.isEmpty() && asking) return Busy(modifier)
    if (q.isNotEmpty() && found.isEmpty()) return Empty(Icons.search, "No results for “$q”", "Check the spelling or try other words.", modifier.imePadding())
    LazyColumn(modifier.fillMaxWidth().imePadding(), contentPadding = PaddingValues(top = 12.dp, bottom = 32.dp)) {
        if (q.isNotEmpty()) return@LazyColumn chats(null, found, PlaceText.FULL)
        if (current != null) model.previous(current)?.let { before ->
            item("back") {
                Card(Modifier.padding(horizontal = 16.dp).clickable(role = Role.Button) { pick(before.id) }) {
                    Row(Modifier.padding(16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { Glyph(Icons.back, tint = palette.link); Words("Back to ${before.title}", Type.body, lines = 1) }
                }
            }
        }
        if (me != null) {
            val space = model.space(me.spaceId)
            val near = ChatOrder.project(live.filter { it.spaceId == me.spaceId && it.projectId == me.projectId }, System.currentTimeMillis().toDouble()).first
            chats("${space?.title.orEmpty()} › ${space?.projectTitle(me.projectId).orEmpty()}", near.filter { it.id != me.id }, null)
        }
        chats("Needs you", ChatOrder.home(live).needs.filter { it.id != current }, PlaceText.FULL)
        val opened = model.opened.filter { it != current }.mapNotNull(model::agent).filter { it.archived != true && it.state != ChatState.NEEDS }.take(8)
        chats("Recent", opened.ifEmpty { if (current == null) ChatOrder.newestFirst(live).take(8) else emptyList() }, PlaceText.FULL)
    }
}
