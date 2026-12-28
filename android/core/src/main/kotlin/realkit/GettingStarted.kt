// The rules of what the app shows by itself: the tour and its "Get started" list after the first pairing
// (ios/Real/Tour.swift), and the window of one large new feature (ios/Real/Intros.swift, web/src/intro.js).
package realkit

import kotlinx.serialization.Serializable

enum class TourStep { PAIR, CHAT, MAP }

/** What the tour remembers on this phone. */
@Serializable
data class TourRecord(val mode: Mode, val done: Set<TourStep> = emptySet(), val collapsed: Boolean = false) {
    /** TOUR: the spotlight · LIST: the checklist · CLOSED: × on the list · DONE: every step · OFF: never shown (a phone
     * paired before the tour came) · NEW: waiting for the first pairing. */
    enum class Mode { NEW, TOUR, LIST, CLOSED, DONE, OFF }

    /** The first step not done yet. */
    val next get() = TourStep.entries.firstOrNull { it !in done }
    val shows get() = mode == Mode.TOUR || mode == Mode.LIST

    /** A step was done for real: in the tour, from the list or on one's own. */
    fun mark(step: TourStep) = copy(done = done + step).let { if (it.next == null && shows) it.copy(mode = Mode.DONE) else it }

    /** The first pairing, or the demo, starts the tour once. */
    fun paired() = mark(TourStep.PAIR).let { if (it.mode == Mode.NEW) it.copy(mode = if (it.next == null) Mode.DONE else Mode.TOUR) else it }

    /** Cut short (a tap outside, Skip): the list takes over. */
    fun leave() = copy(mode = if (next == null) Mode.DONE else Mode.LIST, collapsed = false)

    /** Take the Tour: again, from the first step after pairing. */
    fun take() = copy(mode = Mode.TOUR, done = setOf(TourStep.PAIR))
    fun showMe() = copy(mode = Mode.TOUR)
    fun showList() = copy(mode = Mode.LIST, collapsed = false)
    fun close() = copy(mode = Mode.CLOSED)

    companion object {
        fun first(paired: Boolean) = if (paired) TourRecord(Mode.OFF, setOf(TourStep.PAIR)) else TourRecord(Mode.NEW)
    }
}

/** One large new feature: an entry of web/src/intros.json. */
@Serializable
data class Intro(val id: String, val version: String, val title: String, val text: String, val button: String, val action: String, val needs: String? = null) {
    companion object {
        /** The one to show: only the newest this app has, and only once. */
        fun next(all: List<Intro>, has: Set<String>, seen: Set<String>) =
            all.filter { it.needs == null || it.needs in has }.maxWithOrNull(compareBy(::order))?.takeIf { it.id !in seen }

        /** "0.14.0" after "0.9.2". */
        private fun order(i: Intro) = i.version.split('.').fold(0L) { n, part -> n * 10_000 + (part.toLongOrNull() ?: 0) }
    }
}

/** Send Feedback…: a letter to the author, opened in the person's own mail app, where they read, change and send it. The
 * app itself sends and collects nothing (ios/RealKit FeedbackMail.swift). */
object FeedbackMail {
    /** The author's public address, as on the website's Support page (site/build.mjs). */
    private const val ADDRESS = "razin.x.aleks@gmail.com" // privacy-check: allow

    /** The subject, and under an empty place for the words the app's version and Android. */
    fun url(version: String, system: String): String {
        // a mail app reads "+" and "&" its own way: everything but plain letters and digits is encoded
        fun encoded(s: String) = s.encodeToByteArray().joinToString("") { b ->
            val c = b.toInt().toChar()
            if (c in 'a'..'z' || c in 'A'..'Z' || c in '0'..'9') "$c" else "%%%02X".format(b.toInt() and 0xFF)
        }
        return "mailto:$ADDRESS?subject=${encoded("Feedback on Real for Android")}&body=${encoded("\r\n\r\n\r\nReal for Android $version, Android $system")}"
    }
}

/** What the list of computers says under a name; `seen`: how long ago it last answered ("5m"). */
fun RelayStatus?.words(problem: String?, seen: String?): String = when {
    problem != null -> problem
    this == null -> "Not connected"
    state == RelayStatus.State.READY -> "Online"
    state == RelayStatus.State.WAITING -> if (seen == null) "Offline" else "Offline · last seen ${if (seen == "now") "just now" else "$seen ago"}"
    state == RelayStatus.State.CONNECTING && retries >= 3 -> "No connection"
    state == RelayStatus.State.FAILED -> "Can’t connect"
    else -> "Connecting…"
}
