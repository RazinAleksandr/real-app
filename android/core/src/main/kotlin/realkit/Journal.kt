// The Journal on the phone (ios/Real/JournalStore.swift): the computer's notes, and what was written here and is not on
// the computer yet. Every word, photo and recording goes to this phone's disk first and leaves it only when the computer
// has it, so nothing is lost when the app closes, the connection drops or a note changed in two places.
// Not thread-safe: the app calls it on its main thread; files are written on another one.
package realkit

import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable

/** The computer's calls the queue makes (`RealApi`; a stand-in in the tests). */
interface NotesApi {
    suspend fun note(id: String): Note
    /** A new note; an id the computer has already answers that note. No place: Auto. */
    suspend fun createNote(note: Unsent): Note
    suspend fun updateNote(id: String, fields: Map<String, Any?>): Note
    /** Auto; `within`: only the project, in that Space. */
    suspend fun placeNote(id: String, within: String?): Note
    suspend fun remind(id: String, at: Double?): Note
    suspend fun addFile(id: String, name: String, data: ByteArray, mime: String, key: String): Note
    suspend fun deleteFile(id: String, name: String): Note
    suspend fun deleteNote(id: String)
}

/** What a person writes in a note. */
@Serializable
data class NoteWords(val title: String = "", val text: String = "") {
    val isEmpty get() = title.isBlank() && text.isBlank()
    fun trimmed() = NoteWords(title.trim(), text.trim())

    companion object {
        /** Your words and another device's, both changed from `base`. null: they cannot stand in one note. */
        fun merge(base: NoteWords, mine: NoteWords, theirs: NoteWords): NoteWords? =
            NoteWords(one(base.title, mine.title, theirs.title) ?: return null, one(base.text, mine.text, theirs.text) ?: return null)

        private fun one(base: String, mine: String, theirs: String) = when {
            theirs == base || theirs == mine -> mine
            mine == base -> theirs
            // the one only added at the end (an agent's `orbit note --to`), the other is changed: both stay
            base.isNotEmpty() && theirs.startsWith(base) -> mine + theirs.substring(base.length)
            base.isNotEmpty() && mine.startsWith(base) -> theirs + mine.substring(base.length)
            else -> null
        }
    }
}

val Note.words get() = NoteWords(title.orEmpty(), text.orEmpty())

/** A file of a note that is only on this phone, under its key in the note's folder. `partial`: still recording. */
@Serializable
data class NewFile(val key: String, val name: String, val mime: String, val size: Long = 0, val partial: Boolean = false) {
    val kind get() = if (mime.startsWith("image/")) "image" else if (mime.startsWith("audio/")) "audio" else "file"
}

/** A note written here, or changed here, that the computer does not have yet. */
@Serializable
data class Unsent(
    val id: String,
    val words: NoteWords = NoteWords(),
    /** The words the computer had when they were changed here; of a new note, the ones first sent to it (null: none were). */
    val base: NoteWords? = null,
    /** The computer has not answered with it yet. */
    val isNew: Boolean = false,
    val createdAt: Double,
    val place: NotePlace? = null,
    val files: List<NewFile> = emptyList(),
    /** Files to take off it. */
    val removed: List<String> = emptyList(),
    val source: Note.Source? = null,
    val remindAt: Double? = null,
    /** Later, Done or Remind Me here, which the computer does not know yet. */
    val reminds: Boolean = false,
    /** The note as the computer last gave it. */
    val note: Note? = null,
    /** Open in the editor: it waits for Done. */
    val writing: Boolean = false,
    /** Deleted here while the computer may have it. */
    val gone: Boolean = false,
    /** Why the computer refused it. */
    val problem: String? = null,
) {
    /** Never left this phone. */
    val onlyHere get() = isNew && base == null
    val isEmpty get() = words.isEmpty && files.isEmpty() && source == null
    val edited get() = isNew || gone || words != base || place != null || removed.isNotEmpty() || files.isNotEmpty()
    val changes get() = edited || reminds

    /** The note as it will be. */
    fun shown(): Note {
        val n = note ?: Note(id, createdAt = createdAt, source = source, remindAt = remindAt)
        val p = place
        return n.copy(
            title = words.title, text = words.text,
            remindAt = if (isNew || reminds) remindAt else n.remindAt, reminded = n.reminded.takeUnless { reminds },
            spaceId = if (p == null || (p == NotePlace.Auto && note != null)) n.spaceId else p.spaceId,
            projectId = if (p == null || (p == NotePlace.Auto && note != null)) n.projectId else p.projectId,
            attachments = n.attachments.orEmpty().filter { it.name !in removed } + files.filter { !it.partial }.map { Note.Attachment(it.name, it.kind, it.mime, it.size, key = it.key) },
        )
    }
}

