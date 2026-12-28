// The one activity: the pairing screen or the tabs, each with its own stack of screens; links, the question before
// sending and the short messages come over any of them.
package local.real.phone

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.navigation3.runtime.NavBackStack
import androidx.navigation3.runtime.NavKey
import androidx.navigation3.runtime.entryProvider
import androidx.navigation3.runtime.rememberNavBackStack
import androidx.navigation3.ui.NavDisplay
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import realkit.ChatState as State
import realkit.Offer

@Serializable
sealed interface Route : NavKey {
    @Serializable data object Home : Route
    @Serializable data object Search : Route
    /** AJournal, the notes of a place, one note. */
    @Serializable data object Journal : Route
    @Serializable data class JournalPlace(val scope: realkit.NoteScope) : Route
    /** `locked`: written in that Space's notes, it stays in it; `chat`: opened from that chat; `from`: its recording plays from there. */
    @Serializable data class Note(val id: String, val locked: String? = null, val chat: String? = null, val from: Double? = null) : Route
    @Serializable data object Map : Route
    @Serializable data class Space(val id: String) : Route
    @Serializable data class Project(val spaceId: String, val projectId: String?) : Route
    @Serializable data class Chat(val id: String) : Route
    /** Its page opens with `AppModel.newChat`. */
    @Serializable data object NewChat : Route
    @Serializable data object NewSpace : Route
}

class MainActivity : ComponentActivity() {
    private val model get() = (application as RealApplication).model
    private var offer by mutableStateOf<Offer?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)
        if (savedInstanceState == null) clearFiles()
        if (savedInstanceState == null) take(intent)
        setContent {
            RealTheme(model.theme) {
                val dark = palette.dark
                LaunchedEffect(dark) {
                    val clear = Color.Transparent.toArgb()
                    val bars = if (dark) SystemBarStyle.dark(clear) else SystemBarStyle.light(clear, Color.Black.copy(alpha = 0.5f).toArgb())
                    enableEdgeToEdge(bars, bars)
                    if (android.os.Build.VERSION.SDK_INT >= 29) window.isNavigationBarContrastEnforced = false
                }
                var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
                LaunchedEffect(Unit) { while (true) { delay(30_000); now = System.currentTimeMillis() } }
                LifecycleStartEffect(Unit) {
                    now = System.currentTimeMillis()
                    model.foreground()
                    onStopOrDispose { model.background() }
                }
                CompositionLocalProvider(LocalModel provides model, LocalNow provides now) { App(offer) { offer = null } }
            }
        }
    }

    /** A pairing link tapped while the app is open. */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        take(intent)
    }

    private fun take(intent: Intent) {
        if (intent.action == Reminders.OPEN) {
            model.openingNote = intent.data?.schemeSpecificPart
            return
        }
        if (intent.action == Push.OPEN) return model.tapped(Tapped(intent.getStringExtra("host"), intent.getStringExtra("chat"), intent.getStringExtra("kind")))
        intent.dataString?.let { text -> Offer.parse(text)?.let { offer = it } ?: run { model.pairError = "That isn’t a Real pairing code." } }
        if (BuildConfig.DEBUG) debug(intent)
    }

    /** Screens for screenshots and tests, in debug builds only: am start … --ez demo true --es open a1 --es theme DARK */
    private fun debug(intent: Intent) {
        intent.getStringExtra("theme")?.let { model.theme = AppTheme.valueOf(it) }
        intent.getStringExtra("mode")?.let { model.chatMode = it }
        if (intent.getBooleanExtra("demo", false)) {
            model.startDemo(intent.getStringExtra("teams"))
            model.demoBadge = false
        }
        // --ez actions true: what the computer turns on; --es note n2; --es tab JOURNAL
        if (intent.hasExtra("actions")) model.journal.actions = intent.getBooleanExtra("actions", false)
        // --es proactive off|quiet|paused|looking|away|none; --es moment a1: a notification about that chat's moment was tapped
        intent.getStringExtra("proactive")?.let { s -> model.demo?.let { model.proactive.demo(it.proactive, s) } }
        if (intent.getBooleanExtra("orb", false)) model.proactive.showing = true
        intent.getStringExtra("moment")?.let { model.proactive.ask(it) }
        // --es remind n9 --ei in 10: the note's own alarm, that many seconds from now
        intent.getStringExtra("remind")?.let(model.journal::note)?.let { Reminders.sync(this, listOf(it.copy(remindAt = System.currentTimeMillis() + intent.getIntExtra("in", 10) * 1000.0))) }
        intent.getStringExtra("tab")?.let { model.tab = Tab.valueOf(it) }
        intent.getStringExtra("note")?.let { model.openingNote = it }
        intent.getStringExtra("clip")?.let { getSystemService(android.content.ClipboardManager::class.java).setPrimaryClip(android.content.ClipData.newPlainText("link", it)) }
        intent.getStringExtra("map")?.let { model.mapFocus = it }
        if (intent.hasExtra("reader")) mapReader = intent.getBooleanExtra("reader", false)
        // --ez deadpush true: the push service forgets this phone's addresses
        if (intent.getBooleanExtra("deadpush", false)) model.scope.launch { model.machines.forEach { model.push.kill(it.id) }; model.registerPush() }
        intent.getStringExtra("open")?.let { model.opening = it }
    }
}

