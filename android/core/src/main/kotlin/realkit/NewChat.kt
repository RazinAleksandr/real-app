// New chat on the phone: where it runs, which agent and account start it, its draft, and a new Space's folder
// (ios/RealKit NewChat.swift, Navigation.swift NewSpace). Plain functions over the computer's lists.
package realkit

import kotlinx.serialization.Serializable

/** The folder a new chat runs in. */
sealed interface RunFolder {
    /** The main copy of a project in Git. */
    data object Main : RunFolder
    /** The project's folder. In a project in Git: the one that holds its copies. */
    data object ProjectFolder : RunFolder
    /** The Space's folder. */
    data object Root : RunFolder
    /** Another copy of the repository, by its path. */
    data class Worktree(val path: String) : RunFolder

    /** What is kept for the next chat in the project; null: nothing changes (a worktree was for that one chat). */
    val remembered: String? get() = when (this) { Main -> "main"; ProjectFolder -> "project"; Root -> "root"; is Worktree -> null }

    /** As a draft keeps it: a worktree by its path. */
    val saved: String get() = if (this is Worktree) path else remembered.orEmpty()

    /** Still there: a worktree removed on the computer is not in the project's list any more. */
    fun isOffered(project: Project?) = if (this is Worktree) project?.checkouts?.drop(1)?.any { it.path == path } == true else this in fixed(project)

    /** The copy it is, if it is one. */
    fun checkout(project: Project?): Project.Checkout? = when (this) {
        Main -> project?.checkouts?.firstOrNull()
        is Worktree -> project?.checkouts?.firstOrNull { it.path == path }
        else -> null
    }

    /** Its part of `POST /api/agents`. */
    fun body(project: Project?): Map<String, String> =
        checkout(project)?.let { mapOf("runIn" to "checkout", "checkout" to it.path) } ?: mapOf("runIn" to if (this == ProjectFolder) "project" else "root")

    companion object {
        // no map kept here: the objects would start while this companion does
        private fun named(s: String?): RunFolder? = when (s) { "main" -> Main; "project" -> ProjectFolder; "root" -> Root; else -> null }
        fun saved(s: String): RunFolder = named(s) ?: Worktree(s)

        /** The folders offered above the worktrees. General runs in the Space's folder. */
        fun fixed(project: Project?): List<RunFolder> {
            if (project == null) return listOf(Root)
            val main = project.checkouts?.firstOrNull() ?: return listOf(ProjectFolder, Root)
            // a clone's own folder is its main copy
            return if (main.path == project.path) listOf(Main, Root) else listOf(Main, ProjectFolder, Root)
        }

        /** Where a chat starts before anything is picked: the folder picked last time in this project, else the main
         * copy. A project outside Git goes with most chats of its Space (`runsIn`), as on the computer. */
        fun initial(project: Project?, remembered: String?, runsIn: List<String?>): RunFolder {
            val offered = fixed(project)
            if (project != null) named(remembered)?.takeIf { it in offered }?.let { return it }
            if (offered[0] != ProjectFolder) return offered[0]
            val inRoot = runsIn.count { it == "root" }
            return if (runsIn.size - inRoot > inRoot) ProjectFolder else Root
        }
    }
}

/** A copy of the repository besides the main one, and when a chat last ran in it (ms). */
data class Worktree(val checkout: Project.Checkout, val lastUsed: Double?) {
    /** Every word in its name or branch. */
    fun matches(query: String) = ChatOrder.match(query, listOf(checkout.name, checkout.branch.orEmpty()), emptyList()) > 0

