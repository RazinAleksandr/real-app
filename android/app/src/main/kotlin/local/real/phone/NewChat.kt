// New chat: a page for the first message (ios/Real/NewChatView.swift). Where it goes is the title; over the keyboard stand
// the agent with its account, the folder it runs in, and Start. Each opens its own list (NewChatPickers.kt) and starts at
// what this project most likely needs. Closed before Start, it stays as a draft.
package local.real.phone

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch
import realkit.Account
import realkit.AgentKind
import realkit.ApiException
import realkit.ChatPermissions
import realkit.MachineId
import realkit.NewChatDraft
import realkit.Project
import realkit.RunFolder
import realkit.Space
import realkit.account
import realkit.accounts
import realkit.isOut
import realkit.signsInInChat
import realkit.who

/** What New chat opens with. */
data class NewChat(
    val spaceId: String? = null, val projectId: String? = null,
    /** From a project's own page or +: it stays there, whatever the draft says. */
    val exact: Boolean = false,
    val prompt: String = "", val name: String = "",
    /** A note that goes with the first message; its word (`noteWord`) is asked at Start. */
    val note: ChatAttachment.NoteRef? = null, val noteTitle: String = "",
    /** The idea it starts (Proactive). */
    val momentId: String? = null,
) {
    /** A chat about a note or an idea has its own draft. */
    val about get() = note?.let { "note/${it.id}" } ?: momentId?.let { "idea/$it" }
}

/** What is written and picked on the page, and Start. */
private class NewChatForm(private val model: AppModel, val start: NewChat, private val scope: CoroutineScope) {
    var prompt by mutableStateOf(TextFieldValue())
    var name by mutableStateOf("")
    var naming by mutableStateOf(false)
    var spaceId by mutableStateOf<String?>(null); private set
    var projectId by mutableStateOf<String?>(null); private set
    var folder by mutableStateOf<RunFolder>(RunFolder.Root)
    private var agentKind by mutableStateOf("claude")
    /** Null: the Space's own. */
    private var accountId by mutableStateOf<String?>(null)
    /** The accounts on the Space's computer; empty until they come. */
    var known by mutableStateOf(emptyList<Account>())
    /** What a new chat may do there without asking; null until it comes, or from a computer without the choice. */
    var allowed by mutableStateOf<ChatPermissions?>(null)
    /** Null: the computer's default. */
    var permissions by mutableStateOf<String?>(null)
    var busy by mutableStateOf(false); private set
    var error by mutableStateOf<String?>(null)
    /** Start was refused: the agent has not trusted the folder yet. */
    var untrusted by mutableStateOf<ApiException?>(null)
    private var keptAt: String? = null
    private var finished = false

    val spaces get() = model.spaces.filter { !it.isOther }
    val space: Space? get() = spaces.firstOrNull { it.id == spaceId }
    val project: Project? get() = space?.projects?.firstOrNull { it.id == projectId }
    /** The agent picked, while this Space's computer offers it; else Claude Code. */
    val kind get() = if (space?.offers(agentKind) == true) agentKind else "claude"
    val agentName get() = AgentKind.name(kind)
    val accounts get() = space?.accounts(kind, known).orEmpty()
    val account get() = space?.account(kind, accountId, known)
    /** Its id for the computer; null: the Space's own, which the computer takes by itself. */
    private val otherAccount get() = account?.id?.takeIf { it != space?.accounts?.get(kind)?.id }
    val picksAgent get() = (space?.agentKinds?.size ?: 1) > 1 || accounts.size > 1
    val online get() = model.readyFor(spaceId)
    val signedOut get() = account?.isOut == true && account?.signsInInChat == false
    val canStart get() = space != null && !busy && online && !signedOut && account?.problem != "not_installed"
    /** Something was written here: it is kept. */
    val written get() = (prompt.text.isNotBlank() && prompt.text != start.prompt) || (name.isNotBlank() && name != start.name)
    val computer get() = model.nameFor(spaceId)
    val choice get() = allowed?.choice(kind)

    init {
        val first = spaces.firstOrNull { it.id == start.spaceId } ?: spaces.firstOrNull { it.id == model.lastSpace } ?: spaces.firstOrNull()
        write(start.prompt, start.name)
        place(first?.id, start.projectId)
        // from the home: the draft written last, at its own computer
        val computers = if (start.spaceId == null && start.about == null) spaces.map { model.computer(it.id).first }.toSet() else emptySet()
        val at = model.drafts.latest(computers) ?: model.computer(spaceId).first
        model.drafts[at, start.about]?.let { restore(it, at) }
    }

