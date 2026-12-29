// The app's state: the paired computers and their relay sessions, their chats and Spaces as one list, the demo, the
// permission to send (ios/Real/AppModel.swift). Everything here runs on the main thread.
package local.real.phone

import android.app.Application
import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.core.content.edit
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import realkit.AISharing
import realkit.Account
import realkit.Agent
import realkit.ApiException
import realkit.ChatOrder
import realkit.ChatPermissions
import realkit.FileLink
import realkit.FileLinkCache
import realkit.MachineId
import realkit.Moment
import realkit.MomentPlan
import realkit.MapRange
import realkit.NewChatDrafts
import realkit.NewSpace
import realkit.Offer
import realkit.Pairing
import realkit.Project
import realkit.RealApi
import realkit.RealJson
import realkit.RelayAuth
import realkit.RelayClient
import realkit.RelayException
import realkit.RelaySocket
import realkit.RelayStatus
import realkit.RelayStatus.State
import realkit.Space
import realkit.TeamLink
import realkit.TeamLinks
import realkit.Times
import realkit.json

class RealApplication : Application() {
    val model by lazy { AppModel(this) }
    val tour by lazy { GettingStarted(model) }
}

/** One paired computer: its pairing, the relay session, and its chats and Spaces as its Real lists them. */
class Machine(pairing: Pairing, nickname: String?) {
    val id = pairing.hostId
    var pairing by mutableStateOf(pairing)
    /** Its name on this phone; null: its own. */
    var nickname by mutableStateOf(nickname)
    /** "~" and 8 characters of the hostId; null for the first one. */
    var suffix: String? = null
    var relay: RelayClient? = null
    private var now by mutableStateOf(RelayStatus())
    var status: RelayStatus
        get() = now
        set(v) { if (now.ready) lastSeen = System.currentTimeMillis(); now = v }
    /** When it last answered: one that is offline says how long ago. */
    var lastSeen: Long? = null; private set
    var agents: List<Agent> = emptyList()
    var spaces: List<Space> = emptyList()
    /** Who gave work to whom, with its own ids; null until it says (or from an older Real). */
    var links: List<TeamLink>? = null
    var loaded = false
    var problem by mutableStateOf<String?>(null)
    internal var watching: Job? = null
    internal var listening: Job? = null

    val name get() = nickname ?: status.mac ?: pairing.mac ?: "your computer"
    val ready get() = status.ready
    /** Calls with this phone's ids. */
    val api get() = relay?.let { RealApi(it, suffix) }

    fun stop() {
        watching?.cancel()
        listening?.cancel()
        relay?.stop()
        relay = null
        status = RelayStatus()
    }
}

enum class Tab(val title: String) { SPACES("Spaces"), JOURNAL("AJournal"), MAP("Map"), SEARCH("Search") }

class AppModel(private val app: Application) {
    val context: Context get() = app
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val prefs = app.getSharedPreferences("app", Context.MODE_PRIVATE)
    private val store = PairingStore(app)

    val machines = mutableStateListOf<Machine>()
    var agents by mutableStateOf(emptyList<Agent>()); private set
    var spaces by mutableStateOf(emptyList<Space>()); private set
    /** Who gave work to whom, for the Map's teams. */
    var links by mutableStateOf(emptyList<TeamLink>()); private set
    /** The lists came at least once. */
    var loaded by mutableStateOf(false); private set
    var demo by mutableStateOf<Demo?>(null); private set
    /** The demo's banner (off for screenshots). */
    var demoBadge by mutableStateOf(true)
    /** Its other computers (screenshots of debug builds). */
    var demoMachines by mutableStateOf(emptyList<DemoMachine>()); private set
    var pairing by mutableStateOf(false); private set
    var pairError by mutableStateOf<String?>(null)
    /** Chats that finished a turn since you last looked. */
    val done = mutableStateMapOf<String, Boolean>()
    /** A short message at the bottom (Archive with Undo, an error). */
    var notice by mutableStateOf<Notice?>(null)

