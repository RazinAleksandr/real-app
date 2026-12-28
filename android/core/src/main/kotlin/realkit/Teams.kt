// Who leads whom on the Map: a lead chat and its helpers, and where each piece of work stands. The same rules and words
// as ios/RealKit Teams.swift and the web's map/team.js, so a chat stands in the same group everywhere.
package realkit

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull

/** The messages of one chat to another (`delegates` of GET /api/graph): the first and the last one's time (ms), when the
 * computer knows them. */
@Serializable
data class TeamLink(val source: String, val target: String, val since: Double? = null, val at: Double? = null)

object TeamLinks {
    /** The links in a computer's answer to GET /api/graph; null from one that does not know their times (or no graph). */
    fun decode(json: String): List<TeamLink>? = runCatching {
        val edges = (RealJson.parseToJsonElement(json) as JsonObject).getValue("edges") as JsonArray
        edges.map { it as JsonObject }.filter { it.text("type") == "delegates" }.map { e ->
            // it sends `at` (null when it is not known); one from before teams has no such field
            if ("at" !in e) return null
            TeamLink(e.text("source")!!, e.text("target")!!, e.number("since"), e.number("at"))
        }
    }.getOrNull()

    private fun JsonObject.text(k: String) = (this[k] as? JsonPrimitive)?.contentOrNull
    private fun JsonObject.number(k: String) = (this[k] as? JsonPrimitive)?.doubleOrNull

    /** The links after one more message (a `talk` event). */
    fun after(links: List<TeamLink>, source: String, target: String, at: Double): List<TeamLink> =
        if (links.none { it.source == source && it.target == target }) links + TeamLink(source, target, at, at)
        else links.map { if (it.source == source && it.target == target) it.copy(at = at) else it }

    /** Every machine's links with the phone's ids. A pair a hub also passes on is one: its first and its last time. */
    fun merge(lists: List<Pair<String?, List<TeamLink>?>>): List<TeamLink> {
        val out = LinkedHashMap<Pair<String, String>, TeamLink>()
        for ((suffix, links) in lists) for (l in links.orEmpty()) {
            val key = MachineId.add(l.source, suffix)!! to MachineId.add(l.target, suffix)!!
            val o = out[key]
            out[key] = TeamLink(
                key.first, key.second,
                since = listOfNotNull(o?.since, l.since).minOrNull(), at = listOfNotNull(o?.at, l.at).maxOrNull(),
            )
        }
        return out.values.toList()
    }
}

/** Where a helper's work stands, in the order a team is summed up. `QUIET`: asked, not working, and has not written back
 * since. */
enum class Work(val label: String, private val one: String, private val many: String = one) {
    NEEDS("Needs you", "needs you", "need you"), FAILED("Failed", "failed"), WORKING("Working", "working"),
    QUIET("No report", "no report"), REPORTED("Reported back", "reported"), IDLE("Idle", "idle");

    fun counted(n: Int) = "$n ${if (n > 1) many else one}"

    companion object {
        fun of(a: Agent, asked: Double?, replied: Double?) = when {
            a.status == "needs_input" -> NEEDS
            a.status == "failed" -> FAILED
            a.status == "working" -> WORKING
            replied != null && replied > 0 && replied >= (asked ?: 0.0) -> REPORTED
            asked != null -> QUIET
            else -> IDLE
        }
    }
}

/** The groups of a team's list, in the order a person needs them: what waits for you, what broke, what runs, what stopped
 * (reported or not) within the last day, and the rest. Only what waits for you or runs stays up whatever its age. */
enum class TeamGroup(val label: String) { NEEDS("Needs you"), FAILED("Failed"), WORKING("Working"), RECENT("Recent"), OLDER("Older") }

/** Lists that hold still while a person looks at them: an item keeps its place in its group, and one that is new to the
 * group goes where its time puts it. `before`: the last result (group -> ids), null for a fresh order (the newest first). */
fun <T, G> settle(items: List<T>, id: (T) -> String, group: (T) -> G, time: (T) -> Double, before: Map<G, List<String>>?): Map<G, List<T>> =
    items.groupBy(group).mapValues { (g, list) ->
        val old = before?.get(g).orEmpty().withIndex().associate { (i, x) -> x to i }
        val (known, new) = list.partition { id(it) in old }
        val kept = known.sortedBy { old[id(it)] }.toMutableList()
        for (x in new.sortedByDescending(time)) kept.add(kept.indexOfFirst { time(it) < time(x) }.let { if (it < 0) kept.size else it }, x)
        kept
    }

