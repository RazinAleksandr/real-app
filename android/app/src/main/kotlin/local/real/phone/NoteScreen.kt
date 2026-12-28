// A note open (ios/Real/NoteEditor.swift): its reminder, the words it keeps from a chat, its photos, recordings and files,
// its title and text; Attach, the mic and its place at the foot. Every letter is on this phone's disk as it is typed;
// Done, Back or leaving any other way keeps the note, × discards a new one.
package local.real.phone

import android.Manifest
import android.content.ContentResolver
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.OpenableColumns
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SelectableDates
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import realkit.Note
import realkit.NotePlace

private const val MAX_FILE = 30L * 1024 * 1024

@Composable
fun NoteScreen(route: Route.Note, go: (Route) -> Unit, back: () -> Unit) = Raised { // a sheet on the iPhone: grey in the dark
    val model = LocalModel.current
    val store = model.journal
    val note = store.note(route.id)
    DisposableEffect(route.id) { onDispose { store.keep(route.id) } }
    if (note == null) {
        // deleted on another device, or an empty one after the app was closed
        LaunchedEffect(store.loaded) { if (!store.loaded) delay(4_000); back() }
        Busy(Modifier.background(palette.page))
    } else Editor(route, note, go, back)
}

@Composable
private fun Editor(route: Route.Note, note: Note, go: (Route) -> Unit, back: () -> Unit) {
    val model = LocalModel.current
    val store = model.journal
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val id = note.id
    val mine = store.unsent(id)
    val new = mine?.onlyHere == true
    val recording = store.voice.noteId == id
    var discarding by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    var picking by remember { mutableStateOf(false) }
    var micOff by remember { mutableStateOf(false) }
    var cancelling by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val notify = askToNotify()
    fun remind(at: Double?) { if (at != null) notify(); store.remind(id, at) }

    // the fields follow the note where nothing is typed: a change on another device, Split, Keep One Note
    var title by remember { mutableStateOf(TextFieldValue(note.title.orEmpty(), TextRange(note.title.orEmpty().length))) }
    var text by remember { mutableStateOf(TextFieldValue(note.text.orEmpty(), TextRange(note.text.orEmpty().length))) }
    fun TextFieldValue.with(s: String) = TextFieldValue(s, TextRange(selection.end.coerceAtMost(s.length)))
    LaunchedEffect(note.title) { if (note.title.orEmpty() != title.text) title = title.with(note.title.orEmpty()) }
    LaunchedEffect(note.text) { if (note.text.orEmpty() != text.text) text = text.with(note.text.orEmpty()) }
    fun typed() { if (title.text != note.title.orEmpty() || text.text != note.text.orEmpty()) store.write(id, title.text, text.text) }

    val first = remember { FocusRequester() }
    val scroll = rememberScrollState()
    LaunchedEffect(Unit) { if (new && mine.isEmpty || (new && mine.words.isEmpty && note.source != null)) first.requestFocus() }

    val photos = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(10)) { list ->
        val stamp = LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH-mm-ss"))
        model.scope.launch { list.take(10).forEachIndexed { i, uri -> store.attach(id, "photo-$stamp-${i + 1}.jpg", "image/jpeg") { Pictures.jpeg(context, uri, it) }?.let { error = it } } }
    }
    val files = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { list ->
        model.scope.launch { for (uri in list) addFile(store, id, context.contentResolver, uri)?.let { error = it } }
    }
    fun startRecording() = model.scope.launch { if (!store.voice.start(id, model)) error = "The recording did not start. Another app may be using the microphone." }
    val mic = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { if (it) startRecording() else micOff = true }
    fun record() { if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) startRecording() else mic.launch(Manifest.permission.RECORD_AUDIO) }

    Column(Modifier.fillMaxSize().background(palette.page).imePadding()) {
        Row(Modifier.fillMaxWidth().statusBarsPadding().padding(horizontal = 6.dp).heightIn(min = 56.dp), verticalAlignment = Alignment.CenterVertically) {
            if (new) IconButton(Icons.close, "Discard Note") { if (mine.isEmpty && !recording) { store.discard(id); back() } else discarding = true }
            else IconButton(Icons.back, "Back", tint = palette.text, onClick = back)
            Words(times.heading(note.createdAt, LocalNow.current), Type.headline, Modifier.weight(1f).padding(horizontal = 4.dp), lines = 1)
            if (store.actions) Choices(Icons.clock, "Remind Me", tint = if (note.remindAt == null) palette.accent else palette.needsText) { remindItems(note.remindAt, { picking = true }) { remind(it) } }
            EditorMenu(note, route.chat, new && mine.isEmpty, { deleting = true }) { chat ->
                store.keep(id)
                if (chat != null) model.addTo(chat, id) else model.addingToChat = id
            }
            Box(Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button, onClick = back), contentAlignment = Alignment.Center) {
                Box(Modifier.size(40.dp).background(palette.button, CircleShape), contentAlignment = Alignment.Center) { Glyph(Icons.check, 23.dp, Color.White, "Done") }
            }
        }
        Column(Modifier.weight(1f).verticalScroll(scroll).padding(horizontal = 20.dp).padding(top = 6.dp, bottom = 20.dp), Arrangement.spacedBy(14.dp)) {
            mine?.problem?.let { Words("Couldn’t save the note on ${model.computerName}. $it", Type.note, color = palette.failed) }
            Header(note, go, { picking = true }, ::remind) { error = it }
            Attachments(note, route.from, go) { words -> store.write(id, title.text, if (text.text.isEmpty()) words else text.text + "\n\n" + words) }
            Field(title, "Title", Type.title.copy(fontSize = Type.title.fontSize * 1.15f, lineHeight = Type.title.lineHeight * 1.15f), if (note.source != null) Modifier.focusRequester(first) else Modifier) { title = it; typed() }
            Field(text, if (note.source == null) "Start writing…" else "Why it matters, what to do…", Type.body.copy(lineHeight = Type.body.lineHeight * 1.1f), (if (note.source == null) Modifier.focusRequester(first) else Modifier).heightIn(min = 120.dp)) { text = it; typed() }
        }
        Row(Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 16.dp, vertical = 10.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
            if (recording) RecorderBar({ if (store.voice.elapsed > 30) cancelling = true else store.voice.discard(id) }) { store.keep(id) } else {
                Round { Choices(Icons.paperclip, "Attach") { listOf(
                    MenuItem("Photo Library…", Icons.image) { photos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                    MenuItem("File…", Icons.file) { files.launch(arrayOf("*/*")) },
                    MenuItem("Voice Recording", Icons.mic) { record() },
                ) } }
                Round { IconButton(Icons.mic, "Record Voice") { record() } }
                Box(Modifier.weight(1f), contentAlignment = Alignment.CenterEnd) { PlaceMenu(mine?.place ?: note.place, route.locked) { store.place(id, it) } }
            }
        }
    }

    if (discarding) Ask("Discard this note?", "Its words, photos and recordings are only on this phone.", "Discard", { discarding = false }, danger = true) { discarding = false; store.discard(id); back() }
    if (deleting) DeleteNote(note, back) { deleting = false }
    if (cancelling) Ask("Discard this recording?", "It is longer than 30 seconds.", "Discard", { cancelling = false }, danger = true) { cancelling = false; store.voice.discard(id) }
    if (micOff) Ask("Microphone access is off", "Allow the microphone in Settings → Real to record in a note. You can still write it and add photos.", "Open Settings", { micOff = false }) {
        micOff = false
        context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)))
    }
    error?.let { e -> AlertDialog({ error = null }, { TextButton({ error = null }) { Words("OK", Type.headline, color = palette.link) } }, title = { Words("Couldn’t save the note", Type.title) }, text = { Words(e, Type.sub) }, containerColor = palette.menu) }
    if (picking) DateAndTime(note.remindAt, { picking = false }) { picking = false; remind(it) }
}

