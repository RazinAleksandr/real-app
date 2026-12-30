// The demo ("Try the Demo") and the screenshots: the iPhone app's fixture world (assets/demo.json, written by
// scripts/generate.mjs). Nothing in it talks to a computer.
package local.real.phone

import android.content.Context
import kotlinx.serialization.Serializable
import realkit.Account
import realkit.Agent
import realkit.ChatMessage
import realkit.ChatPermissions
import realkit.FileLink
import realkit.MachineId
import realkit.Note
import realkit.Proactive
import realkit.RealJson
import realkit.SlashCommand
import realkit.Space
import realkit.TeamLink

/** `team`: the debug builds' larger world of chats, assets/teams-<team>.json; `places`: the Spaces on other computers,
 * with what their ids end with. */
class Demo(context: Context, team: String? = null, places: Map<String, String> = emptyMap()) {
    @Serializable
    private data class World(
        val spaces: List<Space>, val accounts: List<Account>, val permissions: ChatPermissions, val files: Map<String, String>, val agents: List<Agent>, val plan: List<ChatMessage>, val notes: List<Note>, val proactive: Proactive, val streamingReply: String,
        val links: List<TeamLink> = emptyList(),
    )

    @Serializable
    private data class TeamWorld(val agents: List<Agent>, val links: List<TeamLink>)

    private val world = context.assets.run {
        fun read(name: String) = open(name).use { it.readBytes().decodeToString() }
        val w = RealJson.decodeFromString<World>(read("demo.json"))
        if (team == null) w else RealJson.decodeFromString<TeamWorld>(read("teams-$team.json")).let { w.copy(agents = it.agents, links = it.links) }
    }
    private val start = System.currentTimeMillis()

    /** A time in demo.json is minutes ago, negative. */
    private fun at(minutes: Double?) = minutes?.let { start + it * 60_000 }

    val spaces = world.spaces.map { it.onMachine(places[it.id]) }
    private val homes = world.agents.associate { it.id to places[it.spaceId] }
    val agents = world.agents.map { it.copy(lastActive = at(it.lastActive), branchedAt = at(it.branchedAt)).onMachine(places[it.spaceId]) }

    /** A reminder to come is tomorrow at 9. */
    val notes = world.notes.map { n ->
        val morning = java.time.LocalDate.now().plusDays(1).atTime(9, 0).atZone(java.time.ZoneId.systemDefault()).toInstant().toEpochMilli().toDouble()
        fun due(m: Double?) = if (m != null && m > 0) morning else at(m)
        n.copy(createdAt = at(n.createdAt)!!, remindAt = due(n.remindAt), reminded = due(n.reminded), work = n.work?.let { it.copy(at = at(it.at)) })
    }

    /** What Proactive noticed in the demo's chats. */
    val proactive = world.proactive.let { p ->
        p.copy(moments = p.moments.map { it.copy(createdAt = at(it.createdAt)!!, shownAt = at(it.shownAt), snoozedUntil = at(it.snoozedUntil), answeredAt = at(it.answeredAt)) })
    }

    val links = world.links.map { it.copy(source = MachineId.add(it.source, homes[it.source])!!, target = MachineId.add(it.target, homes[it.target])!!, since = at(it.since), at = at(it.at)) }
    val accounts get() = world.accounts
    val permissions get() = world.permissions

    /** A branch's messages are its first chat's; a chat made here has its first message, and waits. */
    val branched = HashMap<String, String>()
    private val made = HashMap<String, String?>()

    /** A chat as the computer would start it. */
    fun newChat(space: Space?, fields: Map<String, String>, n: Int): Agent {
        val prompt = fields["prompt"].orEmpty()
        val kind = fields["agentKind"] ?: "claude"
        // a Codex chat without a message has a stand-in id until its first one
        val id = if (kind == "codex" && prompt.isEmpty()) "codex-new-$n" else "new-$n"
        val words = prompt.lowercase().split(Regex("[^\\p{L}\\p{N}]+")).filter { it.isNotEmpty() }
        val project = space?.projects?.firstOrNull { it.id == fields["projectId"] }
        val root = space?.root?.replace(Regex("^~"), "/Users/dev")
        made[id] = prompt.ifEmpty { null }
        return Agent(
            id, name = fields["name"] ?: if (prompt.isEmpty()) id else words.take(4).joinToString("-"), spaceId = space?.id, projectId = project?.id, agentKind = kind,
            cwd = fields["checkout"] ?: if (fields["runIn"] == "project" && project != null) project.path ?: "$root/${project.id}" else root,
            status = if (prompt.isEmpty()) "idle" else "working", attachable = true, lastActive = System.currentTimeMillis().toDouble(), lastPrompt = prompt, runsIn = if (fields["runIn"] == "root") "root" else "project",
        )
    }