    companion object {
        /** The project's worktrees: the ones chats ran in last first, then the rest by name. */
        fun list(project: Project?, chats: List<Agent>): List<Worktree> {
            val all = project?.checkouts.orEmpty()
            val used = HashMap<String, Double>()
            for (a in chats) {
                val cwd = a.cwd ?: continue
                val at = a.lastActive ?: continue
                // a copy inside another one: the chat ran in the inner
                val home = all.filter { cwd == it.path || cwd.startsWith(it.path + "/") }.maxByOrNull { it.path.length } ?: continue
                used[home.path] = maxOf(used[home.path] ?: 0.0, at)
            }
            return all.drop(1).map { Worktree(it, used[it.path]) }
                .sortedWith(compareByDescending<Worktree> { it.lastUsed ?: 0.0 }.thenBy(NaturalOrder) { it.checkout.name })
        }
    }
}

/** An agent that signs in inside its own chat (Qwen Code, Kimi Code, OpenCode). */
val Account.signsInInChat get() = signIn == "terminal"

/** It cannot answer before someone signs in. An account the computer has not checked yet is not signed out. */
val Account.isOut get() = loggedIn == false || problem == "expired"

/** The login, as the computer tells accounts apart; null without an e-mail to know it by, and for another provider's key. */
private val Account.login: List<String>? get() =
    if (provider != null || agent == null || email.isNullOrEmpty()) null else listOf(agent, email.lowercase(), listOfNotNull(orgId, orgName).firstOrNull { it.isNotEmpty() }.orEmpty())

/** Which account it is, in one line: the e-mail, else what the computer calls it; null when it says neither. */
val Account.who: String? get() = listOfNotNull(if (signsInInChat) null else email, label).firstOrNull { it.isNotEmpty() }

/** The organization or plan, when it is not said already. */
val Account.detail: String? get() =
    listOfNotNull(orgName, plan?.let { p -> "ChatGPT " + p.replaceFirstChar { it.uppercase() } }, label).firstOrNull { it.isNotEmpty() && it != who }

/** The accounts a new chat here can start on, for one agent: the Space's own first, then the computer's others that
 * `known` lists (`GET /api/accounts`). The computer lists sign-in folders; here each login is one row: the Space's
 * folder for its own login, else the first folder that works. */
fun Space.accounts(kind: String, known: List<Account>): List<Account> {
    val own = accounts?.get(kind) ?: return emptyList()
    if (own.id == null) return listOf(own)
    // a Space passed on by a hub: the hub's accounts are another machine's
    val rest = if (machine != null) emptyList() else known.filter { it.agent == kind && it.id != null && it.id != own.id && it.problem != "not_installed" && it.problem != "outdated" }
    val rows = mutableListOf(own)
    // the Space's own as the list has it: only there it says the organization's id
    val logins = mutableListOf((known.firstOrNull { it.id == own.id && it.agent == kind } ?: own).login)
    fun rank(a: Account) = if (a.isOut) 2 else if (a.loggedIn == true) 0 else 1
    for (a in rest) {
        val i = a.login?.let(logins::indexOf) ?: -1
        if (i < 0) { rows += a; logins += a.login } else if (i > 0 && rank(a) < rank(rows[i])) rows[i] = a
    }
    return rows
}

/** The account a chat starts on with `id` picked (null: the Space's). A folder that is not a row of its own is its login's row. */
fun Space.account(kind: String, picked: String?, known: List<Account>): Account? {
    val list = accounts(kind, known)
    val first = list.firstOrNull() ?: return null
    if (picked == null) return first
    list.firstOrNull { it.id == picked }?.let { return it }
    fun login(id: String?) = known.firstOrNull { it.id == id && it.agent == kind }?.login
    val mine = login(picked) ?: return first
    return list.firstOrNull { login(it.id) == mine } ?: first
}

/** What a new chat may do without asking (`GET /api/permissions`). */
@Serializable
data class ChatPermissions(val agents: Map<String, ForAgent> = emptyMap()) {
    /** `modes`: "ask" · "auto" · "full", the ones the agent can start in; `mode`: the computer's default, null as the agent itself is set up. */
    @Serializable data class ForAgent(val modes: List<String> = emptyList(), val mode: String? = null)

