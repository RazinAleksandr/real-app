// One note as a card, and a note's menu (ios/Real/NoteCard.swift).
package local.real.phone

import android.content.ClipData
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.toClipEntry
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import realkit.Note
import realkit.NotePlace
import realkit.NoteScope

/** Photos, title, words, quote and recordings; then where it is, its reminder and when it was written. `scope`: a card
 * says its place when the list holds several. `waiting`: not on the computer yet. */
@Composable
fun NoteCard(n: Note, scope: NoteScope, waiting: Boolean = false, open: () -> Unit) {
    val model = LocalModel.current
    val haptic = LocalHapticFeedback.current
    var menu by remember { mutableStateOf(false) }
    val words = n.text.orEmpty().trim()
    val titled = !n.title.isNullOrEmpty()
    val dash = palette.accent.copy(alpha = 0.5f)
    Box(Modifier.padding(horizontal = 16.dp, vertical = 7.dp)) {
        Column(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(22.dp)).background(palette.card)
                .then(if (!waiting) Modifier else Modifier.drawBehind {
                    drawRoundRect(dash, Offset(1f, 1f), Size(size.width - 2, size.height - 2), CornerRadius(22.dp.toPx()), Stroke(1.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(5.dp.toPx(), 4.dp.toPx()))))
                })
                .combinedClickable(onLongClickLabel = "More", onLongClick = { haptic.performHapticFeedback(HapticFeedbackType.LongPress); menu = true }, onClickLabel = "Open", onClick = open)
                .padding(start = 14.dp, end = 14.dp, top = 14.dp),
            Arrangement.spacedBy(10.dp),
        ) {
            if (n.images.isNotEmpty()) Mosaic(n.id, n.images)
            if (titled) Words(n.title.orEmpty(), Type.headline)
            if (words.isNotEmpty()) Words(Note.bulleted(words), Type.sub, color = if (titled) palette.secondary else palette.text, lines = 6)
            n.source?.quote?.ifEmpty { null }?.let { Quote(it, 3) }
            if (!titled && words.isEmpty() && n.source == null && n.images.isEmpty()) Words(n.headline, Type.headline)
            n.voices.forEach { VoiceTile(n.id, it.name) }
            model.journal.unsent(n.id)?.problem?.takeIf { waiting }?.let { Words(it, Type.note, color = palette.failed) }
            Foot(n, scope, waiting) { menu = true }
        }
        Box(Modifier.align(Alignment.BottomEnd)) { NoteMenu(n, waiting, menu, { menu = false }, open) }
    }
}

@Composable
fun Quote(text: String, lines: Int, bar: Color = palette.faint) = Words(
    text, Type.sub, Modifier.clearAndSetSemantics { contentDescription = "Quote: $text" }.drawBehind { drawRoundRect(bar, size = Size(2.5.dp.toPx(), size.height), cornerRadius = CornerRadius(2.dp.toPx())) }.padding(start = 12.dp), palette.secondary, lines,
)

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Foot(n: Note, scope: NoteScope, waiting: Boolean, more: () -> Unit) {
    val model = LocalModel.current
    val now = LocalNow.current
    @Composable
    fun mark(icon: ImageVector, text: String, color: Color = palette.secondary, spoken: String = text) = Row(Modifier.clearAndSetSemantics { contentDescription = spoken }, Arrangement.spacedBy(3.dp), Alignment.CenterVertically) {
        Glyph(icon, 14.dp, color)
        Words(text, Type.small, color = color, lines = 1)
    }
    Row(verticalAlignment = Alignment.CenterVertically) {
        FlowRow(Modifier.weight(1f).padding(vertical = 8.dp), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
            if (waiting) mark(Icons.upload, if (model.allowed) "Waiting for ${model.computerName}" else "Not sent: sending is off", palette.link)
            if (scope == NoteScope.All || scope is NoteScope.Space) PlaceName(n, inSpace = scope is NoteScope.Space) else if (n.placing == true) PlaceName(n)
            n.remindAt?.takeIf { model.journal.actions }?.let { mark(Icons.clock, times.label(it, now), if (n.isDue(now)) palette.needsText else palette.secondary, "Reminder: " + times.label(it, now)) }
            n.voices.firstNotNullOfOrNull { f -> f.voice?.takeIf { it.kept != true }?.entries?.size?.takeIf { it > 1 } }?.let { mark(Icons.waveform, "$it ideas", palette.link) }
            if (n.files.isNotEmpty()) mark(Icons.paperclip, "${n.files.size}", spoken = plural(n.files.size, "file"))
        }
        Words(times.stamp(n.createdAt), Type.small, color = palette.secondary, lines = 1)
        IconButton(Icons.more, "More", tint = palette.secondary, onClick = more)
    }
}

