// Settings and its pages (ios/Real/SettingsView.swift, AboutView.swift, Consent.swift): how the app looks and opens
// chats, the computers, what it may send, and what it says about itself. On the iPhone they are one sheet, so they are
// raised in the dark; here each is a page of the stack, and Back returns.
package local.real.phone

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.navigation3.runtime.EntryProviderScope
import androidx.navigation3.runtime.NavKey
import kotlinx.serialization.Serializable
import realkit.FeedbackMail
import realkit.TourRecord

/** A page of Settings: over the tabs, without their bar. */
@Serializable
sealed interface Page : Route {
    @Serializable data object Settings : Page
    @Serializable data object Computers : Page
    @Serializable data object AddComputer : Page
    @Serializable data object Ai : Page
    @Serializable data object About : Page
    @Serializable data class License(val title: String, val file: String) : Page
}

/** `close`: all of Settings, for the tour and the lists under it. */
fun EntryProviderScope<NavKey>.settingsPages(go: (Route) -> Unit, back: () -> Unit, close: () -> Unit) {
    entry<Page.Settings> { SettingsScreen(go, back) }
    entry<Page.Computers> { ComputersScreen(go, back) }
    entry<Page.AddComputer> { AddComputerScreen(back) }
    entry<Page.Ai> { AiScreen(back) }
    entry<Page.About> { AboutScreen(go, back, close) }
    entry<Page.License> { LicenseScreen(it, back) }
}

@Composable
fun SettingsPage(title: String, onBack: () -> Unit, content: @Composable ColumnScope.() -> Unit) = Raised {
    Column(Modifier.fillMaxSize().background(palette.ground).navigationBarsPadding()) {
        TopBar(title, onBack)
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 24.dp), content = content)
    }
}

/** A group of rows in a card, with its name over it and a note under it. */
@Composable
fun Group(title: String? = null, note: String? = null, vararg rows: (@Composable () -> Unit)?) {
    if (title != null) Words(title, Type.headline, Modifier.padding(start = 16.dp, end = 16.dp, top = 22.dp, bottom = 8.dp).semantics { heading() }, palette.secondary)
    Card(if (title == null) Modifier.padding(top = 18.dp) else Modifier) {
        rows.filterNotNull().forEachIndexed { i, row ->
            if (i > 0) Line(if (largeText) 16.dp else 54.dp)
            row()
        }
    }
    if (note != null) Words(note, Type.note, Modifier.padding(horizontal = 16.dp, vertical = 8.dp), palette.secondary)
}

/** A name and its switch; the whole row is the switch. */
@Composable
fun SwitchRow(title: String, on: Boolean, enabled: Boolean = true, change: (Boolean) -> Unit) = Row(
    Modifier.fillMaxWidth().toggleable(on, enabled, Role.Switch, onValueChange = change).heightIn(min = 56.dp).padding(horizontal = 16.dp, vertical = 8.dp),
    Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
) {
    Words(title, Type.body, Modifier.weight(1f))
    Switch(on, null, enabled = enabled, colors = SwitchDefaults.colors(
        checkedTrackColor = palette.open, checkedThumbColor = Color.White, checkedBorderColor = palette.open,
        disabledCheckedTrackColor = palette.open.copy(alpha = 0.5f), disabledCheckedThumbColor = Color.White,
    ))
}

/** A row: its icon, its name, its state, and the mark of what a tap does. Without a state and a mark it is a link. */
@Composable
fun SettingRow(icon: ImageVector?, title: String, state: String? = null, mark: ImageVector? = null, stateColor: Color = palette.secondary, picture: (@Composable () -> Unit)? = null, label: String? = null, enabled: Boolean = true, onClick: () -> Unit) {
    val big = largeText
    Row(
        Modifier.fillMaxWidth().clickable(enabled, label, Role.Button, onClick = onClick).heightIn(min = 54.dp).padding(horizontal = 16.dp, vertical = 10.dp),
        Arrangement.spacedBy(if (big) 10.dp else 16.dp), Alignment.CenterVertically,
    ) {
        val ink = if (enabled) palette.link else palette.faint
        if (icon != null && !big) Glyph(icon, 22.dp, if (enabled) palette.accent else palette.faint)
        // large words: the state under the name
        if (big) Column(Modifier.weight(1f)) {
            Words(title, Type.body, color = if (state == null && mark == null) ink else palette.text)
            if (state != null) Words(state, Type.body, color = stateColor)
        } else {
            Words(title, Type.body, Modifier.weight(1f), if (state == null && mark == null) ink else palette.text)
            if (state != null) Words(state, Type.body, Modifier.widthIn(max = 200.dp), stateColor, 1)
        }
        picture?.invoke()
        if (mark != null) Glyph(mark, 16.dp, if (stateColor == palette.secondary) palette.faint else stateColor)
    }
}

