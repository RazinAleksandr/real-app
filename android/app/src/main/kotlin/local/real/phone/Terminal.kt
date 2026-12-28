// A chat's terminal, as on the computer (ios/Real/Terminal.swift): termlib draws the screen the computer's /ws/term
// sends through the relay, and what you type goes back as keys.
package local.real.phone

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.os.Looper
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imeAnimationSource
import androidx.compose.foundation.layout.imeAnimationTarget
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.input.pointer.util.addPointerInputChange
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.net.toUri
import kotlin.math.abs
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.connectbot.terminal.ModifierManager
import org.connectbot.terminal.Terminal
import org.connectbot.terminal.TerminalEmulatorFactory
import realkit.AISharing
import realkit.AttachmentSteps
import realkit.InputStep
import realkit.RealApi
import realkit.RelaySocket
import realkit.TerminalStream
import realkit.TerminalWheel

/** The web terminal's two themes (web/src/terminals.js): VS Code dark, Solarized light. */
class TermColors(val background: Color, val foreground: Color, val selection: Color, vararg val ansi: Long) {
    companion object {
        val Dark = TermColors(
            Color(0xFF1F1F1F), Color(0xFFCCCCCC), Color(0xFF264F78),
            0xFF000000, 0xFFCD3131, 0xFF0DBC79, 0xFFE5E510, 0xFF2472C8, 0xFFBC3FBC, 0xFF11A8CD, 0xFFE5E5E5,
            0xFF666666, 0xFFF14C4C, 0xFF23D18B, 0xFFF5F543, 0xFF3B8EEA, 0xFFD670D6, 0xFF29B8DB, 0xFFE5E5E5,
        )
        val Light = TermColors(
            Color(0xFFFDF6E3), Color(0xFF657B83), Color(0xFFD9D2BD),
            0xFF073642, 0xFFDC322F, 0xFF859900, 0xFFB58900, 0xFF268BD2, 0xFFD33682, 0xFF2AA198, 0xFFEEE8D5,
            0xFF002B36, 0xFFCB4B16, 0xFF586E75, 0xFF657B83, 0xFF839496, 0xFF6C71C4, 0xFF93A1A1, 0xFFFDF6E3,
        )
    }
}

val termColors: TermColors @Composable get() = if (palette.dark) TermColors.Dark else TermColors.Light

class TerminalSession(private val model: AppModel, val agentId: String, private val scope: CoroutineScope, context: Context) {
    sealed interface Phase {
        data object Idle : Phase
        data object Connecting : Phase
        data object Open : Phase
        /** 1000: the session ended or detached on the computer; anything else: the connection dropped. */
        data class Closed(val code: Int) : Phase
    }

    var phase by mutableStateOf<Phase>(Phase.Idle); private set
    /** Something came from the computer on this connection (until then: a spinner). */
    var hasOutput by mutableStateOf(false); private set
    /** The keyboard types straight into the terminal (it was tapped): the message field steps aside. */
    var typing by mutableStateOf(false)
    /** Ctrl of the key row: held for the next key. */
    var ctrl by mutableStateOf(false)

    val stream = TerminalStream()
    private val clipboard = context.getSystemService(ClipboardManager::class.java)
    private var socket: RelaySocket? = null
    private var reading: Job? = null
    private var resizing: Job? = null
    private var size: Pair<Int, Int>? = null
    private var wanted = false
    private var held: StringBuilder? = null

    val modifiers = object : ModifierManager {
        override fun isCtrlActive() = ctrl
        override fun isAltActive() = false
        override fun isShiftActive() = false
        override fun clearTransients() { ctrl = false }
    }

    val emulator = TerminalEmulatorFactory.create(
        looper = Looper.getMainLooper(), initialRows = 30, initialCols = 48,
        onKeyboardInput = { typed(it.decodeToString()) },
        onResize = { sized(it.columns, it.rows) },
        onClipboardCopy = { clipboard.setPrimaryClip(ClipData.newPlainText("Terminal", it)) },
        autoDetectUrls = true, boldAsBright = false,
    )

    fun start() {
        wanted = true
        connect()
    }

