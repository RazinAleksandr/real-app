// AJournal's notes (server lib/journal.js) as the phone shows them, the same as ios/RealKit API.swift and Navigation.swift
// JournalHome: a note, where it goes, its search, the home's places and Insights, Remind Me's times.
package realkit

import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.temporal.TemporalAdjusters
import java.util.Locale
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/** Words and files, placed in a Space and project (or none: Unsorted). Times are in ms. */
@Serializable
data class Note(
    val id: String,
    val title: String? = null,
    val text: String? = null,
    val createdAt: Double = 0.0,
    val updatedAt: Double? = null,
    val spaceId: String? = null,
    val projectId: String? = null,
    /** user · auto · null */
    val placedBy: String? = null,
    /** Auto placement is running. */
    val placing: Boolean? = null,
    val attachments: List<Attachment>? = null,
    val source: Source? = null,
    val work: Work? = null,
    /** Remind Me; `reminded` is set to it when the reminder has come. */
    val remindAt: Double? = null,
    val reminded: Double? = null,
    val suggestedFiles: SuggestedFiles? = null,
    val recording: Recording? = null,
    val topic: String? = null,
) {
    /** Words kept from a chat (Remember This): the chat, its message when known. */
    @Serializable data class Source(val agentId: String, val quote: String, val messageId: String? = null, val role: String? = null)
    /** Add to Chat: the chat the note was attached to, and when. */
    @Serializable data class Work(val agentId: String, val at: Double? = null)
    @Serializable data class Passage(val start: Double, val end: Double, val text: String)

    /** One idea of a recording: its words, its passages (`first`…`last`), its files. `saved`: it is a note already. */
    @Serializable
    data class Idea(
        val id: String, val title: String = "", val topic: String = "", val text: String = "", val first: Int = 0, val last: Int = 0,
        val files: List<String> = emptyList(), val projectFiles: List<String>? = null, val selectedProjectFiles: List<String>? = null, val saved: Boolean? = null,
    )

    /** A recording's transcription. */
    @Serializable
    data class Voice(
        /** queued · processing · publishing · ready · stopped · error */
        val status: String,
        val stage: String? = null,
        val provider: String? = null,
        val passages: List<Passage>? = null,
        /** The recording's headline, for a note that has only the recording. */
        val title: String? = null,
        val entries: List<Idea>? = null,
        /** The offer to split it was answered (Split or Keep One Note). */
        val kept: Boolean? = null,
        val error: String? = null,
    ) {
        val working get() = status in setOf("queued", "processing", "publishing")

        /** What the computer does with it now. */
        val progress get() = when {
            status == "queued" -> "Waiting to transcribe…"
            status == "publishing" -> "Making the notes…"
            stage == "placing" -> "Choosing the project…"
            stage == "matching" -> "Matching files…"
            passages != null -> "Finding the ideas…"
            else -> provider?.let { "Transcribing · $it" } ?: "Transcribing…"
        }

        /** Several ideas, not split or kept as one yet. */
        val offersSplit get() = status == "ready" && kept != true && entries.orEmpty().let { e -> e.size > 1 && e.any { it.saved != true } }
    }

    /** The longer recording an idea's note came from. */
    @Serializable data class Recording(val noteId: String, val name: String, val quote: String = "", val start: Double = 0.0, val end: Double = 0.0)
    @Serializable data class SuggestedFiles(val paths: List<String> = emptyList())

    @Serializable
    data class Attachment(
        val name: String,
        /** image · audio · file */
        val kind: String,
        val mime: String? = null,
        val size: Long? = null,
        val voice: Voice? = null,
        val excerpt: Boolean? = null,
        /** Where it is on the computer (what a chat's message names). */
        val path: String? = null,
        /** The phone's id of a file it sent: sent again, it is attached once. */
        val key: String? = null,
    )

    val images get() = attachments.orEmpty().filter { it.kind == "image" }
    val voices get() = attachments.orEmpty().filter { it.kind == "audio" }
    val files get() = attachments.orEmpty().filter { it.kind == "file" }
    val place get() = NotePlace.of(spaceId, projectId)

    /** Its reminder has come: it waits in Needs you until Done or Later. */
    fun isDue(now: Long) = remindAt != null && remindAt <= now

    /** Its title, else its first line, else what it carries. */
    val headline: String get() = title?.ifEmpty { null }
        ?: text.orEmpty().lineSequence().map { it.trim() }.firstOrNull { it.isNotEmpty() }
        ?: source?.quote?.ifEmpty { null }?.let { "“$it”" }
        ?: if (voices.isNotEmpty()) "Voice recording" else if (images.isEmpty()) "New Note" else "Photo"

    /** Every word of a search is in its title, words, quotes, what its recordings said or its files' names. */
    fun matches(query: String): Boolean {
        val hay = (listOfNotNull(title, topic, text, source?.quote, recording?.quote) + voices.flatMap { it.voice?.passages.orEmpty() }.map { it.text } + attachments.orEmpty().map { it.name })
            .joinToString(" ").lowercase()
        return query.lowercase().split(' ', '\n').filter { it.isNotEmpty() }.all { it in hay }
    }

    companion object {
        /** "- item" lines as list lines. */
        fun bulleted(text: String) = text.lines().joinToString("\n") { line ->
            val t = line.trimStart(' ')
            if (t.startsWith("- ") || t.startsWith("* ") || t.startsWith("• ")) "•  " + t.drop(2) else line
        }

        /** "0:04–0:09" */
        fun range(start: Double, end: Double) = "${clock(start)}–${clock(end)}"
        fun clock(seconds: Double) = seconds.toLong().let { "%d:%02d".format(Locale.ROOT, it / 60, it % 60) }
    }
}

