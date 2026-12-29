// Typed calls over a relay session, as ios/RealKit RealAPI. `suffix`: the machine's part of the ids the phone lists,
// taken off the ids sent to it and put on the chats and Spaces it answers.
package realkit

import java.net.URLEncoder
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.decodeFromJsonElement

/** A refusal as the computer answers it: `{ error, message, … }`; a body that is not JSON keeps only the status. */
class ApiException(
    val status: Int, val code: String?, private val said: String?, val spaceId: String? = null, val path: String? = null, val agent: String? = null,
) : Exception(said ?: code ?: "The computer answered $status") {
    /** The agent has to trust the chat's folder first (`path`): ask, trust it, and try again. */
    val isUntrusted get() = status == 409 && code == "untrusted"

    @Serializable
    private data class Body(val error: String? = null, val message: String? = null, val spaceId: String? = null, val path: String? = null, val agent: String? = null)

    companion object {
        fun decode(status: Int, body: ByteArray): ApiException {
            val e = runCatching { RealJson.decodeFromString<Body>(body.decodeToString()) }.getOrNull()
            return ApiException(status, e?.error, e?.message, e?.spaceId, e?.path, e?.agent)
        }
    }
}

/** A JSON body from plain values. */
fun json(vararg fields: Pair<String, Any?>): JsonObject = JsonObject(fields.associate { (k, v) -> k to element(v) })

private fun element(v: Any?): JsonElement = when (v) {
    null -> JsonNull
    is JsonElement -> v
    is Boolean -> JsonPrimitive(v)
    is Number -> JsonPrimitive(v)
    is Iterable<*> -> JsonArray(v.map(::element))
    is Map<*, *> -> JsonObject(v.entries.associate { (k, x) -> k.toString() to element(x) })
    else -> JsonPrimitive(v.toString())
}

fun escape(s: String): String = URLEncoder.encode(s, "UTF-8").replace("+", "%20").replace("*", "%2A").replace("%7E", "~")

class RealApi(val relay: RelayClient, val suffix: String? = null) {
    internal fun local(id: String) = MachineId.strip(id, suffix)
    private fun agent(id: String) = "/api/agents/${escape(local(id))}"

    suspend fun call(method: String, path: String, body: JsonObject? = null): ByteArray = raw(method, path, body?.toString()?.toByteArray(), "application/json")

    /** A body that is a file. */
    suspend fun raw(method: String, path: String, body: ByteArray?, mime: String): ByteArray {
        val r = relay.request(method, path, body, mime)
        if (r.status !in 200..299) throw ApiException.decode(r.status, r.body)
        return r.body
    }

    private suspend inline fun <reified T> get(path: String): T = RealJson.decodeFromString(call("GET", path).decodeToString())
    private suspend inline fun <reified T> post(path: String, body: JsonObject): T = RealJson.decodeFromString(call("POST", path, body).decodeToString())

    @Serializable
    data class Health(val ok: Boolean = false, val version: String? = null, val features: Map<String, JsonElement>? = null)

    suspend fun health(): Health = get("/api/health")

    /** One chat this app cannot read never hides the others. */
    suspend fun agents(): List<Agent> = decodeAgents(RealJson.parseToJsonElement(call("GET", "/api/agents").decodeToString())).map { it.onMachine(suffix) }
    /** Who gave work to whom, with this computer’s own ids; null from one that does not know the times. */
    suspend fun teamLinks(): List<TeamLink>? = TeamLinks.decode(call("GET", "/api/graph").decodeToString())
    suspend fun spaces(): List<Space> = get<List<Space>>("/api/spaces").map { it.onMachine(suffix) }

    suspend fun messages(agentId: String, after: String? = null, before: String? = null, limit: Int = 60): MessagesPage {
        val q = listOfNotNull("limit=$limit", after?.let { "after=" + escape(it) }, before?.let { "before=" + escape(it) })
        return get("${agent(agentId)}/messages?${q.joinToString("&")}")
    }

    /** Types into the chat; `submit` adds Enter. */
    suspend fun send(agentId: String, text: String, submit: Boolean = true) { call("POST", "${agent(agentId)}/send", json("text" to text, "submit" to submit)) }

    /** Pin, archive, rename. */
    suspend fun patch(agentId: String, body: JsonObject) { call("PATCH", agent(agentId), body) }

    /** Starts a chat that is not running, as its terminal does when it opens. */
    suspend fun resume(agentId: String) { call("POST", "${agent(agentId)}/resume", json()) }

    suspend fun seen(agentId: String) { call("POST", "${agent(agentId)}/seen", json()) }

    @Serializable private data class Ok(val ok: Boolean? = null)

    /** Trusts a folder for an agent: the answer to a 409 `untrusted`. */
    suspend fun trust(path: String, agentKind: String, account: String? = null) {
        val body = if (account == null) json("path" to path, "agentKind" to agentKind) else json("path" to path, "agentKind" to agentKind, "account" to account)
        if (post<Ok>("/api/trust", body).ok == false) {
            val name = AgentKind.name(agentKind)
            throw ApiException(200, "not_trusted", "$name still doesn’t trust $path. Open it once in a terminal there and answer its question.")
        }
    }