    /** The choice for an agent; null when there is none. */
    fun choice(kind: String) = agents[kind]?.takeIf { it.modes.size > 1 }

    companion object {
        fun title(mode: String) = when (mode) { "ask" -> "Ask"; "auto" -> "Auto"; "full" -> "Full Access"; else -> mode }
        fun hint(mode: String) = when (mode) { "ask" -> "Asks before edits and commands"; "auto" -> "Asks when something is risky"; "full" -> "Never asks"; else -> "" }
    }
}

/** A new chat that was written and not started: everything its page holds. */
@Serializable
data class NewChatDraft(
    /** The Space as its own computer calls it (no machine suffix). */
    val spaceId: String, val projectId: String?, val prompt: String, val name: String, val agentKind: String, val accountId: String?,
    /** `RunFolder.saved` */
    val folder: String, val permissions: String?,
)

/** The drafts of New chat on this phone, one per computer, so one computer's never shows at another. A chat about a note
 * or an idea (`about`) has its own beside it. `keep` stores the text, null when nothing is left. */
class NewChatDrafts(text: String?, private val keep: (String?) -> Unit) {
    @Serializable private data class Kept(val draft: NewChatDraft, val at: Long)

    private val all = LinkedHashMap(text?.let { runCatching { RealJson.decodeFromString<Map<String, Kept>>(it) }.getOrNull() }.orEmpty())
    private var last = all.values.maxOfOrNull { it.at } ?: 0

    private fun slot(computer: String, about: String?) = computer + "\n" + about.orEmpty()

    operator fun get(computer: String, about: String? = null) = all[slot(computer, about)]?.draft

    operator fun set(computer: String, about: String? = null, draft: NewChatDraft?) {
        val slot = slot(computer, about)
        if (all[slot]?.draft == draft) return
        last = maxOf(last + 1, System.currentTimeMillis())
        if (draft == null) all.remove(slot) else all[slot] = Kept(draft, last)
        // the ones about notes and ideas that never came back
        all.entries.sortedByDescending { it.value.at }.drop(20).forEach { all.remove(it.key) }
        save()
    }

    /** The computer whose draft was written last, of these. */
    fun latest(computers: Collection<String>): String? = computers.mapNotNull { c -> all[slot(c, null)]?.let { c to it.at } }.maxByOrNull { it.second }?.first

    /** A computer removed from this phone takes its drafts with it. */
    fun remove(computer: String) {
        all.keys.removeAll { it.startsWith(computer + "\n") }
        save()
    }

    private fun save() = keep(if (all.isEmpty()) null else RealJson.encodeToString<Map<String, Kept>>(all))
}

/** New Space: the folder it suggests, and where chats outside every Space ran (web lib.js, server spaces.js slug). */
object NewSpace {
    data class Suggestion(val path: String, val title: String, val chats: Int, val projects: Int)

    /** "Side Project!" → "side-project". */
    fun slug(text: String) = java.text.Normalizer.normalize(text, java.text.Normalizer.Form.NFKD).lowercase()
        .replace(Regex("[^a-z0-9]+"), "-").trim('-').take(32).trim('-')

    /** "/Users/dev/work/acme" → "~/work/acme". */
    fun tilde(path: String): String {
        val p = path.trimEnd('/').ifEmpty { "/" }
        val home = Regex("^/(Users|home)/[^/]+").find(p)
        return if (home != null && !p.startsWith("/Users/Shared")) "~" + p.drop(home.value.length) else p
    }

    private fun parent(p: String) = when (val i = p.lastIndexOf('/')) { -1 -> p; 0 -> "/"; else -> p.take(i) }

    /** The folder a new Space named `name` gets: in the folder most Spaces sit in, else ~/work; empty while the name gives none. */
    fun folder(name: String, roots: List<String>): String {
        val s = slug(name).ifEmpty { return "" }
        val best = roots.map { parent(tilde(it)) }.groupingBy { it }.eachCount().entries
            .sortedWith(compareByDescending<Map.Entry<String, Int>> { it.value }.thenBy { it.key }).firstOrNull()?.key ?: "~/work"
        return (if (best == "/") "" else best) + "/" + s
    }

