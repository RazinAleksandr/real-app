// AJournal's state (ios/Real/JournalStore.swift): the notes of the first computer, the ones that wait on this phone
// (realkit Journal keeps them), and the files of both. The demo has its own, in memory.
package local.real.phone

import android.app.Application
import android.content.Context
import android.util.LruCache
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.core.content.edit
import java.io.File
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import realkit.Journal
import realkit.MessageAttachments
import realkit.Note
import realkit.NoteCalls
import realkit.NotePlace
import realkit.RealJson
import realkit.RelayException
import realkit.Unsent

class JournalStore(private val app: Application, private val model: AppModel, private val world: Demo? = null) {
    private val prefs = app.getSharedPreferences("journal", Context.MODE_PRIVATE)
    private val demo get() = world != null
    private var ready = false
    private val core = Journal(if (demo) app.cacheDir.resolve("demo-journal") else app.filesDir.resolve("journal"), demo) { if (ready) show() }
    val files = NoteFiles(app, this, if (demo) app.cacheDir.resolve("demo-notes") else app.cacheDir.resolve("notes"), demo)

    var notes by mutableStateOf(emptyList<Note>()); private set
    /** Written or changed here, not on the computer yet. */
    var waiting by mutableStateOf(emptyList<Unsent>()); private set
    var loaded by mutableStateOf(false); private set
    var sending by mutableStateOf(false); private set
    /** Remember This, Add to Chat and reminders are on hold: only when the computer has them on (`features.journalActions`). */
    var actions by mutableStateOf(prefs.getBoolean(ACTIONS, false))
    /** Bumped at every change: what a screen reads of one note follows it. */
    private var version by mutableStateOf(0)

    val voice = VoiceRecorder(app, this)

    init {
        core.delivered = files::delivered
        if (world != null) { actions = false; core.set(world.notes) }
        ready = true
        show()
    }

    private fun show() {
        notes = core.notes
        waiting = core.waiting
        loaded = core.loaded
        sending = core.sending
        version++
        if (ready && !demo) Reminders.sync(app, if (actions) notes + waiting.filter { it.isNew }.map { it.shown() } else emptyList())
    }

    // the computer

    private val machine get() = model.machines.firstOrNull()
    internal val calls get() = machine?.takeIf { it.ready }?.api?.let(::NoteCalls)

    /** The session is there: what the computer has on, its notes, then what waits here. */
    suspend fun connected() {
        val api = machine?.api ?: return
        quietly { api.health().features?.get("journalActions") }?.let { on ->
            actions = (on as? JsonPrimitive)?.booleanOrNull == true
            prefs.edit { putBoolean(ACTIONS, actions) }
        }
        load()
        flush()
    }

    suspend fun load() {
        if (demo) return
        quietly { calls?.notes() }?.let(core::set)
    }

    /** `note`: a saved note, or the id of a deleted one; `reminder`: one that came. */
    fun event(e: JsonObject) {
        val id = (e["id"] as? JsonPrimitive)?.contentOrNull
        if (id != null && (e["deleted"] as? JsonPrimitive)?.booleanOrNull == true) { files.forget(id); return core.removed(id) }
        e["note"]?.let { runCatching { RealJson.decodeFromJsonElement<Note>(it) }.getOrNull() }?.let(core::apply)
    }

    /** Another computer is the first one now. */
    fun forget() { files.clear(); core.forget() }

    private var retry: Job? = null

    /** Sends what waits, without asking: only when sending is allowed and the computer is there. */
    fun flush(now: String? = null) {
        if (demo || !model.allowed) return
        model.scope.launch {
            val c = calls ?: return@launch
            retry?.cancel()
            try {
                core.send(c, now)
                // it was refused just now: say why; the note waits with the reason on it
                if (now != null) core.unsent(now)?.problem?.let { model.notice = AppModel.Notice("Couldn’t save the note. $it") }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // the connection dropped, or the computer is busy; a new session sends again by itself
                retry = model.scope.launch { delay(20_000); flush() }
            }
        }
    }

