// AJournal on the phone: what is written is never lost (ios/JournalTests JournalOfflineTests.swift, and more), and the
// home's order and Insights on realkit-check's examples.
package realkit

import java.io.File
import java.nio.file.Files
import java.time.Instant
import java.time.ZoneId
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.runBlocking

/** Stands in for the computer: keeps notes as server/lib/journal.js does; `drop` loses the answer of a call that was done,
 * `down` does not do it at all, `hook` runs while a call is on its way. */
private class FakeComputer : NotesApi {
    val notes = LinkedHashMap<String, Note>()
    val blobs = HashMap<String, ByteArray>()
    val calls = mutableListOf<String>()
    var down = false
    var drop: String? = null
    var hook: (String) -> Unit = {}
    var refuse: (String) -> ApiException? = { null }
    private var clock = 5_000.0

    private fun <T> answer(call: String, work: () -> T): T {
        if (down) throw RelayException.NotReachable("offline")
        calls += call
        hook(call)
        refuse(call)?.let { throw it }
        val out = work()
        if (drop == call) { drop = null; throw RelayException.ConnectionLost() }
        return out
    }
    private fun get(id: String) = notes[id] ?: throw ApiException(404, "not_found", "no such note")
    private fun save(n: Note) = n.copy(updatedAt = clock++).also { notes[n.id] = it }

    override suspend fun note(id: String) = answer("get") { get(id) }
    override suspend fun createNote(note: Unsent) = answer("create") {
        notes[note.id] ?: save(Note(note.id, note.words.title, note.words.text, note.createdAt, spaceId = note.place?.spaceId, projectId = note.place?.projectId, source = note.source, remindAt = note.remindAt, attachments = emptyList()))
    }
    override suspend fun updateNote(id: String, fields: Map<String, Any?>) = answer("update ${fields.keys.joinToString(",")}") {
        val n = get(id)
        save(n.copy(
            title = fields.getOrDefault("title", n.title) as String?, text = fields.getOrDefault("text", n.text) as String?,
            spaceId = fields.getOrDefault("spaceId", n.spaceId) as String?, projectId = if ("spaceId" in fields) fields["projectId"] as String? else n.projectId,
        ))
    }
    override suspend fun placeNote(id: String, within: String?) = answer("place") { save(get(id).copy(spaceId = "northwind", placedBy = "auto")) }
    override suspend fun remind(id: String, at: Double?) = answer("remind") { save(get(id).copy(remindAt = at, reminded = null)) }
    override suspend fun addFile(id: String, name: String, data: ByteArray, mime: String, key: String) = answer("file $name") {
        val n = get(id)
        if (n.attachments.orEmpty().any { it.key == key }) return@answer n
        blobs["$id/$name"] = data
        save(n.copy(attachments = n.attachments.orEmpty() + Note.Attachment(name, if (mime.startsWith("audio/")) "audio" else "image", mime, data.size.toLong(), key = key)))
    }
    override suspend fun deleteFile(id: String, name: String) = answer("unfile $name") { get(id).let { n -> save(n.copy(attachments = n.attachments.orEmpty().filter { it.name != name })) } }
    override suspend fun deleteNote(id: String) = answer("delete") { get(id); notes -= id }
}

class JournalTest {
    private val dir: File = Files.createTempDirectory("journal").toFile()
    private val mac = FakeComputer()
    private var time = 1_000L
    @AfterTest fun clean() { dir.deleteRecursively() }

    private fun open() = Journal(dir, clock = { time++ })
    /** The app was closed (or killed) and opened again. */
    private suspend fun Journal.reopened(): Journal { saved(); return open() }
    private suspend fun Journal.written(text: String, title: String = "", place: NotePlace = NotePlace.Auto): String {
        val id = begin(place)
        write(id, title, text)
        finish(id)
        return id
    }
    private suspend fun Journal.with(note: Note): Journal { mac.notes[note.id] = note; set(mac.notes.values.toList()); return this }
    private val old = Note("lz1abcdef", "Plan", "one", createdAt = 10.0, spaceId = "northwind", projectId = "atlas", attachments = listOf(Note.Attachment("a.jpg", "image")))

