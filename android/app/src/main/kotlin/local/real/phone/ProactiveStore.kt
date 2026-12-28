// The proactive layer's state on the phone: one picture from every paired computer that has it, the answers on their way
// and what became of them (ios/Real/ProactiveStore.swift). The computer decides and remembers; nothing is answered here
// while it is away, so an answer is either on the computer or the card says it is not.
package local.real.phone

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import realkit.ApiException
import realkit.MachineId
import realkit.Moment
import realkit.MomentAnswer
import realkit.MomentPlan
import realkit.Proactive
import realkit.ProactiveCalls
import realkit.ProactiveLevel
import realkit.Times

class ProactiveStore(private val model: AppModel) {
    /** null: no computer has a proactive layer (an older Real, or turned off there), or none answered yet: no orb. */
    var picture by mutableStateOf<Proactive?>(null); private set
    /** The orb's sheet. */
    var showing by mutableStateOf(false)
    /** Answers on their way, by moment. */
    val busy = mutableStateMapOf<String, Boolean>()
    /** Why an answer did not go through, on its card, by moment. */
    val problems = mutableStateMapOf<String, String>()
    /** Answers a computer did not confirm (moment → machine): its next picture tells whether they went through. */
    private val unsure = HashMap<String, String>()
    /** A line in a chat in place of its card: what the answer did. */
    val said = mutableStateMapOf<String, String>()
    /** Cards folded to one line, and rating lines put away, on this phone. */
    val folded = mutableStateMapOf<String, Boolean>()
    val unrated = mutableStateMapOf<String, Boolean>()
    /** Messages a Yes typed into a chat's field and not sent yet: they wait there when the chat is opened again. */
    val typed = HashMap<String, String>()
    /** The chat of a tapped notification about a moment, and when: if the moment is gone by then, the chat says so. */
    private var asked by mutableStateOf<Pair<String, Long>?>(null)

    /** Each computer's own picture, by the machine part of its ids ("" for the first), and when it came. */
    private val pictures = mutableStateMapOf<String, Proactive>()
    private val loadedAt = mutableStateMapOf<String, Long>()
    /** The demo's computer is offline (for screenshots). */
    private var demoAway by mutableStateOf(false)

    private fun machine(id: String) = MachineId.machine(id).orEmpty()
    private val Machine.key get() = suffix?.removePrefix("~").orEmpty()

    // from the computers

    fun reset() {
        picture = null
        showing = false
        demoAway = false
        for (m in listOf(busy, problems, said, folded, unrated, pictures, loadedAt)) m.clear()
        unsure.clear(); typed.clear()
        asked = null
    }

    /** The demo's picture. `state`: off · quiet · paused · looking · away · none, for screenshots. */
    fun demo(p: Proactive, state: String? = null) {
        reset()
        val hour = java.time.LocalTime.now().hour
        demoAway = state == "away"
        picture = when (state) {
            "none" -> null
            "off" -> p.copy(spaces = emptyMap(), moments = emptyList())
            "quiet" -> p.copy(moments = emptyList(), quiet = null)
            "paused" -> p.copy(moments = emptyList(), quiet = Proactive.Quiet(hour, (hour + 11) % 24))
            "looking" -> p.copy(looking = listOf("northwind"))
            else -> p
        }
    }

    suspend fun load(m: Machine) {
        if (model.demo != null || !m.ready) return
        val api = m.api ?: return
        try { take(ProactiveCalls(api).picture(), m) } catch (e: CancellationException) { throw e } catch (_: Exception) {} // no connection: what was known stays
    }

    /** The `proactive` event: the picture as the computer gives it. */
    fun event(body: JsonElement?, m: Machine) { Proactive.picture(body)?.let { take(it.onMachine(m.suffix), m) } }

    private fun take(new: Proactive?, m: Machine) {
        if (new == null) pictures -= m.key else pictures[m.key] = new
        loadedAt[m.key] = System.currentTimeMillis()
        for (id in unsure.filterValues { it == m.key }.keys.toList()) {
            if (new?.waiting?.any { it.id == id } == true) problems[id] = "${m.name} did not confirm that answer. Look at the chat, then try again." else problems -= id
            unsure -= id
        }
        rebuild()
    }

