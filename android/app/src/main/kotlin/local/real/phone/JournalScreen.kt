// AJournal: what waits (reminders that came, notes for the computer), then the notes by place, and a place's notes as
// cards (ios/Real/JournalView.swift, JournalHome.swift).
package local.real.phone

import android.text.format.DateFormat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import realkit.ChatOrder
import realkit.JournalHome
import realkit.JournalIndex
import realkit.Note
import realkit.NoteScope
import realkit.Times

/** How a time is written: English words, the hours as this phone shows them. */
val times: Times @Composable get() { val c = LocalContext.current; return remember(DateFormat.is24HourFormat(c)) { Times(DateFormat.is24HourFormat(c)) } }

/** The Spaces a note can go to: the first computer's own. */
val AppModel.journalSpaces get() = spaces.filter { !it.isOther && realkit.MachineId.machine(it.id) == null }

/** Each Space's projects as the Spaces tab orders them, taken when the screen appears: nothing moves while you look. */
@Composable
private fun projectOrder(): Map<String, List<String>> {
    val model = LocalModel.current
    return remember(model.loaded, model.projectSort) {
        val sort = ChatOrder.ProjectSort.entries.firstOrNull { it.name == model.projectSort } ?: ChatOrder.ProjectSort.RECENT
        model.journalSpaces.associate { s -> s.id to ChatOrder.spaceProjects(s.projects.orEmpty().map { it.id }, model.live.filter { it.spaceId == s.id }, sort) { s.projectTitle(it) }.filterNotNull() }
    }
}

@Composable
fun JournalScreen(go: (Route) -> Unit) {
    val model = LocalModel.current
    val store = model.journal
    val now = LocalNow.current
    val order = projectOrder()
    var query by rememberSaveable { mutableStateOf("") }
    val index = remember(store.notes, model.spaces, order) { JournalIndex(store.notes, model.journalSpaces, order) }
    val open = { n: Note -> go(Route.Note(n.id)) }
    val kept = store.waiting.map { it.shown() }
    val none = store.notes.isEmpty() && kept.isEmpty()
    Box(Modifier.fillMaxSize()) {
        ListScreen("AJournal", null, null, bottom = ROOM, refresh = store::load) {
            item("search") { SearchField(query, { query = it }, Modifier.padding(horizontal = 16.dp).padding(bottom = 14.dp), "Search Notes") }
            if (query.isNotBlank()) return@ListScreen found(store.notes.filter { it.matches(query) }, NoteScope.All, query, open)
            if (none) return@ListScreen item("empty") {
                if (store.loaded) Empty(Icons.journal, "No Notes", "Write an idea down, add a photo or record your voice. Tap + to start.", Modifier.padding(top = 60.dp)) else Busy(Modifier.padding(top = 160.dp))
            }
            item("insights") { InsightsLine(JournalHome.insights((store.notes + kept).distinctBy { it.id }.map { it.createdAt }, now)) }
            if (kept.isNotEmpty()) item("waiting") { WaitingCard("Waiting for ${model.computerName}", Icons.upload, palette.link, palette.accent, kept, false, open) }
            val due = store.due(now).filter { n -> kept.none { it.id == n.id } }
            if (due.isNotEmpty()) item("reminders") { WaitingCard("Reminders", Icons.clock, palette.needsText, palette.needs, due, true, open) }
            if (store.notes.isEmpty()) return@ListScreen
            item("strip") { SpacesStrip(index) { go(Route.JournalPlace(it)) } }
            items(index.shelves.filter { it.notes.isNotEmpty() }, { "shelf:" + it.id }) { s -> ShelfCard(s, Modifier.animateItem()) { go(Route.JournalPlace(it)) } }
            index.unsorted?.let { p -> item("unsorted") { Card(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) { PlaceRows(listOf(p), palette.secondary) { go(Route.JournalPlace(it)) } } } }
        }
        if (query.isEmpty()) NewNoteButton { go(Route.Note(store.begin())) }
    }
}