/** A file as it is; one over 30 MB is not taken. */
private suspend fun addFile(store: JournalStore, id: String, r: ContentResolver, uri: Uri): String? {
    val (name, size) = r.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) to (if (c.isNull(1)) 0L else c.getLong(1)) else null } ?: ("file" to 0L)
    val large = "Choose a file up to 30 MB."
    if (size > MAX_FILE) return large
    return store.attach(id, name.orEmpty().ifEmpty { "file" }, r.getType(uri) ?: "application/octet-stream") { to ->
        r.openInputStream(uri)!!.use { i ->
            to.outputStream().use { o ->
                val part = ByteArray(64 * 1024)
                var all = 0L
                while (true) { val n = i.read(part); if (n < 0) break; all += n; if (all > MAX_FILE) { to.delete(); error(large) }; o.write(part, 0, n) }
            }
        }
    }
}

@Composable
private fun Field(value: TextFieldValue, hint: String, style: TextStyle, modifier: Modifier, onValue: (TextFieldValue) -> Unit) = BasicTextField(
    value, onValue, modifier.fillMaxWidth().semantics { contentDescription = if (hint == "Title") "Title" else "Text" }, textStyle = style.copy(color = palette.text), cursorBrush = SolidColor(palette.link),
    keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences),
    decorationBox = { field -> Box { if (value.text.isEmpty()) Words(hint, style, Modifier.clearAndSetSemantics {}, palette.secondary); field() } },
)

