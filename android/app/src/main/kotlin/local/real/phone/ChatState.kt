// One chat's transcript and what is on its way to it (ios/Real/ChatModel.swift): the newest page first, then what is new
// every 1.5 s while it is on screen (0.7 s while the chat works, 8 s behind the terminal).
package local.real.phone

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.util.UUID
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import realkit.ApiException
import realkit.AttachmentSteps
import realkit.ChatMessage
import realkit.InputStep
import realkit.Transcript

class ChatState(private val model: AppModel, val agentId: String) {
    class Pending(val text: String, val at: Long = System.currentTimeMillis()) { val id: String = UUID.randomUUID().toString() }

    var log by mutableStateOf(Transcript()); private set
    val pending = mutableStateListOf<Pending>()
    /** The option taken in a question, by the question's id. */
    val chosen = mutableStateMapOf<String, Int>()
    /** The agent's newest message, when it arrived alone while the chat was on screen: it comes out once. */
    var fresh by mutableStateOf<String?>(null)
    var error by mutableStateOf<String?>(null)
    /** The last send was refused: the agent has not trusted the chat's folder. */
    var untrusted: ApiException? = null
    var fast = false
    var watching = true
    private var loadingOlder = false

    suspend fun run() {
        model.demo?.let { log = Transcript(it.messages(agentId), loaded = true, sendVia = "attach"); return }
        while (true) {
            if (model.readyFor(agentId)) poll()
            // 8 s while hidden, but back to 1.5 s the moment the transcript shows again
            var waited = 0L
            while (waited < if (!log.loaded) 400 else if (!watching) 8_000 else if (fast) 700 else 1_500) { delay(250); waited += 250 }
        }
    }

    private suspend fun poll() {
        val api = model.api(agentId) ?: return
        try {
            val was = log
            val page = api.messages(agentId, after = was.cursor.takeIf { was.loaded })
            log = was.with(page)
            if (was.loaded && page.reset != true) {
                val known = was.messages.mapTo(HashSet()) { it.id }
                val arrived = page.messages.filter { it.id !in known }
                // anything new: what was still coming out shows whole, as the newest one takes over
                if (arrived.isNotEmpty()) fresh = arrived.singleOrNull { it.role == "assistant" && !it.text.isNullOrEmpty() }?.id?.takeIf { watching && it == arrived.last().id }
            }
            val mine = log.messages.takeLast(12).filter { it.role == "user" }.mapNotNull { it.text?.trim() }
            val now = System.currentTimeMillis()
            pending.removeAll { now - it.at > 20_000 || it.text.trim() in mine }
            if (!was.loaded) error = null
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (!log.loaded) error = AppModel.describe(e)
        }
    }

    suspend fun loadOlder() {
        val first = log.messages.firstOrNull() ?: return
        if (loadingOlder || !log.hasMore) return
        loadingOlder = true
        runCatching { model.api(agentId)?.messages(agentId, before = first.id) }.getOrNull()?.let { log = log.withOlder(it) }
        loadingOlder = false
    }

    /** True: it went. `trusted`: sent again after Trust and Start, so a second refusal shows as an error. */
    suspend fun send(text: String, files: List<ChatAttachment> = emptyList(), codex: Boolean = false, trusted: Boolean = false): Boolean {
        val t = text.trim()
        val shown = ChatAttachment.label(t, files)
        if (shown.isEmpty()) return false
        if (model.demo != null) { demo(shown); return true }
        val p = Pending(shown)
        pending += p
        error = null
        try {
            val api = model.api(agentId) ?: error("Your computer is not reachable. Try again.")
            val (steps, spaced) = AttachmentSteps.of(files.map { it.item }, codex)
            for (s in steps) when (s) {
                is InputStep.Paste -> api.send(agentId, if (codex) s.word else "\u001B[200~${s.word}\u001B[201~", submit = false)
                is InputStep.Type -> api.send(agentId, s.keys, submit = false)
            }
            api.send(agentId, AttachmentSteps.text(t, spaced, codex))
            return true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            pending -= p
            if (e is ApiException && e.isUntrusted && !trusted) untrusted = e else error = AppModel.describe(e)
            return false
        }
    }

    /** As a paired computer would: the chat works a moment, then the reply arrives and comes out. */
    private fun demo(text: String) {
        fun add(role: String, words: String) = ChatMessage(UUID.randomUUID().toString(), role, System.currentTimeMillis().toDouble(), words).also { log = log.copy(messages = log.messages + it) }
        add("user", text)
        log = log.copy(live = "Thinking")
        model.scope.launch {
            delay(1_200)
            log = log.copy(live = "Reading the chat’s folder")
            delay(1_200)
            fresh = add("assistant", Demo.REPLY).id
            log = log.copy(live = null)
        }
    }

    /** An option of a question: "↓ × n, Enter", as the agent's own menu expects. */
    suspend fun pick(question: String, option: Int) {
        if (question in chosen) return
        chosen[question] = option
        if (model.demo != null) return
        if (!key("\u001B[B".repeat(option) + "\r")) chosen -= question
    }

    suspend fun key(sequence: String): Boolean = try {
        (model.api(agentId) ?: error("Your computer is not reachable. Try again.")).send(agentId, sequence, submit = false)
        true
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        error = AppModel.describe(e)
        false
    }
}
