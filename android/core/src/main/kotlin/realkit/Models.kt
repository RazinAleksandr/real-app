// The computer's API types (SPEC.md) as the phone uses them, the same as ios/RealKit API.swift. A field an older or
// newer computer does not send is null.
package realkit

import kotlinx.serialization.Serializable

/** Where a chat stands for the lists: waiting for you, working, alive and free, or asleep. */
enum class ChatState { NEEDS, WORKING, OPEN, ASLEEP }

@Serializable
data class Agent(
    val id: String,
    val short: String? = null,
    val name: String? = null,
    val spaceId: String? = null,
    val projectId: String? = null,
    /** The folder it runs in. */
    val cwd: String? = null,
    val agentKind: String? = null,
    /** working · needs_input · idle · failed · live_elsewhere · dormant */
    val status: String = "dormant",
    val attachable: Boolean? = null,
    val lastActive: Double? = null,
    val lastPrompt: String? = null,
    val lastReply: String? = null,
    val pinned: Boolean? = null,
    val pinnedAt: Double? = null,
    val archived: Boolean? = null,
    /** root · project: where the process runs. */
    val runsIn: String? = null,
    val account: String? = null,
    val branchOf: String? = null,
    val branchedAt: Double? = null,
    /** The chat that made this one: it leads it. */
    val parent: String? = null,
    /** A chat a hub passes on from another machine (the first 8 characters of its hostId). */
    val machine: String? = null,
    /** Proactive sent it a message (ms). */
    val proactiveAt: Double? = null,
) {
    val title get() = name?.takeIf { it.isNotEmpty() } ?: short ?: id.take(8)

    /** A kind this app does not know yet is shown as Claude Code, as the computer does. */
    val kind get() = agentKind?.takeIf { it in AgentKind.all } ?: "claude"

    /** The mark on its row: every agent's name but Claude Code's. */
    val mark get() = if (kind == "claude") null else AgentKind.short(kind)
    val canBranch get() = kind == "claude" || kind == "codex"

    /** failed and live_elsewhere still have a process, so they are open; an idle chat nobody can attach to sleeps. */
    val state get() = when (status) {
        "needs_input" -> ChatState.NEEDS
        "working" -> ChatState.WORKING
        "failed", "live_elsewhere" -> ChatState.OPEN
        "idle" -> if (attachable == false) ChatState.ASLEEP else ChatState.OPEN
        else -> ChatState.ASLEEP
    }

    /** The status its dot shows. */
    val dot get() = if (state == ChatState.ASLEEP) "dormant" else status

    fun onMachine(suffix: String?) = if (suffix == null) this else map { MachineId.add(it, suffix) }
    fun offMachine(suffix: String?) = if (suffix == null) this else map { it?.let { id -> MachineId.strip(id, suffix) } }
    private fun map(f: (String?) -> String?) = copy(id = f(id)!!, spaceId = f(spaceId), branchOf = f(branchOf), parent = f(parent))
}

/** The agents Real runs a chat with. Which of them a Space offers is what its computer says (`Space.accounts`). */
object AgentKind {
    val all = listOf("claude", "codex", "antigravity", "qwen", "kimi", "opencode")
    private val names = mapOf("codex" to "Codex", "antigravity" to "Antigravity", "qwen" to "Qwen Code", "kimi" to "Kimi Code", "opencode" to "OpenCode")
    private val shorts = names + mapOf("qwen" to "Qwen", "kimi" to "Kimi")
    private val signIn = mapOf("qwen" to "/auth", "kimi" to "/login", "opencode" to "/connect")
    fun name(kind: String) = names[kind] ?: "Claude Code"
    fun short(kind: String) = shorts[kind] ?: "Claude"
    fun signInCommand(kind: String) = signIn[kind] ?: "/login"
    /** Its message names files with their bare paths; Claude Code and Qwen Code read a note's file from "@…". */
    fun typesPaths(kind: String) = kind in all && kind != "claude" && kind != "qwen"
}

@Serializable
data class Project(
    val id: String,
    val title: String = id,
    val agentCount: Int? = null,
    val lastActive: Double? = null,
    val path: String? = null,
    /** A project in Git: the copies of its repository (clone, worktrees), the main one first. */
    val checkouts: List<Checkout>? = null,
) {
    @Serializable
    data class Checkout(val path: String, val branch: String? = null, val main: Boolean? = null) {
        val name get() = path.trimEnd('/').substringAfterLast('/')
    }
}

