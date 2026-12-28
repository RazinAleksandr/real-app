// The small pieces every screen uses: cards, status dots, buttons, a screen's bar with its large title, a chat's row.
package local.real.phone

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.Text
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import realkit.Agent

val LocalModel = staticCompositionLocalOf<AppModel> { error("no model") }
/** Now, renewed twice a minute: the times in the lists. */
val LocalNow = compositionLocalOf { System.currentTimeMillis() }

/** The system's font is set large: rows stack what they show side by side. */
val largeText: Boolean @Composable get() = LocalDensity.current.fontScale >= 1.5f

@Composable
fun Words(text: String, style: TextStyle, modifier: Modifier = Modifier, color: Color = palette.text, lines: Int = Int.MAX_VALUE, align: TextAlign? = null) =
    Text(text, modifier, color, style = style, maxLines = lines, overflow = TextOverflow.Ellipsis, textAlign = align)

@Composable
fun Words(text: AnnotatedString, style: TextStyle, modifier: Modifier = Modifier, color: Color = palette.text, lines: Int = Int.MAX_VALUE) =
    Text(text, modifier, color, style = style, maxLines = lines, overflow = TextOverflow.Ellipsis)

@Composable
fun Glyph(icon: ImageVector, size: Dp = 20.dp, tint: Color = palette.secondary, label: String? = null, modifier: Modifier = Modifier) =
    Icon(icon, label, modifier.size(size), tint)

/** A round button of a bar: an icon in a 48 dp target. */
@Composable
fun IconButton(icon: ImageVector, label: String, modifier: Modifier = Modifier, enabled: Boolean = true, tint: Color = palette.accent, onClick: () -> Unit) =
    Box(
        modifier.size(48.dp).clip(CircleShape).clickable(enabled, role = Role.Button, onClick = onClick).alpha(if (enabled) 1f else 0.4f),
        contentAlignment = Alignment.Center,
    ) { Glyph(icon, 23.dp, tint, label) }

@Composable
fun MainButton(text: String, modifier: Modifier = Modifier, icon: ImageVector? = null, busy: Boolean = false, enabled: Boolean = true, quiet: Boolean = false, onClick: () -> Unit) {
    val ground = if (quiet) palette.fill else palette.button
    val ink = if (quiet) palette.text else Color.White
    Row(
        modifier.alpha(if (enabled) 1f else 0.5f).clip(CircleShape).background(ground).clickable(enabled && !busy, role = Role.Button, onClick = onClick)
            .defaultMinSize(minHeight = 52.dp, minWidth = 120.dp).padding(horizontal = 24.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally), verticalAlignment = Alignment.CenterVertically,
    ) {
        if (busy) CircularProgressIndicator(Modifier.size(20.dp), ink, 2.dp) else if (icon != null) Glyph(icon, 20.dp, ink)
        Words(text, Type.headline, color = ink, align = TextAlign.Center)
    }
}

@Composable
fun Card(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) =
    Column(modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(palette.card), content = content)

/** Where a row sits in its card, for a list drawn row by row: the corners of the first and the last. */
fun cardShape(first: Boolean, last: Boolean): RoundedCornerShape {
    val (t, b) = (if (first) 20.dp else 0.dp) to (if (last) 20.dp else 0.dp)
    return RoundedCornerShape(t, t, b, b)
}

@Composable
fun Line(start: Dp = 0.dp) = HorizontalDivider(Modifier.padding(start = start), 0.7.dp, palette.line)

/** A chat's status: a dot that breathes while the chat works. */
@Composable
fun StatusDot(status: String, size: Dp = 9.dp, modifier: Modifier = Modifier) {
    val alpha = if (status == "working") {
        rememberInfiniteTransition(label = "work").animateFloat(1f, 0.35f, infiniteRepeatable(tween(900), RepeatMode.Reverse), label = "dot").value
    } else 1f
    val color = palette.status(status)
    Box(modifier.size(size).alpha(alpha).background(color, CircleShape).then(if (status == "needs_input") Modifier.border(2.dp, color.copy(alpha = 0.35f), CircleShape) else Modifier))
}

