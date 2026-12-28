// What a chat's message carries beside its words, as web/src/attachments.js and ios/RealKit MessageAttachments.swift:
// AJournal notes by their files, pictures and files by their paths; shown as chips in the messages sent.
package realkit

object MessageAttachments {
    private val plainPath = Regex("[\\w@%+=:,./-]+")
    private val notePath = Regex("[\\w@%+=:,./~-]+")
    private val imageExt = Regex("\\.(png|jpe?g|gif|webp|heic|heif|avif|bmp|tiff?)$", RegexOption.IGNORE_CASE)
    private val noteRef = Regex("""@?(?:~|/)[^\s'"`]*/journal/([A-Za-z0-9-]{1,40})/(note|excerpts/([0-9a-f]{6,16}))\.md""")

    /** A path as a terminal takes it: as it is when it has no spaces or quotes, else in single quotes. */
    fun quoted(path: String) = if (plainPath.matches(path)) path else "'" + path.replace("'", "'\\''") + "'"

    /** How a note's file is named in a message: `@~/…/note.md` in Claude Code, which reads the file into the message as it is
     * sent; the path (`typed`) in an agent that reads it itself, as Codex. A path with spaces goes in whole, in quotes. */
    fun noteWord(chatPath: String, path: String, typed: Boolean): String {
        val plain = chatPath.takeIf { notePath.matches(it) }
        return if (typed) plain ?: quoted(path) else plain?.let { "@$it" } ?: "@\"$path\""
    }

    fun isImagePath(p: String) = imageExt.containsMatchIn(p)

    sealed interface Chip {
        data class Note(val id: String, val excerpt: Boolean, val images: Int = 0) : Chip
        data class Image(val name: String) : Chip
        data class File(val name: String) : Chip
    }

    sealed interface Part {
        data class Text(val text: String) : Part
        data class Note(val id: String, val excerpt: Boolean) : Part
    }

    /** A message as sent: the attachments at its start as chips, and the rest, where a note's reference is a part too. */
    fun split(text: String): Pair<List<Chip>, List<Part>> {
        val chips = mutableListOf<Chip>()
        var rest = text
        while (true) {
            rest = rest.trimStart()
            val word = firstWord(rest) ?: break
            val bare = if (word.length > 1 && word[0] in "'\"") word.drop(1).dropLast(1) else word
            val note = noteRef.matchEntire(word)
            val last = chips.lastOrNull()
            when {
                note != null -> chips += Chip.Note(note.groupValues[1], note.groups[3] != null)
                last is Chip.Note && "/journal/${last.id}/" in bare && !bare.endsWith(".md") -> chips[chips.size - 1] = last.copy(images = last.images + 1)
                Regex("\\[Image #\\d+]").matches(word) -> chips += Chip.Image(word.drop(1).dropLast(1))
                bare[0] in "/~" && (isImagePath(bare) || "/uploads/" in bare) ->
                    chips += bare.substringAfterLast('/').let { if (isImagePath(bare)) Chip.Image(it) else Chip.File(it) }
                else -> break
            }
            rest = rest.drop(word.length)
        }
        val s = rest.trim()
        val parts = mutableListOf<Part>()
        var at = 0
        for (m in noteRef.findAll(s)) {
            if (m.range.first > at) parts += Part.Text(s.substring(at, m.range.first))
            parts += Part.Note(m.groupValues[1], m.groups[3] != null)
            at = m.range.last + 1
        }
        if (at < s.length) parts += Part.Text(s.substring(at))
        return chips to parts
    }

    private fun firstWord(s: String): String? {
        val c = s.firstOrNull() ?: return null
        if (c in "'\"") s.indexOf(c, 1).let { if (it > 1) return s.take(it + 1) }
        if (s.startsWith("[Image #")) s.indexOf(']').let { if (it > 0) return s.take(it + 1) }
        return s.takeWhile { !it.isWhitespace() }
    }
}

/** "/" in the composer (ios/Real SlashList.swift). */
object Slash {
    /** Names that start with the query, then names that have it, then, from three letters on, descriptions. */
    fun matches(all: List<SlashCommand>, query: String): List<SlashCommand> {
        val q = query.lowercase()
        if (q.isEmpty()) return all
        val out = LinkedHashSet<SlashCommand>()
        out += all.filter { c -> c.name.lowercase().let { it.startsWith(q) || ":$q" in it } }
        out += all.filter { q in it.name.lowercase() }
        if (q.length >= 3) out += all.filter { it.description?.lowercase()?.contains(q) == true }
        return out.toList()
    }

    /** Nothing typed yet: Skills, Commands, Built-in under their names; typed: one list, best match first. */
    fun sections(all: List<SlashCommand>, query: String): List<Pair<String?, List<SlashCommand>>> {
        val list = matches(all, query)
        if (query.isNotEmpty()) return if (list.isEmpty()) emptyList() else listOf(null to list)
        return listOf(
            "Skills" to list.filter { it.kind == "skill" },
            "Commands" to list.filter { it.kind != "skill" && it.kind != "builtin" },
            "Built-in" to list.filter { it.kind == "builtin" },
        ).filter { it.second.isNotEmpty() }
    }

    /** "/Compact now" → "/compact now" when the keyboard capitalized a known command. */
    fun canonical(text: String, commands: List<SlashCommand>?): String {
        if (!text.startsWith("/") || commands == null) return text
        val word = text.drop(1).takeWhile { !it.isWhitespace() }
        val c = commands.firstOrNull { it.name.equals(word, ignoreCase = true) } ?: return text
        return "/" + c.name + text.drop(1 + word.length)
    }
}
