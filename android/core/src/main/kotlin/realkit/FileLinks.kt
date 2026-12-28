// File paths in a chat's messages as links, the rules of web/src/filelinks.js and ios/RealKit FileLinks.swift: what looks
// like a path is a candidate, the computer says which exist (POST /api/agents/:id/paths, with the folders named in the
// same message as `bases`), and only those become links. The phone opens a file read-only and makes no links of folders.
package realkit

import java.net.URLDecoder
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

/** The computer's answer for one text. `space`: inside a Space's folders, so the phone can read it. */
@Serializable
data class FileLink(val text: String, val path: String, val line: Int? = null, val col: Int? = null, val space: Boolean = false, val code: Boolean? = null, val dir: Boolean = false) {
    val name get() = path.trimEnd('/').substringAfterLast('/')
    val isMarkdown get() = name.substringAfterLast('.', "").lowercase() in setOf("md", "markdown", "mdx")
}

object FileLinks {
    /** A candidate: its text and where it is in the string it was found in (end exclusive). */
    data class Found(val text: String, val start: Int, val end: Int)

    /** What a message asks the computer. */
    data class Request(val paths: List<String>, val bases: List<String>)

    // A token: no spaces, quotes, brackets or the like. Trailing punctuation and a dangling ":" are not part of a path.
    private val token = Regex("""[^\s'"`()<>\[\]{},;|]+""")
    // A path in quotes or backticks may have spaces; an apostrophe inside a word (don't) opens nothing.
    private val quoted = Regex("""(?<![\p{L}\p{N}])(['"`])([^'"`\n]{3,512}?)\1""")
    private val ext = Regex("""\.[A-Za-z][\w-]{0,11}$""")
    private val lineEnd = Regex(""":\d+$""")
    private val tail = Regex("""[.:!?]+$""")

    private fun stripLine(t: String) = t.replace(Regex("""(?::\d+){1,2}$"""), "")

    /** Text that may be a path as it is, spaces and all: a "/" or a file extension, no URL. */
    fun pathLike(t: String): Boolean {
        val file = stripLine(t)
        return t.length in 3..512 && "://" !in t && '\n' !in t && file.isNotEmpty() && file != "/" && ('/' in file || ext.containsMatchIn(file))
    }

    /** What looks like a path in a piece of text. Candidates may overlap. */
    fun findPaths(s: String): List<Found> {
        val out = mutableListOf<Found>()
        for (m in token.findAll(s)) {
            var t = m.value
            while (tail.containsMatchIn(t) && !lineEnd.containsMatchIn(t)) t = t.replace(tail, "")
            if (t.startsWith("www.") || t.any { it in "*?$=" } || !pathLike(t)) continue
            out += Found(t, m.range.first, m.range.first + t.length)
        }
        for (m in quoted.findAll(s)) {
            val g = m.groups[2]!!
            val t = g.value.trim()
            if (t.none { it.isWhitespace() } || !pathLike(t)) continue
            val start = g.range.first + g.value.indexOf(t)
            out += Found(t, start, start + t.length)
        }
        return out
    }

    /** The candidates that are links, without overlaps: the longest wins where two overlap. */
    fun pickHits(found: List<Found>, ok: Map<String, FileLink>): List<Found> {
        val out = mutableListOf<Found>()
        for (f in found.filter { ok[it.text]?.dir == false }.sortedWith(compareBy<Found> { it.start }.thenByDescending { it.end })) {
            val last = out.lastOrNull()
            if (last == null || f.start >= last.end) out += f else if (f.end - f.start > last.end - last.start) out[out.size - 1] = f
        }
        return out
    }

    /** A Markdown link's target as a path to check: file:///… (this computer only) or a path; null for another protocol or an anchor. */
    fun hrefPath(href: String): String? {
        if (href.isEmpty() || href.startsWith("#")) return null
        fun decoded(s: String) = runCatching { URLDecoder.decode(s.replace("+", "%2B"), "UTF-8") }.getOrDefault(s).ifEmpty { null }
        if (href.startsWith("file:", ignoreCase = true)) {
            val rest = href.drop(5)
            if (!rest.startsWith("//")) return decoded(rest)
            val host = rest.drop(2).substringBefore('/')
            return if (host.isEmpty() || host == "localhost") decoded(rest.drop(2 + host.length)) else null
        }
        if (Regex("""^(?:[a-zA-Z][a-zA-Z0-9+.-]*:|[/\\]{2})""").containsMatchIn(href)) return null
        return decoded(href.takeWhile { it != '?' && it != '#' })
    }