    @Test fun `a note written offline survives a relaunch and goes once, under its id and time`() = runBlocking {
        val j = open()
        val source = Note.Source("chat-a", "Keep both\nlines.", "m431.1", "assistant")
        val id = j.begin(NotePlace.Project("northwind", "atlas"), source)
        j.write(id, "", " Keep the count visible. ")
        j.attach(id, "board.jpg", "image/jpeg") { it.writeBytes(byteArrayOf(1, 2, 3)) }
        assertTrue(j.waiting.isEmpty(), "not while it is written")
        assertTrue(j.finish(id))
        j.remind(id, 86_400_000.0)
        val again = j.reopened()
        val kept = again.waiting.single()
        assertEquals(id, kept.id)
        val shown = assertNotNull(again.note(id))
        assertEquals(source to 86_400_000.0, shown.source to shown.remindAt)
        assertEquals("atlas" to "Keep the count visible.", shown.projectId to shown.text)
        assertContentEquals(byteArrayOf(1, 2, 3), again.file(id, "board.jpg")?.readBytes())
        again.send(mac)
        val there = mac.notes.getValue(id)
        assertEquals(kept.createdAt, there.createdAt)
        assertEquals(source to 86_400_000.0, there.source to there.remindAt)
        assertContentEquals(byteArrayOf(1, 2, 3), mac.blobs["$id/board.jpg"])
        assertTrue(again.waiting.isEmpty() && again.unsent(id) == null)
        assertEquals(listOf(id), again.notes.map { it.id })
        val last = again.reopened()
        assertTrue(last.waiting.isEmpty())
        assertFalse(dir.resolve(id).exists(), "its files left the phone")
    }

    @Test fun `closed in the middle of writing, with a recording running`() = runBlocking {
        val j = open()
        val id = j.begin()
        j.write(id, "Half", "a sent")
        val rec = assertNotNull(j.attach(id, "voice.aac", "audio/aac", partial = true))
        j.blobOf(id, rec).writeBytes(ByteArray(900))
        assertTrue(j.note(id)!!.voices.isEmpty(), "not a file of the note while it runs")
        val again = j.reopened()
        assertEquals("Half" to "a sent", again.waiting.single().words.let { it.title to it.text })
        assertEquals(900L, again.note(id)!!.voices.single().size)
        again.send(mac)
        assertEquals(900, mac.blobs["$id/voice.aac"]?.size)
    }

    @Test fun `an empty note is not made`() = runBlocking {
        val j = open()
        val id = j.begin()
        j.write(id, " ", "\n")
        assertFalse(j.finish(id))
        assertNull(j.note(id))
        j.begin()
        assertTrue(j.reopened().waiting.isEmpty())
    }

    @Test fun `the connection drops after the computer made the note`() = runBlocking {
        val j = open()
        val id = j.written("first")
        mac.drop = "create"
        assertFailsWith<RelayException> { j.send(mac) }
        val again = j.reopened()
        // more is written before it goes again
        again.write(id, "", "first and second")
        again.remind(id, 7_000.0)
        again.finish(id)
        again.send(mac)
        assertEquals(1, mac.notes.size)
        assertEquals("first and second" to 7_000.0, mac.notes.getValue(id).let { it.text to it.remindAt })
        assertTrue(again.waiting.isEmpty())
    }

    @Test fun `the connection drops while files go, none is lost or doubled`() = runBlocking {
        val j = open()
        val id = j.begin()
        for (n in listOf("a.jpg", "a.jpg", "b.jpg")) j.attach(id, n, "image/jpeg") { it.writeText(n) }
        j.finish(id)
        mac.drop = "file a-2.jpg"
        assertFailsWith<RelayException> { j.send(mac) }
        assertEquals(listOf("a-2.jpg", "b.jpg"), j.unsent(id)!!.files.map { it.name })
        assertEquals(3, j.note(id)!!.images.size)
        val again = j.reopened()
        again.send(mac)
        assertEquals(listOf("a.jpg", "a-2.jpg", "b.jpg"), mac.notes.getValue(id).images.map { it.name })
    }

    @Test fun `a note is edited while it goes`() = runBlocking {
        val j = open()
        val id = j.written("one")
        mac.hook = { if (it == "create") { mac.hook = {}; j.write(id, "", "one two") } }
        j.send(mac)
        assertEquals("one two", j.note(id)?.text)
        assertEquals("one", mac.notes.getValue(id).text)
        j.finish(id)
        j.send(mac)
        assertEquals("one two", mac.notes.getValue(id).text)
    }