    /** `long`: more than a line to read. */
    class Notice(val text: String, val action: String? = null, val long: Boolean = false, val run: () -> Unit = {})

    // what the screens remember
    var tab by mutableStateOf(Tab.SPACES)
    /** A chat to open in the Spaces tab, from a link or another screen. */
    var opening by mutableStateOf<String?>(null)
    /** A pairing link that waits for a yes. Kept here: Android makes the activity anew when the font size or the wallpaper's colours change. */
    var offered by mutableStateOf<Offer?>(null)
    /** A Space to show on the Map, from "Show on Map". */
    var mapFocus by mutableStateOf<String?>(null)
    var mapRange by pref("mapRange", MapRange.ALL.name)
    var homeSpace by pref("homeSpace", "")
    /** AJournal's Spaces that are folded, one a line. */
    var journalFolded by pref("journalFolded", "")
    var chatMode by pref("chatMode", "terminal")
    /** A Markdown file as "preview" or "raw". */
    var fileRaw by pref("fileRaw", "preview")
    var projectSort by pref("projectSort", ChatOrder.ProjectSort.RECENT.name)
    /** Sections whose folding differs from their default ("<space>/<section>", one a line). */
    var spaceFolds by pref("spaceFolds", "")
    private var themeName by pref("theme", AppTheme.SYSTEM.name)
    var theme: AppTheme
        get() = AppTheme.entries.firstOrNull { it.name == themeName } ?: AppTheme.SYSTEM
        set(v) { themeName = v.name }
    private var openedRaw by pref("recentChats", "")
    val opened get() = openedRaw.lines().filter { it.isNotEmpty() }

    /** The app before this one was a page in Chrome, whose pairing no other app can read: say so once, and scan. */
    var movedFromWeb by mutableStateOf(false)
        private set

    private var resting: Job? = null
    /** Notifications from the computers. */
    val push = Push(app)

    private val ownJournal by lazy { JournalStore(app, this) }
    private var demoJournal by mutableStateOf<JournalStore?>(null)
    /** AJournal, of the first computer or the demo. */
    val journal get() = demoJournal ?: ownJournal
    /** The note Add to Chat asks a chat for. */
    var addingToChat by mutableStateOf<String?>(null)
    /** A note to open, from its reminder. */
    var openingNote by mutableStateOf<String?>(null)
    /** What Real noticed in the chats, and how much it looks. */
    val proactive = ProactiveStore(this)

