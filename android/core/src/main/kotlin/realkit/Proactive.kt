// The proactive layer on the phone (SPEC.md "Proactive"; ios/RealKit Proactive.swift): the levels of the Spaces, the moments
// Real found in chats, and the answers to them. The computer finds, sends and remembers; the phone shows its picture and
// passes the answer on. A computer with an older Real, or with the layer turned off, has no picture, and the app shows
// nothing of it.
package realkit

import java.time.Instant
import java.time.ZoneId
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

enum class ProactiveLevel(val title: String, val text: String) {
    OFF("Off", "Real does not look at the chats of this Space."),
    LIGHT("Light", "Only what is stuck (a question you owe, broken work): up to 2 a day, never a notification."),
    MEDIUM("Medium", "Also the next step after finished work: up to 4 a day, a notification only when a chat waits for you."),
    HIGH("High", "Also ideas for new work and a look every morning: up to 8 a day, notifications for all but ideas.");

    val key get() = name.lowercase()

    companion object {
        fun of(key: String?) = entries.firstOrNull { it.key == key }
    }
}

/** Something Real noticed: forgotten or half-done work in a chat, with the message that would move it on. */
@Serializable
data class Moment(
    val id: String,
    /** owed · unfinished · next_step · idea */
    val kind: String,
    val spaceId: String,
    val projectId: String? = null,
    /** null: an idea, until a chat starts from it */
    val agentId: String? = null,
    val title: String,
    val why: String? = null,
    /** The words in the chat it was found by. */
    val evidence: String? = null,
    val draft: String? = null,
    /** send · draft · new_chat */
    val action: String? = null,
    /** shown · snoozed · accepted · dismissed · resolved · expired */
    val status: String,
    val createdAt: Double,
    val shownAt: Double? = null,
    val snoozedUntil: Double? = null,
    val seenAt: Double? = null,
    val answeredAt: Double? = null,
    /** sent · draft · new_chat, or done · not_useful · mute */
    val answer: String? = null,
    val rating: Int? = null,
    val comment: String? = null,
) {
    val at get() = shownAt ?: createdAt
    val kindName get() = nameOf(kind)

    /** What Yes does, on its button. */
    val yesLabel get() = when (action) { "draft" -> "Yes, type it"; "new_chat" -> "Yes, new chat…"; else -> "Yes, send" }
    val yesHint get() = when (action) {
        "draft" -> "Types the message into the chat for you to finish. Nothing is sent."
        "new_chat" -> "Opens New chat with this message. You start it."
        else -> "Sends the message to the chat as yours."
    }
    val draftLabel get() = when (action) { "draft" -> "You finish"; "new_chat" -> "First message"; else -> "Message" }

    /** Edit first: only where Yes would send. */
    val canEdit get() = action == null || action == "send"

    /** How it was answered, for the list and the rating line. */
    val answerName get() = when (answer) {
        "sent" -> "Sent"; "draft" -> "Typed in"; "new_chat" -> "New chat"; "done" -> "Already done"
        "not_useful" -> "Not useful"; "mute" -> "No more like this"
        else -> if (status == "accepted") "Yes" else "No"
    }

    fun onMachine(suffix: String?) = copy(spaceId = MachineId.add(spaceId, suffix)!!, agentId = MachineId.add(agentId, suffix))

    companion object {
        fun nameOf(kind: String) = when (kind) {
            "owed" -> "Waiting on you"; "unfinished" -> "Left unfinished"; "next_step" -> "Next step"; "idea" -> "Idea"
            else -> kind.split('_').joinToString(" ") { w -> w.replaceFirstChar { it.uppercase() } }
        }
    }
}

