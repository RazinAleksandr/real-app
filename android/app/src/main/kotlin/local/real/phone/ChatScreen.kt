// One chat, in two views: Terminal (the session's own screen, as on the computer) and Chat (the transcript, with one-tap
// answers). The composer below types into the session either way (ios/Real/ChatView.swift).
package local.real.phone

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import realkit.AgentKind
import realkit.ApiException
import realkit.ChatOrder
import realkit.Slash
import realkit.SlashCommand
import realkit.Transcript

private sealed interface AfterTrust {
    class Send(val text: String) : AfterTrust
    data object Resume : AfterTrust
}

/** Live: its terminal can show now. Asleep: Resume wakes it. Elsewhere: a session in another terminal, which Real
 * cannot show. */
private enum class TermState { LIVE, ASLEEP, ELSEWHERE }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatScreen(agentId: String, go: (Route) -> Unit, onBack: () -> Unit) {
    val model = LocalModel.current
    val context = LocalContext.current
    val focus = LocalFocusManager.current
    val haptic = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    val chat = remember(agentId) { ChatState(model, agentId) }
    val term = remember(agentId) { TerminalSession(model, agentId, scope, context) }
    val field = remember { FocusRequester() }
    var draft by rememberSaveable(stateSaver = TextFieldValue.Saver) { mutableStateOf(TextFieldValue()) }
    var focused by remember { mutableStateOf(false) }
    var switching by remember { mutableStateOf(false) }
    var resumed by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var refusal by remember { mutableStateOf<ApiException?>(null) }
    var after by remember { mutableStateOf<AfterTrust?>(null) }
    var commands by remember { mutableStateOf<List<SlashCommand>?>(null) }
    /** "+" → Skills over a message already written: the whole list; a pick goes in front of the text. */
    var browsing by remember { mutableStateOf(false) }
    /** Counts what you did, so the transcript goes back to its end. */
    var acted by remember { mutableStateOf(0) }

    val agent = model.agent(agentId)
    val ready = model.readyFor(agentId)
    val terminal = model.chatMode == "terminal"
    val state = when {
        agent?.attachable == true || resumed -> TermState.LIVE
        agent?.status == "live_elsewhere" -> TermState.ELSEWHERE
        else -> TermState.ASLEEP
    }
    val showsTerminal = terminal && state == TermState.LIVE
    val termOpen = showsTerminal && term.phase == TerminalSession.Phase.Open
    val canSend = termOpen || chat.log.canSend

    LaunchedEffect(chat) { chat.run() }
    LaunchedEffect(agentId) { model.open(agentId) }
    LaunchedEffect(terminal) { chat.watching = !terminal }
    LaunchedEffect(agent?.status) { chat.fast = agent?.status == "working" }
    LaunchedEffect(showsTerminal, ready) { if (showsTerminal) { term.start(); if (ready) term.reconnect() } }
    DisposableEffect(term) { onDispose { term.close() } }
    LaunchedEffect(terminal) { if (!terminal) term.typing = false }

    fun acts() { acted++; haptic.performHapticFeedback(HapticFeedbackType.KeyboardTap) }

    fun loadCommands() {
        if (commands != null) return
        model.demo?.let { commands = it.commands; return }
        scope.launch { commands = runCatching { model.api(agentId)?.commands(agentId) }.getOrNull() }
    }

    suspend fun deliver(text: String, trusted: Boolean = false) {
        if (chat.send(text, trusted)) return
        // refused: the message goes back in the field
        if (draft.text.isEmpty()) draft = TextFieldValue(text, TextRange(text.length))
        chat.untrusted?.let { chat.untrusted = null; after = AfterTrust.Send(text); refusal = it }
    }

    fun send() {
        val text = Slash.canonical(draft.text.trim(), commands)
        if (text.isEmpty()) return
        draft = TextFieldValue()
        acts()
        if (termOpen && term.submit(text)) return
        scope.launch { deliver(text) }
    }