/** An icon that opens its choices. */
@Composable
private fun Choices(icon: ImageVector, label: String, tint: Color = palette.accent, items: @Composable () -> List<MenuItem?>) {
    var open by remember { mutableStateOf(false) }
    Box {
        IconButton(icon, label, tint = tint) { open = true }
        if (open) Menu(true, { open = false }, items())
    }
}

@Composable
private fun Round(content: @Composable () -> Unit) = Box(Modifier.background(palette.fill, CircleShape)) { content() }

/** Add to Chat, Copy Text, Place Automatically, Delete. `add`: the chat it was opened from, or null to pick one. */
@Composable
private fun EditorMenu(note: Note, chat: String?, empty: Boolean, delete: () -> Unit, add: (String?) -> Unit) {
    val store = LocalModel.current.journal
    val copy = copyNote()
    val words = !note.title.isNullOrBlank() || !note.text.isNullOrBlank()
    Choices(Icons.more, "More") {
        listOfNotNull(
            if (store.actions && chat != null) MenuItem("Add to This Chat", Icons.chat, enabled = !empty) { add(chat) } else null,
            if (store.actions) MenuItem(if (chat == null) "Add to Chat…" else "Add to Another Chat…", Icons.chat, enabled = !empty) { add(null) } else null,
            MenuItem("Copy Text", Icons.copy) { copy(note.title, note.text) },
            MenuItem("Place Automatically", Icons.sparkle, enabled = note.placing != true && words) { store.place(note.id, NotePlace.Auto) },
        ) + listOf(null, MenuItem("Delete…", Icons.trash, danger = true, run = delete))
    }
}