    private suspend fun <T> quietly(call: suspend () -> T?): T? = try { call() } catch (e: CancellationException) { throw e } catch (_: Exception) { null }

    // reading

    fun note(id: String): Note? { version; return core.note(id) }
    fun unsent(id: String): Unsent? { version; return core.unsent(id) }
    /** A file that is on this phone only. */
    fun local(id: String, name: String): File? = core.file(id, name)
    fun due(now: Long): List<Note> { version; return if (actions) core.due(now) else emptyList() }

    /** "Northwind › atlas" */
    fun placeName(n: Note): String? = model.space(n.spaceId)?.let { "${it.title} › ${it.projectTitle(n.projectId)}" }

    // writing

    fun begin(place: NotePlace = NotePlace.Auto, source: Note.Source? = null) = core.begin(place, source)
    fun write(id: String, title: String, text: String) = core.write(id, title, text)
    fun fresh(id: String, typed: String, field: (Note) -> String?) = core.fresh(id, typed, field)
    fun place(id: String, place: NotePlace) = core.place(id, place)
    fun detach(id: String, name: String) = core.detach(id, name)
    fun discard(id: String) { voice.discard(id); core.discard(id) }

    /** A file for a note, read by `fill` on another thread. null: it went in; else what went wrong. */
    suspend fun attach(id: String, name: String, mime: String, fill: (File) -> Unit): String? = try {
        core.attach(id, name, mime, fill = fill)
        null
    } catch (e: CancellationException) { throw e } catch (e: Exception) { e.message ?: "The file could not be read." }

    internal suspend fun recording(id: String, name: String) = core.attach(id, name, "audio/aac", partial = true)
    internal fun recorded(id: String, key: String, name: String, mime: String) = core.recorded(id, key, name, mime)
    internal fun blob(id: String, f: realkit.NewFile) = core.blobOf(id, f)

    /** Done, or its page closed: the note is kept, then goes to the computer (the first time after asking). */
    fun keep(id: String) {
        model.scope.launch {
            voice.finish(id)
            val now = core.idOf(id)
            if (core.finish(now) && model.maySend()) flush(now)
            if (demo) follow(now)
        }
    }

    fun move(n: Note, place: NotePlace) {
        core.place(n.id, place, writing = false)
        keep(n.id)
    }

    /** Remind Me, Later, or Done (null). */
    fun remind(id: String, at: Double?) {
        core.remind(id, at)
        flush()
    }

    suspend fun delete(n: Note): String? {
        if (voice.noteId == n.id) voice.discard(n.id)
        if (core.delete(n.id)) { flush(); return null }
        return online { it.deleteNote(n.id); core.forgetDeleted(n.id); files.forget(n.id); null }
    }

    // recordings, project files: the computer does them

    /** The note as the computer answers it; a refusal comes back as words. */
    private suspend fun online(call: suspend (NoteCalls) -> Note?): String? {
        val c = calls ?: return "Connect to ${model.computerName} first."
        return try { call(c)?.let(core::apply); null } catch (e: CancellationException) { throw e } catch (e: Exception) { AppModel.describe(e) }
    }

    private suspend fun asked(call: suspend (NoteCalls) -> Note?): String? = if (model.maySend()) online(call) else null

    suspend fun transcribe(n: Note, file: Note.Attachment): String? {
        if (demo) { demoTranscribe(n.id, file.name); return null }
        return asked { it.transcribe(n.id, file.name) }
    }

    suspend fun stopTranscribing(n: Note, file: Note.Attachment): String? {
        if (demo) { voice(n.id, file.name) { it.copy(status = "stopped") }; return null }
        return online { it.stopTranscribing(n.id, file.name) }
    }