@Composable
fun Dot(color: Color, size: Dp = 6.dp) = Box(Modifier.size(size).background(color, CircleShape))

@Composable
fun SectionTitle(text: String, color: Color = palette.text, modifier: Modifier = Modifier) =
    Words(text, Type.title, modifier.padding(horizontal = 4.dp).semantics { heading() }, color)

/** A pushed screen's bar: Back, and its buttons. The large title is the list's first row, which scrolls away. */
@Composable
fun TopBar(title: String?, onBack: (() -> Unit)?, ground: Color = palette.ground, leading: (@Composable () -> Unit)? = null, actions: @Composable RowScope.() -> Unit = {}) =
    Row(Modifier.fillMaxWidth().background(ground).statusBarsPadding().padding(horizontal = 6.dp).heightIn(min = 52.dp), verticalAlignment = Alignment.CenterVertically) {
        if (onBack != null) IconButton(Icons.back, "Back", tint = palette.text, onClick = onBack) else if (leading != null) leading() else Spacer(Modifier.size(12.dp))
        Words(title.orEmpty(), Type.headline, Modifier.weight(1f).padding(horizontal = 4.dp), lines = 1)
        actions()
    }

@Composable
fun LargeTitle(title: String, subtitle: String?) = Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp).padding(bottom = 12.dp)) {
    Words(title, Type.largeTitle, Modifier.semantics { heading() }, lines = 2)
    if (!subtitle.isNullOrEmpty()) Words(subtitle, Type.note, color = palette.secondary, lines = if (largeText) 3 else 1)
}

/** Nothing to show: why, and what to do. */
@Composable
fun Empty(icon: ImageVector, title: String, text: String? = null, modifier: Modifier = Modifier, action: (@Composable () -> Unit)? = null) =
    Column(modifier.fillMaxSize().padding(32.dp), Arrangement.spacedBy(10.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
        Glyph(icon, 40.dp, palette.secondary)
        Words(title, Type.title, align = TextAlign.Center)
        if (text != null) Words(text, Type.sub, Modifier.widthIn(max = 420.dp), palette.secondary, align = TextAlign.Center)
        if (action != null) Box(Modifier.padding(top = 8.dp)) { action() }
    }

@Composable
fun Busy(modifier: Modifier = Modifier) = Box(modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator(Modifier.size(28.dp), palette.secondary, 2.5.dp) }

class MenuItem(val label: String, val icon: ImageVector, val danger: Boolean = false, val enabled: Boolean = true, val run: () -> Unit)

@Composable
fun Menu(open: Boolean, onClose: () -> Unit, items: List<MenuItem?>) = DropdownMenu(open, onClose, shape = RoundedCornerShape(16.dp), containerColor = palette.menu) {
    items.forEach { i ->
        if (i == null) return@forEach Line()
        val ink = if (i.danger) palette.failed else palette.text
        DropdownMenuItem({ Words(i.label, Type.body, color = ink) }, { onClose(); i.run() }, leadingIcon = { Glyph(i.icon, 20.dp, ink) }, enabled = i.enabled)
    }
}

/** While no computer answers, or in the demo: one line under the bar. */
@Composable
fun ConnectionBanner() {
    val model = LocalModel.current
    val text = when {
        model.demo != null -> if (model.demoBadge) "Demo · sample data, nothing is sent" else return
        else -> connection(model) ?: return
    }
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp).clip(RoundedCornerShape(14.dp)).background(palette.fill).padding(start = 14.dp).heightIn(min = 44.dp),
        Arrangement.spacedBy(10.dp), Alignment.CenterVertically,
    ) {
        if (model.demo == null) CircularProgressIndicator(Modifier.size(14.dp), palette.secondary, 2.dp) else Glyph(Icons.play, 16.dp, palette.link)
        Words(text, Type.note, Modifier.weight(1f).padding(vertical = 6.dp))
        if (model.demo != null) Words("Leave", Type.note.copy(fontWeight = FontWeight.SemiBold), Modifier.clickable(role = Role.Button) { model.leaveDemo() }.padding(14.dp), palette.link)
    }
}

