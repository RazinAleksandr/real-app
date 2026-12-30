// A recording in a note (ios/Real/RecordingTopics.swift): the player, what the computer does with it, its transcript, and
// the offer to split its ideas into notes.
package local.real.phone

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import realkit.Note

/** `from`: it plays from there (the part an idea's own note came from). */
@Composable
fun RecordingCard(note: Note, file: Note.Attachment, from: Double?, addText: (String) -> Unit, openNote: (String) -> Unit) {
    val store = LocalModel.current.journal
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val v = file.voice
    val here = file.key != null && store.local(note.id, file.name) != null
    val passages = v?.passages.orEmpty()
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var open by rememberSaveable { mutableStateOf(false) }
    fun run(job: suspend () -> String?) { scope.launch { busy = true; try { error = job() } finally { busy = false } } }
    fun play(at: Double) { scope.launch { store.files.file(note.id, file.name)?.let { VoicePlayer.play(context, "${note.id}/${file.name}", it, at) } } }

    @Composable
    fun action(text: String, run: () -> Unit) = Words(text, Type.note.copy(fontWeight = FontWeight.SemiBold), Modifier.clip(CircleShape).clickable(!busy, role = Role.Button, onClick = run).heightIn(min = 48.dp).padding(horizontal = 10.dp, vertical = 15.dp), palette.link)

    Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            VoiceTile(note.id, file.name, Modifier.weight(1f, fill = false), from ?: 0.0)
            RemoveButton(file.name) { store.detach(note.id, file.name) }
        }
        if (v?.working == true) Row(verticalAlignment = Alignment.CenterVertically) {
            CircularProgressIndicator(Modifier.size(16.dp), palette.secondary, 2.dp)
            Words(v.progress, Type.note, Modifier.weight(1f).padding(start = 8.dp), palette.secondary)
            action("Stop") { run { store.stopTranscribing(note, file) } }
        } else if (!here && file.excerpt != true && (v == null || v.status == "stopped" || v.status == "error")) Row(verticalAlignment = Alignment.CenterVertically) {
            val said = when (v?.status) { "error" -> v.error ?: "The recording could not be transcribed."; "stopped" -> "Transcription stopped."; else -> "Not transcribed." }
            Words(said, Type.note, Modifier.weight(1f), palette.secondary)
            action(if (v?.status == "error") "Try Again" else "Transcribe") { run { store.transcribe(note, file) } }
        }
        if (passages.isNotEmpty()) {
            Row(
                Modifier.clip(CircleShape).clickable(role = Role.Button, onClickLabel = if (open) "Hide the transcript" else "Show the transcript") { open = !open }.semantics { stateDescription = if (open) "Shown" else "Hidden" }.heightIn(min = 48.dp).padding(end = 12.dp),
                Arrangement.spacedBy(4.dp), Alignment.CenterVertically,
            ) {
                Words("Transcript", Type.note.copy(fontWeight = FontWeight.SemiBold), color = palette.link)
                Glyph(Icons.chevronRight, 15.dp, palette.link, modifier = Modifier.rotate(if (open) 90f else 0f))
            }
            if (open) Column {
                for (p in passages) Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button, onClickLabel = "Play from here") { play(p.start) }.heightIn(min = 44.dp).padding(vertical = 8.dp), Arrangement.spacedBy(10.dp)) {
                    Words(Note.clock(p.start), Type.small.copy(fontFeatureSettings = "tnum"), Modifier.padding(top = 2.dp), palette.link)
                    Words(p.text, Type.sub)
                }
                action("Add Transcript to Note") { addText(passages.joinToString(" ") { it.text.trim() }) }
            }
        }
        if (v?.offersSplit == true) SplitOffer(note, file, busy, ::play, openNote, { run { store.keepOne(note, file) } }) { ideas -> run { store.split(note, file, ideas) } }
        error?.let { Words(it, Type.note, color = palette.failed) }
    }
}

/** Several ideas in one recording: a check, a headline to change and the time of each. Split makes a note of each (the
 * first goes into this one when it was empty); Keep One Note leaves it whole. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SplitOffer(note: Note, file: Note.Attachment, busy: Boolean, play: (Double) -> Unit, openNote: (String) -> Unit, keep: () -> Unit, split: (List<Note.Idea>) -> Unit) {
    val store = LocalModel.current.journal
    val ideas = file.voice?.entries.orEmpty()
    val passages = file.voice?.passages.orEmpty()
    val off = remember(file.name) { mutableStateMapOf<String, Boolean>() }
    val titles = remember(file.name) { mutableStateMapOf<String, String>() }
    val chosen = ideas.filter { it.saved != true && off[it.id] != true }
    Column(Modifier.fillMaxWidth().background(palette.fill, RoundedCornerShape(16.dp)).padding(12.dp), Arrangement.spacedBy(4.dp)) {
        Words("${ideas.size} ideas in this recording", Type.sub.copy(fontWeight = FontWeight.SemiBold))
        for (i in ideas) Row(verticalAlignment = Alignment.CenterVertically) {
            val saved = i.saved == true
            val on = !saved && off[i.id] != true
            val title = titles[i.id] ?: i.title
            Box(Modifier.size(48.dp).clip(CircleShape).toggleable(on, !saved, Role.Switch) { off[i.id] = !it }.semantics { contentDescription = "Make a note of this idea: $title" }, contentAlignment = Alignment.Center) {
                if (on || saved) Box(Modifier.size(22.dp).background(if (saved) palette.faint else palette.button, CircleShape), contentAlignment = Alignment.Center) { Glyph(Icons.check, 15.dp, Color.White) } else Glyph(Icons.circle, 28.dp)
            }
            Column(Modifier.weight(1f)) {
                BasicTextField(title, { titles[i.id] = it }, Modifier.fillMaxWidth().heightIn(min = 40.dp).padding(top = 10.dp).semantics { contentDescription = "Headline" }, enabled = !saved, textStyle = Type.sub.copy(color = palette.text), cursorBrush = SolidColor(palette.link))
                if (i.id == note.id) Words("this note", Type.small, color = palette.secondary)
            }
            if (saved && i.id != note.id && store.note(i.id) != null) Words("Open", Type.note.copy(fontWeight = FontWeight.SemiBold), Modifier.clip(CircleShape).clickable(role = Role.Button) { openNote(i.id) }.padding(12.dp), palette.link)
            val (a, z) = passages.getOrNull(i.first) to passages.getOrNull(i.last)
            if (a != null && z != null) Words(Note.range(a.start, z.end), Type.small.copy(fontFeatureSettings = "tnum"), Modifier.clip(CircleShape).clickable(role = Role.Button, onClickLabel = "Play this idea") { play(a.start) }.padding(horizontal = 8.dp, vertical = 16.dp), palette.link, 1)
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Pill(if (chosen.size == 1) "Split into 1 Note" else "Split into ${chosen.size} Notes", main = true, enabled = !busy && chosen.isNotEmpty()) { split(chosen.map { i -> i.copy(title = titles[i.id]?.trim()?.ifEmpty { null } ?: i.title) }) }
            Pill("Keep One Note", enabled = !busy, onClick = keep)
        }
    }
}