/** A row that picks one of a few in a menu. */
@Composable
private fun <T> PickRow(icon: ImageVector, title: String, items: List<Pair<T, String>>, now: T, pick: (T) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        SettingRow(icon, title, items.firstOrNull { it.first == now }?.second.orEmpty(), Icons.updown, palette.link) { open = true }
        Box(Modifier.align(Alignment.BottomEnd).padding(end = 12.dp)) {
            Menu(open, { open = false }, items.map { (x, name) -> MenuItem(name, if (x == now) Icons.check else icon) { pick(x) } })
        }
    }
}

@Composable
private fun SettingsScreen(go: (Route) -> Unit, back: () -> Unit) = SettingsPage("Settings", back) {
    val model = LocalModel.current
    val open = LocalUriHandler.current
    Group("Appearance", null,
        { PickRow(Icons.theme, "Theme", AppTheme.entries.map { it to it.label }, model.theme) { model.theme = it } },
    )
    Group("Chats", "The switch at the top of a chat changes it too.",
        { PickRow(Icons.chat, "Open Chats In", listOf("terminal" to "Terminal", "chat" to "Chat"), model.chatMode) { model.chatMode = it } },
    )
    Notifications()
    Group("Computers", null,
        { SettingRow(Icons.desktop, if (model.manyMachines) "Computers" else model.computerName, computersState(model), Icons.chevronRight) { go(Page.Computers) } },
        if (model.demo == null) null else ({ SettingRow(Icons.closeRound, "Leave the Demo") { back(); model.leaveDemo() } }),
    )
    Group("Privacy", null, { AiRow(go) }, { SettingRow(Icons.hand, "Privacy Policy") { open.openUri(Links.PRIVACY) } })
    Group(null, null,
        { FeedbackRow() },
        { SettingRow(Icons.help, "Support") { open.openUri(Links.SUPPORT) } },
        { SettingRow(Icons.info, "About Real", mark = Icons.chevronRight) { go(Page.About) } },
    )
}

/** Real's notifications as the system has them; under it each computer whose own cannot come, with why. */
@Composable
private fun Notifications() {
    val model = LocalModel.current
    val turnOn = turnOnNotifications()
    // back from the system's page the answer there may be another
    LifecycleResumeEffect(Unit) { model.push.look(); onPauseOrDispose {} }
    val broken = if (model.demo != null) emptyList() else model.machines.mapNotNull { m -> model.push.problems[m.id]?.let { m to it } }
    Group(null, "Real tells you when a chat needs an answer while you are away from the computer.",
        { SettingRow(Icons.bell, "Notifications", model.push.state.label, Icons.open, label = if (model.push.state == Push.State.ON) "Open Android’s settings" else "Turn on", onClick = turnOn) },
        *broken.map<Pair<Machine, String>, @Composable () -> Unit> { (m, why) -> { BrokenRow(m.name, why) { model.registerPush(m, fresh = true) } } }.toTypedArray(),
    )
}