    /** The chat closed: detach; the session keeps running on the computer. */
    fun stop() {
        wanted = false
        typing = false
        reading?.cancel()
        socket?.close()
        socket = null
        phase = Phase.Idle
    }

    fun reconnect() {
        if (!wanted || phase == Phase.Open || phase == Phase.Connecting) return
        socket = null
        connect()
    }

    /** Opens once the screen knows its size. */
    private fun connect() {
        val (cols, rows) = size ?: return
        if (!wanted || socket != null || phase == Phase.Open) return
        model.demo?.let {
            feed(it.terminal(agentId, cols).toByteArray())
            phase = Phase.Open
            return
        }
        val api: RealApi = model.api(agentId) ?: return
        // a new `claude attach` draws the whole screen again: start from a clean one
        if (hasOutput) emulator.writeInput("\u001Bc".toByteArray())
        stream.reset()
        phase = Phase.Connecting
        hasOutput = false
        val s = api.terminal(agentId, cols, rows)
        socket = s
        reading = scope.launch {
            for (e in s.events) when (e) {
                RelaySocket.Event.Open -> { phase = Phase.Open; size?.let { (c, r) -> if (c to r != cols to rows) s.send(resize(c, r)) } }
                is RelaySocket.Event.Data -> feed(e.bytes)
                is RelaySocket.Event.Closed -> if (socket === s) { socket = null; phase = if (wanted) Phase.Closed(e.code) else Phase.Idle }
            }
        }
    }

    private fun feed(data: ByteArray) {
        TerminalStream.plainGlyphs(data)
        emulator.writeInput(data, 0, data.size)
        stream.feed(data.decodeToString())
        hasOutput = true
    }

    private fun resize(cols: Int, rows: Int) = """{"type":"resize","cols":$cols,"rows":$rows}"""

    private fun sized(cols: Int, rows: Int) {
        if (cols <= 0 || rows <= 0 || size == cols to rows) return
        val first = size == null
        size = cols to rows
        if (first) return connect()
        resizing?.cancel()
        // the last size of a moving keyboard or a turn, not every step of it
        resizing = scope.launch { delay(250); if (phase == Phase.Open) socket?.send(resize(cols, rows)) }
    }

    /** Keys and the terminal's own answers. Typed before sending is allowed: it asks once, and what was typed waits. */
    private fun typed(text: String) {
        if (phase != Phase.Open || socket == null) return
        if (model.allowed || AISharing.isPassive(text)) { socket?.send(text); return }
        held?.let { it.append(text); return }
        val h = StringBuilder(text)
        held = h
        val was = typing
        scope.launch {
            // the question takes the keyboard away: it comes back with the answer
            if (model.maySend()) { socket?.send(h.toString()); delay(400); typing = was }
            held = null
        }
    }

    /** Raw keys from the key row or a swipe. False: the terminal is not open. */
    fun key(sequence: String): Boolean {
        if (phase != Phase.Open) return false
        typed(sequence)
        return true
    }

    /** A message from the field: a paste when it has lines, then Enter. False: not open here, so it goes through /send. */
    fun submit(text: String, files: List<ChatAttachment> = emptyList(), codex: Boolean = false): Boolean {
        if (phase != Phase.Open || stream.waking) return false
        if (model.demo != null) {
            feed("\r\n\r\n\u001B[90m> ${ChatAttachment.label(text, files).replace("\n", "\r\n  ")}\u001B[0m\r\n\r\n\u001B[1m⏺\u001B[0m ${Demo.REPLY}\r\n".toByteArray())
            return true
        }
        val s = socket ?: return false
        scope.launch {
            val (steps, spaced) = AttachmentSteps.of(files.map { it.item }, codex)
            for (x in steps) when (x) {
                is InputStep.Paste -> { s.send("\u001B[200~${x.word}\u001B[201~"); delay(250) }
                is InputStep.Type -> s.send(x.keys)
            }
            val typed = AttachmentSteps.text(text, spaced, codex)
            if (typed.isNotEmpty()) s.send(if ('\n' in typed) "\u001B[200~$typed\u001B[201~" else typed)
            delay(60)
            s.send("\r")
        }
        return true
    }

