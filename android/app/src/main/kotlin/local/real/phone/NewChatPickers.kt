// The lists New chat opens (ios/Real/NewChatPickers.swift): where the chat belongs, its agent and account, the folder it
// runs in, what it may do. One tap picks and closes; what is picked now has the check mark.
package local.real.phone

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import realkit.Account
import realkit.AgentKind
import realkit.ChatOrder
import realkit.ChatPermissions
import realkit.Project
import realkit.RunFolder
import realkit.Space
import realkit.Worktree
import realkit.accounts
import realkit.detail
import realkit.isOut
import realkit.signsInInChat
import realkit.who

/** A sheet from the bottom with a title; a drag or a tap beside it closes it. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Sheet(title: String, onClose: () -> Unit, tall: Boolean = false, content: @Composable ColumnScope.() -> Unit) {
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = !tall)
    ModalBottomSheet(onClose, sheetState = state, containerColor = if (palette.dark) palette.card else palette.ground) {
        // at half height the keyboard would cover what a search finds
        val typing = WindowInsets.ime.getBottom(LocalDensity.current) > 0
        LaunchedEffect(typing) { if (typing) state.expand() }
        Raised {
            Column(if (tall) Modifier.fillMaxHeight() else Modifier) {
                Words(title, Type.title, Modifier.padding(horizontal = 20.dp).padding(bottom = 12.dp).semantics { heading() })
                content()
            }
        }
    }
}

private fun LazyListScope.head(text: String) = item("head:$text") { Words(text, Type.sub.copy(fontWeight = FontWeight.SemiBold), Modifier.padding(start = 20.dp, end = 20.dp, top = 16.dp, bottom = 8.dp).semantics { heading() }, palette.secondary) }
private fun LazyListScope.foot(text: String) = item("foot:$text") { Words(text, Type.note, Modifier.padding(horizontal = 20.dp, vertical = 8.dp), palette.secondary) }

private fun <T> LazyListScope.rows(items: List<T>, key: (T) -> String, row: @Composable (T) -> Unit) = itemsIndexed(items, { _, x -> key(x) }) { i, x ->
    Column(Modifier.padding(horizontal = 16.dp).clip(cardShape(i == 0, i == items.size - 1)).background(palette.card)) {
        if (i > 0) Line(if (largeText) 14.dp else 50.dp)
        row(x)
    }
}

/** An icon, a name with a line under it, when it was used, the check mark. */
@Composable
private fun PickRow(title: String, on: Boolean, detail: String? = null, more: String? = null, trailing: String = "", whole: Boolean = false, warning: Boolean = false, icon: @Composable () -> Unit, pick: () -> Unit) = Row(
    Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = pick).semantics(mergeDescendants = true) { selected = on }.heightIn(min = 52.dp).padding(horizontal = 14.dp, vertical = 9.dp),
    Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
) {
    if (!largeText) Box(Modifier.width(24.dp), Alignment.Center) { icon() }
    Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
        androidx.compose.material3.Text(title, color = palette.text, style = Type.body, maxLines = if (largeText) 2 else 1, overflow = if (largeText) TextOverflow.Ellipsis else TextOverflow.MiddleEllipsis)
        if (!detail.isNullOrEmpty()) Words(detail, Type.note, color = if (warning) palette.needsText else palette.secondary, lines = if (whole) Int.MAX_VALUE else if (largeText || warning) 2 else 1)
        if (more != null) Words(more, Type.note, color = palette.secondary)
    }
    if (trailing.isNotEmpty()) Words(trailing, Type.sub, color = palette.secondary, lines = 1)
    // its place is kept, so the times stand in one column
    Glyph(Icons.check, 20.dp, if (on) palette.link else Color.Transparent)
}