/** Where a note goes: Auto, Auto inside one Space, a Space's General, or a project. */
@Serializable
sealed interface NotePlace {
    @Serializable @SerialName("auto") data object Auto : NotePlace
    @Serializable @SerialName("within") data class Within(val space: String) : NotePlace
    @Serializable @SerialName("general") data class General(val space: String) : NotePlace
    @Serializable @SerialName("project") data class Project(val space: String, val project: String) : NotePlace

    val spaceId get() = when (this) { Auto -> null; is Within -> space; is General -> space; is Project -> space }
    val projectId get() = (this as? Project)?.project

    /** Its fields in a request (none: Auto). */
    val fields: Map<String, Any?> get() = when (this) {
        Auto -> emptyMap()
        is Within -> mapOf("within" to space)
        is General -> mapOf("spaceId" to space, "projectId" to null)
        is Project -> mapOf("spaceId" to space, "projectId" to project)
    }

    companion object {
        fun of(spaceId: String?, projectId: String?) = if (spaceId == null) Auto else if (projectId == null) General(spaceId) else Project(spaceId, projectId)
    }
}

/** Whose notes a page of AJournal lists: all, the unplaced ones, a Space's, its General's, a project's. */
@Serializable
sealed interface NoteScope {
    @Serializable data object All : NoteScope
    @Serializable data object Unsorted : NoteScope
    @Serializable data class Space(val id: String) : NoteScope
    @Serializable data class General(val space: String) : NoteScope
    @Serializable data class Project(val space: String, val id: String) : NoteScope

    operator fun contains(n: Note) = when (this) {
        All -> true
        Unsorted -> n.spaceId == null // one Auto is placing too, until it has its Space
        is Space -> n.spaceId == id
        is General -> n.spaceId == space && n.projectId == null
        is Project -> n.spaceId == space && n.projectId == id
    }

    /** Where a note written here goes, and the Space it stays in. */
    val place: NotePlace get() = when (this) {
        All, Unsorted -> NotePlace.Auto
        is Space -> NotePlace.Within(id)
        is General -> NotePlace.General(space)
        is Project -> NotePlace.Project(space, id)
    }
}

/** AJournal's notes by place: Spaces in the computer's order, in each its projects as the Spaces tab orders them, General
 * last; then the notes without a Space. `order`: each Space's projects in the Spaces tab's order. */
class JournalIndex(notes: List<Note>, spaces: List<Space>, order: Map<String, List<String>>) {
    /** A project, or a Space's General, with its notes (newest first). */
    class Place(val scope: NoteScope, val title: String, val notes: List<Note>)
    class Shelf(val id: String, val space: Space?, val title: String, val notes: List<Note>, val places: List<Place>)

    val shelves: List<Shelf>
    /** The notes without a Space; null when there are none. */
    val unsorted: Place?

    init {
        val bySpace = notes.filter { it.spaceId != null }.groupBy { it.spaceId!! }
        val known = spaces.filter { !it.isOther }
        val gone = bySpace.keys.filter { id -> known.none { it.id == id } }.sorted() // its Space was removed on the computer
        shelves = (known.map { it.id to it } + gone.map { it to null }).map { (id, space) ->
            val mine = bySpace[id].orEmpty()
            fun title(p: String) = space?.projectTitle(p) ?: p
            Shelf(id, space, space?.title ?: id, mine, JournalHome.places(mine, order[id].orEmpty(), ::title).map { p ->
                Place(if (p == null) NoteScope.General(id) else NoteScope.Project(id, p), p?.let(::title) ?: "General", mine.filter { it.projectId == p })
            })
        }
        unsorted = notes.filter { it in NoteScope.Unsorted }.ifEmpty { null }?.let { Place(NoteScope.Unsorted, "Unsorted", it) }
    }
}