    @Test fun `an edit offline goes when the computer is back, only what changed`() = runBlocking {
        val j = open().with(old)
        mac.down = true
        j.write(old.id, "Plan", "one two")
        j.place(old.id, NotePlace.General("personal"))
        j.detach(old.id, "a.jpg")
        assertTrue(j.finish(old.id))
        assertFailsWith<RelayException> { j.send(mac) }
        val again = j.reopened()
        assertEquals("one two" to "personal", again.notes.single().let { it.text to it.spaceId })
        assertEquals(1, again.waiting.size)
        mac.down = false
        again.set(mac.notes.values.toList())
        assertEquals("one two", again.note(old.id)?.text, "the computer's list does not undo it")
        again.send(mac)
        assertEquals(listOf("get", "update text", "update spaceId,projectId", "unfile a.jpg"), mac.calls)
        assertEquals(Triple("one two", "personal", null), mac.notes.getValue(old.id).let { Triple(it.text, it.spaceId, it.projectId) })
        assertTrue(again.waiting.isEmpty())
    }

    @Test fun `opened and not changed, nothing is sent`() = runBlocking {
        val j = open().with(old.copy(text = "one\n"))
        j.write(old.id, "Plan", "one\n")
        j.write(old.id, "Plan", "one\n\n")
        assertFalse(j.finish(old.id))
        assertNull(j.unsent(old.id))
        assertEquals("one\n", j.note(old.id)?.text)
    }

    @Test fun `changed in two places, both stay`() = runBlocking {
        fun edit(theirs: String, mine: String) = runBlocking {
            mac.notes.clear()
            val j = open().with(old)
            j.write(old.id, "Plan", mine)
            j.finish(old.id)
            mac.notes[old.id] = old.copy(title = "Plan B", text = theirs)
            j.send(mac)
            assertTrue(j.waiting.isEmpty())
            mac.notes.values.map { it.title to it.text }
        }
        assertEquals(listOf<Pair<String?, String?>>("Plan B" to "one, mine\nadded"), edit("one\nadded", "one, mine"))
        assertEquals(listOf<Pair<String?, String?>>("Plan B" to "theirs", "Plan" to "mine"), edit("theirs", "mine"), "yours is a note of its own")
    }

    @Test fun `another device's words come into the fields not touched here`() = runBlocking {
        val j = open().with(old)
        j.write(old.id, "Plan", "mine")
        j.apply(old.copy(title = "Plan B", text = "theirs"))
        assertEquals("Plan B" to "mine", j.note(old.id)!!.let { it.title to it.text })
    }

    @Test fun `fast typing keeps every letter while the screen is behind`() = runBlocking {
        val j = open()
        val id = j.begin()
        val drawn = ArrayDeque<String>()
        var field = ""
        for (c in "Written offline") {
            field += c
            j.write(id, "", field)
            drawn += j.note(id)!!.text.orEmpty()
            // the screen is three letters behind: each note it drew asks the field to follow it
            if (drawn.size > 3) { drawn.removeFirst(); j.fresh(id, field) { it.text }?.let { field = it } }
        }
        assertEquals("Written offline", field)
        assertEquals("Written offline", j.note(id)!!.text)
        // words that came from elsewhere still go into the field
        j.write(id, "", "Split off")
        assertEquals("Split off", j.fresh(id, field) { it.text })
        assertNull(j.fresh(id, "Split off") { it.text })
    }

    @Test fun `deleted elsewhere while it was changed here`() = runBlocking {
        val j = open().with(old)
        j.write(old.id, "Plan", "one more thing")
        j.attach(old.id, "b.jpg", "image/jpeg") { it.writeText("b") }
        j.removed(old.id)
        val id = j.idOf(old.id)
        assertNotEquals(old.id, id)
        j.write(old.id, "Plan", "one more thing!") // the page still has the old id
        assertTrue(j.finish(old.id))
        j.send(mac.also { it.notes.clear() })
        assertEquals("one more thing!" to "atlas", mac.notes.getValue(id).let { it.text to it.projectId })
        assertContentEquals("b".toByteArray(), mac.blobs["$id/b.jpg"])
        // not changed: it just goes
        j.with(old).removed(old.id)
        assertEquals(listOf(id), j.notes.map { it.id })
        // and deleted while this phone was away
        j.with(old)
        j.write(old.id, "Plan", "late")
        j.finish(old.id)
        mac.notes -= old.id
        j.send(mac)
        assertEquals(setOf("one more thing!", "late"), mac.notes.values.map { it.text }.toSet())
    }