    fun close() {
        stop()
        emulator.close()
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun TerminalPane(session: TerminalSession, modifier: Modifier = Modifier) {
    val c = termColors
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(c) { session.emulator.applyColorScheme(c.ansi.map { it.toInt() }.toIntArray(), c.foreground.toArgb(), c.background.toArgb()) }
    val d = LocalDensity.current
    // while the keyboard slides the terminal keeps its size, and takes the final one once
    val moving = WindowInsets.imeAnimationSource.getBottom(d) != WindowInsets.imeAnimationTarget.getBottom(d) && WindowInsets.ime.getBottom(d) != WindowInsets.imeAnimationTarget.getBottom(d)
    var seen by remember { mutableStateOf(false) }
    Box(modifier.fillMaxSize().background(c.background).padding(start = 6.dp).wheel(session, scope)) {
        Terminal(
            terminalEmulator = session.emulator, initialFontSize = 12.sp, backgroundColor = c.background, foregroundColor = c.foreground,
            selectionBackgroundColor = c.selection, selectionForegroundColor = c.foreground, modifierManager = session.modifiers,
            keyboardEnabled = true, showSoftKeyboard = session.typing, resizeSuspended = moving,
            onTerminalTap = { session.typing = true },
            // Back or the keyboard's own key put it away: the message field returns
            onImeVisibilityChanged = { on -> if (on) seen = session.typing else if (seen) { seen = false; session.typing = false } },
            onHyperlinkClick = { url -> if (url.startsWith("http")) runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, url.toUri())) } },
        )
    }
}

/** A finger scrolls full-screen programs too: when the program listens to the mouse, a vertical swipe goes to it as the
 * wheel; else the terminal scrolls its own history. */
private fun Modifier.wheel(session: TerminalSession, scope: CoroutineScope) = pointerInput(session) {
    var coasting: Job? = null
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        coasting?.cancel()
        if (!session.stream.mouseOn) return@awaitEachGesture
        val dims = session.emulator.dimensions
        val row = size.height.toDouble() / dims.rows.coerceAtLeast(1)
        val col = size.width.toDouble() / dims.columns.coerceAtLeast(1)
        fun cell(at: Offset) = (at.x / col).toInt().coerceIn(0, dims.columns - 1) + 1 to (at.y / row).toInt().coerceIn(0, dims.rows - 1) + 1
        fun send(ticks: Int, at: Offset) {
            if (ticks == 0) return
            val (c, r) = cell(at)
            session.key(session.stream.mouse(if (ticks > 0) 64 else 65, c, r).repeat(abs(ticks)))
        }
        val wheel = TerminalWheel()
        val speed = VelocityTracker()
        var scrolling = false
        var at = down.position
        while (true) {
            val e = awaitPointerEvent(PointerEventPass.Initial)
            // two fingers zoom, a long press selects: the terminal's own
            if (e.changes.size > 1) return@awaitEachGesture
            val p = e.changes.first()
            if (!p.pressed) break
            val moved = p.position - down.position
            if (!scrolling) {
                if (p.uptimeMillis - down.uptimeMillis > viewConfiguration.longPressTimeoutMillis) return@awaitEachGesture
                if (moved.getDistance() < viewConfiguration.touchSlop) continue
                if (abs(moved.x) > abs(moved.y)) return@awaitEachGesture
                scrolling = true
            }
            speed.addPointerInputChange(p)
            send(wheel.move((p.position.y - at.y).toDouble(), row), p.position)
            at = p.position
            p.consume()
        }
        if (!scrolling) {
            // a tap is a click there once the keyboard is up; the first one only opens it
            if (session.typing) {
                val (c, r) = cell(at)
                session.key(session.stream.mouse(0, c, r) + session.stream.mouse(0, c, r, release = true))
            }
            return@awaitEachGesture
        }
        val frames = TerminalWheel.coast(speed.calculateVelocity().y.toDouble() / density, row / density)
        coasting = scope.launch { for (n in frames) { delay((TerminalWheel.FRAME * 1000).toLong()); send(n, at) } }
    }
}
