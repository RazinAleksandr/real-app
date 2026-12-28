// Notes and chats together: the notes of a chat's project for its message, Add to Chat…, a reminder among the chats of the
// home (ios/Real/ChatView.swift NotesForChat, JournalActions.swift AddToChatSheet, SpacesView.swift ReminderRow).
package local.real.phone

import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import realkit.Agent
import realkit.MachineId
import realkit.Note

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Sheet(title: String, line: String, onClose: () -> Unit, content: @Composable () -> Unit) =
    ModalBottomSheet(onClose, sheetState = rememberModalBottomSheetState(), containerColor = if (palette.dark) palette.card else palette.ground) {
        Raised {
            Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp, bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Words(title, Type.title, Modifier.semantics { heading() })
                    Words(line, Type.note, color = palette.secondary)
                }
                IconButton(Icons.close, "Cancel", tint = palette.text, onClick = onClose)
            }
            content()
        }
    }

@Composable
private fun Group(title: String, end: @Composable () -> Unit = {}, content: @Composable () -> Unit) = Column(Modifier.padding(horizontal = 16.dp).padding(bottom = 16.dp)) {
    Row(Modifier.heightIn(min = 40.dp).padding(start = 14.dp), verticalAlignment = Alignment.CenterVertically) {
        Words(title, Type.sub.copy(fontWeight = FontWeight.SemiBold), Modifier.weight(1f).semantics { heading() }, palette.secondary, 1)
        end()
    }
    Card { content() }
}

/** The notes of a chat's project and its Space's General. A tap puts the note in the message being written, as a card over
 * it; nothing is sent until you tap send. */
@Composable
fun ChatNotesSheet(chat: Agent, open: (Note) -> Unit, onClose: () -> Unit, add: (List<Note>) -> Unit) {
    val model = LocalModel.current
    val space = model.space(chat.spaceId)
    val mine = model.journal.notes.filter { it.spaceId == chat.spaceId && (it.projectId == chat.projectId || it.projectId == null) }
    val groups = listOf(
        (space?.projectTitle(chat.projectId) ?: "Project") to mine.filter { it.projectId != null },
        "${space?.title ?: "Space"} · General" to mine.filter { it.projectId == null },
    ).filter { it.second.isNotEmpty() }
    Sheet("Notes", "Nothing is sent until you tap send", onClose) {
        if (groups.isEmpty()) return@Sheet Empty(Icons.journal, "No notes here yet", "Notes in this chat’s project show up here.", Modifier.heightIn(max = 320.dp))
        Column(Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding()) {
            for ((title, notes) in groups) Group(title, {
                Words("Add All", Type.note.copy(fontWeight = FontWeight.SemiBold), Modifier.clickable(role = Role.Button) { add(notes) }.padding(horizontal = 14.dp, vertical = 15.dp), palette.link)
            }) {
                notes.forEachIndexed { i, n ->
                    if (i > 0) Line(14.dp)
                    var menu by remember { mutableStateOf(false) }
                    Box {
                        Column(
                            Modifier.fillMaxWidth().combinedClickable(role = Role.Button, onLongClickLabel = "More", onLongClick = { menu = true }, onClickLabel = "Add to this chat’s message") { add(listOf(n)) }.padding(horizontal = 14.dp, vertical = 11.dp),
                            Arrangement.spacedBy(3.dp),
                        ) {
                            n.title?.ifEmpty { null }?.let { Words(it, Type.headline) }
                            n.text?.ifEmpty { null }?.let { Words(it, Type.sub, color = palette.secondary, lines = 3) }
                            if (n.title.isNullOrEmpty() && n.text.isNullOrEmpty()) Words(n.headline, Type.headline)
                            Words(times.stamp(n.createdAt), Type.small, color = palette.quiet)
                        }
                        if (menu) Menu(true, { menu = false }, listOf(MenuItem("Add to This Chat", Icons.chat) { add(listOf(n)) }, MenuItem("Open", Icons.file) { open(n) }))
                    }
                }
            }
        }
    }
}

/** Add to Chat…: the chat that gets the note in its message, nothing sent. The chats that fit come first: the ones Real
 * matches to the note, its project's, then a new chat there, its Space's, the rest. */