private fun connection(model: AppModel): String? {
    val all = model.machines.filter { it.relay != null }.map { it.status }
    if (all.isEmpty() || all.any { it.settled }) return null
    val one = all.size == 1
    return when {
        all.all { it.state == realkit.RelayStatus.State.WAITING } -> if (one) "${model.computerName} is offline · open Real on it" else "Your computers are offline"
        all.all { it.retries >= 3 } -> "No connection · check your network"
        else -> if (one) "Connecting to ${model.computerName}…" else "Connecting…"
    }
}

/** Where a chat lives: "● Northwind › atlas". */
@Composable
fun Place(agent: Agent, project: Boolean = false) {
    val model = LocalModel.current
    val space = model.space(agent.spaceId) ?: return
    Row(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
        if (!project) Dot(palette.space(space.id, model.spaces))
        val words = when {
            project -> space.projectTitle(agent.projectId)
            agent.projectId == null -> space.title
            else -> "${space.title} › ${space.projectTitle(agent.projectId)}"
        } + (model.placeName(space.id)?.let { " · $it" } ?: "") + if (agent.archived == true) " · Archived" else ""
        Words(words, Type.small, color = palette.secondary, lines = 1)
    }
}

/** What a chat's row says under its name. */
enum class RowText { PROMPT, EVENT }

/** A chat in a list: status, name, when; where it lives; its last prompt, or what happened last. */
@Composable
fun ChatRow(agent: Agent, place: PlaceText? = null, text: RowText = RowText.PROMPT, lines: Int = 2, passage: AnnotatedString? = null, chevron: Boolean = false) {
    val model = LocalModel.current
    val now = LocalNow.current
    val finished = text == RowText.EVENT && agent.id in model.done
    val words = if (text == RowText.EVENT) agent.lastReply ?: agent.lastPrompt else agent.lastPrompt
    val moment = model.proactive.moment(agent.id)
    val spoken = listOfNotNull(
        agent.title, statusLabel(agent.dot), if (agent.pinned == true) "Pinned" else null, agent.mark, model.space(agent.spaceId)?.let { "${it.title}, ${it.projectTitle(agent.projectId)}" }.takeIf { place != null },
        moment?.let { "Real noticed: ${it.kindName}" }, spokenAgo(agent.lastActive, now), words?.let { preview(it).text },
    ).joinToString(", ")
    // Proactive sent it a message: a thin ring in the orb's violet until the chat is looked at after that turn
    val ring = if (agent.proactiveAt == null) Modifier else palette.orb[2].let { c -> Modifier.drawBehind { val o = 4.dp.toPx(); drawRoundRect(c, Offset(o, o), Size(size.width - 2 * o, size.height - 2 * o), CornerRadius(14.dp.toPx()), Stroke(1.dp.toPx())) } }
    Row(Modifier.fillMaxWidth().then(ring).clearAndSetSemantics { contentDescription = spoken }.padding(horizontal = 14.dp, vertical = 12.dp), Arrangement.spacedBy(12.dp)) {
        StatusDot(agent.dot, modifier = Modifier.padding(top = 7.dp))
        Column(Modifier.weight(1f), Arrangement.spacedBy(3.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
              Row(Modifier.weight(1f), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                if (agent.pinned == true) Glyph(Icons.pin, 14.dp)
                if (agent.branchOf != null) Glyph(Icons.branch, 14.dp)
                Words(agent.title, Type.headline, Modifier.weight(1f, fill = false), lines = 1)
                if (place == PlaceText.INLINE && !largeText) Words(model.space(agent.spaceId)?.projectTitle(agent.projectId).orEmpty(), Type.sub, Modifier.weight(0.6f, fill = false), palette.secondary, 1)
                if (moment != null) Orb(size = 11.dp)
                agent.mark?.let { Words(it, Type.small.copy(fontWeight = FontWeight.SemiBold), Modifier.background(palette.fill, CircleShape).border(0.7.dp, palette.line, CircleShape).padding(horizontal = 6.dp), palette.secondary, 1) }
              }
              Words(ago(agent.lastActive, now), Type.sub, color = palette.quiet, lines = 1)
            }
            if (place == PlaceText.FULL) Place(agent) else if (place == PlaceText.PROJECT || (place == PlaceText.INLINE && largeText)) Place(agent, project = true)
            when {
                passage != null -> Words(passage, Type.sub, color = palette.quiet, lines = 2)
                finished -> Words(AnnotatedString("Finished · ") + preview(words.orEmpty()), Type.sub, color = palette.openText, lines = 1)
                !words.isNullOrEmpty() -> Words(preview(words), Type.sub, color = palette.quiet, lines = if (text == RowText.EVENT) 1 else lines)
            }
        }
        // in a Space and a project, where the rows next to it have one too, as on the iPhone
        if (chevron) Glyph(Icons.chevronRight, 16.dp, palette.faint, modifier = Modifier.align(Alignment.CenterVertically))
    }
}

