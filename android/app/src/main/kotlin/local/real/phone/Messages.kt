// What a chat's transcript is made of (ios/Real/MessageViews.swift): your bubble, the agent's text, folded steps, a
// question with its options, the dots while it works.
package local.real.phone

import android.animation.ValueAnimator
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.StartOffset
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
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
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import realkit.ChatMessage
import realkit.ChatText
import realkit.FileLink
import realkit.FileLinks
import realkit.MessageAttachments

/** A message with its menu on a long press: Copy, Select Text, Share. */
@Composable
fun Message(text: String, mine: Boolean, note: (() -> Unit)? = null, content: @Composable () -> Unit) {
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current
    var menu by remember { mutableStateOf(false) }
    var selecting by remember { mutableStateOf(false) }
    Box(Modifier.fillMaxWidth(), contentAlignment = if (mine) Alignment.CenterEnd else Alignment.CenterStart) {
        Box(
            (if (mine) Modifier.clip(RoundedCornerShape(20.dp)) else Modifier).combinedClickable(
                interactionSource = null, indication = null, onLongClickLabel = "Copy, select or share",
                onLongClick = { haptic.performHapticFeedback(HapticFeedbackType.LongPress); menu = true }, onClick = {},
            ),
        ) {
            content()
            Menu(
                menu, { menu = false },
                listOfNotNull(
                    MenuItem("Copy", Icons.copy) { context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Message", text)) },
                    MenuItem("Select Text", Icons.select) { selecting = true },
                    MenuItem("Share", Icons.share) { context.share(text) },
                    note?.let { MenuItem("Remember This…", Icons.bookmark, run = it) },
                ),
            )
        }
    }
    if (selecting) SelectText(text) { selecting = false }
}

private fun Context.share(text: String) = startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), null))

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SelectText(text: String, onClose: () -> Unit) = ModalBottomSheet(onClose, containerColor = if (palette.dark) palette.card else palette.page) {
    Row(Modifier.fillMaxWidth().padding(start = 24.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Words("Select Text", Type.title, Modifier.weight(1f).semantics { heading() })
        IconButton(Icons.check, "Done", onClick = onClose)
    }
    SelectionContainer(Modifier.verticalScroll(rememberScrollState())) {
        Words(inline(ChatText.forSelection(text)), Type.body, Modifier.fillMaxWidth().padding(24.dp).navigationBarsPadding())
    }
}

/** A message whose paths open: the computer says which of them are files there. */
@Composable
fun WithFiles(chat: String, text: String, open: (FileLink) -> Unit, content: @Composable () -> Unit) {
    val model = LocalModel.current
    val found by produceState(emptyMap<String, FileLink>(), text, model.readyFor(chat)) {
        val asked = withContext(Dispatchers.Default) { FileLinks.request(text) }
        if (asked.paths.isNotEmpty() && model.readyFor(chat)) value = model.fileLinks.links(chat, asked)
    }
    CompositionLocalProvider(LocalFileLinks provides remember(found) { FileLinksHere(found, open) }, content = content)
}

/** What you wrote: a grey bubble on the right (colour means a status), dim until the chat has it. What it carries shows
 * as chips, not as the paths the chat was given. */
@Composable
fun UserBubble(text: String, pending: Boolean = false) {
    val (chips, parts) = remember(text) { MessageAttachments.split(text) }
    Column(Modifier.padding(start = 52.dp).alpha(if (pending) 0.55f else 1f).background(palette.fill, RoundedCornerShape(20.dp)).padding(horizontal = 14.dp, vertical = 10.dp), Arrangement.spacedBy(6.dp)) {
        for (c in chips) {
            val (icon, name) = when (c) {
                is MessageAttachments.Chip.Note -> Icons.journal to "Journal note"
                is MessageAttachments.Chip.Image -> Icons.image to c.name
                is MessageAttachments.Chip.File -> Icons.file to c.name
            }
            Row(Modifier.background(palette.secondary.copy(alpha = 0.18f), RoundedCornerShape(8.dp)).padding(horizontal = 8.dp, vertical = 4.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                Glyph(icon, 15.dp)
                Words(name, Type.sub.copy(fontWeight = FontWeight.Medium), lines = 1)
            }
        }
        val words = parts.joinToString("") { p -> when (p) { is MessageAttachments.Part.Text -> p.text; is MessageAttachments.Part.Note -> "“Journal note”" } }
        if (words.isNotEmpty() || chips.isEmpty()) Words(plainLinks(words), Type.body)
    }
}

/** The agent's text; the newest, when it arrived while you watch, comes out in half a second. */
@Composable
fun AgentText(text: String, typed: Boolean, done: () -> Unit) {
    var shown by remember { mutableStateOf(if (typed && ValueAnimator.areAnimatorsEnabled()) "" else null) }
    if (shown != null) LaunchedEffect(Unit) {
        val start = withFrameMillis { it }
        while (true) {
            val at = (withFrameMillis { it } - start).toInt()
            if (at >= ChatText.revealMs(text.length)) break
            shown = ChatText.revealed(text, at)
        }
        shown = null
        done()
    }
    Markdown(shown ?: text)
}

private fun stepIcon(name: String?): ImageVector = when (name) {
    "Bash", "BashOutput", "exec_command", "shell", "local_shell" -> Icons.terminal
    "Read", "NotebookRead" -> Icons.file
    "Edit", "MultiEdit", "Write", "NotebookEdit", "apply_patch" -> Icons.pencil
    "Grep", "Glob", "LS" -> Icons.search
    "WebFetch", "WebSearch", "web_search" -> Icons.globe
    "Task", "Agent" -> Icons.people
    "TodoWrite", "update_plan" -> Icons.check
    else -> Icons.tool
}

/** A run of tool calls folded into one row; a tap shows each. */
@Composable
fun StepsRow(steps: List<ChatMessage>) {
    var open by remember { mutableStateOf(false) }
    val turn by animateFloatAsState(if (open) 90f else 0f, label = "chevron")
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(palette.fill)) {
        Row(
            Modifier.fillMaxWidth().clickable(onClickLabel = if (open) "Hide the steps" else "Show each step", role = Role.Button) { open = !open }.heightIn(min = 48.dp).padding(horizontal = 12.dp),
            Arrangement.spacedBy(9.dp), Alignment.CenterVertically,
        ) {
            Glyph(stepIcon(steps.last().tool?.name), 18.dp, palette.text)
            Words(if (steps.size == 1) steps[0].tool?.name ?: "Step" else "${steps.size} steps", Type.sub.copy(fontWeight = FontWeight.Medium), lines = 1)
            Words(steps.last().tool?.title.orEmpty(), Type.sub, Modifier.weight(1f), palette.secondary, 1)
            Glyph(Icons.chevronRight, 15.dp, palette.faint, modifier = Modifier.rotate(turn))
        }
        AnimatedVisibility(open) {
            Column(Modifier.padding(start = 12.dp, end = 12.dp, bottom = 12.dp), Arrangement.spacedBy(8.dp)) {
                for (s in steps) Row(horizontalArrangement = Arrangement.spacedBy(9.dp)) {
                    Glyph(stepIcon(s.tool?.name), 18.dp)
                    Words(s.tool?.name.orEmpty(), Type.note.copy(fontWeight = FontWeight.Medium), lines = 1)
                    Words(s.tool?.title.orEmpty(), Type.note, Modifier.weight(1f), palette.secondary, 2)
                    when (s.tool?.status) {
                        "ok", "done", "success", "completed" -> Glyph(Icons.check, 16.dp, palette.openText, "Done")
                        "error", "failed" -> Glyph(Icons.close, 16.dp, palette.failed, "Failed")
                    }
                }
            }
        }
    }
}

/** A question from the agent: its options as big buttons; one tap answers in the session. */
@Composable
fun QuestionCard(message: ChatMessage, answered: Boolean, chosen: Int?, enabled: Boolean, onPick: (Int) -> Unit) {
    val q = message.question ?: return
    val off = answered || chosen != null || !enabled
    val picked = chosen ?: q.options?.indexOfFirst { it.label == q.answer }?.takeIf { it >= 0 }
    Column(
        Modifier.fillMaxWidth().border(1.dp, if (off) palette.line else palette.needs.copy(alpha = 0.6f), RoundedCornerShape(20.dp)).padding(16.dp), Arrangement.spacedBy(12.dp),
    ) {
        if (!q.header.isNullOrEmpty()) Words(q.header!!.uppercase(), Type.small.copy(fontWeight = FontWeight.SemiBold), color = palette.needsText)
        Words(q.text.orEmpty(), Type.body.copy(fontWeight = FontWeight.Medium))
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            q.options.orEmpty().forEachIndexed { n, option ->
                Row(
                    Modifier.fillMaxWidth().alpha(if (off && picked != n) 0.55f else 1f).clip(RoundedCornerShape(14.dp)).background(palette.fill)
                        .clickable(!off, role = Role.Button) { onPick(n) }.semantics(mergeDescendants = true) { if (picked == n) stateDescription = "Your answer" }.padding(12.dp),
                    Arrangement.spacedBy(12.dp),
                ) {
                    Box(Modifier.size(24.dp).background(if (picked == n) palette.link else palette.secondary.copy(alpha = 0.22f), CircleShape).clearAndSetSemantics {}, contentAlignment = Alignment.Center) {
                        if (picked == n) Glyph(Icons.check, 15.dp, Color.White) else Words("${n + 1}", Type.small.copy(fontWeight = FontWeight.SemiBold), color = palette.secondary)
                    }
                    Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
                        Words(option.label, Type.body.copy(fontWeight = FontWeight.Medium))
                        if (!option.description.isNullOrEmpty()) Words(option.description!!, Type.note, color = palette.secondary)
                    }
                }
            }
        }
        if (answered || chosen != null) Words(q.answer?.let { "Answered: $it" } ?: "Answered", Type.note, color = palette.secondary)
        else if (!enabled) Words("Open this chat on your computer to answer.", Type.note, color = palette.secondary)
    }
}

/** The chat works: three dots, and what it does now ("Running npm test"). */
@Composable
fun WorkingLine(live: String?) = Row(Modifier.semantics(mergeDescendants = true) { contentDescription = "Working" }, Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
    val t = rememberInfiniteTransition(label = "typing")
    Row(Modifier.background(palette.fill, CircleShape).padding(horizontal = 14.dp, vertical = 12.dp), Arrangement.spacedBy(5.dp)) {
        repeat(3) { i ->
            val a by t.animateFloat(0.3f, 1f, infiniteRepeatable(tween(600), RepeatMode.Reverse, StartOffset(i * 180)), label = "dot")
            Box(Modifier.alpha(a)) { Dot(palette.secondary, 7.dp) }
        }
    }
    if (live != null) Words(live, Type.note, color = palette.secondary, lines = 1)
}