/** Up to four photos: one wide, two side by side, or a large one with the rest beside it, "+N" on the last. */
@Composable
private fun Mosaic(noteId: String, images: List<Note.Attachment>) {
    val shape = RoundedCornerShape(14.dp)
    @Composable
    fun photo(i: Int, modifier: Modifier) = NoteImage(noteId, images[i].name, modifier)
    @Composable
    fun RowScope.pair(a: Int, b: Int) {
        photo(a, Modifier.weight(1f).fillMaxSize())
        Box(Modifier.weight(1f).fillMaxSize(), contentAlignment = Alignment.Center) {
            photo(b, Modifier.fillMaxSize())
            if (b == 3 && images.size > 4) Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.45f)), contentAlignment = Alignment.Center) { Words("+${images.size - 4}", Type.headline, color = Color.White) }
        }
    }
    Row(
        Modifier.fillMaxWidth().height(if (images.size == 2) 160.dp else 190.dp).clip(shape).border(0.75.dp, palette.text.copy(alpha = 0.14f), shape).clearAndSetSemantics { contentDescription = plural(images.size, "photo") },
        Arrangement.spacedBy(3.dp),
    ) {
        if (images.size == 2) return@Row pair(0, 1)
        photo(0, Modifier.weight(1f).fillMaxSize())
        if (images.size > 2) Column(Modifier.weight(1f), Arrangement.spacedBy(3.dp)) {
            photo(1, Modifier.weight(1f).fillMaxWidth())
            if (images.size == 3) photo(2, Modifier.weight(1f).fillMaxWidth()) else Row(Modifier.weight(1f), Arrangement.spacedBy(3.dp)) { pair(2, 3) }
        }
    }
}

/** Remind Me's times; a set reminder can be taken off. */
@Composable
fun remindItems(current: Double?, pick: (() -> Unit)? = null, set: (Double?) -> Unit): List<MenuItem?> = listOfNotNull(
    *times.presets(System.currentTimeMillis()).map { p -> MenuItem("${p.label} · ${p.hint}", Icons.clock) { set(p.at) } }.toTypedArray(),
    pick?.let { MenuItem("Pick a Date & Time…", Icons.pencil, run = it) },
    current?.let { MenuItem("Remove Reminder", Icons.close, danger = true) { set(null) } },
)

/** Copies a note's title and words. */
@Composable
fun copyNote(): (String?, String?) -> Unit {
    val clip = LocalClipboard.current
    val scope = rememberCoroutineScope()
    return { title, text -> scope.launch { clip.setClipEntry(ClipData.newPlainText("Note", listOfNotNull(title, text).filter { it.isNotEmpty() }.joinToString("\n\n")).toClipEntry()) } }
}

/** Open, Add to Chat, Remind Me (a due one: Mark Done, Later), Copy, Move, Place, Delete. One that waits for the
 * computer can be opened and deleted. Remind Me and Move open their choices in the same menu. */
@Composable
fun NoteMenu(n: Note, waiting: Boolean, open: Boolean, onClose: () -> Unit, onOpen: () -> Unit) {
    val model = LocalModel.current
    val store = model.journal
    val copy = copyNote()
    var page by remember { mutableStateOf("") }
    var deleting by remember { mutableStateOf(false) }
    val ask = askToNotify()
    // a page of choices replaces the items of the open menu
    fun sub(label: String, icon: ImageVector, to: String) = MenuItem(label, icon) { page = to }
    fun remind(at: Double?) { if (at != null) ask(); store.remind(n.id, at) }
    val due = n.isDue(System.currentTimeMillis())
    val items: List<MenuItem?> = when {
        page == "remind" -> remindItems(if (due) null else n.remindAt) { remind(it) }
        page == "move" -> model.journalSpaces.map { s -> sub(s.title, Icons.folder, s.id) }
        page.isNotEmpty() -> model.space(page)?.let { s -> placesOf(s) { store.move(n, it) } }.orEmpty()
        waiting -> listOf(MenuItem("Open", Icons.file, run = onOpen), null, MenuItem("Delete…", Icons.trash, danger = true) { deleting = true })
        else -> listOf(
            MenuItem("Open", Icons.file, run = onOpen),
            *(if (!store.actions) emptyArray() else arrayOf(
                MenuItem("Add to Chat…", Icons.chat) { model.addingToChat = n.id },
                if (due) MenuItem("Mark Done", Icons.check) { remind(null) } else sub("Remind Me", Icons.clock, "remind"),
                *(if (due) arrayOf(sub("Later", Icons.clock, "remind")) else emptyArray()),
            )),
            MenuItem("Copy Text", Icons.copy) { copy(n.title, n.text) },
            sub("Move to", Icons.folder, "move"),
            MenuItem("Place Automatically", Icons.sparkle, enabled = n.placing != true && !(n.title.isNullOrEmpty() && n.text.isNullOrEmpty())) { store.move(n, NotePlace.Auto) },
            null,
            MenuItem("Delete…", Icons.trash, danger = true) { deleting = true },
        )
    }
    Menu(open || page.isNotEmpty(), { page = ""; onClose() }, items)
    if (deleting) DeleteNote(n) { deleting = false }
}

/** General and the projects of a Space. */
fun placesOf(s: realkit.Space, pick: (NotePlace) -> Unit): List<MenuItem?> =
    listOf(MenuItem("General", Icons.square) { pick(NotePlace.General(s.id)) }) + s.projects.orEmpty().map { p -> MenuItem(p.title ?: p.id, Icons.folder) { pick(NotePlace.Project(s.id, p.id)) } }

@Composable
fun DeleteNote(n: Note, deleted: () -> Unit = {}, onClose: () -> Unit) {
    val model = LocalModel.current
    val count = n.attachments.orEmpty().size
    val text = if (count > 0) "The note and its ${plural(count, "attachment")} will be gone from every device." else "The note will be gone from every device."
    Ask("Delete this note?", text, "Delete", onClose, danger = true) {
        onClose()
        deleted()
        model.scope.launch { model.journal.delete(n)?.let { model.notice = AppModel.Notice("The note is not deleted. $it") } }
    }
}