/** A computer's whole picture of the layer (`GET /api/proactive`, the `proactive` frame of /ws/events). */
@Serializable
data class Proactive(
    /** Space id → level */
    val spaces: Map<String, String>,
    /** "space/project" → the project's own level */
    val projects: Map<String, String>? = null,
    /** Space id → kinds the user wants no more of there. */
    val muted: Map<String, List<String>>? = null,
    val quiet: Quiet? = null,
    val moments: List<Moment>,
    val today: Today? = null,
    /** Spaces the computer looks at right now. */
    val looking: List<String>? = null,
) {
    @Serializable
    data class Quiet(val from: Int, val to: Int) {
        /** Whether an hour of the day (0–23) is in them; they may go over midnight. */
        operator fun contains(hour: Int) = if (from > to) hour >= from || hour < to else hour in from until to
    }
    @Serializable data class Day(val looks: Int = 0, val costUsd: Double = 0.0)
    @Serializable data class Today(val spaces: Map<String, Day> = emptyMap())

    fun level(spaceId: String) = ProactiveLevel.of(spaces[spaceId]) ?: ProactiveLevel.OFF

    /** The projects of a Space with a level of their own, by project id. */
    fun ownLevels(spaceId: String): List<Pair<String, ProactiveLevel>> = projects.orEmpty()
        .mapNotNull { (k, v) -> if (k.startsWith("$spaceId/")) ProactiveLevel.of(v)?.let { k.drop(spaceId.length + 1) to it } else null }.sortedBy { it.first }

    /** Moments waiting for an answer, the newest first. */
    val waiting get() = moments.filter { it.status == "shown" }.sortedByDescending { it.at }
    val later get() = moments.filter { it.status == "snoozed" }.sortedBy { it.snoozedUntil ?: 0.0 }
    val answered get() = moments.filter { it.status == "accepted" || it.status == "dismissed" }.sortedByDescending { it.answeredAt ?: 0.0 }

    /** The moment waiting in a chat. */
    fun moment(agentId: String) = waiting.firstOrNull { it.agentId == agentId }

    /** A moment of this chat said Yes to in the last two hours and not rated yet: the chat asks how useful it was. */
    fun toRate(agentId: String, now: Long) =
        answered.firstOrNull { it.agentId == agentId && it.status == "accepted" && it.rating == null && now - (it.answeredAt ?: 0.0) < 2 * 3_600_000 }

    /** OFF: no Space is on · QUIET: nothing waits · LOOKING: the computer looks now · HAS: moments wait · PAUSED: quiet hours */
    enum class Orb { OFF, QUIET, LOOKING, HAS, PAUSED }

    fun orb(now: Long, zone: ZoneId = ZoneId.systemDefault()): Orb = when {
        (spaces.values + projects.orEmpty().values).none { it != "off" } -> Orb.OFF
        !looking.isNullOrEmpty() -> Orb.LOOKING
        waiting.isNotEmpty() -> Orb.HAS
        quiet != null && Instant.ofEpochMilli(now).atZone(zone).hour in quiet -> Orb.PAUSED
        else -> Orb.QUIET
    }

    /** The Space the sheet opens on: the home's chosen one if something waits there (or nowhere), else the first where
     * something waits, else the first. */
    fun startSpace(ids: List<String>, chosen: String?): String? {
        val with = waiting.mapTo(HashSet()) { it.spaceId }
        val busy = ids.firstOrNull { it in with }
        return if (chosen in ids && (busy == null || chosen in with)) chosen else busy ?: ids.firstOrNull()
    }

    /** The picture with its machine's suffix on every id (a moment's own id is unique as it is). */
    fun onMachine(suffix: String?): Proactive {
        if (suffix == null) return this
        fun id(s: String) = s + suffix
        return copy(
            spaces = spaces.mapKeys { id(it.key) }, muted = muted?.mapKeys { id(it.key) },
            projects = projects?.mapKeys { (k, _) -> if ('/' in k) id(k.substringBefore('/')) + "/" + k.substringAfter('/') else k },
            today = today?.let { t -> Today(t.spaces.mapKeys { id(it.key) }) }, looking = looking?.map(::id), moments = moments.map { it.onMachine(suffix) },
        )
    }

    companion object {
        /** The computer's answer; null for one that is not this layer's (the first version had levels and suggestions only). */
        fun picture(body: String): Proactive? = runCatching { RealJson.decodeFromString<Proactive>(body) }.getOrNull()
        fun picture(body: JsonElement?): Proactive? = (body as? JsonObject)?.let { picture(it.toString()) }

        /** One picture from every machine that has the layer; null when none has. Quiet hours are each machine's own: the
         * picture has them only when they are the same everywhere. */
        fun merged(lists: List<Pair<String?, Proactive?>>): Proactive? = lists.mapNotNull { (s, p) -> p?.onMachine(s) }.reduceOrNull { a, b ->
            a.copy(
                spaces = b.spaces + a.spaces, projects = b.projects.orEmpty() + a.projects.orEmpty(), muted = b.muted.orEmpty() + a.muted.orEmpty(),
                today = Today(b.today?.spaces.orEmpty() + a.today?.spaces.orEmpty()), looking = a.looking.orEmpty() + b.looking.orEmpty(),
                moments = a.moments + b.moments, quiet = a.quiet.takeIf { it == b.quiet },
            )
        }
    }
}

/** When a moment comes back: the choices of Later. */
data class LaterChoice(val title: String, val at: Long) {
    companion object {
        /** In 1 Hour, This Evening (18:00, offered before 17:00), Tomorrow Morning (when the quiet hours end, else 9:00). */
        fun all(now: Long, quiet: Proactive.Quiet?, zone: ZoneId = ZoneId.systemDefault()): List<LaterChoice> {
            val d = Instant.ofEpochMilli(now).atZone(zone)
            fun ms(days: Long, hour: Int) = d.toLocalDate().plusDays(days).atTime(hour, 0).atZone(zone).toInstant().toEpochMilli()
            return listOfNotNull(
                LaterChoice("In 1 Hour", now + 3_600_000),
                if (d.hour < 17) LaterChoice("This Evening", ms(0, 18)) else null,
                LaterChoice("Tomorrow Morning", ms(1, quiet?.to ?: 9)),
            )
        }
    }
}

