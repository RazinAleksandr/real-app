// The agent's text as blocks (ios/RealKit MarkdownBlock, web Markdown.jsx) and the marks inside a line, without any
// drawing: the app styles them.
package realkit

sealed interface MarkdownBlock {
    data class Paragraph(val text: String) : MarkdownBlock
    data class Heading(val text: String, val level: Int) : MarkdownBlock
    data class Item(val marker: String, val text: String, val indent: Int) : MarkdownBlock
    data class Quote(val text: String) : MarkdownBlock
    data class Code(val text: String) : MarkdownBlock
    data class Table(val text: String) : MarkdownBlock

    companion object {
        private val heading = Regex("(#{1,6})\\s+(.+)")
        private val item = Regex("(\\s*)([-*+]|\\d+[.)])\\s+(.+)")

        fun parse(text: String): List<MarkdownBlock> {
            val out = mutableListOf<MarkdownBlock>()
            val para = mutableListOf<String>()
            val table = mutableListOf<String>()
            var code: MutableList<String>? = null
            fun flush() {
                if (para.isNotEmpty()) out += Paragraph(para.joinToString("\n"))
                if (table.isNotEmpty()) out += Table(table.joinToString("\n"))
                para.clear()
                table.clear()
            }
            for (line in text.lines()) {
                val t = line.trim()
                val c = code
                when {
                    t.startsWith("```") -> if (c != null) { out += Code(c.joinToString("\n")); code = null } else { flush(); code = mutableListOf() }
                    c != null -> c += line
                    t.isEmpty() -> flush()
                    t.startsWith("|") -> { if (para.isNotEmpty()) flush(); table += t }
                    heading.matches(t) -> { flush(); heading.matchEntire(t)!!.let { out += Heading(it.groupValues[2], it.groupValues[1].length) } }
                    item.matches(line) -> {
                        flush()
                        val (space, mark, words) = item.matchEntire(line)!!.destructured
                        out += Item(if (mark[0].isDigit()) mark else "•", words, (space.length / 2).coerceAtMost(3))
                    }
                    t.startsWith(">") -> { flush(); out += Quote(t.trimStart('>', ' ')) }
                    else -> para += line
                }
            }
            code?.let { out += Code(it.joinToString("\n")) }
            flush()
            return out
        }
    }
}

/** A piece of a line with its marks. */
data class Inline(val text: String, val bold: Boolean = false, val italic: Boolean = false, val strike: Boolean = false, val code: Boolean = false, val url: String? = null) {
    companion object {
        private val token = Regex(
            """(`+)(.+?)\1(?!`)|\[([^\]\n]+)]\((\S+?)\)|(https?://[^\s<>"'`]*[^\s<>"'`.,;:!?)\]])|(\*\*|__)(?=\S)(.+?)(?<=\S)\6(?!\*)|~~(?=\S)(.+?)(?<=\S)~~|(?<![\w*])\*(?=[^\s*])(.+?)(?<=[^\s*])\*(?![\w*])|(?<!\w)_(?=[^\s_])(.+?)(?<=[^\s_])_(?!\w)|\\([\\`*_\[\]()#+.!~-])""",
            RegexOption.DOT_MATCHES_ALL,
        )

        fun parse(s: String): List<Inline> = mutableListOf<Inline>().also { add(it, s, Inline("")) }

        private fun add(out: MutableList<Inline>, s: String, style: Inline) {
            fun plain(t: String) { if (t.isNotEmpty()) out += style.copy(text = t) }
            var at = 0
            for (m in token.findAll(s)) {
                plain(s.substring(at, m.range.first))
                at = m.range.last + 1
                val g = m.groupValues
                fun has(i: Int) = m.groups[i] != null
                when {
                    has(2) -> out += style.copy(text = g[2].trim(), code = true)
                    has(3) -> if (style.url == null) add(out, g[3], style.copy(url = g[4])) else plain(g[3])
                    has(5) -> out += style.copy(text = g[5], url = style.url ?: g[5])
                    has(7) -> add(out, g[7], style.copy(bold = true))
                    has(8) -> add(out, g[8], style.copy(strike = true))
                    has(9) -> add(out, g[9], style.copy(italic = true))
                    has(10) -> add(out, g[10], style.copy(italic = true))
                    has(11) -> plain(g[11])
                }
            }
            plain(s.substring(at))
        }

        /** One line for a list's row: the marks stay, the line breaks go. */
        fun preview(s: String) = parse(s.trim().replace(Regex("\\s*\\n\\s*"), " "))
    }
}

/** How a reply comes out as it arrives, and the text Select Text offers (ios/RealKit ChatText). */
object ChatText {
    /** Milliseconds to show `count` characters: 40 a second for a few words, never more than half a second. */
    fun revealMs(count: Int) = minOf(500, count * 25)

    /** What of `text` is on screen `elapsed` ms after it arrived: whole words only. */
    fun revealed(text: String, elapsed: Int): String {
        val total = revealMs(text.length)
        if (elapsed >= total) return text
        if (elapsed <= 0) return ""
        val n = text.length * elapsed / total
        if (text[n].isWhitespace()) return text.take(n)
        val space = text.take(n).indexOfLast { it.isWhitespace() }
        return if (space >= 0) text.take(space) else text.take(n)
    }

    fun forSelection(text: String) = text.lines().filter { !it.trim().startsWith("```") }.joinToString("\n").trim()
}