    private fun write(words: String, title: String) {
        prompt = TextFieldValue(words, TextRange(words.length))
        name = title
        naming = title.isNotEmpty()
    }

    /** The draft kept at a computer: its words, and what was picked as far as it fits the place. A project's own + keeps its
     * place; so does another Space than the draft's. */
    private fun restore(draft: NewChatDraft, at: String, moved: Boolean = false) {
        keptAt = at
        write(draft.prompt, draft.name)
        val home = spaces.firstOrNull { s -> model.computer(s.id).let { (id, suffix) -> id == at && MachineId.strip(s.id, suffix) == draft.spaceId } } ?: return
        if (!moved && !start.exact && (start.spaceId == null || start.spaceId == home.id) && (draft.projectId == null || home.projects?.any { it.id == draft.projectId } == true)) place(home.id, draft.projectId)
        if (spaceId != home.id) return
        agentKind = draft.agentKind
        accountId = draft.accountId
        permissions = draft.permissions
        if (projectId != draft.projectId) return
        folder = RunFolder.saved(draft.folder)
        if (!folder.isOffered(project)) folderGone()
    }

    /** Another place from the list. Words written here go along; with none, that computer's own draft comes back. */
    fun move(space: String, project: String?) {
        place(space, project)
        val at = model.computer(space).first
        if (!written && start.about == null && at != keptAt) model.drafts[at]?.let { restore(it, at, moved = true) }
    }

    /** The page as a draft; null while nothing is written. */
    val draft: NewChatDraft? get() {
        val id = spaceId?.takeIf { written } ?: return null
        return NewChatDraft(MachineId.strip(id, model.computer(id).second), projectId, prompt.text, name, agentKind, accountId, folder.saved, permissions)
    }

    /** Kept at every change, so closing or the app being closed loses nothing. */
    fun keep(d: NewChatDraft?) {
        if (finished) return
        val at = d?.let { model.computer(spaceId).first }
        keptAt?.takeIf { it != at }?.let { model.drafts[it, start.about] = null }
        if (at != null) model.drafts[at, start.about] = d
        keptAt = at
    }

    /** Discard Draft: the page as it opens without one, in the same place. */
    fun discard() {
        write(start.prompt, start.name)
        usual()
        folder = usualFolder
        error = null
    }

    /** Another Space or project: the folder and agent usual there. */
    private fun place(space: String?, project: String?) {
        val moved = space != spaceId
        spaceId = space
        projectId = project
        if (this.project == null) projectId = null
        folder = usualFolder
        error = null
        if (moved) usual()
    }

    /** The agent used last in the Space, on the Space's account, with the computer's permissions. */
    private fun usual() {
        accountId = null
        permissions = null
        agentKind = model.remembered("newChatAgent.$spaceId") ?: model.remembered("newChatAgent") ?: "claude"
    }

    private val folderKey get() = "newChatRunIn.$spaceId/${projectId.orEmpty()}"
    private val usualFolder get() = RunFolder.initial(project, model.remembered(folderKey), model.live.filter { it.spaceId == spaceId }.map { it.runsIn })

    /** The picked copy is not on the computer any more: the usual folder instead, and never without a word. */
    fun folderGone() {
        val gone = (folder as? RunFolder.Worktree)?.path?.substringAfterLast('/') ?: "That folder"
        folder = usualFolder
        error = "$gone isn’t there any more. Start runs it in ${FolderLabel(folder, project, space).short}."
    }

    fun choose(kind: String, account: Account?) {
        error = null
        if (kind != this.kind) permissions = null // each agent has its own
        agentKind = kind
        accountId = account?.id?.takeIf { it != space?.accounts?.get(kind)?.id }
    }

    /** The lists as the computer has them now: worktrees come and go, logins change. */
    suspend fun load() {
        known = emptyList()
        allowed = null
        val id = spaceId ?: return
        scope.launch { model.permissions(id).let { if (id == spaceId) allowed = it } }
        reload()
    }

    suspend fun reload() {
        val id = spaceId ?: return
        val list = model.accounts(id)
        if (id != spaceId) return
        if (list.isNotEmpty()) known = list
        model.reloadSpaces(id)
    }