    suspend fun resume(trusted: Boolean = false) {
        if (model.demo != null) { resumed = true; return }
        busy = true
        try {
            model.api(agentId)?.resume(agentId) ?: return
            resumed = true
            term.reconnect()
        } catch (e: ApiException) {
            if (e.isUntrusted && !trusted) { after = AfterTrust.Resume; refusal = e } else chat.error = AppModel.describe(e)
        } catch (e: realkit.RelayException) {
            chat.error = AppModel.describe(e)
        } finally {
            busy = false
        }
    }

    suspend fun trust(e: ApiException) {
        val then = after
        after = null
        busy = true
        try {
            model.api(agentId)?.trust(e.path ?: agent?.cwd.orEmpty(), e.agent ?: agent?.kind ?: "claude", agent?.account)
        } catch (x: Exception) {
            chat.error = AppModel.describe(x)
            return
        } finally {
            busy = false
        }
        when (then) {
            is AfterTrust.Send -> { draft = TextFieldValue(); deliver(then.text, trusted = true) }
            AfterTrust.Resume -> resume(trusted = true)
            null -> {}
        }
    }

    // terminal

    @Composable
    fun terminalView() = when (state) {
        TermState.LIVE -> Box(Modifier.fillMaxSize().semantics { contentDescription = "Terminal" }) {
            TerminalPane(term)
            if (term.phase == TerminalSession.Phase.Connecting || (termOpen && !term.hasOutput)) Busy()
            (term.phase as? TerminalSession.Phase.Closed)?.let { closed ->
                Row(
                    Modifier.align(Alignment.BottomCenter).padding(12.dp).clip(CircleShape).background(palette.menu).padding(start = 18.dp), verticalAlignment = Alignment.CenterVertically,
                ) {
                    Words(if (closed.code == 1000) "The session detached" else "Disconnected", Type.note.copy(fontWeight = FontWeight.Medium))
                    // 4409: the computer could not start it (a folder to trust, …): Resume says why
                    TextButton({ if (closed.code == 4409) scope.launch { resume() } else term.reconnect() }, enabled = ready && !busy) { Words("Reconnect", Type.note.copy(fontWeight = FontWeight.SemiBold), color = palette.link) }
                }
            }
        }
        TermState.ASLEEP -> Empty(Icons.moon, "Not running", "Its terminal shows while it runs. Resume it to wake it on ${model.nameFor(agentId)}.") {
            MainButton("Resume", busy = busy, enabled = ready) { scope.launch { resume() } }
        }
        TermState.ELSEWHERE -> Empty(Icons.window, "In another terminal", "This chat runs in a terminal on ${model.nameFor(agentId)} that Real can’t show here.") {
            MainButton("Show Chat", quiet = true) { model.chatMode = "chat" }
        }
    }

    // composer

    val query = draft.text.takeIf { (it.startsWith("/") || it.startsWith("$")) && it.none(Char::isWhitespace) }?.drop(1)
    LaunchedEffect(query != null) { if (query != null) { loadCommands(); browsing = false } }

    fun pick(c: SlashCommand) {
        // a skill runs from the start of the message: in front of what is written
        val text = c.token + " " + if (browsing) draft.text.trim() else ""
        draft = TextFieldValue(text, TextRange(text.length))
        browsing = false
    }

    fun key(seq: String) = model.sending { acts(); if (!(termOpen && term.key(seq))) scope.launch { chat.key(seq) } }

    @Composable
    fun bottomBar() = Column(Modifier.fillMaxWidth().padding(top = 6.dp), Arrangement.spacedBy(6.dp)) {
        val list = commands?.let { all -> if (draft.text.startsWith("$")) all.filter { it.trigger == "$" } else all }
        if (focused && list != null && (browsing || query != null)) SlashList(Slash.sections(list, if (browsing) "" else query.orEmpty()), ::pick)
        val error = chat.error
        if (error != null && chat.log.loaded) Words(
            error, Type.note, Modifier.fillMaxWidth().clickable(onClickLabel = "Hide") { chat.error = null }.padding(horizontal = 24.dp, vertical = 8.dp).semantics { liveRegion = LiveRegionMode.Polite }, palette.failed, align = TextAlign.Center,
        )
        // the keys a phone keyboard lacks are the terminal's; Chat answers with its own buttons
        if (showsTerminal || (terminal && chat.log.keysAllowed)) KeyRow(KEYS, ::key)
        val placeholder = if (chat.log.loaded && !canSend) chat.log.reason ?: "Read-only" else "Message"
        Composer(
            draft, { draft = it }, Modifier.focusRequester(field).onFocusChanged { focused = it.isFocused; if (it.isFocused) acted++ else browsing = false },
            canSend, busy, placeholder, onSkills = {
                loadCommands()
                if (draft.text.isBlank()) draft = TextFieldValue("/", TextRange(1)) else browsing = true
                field.requestFocus()
            },
        ) { model.sending { send() } }
    }