/** How much of a chat's place its row says. */
enum class PlaceText { FULL, PROJECT, INLINE }

/** A chat's row that opens it, with Pin and Archive on a swipe and on a long press (and as actions for TalkBack). */
@Composable
fun ChatItem(agent: Agent, onOpen: () -> Unit, modifier: Modifier = Modifier, swipes: Boolean = true, content: @Composable () -> Unit) {
    val model = LocalModel.current
    val haptic = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    var menu by remember { mutableStateOf(false) }
    val pinned = agent.pinned == true
    val pinLabel = if (pinned) "Unpin" else "Pin"
    val source = agent.branchOf?.let(model::agent)
    val items = listOfNotNull(
        if (agent.archived == true) MenuItem("Unarchive", Icons.archive) { model.unarchive(agent) } else MenuItem(pinLabel, Icons.pin) { model.pin(agent) },
        if (agent.archived == true) null else MenuItem("Archive", Icons.archive) { model.archive(agent) },
        if (agent.branchOf == null) null else MenuItem(model.branchedFrom(agent), Icons.branch, enabled = source != null) { source?.let { model.opening = it.id } },
    )
    val row = @Composable {
        Box(
            Modifier.fillMaxWidth().background(palette.card)
                .combinedClickable(onLongClickLabel = "More", onLongClick = { haptic.performHapticFeedback(HapticFeedbackType.LongPress); menu = true }, onClick = onOpen)
                .semantics { customActions = items.filter { it.enabled }.map { i -> CustomAccessibilityAction(i.label) { i.run(); true } } },
        ) {
            content()
            Box(Modifier.align(Alignment.Center)) { Menu(menu, { menu = false }, items) }
        }
    }
    if (!swipes || agent.archived == true) return Box(modifier) { row() }
    val state = rememberSwipeToDismissBoxState()
    SwipeToDismissBox(
        state, modifier = modifier,
        backgroundContent = {
            val pin = state.dismissDirection == SwipeToDismissBoxValue.StartToEnd
            Row(Modifier.fillMaxSize().background(if (pin) Color(0xFFB36B00) else Color(0xFF5856D6)).padding(horizontal = 22.dp), if (pin) Arrangement.Start else Arrangement.End, Alignment.CenterVertically) {
                Glyph(if (pin) Icons.pin else Icons.archive, 22.dp, Color.White)
                Words(if (pin) pinLabel else "Archive", Type.sub, Modifier.padding(start = 8.dp), Color.White)
            }
        },
        onDismiss = { side ->
            haptic.performHapticFeedback(HapticFeedbackType.Confirm)
            if (side == SwipeToDismissBoxValue.StartToEnd) model.pin(agent) else model.archive(agent)
            scope.launch { state.reset() }
        },
    ) { row() }
}