    /** Why Start is off or will not work, and what to do. */
    val hint: String? get() = when {
        space == null -> null
        !online -> "$computer is offline. Open Real on it to start this chat."
        account?.problem == "not_installed" -> "$agentName isn’t installed on $computer."
        account?.isOut != true -> null
        account?.signsInInChat == true -> "$agentName isn’t set up, so it can’t answer yet. Start opens a chat to sign in."
        else -> "$agentName isn’t signed in, so it can’t answer. On $computer, open Real, then Accounts…, and sign in${if (accounts.any { !it.isOut }) ", or pick another account" else ""}."
    }

    /** `trusted`: again after Trust and Start, so a second refusal shows as it is. `toSignIn`: an empty chat to sign the
     * agent in; what is written stays a draft. The new chat's id, or null with the reason on the page. */
    suspend fun create(trusted: Boolean = false, toSignIn: Boolean = false): String? {
        val id = spaceId ?: return null
        if (!trusted && !canStart) return null
        busy = true
        error = null
        try {
            var words = if (toSignIn) "" else prompt.text.trim()
            val title = if (toSignIn) "" else name.trim()
            // an empty chat sends nothing; a message, a note or a name does
            if (!toSignIn && (words.isNotEmpty() || title.isNotEmpty() || start.note != null) && !model.maySend()) return null
            if (start.note != null && !toSignIn) {
                val word = try {
                    model.noteWord(start.note, AgentKind.typesPaths(kind))
                } catch (e: Exception) {
                    error = "Couldn’t get the note from the computer. ${AppModel.describe(e)}"
                    return null
                }
                words = listOf(word, words).filter { it.isNotEmpty() }.joinToString(" ")
            }
            val fields = buildMap {
                put("agentKind", kind)
                putAll(folder.body(project))
                project?.let { put("projectId", it.id) }
                otherAccount?.let { put("account", it) }
                permissions?.let { put("permissions", it) }
                if (words.isNotEmpty()) put("prompt", words)
                if (title.isNotEmpty()) put("name", title)
            }
            val chat = model.createChat(id, fields)
            finished = true
            if (!toSignIn) {
                if (project != null) folder.remembered?.let { model.remember(folderKey, it) }
                model.remember("newChatAgent.$id", kind)
                keptAt?.let { model.drafts[it, start.about] = null }
                model.chatStarted(start, chat)
            }
            return chat
        } catch (e: ApiException) {
            when {
                e.isUntrusted && !trusted -> untrusted = e
                // removed there since the list came
                e.code == "bad_checkout" -> {
                    val tried = folder
                    model.reloadSpaces(id)
                    if (folder == tried) folderGone()
                }
                // it expired since the list came; no chat was made
                e.code == "not_signed_in" -> {
                    reload()
                    if (account?.isOut != true) error = "$agentName isn’t signed in. Sign in on $computer: open Real, then Accounts…"
                }
                e.code == "permissions_not_accepted" ->
                    error = "Claude Code has a warning about Full Access to accept once. Start a chat with Full Access in Real on $computer, or pick Auto here: More → Permissions."
                else -> error = AppModel.describe(e)
            }
        } catch (e: kotlin.coroutines.cancellation.CancellationException) {
            throw e
        } catch (e: Exception) {
            error = AppModel.describe(e)
        } finally {
            busy = false
        }
        return null
    }

    /** Trust and Start: the folder trusted on this Space's computer, then Start once more. */
    suspend fun trust(e: ApiException): String? {
        busy = true
        error = null
        try {
            model.trust(e, kind, otherAccount, spaceId)
        } catch (x: Exception) {
            error = AppModel.describe(x)
            return null
        } finally {
            busy = false
        }
        return create(trusted = true)
    }
}

private enum class Picking { PLACE, AGENT, FOLDER }