    // the screen

    // the terminal's own ground from edge to edge, as on the iPhone
    Column(Modifier.fillMaxSize().background(if (showsTerminal) termColors.background else palette.page).statusBarsPadding().navigationBarsPadding().imePadding()) {
        val place = model.space(agent?.spaceId)?.let { if (agent?.projectId == null) it.title else it.projectTitle(agent.projectId) }
        val via = when (chat.log.sendVia) {
            "attach" -> null
            "resume" -> "asleep, wakes when you write"
            "vscode" -> "in VS Code"
            else -> if (chat.log.loaded) "read-only" else null
        }
        ChatBar(agentId, agent?.title ?: "Chat", listOfNotNull(agent?.let { statusLabel(it.status) }, place, via).joinToString(" · "), { focus.clearFocus(); switching = true }, onBack)
        ConnectionBanner()
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 6.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            Segments(listOf("terminal" to "Terminal", "chat" to "Chat"), model.chatMode, Modifier.widthIn(max = 280.dp).weight(1f, fill = false)) { model.chatMode = it }
            ChatOrder.home(model.live).needs.firstOrNull { it.id != agentId }?.let { next ->
                Row(
                    Modifier.heightIn(min = 48.dp).clip(CircleShape).clickable(role = Role.Button) { go(Route.Chat(next.id)) }.clearAndSetSemantics { contentDescription = "Next: ${next.title} needs you" },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Row(Modifier.background(palette.fill, CircleShape).padding(horizontal = 12.dp, vertical = 7.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                        StatusDot("needs_input", 7.dp)
                        Words("Next", Type.note.copy(fontWeight = FontWeight.SemiBold))
                        Glyph(Icons.chevronRight, 12.dp)
                    }
                }
            }
        }
        Box(Modifier.weight(1f)) { if (terminal) terminalView() else TranscriptView(chat, acted, go) { m, n -> model.sending { acts(); chat.pick(m, n) } } }
        // typing straight into the terminal: its own keys are over the keyboard, the message field waits
        if (showsTerminal && term.typing) KeyRow(TERM_KEYS, { term.key(it) }, term) else bottomBar()
    }

    if (switching) ModalBottomSheet({ switching = false }, sheetState = rememberModalBottomSheetState(), containerColor = if (palette.dark) palette.card else palette.ground) {
        var q by remember { mutableStateOf("") }
        Raised { Column(Modifier.fillMaxHeight()) {
            Words("Go to Chat", Type.title, Modifier.padding(horizontal = 20.dp).padding(bottom = 12.dp))
            SearchField(q, { q = it }, Modifier.padding(horizontal = 16.dp))
            ChatFinder(agentId, q, Modifier.weight(1f)) { switching = false; go(Route.Chat(it)) }
        } }
    }
    refusal?.let { e ->
        val folder = e.path?.trimEnd('/')?.substringAfterLast('/')?.ifEmpty { null } ?: "this folder"
        AlertDialog(
            { refusal = null; after = null }, { TextButton({ refusal = null; scope.launch { trust(e) } }) { Words("Trust and Start", Type.headline, color = palette.link) } },
            dismissButton = { TextButton({ refusal = null; after = null }) { Words("Cancel", Type.headline, color = palette.link) } },
            title = { Words("Trust $folder?", Type.title) },
            text = { Words("${e.path.orEmpty()}\n${AgentKind.name(e.agent ?: agent?.kind ?: "claude")} will be able to read and run code in this folder.", Type.sub) },
            containerColor = palette.menu,
        )
    }
}

