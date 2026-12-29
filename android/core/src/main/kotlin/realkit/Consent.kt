// Which messages of a session carry something of yours to an AI, or have the computer send it to one (ios/RealKit
// Consent.swift, web/src/consent.js: keep the three the same). The calls that don't are listed; anything else needs
// permission, so a call added later does too until it is listed here. `RelayClient` holds those back until it is given.
package realkit

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull

object AISharing {
    /** Goes up when what is sent, or the services it goes to, change: the app asks again. */
    const val VERSION = 1

    fun needsConsent(msg: WireMessage): Boolean = when (msg.t) {
        "auth", "pair", "wso", "wsc" -> false
        "wsm" -> msg.b64 != null || !isPassive(msg.d.orEmpty())
        "req" -> needsConsent(msg.m.orEmpty(), msg.p.orEmpty(), msg.b)
        else -> true
    }

    fun needsConsent(method: String, path: String, body: String? = null): Boolean {
        // reading and deleting carry nothing of yours
        if (method == "GET" || (method == "DELETE" && body == null)) return false
        val parts = path.substringBefore('?').split('/').filter { it.isNotEmpty() }
        if (parts.size < 2 || parts[0] != "api") return true
        val json = body?.let { runCatching { RealJson.parseToJsonElement(it) as? JsonObject }.getOrNull() } ?: JsonObject(emptyMap())
        fun text(key: String) = (json[key] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
        fun has(key: String) = !text(key).isNullOrEmpty()
        fun only(vararg keys: String) = json.isNotEmpty() && keys.toSet().containsAll(json.keys)
        val last = parts.last()
        return when ("$method ${parts.size} ${parts[1]}") {
            // this phone's notifications
            "POST 3 push" -> last !in setOf("apns", "subscribe", "unsubscribe", "test")
            "POST 2 trust" -> false
            // a chat with nothing written yet (its name goes along in the lists Real gives an AI)
            "POST 2 agents" -> has("prompt") || has("name")
            // the search, which the computer does itself
            "POST 3 agents" -> last != "search"
            // a chat opened, started again, its files looked up
            "POST 4 agents" -> if (last == "branch") has("name") else last !in setOf("seen", "resume", "paths")
            "PATCH 3 agents" -> !only("pinned", "archived")
            // a Space closed to other Spaces or opened; its new name goes along in the lists Real gives an AI
            "PATCH 3 spaces" -> !only("closed")
            // a note's reminder and place; where it went; its file on the computer
            "PATCH 3 notes" -> !only("remindAt", "spaceId", "projectId", "within")
            "POST 4 notes" -> if (last == "for-chat") has("text") else last !in setOf("work", "suggested-files")
            // Proactive: Off, quiet hours, a kind wanted again; answers that send nothing
            "PUT 3 proactive" -> if (last == "level") text("level") != "off" else last != "quiet"
            "POST 3 proactive" -> last != "unmute"
            "POST 5 proactive" -> when (last) {
                "yes" -> (json["edit"] as? JsonPrimitive)?.booleanOrNull != true && !has("started")
                "no", "feedback" -> json["comment"] != null
                "later", "seen" -> false
                else -> true
            }
            else -> true
        }
    }

    /** What a terminal sends without anyone typing: its new size, a swipe as the mouse wheel, and its own answers to
     * the program's questions (its kind, colours, where the cursor is). Keys, pastes and taps are not. */
    fun isPassive(text: String) = passive.matches(text)

    private val passive = run {
        val end = """(?:\x07|\x1B\\)"""
        val parts = listOf(
            """\x1B\[<6[45];\d+;\d+[Mm]""", """\x1B\[9[67];\d+;\d+M""", """\x1B\[M[`a][\s\S]{2}""", // the wheel: SGR, urxvt, X10
            """\x1B\[[?>]?[\d;]*[cnt]""", """\x1B\[\??\d+;\d+(?:;\d+)?R""", """\x1B\[\??[\d;]*\${'$'}y""", """\x1B\[0\*\{""",
            """\x1B\](?:4;\d+|1\d);rgb:[0-9A-Fa-f/]+$end""", """\x1B\][Ll]$end""",
            """\x1BP[01]\${'$'}r[\d;:?<>= "'${'$'}|A-Za-z]{0,40}\x1B\\""", """\x1BP\d+!~[0-9A-Fa-f]*\x1B\\""",
        )
        val resize = """\{"type":"resize","cols":\d+,"rows":\d+\}"""
        Regex("(?:$resize|(?:${parts.joinToString("|")})+)")
    }
}