    /** "side-project" → "Side project". */
    fun title(path: String) = path.trimEnd('/').substringAfterLast('/').replace(Regex("[-_.]+"), " ").trim().replaceFirstChar { it.uppercase() }

    private val homes = Regex("^/(Users|home)(/[^/]+)?$")
    private val temps = Regex("^/(tmp|private|var|Volumes|System|Library|opt)(/|$)|/(node_modules|\\.git|\\.claude|\\.codex|\\.config)(/|$)")

    /** Where chats outside every Space ran, one level up from each, never the home folder or a system one; a folder inside
     * another with as many chats goes into it. Most chats first. */
    fun suggestions(agents: List<Agent>, roots: List<String>, limit: Int = 4): List<Suggestion> {
        class Found(var chats: Int = 0, val projects: MutableSet<String> = mutableSetOf())
        fun isHome(p: String) = p == "~" || p == "/" || p == "/Users/Shared" || homes.matches(p)
        val taken = roots.map(::tilde).toSet()
        val found = HashMap<String, Found>()
        for (a in agents) {
            if (a.spaceId != "other" || a.archived == true) continue
            val cwd = tilde(a.cwd ?: continue)
            if (isHome(cwd) || temps.containsMatchIn(cwd)) continue
            val root = parent(cwd).let { if (isHome(it)) cwd else it }
            if (root in taken) continue
            val f = found.getOrPut(root) { Found() }
            f.chats++
            if (root != cwd) f.projects += cwd.drop(root.length + 1).substringBefore('/')
        }
        val merged = HashSet<String>()
        val deepest = found.keys.sortedByDescending { it.length }
        for (p in deepest) {
            val into = deepest.firstOrNull { it != p && it !in merged && p.startsWith("$it/") && found[it]!!.chats >= found[p]!!.chats } ?: continue
            merged += p
            found[into]!!.chats += found[p]!!.chats
            found[into]!!.projects += p.drop(into.length + 1).substringBefore('/')
        }
        return found.filterKeys { it !in merged }.entries.sortedWith(compareByDescending<Map.Entry<String, Found>> { it.value.chats }.thenBy { it.key })
            .take(limit).map { Suggestion(it.key, title(it.key), it.value.chats, it.value.projects.size) }
    }

    /** The computer's checks of a new Space, for the demo. */
    fun check(title: String, root: String, spaces: List<Space>) {
        fun no(code: String, message: String, id: String? = null): Nothing = throw ApiException(if (id == null) 400 else 409, code, message, spaceId = id)
        if (title.isEmpty()) no("title_required", "Name the Space")
        if (title.length > 60) no("bad_title", "The name is too long (60 characters at most)")
        if (!root.startsWith("/") && root != "~" && !root.startsWith("~/")) no("bad_root", "Pick a folder: a full path such as ~/work/acme")
        val dir = tilde(root)
        if (dir in listOf("~", "/", "/Users", "/home")) no("too_broad", "$dir holds every other folder: pick one inside it, such as ~/work")
        spaces.firstOrNull { it.root?.let(::tilde) == dir }?.let { no("exists", "$dir is already the Space ${it.title}", it.id) }
    }

    fun checkProject(name: String, space: Space?) {
        fun no(status: Int, code: String, message: String): Nothing = throw ApiException(status, code, message)
        val root = space?.root ?: no(400, "no_root", "${space?.title ?: "This Space"} has no folder")
        if (name.isEmpty()) no(400, "name_required", "Name the project")
        if (name.length > 80 || name.any { it in "/\\:" } || name.startsWith(".")) no(400, "bad_name", "A project name is a folder name: no / or :, and not starting with a dot")
        if (space.projects?.any { it.id == name } == true) no(409, "exists", "$root/$name already exists")
    }
}