@Composable
fun NewChatScreen(onClose: () -> Unit) {
    val model = LocalModel.current
    val scope = rememberCoroutineScope()
    val form = remember { NewChatForm(model, model.newChat ?: NewChat(), model.scope) }
    val start = form.start
    val field = remember { FocusRequester() }
    val nameField = remember { FocusRequester() }
    val focus = androidx.compose.ui.platform.LocalFocusManager.current
    var picking by remember { mutableStateOf<Picking?>(null) }
    var signingIn by remember { mutableStateOf(false) }
    var permitting by remember { mutableStateOf(false) }

    fun opened(id: String?) { if (id != null) { onClose(); model.opening = id } }
    fun go() {
        if (!form.canStart) return
        if (form.account?.isOut == true) signingIn = true else scope.launch { opened(form.create()) }
    }

    LaunchedEffect(Unit) { snapshotFlow { form.draft }.drop(1).collect(form::keep) }
    LaunchedEffect(form.spaceId, form.online) { form.load() }
    // Start turns on by itself once someone signs in on the computer
    val life = LocalLifecycleOwner.current
    LaunchedEffect(form.signedOut) { if (form.signedOut) life.repeatOnLifecycle(Lifecycle.State.RESUMED) { while (true) { delay(5_000); form.reload() } } }
    // a worktree removed there while this is open
    LaunchedEffect(form.project?.checkouts) { if (!form.folder.isOffered(form.project)) form.folderGone() }
    // an idea's message is there to read first; the keyboard comes back after a list closes
    LaunchedEffect(picking, permitting) { if (picking == null && !permitting && start.momentId == null) { delay(250); field.requestFocus() } else focus.clearFocus() }
    BackHandler(form.busy) {}

    // the iPhone's sheet, as a screen: its raised grey in the dark
    Raised {
        BoxWithConstraints(
            Modifier.fillMaxSize().background(palette.page).statusBarsPadding().navigationBarsPadding().imePadding().onPreviewKeyEvent {
                (it.type == KeyEventType.KeyDown && it.key == Key.Enter && (it.isCtrlPressed || it.isMetaPressed)).also { hit -> if (hit) go() }
            },
        ) {
            // on its side with the keyboard up: only the message fits, with Start in the bar; the rest is back without the keyboard
            val tight = maxHeight < 260.dp
            // the keyboard goes, so the reason shows
            LaunchedEffect(form.error) { if (form.error != null && tight) focus.clearFocus() }
            Column {
                Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp).heightIn(min = 60.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(Icons.close, if (form.written) "Close. Keeps the draft." else "Close", enabled = !form.busy, onClick = onClose)
                    PlaceTitle(form.space, form.project, Modifier.weight(1f), !form.busy) { picking = Picking.PLACE }
                    More(form, { form.naming = true; scope.launch { delay(100); nameField.requestFocus() } }, { permitting = true })
                    if (tight) StartButton(form, ::go)
                }
                if (start.note != null) {
                    Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp).heightIn(min = 44.dp).semantics(mergeDescendants = true) { stateDescription = "Goes with the message." }, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                        Glyph(Icons.journal, 18.dp)
                        Words(start.noteTitle.ifEmpty { "Note" }, Type.sub.copy(fontWeight = FontWeight.Medium), color = palette.secondary, lines = 1)
                    }
                    Line(20.dp)
                }
                if (form.naming) {
                    Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                        BasicTextField(
                            form.name, { form.name = it }, Modifier.weight(1f).focusRequester(nameField).semantics { contentDescription = "Name" }, !form.busy, textStyle = Type.headline.copy(color = palette.text), singleLine = true,
                            keyboardOptions = KeyboardOptions(KeyboardCapitalization.None, autoCorrectEnabled = false, imeAction = ImeAction.Next), keyboardActions = KeyboardActions { field.requestFocus() }, cursorBrush = SolidColor(palette.link),
                            decorationBox = { inner -> Box(Modifier.heightIn(min = 48.dp), Alignment.CenterStart) { if (form.name.isEmpty()) Words("Name", Type.headline, color = palette.secondary); inner() } },
                        )
                        IconButton(Icons.close, "Remove Name", enabled = !form.busy, tint = palette.secondary) { form.name = ""; form.naming = false; field.requestFocus() }
                    }
                    Line(20.dp)
                }
                val ask = if (start.note == null) "What should it do?" else "What should it do with the note?"
                BasicTextField(
                    form.prompt, { form.prompt = it }, Modifier.weight(1f).fillMaxWidth().focusRequester(field).semantics { contentDescription = "$ask The first message. Optional." }, !form.busy,
                    textStyle = Type.title.copy(color = palette.text, fontWeight = FontWeight.Normal), keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences), cursorBrush = SolidColor(palette.link),
                    decorationBox = { inner ->
                        Box(Modifier.fillMaxSize().padding(horizontal = 20.dp, vertical = 14.dp)) {
                            if (form.prompt.text.isEmpty()) Column(Modifier.clearAndSetSemantics {}, Arrangement.spacedBy(6.dp)) {
                                Words(ask, Type.title.copy(fontWeight = FontWeight.Normal), color = palette.secondary)
                                if (!largeText) Words("Or start without a message and write in the chat.", Type.sub, color = palette.secondary)
                            }
                            inner()
                        }
                    },
                )
                if (!tight) Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp), Arrangement.spacedBy(10.dp)) {
                    val error = form.error
                    (error ?: form.hint)?.let { text ->
                        Row(Modifier.fillMaxWidth().heightIn(max = 160.dp).verticalScroll(rememberScrollState()).padding(horizontal = 4.dp).semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }, Arrangement.spacedBy(8.dp)) {
                            Glyph(Icons.warning, 18.dp, if (error != null) palette.failed else palette.needs, modifier = Modifier.padding(top = 1.dp))
                            Words(text, Type.sub)
                        }
                    }
                    form.permissions?.takeIf { it != form.choice?.mode }?.let {
                        Row(Modifier.padding(horizontal = 4.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) { Glyph(Icons.hand, 18.dp); Words("${ChatPermissions.title(it)} for this chat", Type.sub, color = palette.secondary) }
                    }
                    // the largest text: the agent and the folder one under another
                    if (largeText) {
                        AgentChip(form, Modifier.fillMaxWidth()) { picking = Picking.AGENT }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.weight(1f)) { FolderChip(form) { picking = Picking.FOLDER } }
                            StartButton(form, ::go)
                        }
                    } else Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Row(Modifier.weight(1f), Arrangement.spacedBy(6.dp)) {
                            AgentChip(form, Modifier.weight(1.25f, fill = false)) { picking = Picking.AGENT }
                            FolderChip(form, Modifier.weight(1f, fill = false)) { picking = Picking.FOLDER }
                        }
                        StartButton(form, ::go)
                    }
                }
            }
        }
    }

    val close = { picking = null }
    when (picking) {
        Picking.PLACE -> PlacePicker(form.spaceId, form.projectId, close) { s, p -> form.move(s, p) }
        Picking.AGENT -> form.space?.let { AgentPicker(it, form.known, form.kind, form.account, close, form::choose) }
        Picking.FOLDER -> form.space?.let { s -> form.project?.let { p -> FolderPicker(s, p, form.kind, form.folder, close) { form.folder = it; form.error = null } } }
        null -> {}
    }
    if (permitting) form.choice?.let { c -> PermissionsPicker(form.agentName, c, form.permissions, { permitting = false }) { form.permissions = it } }
    if (signingIn) AlertDialog(
        { signingIn = false }, { TextButton({ signingIn = false; scope.launch { opened(form.create(toSignIn = true)) } }) { Words("Open Chat to Sign In", Type.headline, color = palette.link) } },
        dismissButton = { TextButton({ signingIn = false }) { Words("Cancel", Type.headline, color = palette.link) } },
        title = { Words("${form.agentName} isn’t set up", Type.title) },
        text = { Words("Its chat opens empty. Type ${AgentKind.signInCommand(form.kind)} there to sign in.${if (form.written) " Your message isn’t sent, it stays here as a draft." else ""}", Type.sub) }, containerColor = palette.menu,
    )
    form.untrusted?.let { e -> TrustDialog(e, form.kind, { form.untrusted = null }) { form.untrusted = null; scope.launch { opened(form.trust(e)) } } }
}

