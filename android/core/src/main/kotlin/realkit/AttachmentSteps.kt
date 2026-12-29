// How attachments go into a chat's input, as the computer's own terminal does it (web pasteAttachments, ios/Real
// ChatAttachments.swift steps).
package realkit

/** A step into the chat's input: a bracketed paste, or typed keys. */
sealed interface InputStep {
    data class Paste(val word: String) : InputStep
    data class Type(val keys: String) : InputStep
}

object AttachmentSteps {
    /** `words`: a photo's or file's path as a shell word; a note's reference first, then its pictures. */
    data class Item(val words: List<String>, val note: Boolean = false)

    /** Each word its own paste; a note's reference with a space after it (it closes Claude Code's "@" file list). Claude
     * Code puts no space after `[Image #1]`, so one is typed before what follows it; Codex adds its own. The second value:
     * the text after them needs no space of its own. */
    fun of(items: List<Item>, codex: Boolean): Pair<List<InputStep>, Boolean> {
        val out = mutableListOf<InputStep>()
        var spaced = true
        for (a in items) a.words.forEachIndexed { k, word ->
            if (a.note && k == 0) {
                out += InputStep.Paste((if (spaced) "" else " ") + word + " ")
                spaced = true
            } else {
                if (!spaced && !codex) out += InputStep.Type(" ")
                out += InputStep.Paste(word)
                spaced = codex
            }
        }
        return out to spaced
    }

    /** The message's own text after the steps. */
    fun text(text: String, spaced: Boolean, codex: Boolean) = if (spaced || codex || text.isEmpty()) text else " $text"
}