    init {
        val info = app.packageManager.getPackageInfo(app.packageName, 0)
        val saved = store.load()
        movedFromWeb = saved.isEmpty() && !prefs.contains("started") && info.lastUpdateTime > info.firstInstallTime
        prefs.edit { putBoolean("started", true) }
        saved.forEach { machines += Machine(it.pairing, it.nickname) }
        setSuffixes()
        machines.forEach { m -> connect(m, client(m)) }
        app.getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) { scope.launch { if (resting == null) machines.forEach { it.relay?.kick() } } }
        })
    }

    private fun pref(name: String, initial: String) = Pref(name, initial)

    /** A setting kept on this phone, and the screens that show it follow it. */
    private inner class Pref(private val name: String, initial: String) {
        private val state = mutableStateOf(prefs.getString(name, null) ?: initial)
        operator fun getValue(o: Any?, p: Any?) = state.value
        operator fun setValue(o: Any?, p: Any?, v: String) {
            state.value = v
            prefs.edit { putString(name, v) }
        }
    }

    // permission to send

    var allowed by mutableStateOf(prefs.getInt(CONSENT, 0) >= AISharing.VERSION); private set
    /** The question is on the screen; its answer. */
    var asking by mutableStateOf<CompletableDeferred<Boolean>?>(null); private set

    fun answer(yes: Boolean) {
        allowed = yes
        prefs.edit { putInt(CONSENT, if (yes) AISharing.VERSION else 0) }
        asking?.complete(yes)
        asking = null
        if (yes) ownJournal.flush()
    }

    /** May this go to an agent's AI service? The first time it asks. The demo sends nothing. */
    suspend fun maySend(): Boolean {
        if (demo != null || allowed) return true
        return (asking ?: CompletableDeferred<Boolean>().also { asking = it }).await()
    }

    fun sending(action: suspend () -> Unit) { scope.launch { if (maySend()) action() } }

    // computers

    val paired get() = demo != null || machines.isNotEmpty()
    val ready get() = demo != null || machines.any { it.ready }
    val computerName get() = if (demo != null) "MacBook Pro" else machines.firstOrNull()?.name ?: "your computer"

    fun machine(id: String?): Machine? = MachineId.machine(id.orEmpty())?.let { m -> machines.drop(1).firstOrNull { it.suffix == "~$m" } } ?: machines.firstOrNull()
    fun api(id: String?): RealApi? = if (demo != null) null else machine(id)?.api
    fun readyFor(id: String?) = if (demo != null) machineInfo(id)?.online != false else machine(id)?.ready == true
    fun nameFor(id: String?) = if (demo != null) machineInfo(id)?.name ?: computerName else machine(id)?.name ?: "your computer"
    /** With several computers: the name of the one an id is on. */
    fun placeName(id: String?) = machineInfo(id)?.name

    private fun client(m: Machine) = RelayClient(m.pairing) { allowed }

    private fun setSuffixes() = machines.forEachIndexed { i, m -> m.suffix = if (i == 0) null else MachineId.suffix(m.id) }
    private fun save() = store.save(machines.map { SavedMachine(it.pairing, it.nickname) })

    fun pair(offer: Offer) {
        if (pairing) return
        if (demo != null) leaveDemo()
        pairError = null
        pairing = true
        movedFromWeb = false
        val got = CompletableDeferred<Pairing>()
        val c = RelayClient(offer.base, offer.hostId, offer.key, RelayAuth.Pair(offer.secret, label), { allowed }) { got.complete(it) }
        c.start()
        scope.launch {
            val end = c.whenSettled(20_000)
            if (end.ready) {
                val p = got.await()
                val old = machines.firstOrNull { it.id == p.hostId }
                old?.stop()
                val m = old?.also { it.pairing = p; it.problem = null } ?: Machine(p, null).also { machines += it }
                setSuffixes()
                save()
                connect(m, c)
            } else {
                c.stop()
                pairError = explain(end.error, end.state == State.WAITING)
            }
            pairing = false
        }
    }

    /** An empty name brings its own back. */
    fun rename(m: Machine, to: String) {
        m.nickname = to.trim().ifEmpty { null }
        save()
    }

    fun remove(m: Machine) {
        val first = machines.firstOrNull() === m
        // the computer stops sending this phone notifications (it keeps it listed until it is removed there)
        val last = m.relay?.takeIf { m.ready }
        if (last != null) m.relay = null
        m.stop()
        scope.launch {
            withTimeoutOrNull(5_000) { push.drop(m.id, last?.let { RealApi(it) }) }
            last?.stop()
        }
        machines -= m
        drafts.remove(m.id)
        save()
        if (first) ownJournal.forget()
        if (machines.isEmpty()) {
            agents = emptyList(); spaces = emptyList(); loaded = false
            proactive.reset()
            return
        }
        if (first) { setSuffixes(); scope.launch { ownJournal.connected() } }
        proactive.reload()
        rebuild()
    }

    private fun connect(m: Machine, c: RelayClient) {
        m.relay = c
        m.watching?.cancel()
        m.watching = scope.launch {
            var was: State? = null
            c.status.collect { s ->
                m.status = s
                if (s.state == was) return@collect
                was = s.state
                when (s.state) {
                    State.READY -> {
                        m.problem = null
                        listen(m, c)
                        launch { refresh(m) }
                        registerPush(m)
                        launch { proactive.load(m) }
                        if (m === machines.firstOrNull()) launch { ownJournal.connected() }
                    }
                    State.FAILED -> if (s.error in RelayClient.FATAL) {
                        // removed there: with one computer back to pairing, with the reason; of several it stays listed
                        if (machines.size == 1) { pairError = explain(s.error, false); remove(m) } else {
                            m.problem = "Removed on ${m.name} · pair again or remove it"
                            launch { push.drop(m.id, null) }
                        }
                    }
                    else -> {}
                }
            }
        }
        c.start()
    }

    /** Every computer that answers gets this phone's address; one that comes later gets it then. */
    fun registerPush() { push.look(); if (demo == null) machines.filter { it.ready }.forEach { registerPush(it) } }

    fun registerPush(m: Machine, fresh: Boolean = false) {
        scope.launch {
            val before = push.problems[m.id]
            push.register(m.id, RealApi(m.relay ?: return@launch), fresh)
            val why = push.problems[m.id] ?: return@launch
            if (why != before || fresh) notice = Notice("Notifications from ${m.name} are off. $why", "Turn On", long = true) { registerPush(m, fresh = true) }
        }
    }

    /** The computer's events: its list of chats as it changes, new Spaces, a chat's new id. */
    private fun listen(m: Machine, c: RelayClient) {
        m.listening?.cancel()
        m.listening = scope.launch {
            while (c.status.value.ready) {
                val s = c.socket("/ws/events")
                try {
                    for (e in s.events) if (e is RelaySocket.Event.Data) event(m, e.text)
                } finally {
                    s.close()
                }
                delay(2_000)
            }
        }
    }

    private suspend fun event(m: Machine, text: String) {
        val e = runCatching { RealJson.parseToJsonElement(text) as? JsonObject }.getOrNull() ?: return
        fun str(k: String) = (e[k] as? JsonPrimitive)?.contentOrNull
        when (str("type")) {
            "agents" -> { m.agents = RealApi.decodeAgents(e["agents"]); rebuild() }
            "spaces" -> runCatching { m.relay?.let { RealApi(it).spaces() } }.getOrNull()?.let { m.spaces = it; rebuild() }
            "note", "reminder" -> if (m === machines.firstOrNull()) ownJournal.event(e)
            "proactive" -> proactive.event(e["proactive"], m)
            "talk" -> {
                val (from, to) = (str("source") ?: return) to (str("target") ?: return)
                m.links = TeamLinks.after(m.links.orEmpty(), from, to, str("at")?.toDoubleOrNull() ?: return)
                mergeLinks()
            }
            "agent_renamed" -> {
                val from = MachineId.add(str("from"), m.suffix) ?: return
                val to = MachineId.add(str("to"), m.suffix) ?: return
                openedRaw = opened.joinToString("\n") { if (it == from) to else it }
                renamed = from to to
            }
        }
    }

    /** A Codex chat started without a message has a stand-in id until its first one: its screens follow it. */
    var renamed by mutableStateOf<Pair<String, String>?>(null); private set

    suspend fun refresh() = coroutineScope { machines.filter { it.ready }.forEach { launch { refresh(it) } } }

    private suspend fun refresh(m: Machine) {
        val raw = m.relay?.let { RealApi(it) } ?: return
        coroutineScope {
            val a = async { runCatching { raw.agents() }.getOrNull() }
            val s = async { runCatching { raw.spaces() }.getOrNull() }
            a.await()?.let { m.agents = it; m.loaded = true }
            s.await()?.let { m.spaces = it; m.loaded = true }
        }
        rebuild()
    }

    /** Reads who gave work to whom from every computer that answers; its `talk` events keep it fresh. */
    suspend fun loadLinks() = coroutineScope {
        machines.filter { it.ready }.forEach { m -> launch { runCatching { m.relay?.let { RealApi(it).teamLinks() } }.getOrNull()?.let { m.links = it; mergeLinks() } } }
    }

    private fun mergeLinks() {
        if (demo == null) TeamLinks.merge(machines.map { it.suffix to it.links }).let { if (it != links) links = it }
    }

    private fun rebuild() {
        if (demo != null) return
        mergeLinks()
        val list = MachineId.agents(machines.map { it.suffix to it.agents })
        val before = agents.associate { it.id to it.status }
        for (a in list) if (before[a.id] == "working" && a.status != "working" && a.status != "needs_input") done[a.id] = true
        if (list != agents) agents = list
        MachineId.spaces(machines.map { it.suffix to it.spaces }).let { if (it != spaces) spaces = it }
        if (machines.any { it.loaded }) loaded = true
    }

    /** On screen: every session is checked or made again. */
    fun foreground() {
        resting?.cancel()
        resting = null
        if (push.state != Push.State.ON) registerPush()
        machines.forEach { m -> m.relay?.let { if (it.status.value.state == State.STOPPED) it.start() else it.kick() } }
    }

    /** Off screen: the sessions stay a minute (a look at another app), then rest, so the phone can sleep. */
    fun background() {
        resting?.cancel()
        resting = scope.launch {
            delay(60_000)
            machines.forEach { it.relay?.stop() }
        }
    }

    // new chats, Spaces and projects

    /** Asked for by any screen: New Chat opens with it. */
    var newChat by mutableStateOf<NewChat?>(null)
    val drafts = NewChatDrafts(prefs.getString("newChatDrafts", null)) { v -> prefs.edit { putString("newChatDrafts", v) } }

    /** The Space of the chat opened last: where a new chat from the home starts. */
    val lastSpace get() = opened.firstNotNullOfOrNull { agent(it)?.spaceId?.takeIf { s -> space(s)?.isOther == false } }

    /** What New chat picked the last time, by the setting's name ("newChatAgent.<space>"). */
    fun remembered(key: String): String? = prefs.getString(key, null)
    fun remember(key: String, value: String) = prefs.edit { putString(key, value) }

    /** A Space's computer as the drafts name it, and what the ids of its Spaces end with here. */
    fun computer(spaceId: String?): Pair<String, String?> = if (demo != null) "demo" to null else machine(spaceId).let { (it?.id ?: "") to it?.suffix }

    suspend fun accounts(spaceId: String): List<Account> = demo?.accounts ?: runCatching { api(spaceId)?.accounts() }.getOrNull().orEmpty()
    /** Null from a computer without the choice. */
    suspend fun permissions(spaceId: String): ChatPermissions? = demo?.permissions ?: runCatching { api(spaceId)?.permissions(spaceId) }.getOrNull()

    /** One computer's Spaces again: its projects' worktrees and its logins as they are now. */
    suspend fun reloadSpaces(spaceId: String) {
        val m = machine(spaceId).takeIf { demo == null } ?: return
        runCatching { m.relay?.let { RealApi(it).spaces() } }.getOrNull()?.let { m.spaces = it; rebuild() }
    }

    /** Starts a chat on the computer and returns its id; the demo makes one of its own. */
    suspend fun createChat(spaceId: String, fields: Map<String, String>): String {
        demo?.let { d ->
            val a = d.newChat(space(spaceId), fields, agents.size + 1)
            agents = agents + a
            return a.id
        }
        val m = machine(spaceId)
        return add(m?.api?.createAgent(spaceId, fields) ?: throw RelayException.NotReachable(null), m)
    }

    /** Branch…: a new chat with this one's conversation so far; its id. */
    suspend fun branch(a: Agent, name: String): String {
        if (demo != null) {
            val now = System.currentTimeMillis().toDouble()
            val copy = a.copy(
                id = "branch-${agents.size + 1}", name = name.ifEmpty { a.name }, status = "idle", attachable = true, pinned = false, pinnedAt = null, branchOf = a.id, branchedAt = now, lastActive = now,
            )
            demo!!.branched[copy.id] = a.id
            agents = agents + copy
            return copy.id
        }
        val m = machine(a.id)
        return add(m?.api?.branch(a.id, name) ?: throw RelayException.NotReachable(null), m)
    }

    /** A chat just made into its computer's list, before the computer's own list says so. */
    private fun add(a: Agent, m: Machine): String {
        val raw = a.offMachine(m.suffix)
        if (m.agents.none { it.id == raw.id }) { m.agents += raw; rebuild() }
        scope.launch { refresh(m) }
        return a.id
    }

    /** The folder of a refusal (`untrusted`) trusted for its agent, on the computer that refused. */
    suspend fun trust(e: ApiException, kind: String, account: String?, id: String?) {
        if (demo == null) (api(id) ?: throw RelayException.NotReachable(null)).trust(e.path ?: throw e, e.agent ?: kind, account)
    }

    /** New Space on a computer (null: the first): its id. */
    suspend fun createSpace(title: String, root: String, on: Machine?): String {
        val (name, dir) = title.trim() to root.trim()
        if (demo != null) {
            NewSpace.check(name, dir, spaces)
            val base = NewSpace.slug(name).ifEmpty { "space" }
            val id = generateSequence(1) { it + 1 }.map { if (it == 1) base else "$base-$it" }.first { i -> i != "other" && spaces.none { it.id == i } }
            spaces = spaces.filter { !it.isOther } + Space(id, name, NewSpace.tilde(dir), emptyList()) + spaces.filter { it.isOther }
            return id
        }
        val m = on ?: machines.firstOrNull()
        val made = (m?.api ?: throw RelayException.NotReachable(null)).createSpace(name, dir)
        // chats in that folder move in from Other
        refresh(m)
        return made.id
    }

    /** Closed to other Spaces, on or off; throws the computer's refusal. */
    suspend fun setClosed(spaceId: String, closed: Boolean) {
        if (demo != null) {
            spaces = spaces.map { if (it.id == spaceId) it.copy(closed = closed) else it }
            return
        }
        val m = machine(spaceId)
        val now = (m?.api ?: throw RelayException.NotReachable(null)).setSpaceClosed(spaceId, closed)
        // what it answered; its `spaces` event reads the whole list again
        m.spaces = m.spaces.map { if (it.id == MachineId.strip(spaceId, m.suffix)) it.copy(closed = now.closed) else it }
        rebuild()
    }

    /** New project: its id, once the Space's projects list it. */
    suspend fun createProject(spaceId: String, name: String): String {
        if (demo != null) {
            val s = space(spaceId)
            NewSpace.checkProject(name, s)
            spaces = spaces.map { if (it.id == spaceId) it.copy(projects = it.projects.orEmpty() + Project(name)) else it }
            return name
        }
        val p = (api(spaceId) ?: throw RelayException.NotReachable(null)).createProject(spaceId, name)
        reloadSpaces(spaceId)
        return p.id
    }

    /** How a new chat's first message names a note's file (POST /api/notes/:id/for-chat): AJournal gives it. */
    suspend fun noteWord(note: ChatAttachment.NoteRef, typed: Boolean) = note.word ?: journal.forChat(note.id, typed).second
    /** A chat made by New chat started: a note is handed to it, an idea answered. */
    fun chatStarted(start: NewChat, chat: String) {
        scope.launch {
            start.note?.let { journal.handoff(it.id, chat) }
            start.momentId?.let { proactive.started(it, chat, Times(android.text.format.DateFormat.is24HourFormat(app))) }
        }
    }

    /** An idea's Yes: New Chat opens with its message; the idea waits until that chat starts. */
    fun startIdea(plan: MomentPlan, mo: Moment) {
        proactive.showing = false
        newChat = NewChat(plan.spaceId, plan.projectId, exact = true, prompt = plan.draft.orEmpty(), name = plan.name.orEmpty(), momentId = mo.id)
    }

    /** What waits over a chat's message field, also while another screen is over the chat. */
    private val attachments = HashMap<String, SnapshotStateList<ChatAttachment>>()
    fun attached(chat: String) = attachments.getOrPut(chat) { mutableStateListOf() }
    /** Notes on their way into a chat's message (Add to Chat), by chat. */
    val pendingNotes = mutableStateMapOf<String, String>()

    /** Opens the chat with the note in its message; nothing is sent. */
    fun addTo(chat: String, note: String) {
        pendingNotes[chat] = note
        opening = chat
    }

    /** The chat is on screen: Proactive's ring on it goes once its turn is over. The computer clears it for every window and phone. */
    suspend fun proactiveSeen(id: String) {
        val a = agent(id) ?: return
        if (a.proactiveAt == null || a.status == "working") return
        if (demo != null) agents = agents.map { if (it.id == id) it.copy(proactiveAt = null) else it } else runCatching { api(id)?.seen(id) }
    }

    /** The demo's Yes on a moment: its chat works on the message for a while, wearing Proactive's ring. */
    fun demoWorks(id: String) {
        agents = agents.map { if (it.id == id) it.copy(status = "working", proactiveAt = System.currentTimeMillis().toDouble()) else it }
        scope.launch { delay(8_000); agents = agents.map { if (it.id == id && it.status == "working") it.copy(status = "idle") else it } }
    }

    // the search, and files

    /** Chats too old for the computers' lists, known from the search only. */
    private val found = mutableStateMapOf<String, Agent>()
    fun remember(a: Agent) { if (agents.none { it.id == a.id }) found[a.id] = a }

    /** The chat search of every computer that answers (none in the demo: its lists are searched here). */
    suspend fun search(q: String): List<RealApi.Hit> =
        if (demo != null) emptyList() else machines.filter { it.ready }.flatMap { m -> runCatching { m.api?.search(q) }.getOrNull().orEmpty() }

    /** Which paths in a chat's messages are files on its computer. */
    val fileLinks = FileLinkCache(scope) { id, paths, bases -> demo?.links(paths) ?: (api(id) ?: throw RelayException.NotReachable(null)).filePaths(id, paths, bases) }

    /** A file from a chat's link: its type and bytes. */
    suspend fun file(link: FileLink, chat: String): Pair<String, ByteArray> = demo?.file(link.path) ?: (api(chat) ?: throw RelayException.NotReachable(null)).file(link.path)

    // the demo

    /** `team`: one of the larger teams of debug builds; `more`: its other computers. */
    fun startDemo(team: String? = null, more: List<DemoMachine> = emptyList()) {
        machines.forEach { it.stop() }
        val d = Demo(app, team, more.associate { it.space to it.suffix })
        demoMachines = more
        demo = d
        demoBadge = true
        demoJournal = JournalStore(app, this, d)
        proactive.demo(d.proactive)
        attachments.clear()
        pairError = null
        agents = d.agents
        spaces = d.spaces
        links = d.links
        loaded = true
        done.clear()
        tab = Tab.SPACES
    }

    fun leaveDemo() {
        demo = null
        demoMachines = emptyList()
        demoJournal = null
        proactive.reset()
        attachments.clear()
        agents = emptyList(); spaces = emptyList(); links = emptyList(); loaded = false
        tab = Tab.SPACES
        machines.forEach { m -> connect(m, client(m)) }
        rebuild()
    }

    // lists

    val live get() = agents.filter { it.archived != true }
    fun agent(id: String) = agents.firstOrNull { it.id == id } ?: found[id]
    fun space(id: String?) = spaces.firstOrNull { it.id == id }
    val visibleSpaces get() = ChatOrder.visibleSpaces(spaces, agents)
    fun chats(spaceId: String) = ChatOrder.newestFirst(live.filter { it.spaceId == spaceId })

    /** The chats as they were when a finger touched the list: rows do not move under it. */
    private var held by mutableStateOf<Map<String, Agent>?>(null)
    private var release: Job? = null

    fun holdOrder(touching: Boolean) {
        release?.cancel()
        if (touching) { if (held == null) held = agents.associateBy { it.id } } else if (held != null) release = scope.launch { delay(2_000); held = null }
    }

    /** For sorting and grouping; `current` gives a row its present state. */
    val ordering: List<Agent> get() = held?.let { h -> live.map { h[it.id] ?: it } } ?: live
    fun current(a: Agent) = if (held == null) a else agent(a.id) ?: a

    /** You looked at a chat. */
    fun open(id: String) {
        done -= id
        if (demo == null) machine(id)?.let { Push.hide(app, it.id, MachineId.strip(id, it.suffix)) }
        openedRaw = (listOf(id) + opened.filter { it != id }).take(20).joinToString("\n")
    }

    /** The chat you were in before this one. */
    fun previous(id: String) = opened.asSequence().filter { it != id }.mapNotNull(::agent).firstOrNull { it.archived != true }

    fun branchedFrom(a: Agent) = "Branched from ${a.branchOf?.let(::agent)?.title ?: "another chat"}"

    fun pin(a: Agent) = patch(a, json("pinned" to (a.pinned != true)))

    fun archive(a: Agent) {
        patch(a, json("archived" to true))
        notice = Notice("Archived ${a.title}", "Undo") { patch(a, json("archived" to false)) }
    }

    fun unarchive(a: Agent) = patch(a, json("archived" to false))

    private fun patch(a: Agent, body: JsonObject) {
        fun bool(k: String) = body[k]?.jsonPrimitive?.booleanOrNull
        if (demo != null) {
            agents = agents.map {
                if (it.id != a.id) it else it.copy(
                    pinned = bool("pinned") ?: it.pinned, archived = bool("archived") ?: it.archived,
                    pinnedAt = if (bool("pinned") == true) System.currentTimeMillis().toDouble() else it.pinnedAt,
                )
            }
            return
        }
        val m = machine(a.id) ?: return
        scope.launch {
            try {
                m.api?.patch(a.id, body) ?: throw RelayException.NotReachable(null)
                // a chat too old for the list is known from the search only: no new list brings its change
                found[a.id]?.let { found[a.id] = it.copy(pinned = bool("pinned") ?: it.pinned, archived = bool("archived") ?: it.archived) }
                refresh(m)
            } catch (e: Exception) {
                notice = Notice(describe(e))
            }
        }
    }

    companion object {
        /** How the computer's list of phones names this one: its model tells it from an older pairing of the web version. */
        private val label = listOf("Android phone", android.os.Build.MODEL.orEmpty()).filter { it.isNotBlank() }.joinToString(" · ").take(40)
        private const val CONSENT = "aiConsentVersion"

        fun explain(error: String?, waiting: Boolean) = when (error) {
            "offer_expired" -> "This code was already used or is more than 10 minutes old. Show a new one on your computer."
            "bad_secret" -> "This code is no longer valid. Show a new one on your computer."
            "unknown_device" -> "This phone was removed on your computer. Scan the code again to pair."
            "too_many_devices" -> "Your computer already has 20 paired devices. Remove one there first."
            "auth_required" -> "Your computer asked this phone to pair again. Show the code there and scan it."
            else -> if (waiting) "Your computer is offline. Open Real on it, then scan again." else "Couldn’t reach your computer. Check that Real is running and try again."
        }

        fun describe(e: Throwable): String = when {
            e is ApiException && e.code == "not_signed_in" -> "The account for this chat is signed out. Sign in on the computer."
            else -> e.message ?: "Something went wrong. Try again."
        }
    }
}