    /** The folders among found paths: where the bare file names next to them may be. */
    fun namedFolders(found: List<String>) =
        found.filter { '/' in it && !lineEnd.containsMatchIn(it) && (it.endsWith("/") || !ext.containsMatchIn(stripLine(it))) }.distinct().sorted().take(20)

    /** A bare file name's answer depends on the folders named next to it. */
    fun isBare(t: String) = '/' !in stripLine(t)

    /** A whole inline code span (or code block) is a candidate as it is, spaces and all. */
    private fun whole(s: String): List<Found> {
        val t = s.trim()
        if (!pathLike(t)) return emptyList()
        val start = s.indexOf(t)
        return listOf(Found(t, start, start + t.length))
    }

    /** Every candidate in a message's text, as the Chat view shows it, and in its links' targets; the folders named in it. */
    fun request(text: String): Request {
        val found = mutableListOf<String>()
        val hrefs = mutableListOf<String>()
        fun line(s: String) {
            for (i in Inline.parse(s)) {
                val url = i.url
                if (url != null) hrefPath(url)?.let { hrefs += it } else found += (findPaths(i.text) + if (i.code) whole(i.text) else emptyList()).map { it.text }
            }
        }
        for (b in MarkdownBlock.parse(text)) when (b) {
            is MarkdownBlock.Paragraph -> line(b.text)
            is MarkdownBlock.Heading -> line(b.text)
            is MarkdownBlock.Item -> line(b.text)
            is MarkdownBlock.Quote -> line(b.text)
            is MarkdownBlock.Code -> found += (findPaths(b.text) + whole(b.text)).map { it.text }
            is MarkdownBlock.Table -> found += findPaths(b.text).map { it.text }
        }
        return Request((found + hrefs).distinct(), namedFolders(found))
    }

    /** A piece of text cut where its links are: each part with the path the computer knows, or null. */
    fun split(text: String, ok: Map<String, FileLink>, code: Boolean = false): List<Pair<String, FileLink?>> {
        val out = mutableListOf<Pair<String, FileLink?>>()
        var at = 0
        for (f in pickHits(findPaths(text) + if (code) whole(text) else emptyList(), ok)) {
            if (f.start > at) out += text.substring(at, f.start) to null
            out += text.substring(f.start, f.end) to ok[f.text]
            at = f.end
        }
        if (at < text.length || out.isEmpty()) out += text.substring(at) to null
        return out
    }
}

/** text → link per chat, asked in batches (the messages on screen at once). A bare file name's answer depends on the folders
 * named next to it, so it is remembered per set of bases. Used from one thread. */
class FileLinkCache(private val scope: CoroutineScope, private val fetch: suspend (agentId: String, paths: List<String>, bases: List<String>) -> List<FileLink>) {
    private class Wait { val texts = LinkedHashSet<String>(); val done = CompletableDeferred<Unit>() }

    private val known = HashMap<String, FileLink?>()
    private val waiting = HashMap<String, Wait>()

    private fun key(agentId: String, bases: String, text: String) = "$agentId\n${if (FileLinks.isBare(text)) bases else ""}\n$text"

    /** The links among `paths`; none when the computer cannot be asked now (asked again next time). */
    suspend fun links(agentId: String, asked: FileLinks.Request): Map<String, FileLink> {
        val bases = asked.bases.joinToString("\n")
        val need = asked.paths.filter { key(agentId, bases, it) !in known }
        if (need.isNotEmpty()) {
            val slot = "$agentId\n$bases"
            val wait = waiting.getOrPut(slot) {
                Wait().also { w ->
                    scope.launch {
                        delay(30)
                        waiting.remove(slot)
                        runCatching {
                            val texts = w.texts.toList()
                            val links = texts.chunked(200).flatMap { fetch(agentId, it, asked.bases) }
                            if (known.size > 5000) known.clear()
                            for (t in texts) known[key(agentId, bases, t)] = null
                            for (l in links) known[key(agentId, bases, l.text)] = l
                        }
                        w.done.complete(Unit)
                    }
                }
            }
            wait.texts += need
            wait.done.await()
        }
        return asked.paths.mapNotNull { p -> known[key(agentId, bases, p)]?.let { p to it } }.toMap()
    }
}