    /** The computers changed (one removed: the ids of the others may change too). */
    fun reload() {
        pictures.clear()
        rebuild()
        for (m in model.machines) model.scope.launch { load(m) }
    }

    private fun rebuild() {
        if (model.demo != null) return
        picture = Proactive.merged(model.machines.mapNotNull { m -> pictures[m.key]?.let { null to it } })
        if (picture == null) showing = false
    }

    // what the screens ask

    fun moment(chat: String): Moment? = picture?.moment(chat)

    /** The machine of a Space or chat does not answer now. null: none of the machines with the layer does. */
    fun away(id: String?): Boolean = when {
        model.demo != null -> demoAway
        id == null -> model.machines.none { it.key in pictures && it.ready }
        else -> !model.readyFor(id)
    }

    val awayTitle: String get() {
        val names = if (model.demo != null) emptyList() else model.machines.filter { it.key in pictures }.map { it.name }
        return if (names.size > 1) "Your computers are offline" else "${names.firstOrNull() ?: model.computerName} is offline"
    }
    fun awayText(id: String) = "${model.nameFor(id)} is offline. Answer when it is back."

    /** Whether a Space's computer has the layer: only those Spaces are in the sheet. */
    fun covers(spaceId: String) = model.demo != null || machine(spaceId) in pictures

    /** The quiet hours, each computer's own; its name when there are several. */
    class MachineQuiet(val id: String, val name: String?, val quiet: Proactive.Quiet?)

    val quiets: List<MachineQuiet> get() {
        if (model.demo != null) return listOf(MachineQuiet("", null, picture?.quiet))
        val with = model.machines.filter { it.key in pictures }
        return with.map { MachineQuiet(it.suffix.orEmpty(), if (with.size > 1) it.name else null, pictures[it.key]?.quiet) }
    }
    fun quiet(spaceId: String) = if (model.demo != null) picture?.quiet else pictures[machine(spaceId)]?.quiet

    /** A notification about this chat's moment was tapped: its card opens, also if it was folded. */
    fun ask(chat: String) {
        asked = chat to System.currentTimeMillis()
        moment(chat)?.let { folded -= it.id }
    }

    /** The notification's moment was answered meanwhile, or its chat moved on. */
    fun isGone(chat: String): Boolean {
        val (c, at) = asked ?: return false
        return c == chat && moment(chat) == null && (model.demo != null || (loadedAt[machine(chat)] ?: 0) > at)
    }
    fun forgetAsked() { asked = null }

    private fun say(text: String, chat: String?) {
        if (chat == null) return
        said[chat] = text
        model.scope.launch { delay(4_000); if (said[chat] == text) said -= chat }
    }

    // answers

    /** An answer to a moment. A Yes comes back with its plan; null when it did not go through (the card says why). */
    suspend fun answer(mo: Moment, a: MomentAnswer, times: Times): MomentPlan? {
        if (busy[mo.id] == true) return null
        problems -= mo.id
        val quietly = a == MomentAnswer.Seen
        if (away(mo.spaceId)) {
            if (!quietly) problems[mo.id] = awayText(mo.spaceId)
            return null
        }
        if (!quietly) busy[mo.id] = true
        try {
            // these give words to an AI
            if ((a is MomentAnswer.Yes && !a.edit || a is MomentAnswer.Comment) && !model.maySend()) return null
            var plan: MomentPlan? = null
            var now: Moment? = null
            if (model.demo != null) plan = demoPlan(mo, a) else {
                val calls = ProactiveCalls(model.api(mo.spaceId) ?: throw realkit.RelayException.NotReachable(null))
                when (a) {
                    is MomentAnswer.Yes -> plan = calls.yes(mo.id, a.edit)
                    is MomentAnswer.Started -> calls.started(mo.id, a.agentId)
                    else -> now = calls.answer(mo.id, a)
                }
            }
            apply(a, mo.id, plan, now)
            if (model.demo != null && a is MomentAnswer.No && a.reason == "mute") demoDrop()
            confirm(mo, a, times)
            return plan
        } catch (e: CancellationException) {
            throw e
        } catch (e: ApiException) {
            if (quietly) return null
            problems[mo.id] = e.message ?: "${model.nameFor(mo.spaceId)} refused that answer (${e.status})."
            if (e.status == 409 || e.status == 404) {
                model.machine(mo.spaceId)?.let { load(it) }
                // answered elsewhere, or its chat is gone: the card goes, so the line in its place says it
                if (picture?.waiting?.any { it.id == mo.id } != true) say(e.message ?: "That moment is gone.", mo.agentId)
            }
        } catch (_: Exception) {
            if (quietly) return null
            unsure[mo.id] = machine(mo.spaceId)
            problems[mo.id] = "${model.nameFor(mo.spaceId)} did not answer. This card shows whether it went through when the connection is back."
            model.machine(mo.spaceId)?.let { m -> model.scope.launch { load(m) } }
        } finally {
            busy -= mo.id
        }
        return null
    }