data class Team(
    val lead: Agent,
    /** The newest first; `TeamGroup` and `settle` make the list of them. */
    val helpers: List<Helper>,
) {
    data class Helper(
        val agent: Agent, val work: Work,
        /** The lead's last message to it, and its last one back (ms). */
        val asked: Double?, val replied: Double?,
    ) {
        val id get() = agent.id

        /** Its last message or activity (ms). */
        val last get() = maxOf(asked ?: 0.0, replied ?: 0.0, agent.lastActive ?: 0.0)

        /** Where it stands in the list at this time (ms). */
        fun group(now: Double) = when {
            work == Work.NEEDS -> TeamGroup.NEEDS
            work == Work.WORKING -> TeamGroup.WORKING
            now - last > 24 * 3_600_000.0 -> TeamGroup.OLDER
            work == Work.FAILED -> TeamGroup.FAILED
            else -> TeamGroup.RECENT
        }

        /** "waits 7m", "for 34m", "silent 2h", "18m ago". `age`: a time's age as the phone writes it, "now" under a minute. */
        fun whenText(age: (Double) -> String): String {
            fun worded(word: String, ms: Double?): String {
                val t = ms?.let(age).orEmpty()
                return if (t.isEmpty() || t == "now") word else "$word $t"
            }
            return when (work) {
                Work.NEEDS -> worded("waits", agent.lastActive)
                Work.QUIET -> worded("silent", agent.lastActive)
                Work.WORKING -> asked?.let(age).let { if (it == null || it == "now") "working" else "for $it" }
                Work.FAILED, Work.REPORTED, Work.IDLE -> {
                    val ms = if (work == Work.REPORTED) replied ?: 0.0 else last
                    if (ms <= 0) "" else age(ms).let { if (it == "now") "just now" else "$it ago" }
                }
            }
        }

        /** Its question or report, else what it was asked to do. */
        val says get() = agent.lastReply?.takeIf { it.isNotEmpty() && (work == Work.NEEDS || work == Work.REPORTED || work == Work.QUIET) } ?: agent.lastPrompt
    }

    val id get() = lead.id

    /** The lead and its helpers. */
    val ids by lazy { helpers.mapTo(mutableSetOf(lead.id)) { it.id } as Set<String> }

    /** Someone in it waits for you or works: it stands before the others. */
    val isActive get() = lead.status == "needs_input" || lead.status == "working" || helpers.any { it.work == Work.NEEDS || it.work == Work.WORKING }

    /** The last activity in it (ms). */
    val last get() = maxOf(lead.lastActive ?: 0.0, helpers.maxOfOrNull { it.last } ?: 0.0)

    /** "2 need you · 3 working · 6 reported" */
    val summary get() = Work.entries.mapNotNull { w ->
        helpers.count { it.work == w }.takeIf { it > 0 }?.let { w.counted(it).replace(' ', '\u00a0') }
    }.joinToString(" · ")

    companion object {
        /** Every team among these chats (archived ones are in none), in the order the chats and links come. */
        fun all(agents: List<Agent>, links: List<TeamLink>): List<Team> {
            if (links.isEmpty()) return emptyList()
            val byId = agents.filter { it.archived != true }.associateBy { it.id }
            val link = HashMap<Pair<String, String>, TeamLink>()
            for (l in links) link.putIfAbsent(l.source to l.target, l)
            val wroteTo = links.groupingBy { it.source }.eachCount()
            val helpers = LinkedHashMap<String, MutableList<String>>()
            val paired = HashSet<Pair<String, String>>()
            fun pair(lead: String, helper: String) {
                if (lead == helper || lead !in byId || helper !in byId || (lead to helper) in paired || (helper to lead) in paired) return
                paired += lead to helper
                helpers.getOrPut(lead) { mutableListOf() } += helper
            }
            // a parent counts only with the computer's link for it: one from before teams sends none we can read
            for (a in agents) a.parent?.let { p -> if ((p to a.id) in link) pair(p, a.id) }
            for (l in links) {
                val back = link[l.target to l.source]
                // both wrote: the lead wrote first; not known (an older record) = the one that writes to more chats
                val leads = when {
                    back == null -> true
                    l.since != null && back.since != null -> l.since <= back.since
                    else -> (wroteTo[l.source] ?: 0) >= (wroteTo[l.target] ?: 0)
                }
                if (leads) pair(l.source, l.target) else pair(l.target, l.source)
            }
            return helpers.map { (lead, ids) ->
                Team(
                    byId.getValue(lead),
                    ids.map { id ->
                        val asked = link[lead to id]?.at
                        val replied = link[id to lead]?.at
                        val a = byId.getValue(id)
                        Helper(a, Work.of(a, asked, replied), asked, replied)
                    }.sortedWith(compareByDescending<Helper> { it.last }.thenBy { it.id }),
                )
            }
        }

        /** The team a chat belongs to: its own when it leads one, else its largest lead's. */
        fun of(id: String?, teams: List<Team>): Team? = if (id == null) null else
            teams.firstOrNull { it.id == id } ?: teams.filter { t -> t.helpers.any { it.id == id } }.maxByOrNull { it.helpers.size }
    }
}