    @Test fun `a refused note stays with the reason and does not hold the others`() = runBlocking {
        val j = open()
        val long = j.written("too long")
        val next = j.written("fine")
        mac.refuse = { if (it == "create" && mac.calls.count { c -> c == "create" } == 1) ApiException(413, "too_large", "The note is longer than 100,000 characters.") else null }
        j.send(mac)
        assertEquals("The note is longer than 100,000 characters.", j.waiting.single().problem)
        assertEquals(setOf(next), mac.notes.keys)
        mac.refuse = { null }
        j.write(long, "", "shorter")
        j.finish(long)
        j.send(mac)
        assertEquals("shorter", mac.notes.getValue(long).text)
        // its Space is gone from the computer: Auto places it
        mac.refuse = { c -> if (c == "create" && mac.calls.count { it == "create" } == 4) ApiException(400, "bad_place", "unknown Space") else null }
        val lost = j.written("lost place", place = NotePlace.General("gone"))
        j.send(mac)
        assertNull(mac.notes.getValue(lost).spaceId)
        assertTrue(j.waiting.isEmpty())
    }

    @Test fun `sending is not allowed, the note stays`() = runBlocking {
        val j = open()
        j.written("mine")
        mac.refuse = { null }
        val no = object : NotesApi by mac { override suspend fun createNote(note: Unsent): Note = throw RelayException.NotAllowed() }
        assertFailsWith<RelayException.NotAllowed> { j.send(no) }
        assertEquals(1, j.reopened().waiting.size)
    }

    @Test fun reminders() = runBlocking {
        val j = open().with(old.copy(remindAt = 50.0, reminded = 50.0))
        assertEquals(listOf(old.id), j.due(100).map { it.id })
        j.remind(old.id, 200.0)
        assertTrue(j.due(100).isEmpty() && j.waiting.isEmpty(), "Later, not a note that waits")
        mac.down = true
        assertFailsWith<RelayException> { j.send(mac) }
        val again = j.reopened()
        again.remind(old.id, null)
        assertTrue(again.due(1_000).isEmpty())
        mac.down = false
        again.set(mac.notes.values.toList())
        assertNull(again.note(old.id)?.remindAt)
        again.send(mac)
        assertNull(mac.notes.getValue(old.id).remindAt)
        // Done before the computer has it
        val id = again.written("new")
        again.remind(id, 500.0)
        assertEquals(500.0, again.note(id)?.remindAt)
        again.remind(id, null)
        again.send(mac)
        assertNull(mac.notes.getValue(id).remindAt)
        assertNull(again.unsent(id))
    }

    @Test fun deleting() = runBlocking {
        val j = open().with(old)
        val id = j.written("never sent")
        assertTrue(j.delete(id))
        assertNull(j.note(id))
        assertFalse(j.delete(old.id), "the computer has it: ask it")
        j.forgetDeleted(old.id)
        assertTrue(j.notes.isEmpty())
        // it may be there already: the answer was lost
        val maybe = j.written("maybe")
        mac.drop = "create"
        assertFailsWith<RelayException> { j.send(mac) }
        assertTrue(j.delete(maybe))
        assertTrue(j.waiting.isEmpty() && j.note(maybe) == null)
        val again = j.reopened()
        again.send(mac)
        assertFalse(maybe in mac.notes)
        assertNull(again.unsent(maybe))
    }

    @Test fun `a file of its own that cannot be read is put aside, not written over`() = runBlocking {
        open().run { written("x"); saved() }
        dir.resolve("unsent.json").writeText("{ broken")
        val j = open()
        j.written("y")
        j.saved()
        assertEquals("{ broken", dir.listFiles()!!.single { it.name.startsWith("unsent.json.unread-") }.readText())
        assertEquals("y", open().waiting.single().words.text)
    }

    @Test fun `the demo keeps notes in memory`() = runBlocking {
        val j = Journal(dir, demo = true, clock = { time++ })
        j.set(listOf(old))
        val id = j.written("demo")
        assertEquals("northwind" to true, j.notes.first().let { it.spaceId to (it.id == id) })
        j.write(old.id, "Plan", "changed")
        j.finish(old.id)
        assertEquals("changed", j.note(old.id)?.text)
        j.remind(old.id, 5.0)
        assertEquals(listOf(old.id), j.due(10).map { it.id })
        assertTrue(j.waiting.isEmpty() && j.delete(id) && j.notes.size == 1)
    }