    fun links(texts: List<String>): List<FileLink> = texts.mapNotNull { text ->
        val m = Regex("^(.*?)(?::(\\d+))?(?::(\\d+))?$").matchEntire(text) ?: return@mapNotNull null
        if (m.groupValues[1] in world.files) FileLink(text, ATLAS + m.groupValues[1], m.groupValues[2].toIntOrNull(), m.groupValues[3].toIntOrNull(), space = true) else null
    }

    fun file(path: String): Pair<String, ByteArray>? = world.files[path.removePrefix(ATLAS)]?.let { "text/plain; charset=utf-8" to it.toByteArray() }

    fun messages(id: String): List<ChatMessage> {
        branched[id]?.let { return messages(it) }
        if (id in made) return listOfNotNull(made[id]?.let { ChatMessage("m1", "user", System.currentTimeMillis().toDouble(), it) })
        val a = agents.firstOrNull { it.id == id }
        val last = a?.lastActive ?: start.toDouble()
        return when (id) {
            "a1", "a2" -> world.plan.map { it.copy(ts = at(it.ts)) }
            else -> listOf(
                ChatMessage("m1", "user", last - 60_000, a?.lastPrompt ?: "Hello"),
                ChatMessage("m2", "assistant", last, if (id == "a8") world.streamingReply else lastReply(id)),
            )
        }
    }

    private fun lastReply(id: String) = when (id) {
        "a3" -> "The session-expiry test now passes. It depended on the clock; it has its own now."
        "a12" -> "I can reproduce it: the CI machine formats 1.234,50 where the test expects 1,234.50. The currency test still fails on CI; I have not changed the formatter yet."
        else -> "Done. The change is on its branch, the checks pass."
    }

    /** The end of the chat's terminal, as Claude Code draws it. */
    fun terminal(id: String, cols: Int): String {
        val w = cols.coerceAtLeast(24)
        val (dim, off, green, cyan, bold) = listOf("\u001B[90m", "\u001B[0m", "\u001B[32m", "\u001B[36m", "\u001B[1m")
        fun box(lines: List<Pair<String, String>>) =
            listOf("$dim╭${"─".repeat(w - 2)}╮$off") +
                lines.map { (style, text) -> text.take(w - 4).let { "$dim│$off $style$it$off${" ".repeat(w - 4 - it.length)} $dim│$off" } } +
                "$dim╰${"─".repeat(w - 2)}╯$off"
        val out = mutableListOf("", "$dim> ${(if (id in made) made[id].orEmpty() else agents.firstOrNull { it.id == (branched[id] ?: id) }?.lastPrompt) ?: "Hello"}$off", "")
        if (id == "a1") {
            out += listOf(
                "$bold⏺$off I’ll look at how sign-in works today, then add WebAuthn next to it.", "",
                "$green⏺$off ${bold}Search$off(signIn|session in admin/)", "  $dim⎿$off  Found 6 files", "",
                "$green⏺$off ${bold}Read$off(admin/auth/session.ts)", "  $dim⎿$off  Read 142 lines", "",
                "$bold⏺$off Here is the plan:", "  1. A passkeys table keyed by user and credential id",
                "  2. Register and verify with @simplewebauthn/server", "  3. Sign in with a passkey above the password form", "",
            )
            out += box(listOf(bold to "Recovery", "" to "Someone loses their only passkey:", cyan to "❯ 1. Fall back to password", "" to "  2. Email a one-time link", "" to "  3. Ask an admin"))
            out += "$dim  Enter to select · ↑/↓ to move · Esc to cancel$off"
        } else {
            if (id !in made) out += listOf("$bold⏺$off ${lastReply(id)}", "") else if (made[id] != null) out += listOf("$bold⏺$off ${REPLY.chunked(w - 2).joinToString("\r\n  ")}", "")
            out += box(listOf("" to ">"))
            out += "$dim  ? for shortcuts$off"
        }
        return "\u001B[2 q\u001B[2J\u001B[H" + out.joinToString("\r\n")
    }

    val commands = listOf(
        SlashCommand("release-notes", "Draft release notes from the merged pull requests", "command", "project", "[since-tag]"),
        SlashCommand("frontend-design", "Distinctive, production-grade interfaces", "skill", "user"),
        SlashCommand("pr-review:review", "Review the open pull request for bugs", "skill", "pr-review"),
        SlashCommand("compact", "Free up context by summarizing the conversation", "builtin", "builtin", "[instructions]"),
        SlashCommand("model", "Set the model for this chat", "builtin", "builtin"),
        SlashCommand("review", "Review a pull request", "builtin", "builtin"),
    )

    companion object {
        private const val ATLAS = "/Users/dev/work/northwind/atlas/"
        const val REPLY = "This is the demo, so nothing was sent. On a paired computer, your message goes into this chat’s session, as if you typed it there."
    }
}