/** A Space's projects under a row of the Spaces; typing searches the projects of all of them. */
@Composable
fun PlacePicker(spaceId: String?, projectId: String?, onClose: () -> Unit, pick: (String, String?) -> Unit) {
    val model = LocalModel.current
    val now = LocalNow.current
    val spaces = model.spaces.filter { !it.isOther }
    var open by remember { mutableStateOf(spaceId) }
    var query by remember { mutableStateOf("") }
    val sort = ChatOrder.ProjectSort.entries.firstOrNull { it.name == model.projectSort } ?: ChatOrder.ProjectSort.RECENT

    /** In the order the Space's own screen has them; a project whose folder is gone cannot start a chat. */
    fun projects(s: Space): List<String?> {
        val there = s.projects.orEmpty().map { it.id }
        return listOf(null) + ChatOrder.spaceProjects(there, model.live.filter { it.spaceId == s.id }, sort) { s.projectTitle(it) }.filter { it != null && it in there }
    }

    @Composable
    fun row(s: Space, p: String?) = PickRow(
        s.projectTitle(p), s.id == spaceId && p == projectId, "Not about one project".takeIf { p == null },
        trailing = ago(model.live.filter { it.spaceId == s.id && it.projectId == p }.mapNotNull { it.lastActive }.maxOrNull(), now), icon = { Glyph(if (p == null) Icons.inbox else Icons.folder, 22.dp) },
    ) { pick(s.id, p); onClose() }

    Sheet("New Chat In", onClose, tall = true) {
        SearchField(query, { query = it }, Modifier.padding(horizontal = 16.dp), "Find a project")
        val q = query.trim()
        val hits = if (q.isEmpty()) emptyList() else spaces.map { s -> s to projects(s).filter { ChatOrder.match(q, listOf(s.title, s.projectTitle(it)), emptyList()) > 0 } }.filter { it.second.isNotEmpty() }
        if (q.isNotEmpty() && hits.isEmpty()) return@Sheet Empty(Icons.search, "No results for “$q”", "Check the spelling or try other words.", Modifier.imePadding())
        if (q.isEmpty() && spaces.size > 1) Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(top = 8.dp), Arrangement.spacedBy(8.dp)) {
            for (s in spaces) SpaceChip(s.title, palette.space(s.id, model.spaces), s.id == open, Modifier.alpha(if (model.readyFor(s.id)) 1f else 0.5f)) { open = s.id }
        }
        LazyColumn(Modifier.weight(1f).imePadding(), contentPadding = PaddingValues(top = 8.dp, bottom = 32.dp)) {
            if (q.isNotEmpty()) for ((s, list) in hits) {
                head(listOfNotNull(s.title, model.placeName(s.id)).joinToString(" · "))
                rows(list, { "${s.id}/$it" }) { row(s, it) }
            } else spaces.firstOrNull { it.id == open }?.let { s ->
                rows(projects(s), { "${s.id}/$it" }) { row(s, it) }
                model.placeName(s.id)?.let { foot(if (model.readyFor(s.id)) "On $it." else "$it is offline.") }
            }
        }
    }
}

/** The agents this Space's computer has, each with its accounts: the Space's own, and the others for this one chat. */
@Composable
fun AgentPicker(space: Space, known: List<Account>, kind: String, account: Account?, onClose: () -> Unit, pick: (String, Account?) -> Unit) {
    val kinds = space.agentKinds
    // an agent with several accounts lists them under its name; the others are a row each
    val several = kinds.filter { space.accounts(it, known).size > 1 }
    fun problem(a: Account) = if (a.signsInInChat) "Not set up: sign in inside its chat" else if (a.problem == "expired") "Signed out: sign in on the computer" else "Not signed in: sign in on the computer"
    Sheet("Agent", onClose) {
        LazyColumn(contentPadding = PaddingValues(bottom = 32.dp)) {
            for (k in several) {
                head(AgentKind.name(k))
                val list = space.accounts(k, known)
                rows(list.withIndex().toList(), { "$k/${it.index}" }) { (i, a) ->
                    val line = if (a.isOut) problem(a) else listOfNotNull(a.detail, "This Space".takeIf { i == 0 }).joinToString(" · ")
                    PickRow(a.who ?: "Default account", k == kind && a.id == account?.id, line, whole = true, warning = a.isOut, icon = { AgentMark(k) }) { pick(k, a); onClose() }
                }
                if (k == several.last()) foot("Another account is for this chat only. New chats in ${space.title} go on starting on its own.")
            }
            val rest = kinds - several.toSet()
            if (several.isNotEmpty() && rest.isNotEmpty()) head("Other Agents")
            rows(rest, { it }) { k ->
                val a = space.accounts?.get(k)
                PickRow(AgentKind.name(k), k == kind, a?.let { if (it.isOut) problem(it) else it.who }, warning = a?.isOut == true, icon = { AgentMark(k) }) { pick(k, a); onClose() }
            }
        }
    }
}

