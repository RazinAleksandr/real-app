// New Space and New project (ios/Real/NewSpaceView.swift). A Space is a name and a folder on the computer; the folder
// follows the name until you change it. A refusal shows in the computer's own words.
package local.real.phone

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import realkit.ApiException
import realkit.MachineId
import realkit.NewSpace

@Composable
private fun Input(value: String, onValue: (String) -> Unit, name: String, hint: String, style: TextStyle, modifier: Modifier = Modifier, caps: Boolean = false, done: () -> Unit) = BasicTextField(
    value, onValue, modifier.fillMaxWidth().semantics { contentDescription = name }, textStyle = style.copy(color = palette.text), singleLine = true, cursorBrush = SolidColor(palette.link),
    keyboardOptions = KeyboardOptions(if (caps) KeyboardCapitalization.Sentences else KeyboardCapitalization.None, autoCorrectEnabled = caps, imeAction = ImeAction.Done), keyboardActions = KeyboardActions { done() },
    decorationBox = { inner -> Box(Modifier.heightIn(min = 52.dp), Alignment.CenterStart) { if (value.isEmpty()) Words(hint, style, color = palette.faint, lines = 1); inner() } },
)

@Composable
private fun Refusal(text: String, modifier: Modifier = Modifier) = Row(modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }, Arrangement.spacedBy(8.dp)) {
    Glyph(Icons.warning, 18.dp, palette.failed)
    Words(text, Type.sub, color = palette.failed)
}

/** `open`: the new Space, or the one that already has the folder. */
@Composable
fun NewSpaceScreen(onClose: () -> Unit, open: (String) -> Unit) {
    val model = LocalModel.current
    val scope = rememberCoroutineScope()
    val field = remember { FocusRequester() }
    var name by rememberSaveable { mutableStateOf("") }
    var folder by rememberSaveable { mutableStateOf("") }
    /** Typed or picked: it no longer follows the name. */
    var folderSet by rememberSaveable { mutableStateOf(false) }
    var on by rememberSaveable { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    /** The Space that already has this folder. */
    var existing by remember { mutableStateOf<String?>(null) }
    val machine = model.machines.firstOrNull { it.id == on } ?: model.machines.firstOrNull()
    fun here(id: String) = model.demo != null || model.machine(id) === machine
    val roots = model.spaces.filter { !it.isOther && here(it.id) }.mapNotNull { it.root }
    val can = name.isNotBlank() && folder.isNotBlank() && !busy && (model.demo != null || machine?.ready == true)
    LaunchedEffect(Unit) { delay(250); field.requestFocus() }
    BackHandler(busy) {}

    fun setFolder(f: String) {
        folder = f
        // emptied, it follows again
        folderSet = f.isNotEmpty() && f != NewSpace.folder(name, roots)
        error = null
        existing = null
    }

    fun create() {
        if (!can) return
        busy = true
        scope.launch {
            try {
                if (model.maySend()) { val id = model.createSpace(name, folder, machine); onClose(); open(id) }
            } catch (e: kotlin.coroutines.cancellation.CancellationException) {
                throw e
            } catch (e: Exception) {
                error = AppModel.describe(e)
                existing = MachineId.add((e as? ApiException)?.spaceId, machine?.suffix)
            }
            busy = false
        }
    }

    Raised {
        Column(Modifier.fillMaxSize().background(palette.ground).navigationBarsPadding().imePadding()) {
            TopBar("New Space", null)
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 24.dp)) {
                @Composable
                fun title(text: String) = Words(text, Type.sub.copy(fontWeight = FontWeight.SemiBold), Modifier.padding(start = 4.dp, top = 18.dp, bottom = 8.dp).semantics { heading() }, palette.secondary)
                if (model.machines.size > 1 && model.demo == null) {
                    title("Where")
                    Card {
                        model.machines.forEachIndexed { i, m ->
                            if (i > 0) Line(14.dp)
                            Row(Modifier.fillMaxWidth().clickable(role = Role.RadioButton) { on = m.id }.semantics { selected = m === machine }.heightIn(min = 52.dp).padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                                Words(if (m.ready) m.name else "${m.name} · offline", Type.body, Modifier.weight(1f), lines = 1)
                                if (m === machine) Glyph(Icons.check, 20.dp, palette.link)
                            }
                        }
                    }
                }
                title("Name")
                Card { Input(name, { name = it; if (!folderSet) { folder = NewSpace.folder(it, roots); error = null; existing = null } }, "Name", "Acme", Type.body, Modifier.focusRequester(field).padding(horizontal = 14.dp), caps = true, done = ::create) }
                title("Folder")
                Card { Input(folder, ::setFolder, "Folder", "~/work/acme", Type.body.copy(fontFamily = FontFamily.Monospace), Modifier.padding(horizontal = 14.dp), done = ::create) }
                Words("A folder on ${if (model.demo != null) model.computerName else machine?.name ?: model.computerName}; Real makes it if it isn’t there. Its folders become the Space’s projects.", Type.note, Modifier.padding(horizontal = 4.dp, vertical = 8.dp), palette.secondary)
                error?.let { text ->
                    Card(Modifier.padding(top = 8.dp)) {
                        Refusal(text, Modifier.padding(14.dp))
                        model.space(existing)?.let { s -> Line(14.dp); Words("Open ${s.title}", Type.body, Modifier.fillMaxWidth().clickable(role = Role.Button) { onClose(); open(s.id) }.padding(14.dp), palette.link) }
                    }
                }
                val found = NewSpace.suggestions(model.agents.filter { here(it.id) }, roots)
                if (found.isNotEmpty()) {
                    title("Folders of chats outside your Spaces")
                    Card {
                        found.forEachIndexed { i, s ->
                            if (i > 0) Line(14.dp)
                            Column(
                                Modifier.fillMaxWidth().clickable(onClickLabel = "Use this folder", role = Role.Button) { folder = s.path; folderSet = true; error = null; existing = null; if (name.isBlank()) name = s.title }
                                    .heightIn(min = 52.dp).padding(horizontal = 14.dp, vertical = 9.dp), Arrangement.spacedBy(2.dp),
                            ) {
                                Words(s.path, Type.body.copy(fontFamily = FontFamily.Monospace), lines = 2)
                                Words(listOfNotNull(plural(s.chats, "chat"), plural(s.projects, "project").takeIf { s.projects > 0 }).joinToString(" · "), Type.small, color = palette.secondary)
                            }
                        }
                    }
                }
            }
            Row(Modifier.fillMaxWidth().padding(16.dp), Arrangement.spacedBy(12.dp)) {
                MainButton("Cancel", Modifier.weight(1f), quiet = true, onClick = onClose)
                MainButton("Create", Modifier.weight(1f), busy = busy, enabled = can || busy, onClick = ::create)
            }
        }
    }
}