    /** A chat the search found: the words that matched in its name, and the passage that matched ([start, end) in UTF-16 units). */
    @Serializable
    data class Hit(val agent: Agent, val nameRanges: List<List<Int>>? = null, val snippet: Passage? = null) {
        @Serializable data class Passage(val text: String, val ranges: List<List<Int>> = emptyList(), val role: String = "assistant")
    }

    @Serializable private data class Results(val results: List<Hit> = emptyList())

    /** Names and conversations of every chat on the computer, older ones too, best first; the last word may be the start of one. */
    suspend fun search(q: String): List<Hit> =
        post<Results>("/api/agents/search", json("q" to q, "includeOther" to true, "prefix" to true)).results.map { it.copy(agent = it.agent.onMachine(suffix)) }

    @Serializable private data class Accounts(val accounts: List<Account> = emptyList())
    @Serializable private data class NewSpaceOut(val space: Space)
    @Serializable private data class NewProjectOut(val project: Project)
    @Serializable private data class Links(val links: List<FileLink> = emptyList())

    /** The computer's accounts of every agent: a new chat can start on another one than its Space's. */
    suspend fun accounts(): List<Account> = get<Accounts>("/api/accounts").accounts
    /** What new chats may do without asking on a Space's computer. */
    suspend fun permissions(spaceId: String): ChatPermissions = get("/api/permissions?space=${escape(local(spaceId))}")

    suspend fun createSpace(title: String, root: String): Space = post<NewSpaceOut>("/api/spaces", json("title" to title, "root" to root)).space.onMachine(suffix)
    /** Closes the Space to other Spaces or opens it: the Space as it is now. */
    suspend fun setSpaceClosed(spaceId: String, closed: Boolean): Space =
        RealJson.decodeFromString<NewSpaceOut>(call("PATCH", "/api/spaces/${escape(local(spaceId))}", json("closed" to closed)).decodeToString()).space.onMachine(suffix)
    suspend fun createProject(spaceId: String, name: String): Project = post<NewProjectOut>("/api/spaces/${escape(local(spaceId))}/projects", json("name" to name)).project

    /** A new chat: its Space and folder (`RunFolder.body`), the agent, its first message and a name (both optional). */
    suspend fun createAgent(spaceId: String, fields: Map<String, String>): Agent =
        post<Agent>("/api/agents", json(*(fields + ("spaceId" to local(spaceId))).toList().toTypedArray())).onMachine(suffix)

    @Serializable private data class PushInfo(val publicKey: String)

    /** The key this computer signs its notifications with: the push service takes them from it alone. */
    suspend fun pushKey(): String = get<PushInfo>("/api/push").publicKey

    /** Notifications to this phone at `endpoint`, sealed for its keys. */
    suspend fun subscribePush(endpoint: String, keys: WebPush.Keys, label: String) {
        call("POST", "/api/push/subscribe", json("subscription" to json("endpoint" to endpoint, "keys" to json("p256dh" to keys.p256dh, "auth" to keys.auth)), "label" to label))
    }

    /** What came of a message sent to a phone: `removed` when its push service no longer knows the address. */
    @Serializable data class Sent(val sent: Int = 0, val failed: Int = 0, val removed: Int = 0)

    /** The computer sends a test message to that address. */
    suspend fun testPush(endpoint: String): Sent = post("/api/push/test", json("endpoint" to endpoint))

    suspend fun unsubscribePush(endpoint: String) { call("POST", "/api/push/unsubscribe", json("endpoint" to endpoint)) }

    /** A new chat with this one's conversation so far; this one goes on. */
    suspend fun branch(agentId: String, name: String): Agent =
        post<Agent>("${agent(agentId)}/branch", if (name.isEmpty()) json() else json("name" to name)).onMachine(suffix)

    /** Which of the texts found in a chat's messages are files or folders on the computer. */
    suspend fun filePaths(agentId: String, paths: List<String>, bases: List<String>): List<FileLink> =
        post<Links>("${agent(agentId)}/paths", json("paths" to paths, "bases" to bases)).links

    /** A file from a chat's link, read-only, inside a Space's folders only: its type and bytes. */
    suspend fun file(path: String): Pair<String, ByteArray> {
        val r = relay.request("GET", "/api/files?path=${escape(path)}")
        if (r.status !in 200..299) throw ApiException.decode(r.status, r.body)
        return r.contentType to r.body
    }

    @Serializable private data class Commands(val commands: List<SlashCommand> = emptyList())

    suspend fun commands(agentId: String): List<SlashCommand> = get<Commands>("${agent(agentId)}/commands").commands

    @Serializable private data class Saved(val path: String)

    /** A file for a chat: the computer keeps it for a week and answers its path there. */
    suspend fun upload(name: String, data: ByteArray, mime: String): String {
        return RealJson.decodeFromString<Saved>(raw("POST", "/api/uploads?name=${escape(name)}", data, mime).decodeToString()).path
    }

    /** The chat's terminal: its screen comes as bytes, keys go as text, `{"type":"resize",…}` fits it. */
    fun terminal(agentId: String, cols: Int, rows: Int) = relay.socket("/ws/term?agent=${escape(local(agentId))}&cols=$cols&rows=$rows")

    companion object {
        fun decodeAgents(list: JsonElement?): List<Agent> =
            (list as? JsonArray).orEmpty().mapNotNull { runCatching { RealJson.decodeFromJsonElement<Agent>(it) }.getOrNull() }
    }
}