    /** Each idea a note with its part of the sound; the one with this note's id fills it. */
    suspend fun split(n: Note, file: Note.Attachment, ideas: List<Note.Idea>): String? {
        if (demo) { demoSplit(n, file, ideas); return null }
        return asked { it.split(n.id, file.name, ideas) }
    }

    suspend fun keepOne(n: Note, file: Note.Attachment): String? {
        if (!demo) return asked { it.keepOne(n.id, file.name) }
        val v = file.voice ?: return null
        val now = note(n.id) ?: return null
        if (now.title.isNullOrEmpty() && now.text.isNullOrEmpty()) core.apply(now.copy(title = v.title ?: v.entries?.firstOrNull()?.title, text = v.entries.orEmpty().joinToString("\n\n") { it.text }))
        voice(n.id, file.name) { it.copy(kept = true) }
        return null
    }

    suspend fun attachSuggested(n: Note, path: String): String? {
        if (!demo) return asked { it.attachSuggested(n.id, path) }
        core.apply(n.copy(attachments = n.attachments.orEmpty() + Note.Attachment(path.substringAfterLast('/'), "file"), suggestedFiles = Note.SuggestedFiles(n.suggestedFiles?.paths.orEmpty() - path)))
        return null
    }

    // with chats

    /** The note as a message carries it; its word comes from the computer (`forChat`). */
    fun ref(n: Note) = ChatAttachment.NoteRef(n.id, images = n.images.mapNotNull { it.path ?: if (demo) "/Users/dev/.config/orbit/journal/${n.id}/${it.name}" else null }, voices = n.voices.size)

    /** The note's file on the computer: a note that is only here yet goes there first. → its path, and the word for it */
    suspend fun forChat(id: String, typed: Boolean): Pair<String, String> {
        if (demo) "/Users/dev/.config/orbit/journal/$id/note.md".let { return it to MessageAttachments.noteWord("~/.config/orbit/journal/$id/note.md", it, typed) }
        if (unsent(id) != null) {
            flush(id)
            withTimeoutOrNull(45_000) { while (core.unsent(id).let { it != null && it.problem == null }) delay(200) }
            core.unsent(id)?.let { throw IllegalStateException(it.problem ?: "It is still on its way to the computer.") }
        }
        val f = (calls ?: throw RelayException.NotReachable(null)).forChat(core.idOf(id))
        return f.path to MessageAttachments.noteWord(f.chatPath, f.path, typed)
    }

    /** The chats a note is about; none when the computer does not say. */
    suspend fun matches(n: Note): List<String> =
        if (demo) model.live.filter { a -> n.source?.agentId == a.id || listOf(n.title, n.text).any { it?.contains(a.title, ignoreCase = true) == true } }.map { it.id }
        else quietly { calls?.matches(n.id) }.orEmpty()

    /** The chat has the note: the note says so. */
    suspend fun handoff(id: String, chat: String) {
        if (demo) note(id)?.let { core.apply(it.copy(work = Note.Work(chat, System.currentTimeMillis().toDouble()))) }
        else quietly { calls?.handoff(core.idOf(id), chat) }?.let(core::apply)
    }

    // the demo's computer

    private fun voice(id: String, name: String, change: (Note.Voice) -> Note.Voice) {
        val n = note(id) ?: return
        core.apply(n.copy(attachments = n.attachments.orEmpty().map { if (it.name == name) it.copy(voice = change(it.voice ?: Note.Voice("queued"))) else it }))
    }

    /** A recording just kept: the demo "transcribes" it too. */
    private fun follow(id: String) = note(id)?.voices.orEmpty().filter { it.voice == null && it.excerpt != true }.forEach { v -> model.scope.launch { demoTranscribe(id, v.name) } }