/** Over the words: the reminder, the quote and its chat, where the note went, the recording it came from. */
@Composable
private fun Header(note: Note, go: (Route) -> Unit, pick: () -> Unit, remind: (Double?) -> Unit, error: (String) -> Unit) {
    val model = LocalModel.current
    val store = model.journal
    val now = LocalNow.current
    val at = note.remindAt?.takeIf { store.actions }
    fun openChat(id: String) { if (model.agent(id) == null) error("That chat is no longer here.") else model.opening = id }
    @Composable
    fun RowScope.link(text: String, run: () -> Unit) = Words(text, Type.note.copy(fontWeight = FontWeight.SemiBold), Modifier.alignByBaseline().clip(CircleShape).clickable(role = Role.Button, onClick = run).heightIn(min = 48.dp).wrapContentHeight().padding(horizontal = 8.dp), palette.link)
    @Composable
    fun line(icon: ImageVector?, text: String, action: @Composable RowScope.() -> Unit) = Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
        if (icon != null) Glyph(icon, 16.dp)
        Words(text, Type.note, Modifier.weight(1f, fill = false).alignByBaseline(), palette.secondary)
        action()
    }
    if (at != null && !note.isDue(now)) Row(Modifier.background(palette.fill, CircleShape).padding(start = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Glyph(Icons.clock, 16.dp)
        Words(times.label(at, now), Type.note.copy(fontWeight = FontWeight.Medium), Modifier.padding(start = 6.dp), palette.secondary)
        IconButton(Icons.close, "Remove Reminder", tint = palette.secondary) { remind(null) }
    }
    if (at != null && note.isDue(now)) Row(Modifier.fillMaxWidth().background(palette.needs.copy(alpha = 0.14f), RoundedCornerShape(16.dp)).padding(start = 14.dp, end = 6.dp, top = 6.dp, bottom = 6.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        Glyph(Icons.clock, 20.dp, palette.needsText)
        Column(Modifier.weight(1f)) {
            Words("Reminder", Type.sub.copy(fontWeight = FontWeight.SemiBold))
            Words(times.label(at, now), Type.small, color = palette.secondary)
        }
        var later by remember { mutableStateOf(false) }
        Box {
            Pill("Later") { later = true }
            if (later) Menu(true, { later = false }, remindItems(null, pick, remind))
        }
        Pill("Done", main = true) { remind(null) }
    }
    note.source?.let { s ->
        Column {
            Quote(s.quote, 12, palette.accent.copy(alpha = 0.6f))
            line(null, "From ${model.agent(s.agentId)?.title ?: "a chat"}") { link("Open Chat") { openChat(s.agentId) } }
        }
    }
    note.work?.let { w -> line(Icons.share, "Sent to ${model.agent(w.agentId)?.title ?: "a chat"}" + (w.at?.let { " · " + times.label(it, now) } ?: "")) { link("Open Chat") { openChat(w.agentId) } } }
    note.recording?.let { r -> line(Icons.waveform, "Part of a longer recording · ${Note.range(r.start, r.end)}") { if (store.note(r.noteId) != null) link("Open It") { go(Route.Note(r.noteId, from = r.start)) } } }
}

/** A small button in a card. */
@Composable
fun Pill(text: String, main: Boolean = false, enabled: Boolean = true, onClick: () -> Unit) = Box(
    Modifier.heightIn(min = 48.dp).clip(CircleShape).clickable(enabled, role = Role.Button, onClick = onClick), contentAlignment = Alignment.Center,
) { Words(text, Type.sub.copy(fontWeight = FontWeight.SemiBold), Modifier.background(if (main) palette.button else palette.fill, CircleShape).padding(horizontal = 14.dp, vertical = 8.dp), (if (main) Color.White else palette.text).copy(alpha = if (enabled) 1f else 0.4f), 1) }

/** Pictures and files two in a row, the odd one first over the whole width; then recordings, then the project files a
 * recording mentions. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Attachments(note: Note, from: Double?, go: (Route) -> Unit, addText: (String) -> Unit) {
    val model = LocalModel.current
    val store = model.journal
    val scope = rememberCoroutineScope()
    var viewing by remember { mutableStateOf<Note.Attachment?>(null) }
    @Composable
    fun tile(a: Note.Attachment, modifier: Modifier) = Box(modifier) {
        Box(Modifier.fillMaxSize().clickable(role = Role.Button, onClickLabel = "Open") { viewing = a }.semantics { contentDescription = a.name }) { if (a.kind == "image") NoteImage(note.id, a.name, Modifier.fillMaxSize()) else FileFace(a) }
        RemoveButton(a.name, Modifier.align(Alignment.TopEnd)) { store.detach(note.id, a.name) }
    }
    @Composable
    fun tiles(all: List<Note.Attachment>, height: androidx.compose.ui.unit.Dp) {
        val odd = all.size % 2
        if (odd == 1) tile(all[0], Modifier.fillMaxWidth().height(height))
        all.drop(odd).chunked(2).forEach { two -> Row(Modifier.height(height), Arrangement.spacedBy(4.dp)) { two.forEach { tile(it, Modifier.weight(1f)) } } }
    }
    if (note.images.isNotEmpty() || note.files.isNotEmpty()) Column(Modifier.clip(RoundedCornerShape(16.dp)), Arrangement.spacedBy(4.dp)) {
        tiles(note.images, if (note.images.size == 1) 220.dp else 150.dp)
        tiles(note.files, if (largeText) 110.dp else 76.dp)
    }
    note.voices.forEach { v -> RecordingCard(note, v, from?.takeIf { v.excerpt != true }, addText) { go(Route.Note(it)) } }
    val suggested = note.suggestedFiles?.paths.orEmpty()
    if (suggested.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for (path in suggested) Box(
            Modifier.heightIn(min = 48.dp).clip(CircleShape).clickable(role = Role.Button, onClickLabel = "Attach this project file, which the recording mentions") { scope.launch { store.attachSuggested(note, path)?.let { model.notice = AppModel.Notice(it) } } },
            contentAlignment = Alignment.Center,
        ) {
            Row(Modifier.border(1.dp, palette.faint, CircleShape).padding(horizontal = 12.dp, vertical = 7.dp), Arrangement.spacedBy(5.dp), Alignment.CenterVertically) {
                Glyph(Icons.plus, 15.dp)
                Words(path.substringAfterLast('/'), Type.note, color = palette.secondary, lines = 1)
            }
        }
    }
    viewing?.let { a ->
        FileSheet(a.name, null, null, {
            val f = store.files.file(note.id, a.name) ?: throw realkit.RelayException.NotReachable(null)
            withContext(Dispatchers.IO) { ChatAttachment.mime(a.name) to f.readBytes() }
        }) { viewing = null }
    }
}

/** What a file is called, its kind and size. */
@Composable
private fun FileFace(a: Note.Attachment) = Row(Modifier.fillMaxSize().background(palette.fill).padding(start = 14.dp, end = 44.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
    val context = LocalContext.current
    Glyph(Icons.file, 24.dp, palette.link)
    Column {
        Words(a.name, Type.sub.copy(fontWeight = FontWeight.Medium), lines = 2)
        Words(listOfNotNull(a.name.substringAfterLast('.', "").uppercase().ifEmpty { null }, a.size?.let { android.text.format.Formatter.formatShortFileSize(context, it) }).joinToString(" · "), Type.small, color = palette.secondary)
    }
}

/** Takes a photo, a file or a recording off the note. */
@Composable
fun RemoveButton(name: String, modifier: Modifier = Modifier, onClick: () -> Unit) = Box(modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button, onClick = onClick), contentAlignment = Alignment.Center) {
    Box(Modifier.size(24.dp).background(Color.Black.copy(alpha = 0.55f), CircleShape), contentAlignment = Alignment.Center) { Glyph(Icons.close, 15.dp, Color.White, "Remove $name") }
}

/** While it records: the time, the level, Cancel and Done. */
@Composable
private fun RowScope.RecorderBar(cancel: () -> Unit, done: () -> Unit) {
    val v = LocalModel.current.journal.voice
    Row(Modifier.weight(1f).background(palette.fill, CircleShape).padding(start = 16.dp, end = 4.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        Dot(if (v.paused) palette.faint else palette.failed, 10.dp)
        Words(Note.clock(v.elapsed), Type.body.copy(fontWeight = FontWeight.Medium, fontFeatureSettings = "tnum"), lines = 1)
        if (v.paused) Words("Paused for a call", Type.note, Modifier.weight(1f), palette.secondary, 2)
        else Row(Modifier.weight(1f).clearAndSetSemantics {}, Arrangement.spacedBy(2.dp), Alignment.CenterVertically) {
            for (i in 0..4) Box(Modifier.width(3.dp).height((6 + i * 3).dp).background(if (v.level > i / 5f) palette.failed else palette.faint, CircleShape))
        }
        TextButton(cancel) { Words("Cancel", Type.sub, color = palette.secondary, lines = 1) }
        TextButton(done) { Words("Done", Type.sub.copy(fontWeight = FontWeight.SemiBold), color = palette.link, lines = 1) }
    }
}

/** Where the note goes: Auto, or a Space (Auto inside it, General, a project); locked to one Space in its notes. */
@Composable
private fun PlaceMenu(place: NotePlace, locked: String?, pick: (NotePlace) -> Unit) {
    val model = LocalModel.current
    var open by remember { mutableStateOf(false) }
    var page by remember { mutableStateOf<String?>(null) }
    val space = place.spaceId?.let { model.space(it)?.title ?: it }
    val label = when (place) {
        NotePlace.Auto -> "Auto"
        is NotePlace.Within -> "$space · Auto"
        is NotePlace.General -> "$space › General"
        is NotePlace.Project -> "$space › ${model.space(place.space)?.projectTitle(place.project) ?: place.project}"
    }
    val shown = model.space(locked ?: page)
    val items: List<MenuItem?> = if (shown != null) listOf(MenuItem("Auto", Icons.sparkle) { pick(NotePlace.Within(shown.id)) }) + placesOf(shown, pick)
    else listOf(MenuItem("Auto: Real picks the place", Icons.sparkle) { pick(NotePlace.Auto) }, null) + model.journalSpaces.map { s -> MenuItem(s.title, Icons.folder) { page = s.id } }
    Box {
        Row(
            Modifier.background(palette.fill, CircleShape).clip(CircleShape).clickable(role = Role.DropdownList, onClickLabel = "Change the place") { open = true }.heightIn(min = 48.dp).padding(horizontal = 14.dp),
            Arrangement.spacedBy(6.dp), Alignment.CenterVertically,
        ) {
            if (place == NotePlace.Auto) Glyph(Icons.sparkle, 17.dp, palette.link) else Dot(palette.space(place.spaceId, model.spaces), 8.dp)
            Words(label, Type.sub.copy(fontWeight = FontWeight.Medium), Modifier.weight(1f, fill = false), palette.link, 1)
            Glyph(Icons.updown, 16.dp)
        }
        Menu(open || page != null, { open = false; page = null }, items)
    }
}

/** A day, then a time of it. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DateAndTime(current: Double?, onClose: () -> Unit, set: (Double) -> Unit) {
    val zone = ZoneId.systemDefault()
    val start = remember { Instant.ofEpochMilli(maxOf(current?.toLong() ?: 0, System.currentTimeMillis() + 3_600_000)).atZone(zone) }
    val today = remember { LocalDate.now().atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli() }
    val date = rememberDatePickerState(start.toLocalDate().atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(), selectableDates = object : SelectableDates { override fun isSelectableDate(utcTimeMillis: Long) = utcTimeMillis >= today })
    val time = rememberTimePickerState(start.hour, start.minute, android.text.format.DateFormat.is24HourFormat(LocalContext.current))
    var day by remember { mutableStateOf<LocalDate?>(null) }
    @Composable
    fun button(text: String, enabled: Boolean = true, run: () -> Unit) = TextButton(run, enabled = enabled) { Words(text, Type.headline, color = if (enabled) palette.link else palette.faint) }
    val d = day
    if (d == null) DatePickerDialog(onClose, { button("Next", date.selectedDateMillis != null) { day = date.selectedDateMillis?.let { Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate() } } }, dismissButton = { button("Cancel", run = onClose) }) { DatePicker(date) }
    else {
        val at = d.atTime(time.hour, time.minute).atZone(zone).toInstant().toEpochMilli()
        AlertDialog(
            onClose, { button("Set Reminder", at > System.currentTimeMillis()) { set(at.toDouble()) } }, dismissButton = { button("Cancel", run = onClose) },
            title = { Words(times.label(at.toDouble(), System.currentTimeMillis()), Type.title) }, text = { Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { TimePicker(time) } }, containerColor = palette.menu,
        )
    }
}
