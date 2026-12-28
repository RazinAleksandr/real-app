// The demo ("Try the Demo") and the screenshots: the iPhone app's fixture world (assets/demo.json, written by
// scripts/generate.mjs). Nothing in it talks to a computer.
package local.real.phone

import android.content.Context
import kotlinx.serialization.Serializable
import realkit.Agent
import realkit.ChatMessage
import realkit.RealJson
import realkit.SlashCommand
import realkit.Space
import realkit.TeamLink

/** `team`: the debug builds' larger world of chats, assets/teams-<team>.json. */
class Demo(context: Context, team: String? = null) {
    @Serializable
    private data class World(val spaces: List<Space>, val agents: List<Agent>, val plan: List<ChatMessage>, val streamingReply: String, val links: List<TeamLink> = emptyList())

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

    val spaces get() = world.spaces
    val agents = world.agents.map { it.copy(lastActive = at(it.lastActive), branchedAt = at(it.branchedAt)) }

    val links = world.links.map { it.copy(since = at(it.since), at = at(it.at)) }

    fun messages(id: String): List<ChatMessage> {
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
        val out = mutableListOf("", "$dim> ${agents.firstOrNull { it.id == id }?.lastPrompt ?: "Hello"}$off", "")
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
            out += listOf("$bold⏺$off ${lastReply(id)}", "")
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
        const val REPLY = "This is the demo, so nothing was sent. On a paired computer, your message goes into this chat’s session, as if you typed it there."
    }
}