@Composable
private fun BrokenRow(name: String, why: String, turnOn: () -> Unit) = Row(Modifier.fillMaxWidth().padding(start = if (largeText) 16.dp else 54.dp, end = 8.dp, top = 8.dp, bottom = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
    Column(Modifier.weight(1f)) {
        Words(name, Type.body)
        Words(why, Type.note, color = palette.needsText)
    }
    Box(Modifier.clip(CircleShape).clickable(onClickLabel = "Turn on notifications from $name", role = Role.Button, onClick = turnOn).heightIn(min = 48.dp).padding(horizontal = 12.dp), Alignment.Center) { Words("Turn On", Type.sub.copy(fontWeight = FontWeight.SemiBold), color = palette.link) }
}

@Composable
private fun computersState(model: AppModel) = when {
    model.demo != null -> if (model.manyMachines) "${model.machineCount.first}" else "Demo"
    model.machines.size == 1 -> model.machines[0].words(LocalNow.current)
    else -> "${model.machines.size}"
}

@Composable
private fun AiRow(go: (Route) -> Unit) = SettingRow(Icons.sparkle, "AI Services", if (LocalModel.current.allowed) "Allowed" else "Not Allowed", Icons.chevronRight) { go(Page.Ai) }

private val VERSION = "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})"

/** A letter to the author in the person's mail app; without one the support page, which has the address. */
@Composable
private fun FeedbackRow() {
    val context = LocalContext.current
    val open = LocalUriHandler.current
    SettingRow(Icons.mail, "Send Feedback…", label = "Open your mail app") {
        try {
            context.startActivity(Intent(Intent.ACTION_SENDTO, Uri.parse(FeedbackMail.url(VERSION, Build.VERSION.RELEASE))))
        } catch (_: ActivityNotFoundException) {
            open.openUri(Links.SUPPORT)
        }
    }
}

/** The permission to send: on or off, with the words of the question. */
@Composable
private fun AiScreen(back: () -> Unit) = SettingsPage("AI Services", back) {
    val model = LocalModel.current
    val open = LocalUriHandler.current
    val on = model.allowed
    Group(null, if (on) "Turn it off and nothing more is sent. You can still read everything." else "Nothing is sent until you allow it. You can still read everything.", {
        SwitchRow("Send to AI Services", on, change = model::answer)
    })
    Card(Modifier.padding(top = 18.dp)) {
        Box(Modifier.padding(16.dp)) { ConsentText() }
        Line(16.dp)
        SettingRow(null, "Privacy Policy") { open.openUri(Links.PRIVACY) }
    }
}

/** About Real; also from the pairing screen, before there is a computer. */
@Composable
fun AboutScreen(go: (Route) -> Unit, back: () -> Unit, close: () -> Unit) = SettingsPage("About", back) {
    val model = LocalModel.current
    val tour = LocalTour.current
    val open = LocalUriHandler.current
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp), Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
        Mark(72.dp)
        Words("Real", Type.title)
        SelectionContainer { Words("Version $VERSION", Type.sub, color = palette.secondary) }
        Words(
            "Your computer’s Spaces, chats and AJournal on your phone. It works with Real on your computer, through an end-to-end encrypted relay. No account, and nothing is collected.",
            Type.note, Modifier.widthIn(max = 460.dp), palette.secondary, align = TextAlign.Center,
        )
    }
    // the steps are about a paired computer, or the demo
    if (model.paired) Group("Getting Started", null,
        { SettingRow(Icons.target, "Take the Tour") { close(); model.tab = Tab.SPACES; tour.update(TourRecord::take) } },
        { SettingRow(Icons.checklist, "Show Checklist") { close(); tour.update(TourRecord::showList) } },
    )
    Group(null, null,
        { AiRow(go) },
        { SettingRow(Icons.hand, "Privacy Policy") { open.openUri(Links.PRIVACY) } },
        { FeedbackRow() },
        { SettingRow(Icons.help, "Support") { open.openUri(Links.SUPPORT) } },
        { SettingRow(Icons.desktop, "Real for Your Computer") { open.openUri(Links.SITE) } },
        { SettingRow(Icons.code, "Source Code") { open.openUri(Links.SOURCE) } },
    )
    Group("Open Source", null,
        *LICENSES.map<Page.License, @Composable () -> Unit> { l -> { SettingRow(null, l.title, mark = Icons.chevronRight) { go(l) } } }.toTypedArray(),
        { SettingRow(Icons.file, "Real · MIT License") { open.openUri(Links.LICENSE) } },
    )
}

/** The open-source code inside, assets/licenses. */
private val LICENSES = listOf(Page.License("termlib and libvterm", "terminal"), Page.License("Bouncy Castle", "bouncycastle"), Page.License("AndroidX, Kotlin, OkHttp, ZXing", "apache"))

@Composable
private fun LicenseScreen(page: Page.License, back: () -> Unit) = SettingsPage(page.title, back) {
    val context = LocalContext.current
    val text = remember(page.file) { context.assets.open("licenses/${page.file}.txt").use { it.readBytes().decodeToString() } }
    SelectionContainer { Words(text, Type.small.copy(fontFamily = FontFamily.Monospace), Modifier.fillMaxWidth().padding(vertical = 8.dp)) }
}

/** Before pairing there are no tabs to open pages in: About Real and what it leads to, over the pairing screen. */
@Composable
fun AboutBeforePairing(onClose: () -> Unit) {
    val pages = remember { androidx.compose.runtime.mutableStateListOf<Page>(Page.About) }
    val back = { pages.removeAt(pages.size - 1); if (pages.isEmpty()) onClose() }
    androidx.activity.compose.BackHandler(onBack = back)
    when (val p = pages.lastOrNull()) {
        Page.Ai -> AiScreen(back)
        is Page.License -> LicenseScreen(p, back)
        else -> AboutScreen({ if (it is Page) pages += it }, back, onClose)
    }
}