/** "Trust <folder>?": the agent's own question, answered here. */
@Composable
fun TrustDialog(e: ApiException, kind: String, onClose: () -> Unit, trust: () -> Unit) {
    val folder = e.path?.trimEnd('/')?.substringAfterLast('/')?.ifEmpty { null } ?: "this folder"
    AlertDialog(
        onClose, { TextButton(trust) { Words("Trust and Start", Type.headline, color = palette.link) } },
        dismissButton = { TextButton(onClose) { Words("Cancel", Type.headline, color = palette.link) } },
        title = { Words("Trust $folder?", Type.title) },
        text = { Words("${e.path.orEmpty()}\n${AgentKind.name(e.agent ?: kind)} will be able to read and run code in this folder.", Type.sub) }, containerColor = palette.menu,
    )
}

/** The project over its Space (and computer, with several). A tap picks another. */
@Composable
private fun PlaceTitle(space: Space?, project: Project?, modifier: Modifier, enabled: Boolean, pick: () -> Unit) {
    val model = LocalModel.current
    val under = listOfNotNull(space?.title, model.placeName(space?.id)).joinToString(" · ")
    Box(modifier, Alignment.Center) {
        Row(
            Modifier.clip(CircleShape).background(palette.fill).clickable(enabled, role = Role.Button, onClickLabel = "Pick another Space or project", onClick = pick)
                .clearAndSetSemantics { contentDescription = "New chat in ${project?.title ?: "General"}, $under"; role = Role.Button; onClick("Pick another Space or project") { pick(); true }; if (!enabled) disabled() }
                .heightIn(min = 48.dp).padding(horizontal = 16.dp, vertical = 4.dp),
            Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f, fill = false), horizontalAlignment = Alignment.CenterHorizontally) {
                androidx.compose.material3.Text(project?.title ?: "General", color = palette.text, style = Type.headline, maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
                Row(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
                    Dot(palette.space(space?.id, model.spaces), 7.dp)
                    Words(under, Type.small, color = palette.secondary, lines = 1)
                }
            }
            Glyph(Icons.chevronDown, 14.dp)
        }
    }
}