/** `dir`: this phone's folder for it. `demo`: nothing waits, a note is saved as it is. `changed`: something to show. */
class Journal(private val dir: File, private val demo: Boolean = false, private val clock: () -> Long = System::currentTimeMillis, private val changed: () -> Unit = {}) {
    @Serializable private data class Index(val unsent: List<Unsent> = emptyList())

    private var server = emptyList<Note>()
    private var kept = emptyList<Unsent>()
    /** On their first way to the computer: they show as ordinary notes, not as waiting. */
    private var fresh = emptySet<String>()
    /** Notes deleted elsewhere whose changes here became new notes: the old id, which an open page still has → the new one. */
    private var moved = emptyMap<String, String>()

    /** Every note, the newest first, with what was changed here. */
    var notes = emptyList<Note>(); private set
    /** Written or changed here and not on the computer yet, the newest first. */
    var waiting = emptyList<Unsent>(); private set
    /** The computer's notes came, now or earlier. */
    var loaded = false; private set
    var sending = false; private set

    /** A file went to the computer: its copy here can stay as the one to show. */
    var delivered: (noteId: String, name: String, file: File) -> Unit = { _, _, _ -> }

    private val disk = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))
    private var writes: Map<String, Job> = emptyMap()
    private val index = dir.resolve("unsent.json")
    private val cache = dir.resolve("notes.json")

    init {
        if (demo) dir.deleteRecursively()
        dir.mkdirs()
        if (!demo) {
            read(cache) { RealJson.decodeFromString<List<Note>>(it) }?.let { server = it; loaded = true }
            // what was open or recording when the app went is kept as it was then
            kept = read(index) { RealJson.decodeFromString<Index>(it) }?.unsent.orEmpty().map { u ->
                val files = u.files.map { f -> if (f.partial) f.copy(partial = false, size = blob(u.id, f.key).length()) else f }.filter { blob(u.id, it.key).length() > 0 }
                u.copy(writing = false, files = files)
            }.filter { it.changes && !(it.onlyHere && it.isEmpty) }
        }
        show()
    }

    /** A file that cannot be read is put aside, never written over. */
    private fun <T> read(f: File, decode: (String) -> T): T? {
        if (!f.exists()) return null
        return runCatching { decode(f.readText()) }.getOrElse { f.renameTo(dir.resolve("${f.name}.unread-${clock()}")); null }
    }

    private fun write(f: File, text: () -> String) {
        if (demo) return
        writes[f.name]?.cancel() // a newer one replaces one that has not started
        writes += f.name to disk.launch {
            val next = dir.resolve(f.name + ".new")
            FileOutputStream(next).use { it.write(text().toByteArray()); it.fd.sync() }
            next.renameTo(f)
        }
    }

    /** Everything written here is on this phone's disk. */
    suspend fun saved() = writes.values.forEach { it.join() }

    private fun blob(noteId: String, key: String) = dir.resolve(idOf(noteId)).resolve(key)

    private fun show() {
        val by = kept.associateBy { it.id }
        val known = server.mapTo(HashSet()) { it.id }
        notes = (server.mapNotNull { n -> by[n.id]?.let { if (it.gone) null else it.shown() } ?: if (n.id in by) null else n } + kept.filter { it.id in fresh && it.id !in known && !it.gone }.map { it.shown() })
            .sortedByDescending { it.createdAt }
        waiting = kept.filter { it.edited && !it.writing && !it.gone && it.id !in fresh }.sortedByDescending { it.createdAt }
        changed()
    }

    private fun keep(list: List<Unsent>) {
        kept = list
        val at = Index(list)
        write(index) { RealJson.encodeToString(Index.serializer(), at) }
        show()
    }

    private fun put(u: Unsent) = keep(if (kept.any { it.id == u.id }) kept.map { if (it.id == u.id) u else it } else kept + u)

    private fun drop(id: String) {
        keep(kept.filter { it.id != id })
        if (!demo) disk.launch { dir.resolve(id).deleteRecursively() }
    }

    private fun shelve(list: List<Note>) {
        server = list.sortedByDescending { it.createdAt }
        val at = server
        write(cache) { RealJson.encodeToString(kotlinx.serialization.builtins.ListSerializer(Note.serializer()), at) }
    }

    // the computer's side

    fun set(list: List<Note>) {
        shelve(list)
        loaded = true
        val by = list.associateBy { it.id }
        kept = kept.map { u -> by[u.id]?.let { rebase(u, it) } ?: u }
        val lost = kept.filter { !it.isNew && it.id !in by }
        if (lost.isEmpty()) show() else lost.forEach(::orphan)
    }

    /** Another computer is the first now: its notes are not these. What was written here stays. */
    fun forget() {
        shelve(emptyList())
        loaded = false
        show()
    }

    /** A saved note, from an answer or an event. */
    fun apply(note: Note) {
        shelve(server.filter { it.id != note.id } + note)
        loaded = loaded || demo
        val u = unsent(note.id)
        if (u != null) put(rebase(u, note)) else show()
    }

    /** Deleted on another device. What was changed here stays, as a new note. */
    fun removed(id: String) {
        shelve(server.filter { it.id != id })
        val u = kept.firstOrNull { it.id == id }
        if (u != null) orphan(u) else show()
    }

    /** The computer's newer words fill the fields that were not touched here; the others wait for `send`. */
    private fun rebase(u: Unsent, theirs: Note): Unsent {
        val base = u.base ?: return u // only here, whatever has its id
        val t = theirs.words
        val title = u.words.title == base.title
        val text = u.words.text == base.text
        return u.copy(
            isNew = false, note = theirs,
            words = NoteWords(if (title) t.title else u.words.title, if (text) t.text else u.words.text),
            base = NoteWords(if (title) t.title else base.title, if (text) t.text else base.text),
        )
    }

    private fun orphan(u: Unsent) {
        val written = u.words != u.base && !u.words.isEmpty
        if (u.gone || !(written || u.files.isNotEmpty())) return drop(u.id)
        // a new id: the computer takes only a phone's own for a new note
        val id = UUID.randomUUID().toString()
        dir.resolve(u.id).renameTo(dir.resolve(id))
        moved = moved + (u.id to id)
        val new = u.copy(id = id, isNew = true, base = null, note = null, removed = emptyList(), place = u.place ?: u.note?.place, source = u.source ?: u.note?.source, remindAt = if (u.reminds) u.remindAt else u.note?.remindAt, reminds = false)
        keep(kept.map { if (it.id == u.id) new else it })
    }

    /** The id a note has now. */
    fun idOf(id: String): String = moved[id]?.takeIf { server.none { n -> n.id == id } }?.let(::idOf) ?: id

    // reading

    fun note(id: String): Note? = unsent(id)?.takeIf { !it.gone }?.shown() ?: server.firstOrNull { it.id == id && unsent(id) == null }
    fun unsent(id: String): Unsent? = idOf(id).let { now -> kept.firstOrNull { it.id == now } }

    /** Notes whose reminder has come, the longest waiting first. */
    fun due(now: Long) = (notes + waiting.filter { it.isNew }.map { it.shown() }).distinctBy { it.id }.filter { it.isDue(now) }.sortedBy { it.remindAt }

    /** A note's file that is on this phone only. */
    fun file(noteId: String, name: String): File? =
        note(noteId)?.attachments?.firstOrNull { it.name == name }?.key?.let { blob(noteId, it) }?.takeIf { it.exists() }

    // writing

    /** A new note, open in the editor. Nothing of it is kept until something is in it. */
    fun begin(place: NotePlace = NotePlace.Auto, source: Note.Source? = null): String {
        val id = UUID.randomUUID().toString()
        put(Unsent(id, isNew = true, createdAt = clock().toDouble(), place = place, source = source, writing = true))
        return id
    }

    /** The note's own record here, made from the computer's note at its first change. */
    private fun open(id: String): Unsent? = unsent(id) ?: server.firstOrNull { it.id == id }?.let { n -> Unsent(id, n.words, n.words, createdAt = n.createdAt, note = n) }

    /** What is in the editor now. */
    fun write(id: String, title: String, text: String) {
        val u = open(id) ?: return
        val words = NoteWords(title, text)
        if (u.words != words) settle(u.copy(words = words, writing = true, problem = null))
    }

    /** What a field that has `typed` in it shows after a change of the note: its new words, or null to leave the field alone.
     * It asks the note as it is now: the one on screen was drawn before the last letters, and would take them back. */
    fun fresh(id: String, typed: String, field: (Note) -> String?): String? = note(id)?.let { field(it).orEmpty() }?.takeIf { it != typed }

    fun place(id: String, place: NotePlace, writing: Boolean = true) {
        val u = open(id) ?: return
        settle(u.copy(place = place.takeIf { u.isNew || it != u.note?.place }, writing = u.writing || writing, problem = null))
    }

    /** Back to what the computer has: there is nothing to keep. */
    private fun settle(u: Unsent) { if (u.changes) put(u) else if (unsent(u.id) != null) drop(u.id) else show() }

    /** A file for the note, written by `fill`. `partial`: it is being recorded into (`recorded` or `drop` ends it). */
    suspend fun attach(id: String, name: String, mime: String, partial: Boolean = false, fill: (File) -> Unit = {}): NewFile? {
        val key = UUID.randomUUID().toString()
        val f = blob(id, key)
        withContext(Dispatchers.IO) { f.parentFile?.mkdirs(); fill(f) }
        val u = open(id) ?: return null.also { f.delete() }
        blob(id, key).let { if (it != f) f.renameTo(it) } // the note got another id meanwhile
        val file = NewFile(key, freeName(u, name), mime, f.length(), partial)
        put(u.copy(files = u.files + file, writing = true, problem = null))
        return file
    }

    /** A recording ended: its sound is in its file, perhaps under another name. */
    fun recorded(id: String, key: String, name: String, mime: String) {
        val u = unsent(id) ?: return
        put(u.copy(files = u.files.map { if (it.key == key) it.copy(name = name, mime = mime, size = blob(id, key).length(), partial = false) else it }))
    }

    fun blobOf(id: String, file: NewFile) = blob(id, file.key)

    private fun freeName(u: Unsent, name: String): String {
        val taken = u.note?.attachments.orEmpty().mapTo(HashSet()) { it.name } + u.files.map { it.name }
        val dot = name.lastIndexOf('.').takeIf { it > 0 } ?: name.length
        return generateSequence(1) { it + 1 }.map { if (it == 1) name else name.take(dot) + "-$it" + name.drop(dot) }.first { it !in taken }
    }

    fun detach(id: String, name: String) {
        val u = open(id) ?: return
        val mine = u.files.firstOrNull { it.name == name }
        settle(if (mine != null) u.copy(files = u.files - mine, writing = true) else u.copy(removed = u.removed + name, writing = true))
        if (mine != null) blob(id, mine.key).delete()
    }

    /** Done, or the editor is gone: the note is ready to go. An empty new one is not made. True: there is something to send. */
    fun finish(id: String): Boolean {
        val u = unsent(id) ?: return false
        if (u.onlyHere && u.isEmpty) { drop(u.id); return false }
        val words = u.words.trimmed()
        val done = u.copy(writing = false, words = if (!u.isNew && words == u.base?.trimmed()) u.base else words)
        if (!done.changes) { drop(u.id); return false }
        put(done)
        if (demo) save(done)
        return !demo
    }

    /** × on a new note. */
    fun discard(id: String) { unsent(id)?.let { drop(it.id) } }

    /** Deleted here. False: the computer has it, so it has to be asked (`forgetDeleted` after). */
    fun delete(id: String): Boolean {
        val u = unsent(id)
        if (demo) { shelve(server.filter { it.id != id }); drop(id); return true }
        if (u?.onlyHere == true) { drop(u.id); return true }
        if (u?.isNew == true) { put(u.copy(gone = true, writing = false)); return true }
        return false
    }

    fun forgetDeleted(id: String) {
        shelve(server.filter { it.id != id })
        if (unsent(id) != null) drop(id) else show()
    }

    /** Remind Me, Later, or Done (null). It goes with the next `send`. */
    fun remind(id: String, at: Double?) {
        val u = open(id) ?: return
        put(u.copy(remindAt = at?.let { Math.round(it).toDouble() }, reminds = true))
        if (demo && !u.writing) save(u.copy(remindAt = at, reminds = true))
    }

    /** The demo's computer: the note is there at once. Auto lands in the first Space the demo has. */
    private fun save(u: Unsent) {
        val n = u.shown()
        kept = kept.filter { it.id != u.id }
        val auto = u.isNew && u.place == NotePlace.Auto
        apply(n.copy(spaceId = if (auto) "northwind" else n.spaceId, placedBy = if (auto) "auto" else if (u.place != null) "user" else n.placedBy, updatedAt = clock().toDouble()))
    }

    // sending

    /** Sends what waits, the oldest first. `now`: notes just written, which show as ordinary ones meanwhile. What does
     * not go stays, with the computer's reason when it refused. */
    suspend fun send(api: NotesApi, now: String? = null) {
        if (now != null && unsent(now)?.writing == false) { fresh = fresh + now; show() }
        if (sending) return
        sending = true
        changed()
        val refused = HashSet<String>()
        try {
            while (true) {
                val u = kept.filter { !it.writing && it.id !in refused }.minByOrNull { it.createdAt } ?: break
                try {
                    step(u, api)
                } catch (e: ApiException) {
                    if (e.status >= 500) throw e
                    refused += u.id
                    fresh = fresh - u.id
                    unsent(u.id)?.let { if (it.problem != e.message) put(it.copy(problem = e.message)) else show() }
                }
            }
        } finally {
            sending = false
            fresh = emptySet()
            show()
        }
    }

    /** One call to the computer, and what it changed written down: whatever stops the app next, the rest goes on from
     * here. The record is read again after the call, as it may have been written in meanwhile. */
    private suspend fun step(u: Unsent, api: NotesApi) {
        val id = u.id
        when {
            u.gone -> { gone404 { api.deleteNote(id) }; forgetDeleted(id) }
            u.isNew -> {
                // these words may be on the computer from now on, even if its answer never comes
                val sent = u.copy(base = u.base ?: u.words)
                put(sent)
                saved()
                val n = try {
                    api.createNote(sent.copy(words = sent.base!!))
                } catch (e: ApiException) {
                    // refused: it is not there
                    if (e.status < 500 && u.base == null) unsent(id)?.let { put(it.copy(base = null)) }
                    if (e.code != "bad_place" || u.place == null || u.place == NotePlace.Auto) throw e
                    unsent(id)?.let { put(it.copy(place = NotePlace.Auto)) } // its Space is gone from the computer
                    return
                }
                unsent(id)?.let { put(it.copy(isNew = false, note = n, place = it.place.takeIf { p -> p != sent.place }, source = null, problem = null, reminds = it.remindAt != n.remindAt)) }
                apply(n)
            }
            u.words != u.base -> {
                // the computer's words now, not the ones this phone last heard of
                val theirs = gone404 { api.note(id) } ?: return removed(id)
                val mine = unsent(id)?.takeIf { !it.writing } ?: return
                val both = NoteWords.merge(mine.base!!, mine.words, theirs.words)
                if (both == null) {
                    // changed in two places in ways that do not fit: the note keeps the other device's words, yours are a note of their own
                    val copy = Unsent(UUID.randomUUID().toString(), mine.words, isNew = true, createdAt = clock().toDouble(), place = mine.place ?: theirs.place)
                    keep(kept.map { if (it.id == id) it.copy(words = theirs.words, base = theirs.words, note = theirs) else it } + copy)
                    apply(theirs)
                    return
                }
                val fields = listOfNotNull(("title" to both.title).takeIf { both.title != theirs.title.orEmpty() }, ("text" to both.text).takeIf { both.text != theirs.text.orEmpty() }).toMap()
                val n = if (fields.isEmpty()) theirs else gone404 { api.updateNote(id, fields) } ?: return removed(id)
                val left = unsent(id) ?: return
                put(left.copy(base = n.words, words = if (left.words == mine.words) n.words else left.words, note = n))
                apply(n)
            }
            u.place != null -> {
                val auto = u.place == NotePlace.Auto || u.place is NotePlace.Within
                val n = try {
                    gone404 { if (auto) api.placeNote(id, u.place.spaceId) else api.updateNote(id, u.place.fields) } ?: return removed(id)
                } catch (e: ApiException) {
                    if (e.code != "empty") throw e // no words to place it by: it stays where it is
                    api.note(id)
                }
                unsent(id)?.let { if (it.place == u.place) put(it.copy(place = null)) }
                apply(n)
            }
            u.removed.isNotEmpty() -> {
                val name = u.removed.first()
                val n = gone404 { api.deleteFile(id, name) }
                unsent(id)?.let { put(it.copy(removed = it.removed - name)) }
                n?.let(::apply)
            }
            u.files.isNotEmpty() -> {
                val f = u.files.first()
                val data = withContext(Dispatchers.IO) { runCatching { blob(id, f.key).readBytes() }.getOrNull() }
                val n = data?.let { gone404 { api.addFile(id, f.name, it, f.mime, f.key) } ?: return removed(id) }
                unsent(id)?.let { put(it.copy(files = it.files.filter { x -> x.key != f.key })) }
                n?.attachments?.firstOrNull { it.key == f.key }?.let { delivered(id, it.name, blob(id, f.key)) }
                n?.let(::apply)
            }
            u.reminds -> {
                val n = gone404 { api.remind(id, u.remindAt) } ?: return removed(id)
                unsent(id)?.let { if (it.remindAt == u.remindAt) put(it.copy(reminds = false)) }
                apply(n)
            }
            else -> drop(id)
        }
    }

    private inline fun <T> gone404(call: () -> T): T? = try { call() } catch (e: ApiException) { if (e.status == 404) null else throw e }
}