/** Back, the title that opens the switcher, and the chat's menu. */
@Composable
private fun ChatBar(agentId: String, title: String, subtitle: String, onTitle: () -> Unit, onBack: () -> Unit) {
    val model = LocalModel.current
    var menu by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp).heightIn(min = 56.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton(Icons.back, "Back", tint = palette.text, onClick = onBack)
        Column(
            Modifier.weight(1f).clip(RoundedCornerShape(12.dp)).clickable(onClickLabel = "Go to another chat", role = Role.Button, onClick = onTitle).semantics(mergeDescendants = true) {}.heightIn(min = 48.dp).padding(horizontal = 6.dp),
            Arrangement.Center,
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
                Words(title, Type.headline, Modifier.weight(1f, fill = false), lines = 1)
                Glyph(Icons.chevronDown, 14.dp)
            }
            if (subtitle.isNotEmpty()) Words(subtitle, Type.small, color = palette.secondary, lines = 1)
        }
        model.agent(agentId)?.let { a ->
            Box {
                IconButton(Icons.more, "More", tint = palette.text) { menu = true }
                Menu(
                    menu, { menu = false },
                    listOf(
                        MenuItem(if (a.pinned == true) "Unpin" else "Pin", Icons.pin) { model.pin(a) },
                        MenuItem("Show on Map", Icons.map, enabled = a.spaceId != null) { model.mapFocus = a.spaceId }, null,
                        if (a.archived == true) MenuItem("Unarchive", Icons.archive) { model.unarchive(a) } else MenuItem("Archive", Icons.archive, danger = true) { model.archive(a); onBack() },
                    ),
                )
            }
        }
    }
}

/** A switch of two or more views, as iOS's segmented control. */
@Composable
fun Segments(items: List<Pair<String, String>>, selected: String, modifier: Modifier = Modifier, pick: (String) -> Unit) =
    Row(modifier.fillMaxWidth().clip(CircleShape).background(palette.fill).padding(3.dp)) {
        for ((id, title) in items) Box(
            Modifier.weight(1f).clip(CircleShape).background(if (id == selected) palette.picked else Color.Transparent)
                .clickable(role = Role.Tab) { pick(id) }.semantics { this.selected = id == selected }.heightIn(min = 42.dp).padding(horizontal = 8.dp),
            contentAlignment = Alignment.Center,
        ) { Words(title, Type.sub.copy(fontWeight = if (id == selected) FontWeight.SemiBold else FontWeight.Medium), lines = 1) }
    }