/** A name field at the top of a Space's projects. Create makes the folder in the Space's folder; the project then stands
 * in the list. `done`: its id, or null when it was put away. */
@Composable
fun NewProjectField(spaceId: String, done: (String?) -> Unit) {
    val model = LocalModel.current
    val scope = rememberCoroutineScope()
    val field = remember { FocusRequester() }
    var name by rememberSaveable { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) { delay(100); field.requestFocus() }

    fun create() {
        if (name.isBlank()) return done(null)
        if (busy) return
        busy = true
        scope.launch {
            try {
                if (model.maySend()) done(model.createProject(spaceId, name.trim()))
            } catch (e: kotlin.coroutines.cancellation.CancellationException) {
                throw e
            } catch (e: Exception) {
                error = AppModel.describe(e)
            }
            busy = false
        }
    }
    Column(Modifier.fillMaxWidth().padding(start = 14.dp, end = 4.dp, top = 4.dp, bottom = 12.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            if (!largeText) Glyph(Icons.folder, 24.dp)
            Input(name, { name = it; error = null }, "Project name", "Project name", Type.body, Modifier.weight(1f).focusRequester(field), done = ::create)
            if (busy) CircularProgressIndicator(Modifier.padding(14.dp).size(20.dp), palette.secondary, 2.dp) else {
                TextButton(::create, enabled = name.isNotBlank()) { Words("Create", Type.headline, color = if (name.isNotBlank()) palette.link else palette.faint) }
                IconButton(Icons.close, "Cancel", tint = palette.secondary) { done(null) }
            }
        }
        val root = shortPath(model.space(spaceId)?.root)
        error?.let { Refusal(it) } ?: root?.let { Words("$it/${name.trim().ifEmpty { "…" }}", Type.note.copy(fontFamily = FontFamily.Monospace), color = palette.secondary, lines = 2) }
    }
}