    // the home, on realkit-check's examples

    private fun note(id: String, project: String?) = Note(id, id, "", spaceId = "northwind", projectId = project)

    @Test fun `a Space's projects with notes`() {
        val titles = mapOf("atlas" to "atlas", "billing" to "billing", "docs" to "docs", "old" to "archive")
        val order = listOf("docs", "atlas", "billing") // the Spaces tab's: the newest chat first
        val notes = listOf(note("1", null), note("2", "billing"), note("3", "old"), note("4", "docs"))
        val places = JournalHome.places(notes, order) { titles[it] ?: it }
        assertEquals(listOf("docs", "billing", "old", null), places)
        assertEquals(places, JournalHome.places(listOf(note("5", "billing")) + notes, order) { titles[it] ?: it }, "a new note moves no project")
        val index = JournalIndex(notes + Note("u"), listOf(Space(id = "northwind", title = "Northwind")), mapOf("northwind" to order))
        assertEquals(listOf(1, 1, 1, 1), index.shelves.single().places.map { it.notes.size })
        assertEquals(listOf("u"), index.unsorted?.notes?.map { it.id })
    }

    private val utc = ZoneId.of("UTC")
    private fun day(s: String) = Instant.parse(s + "T12:00:00Z").toEpochMilli()

    @Test fun insights() {
        val seen = listOf("2025-12-30", "2026-01-02", "2026-01-05", "2026-01-05", "2026-01-14").map { day(it).toDouble() }
        assertEquals(JournalHome.Insights(3, 4, 3), JournalHome.insights(seen, day("2026-01-16"), utc))
        assertEquals(3, JournalHome.insights(seen, day("2026-01-20"), utc).weeks)
        assertEquals(0, JournalHome.insights(seen, day("2026-01-27"), utc).weeks)
        assertEquals(JournalHome.Insights(), JournalHome.insights(emptyList(), day("2026-01-16"), utc))
        val months = JournalHome.months(listOf(Note("a", createdAt = day("2026-01-14").toDouble()), Note("b", createdAt = day("2025-12-30").toDouble())), day("2026-01-16"), utc)
        assertEquals(listOf("January", "December 2025"), months.map { it.first })
    }

    @Test fun `reminder times`() {
        val t = Times(h24 = true, utc)
        val now = day("2026-01-16") // a Friday, noon
        assertEquals(listOf("In 1 Hour" to "13:00", "Tonight" to "21:00", "Tomorrow" to "Sat, 09:00", "Next Week" to "Mon, 09:00"), t.presets(now).map { it.label to it.hint })
        assertEquals(listOf("In 1 Hour", "Tomorrow", "Next Week"), t.presets(now + 8 * 3_600_000).map { it.label })
        assertEquals("Tomorrow, 9:00 AM", Times(h24 = false, utc).label(t.presets(now)[2].at, now))
        assertEquals("Mon, Jan 19, 09:00", t.label(t.presets(now)[3].at, now))
    }

    @Test fun `search, headline, words of a message`() {
        val n = Note("1", text = "\n Ship it\nsoon", attachments = listOf(Note.Attachment("voice.m4a", "audio", voice = Note.Voice("ready", passages = listOf(Note.Passage(0.0, 2.0, "Atlas passkeys"))))))
        assertTrue(n.matches("atlas SHIP") && n.matches("voice.m4a") && !n.matches("atlas billing"))
        assertEquals("Ship it", n.headline)
        assertEquals(listOf("Voice recording", "“q”", "New Note"), listOf(n.copy(text = ""), Note("2", source = Note.Source("a", "q")), Note("3")).map { it.headline })
        assertEquals("•  milk\nand", Note.bulleted("- milk\nand"))
        fun word(chat: String, typed: Boolean) = MessageAttachments.noteWord(chat, chat.replace("~", "/Users/dev"), typed)
        assertEquals("@~/.config/orbit/journal/a1/note.md", word("~/.config/orbit/journal/a1/note.md", false))
        assertEquals("~/.config/orbit/journal/a1/note.md", word("~/.config/orbit/journal/a1/note.md", true))
        assertEquals("@\"/Users/dev/my notes/note.md\"" to "'/Users/dev/my notes/note.md'", word("~/my notes/note.md", false) to word("~/my notes/note.md", true))
    }
}