@Composable
private fun TranscriptView(chat: ChatState, acted: Int, go: (Route) -> Unit, pick: (String, Int) -> Unit) {
    val model = LocalModel.current
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    val agent = model.agent(chat.agentId)
    val log = chat.log
    if (!log.loaded) return chat.error?.let { Empty(Icons.chat, "Can’t load this chat", it) } ?: Busy()
    if (log.items.isEmpty() && chat.pending.isEmpty()) return Empty(Icons.chat, "No messages yet")

    // drawn from the bottom up: it opens at the newest message and stays there as the keyboard comes
    val list = rememberLazyListState()
    val atEnd by remember { derivedStateOf { list.firstVisibleItemIndex <= 1 } }
    val working = agent?.status == "working" || log.live != null
    LaunchedEffect(acted, chat.pending.size) { delay(60); list.animateScrollToItem(0) }
    LaunchedEffect(log.messages.lastOrNull()?.id, working) { if (atEnd) list.animateScrollToItem(0) }
    // dragging the messages puts the keyboard away
    val dragged by list.interactionSource.collectIsDraggedAsState()
    LaunchedEffect(dragged) { if (dragged) focus.clearFocus() }

    // a branch's line: before the first item newer than the branch; at the end when none is newer yet
    val cut = agent?.takeIf { it.branchOf != null }?.let { a ->
        val i = log.items.indexOfFirst { x -> val ts = x.time; val at = a.branchedAt; at == null || ts == null || ts > at }
        if (i < 0) "end" else if (i == 0 && log.hasMore) null else log.items[i].id
    }

    @Composable
    fun branch() {
        val from = agent?.branchOf?.let(model::agent)
        Row(Modifier.fillMaxWidth().clip(CircleShape).clickable(from != null) { from?.let { go(Route.Chat(it.id)) } }.padding(vertical = 14.dp), Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
            Glyph(Icons.branch, 15.dp)
            Words(agent?.let(model::branchedFrom).orEmpty(), Type.note, color = if (from != null) palette.link else palette.secondary)
        }
    }

    LazyColumn(Modifier.fillMaxSize(), list, PaddingValues(horizontal = 16.dp, vertical = 14.dp), reverseLayout = true, verticalArrangement = Arrangement.spacedBy(18.dp)) {
        if (working) item("working") { WorkingLine(log.live) }
        itemsIndexed(chat.pending.asReversed(), { _, p -> p.id }) { _, p -> Message(p.text, true) { UserBubble(p.text, pending = true) } }
        if (cut == "end") item("branch") { branch() }
        itemsIndexed(log.items.asReversed(), { _, x -> x.id }) { _, x ->
            Column {
                if (x.id == cut) branch()
                when (x) {
                    is Transcript.Item.Message -> x.m.text.orEmpty().let { text ->
                        Message(text, x.m.role == "user") { if (x.m.role == "user") UserBubble(text) else AgentText(text, chat.fresh == x.id) { if (chat.fresh == x.id) chat.fresh = null } }
                    }
                    is Transcript.Item.Steps -> StepsRow(x.list)
                    is Transcript.Item.Question -> QuestionCard(x.m, x.answered, chat.chosen[x.id], log.keysAllowed) { pick(x.id, it) }
                }
            }
        }
        if (log.hasMore) item("earlier") {
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { MainButton("Earlier messages", quiet = true) { scope.launch { chat.loadOlder() } } }
        }
    }
}

private val Transcript.Item.time get() = when (this) {
    is Transcript.Item.Message -> m.ts
    is Transcript.Item.Steps -> list[0].ts
    is Transcript.Item.Question -> m.ts
}

private class Key(val label: String, val name: String, val seq: String)

private val ESC = Key("Esc", "Escape", "\u001B")
private val UP = Key("\u2191", "Up", "\u001B[A")
private val DOWN = Key("\u2193", "Down", "\u001B[B")
private val TAB = Key("Tab", "Tab", "\t")
private val KEYS = listOf(ESC, UP, DOWN, Key("Enter", "Enter", "\r"), TAB, Key("\u21E7Tab", "Shift-Tab", "\u001B[Z"), Key("^C", "Control-C", "\u0003"))
/** Over the keyboard while it types into the terminal; with Ctrl, which holds for the next key. */
private val TERM_KEYS = listOf(ESC, TAB, UP, DOWN, Key("\u2190", "Left", "\u001B[D"), Key("\u2192", "Right", "\u001B[C"))

/** The keys a phone keyboard lacks, one tap each. */
@Composable
private fun KeyRow(keys: List<Key>, onKey: (String) -> Unit, term: TerminalSession? = null) =
    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp).height(48.dp), Arrangement.spacedBy(5.dp), Alignment.CenterVertically) {
        // seven keys in one row: a larger font would cut their names
        val d = androidx.compose.ui.platform.LocalDensity.current
        androidx.compose.runtime.CompositionLocalProvider(androidx.compose.ui.platform.LocalDensity provides androidx.compose.ui.unit.Density(d.density, d.fontScale.coerceAtMost(1.2f))) {
            @Composable
            fun key(name: String, on: Boolean = false, onClick: () -> Unit, label: @Composable () -> Unit) = Box(
                Modifier.weight(1f).fillMaxHeight().clickable(null, null, role = Role.Button, onClick = onClick).semantics { contentDescription = name; if (on) stateDescription = "On" }, contentAlignment = Alignment.Center,
            ) { Box(Modifier.fillMaxWidth().height(36.dp).clip(CircleShape).background(if (on) palette.link else palette.fill).clearAndSetSemantics {}, contentAlignment = Alignment.Center) { label() } }
            val style = Type.note.copy(fontWeight = FontWeight.SemiBold)
            if (term != null) key("Control", term.ctrl, { term.ctrl = !term.ctrl }) { Words("Ctrl", style, color = if (term.ctrl) Color.White else palette.text, lines = 1) }
            for (k in keys) key(k.name, onClick = { onKey(k.seq) }) { Words(k.label, style, lines = 1) }
            if (term != null) key("Hide Keyboard", onClick = { term.typing = false }) { Glyph(Icons.keyboard, 20.dp, palette.text) }
        }
    }