/** A place's notes as cards, newest first, by month; a Space's page starts with its projects. The + writes a note here. */
@Composable
fun JournalPlaceScreen(scope: NoteScope, go: (Route) -> Unit, back: () -> Unit) {
    val model = LocalModel.current
    val store = model.journal
    val now = LocalNow.current
    val order = projectOrder()
    var query by rememberSaveable { mutableStateOf("") }
    val all = remember(store.notes, scope) { store.notes.filter { it in scope } }
    val open = { n: Note -> go(Route.Note(n.id)) }
    val space = scope.place.spaceId?.let { id -> model.space(id)?.title ?: id }
    val title = when (scope) {
        NoteScope.All -> "All Notes"
        NoteScope.Unsorted -> "Unsorted"
        is NoteScope.Space -> space!!
        is NoteScope.General -> "General"
        is NoteScope.Project -> model.space(scope.space)?.projectTitle(scope.id) ?: scope.id
    }
    val subtitle = listOfNotNull(space.takeIf { scope !is NoteScope.Space }, plural(all.size, "note").takeIf { all.isNotEmpty() }).joinToString(" · ")
    Box(Modifier.fillMaxSize()) {
        ListScreen(title, subtitle, back, bottom = ROOM, refresh = store::load) {
            item("search") { SearchField(query, { query = it }, Modifier.padding(horizontal = 16.dp).padding(bottom = 8.dp), "Search Notes") }
            if (query.isNotBlank()) return@ListScreen found(all.filter { it.matches(query) }, scope, query, open)
            // one changed here is among the others already: it is not shown twice
            val kept = store.waiting.map { it.shown() }.filter { it in scope }
            items(kept, { "waiting:" + it.id }) { n -> NoteCard(n, scope, waiting = true) { open(n) } }
            val shelf = (scope as? NoteScope.Space)?.let { s -> JournalIndex(all, model.journalSpaces, order).shelves.firstOrNull { it.id == s.id } }
            if (shelf != null && shelf.places.size > 1) item("projects") { Card(Modifier.padding(horizontal = 16.dp, vertical = 7.dp)) { PlaceRows(shelf.places, palette.space(shelf.id, model.spaces)) { go(Route.JournalPlace(it)) } } }
            if (all.isEmpty() && kept.isEmpty()) item("empty") { if (store.loaded) Empty(Icons.journal, "No Notes", "Tap + to write one here.", Modifier.padding(top = 80.dp)) else Busy(Modifier.padding(top = 160.dp)) }
            val ids = kept.mapTo(HashSet()) { it.id }
            for ((month, notes) in JournalHome.months(all.filter { it.id !in ids }, now)) {
                item("month:$month") { SectionTitle(month, modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 6.dp)) }
                items(notes, { it.id }) { n -> Box(Modifier.animateItem()) { NoteCard(n, scope) { open(n) } } }
            }
        }
        if (query.isEmpty()) NewNoteButton { go(Route.Note(store.begin(scope.place), locked = scope.place.spaceId)) }
    }
}

private val ROOM = 104.dp

private fun LazyListScope.found(notes: List<Note>, scope: NoteScope, query: String, open: (Note) -> Unit) {
    if (notes.isEmpty()) item("none") { Empty(Icons.search, "No Results for “${query.trim()}”", "Check the spelling or try a new search.", Modifier.padding(top = 60.dp)) }
    items(notes, { it.id }) { n -> NoteCard(n, scope) { open(n) } }
}

/** The round + over the end of a list. */
@Composable
private fun BoxScope.NewNoteButton(onClick: () -> Unit) = Box(
    Modifier.align(Alignment.BottomEnd).padding(end = 18.dp, bottom = 18.dp).shadow(6.dp, CircleShape).size(60.dp).background(palette.button, CircleShape).clickable(role = Role.Button, onClick = onClick),
    contentAlignment = Alignment.Center,
) { Glyph(Icons.plus, 30.dp, Color.White, "New Note") }

/** "5 weeks in a row · 50 notes this year on 21 days" */
@Composable
private fun InsightsLine(i: JournalHome.Insights) = Row(Modifier.padding(horizontal = 20.dp).padding(bottom = 14.dp), Arrangement.spacedBy(5.dp)) {
    if (i.weeks > 0) Glyph(Icons.flameFilled, 17.dp, palette.flame)
    val number = SpanStyle(palette.text, fontWeight = FontWeight.SemiBold)
    Words(buildAnnotatedString {
        fun add(n: Int, one: String, many: String) { withStyle(number) { append("$n") }; append(" " + if (n == 1) one else many) }
        if (i.weeks > 0) { add(i.weeks, "week", "weeks in a row"); append(" · ") }
        add(i.notes, "note this year", "notes this year")
        if (i.days > 0) { append(" on "); add(i.days, "day", "days") }
    }, Type.note, color = palette.secondary)
}