/** Where the chat runs: the main copy, the project's or the Space's folder, each with what it means; under them the other
 * worktrees, the ones used last first, with a search when there are many. */
@Composable
fun FolderPicker(space: Space, project: Project, kind: String, folder: RunFolder, onClose: () -> Unit, pick: (RunFolder) -> Unit) {
    val model = LocalModel.current
    val now = LocalNow.current
    var query by remember { mutableStateOf("") }
    val all = Worktree.list(project, model.agents.filter { it.spaceId == space.id && it.projectId == project.id })
    val q = query.trim()
    val hits = if (q.isEmpty()) all else all.filter { it.matches(q) }
    val many = all.size > 6
    fun choose(f: RunFolder) { pick(f); onClose() }
    Sheet("Runs In", onClose, tall = many) {
        if (many) SearchField(query, { query = it }, Modifier.padding(horizontal = 16.dp), "Find a worktree or branch")
        if (q.isNotEmpty() && hits.isEmpty()) return@Sheet Empty(Icons.search, "No results for “$q”", "Check the spelling or try other words.", Modifier.imePadding())
        LazyColumn(Modifier.imePadding(), contentPadding = PaddingValues(top = 8.dp, bottom = 32.dp)) {
            if (q.isEmpty()) rows(RunFolder.fixed(project), { it.saved }) { f ->
                val label = FolderLabel(f, project, space)
                PickRow(label.title, f == folder, label.path, label.means(kind), icon = { Glyph(label.icon, 22.dp) }) { choose(f) }
            }
            if (hits.isNotEmpty()) {
                head(if (q.isEmpty()) "Worktrees · ${all.size}" else "Worktrees")
                rows(hits, { it.checkout.path }) { w ->
                    val f = RunFolder.Worktree(w.checkout.path)
                    PickRow(w.checkout.name, f == folder, w.checkout.branch, trailing = ago(w.lastUsed, now), icon = { Glyph(Icons.branch, 22.dp) }) { choose(f) }
                }
                if (q.isEmpty()) foot("Copies of the repository on their own branches. A worktree is picked for this chat only.")
            }
        }
    }
}

/** Ask, Auto or Full Access, for this chat; the computer's default is ticked until then. */
@Composable
fun PermissionsPicker(agent: String, choice: ChatPermissions.ForAgent, picked: String?, onClose: () -> Unit, pick: (String?) -> Unit) = Sheet("Permissions", onClose) {
    val now = picked ?: choice.mode
    LazyColumn(contentPadding = PaddingValues(bottom = 32.dp)) {
        rows((if (choice.mode == null) listOf(null) else emptyList()) + choice.modes, { it ?: "usual" }) { m ->
            PickRow(m?.let(ChatPermissions::title) ?: "As set in $agent", now == m, m?.let(ChatPermissions::hint), icon = { Glyph(Icons.hand, 22.dp) }) { pick(m.takeIf { it != choice.mode }); onClose() }
        }
    }
}

/** A folder in words: in the list and on New chat's button. */
class FolderLabel(private val folder: RunFolder, private val project: Project?, private val space: Space?) {
    private val copy = folder.checkout(project)
    private val inGit = !project?.checkouts.isNullOrEmpty()

    val title = when (folder) { RunFolder.Main -> "Main copy"; RunFolder.ProjectFolder -> "Project folder"; RunFolder.Root -> "Space folder"; is RunFolder.Worktree -> copy?.name ?: "Worktree" }
    /** In a sentence: the copy by its folder's name. */
    val short = copy?.name ?: title
    /** Under the title on the button. */
    val chip = when (folder) { RunFolder.Main -> copy?.name; RunFolder.ProjectFolder -> project?.title; RunFolder.Root -> space?.title; is RunFolder.Worktree -> copy?.branch ?: "Worktree" }.orEmpty()
    val path = when (folder) {
        RunFolder.Main, is RunFolder.Worktree -> listOfNotNull(copy?.name, copy?.branch).joinToString(" · ")
        RunFolder.ProjectFolder -> shortPath(project?.path) ?: space?.root?.let { "${shortPath(it)}/${project?.id.orEmpty()}" }
        RunFolder.Root -> shortPath(space?.root)
    }
    val icon: ImageVector = when (folder) { RunFolder.Main -> Icons.box; RunFolder.ProjectFolder -> Icons.folder; RunFolder.Root -> Icons.layers; is RunFolder.Worktree -> Icons.branch }

