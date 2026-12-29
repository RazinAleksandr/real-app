// What the app needs to know about a terminal's output beside its picture: whether the program asked for the mouse (a
// swipe then goes to it as the wheel), and whether a stopped session is still waking (typed text would be lost).
package realkit

class TerminalStream {
    private var tail = ""
    private val mouse = mutableSetOf<Int>()

    /** The program listens to the mouse. */
    val mouseOn get() = mouse.isNotEmpty()

    /** It asked for the SGR form (`ESC [ < … M`); without it the old one, for cells up to 223. */
    var sgr = false
        private set

    fun reset() {
        tail = ""
        mouse.clear()
        sgr = false
    }

    fun feed(text: String) {
        // a sequence cut between two messages is finished by the next one
        val open = tail.takeLast(24).let { t -> t.lastIndexOf('\u001B').let { if (it < 0) "" else t.substring(it) } }
        val cut = open.takeIf { PARTIAL.matches(it) }.orEmpty()
        for (m in MODE.findAll(cut + text)) {
            val on = m.groupValues[2] == "h"
            for (n in m.groupValues[1].split(';').mapNotNull { it.toIntOrNull() }) when (n) {
                9, 1000, 1002, 1003 -> if (on) mouse += n else mouse -= n
                1006 -> sgr = on
            }
        }
        if ("\u001Bc" in text) { mouse.clear(); sgr = false }
        tail = (tail + text).takeLast(4000)
    }

    /** While a stopped session wakes, `claude attach` shows a preview with a prompt of its own. */
    val waking: Boolean get() {
        val i = listOf("Waking session", "Session is starting").maxOf { tail.lastIndexOf(it) }
        return i >= 0 && '\u276F' !in tail.substring(i)
    }

    /** One wheel tick (button 64 up, 65 down) or a click (0) at a cell, counted from 1. */
    fun mouse(button: Int, col: Int, row: Int, release: Boolean = false): String =
        if (sgr) "\u001B[<$button;$col;$row${if (release) 'm' else 'M'}"
        else "\u001B[M" + (32 + if (release) 3 else button).toChar() + (32 + col.coerceAtMost(223)).toChar() + (32 + row.coerceAtMost(223)).toChar()

    companion object {
        /** Marks that Android draws as emoji or not at all, as plain ones of the same width and as many bytes
         * (web/src/android-glyphs.js): ⏺ ✳ ⏵ ⏴ ⏸ ⏹ → ● ✱ ▶ ◀ ‖ ■. */
        private val GLYPHS = "⏺●✳✱⏵▶⏴◀⏸‖⏹■".chunked(2).associate { it[0].toString().toByteArray().toList() to it[1].toString().toByteArray() }

        fun plainGlyphs(b: ByteArray) {
            for (i in 0..b.size - 3) if (b[i] == 0xE2.toByte()) GLYPHS[listOf(b[i], b[i + 1], b[i + 2])]?.copyInto(b, i)
        }

        private val MODE = Regex("\u001B\\[\\?([\\d;]+)([hl])")
        private val PARTIAL = Regex("\u001B(?:\\[(?:\\?[\\d;]*)?)?")
    }
}