@Composable
private fun App(offer: Offer?, took: () -> Unit) {
    val model = LocalModel.current
    val snack = remember { SnackbarHostState() }
    LaunchedEffect(model.notice) {
        val n = model.notice ?: return@LaunchedEffect
        if (snack.showSnackbar(n.text, n.action, duration = if (n.long) SnackbarDuration.Long else SnackbarDuration.Short) == SnackbarResult.ActionPerformed) n.run()
        if (model.notice === n) model.notice = null
    }
    Box(Modifier.fillMaxSize().background(palette.ground).semantics { testTagsAsResourceId = true }) {
        if (model.paired) Tabs() else PairScreen(linked = offer != null)
        SnackbarHost(snack, Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 72.dp))
    }
    ProactiveSheet()
    AddToChatSheet()
    if (offer == null) AskToNotify()
    model.asking?.let { ConsentDialog(model::answer) }
    if (offer != null) Ask("Pair with this computer?", "Real opened a pairing link. Pair this phone only with your own computer.", "Pair", took) { took(); model.pair(offer) }
}

@Composable
fun Ask(title: String, text: String, yes: String, onClose: () -> Unit, danger: Boolean = false, run: () -> Unit) = AlertDialog(
    onClose, { TextButton(run) { Words(yes, Type.headline, color = if (danger) palette.failed else palette.link) } },
    dismissButton = { TextButton(onClose) { Words("Cancel", Type.headline, color = palette.link) } },
    title = { Words(title, Type.title) }, text = { Words(text, Type.sub) }, containerColor = palette.menu,
)

/** Pushes a screen; one that is already on the way back is returned to instead. */
private fun NavBackStack<NavKey>.open(r: Route) {
    val at = indexOf(r)
    if (at >= 0) while (size > at + 1) removeAt(size - 1) else add(r)
}