@Composable
private fun More(form: NewChatForm, addName: () -> Unit, permissions: () -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        IconButton(Icons.more, "More", enabled = !form.busy) { open = true }
        val now = form.permissions ?: form.choice?.mode
        Menu(
            open, { open = false },
            listOfNotNull(
                MenuItem(if (form.naming) "Edit Name" else "Add a Name", Icons.pencil, run = addName),
                if (form.choice == null) null else MenuItem("Permissions: ${now?.let(ChatPermissions::title) ?: "As set in ${form.agentName}"}", Icons.hand, run = permissions),
            ) + if (form.written) listOf(null, MenuItem("Discard Draft", Icons.trash, danger = true, run = form::discard)) else emptyList(),
        )
    }
}

/** A value over the keyboard: what it is now, and a line that says more. A tap opens its list. */
@Composable
private fun Chip(name: String, title: String, detail: String?, warning: Boolean, picks: Boolean, enabled: Boolean, modifier: Modifier, icon: @Composable () -> Unit, onClick: () -> Unit) = Row(
    modifier.clip(CircleShape).background(palette.fill).clickable(picks && enabled, role = Role.Button, onClick = onClick)
        .clearAndSetSemantics { contentDescription = listOfNotNull("$name: $title", detail).joinToString(", "); if (picks) { role = Role.Button; onClick("Pick another") { onClick(); true }; if (!enabled) disabled() } }
        .heightIn(min = 50.dp).padding(start = if (largeText) 18.dp else 11.dp, end = 14.dp, top = 5.dp, bottom = 5.dp),
    Arrangement.spacedBy(7.dp), Alignment.CenterVertically,
) {
    if (!largeText) icon()
    Column {
        Words(title, Type.sub.copy(fontWeight = FontWeight.SemiBold), lines = 1)
        if (detail != null) androidx.compose.material3.Text(detail, color = if (warning) palette.needsText else palette.secondary, style = Type.small, maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
    }
}

@Composable
private fun AgentChip(form: NewChatForm, modifier: Modifier = Modifier, pick: () -> Unit) {
    val a = form.account
    val out = a?.isOut == true
    val detail = if (out) (if (a.signsInInChat) "Not set up" else "Not signed in") else a?.who
    Chip("Agent", form.agentName, detail, out, form.picksAgent, !form.busy, modifier, { AgentMark(form.kind) }, pick)
}

/** General has one folder to run in, so there is nothing to pick. */
@Composable
private fun FolderChip(form: NewChatForm, modifier: Modifier = Modifier, pick: () -> Unit) {
    val project = form.project ?: return
    val label = FolderLabel(form.folder, project, form.space)
    Chip("Runs in", label.title, label.chip.takeIf { !largeText }, false, true, !form.busy, modifier, { Glyph(label.icon, 18.dp) }, pick)
}

@Composable
private fun StartButton(form: NewChatForm, start: () -> Unit) {
    val on = form.canStart || form.busy
    Box(
        Modifier.size(50.dp).clip(CircleShape).background(if (on) palette.accent else palette.fill).clickable(form.canStart, role = Role.Button, onClick = start)
            .semantics { contentDescription = if (form.busy) "Starting" else "Start the chat in ${form.project?.title ?: form.space?.title ?: "the Space"}" },
        Alignment.Center,
    ) { if (form.busy) CircularProgressIndicator(Modifier.size(20.dp), Color.White, 2.dp) else Glyph(Icons.arrowUp, 22.dp, if (on) Color.White else palette.secondary) }
}