@Composable
fun AddToChatSheet() {
    val model = LocalModel.current
    val store = model.journal
    val note = model.addingToChat?.let(store::note) ?: return
    var matches by remember(note.id) { mutableStateOf(emptySet<String>()) }
    var query by remember(note.id) { mutableStateOf("") }
    LaunchedEffect(note.id) { matches = store.matches(note).toSet() }
    fun close() { model.addingToChat = null }
    // a note is a file of the first computer: the chats of the others could not read it
    val shown = model.live.filter { MachineId.machine(it.id) == null && it.title.contains(query.trim(), ignoreCase = true) }.sortedByDescending { it.lastActive ?: 0.0 }
    val (about, others) = shown.partition { it.id in matches }
    val (here, away) = others.partition { it.spaceId == note.spaceId }
    val (project, inSpace) = here.partition { it.projectId == note.projectId }
    val space = model.space(note.spaceId)
    val place = when { space == null -> "Unsorted"; note.projectId == null -> "${space.title} › General"; else -> space.projectTitle(note.projectId) }

    @Composable
    fun rows(list: List<Agent>, line: Boolean = false) = list.forEachIndexed { i, a ->
        if (i > 0 || line) Line(35.dp)
        Row(
            Modifier.fillMaxWidth().clickable(role = Role.Button) { close(); model.scope.launch { store.handoff(note.id, a.id) }; model.addTo(a.id, note.id) }.semantics(mergeDescendants = true) {}.heightIn(min = 52.dp).padding(horizontal = 14.dp, vertical = 8.dp),
            Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
        ) {
            StatusDot(a.dot)
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Words(a.title, Type.body, lines = 1)
                model.space(a.spaceId)?.let { Words("${it.title} › ${it.projectTitle(a.projectId)}", Type.small, color = palette.secondary, lines = 1) }
            }
        }
    }
    Sheet("Add to Chat", "The note goes into the chat’s message. Nothing is sent.", ::close) {
        SearchField(query, { query = it }, Modifier.padding(horizontal = 16.dp).padding(bottom = 8.dp), "Search chats")
        Column(Modifier.fillMaxHeight().verticalScroll(rememberScrollState()).navigationBarsPadding()) {
            if (about.isNotEmpty()) Group("About This Note") { rows(about) }
            val new = space != null && query.isBlank()
            if (project.isNotEmpty() || new) Group(place) {
                rows(project)
                if (new) {
                    if (project.isNotEmpty()) Line(35.dp)
                    Row(Modifier.fillMaxWidth().clickable(role = Role.Button) {
                        close()
                        model.newChat = NewChat(space!!.id, note.projectId, note = store.ref(note), noteTitle = note.headline)
                    }.heightIn(min = 52.dp).padding(horizontal = 12.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                        Glyph(Icons.compose, 20.dp, palette.link)
                        Words("New Chat in $place…", Type.body, color = palette.link)
                    }
                }
            }
            if (inSpace.isNotEmpty()) Group(space?.title ?: "Unsorted") { rows(inSpace) }
            if (away.isNotEmpty()) Group("Other Chats") { rows(away.take(40)) }
            if (shown.isEmpty() && query.isNotBlank()) Empty(Icons.search, "No Results for “${query.trim()}”", modifier = Modifier.heightIn(max = 260.dp))
        }
    }
}

/** A note whose reminder came, among the chats that need you. */
@Composable
fun ReminderRow(n: Note, inSpace: Boolean) {
    val model = LocalModel.current
    val now = LocalNow.current
    var menu by remember { mutableStateOf(false) }
    Box {
        Row(
            Modifier.fillMaxWidth().combinedClickable(role = Role.Button, onLongClickLabel = "More", onLongClick = { menu = true }) { model.openingNote = n.id }.semantics(mergeDescendants = true) {}.padding(horizontal = 14.dp, vertical = 12.dp),
            Arrangement.spacedBy(9.dp),
        ) {
            Glyph(Icons.clock, 14.dp, palette.needsText, modifier = Modifier.padding(top = 5.dp))
            Column(Modifier.weight(1f), Arrangement.spacedBy(3.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Words(n.headline, Type.headline, Modifier.weight(1f), lines = 1)
                    Words(ago(n.remindAt, now), Type.sub, color = palette.quiet, lines = 1)
                }
                PlaceName(n, inSpace)
                n.remindAt?.let { Words("Reminder · " + times.label(it, now), Type.sub, color = palette.needsText, lines = 1) }
            }
        }
        DueMenu(n, menu) { menu = false }
    }
}

/** Mark Done, Later, Add to Chat…: Later's times replace the items of the open menu. */
@Composable
private fun DueMenu(n: Note, open: Boolean, onClose: () -> Unit) {
    val model = LocalModel.current
    var later by remember { mutableStateOf(false) }
    if (!open && !later) return
    Menu(true, { later = false; onClose() }, if (later) remindItems(null) { model.journal.remind(n.id, it) } else listOf(
        MenuItem("Mark Done", Icons.check) { model.journal.remind(n.id, null) },
        MenuItem("Later", Icons.clock) { later = true },
        MenuItem("Add to Chat…", Icons.chat) { model.addingToChat = n.id },
    ))
}