@Serializable
data class Account(
    val id: String? = null,
    val agent: String? = null,
    val email: String? = null,
    val loggedIn: Boolean? = null,
    val problem: String? = null,
    /** "terminal": the agent signs in inside its own chat. */
    val signIn: String? = null,
    val label: String? = null,
    val orgId: String? = null,
    val orgName: String? = null,
    val plan: String? = null,
    val provider: Provider? = null,
) {
    @Serializable data class Provider(val host: String? = null)
}

@Serializable
data class Space(
    val id: String,
    val title: String = id,
    val root: String? = null,
    val projects: List<Project>? = null,
    /** "Other": the chats outside every Space folder. */
    val virtual: Boolean? = null,
    /** By agent; an agent this app does not know yet is ignored. */
    val accounts: Map<String, Account?>? = null,
    val machine: String? = null,
    /** Closed to other Spaces: their chats do not see it. null: a Real without this setting (or "Other"). */
    val closed: Boolean? = null,
) {
    val isOther get() = id.substringBefore('~') == "other" || virtual == true

    fun offers(kind: String): Boolean {
        if (kind == "claude") return true
        val a = accounts?.get(kind)
        return kind in AgentKind.all && a != null && a.problem != "not_installed" && a.problem != "outdated"
    }

    /** The agents New chat offers here, Claude Code first. */
    val agentKinds get() = AgentKind.all.filter(::offers)

    fun projectTitle(projectId: String?) = if (projectId == null) "General" else projects?.firstOrNull { it.id == projectId }?.title ?: projectId

    fun onMachine(suffix: String?) = if (suffix == null) this else copy(id = MachineId.add(id, suffix)!!)
}

/** One phone, several computers: the first keeps its ids; the others' get "~" and 8 characters of their hostId. */
object MachineId {
    fun suffix(hostId: String) = "~" + hostId.take(8)
    fun machine(id: String) = id.substringAfterLast('~', "").ifEmpty { null }
    fun add(id: String?, suffix: String?) = if (id.isNullOrEmpty() || suffix == null) id else id + suffix
    fun strip(id: String, suffix: String?) = if (suffix == null) id else id.removeSuffix(suffix)

    /** Every machine's list as one. A chat or Space a hub passes on is left out when the phone reaches that machine itself. */
    fun agents(lists: List<Pair<String?, List<Agent>>>): List<Agent> {
        val direct = direct(lists)
        return lists.flatMap { (s, l) -> l.filter { it.machine == null || it.machine !in direct }.map { it.onMachine(s) } }
    }

    fun spaces(lists: List<Pair<String?, List<Space>>>): List<Space> {
        val direct = direct(lists)
        return lists.flatMap { (s, l) -> l.filter { it.machine == null || it.machine !in direct }.map { it.onMachine(s) } }
    }

    private fun direct(lists: List<Pair<String?, *>>) = lists.mapNotNull { it.first?.drop(1) }.toSet()
}

@Serializable
data class ChatMessage(
    val id: String,
    /** user · assistant · tool · question */
    val role: String,
    val ts: Double? = null,
    val text: String? = null,
    val tool: Tool? = null,
    val question: Question? = null,
) {
    @Serializable data class Tool(val name: String? = null, val title: String? = null, val status: String? = null, val output: String? = null)
    @Serializable data class Option(val label: String, val description: String? = null)
    @Serializable data class Question(
        val header: String? = null, val text: String? = null, val multiSelect: Boolean? = null,
        val options: List<Option>? = null, val answer: String? = null,
    )
}

@Serializable
data class MessagesPage(
    val messages: List<ChatMessage> = emptyList(),
    /** attach · resume · vscode · none (read-only, see `reason`) */
    val sendVia: String? = null,
    val reason: String? = null,
    val cursor: String? = null,
    val hasMore: Boolean? = null,
    val reset: Boolean? = null,
    /** What a working chat does now ("Running npm test"). */
    val live: Live? = null,
) {
    @Serializable data class Live(val detail: String? = null)
}

/** A slash command a chat accepts (`GET /api/agents/:id/commands`). */
@Serializable
data class SlashCommand(
    val name: String,
    val description: String? = null,
    /** builtin · command · skill · prompt */
    val kind: String = "command",
    val source: String? = null,
    val args: String? = null,
    /** "/" (null), or "$" for a Codex skill. */
    val trigger: String? = null,
) {
    val token get() = (trigger ?: "/") + name
}