object JournalHome {
    /** The places of a Space's notes: its projects in `order`, then projects that order does not have, by name; General
     * (null) last. A new note moves none of them. */
    fun places(notes: List<Note>, order: List<String>, title: (String) -> String): List<String?> {
        val used = notes.mapNotNull { it.projectId }.toSet()
        val known = order.filter { it in used }
        val rest = (used - known.toSet()).sortedWith { a, b -> NaturalOrder.compare(title(a), title(b)) }
        return known + rest + if (notes.any { it.projectId == null }) listOf(null) else emptyList()
    }

    /** `weeks`: in a row with a note (Monday first), up to this week, or to last week while this one has none yet;
     * `notes`: this year's, `days`: the days they were written on. */
    data class Insights(val weeks: Int = 0, val notes: Int = 0, val days: Int = 0)

    fun insights(times: List<Double>, now: Long, zone: ZoneId = ZoneId.systemDefault()): Insights {
        fun day(ms: Double) = Instant.ofEpochMilli(ms.toLong()).atZone(zone).toLocalDate()
        fun week(d: LocalDate) = d.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))
        val days = times.map(::day)
        val weeks = days.mapTo(HashSet(), ::week)
        val today = day(now.toDouble())
        var w = week(today)
        if (w !in weeks) w = w.minusWeeks(1)
        var row = 0
        while (w in weeks) { row++; w = w.minusWeeks(1) }
        val year = days.filter { it.year == today.year }
        return Insights(row, year.size, year.toSet().size)
    }

    /** Notes under their months, another year's with the year. */
    fun months(notes: List<Note>, now: Long, zone: ZoneId = ZoneId.systemDefault()): List<Pair<String, List<Note>>> {
        val year = Instant.ofEpochMilli(now).atZone(zone).year
        return notes.groupBy { n ->
            val d = Instant.ofEpochMilli(n.createdAt.toLong()).atZone(zone)
            DateTimeFormatter.ofPattern(if (d.year == year) "LLLL" else "LLLL yyyy", Locale.ENGLISH).format(d)
        }.toList()
    }
}

/** Remind Me's times and how a time is written. The words are English, the hours as the phone writes them (`h24`). */
class Times(val h24: Boolean, val zone: ZoneId = ZoneId.systemDefault()) {
    private fun at(ms: Double) = Instant.ofEpochMilli(ms.toLong()).atZone(zone)
    private fun put(d: ZonedDateTime, pattern: String) = DateTimeFormatter.ofPattern(pattern, Locale.ENGLISH).format(d)
    private val hours = if (h24) "HH:mm" else "h:mm a"

    /** "9:41 PM" or "21:41" */
    fun time(ms: Double) = put(at(ms), hours)
    fun hour(h: Int) = put(ZonedDateTime.now(zone).withHour(h).withMinute(0), hours)

    /** "Today, 9:00 PM", "Tomorrow, 9:00 AM", "Mon, Dec 15, 9:00 AM" */
    fun label(ms: Double, now: Long): String {
        val d = at(ms)
        val today = at(now.toDouble()).toLocalDate()
        val day = when (d.toLocalDate()) {
            today -> "Today"
            today.plusDays(1) -> "Tomorrow"
            today.minusDays(1) -> "Yesterday"
            else -> put(d, if (d.year == today.year) "EEE, MMM d" else "EEE, MMM d, yyyy")
        }
        return "$day, ${time(ms)}"
    }

    /** "Dec 28, 9:41 PM": when a note was written, on its card. */
    fun stamp(ms: Double) = put(at(ms), "MMM d, $hours")

    /** A note's own bar: "Today, 9:41 PM", "Dec 28, 2026, 9:41 PM" */
    fun heading(ms: Double, now: Long) = if (at(ms).toLocalDate() == at(now.toDouble()).toLocalDate()) "Today, ${time(ms)}" else put(at(ms), "MMM d, yyyy, $hours")

    class Preset(val label: String, val at: Double, val hint: String)

    /** In an hour, tonight (before 8 PM), tomorrow and next week at 9 AM. */
    fun presets(now: Long): List<Preset> {
        val d = at(now.toDouble())
        val day = d.toLocalDate()
        fun ms(date: LocalDate, hour: Int) = date.atTime(hour, 0).atZone(zone).toInstant().toEpochMilli().toDouble()
        fun preset(label: String, at: Double) = Preset(label, at, put(at(at), if (at(at).toLocalDate() == day) hours else "EEE, $hours"))
        return listOfNotNull(
            preset("In 1 Hour", now + 3_600_000.0),
            if (d.hour < 20) preset("Tonight", ms(day, 21)) else null,
            preset("Tomorrow", ms(day.plusDays(1), 9)),
            preset("Next Week", ms(day.with(TemporalAdjusters.next(DayOfWeek.MONDAY)), 9)),
        )
    }
}