/** Every journal at a glance: All, each Space with its mark (dimmed without notes), Unsorted. */
@Composable
private fun SpacesStrip(index: JournalIndex, go: (NoteScope) -> Unit) {
    @Composable
    fun symbol(icon: ImageVector, color: Color) = Box(Modifier.size(46.dp).background(color.copy(alpha = 0.18f), RoundedCornerShape(13.8.dp)), contentAlignment = Alignment.Center) { Glyph(icon, 24.dp, color) }
    @Composable
    fun one(scope: NoteScope, title: String, empty: Boolean = false, mark: @Composable () -> Unit) = Column(
        Modifier.clip(RoundedCornerShape(12.dp)).clickable(role = Role.Button) { go(scope) }.clearAndSetSemantics { contentDescription = if (empty) "$title, no notes" else title }.widthIn(56.dp, 104.dp).padding(4.dp),
        Arrangement.spacedBy(6.dp), Alignment.CenterHorizontally,
    ) {
        Box(Modifier.alpha(if (empty) 0.4f else 1f)) { mark() }
        Words(title, Type.small.copy(fontWeight = FontWeight.Medium), color = if (empty) palette.secondary else palette.text, lines = 1)
    }
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp).padding(bottom = 8.dp), Arrangement.spacedBy(8.dp)) {
        one(NoteScope.All, "All") { symbol(Icons.journal, palette.accent) }
        for (s in index.shelves) one(NoteScope.Space(s.id), s.title, s.notes.isEmpty()) { s.space?.let { SpaceMark(it) } ?: symbol(Icons.folder, palette.secondary) }
        if (index.unsorted != null) one(NoteScope.Unsorted, "Unsorted") { symbol(Icons.inbox, palette.secondary) }
    }
}

/** A Space with notes: its head in its colour, then its projects. The head opens all its notes; the chevron folds it. */
@Composable
private fun ShelfCard(shelf: JournalIndex.Shelf, modifier: Modifier, go: (NoteScope) -> Unit) {
    val model = LocalModel.current
    val accent = if (shelf.space == null) palette.secondary else palette.space(shelf.id, model.spaces)
    val folds = model.journalFolded.lines().filter { it.isNotEmpty() }
    val folded = shelf.id in folds
    val projects = shelf.places.count { it.scope is NoteScope.Project }
    val turn by animateFloatAsState(if (folded) -90f else 0f, label = "fold")
    Card(modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
        Row(Modifier.fillMaxWidth().background(accent.copy(alpha = 0.17f)), verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.weight(1f).clickable(role = Role.Button) { go(NoteScope.Space(shelf.id)) }.semantics(mergeDescendants = true) {}.padding(start = 14.dp, top = 12.dp, bottom = 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                shelf.space?.let { SpaceMark(it, 36.dp) }
                Column {
                    Words(shelf.title, Type.headline, lines = 2)
                    Words(plural(shelf.notes.size, "note") + if (projects > 0) " · " + plural(projects, "project") else "", Type.note, color = palette.secondary)
                }
            }
            Box(
                Modifier.padding(horizontal = 4.dp).size(48.dp).clip(CircleShape).clickable(role = Role.Button) { model.journalFolded = (if (folded) folds - shelf.id else folds + shelf.id).joinToString("\n") },
                contentAlignment = Alignment.Center,
            ) { Glyph(Icons.chevronDown, 18.dp, accent, if (folded) "Show projects of ${shelf.title}" else "Hide projects of ${shelf.title}", Modifier.rotate(turn)) }
        }
        if (!folded) PlaceRows(shelf.places, accent, go)
    }
}

/** A Space's projects (or Unsorted): the last photo or what the notes are, the name, when and what the last one is, how many. */
@Composable
private fun PlaceRows(places: List<JournalIndex.Place>, accent: Color, go: (NoteScope) -> Unit) = places.forEachIndexed { i, p ->
    if (i > 0) Line(66.dp)
    val last = p.notes.first()
    val now = LocalNow.current
    Row(
        Modifier.fillMaxWidth().clickable(role = Role.Button) { go(p.scope) }
            .clearAndSetSemantics { contentDescription = "${p.title}, ${plural(p.notes.size, "note")}, the last ${spokenAgo(last.createdAt, now)}: ${last.headline}" }.padding(horizontal = 14.dp, vertical = 9.dp),
        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
    ) {
        val shape = RoundedCornerShape(10.dp)
        val shot = p.notes.firstOrNull { it.images.isNotEmpty() }
        if (shot != null) NoteImage(shot.id, shot.images.first().name, Modifier.size(40.dp).clip(shape).border(0.75.dp, palette.text.copy(alpha = 0.14f), shape))
        else Box(Modifier.size(40.dp).background(accent.copy(alpha = 0.16f), shape), contentAlignment = Alignment.Center) {
            Glyph(if (p.scope == NoteScope.Unsorted) Icons.inbox else if (p.notes.any { it.voices.isNotEmpty() }) Icons.waveform else Icons.text, 20.dp, accent)
        }
        Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
            Words(p.title, Type.body.copy(fontWeight = FontWeight.Medium), lines = 2)
            Words("${ago(last.createdAt, now)} · ${last.headline}", Type.note, color = palette.quiet, lines = 1)
        }
        Words("${p.notes.size}", Type.sub, color = palette.quiet)
        Glyph(Icons.chevronRight, 16.dp, palette.faint)
    }
}