@Composable
private fun Tabs() {
    val model = LocalModel.current
    val spaces = rememberNavBackStack(Route.Home)
    // every tab keeps its own way in
    val stacks = mapOf(
        Tab.SPACES to spaces, Tab.JOURNAL to rememberNavBackStack(Route.Journal),
        Tab.MAP to rememberNavBackStack(Route.Map), Tab.SEARCH to rememberNavBackStack(Route.Search),
    )
    val stack = stacks.getValue(model.tab)
    LaunchedEffect(model.opening) {
        val id = model.opening ?: return@LaunchedEffect
        model.opening = null
        model.tab = Tab.SPACES
        spaces.open(Route.Chat(id))
    }
    val journal = stacks.getValue(Tab.JOURNAL)
    LaunchedEffect(model.openingNote) {
        val id = model.openingNote ?: return@LaunchedEffect
        model.openingNote = null
        model.tab = Tab.JOURNAL
        journal.open(Route.Note(id))
    }
    LaunchedEffect(model.mapFocus) {
        if (model.mapFocus == null) return@LaunchedEffect
        // "Show on Map": the Map itself, not a chat opened from it
        stacks.getValue(Tab.MAP).let { while (it.size > 1) it.removeAt(it.size - 1) }
        model.tab = Tab.MAP
    }
    LaunchedEffect(model.renamed) {
        val (from, to) = model.renamed ?: return@LaunchedEffect
        for (s in stacks.values) s.forEachIndexed { i, r -> if (r == Route.Chat(from)) s[i] = Route.Chat(to) }
    }
    LaunchedEffect(model.newChat) { if (model.newChat != null) stack.open(Route.NewChat) }
    // from another tab's first screen Back goes to Spaces, then out of the app
    BackHandler(model.tab != Tab.SPACES && stack.size == 1) { model.tab = Tab.SPACES }
    val back: () -> Unit = { if (stack.last() == Route.NewChat) model.newChat = null; if (stack.size > 1) stack.removeAt(stack.size - 1) }
    Column(Modifier.fillMaxSize()) {
        NavDisplay(
            stack, Modifier.weight(1f), onBack = back,
            entryProvider = entryProvider {
                entry<Route.Home> { HomeScreen(stack::open) { HomeMenu() } }
                entry<Route.Search> { SearchScreen(stack::open) }
                entry<Route.Space> { SpaceScreen(it.id, stack::open, back) }
                entry<Route.Project> { ProjectScreen(it.spaceId, it.projectId, stack::open, back) }
                entry<Route.Journal> { JournalScreen(stack::open) }
                entry<Route.JournalPlace> { JournalPlaceScreen(it.scope, stack::open, back) }
                entry<Route.Note> { NoteScreen(it, stack::open, back) }
                entry<Route.Map> { MapScreen(stack::open) }
                entry<Route.NewChat> { NewChatScreen { model.newChat = null; stack.remove(Route.NewChat) } }
                entry<Route.NewSpace> { NewSpaceScreen(back) { stack.open(Route.Space(it)) } }
                entry<Route.Chat> { ChatScreen(it.id, stack::open, back) }
            },
        )
        if (stack.last().let { it !is Route.Chat && it !is Route.Note && it != Route.NewChat && it != Route.NewSpace }) TabBar { tab ->
            // a second tap on the open tab goes to its first screen
            if (model.tab == tab) while (stack.size > 1) stack.removeAt(stack.size - 1) else model.tab = tab
        }
    }
}

/** The tabs of the bar, in the iPhone's order. A tab joins when its screens are ready. */
private val TABS = listOf(Tab.SPACES to Icons.layers, Tab.JOURNAL to Icons.journal, Tab.MAP to Icons.map, Tab.SEARCH to Icons.search)

@Composable
private fun TabBar(pick: (Tab) -> Unit) {
    val model = LocalModel.current
    val needs = model.live.count { it.state == State.NEEDS }
    val due = model.journal.due(LocalNow.current).size
    NavigationBar(containerColor = palette.card, tonalElevation = 0.dp) {
        for ((tab, icon) in TABS) NavigationBarItem(
            model.tab == tab, { pick(tab) },
            icon = {
                val (count, spoken) = when (tab) { Tab.SPACES -> needs to "$needs need you"; Tab.JOURNAL -> due to plural(due, "reminder"); else -> 0 to "" }
                BadgedBox({ if (count > 0) Badge(Modifier.semantics { contentDescription = spoken }, palette.badge, Color.White) { Words("$count", Type.small.copy(fontWeight = FontWeight.Bold), color = Color.White) } }) { Glyph(icon, 24.dp, if (model.tab == tab) palette.accent else palette.text) }
            },
            label = { Words(tab.title, Type.small.copy(fontWeight = FontWeight.Medium), color = if (model.tab == tab) palette.link else palette.text, lines = 1) },
            colors = NavigationBarItemDefaults.colors(indicatorColor = if (palette.dark) Color(0xFF3A3A3C) else Color(0xFFE8E8ED)),
        )
    }
}

/** Home's menu: the computer and the theme (all of Settings comes later). */
@Composable
private fun HomeMenu() {
    val model = LocalModel.current
    var open by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf<Machine?>(null) }
    Box {
        IconButton(Icons.settings, "Settings") { open = true }
        Menu(
            open, { open = false },
            AppTheme.entries.map { t -> MenuItem("${t.label} theme", if (model.theme == t) Icons.check else Icons.moon) { model.theme = t } } +
                if (model.demo != null) emptyList() else listOf(null) + model.machines.map { m -> MenuItem("Unpair ${m.name}…", Icons.link, danger = true) { removing = m } },
        )
    }
    removing?.let { m -> Ask("Unpair ${m.name}?", "Its chats leave this phone and stay on the computer. To come back, scan the code again.", "Unpair", { removing = null }, danger = true) { removing = null; model.remove(m) } }
}
