// A chat's transcript as the screen shows it (ios/Real ChatModel, web Chat.jsx): pages from the computer merged by
// message id, tool steps gathered into one row, questions with whether they were answered.
package realkit

data class Transcript(
    val messages: List<ChatMessage> = emptyList(),
    val hasMore: Boolean = false,
    val loaded: Boolean = false,
    val cursor: String? = null,
    /** attach · resume · vscode, or null: read-only (see `reason`). */
    val sendVia: String? = null,
    val reason: String? = null,
    val live: String? = null,
) {
    sealed interface Item {
        val id: String
        data class Message(val m: ChatMessage) : Item { override val id get() = m.id }
        data class Steps(val list: List<ChatMessage>) : Item { override val id get() = "steps:" + list[0].id }
        data class Question(val m: ChatMessage, val answered: Boolean) : Item { override val id get() = m.id }
    }

    val canSend get() = loaded && sendVia != null && sendVia != "none"
    /** Raw keys reach only a live session (background, or a VS Code terminal). */
    val keysAllowed get() = sendVia == "attach" || sendVia == "vscode"

    fun with(page: MessagesPage): Transcript {
        val first = !loaded || page.reset == true
        val merged = if (first) page.messages else {
            val at = LinkedHashMap<String, ChatMessage>()
            messages.forEach { at[it.id] = it }
            page.messages.forEach { at[it.id] = it }
            at.values.toList()
        }
        return copy(
            messages = merged, hasMore = if (first) page.hasMore == true else hasMore, loaded = true, cursor = page.cursor ?: cursor,
            sendVia = page.sendVia, reason = page.reason, live = page.live?.detail,
        )
    }

    fun withOlder(page: MessagesPage): Transcript {
        val known = messages.mapTo(HashSet()) { it.id }
        return copy(messages = page.messages.filter { it.id !in known } + messages, hasMore = page.hasMore == true)
    }

    val items: List<Item> by lazy {
        val lastUser = messages.indexOfLast { it.role == "user" }
        val out = mutableListOf<Item>()
        val run = mutableListOf<ChatMessage>()
        fun flush() {
            if (run.isNotEmpty()) out += Item.Steps(run.toList())
            run.clear()
        }
        messages.forEachIndexed { i, m ->
            when (m.role) {
                "tool" -> run += m
                "question" -> { flush(); out += Item.Question(m, m.question?.answer != null || i < lastUser) }
                else -> { flush(); if (!m.text.isNullOrEmpty()) out += Item.Message(m) }
            }
        }
        flush()
        out
    }
}