    /** An idea's chat has started: the computer takes the idea and asks for its rating in that chat. */
    suspend fun started(id: String, chat: String, times: Times) {
        val mo = picture?.moments?.firstOrNull { it.id == id } ?: return
        answer(mo, MomentAnswer.Started(chat), times)
    }

    /** The computer took the answer: the card goes now, its next picture follows. */
    private fun apply(a: MomentAnswer, id: String, plan: MomentPlan?, now: Moment?) {
        val p = picture ?: return
        val m = now ?: p.moments.firstOrNull { it.id == id } ?: return
        val t = System.currentTimeMillis().toDouble()
        val new = when (a) {
            // an idea waits until its chat starts
            is MomentAnswer.Yes -> if (plan == null || plan.action == "new_chat") m else m.copy(status = "accepted", answer = if (plan.action == "send") "sent" else plan.action, answeredAt = t)
            is MomentAnswer.Started -> m.copy(status = "accepted", answer = "new_chat", answeredAt = t, agentId = a.agentId)
            is MomentAnswer.Later -> m.copy(status = "snoozed", snoozedUntil = now?.snoozedUntil ?: a.at.toDouble())
            is MomentAnswer.No -> m.copy(status = "dismissed", answer = a.reason, answeredAt = t)
            is MomentAnswer.Rate -> m.copy(rating = a.rating)
            is MomentAnswer.Comment -> m.copy(comment = a.text)
            MomentAnswer.Seen -> m.copy(seenAt = m.seenAt ?: t)
        }
        change(m.spaceId) { x ->
            val muted = if (a is MomentAnswer.No && a.reason == "mute") x.muted.orEmpty() + (m.spaceId to (x.muted?.get(m.spaceId).orEmpty() + m.kind).distinct().sorted()) else x.muted
            x.copy(moments = x.moments.map { if (it.id == id) new else it }, muted = muted)
        }
    }

    /** A change of one computer's picture before its own says so (and all there is in the demo). */
    private fun change(id: String, edit: (Proactive) -> Proactive) {
        if (model.demo != null) { picture = picture?.let(edit); return }
        pictures[machine(id)] = edit(pictures[machine(id)] ?: return)
        rebuild()
    }

    private fun confirm(mo: Moment, a: MomentAnswer, times: Times) {
        if (a is MomentAnswer.Later) {
            // the computer moves a time inside the quiet hours to their end and says which it took
            val until = picture?.moments?.firstOrNull { it.id == mo.id }?.snoozedUntil ?: a.at.toDouble()
            say("Back " + inside(times.label(until, System.currentTimeMillis())), mo.agentId)
        }
        if (a is MomentAnswer.No && a.reason == "mute") say("No more “${mo.kindName}” in this Space. The orb turns it back on.", mo.agentId)
    }

    // settings: null, or why it was not changed. A change shows at once and goes back when the computer refuses it.

    suspend fun setLevel(spaceId: String, level: ProactiveLevel) =
        set(spaceId, level != ProactiveLevel.OFF, { it.copy(spaces = it.spaces + (spaceId to level.key)) }) { it.level(spaceId, level) }