@Composable
private fun Composer(
    text: TextFieldValue, onText: (TextFieldValue) -> Unit, modifier: Modifier, enabled: Boolean, busy: Boolean, placeholder: String, onSkills: () -> Unit, onSend: () -> Unit,
) {
    var menu by remember { mutableStateOf(false) }
    val can = enabled && text.text.isNotBlank()
    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp).padding(bottom = 8.dp).clip(RoundedCornerShape(24.dp)).background(palette.fill), verticalAlignment = Alignment.Bottom) {
        Box {
            IconButton(Icons.plus, "Attach", enabled = enabled) { menu = true }
            Menu(menu, { menu = false }, listOf(MenuItem("Skills and commands", Icons.command, run = onSkills)))
        }
        BasicTextField(
            text, onText, modifier.weight(1f).semantics { contentDescription = placeholder }, enabled, textStyle = Type.body.copy(color = palette.text), maxLines = 6,
            keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences), cursorBrush = SolidColor(palette.link),
            decorationBox = { inner -> Box(Modifier.heightIn(min = 48.dp).padding(vertical = 12.dp), Alignment.CenterStart) { if (text.text.isEmpty()) Words(placeholder, Type.body, color = palette.secondary, lines = 2); inner() } },
        )
        Box(Modifier.size(48.dp).clip(CircleShape).clickable(can && !busy, role = Role.Button, onClick = onSend).semantics { contentDescription = "Send" }, contentAlignment = Alignment.Center) {
            Box(Modifier.size(34.dp).background(if (can) palette.accent else palette.fill, CircleShape), contentAlignment = Alignment.Center) {
                if (busy) CircularProgressIndicator(Modifier.size(18.dp), palette.text, 2.dp) else Glyph(Icons.arrowUp, 19.dp, if (can) Color.White else palette.secondary)
            }
        }
    }
}

/** The chat's commands and skills; a tap puts one into the message, nothing is sent. */
@Composable
private fun SlashList(sections: List<Pair<String?, List<SlashCommand>>>, pick: (SlashCommand) -> Unit) {
    if (sections.isEmpty()) return
    LazyColumn(Modifier.fillMaxWidth().padding(horizontal = 12.dp).heightIn(max = 260.dp).clip(RoundedCornerShape(20.dp)).background(palette.fill), contentPadding = PaddingValues(vertical = 6.dp)) {
        for ((name, list) in sections) {
            if (name != null) item(name) { Words(name, Type.small.copy(fontWeight = FontWeight.SemiBold), Modifier.padding(start = 16.dp, top = 8.dp, bottom = 2.dp), palette.secondary) }
            itemsIndexed(list, { _, c -> "${c.kind}:${c.source}:${c.token}" }) { _, c ->
                Column(Modifier.fillMaxWidth().clickable(role = Role.Button) { pick(c) }.heightIn(min = 48.dp).padding(horizontal = 16.dp, vertical = 7.dp), Arrangement.Center) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Words(c.token, Type.sub.copy(fontWeight = FontWeight.SemiBold, fontFamily = FontFamily.Monospace), Modifier.weight(1f, fill = false), lines = 1)
                        c.args?.let { Words(it, Type.small, color = palette.secondary, lines = 1) }
                        val from = c.source?.takeIf { it != "builtin" && it != "user" }
                        if (from != null) Words(from, Type.small, color = palette.secondary, lines = 1)
                    }
                    if (!c.description.isNullOrEmpty()) Words(c.description!!, Type.note, color = palette.secondary, lines = 1)
                }
            }
        }
    }
}