/** An answer to a moment, as the computer takes it (`POST /api/proactive/moments/:id/<verb>`). */
sealed class MomentAnswer(val verb: String, vararg fields: Pair<String, Any?>) {
    val body = json(*fields)

    /** `edit`: type the message into the chat instead of sending it. */
    class Yes(val edit: Boolean = false) : MomentAnswer("yes", *(if (edit) arrayOf("edit" to true) else emptyArray()))
    /** An idea's chat has started: its id. */
    class Started(val agentId: String) : MomentAnswer("yes", "started" to agentId)
    class Later(val at: Long) : MomentAnswer("later", "until" to at)
    /** done · not_useful · mute */
    class No(val reason: String) : MomentAnswer("no", "reason" to reason)
    class Rate(val rating: Int) : MomentAnswer("feedback", "rating" to rating)
    class Comment(val text: String) : MomentAnswer("feedback", "comment" to text)
    data object Seen : MomentAnswer("seen")
}

/** What a Yes leads to: `send` — the computer has sent the draft; `draft` — the phone types it for the user to finish;
 * `new_chat` — New chat opens with it, and the idea waits until that chat starts. */
@Serializable
data class MomentPlan(val action: String, val agentId: String? = null, val spaceId: String, val projectId: String? = null, val draft: String? = null, val name: String? = null) {
    fun onMachine(suffix: String?) = copy(agentId = MachineId.add(agentId, suffix), spaceId = MachineId.add(spaceId, suffix)!!)
}

/** A look the user asked for: what it found, or why there was none. */
@Serializable
data class MomentLook(val skipped: String? = null, val moments: List<Moment>? = null, val silentReason: String? = null) {
    val text: String get() = when {
        skipped?.startsWith("budget") == true -> "The account is past 80% of its 5-hour window. Real looks again when it frees up."
        skipped == "no_signed_in_agent" -> "This Space has no signed-in Claude or Codex account."
        skipped == "judge_timeout" -> "The model did not answer in time. Try again in a minute."
        skipped != null -> "No look this time."
        moments.isNullOrEmpty() -> silentReason ?: "Nothing new: everything recent is handled."
        moments.size == 1 -> "Found 1 moment."
        else -> "Found ${moments.size} moments."
    }
}

class ProactiveCalls(private val api: RealApi) {
    /** The picture; null when this computer has no such layer: an older Real, or the layer turned off there. No connection
     * is an error: what was known stays. */
    suspend fun picture(): Proactive? = try {
        Proactive.picture(api.call("GET", "/api/proactive").decodeToString())?.onMachine(api.suffix)
    } catch (e: ApiException) {
        if (e.status == 404) null else throw e
    }

    suspend fun level(spaceId: String, level: ProactiveLevel) { api.call("PUT", "/api/proactive/level", json("spaceId" to api.local(spaceId), "level" to level.key)) }
    suspend fun quiet(q: Proactive.Quiet?) { api.call("PUT", "/api/proactive/quiet", json("quiet" to q?.let { mapOf("from" to it.from, "to" to it.to) })) }
    suspend fun unmute(spaceId: String, kind: String) { api.call("POST", "/api/proactive/unmute", json("spaceId" to api.local(spaceId), "kind" to kind)) }
    suspend fun look(spaceId: String): MomentLook = RealJson.decodeFromString(api.call("POST", "/api/proactive/run", json("spaceId" to api.local(spaceId))).decodeToString())

    private suspend fun send(id: String, a: MomentAnswer) = api.call("POST", "/api/proactive/moments/${escape(id)}/${a.verb}", a.body).decodeToString()

    /** A Yes comes back with its plan. */
    suspend fun yes(id: String, edit: Boolean = false): MomentPlan = RealJson.decodeFromString<MomentPlan>(send(id, MomentAnswer.Yes(edit))).onMachine(api.suffix)
    suspend fun started(id: String, agentId: String) { send(id, MomentAnswer.Started(api.local(agentId))) }

    /** The others: the moment as the computer has it now (Later: the time it really comes back, past the quiet hours). */
    suspend fun answer(id: String, a: MomentAnswer): Moment? = runCatching { RealJson.decodeFromString<Moment>(send(id, a)) }
        .getOrElse { if (it is kotlinx.serialization.SerializationException) null else throw it }?.onMachine(api.suffix)
}