    /** `id`: the computer's (MachineQuiet). */
    suspend fun setQuiet(id: String, quiet: Proactive.Quiet?) = set(id, false, { it.copy(quiet = quiet) }) { it.quiet(quiet) }

    suspend fun unmute(spaceId: String, kind: String) =
        set(spaceId, false, { it.copy(muted = it.muted?.mapValues { (s, k) -> if (s == spaceId) k - kind else k }) }) { it.unmute(spaceId, kind) }

    /** `sends`: with this change the computer gives chats and notes to an AI, so it may have to ask first. */
    private suspend fun set(id: String, sends: Boolean, edit: (Proactive) -> Proactive, send: suspend (ProactiveCalls) -> Unit): String? {
        val name = model.nameFor(id)
        if (away(id)) return "$name is offline. Nothing was changed."
        val before = if (model.demo != null) picture else pictures[machine(id)]
        change(id, edit)
        if (sends && !model.maySend()) { change(id) { before ?: it }; return null }
        if (model.demo != null) { demoDrop(); return null }
        return try {
            send(ProactiveCalls(model.api(id) ?: throw realkit.RelayException.NotReachable(null)))
            null
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            change(id) { before ?: it }
            model.machine(id)?.let { load(it) }
            (e as? ApiException)?.message ?: "$name did not answer. Nothing was changed."
        }
    }

    /** Look Now: what the look found, or why there was none. */
    suspend fun look(spaceId: String): String {
        val name = model.nameFor(spaceId)
        if (away(spaceId)) return "$name is offline."
        if (!model.maySend()) return "Nothing was sent."
        if (model.demo != null) {
            change(spaceId) { it.copy(looking = listOf(spaceId)) }
            delay(2_000)
            change(spaceId) { p ->
                val d = p.today?.spaces?.get(spaceId) ?: Proactive.Day()
                p.copy(looking = emptyList(), today = Proactive.Today(p.today?.spaces.orEmpty() + (spaceId to d.copy(looks = d.looks + 1, costUsd = d.costUsd + 0.0034))))
            }
            return "Nothing new: everything recent is handled."
        }
        return try {
            ProactiveCalls(model.api(spaceId) ?: return "$name is offline.").look(spaceId).text
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            (e as? ApiException)?.message ?: "$name did not answer. If it looks now, what it finds comes by itself."
        } finally {
            // the picture after it too: an older Real says that a look began, but not that one without a find is over
            model.machine(spaceId)?.let { m -> model.scope.launch { load(m) } }
        }
    }

    // the demo's computer: nothing leaves the phone

    private suspend fun demoPlan(mo: Moment, a: MomentAnswer): MomentPlan? {
        delay(350)
        if (a !is MomentAnswer.Yes) return null
        val chat = mo.agentId?.let(model::agent)
        var action = mo.action ?: "send"
        if (action == "send" && (a.edit || chat?.status == "needs_input")) action = "draft"
        // sent (a working chat takes it too): the chat works on it and wears Proactive's ring
        if (action == "send" && chat != null) model.demoWorks(chat.id)
        return MomentPlan(action, mo.agentId, mo.spaceId, mo.projectId, mo.draft, if (mo.agentId == null) mo.title else null)
    }

    /** As the computer: a moment its Space's level no longer allows, or of a muted kind, goes. */
    private fun demoDrop() {
        val kinds = listOf("owed", "unfinished", "next_step", "idea")
        val most = mapOf(ProactiveLevel.OFF to 0, ProactiveLevel.LIGHT to 2, ProactiveLevel.MEDIUM to 3, ProactiveLevel.HIGH to 4)
        picture = picture?.let { p ->
            p.copy(moments = p.moments.filterNot { m -> m.status in setOf("shown", "snoozed") && (m.kind !in kinds.take(most.getValue(p.level(m.spaceId))) || p.muted?.get(m.spaceId)?.contains(m.kind) == true) })
        }
    }

    companion object {
        /** "Tomorrow, 9:00" → "tomorrow, 9:00", inside a sentence; a date ("Mon, Dec 21") stays. */
        fun inside(when_: String) = if (when_.startsWith("Today") || when_.startsWith("Tomorrow")) when_.replaceFirstChar { it.lowercase() } else when_
    }
}
