// How the phone orders and groups chats (SPEC.md "Phone navigation"): the same rules as ios/RealKit Navigation.swift
// and the web phone page, so a chat is in the same place on all of them.
package realkit

object ChatOrder {
    /** Chats asleep for longer than this hide behind "Show N older" in their project. */
    const val OLDER_AFTER = 2 * 86_400_000.0
    /** A project without a chat for longer than this is in Older. */
    const val QUIET_AFTER = 14 * 86_400_000.0
    /** A project whose chats are all old still shows its newest few. */
    const val KEEP_NEWEST = 3

    data class Home(val needs: List<Agent>, val working: List<Agent>, val open: List<Agent>, val recent: List<Agent>)

    /** Needs you: the longest waiting first, so the order holds still; Working and Open: the newest first; Recent: the
     * newest asleep ones. */
    fun home(chats: List<Agent>, recent: Int = 5): Home {
        val by = chats.filter { it.archived != true }.groupBy { it.state }
        fun of(s: ChatState) = by[s].orEmpty()
        return Home(
            needs = of(ChatState.NEEDS).sortedWith(compareBy({ it.lastActive ?: 0.0 }, { it.id })),
            working = newestFirst(of(ChatState.WORKING)),
            open = newestFirst(of(ChatState.OPEN)),
            recent = newestFirst(of(ChatState.ASLEEP)).take(recent),
        )
    }

    fun newestFirst(chats: List<Agent>) = chats.sortedWith(compareByDescending<Agent> { it.lastActive ?: 0.0 }.thenBy { it.id })

    /** "Other" only when it has chats, archived ones too (its Archived row is the way to them). */
    fun visibleSpaces(spaces: List<Space>, chats: List<Agent>) = spaces.filter { sp -> !sp.isOther || chats.any { it.spaceId == sp.id } }

    fun archived(chats: List<Agent>, spaceId: String) = newestFirst(chats.filter { it.spaceId == spaceId && it.archived == true })

    /** A project's chats: the pinned ones first in the order they were pinned (older pins by name), then by last
     * activity; chats asleep for over two days are the second list, unless that leaves nothing to show. */
    fun project(chats: List<Agent>, now: Double): Pair<List<Agent>, List<Agent>> {
        val pinned = chats.filter { it.pinned == true }.sortedWith { a, b ->
            val (x, y) = a.pinnedAt to b.pinnedAt
            when {
                x == null && y == null -> NaturalOrder.compare(a.title, b.title)
                x == null -> -1
                y == null -> 1
                else -> x.compareTo(y)
            }
        }
        val (old, shown) = newestFirst(chats.filter { it.pinned != true })
            .partition { it.state == ChatState.ASLEEP && (it.lastActive ?: 0.0) < now - OLDER_AFTER }
        if (pinned.isEmpty() && shown.isEmpty()) return old.take(KEEP_NEWEST) to old.drop(KEEP_NEWEST)
        return pinned + shown to old
    }

    /** How a Space lists its projects (the ↑↓ menu); each device remembers its choice. */
    enum class ProjectSort(val label: String) { RECENT("Recent activity"), NAME("Name"), CHATS("Chats") }

    /** Projects with chats in the chosen order (ties by name), then those without by name, General (null) last. */
    fun spaceProjects(known: List<String>, chats: List<Agent>, sort: ProjectSort, title: (String) -> String): List<String?> {
        val byTitle = Comparator<String> { x, y -> NaturalOrder.compare(title(x), title(y)) }
        val groups = chats.filter { it.projectId != null }.groupBy { it.projectId!! }
        val order = when (sort) {
            ProjectSort.NAME -> byTitle
            ProjectSort.RECENT -> compareByDescending<String> { p -> groups[p]!!.maxOf { it.lastActive ?: 0.0 } }.then(byTitle)
            ProjectSort.CHATS -> compareByDescending<String> { groups[it]!!.size }.then(byTitle)
        }
        val empty = known.distinct().filter { it !in groups }
        return groups.keys.sortedWith(order) + empty.sortedWith(byTitle) + if (chats.any { it.projectId == null }) listOf(null) else emptyList()
    }

    /** Active (`quiet`: Recent, the three with the newest chats, when none moved in two weeks), Older, General. */
    data class SpaceRows(val shown: List<String>, val older: List<String>, val general: Boolean, val quiet: Boolean)

    /** `keep`: projects made on this screen, in view though they have no chats yet. */
    fun spaceRows(projects: List<String?>, chats: List<Agent>, now: Double, keep: Set<String> = emptySet()): SpaceRows {
        val newest = chats.filter { it.projectId != null }.groupBy { it.projectId!! }.mapValues { (_, l) -> l.maxOf { it.lastActive ?: 0.0 } }
        val ids = projects.filterNotNull()
        var shown = ids.filter { it in keep || newest[it]?.let { t -> now - t <= QUIET_AFTER } == true }
        var quiet = false
        if (shown.none { it in newest }) {
            val recent = ids.filter { it in newest }.sortedByDescending { newest[it]!! }.take(KEEP_NEWEST)
            shown = ids.filter { it in shown || it in recent }
            quiet = recent.isNotEmpty()
        }
        val out = shown.toSet()
        return SpaceRows(shown, ids.filter { it !in out }, null in projects, quiet)
    }

    /** Every word in the chat's Space, project or name: 2; failing that, in its prompt or reply: 1; else 0. */
    fun match(query: String, names: List<String>, text: List<String>): Int {
        val words = query.lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() }
        if (words.isEmpty()) return 0
        val n = names.joinToString(" ").lowercase()
        if (words.all { it in n }) return 2
        val all = n + " " + text.joinToString(" ").lowercase()
        return if (words.all { it in all }) 1 else 0
    }
}

/** Names as a person sorts them: letter case aside, "atlas-2" before "atlas-10". */
object NaturalOrder : Comparator<String> {
    private val runs = Regex("\\d+|\\D+")

    override fun compare(a: String, b: String): Int {
        val x = runs.findAll(a.lowercase()).map { it.value }.toList()
        val y = runs.findAll(b.lowercase()).map { it.value }.toList()
        for ((p, q) in x zip y) {
            val c = if (p[0].isDigit() && q[0].isDigit()) p.toBigInteger().compareTo(q.toBigInteger()) else collator.compare(p, q)
            if (c != 0) return c
        }
        return (x.size - y.size).takeIf { it != 0 } ?: a.compareTo(b)
    }

    private val collator: java.text.Collator = java.text.Collator.getInstance()
}