/** What waits for something, over the Spaces: reminders that came (the circle marks one done), notes for the computer. */
@Composable
private fun WaitingCard(title: String, icon: ImageVector, ink: Color, tint: Color, notes: List<Note>, reminders: Boolean, open: (Note) -> Unit) {
    val store = LocalModel.current.journal
    val now = LocalNow.current
    var all by rememberSaveable { mutableStateOf(false) }
    val shown = if (all || notes.size <= 4) notes else notes.take(3)
    Card(Modifier.padding(horizontal = 16.dp).padding(bottom = 14.dp)) {
        Column(Modifier.background(tint.copy(alpha = 0.13f)).padding(bottom = 3.dp)) {
            Row(Modifier.padding(start = 14.dp, end = 14.dp, top = 11.dp, bottom = 3.dp).semantics(mergeDescendants = true) { heading() }, Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                Glyph(icon, 17.dp, ink)
                Words(title, Type.note.copy(fontWeight = FontWeight.SemiBold), color = ink)
            }
            shown.forEachIndexed { i, n ->
                if (i > 0) Line(if (reminders) 52.dp else 14.dp)
                var menu by remember { mutableStateOf(false) }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (reminders) IconButton(Icons.circle, "Mark Done: ${n.headline}", tint = ink) { store.remind(n.id, null) }
                    Box(Modifier.weight(1f)) {
                        Column(
                            Modifier.fillMaxWidth().combinedClickable(onLongClickLabel = "More", onLongClick = { menu = true }) { open(n) }.heightIn(min = 48.dp).padding(start = if (reminders) 4.dp else 14.dp, end = 14.dp, top = 8.dp, bottom = 8.dp),
                            Arrangement.spacedBy(2.dp),
                        ) {
                            Words(n.headline, Type.sub.copy(fontWeight = FontWeight.SemiBold), lines = 1)
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                                n.remindAt?.takeIf { reminders }?.let { Words(times.label(it, now), Type.small, color = ink, lines = 1) }
                                PlaceName(n)
                            }
                            store.unsent(n.id)?.problem?.let { Words(it, Type.small, color = palette.failed) }
                        }
                        NoteMenu(n, !reminders, menu, { menu = false }) { open(n) }
                    }
                }
            }
            if (shown.size < notes.size) {
                Line(14.dp)
                Words("Show ${notes.size - shown.size} more", Type.sub.copy(fontWeight = FontWeight.Medium), Modifier.fillMaxWidth().clickable(role = Role.Button) { all = true }.padding(horizontal = 14.dp, vertical = 14.dp), ink)
            }
        }
    }
}

/** Where a note is: its project in its Space's colour, or the Space for General. `inSpace`: in one Space's notes the project alone. */
@Composable
fun PlaceName(n: Note, inSpace: Boolean = false) {
    val model = LocalModel.current
    if (n.placing == true) return Words("Placing…", Type.small, color = palette.secondary, lines = 1)
    val space = model.space(n.spaceId)
    Row(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
        if (space != null) {
            Dot(palette.space(space.id, model.spaces))
            Words(if (n.projectId != null) space.projectTitle(n.projectId) else if (inSpace) "General" else space.title, Type.small.copy(fontWeight = FontWeight.Medium), color = palette.secondary, lines = 1)
        } else if (n.spaceId == null) {
            Glyph(Icons.inbox, 13.dp)
            Words("Unsorted", Type.small, color = palette.secondary, lines = 1)
        }
    }
}

/** A note's photo, filling its frame; grey until it comes. */
@Composable
fun NoteImage(noteId: String, name: String, modifier: Modifier) {
    val store = LocalModel.current.journal
    var image by remember(noteId, name) { mutableStateOf<ImageBitmap?>(store.files.ready(noteId, name)) }
    LaunchedEffect(noteId, name, store.loaded) { if (image == null) image = store.files.image(noteId, name) }
    Box(modifier.background(palette.fill)) { image?.let { Image(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) } }
}