    /** What it is for, and what the agent reads there. */
    fun means(kind: String): String {
        val codex = kind == "codex" && inGit
        return when (folder) {
            RunFolder.Main, is RunFolder.Worktree -> "The repository itself, with its instructions for agents."
            RunFolder.ProjectFolder -> if (!inGit) "The agent sees this project’s files." else if (codex) "Holds all the copies. Codex won’t read the repository’s AGENTS.md here." else "Holds all the copies, for work across them."
            RunFolder.Root -> if (codex) "For work across projects. Codex won’t read the repository’s AGENTS.md here." else "For work across projects."
        }
    }
}

/** An agent's small mark, as the computer draws it: grey, as colour means status. */
@Composable
fun AgentMark(kind: String, tint: Color = palette.secondary) {
    val density = androidx.compose.ui.platform.LocalDensity.current
    @Composable
    fun sign(text: String, size: Int, mono: Boolean) =
        androidx.compose.material3.Text(text, Modifier.clearAndSetSemantics {}, tint, fontSize = (size / density.fontScale).sp, fontWeight = FontWeight.Bold, fontFamily = if (mono) FontFamily.Monospace else null, maxLines = 1, softWrap = false)
    if (kind == "codex") return sign(">_", 13, true)
    if (kind !in setOf("antigravity", "qwen", "kimi", "opencode")) return sign("✻", 17, false)
    Canvas(Modifier.size(17.dp)) {
        val p = Path()
        fun lines(vararg at: Float, close: Boolean = false) {
            at.toList().chunked(2).forEachIndexed { i, (x, y) -> if (i == 0) p.moveTo(x, y) else p.lineTo(x, y) }
            if (close) p.close()
        }
        when (kind) {
            "antigravity" -> { p.moveTo(1f, 13f); p.cubicTo(5f, 13f, 5f, 3f, 8f, 3f); p.cubicTo(11f, 3f, 11f, 13f, 15f, 13f) }
            "qwen" -> {
                lines(8f, 1.5f, 13.6f, 4.75f, 13.6f, 11.25f, 8f, 14.5f, 2.4f, 11.25f, 2.4f, 4.75f, close = true)
                lines(8f, 8f, 8f, 14.5f); lines(8f, 8f, 13.6f, 4.75f); lines(8f, 8f, 2.4f, 4.75f)
            }
            "opencode" -> { lines(3.5f, 2.5f, 12.5f, 2.5f, 12.5f, 13.5f, 3.5f, 13.5f, close = true); lines(6.5f, 13.5f, 6.5f, 8.5f, 9.5f, 8.5f, 9.5f, 13.5f) }
            else -> { lines(3.5f, 2f, 3.5f, 14f); lines(12.5f, 2.5f, 3.5f, 9.5f); lines(7f, 7f, 12.5f, 13.5f) }
        }
        scale(size.width / 16f, androidx.compose.ui.geometry.Offset.Zero) { drawPath(p, tint, style = Stroke(1.7f, cap = StrokeCap.Round, join = StrokeJoin.Round)) }
    }
}

/** A Space in a row of chips, 36 high in a 48 dp target. */
@Composable
fun SpaceChip(title: String, accent: Color?, on: Boolean, modifier: Modifier = Modifier, extra: @Composable () -> Unit = {}, pick: () -> Unit) = Box(
    modifier.heightIn(min = 48.dp).clip(CircleShape).clickable(role = Role.Tab, onClick = pick).semantics { selected = on }, Alignment.Center,
) {
    Row(Modifier.heightIn(min = 36.dp).background(if (on) palette.text else palette.card, CircleShape).padding(horizontal = 14.dp, vertical = 6.dp), Arrangement.spacedBy(7.dp), Alignment.CenterVertically) {
        if (accent != null) Dot(accent, 8.dp)
        Words(title, Type.sub.copy(fontWeight = FontWeight.SemiBold), color = if (on) palette.ground else palette.text, lines = 1)
        extra()
    }
}