    private suspend fun demoTranscribe(id: String, name: String) {
        voice(id, name) { Note.Voice("processing", provider = "Codex Voice") }
        delay(1_800)
        if (note(id)?.voices?.firstOrNull { it.name == name }?.voice?.status != "processing") return
        val sample = world?.notes?.firstNotNullOfOrNull { n -> n.voices.firstOrNull { it.voice?.entries.orEmpty().size > 2 }?.voice } ?: return
        voice(id, name) { sample.copy(entries = sample.entries?.mapIndexed { i, e -> e.copy(id = if (i == 0) id else UUID.randomUUID().toString()) }) }
    }

    private fun demoSplit(n: Note, file: Note.Attachment, ideas: List<Note.Idea>) {
        val passages = file.voice?.passages ?: return
        for (i in ideas) if (i.id != n.id) {
            val part = passages.subList(i.first, i.last + 1)
            core.apply(Note(
                i.id, i.title, i.text, System.currentTimeMillis().toDouble(), spaceId = n.spaceId, projectId = n.projectId, topic = i.topic,
                attachments = listOf(Note.Attachment("excerpt.m4a", "audio", excerpt = true)), suggestedFiles = i.projectFiles?.ifEmpty { null }?.let { Note.SuggestedFiles(it) },
                recording = Note.Recording(n.id, file.name, part.joinToString(" ") { it.text }, part.first().start, part.last().end),
            ))
        }
        ideas.firstOrNull { it.id == n.id }?.let { i -> core.apply(note(n.id)!!.copy(title = i.title, text = i.text, topic = i.topic)) }
        voice(n.id, file.name) { v -> v.copy(kept = true, entries = v.entries?.map { e -> if (ideas.any { it.id == e.id }) e.copy(saved = true) else e }) }
    }

    private companion object { const val ACTIONS = "journalActions" }
}

/** Photos, recordings and files of the notes: this phone's own while they wait, else fetched once and kept in the cache. */
class NoteFiles(private val app: Application, private val store: JournalStore, private val dir: File, private val demo: Boolean) {
    private val images = LruCache<String, ImageBitmap>(24)
    private val fetching = HashMap<String, CompletableDeferred<File?>>()

    private fun cached(noteId: String, name: String) = dir.resolve(File(noteId).name).resolve(File(name).name)

    /** The file on this phone's disk; null when it cannot be had now. */
    suspend fun file(noteId: String, name: String): File? {
        store.local(noteId, name)?.let { return it }
        val f = cached(noteId, name)
        if (f.exists()) return f
        if (demo) return withContext(Dispatchers.IO) { DemoFiles.make(name, f) }
        // several cards ask for the same one: it is fetched once
        fetching[f.path]?.let { return it.await() }
        val api = store.calls ?: return null
        val job = CompletableDeferred<File?>()
        fetching[f.path] = job
        var got: File? = null
        try {
            val data = api.file(noteId, name)
            withContext(Dispatchers.IO) {
                f.parentFile?.mkdirs()
                val part = File(f.path + ".part")
                part.writeBytes(data)
                part.renameTo(f)
            }
            got = f
        } catch (e: CancellationException) { throw e } catch (_: Exception) {
        } finally {
            fetching -= f.path
            job.complete(got)
        }
        return got
    }

    fun ready(noteId: String, name: String): ImageBitmap? = images["$noteId/$name"]

    suspend fun image(noteId: String, name: String): ImageBitmap? {
        ready(noteId, name)?.let { return it }
        val f = file(noteId, name) ?: return null
        return withContext(Dispatchers.IO) { Pictures.decode(f, 1100) }?.asImageBitmap()?.also { images.put("$noteId/$name", it) }
    }

    /** The computer has the file now: the copy here stays the one shown. */
    fun delivered(noteId: String, name: String, from: File) {
        val to = cached(noteId, name)
        runCatching { to.parentFile?.mkdirs(); from.copyTo(to, overwrite = true) }
        images.remove("$noteId/$name")
    }

    fun forget(noteId: String) { dir.resolve(File(noteId).name).deleteRecursively() }
    fun clear() { images.evictAll(); dir.deleteRecursively() }
}
