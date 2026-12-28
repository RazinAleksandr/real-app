// Several computers (ios/Real/Machines.swift, MachinesView.swift): what the lists say about a chat's or a Space's
// computer, and Settings → Computers with Rename, Remove and Add Computer….
package local.real.phone

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import realkit.MachineId
import realkit.words

/** What the lists show about a computer: its name, whether it answers now, and that in words. */
data class MachineInfo(val name: String, val online: Boolean, val status: String)

/** One of the demo's stand-ins of debug builds: Research on a second computer, Personal on a third that is offline. */
class DemoMachine(val space: String, val suffix: String, val info: MachineInfo) {
    companion object {
        val MORE = listOf(
            DemoMachine("research", "~HoMeLaB0", MachineInfo("homelab", true, "Online")),
            DemoMachine("personal", "~CoDeR000", MachineInfo("coder-ws", false, "Offline · last seen 2h ago")),
        )
    }
}

fun Machine.words(now: Long) = (if (relay == null) null else status).words(problem, lastSeen?.let { ago(it.toDouble(), now) })

/** More than one computer: the lists name each Space's. */
val AppModel.manyMachines get() = if (demo != null) demoMachines.isNotEmpty() else machines.size > 1

/** How many computers, and how many answer now. */
val AppModel.machineCount: Pair<Int, Int> get() = if (demo != null) 1 + demoMachines.size to 1 + demoMachines.count { it.info.online } else machines.size to machines.count { it.ready }

/** The computer of a chat's or Space's id; null with one computer. */
fun AppModel.machineInfo(id: String?): MachineInfo? {
    if (!manyMachines) return null
    if (demo == null) return machine(id)?.let { MachineInfo(it.name, it.ready, "") }
    val suffix = id?.let(MachineId::machine)?.let { "~$it" }
    return demoMachines.firstOrNull { it.suffix == suffix }?.info ?: MachineInfo(computerName, true, "Online")
}

/** A row or a card of a computer that is offline is dimmed. */
@Composable
fun Modifier.dimmed(id: String) = if (LocalModel.current.machineInfo(id)?.online == false) alpha(0.5f) else this

@Composable
fun ComputersScreen(go: (Route) -> Unit, back: () -> Unit) = SettingsPage("Computers", back) {
    val model = LocalModel.current
    val now = LocalNow.current
    var renaming by remember { mutableStateOf<Machine?>(null) }
    var removing by remember { mutableStateOf<Machine?>(null) }

    @Composable
    fun row(name: String, status: String, online: Boolean, m: Machine?) {
        var open by remember { mutableStateOf(false) }
        Box {
            Row(
                Modifier.fillMaxWidth().then(if (m == null) Modifier else Modifier.clickable(onClickLabel = "Rename or remove", role = Role.Button) { open = true })
                    .semantics(mergeDescendants = true) {}.heightIn(min = 64.dp).padding(horizontal = 16.dp, vertical = 10.dp),
                Arrangement.spacedBy(14.dp), Alignment.CenterVertically,
            ) {
                Dot(if (online) palette.open else palette.faint, 9.dp)
                Column(Modifier.weight(1f)) {
                    Words(name, Type.body.copy(fontWeight = FontWeight.Medium), lines = 2)
                    Words(status, Type.sub, color = palette.secondary)
                }
                if (m != null) Glyph(Icons.more, 20.dp)
            }
            if (m != null) Box(Modifier.align(Alignment.BottomEnd).padding(end = 12.dp)) {
                Menu(open, { open = false }, listOf(MenuItem("Rename…", Icons.pencil) { renaming = m }, MenuItem("Remove…", Icons.trash, danger = true) { removing = m }))
            }
        }
    }
    val rows: List<@Composable () -> Unit> =
        if (model.demo != null) listOf<@Composable () -> Unit>({ row(model.computerName, "Online", true, null) }) + model.demoMachines.map { { row(it.info.name, it.info.status, it.info.online, null) } }
        else model.machines.map { m -> { row(m.name, m.words(now), m.ready, m) } }
    Group(null, "Tap a computer to rename or remove it. Each one is reached through the relay, end-to-end encrypted.", *rows.toTypedArray())
    Group(null, null, { SettingRow(Icons.plus, "Add Computer…", enabled = model.demo == null) { go(Page.AddComputer) } })

    renaming?.let { m -> Rename(m.name, { renaming = null }) { model.rename(m, it) } }
    removing?.let { m ->
        Ask(
            "Remove ${m.name}?", "This phone stops reaching ${m.name}. Remove the phone there too: on that computer, + → Connect iPhone… lists the paired phones.", "Remove",
            { removing = null }, danger = true,
        ) { removing = null; model.remove(m) }
    }
}

@Composable
private fun Rename(name: String, onClose: () -> Unit, rename: (String) -> Unit) {
    var text by remember { mutableStateOf(TextFieldValue(name, TextRange(0, name.length))) }
    val field = remember { FocusRequester() }
    val done = { rename(text.text); onClose() }
    LaunchedEffect(Unit) { field.requestFocus() }
    AlertDialog(
        onClose, { TextButton(done) { Words("Rename", Type.headline, color = palette.link) } },
        dismissButton = { TextButton(onClose) { Words("Cancel", Type.headline, color = palette.link) } },
        title = { Words("Rename Computer", Type.title) }, containerColor = palette.menu,
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Words("The name shows next to its Spaces on this phone.", Type.sub)
                OutlinedTextField(
                    text, { text = it }, Modifier.fillMaxWidth().focusRequester(field).semantics { contentDescription = "Name" }, textStyle = Type.body, singleLine = true,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), keyboardActions = KeyboardActions { done() },
                )
            }
        },
    )
}

/** The pairing screen for one more computer; it closes once it is paired. */
@Composable
fun AddComputerScreen(back: () -> Unit) {
    val model = LocalModel.current
    var started by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) { if (!model.pairing) model.pairError = null }
    LaunchedEffect(model.pairing) { if (model.pairing) started = true else if (started) { started = false; if (model.pairError == null) back() } }
    PairScreen(onClose = back)
}
