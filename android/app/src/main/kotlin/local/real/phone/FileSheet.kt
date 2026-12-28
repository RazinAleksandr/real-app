// A file from a chat's link, read-only (ios/Real/FileViewer.swift): Markdown rendered (Preview) or as text (Raw), other
// text and code with line numbers, pictures with zoom, PDF by page, sound and video; anything else goes to another app.
package local.real.phone

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import android.widget.VideoView
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.DisableSelection
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.content.FileProvider
import java.io.File
import java.util.Locale
import java.util.UUID
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

private sealed interface Shown {
    data object Loading : Shown
    class Text(val text: String) : Shown
    class Picture(val bitmap: Bitmap) : Shown
    class Pdf(val file: File) : Shown
    class Media(val file: File) : Shown
    data object Other : Shown
    class Failed(val title: String, val why: String) : Shown
}

/** The file over the screen. `load` gives its type and bytes; null: it is outside every Space, so only the computer opens it. */
@Composable
fun FileSheet(name: String, folder: String?, line: Int? = null, load: (suspend () -> Pair<String, ByteArray>)?, onClose: () -> Unit) =
    Dialog(onClose, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        val model = LocalModel.current
        val context = LocalContext.current
        val markdown = name.substringAfterLast('.', "").lowercase() in setOf("md", "markdown", "mdx")
        // a ":line" link starts at that line, so in the text
        var raw by rememberSaveable { mutableStateOf(line != null || model.fileRaw == "raw") }
        var shown by remember { mutableStateOf<Shown>(Shown.Loading) }
        /** A copy under its own name, for Share and for the players; gone when the file closes. */
        var copy by remember { mutableStateOf<File?>(null) }
        LaunchedEffect(Unit) {
            shown = if (load == null) Shown.Failed("Open it on the computer", "Only files inside a Space’s folders can be opened from the phone.") else try {
                val (type, data) = load()
                val file = withContext(Dispatchers.IO) { context.keep(name, data) }
                copy = file
                when {
                    type.startsWith("text/") -> Shown.Text(data.decodeToString())
                    type.startsWith("image/") -> withContext(Dispatchers.Default) { Pick.decode(data, 4096) }?.let { Shown.Picture(it) } ?: Shown.Other
                    type.startsWith("application/pdf") -> Shown.Pdf(file)
                    type.startsWith("audio/") || type.startsWith("video/") -> Shown.Media(file)
                    else -> Shown.Other
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Shown.Failed("Can’t open the file", AppModel.describe(e))
            }
        }
        Column(Modifier.fillMaxSize().background(palette.page).safeDrawingPadding()) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp).heightIn(min = 56.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(Icons.close, "Close", tint = palette.text, onClick = onClose)
                Column(Modifier.weight(1f).padding(horizontal = 6.dp)) {
                    Words(name, Type.headline, Modifier.semantics { heading() }, lines = 1)
                    if (!folder.isNullOrEmpty()) Words(folder, Type.small, color = palette.secondary, lines = 1)
                }
                copy?.let { f -> IconButton(Icons.share, "Share", tint = palette.text) { context.send(f, Intent.ACTION_SEND) } }
            }
            Box(Modifier.weight(1f).fillMaxWidth(), Alignment.Center) {
                when (val s = shown) {
                    Shown.Loading -> Busy()
                    is Shown.Text -> if (markdown && !raw) SelectionContainer { Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp, vertical = 16.dp)) { Markdown(s.text) } } else Lines(s.text, line)
                    is Shown.Picture -> Zoomed(s.bitmap, name)
                    is Shown.Pdf -> Pages(s.file) { shown = Shown.Other }
                    is Shown.Media -> Player(s.file) { shown = Shown.Other }
                    Shown.Other -> Empty(Icons.file, "No preview for this file", "Open it in an app that can show it.") { MainButton("Open In…", icon = Icons.open) { copy?.let { context.send(it, Intent.ACTION_VIEW) } } }
                    is Shown.Failed -> Empty(Icons.window, s.title, s.why)
                }
            }
            if (markdown && shown is Shown.Text) Box(Modifier.fillMaxWidth().padding(8.dp), Alignment.Center) {
                Segments(listOf("preview" to "Preview", "raw" to "Raw"), if (raw) "raw" else "preview", Modifier.widthIn(max = 260.dp)) { raw = it == "raw"; model.fileRaw = it }
            }
        }
    }

/** The file's folder as the computer names it, the home folder as ~. */
fun folderOf(path: String) = shortPath(path.trimEnd('/').substringBeforeLast('/', "").ifEmpty { null })

private fun Context.keep(name: String, data: ByteArray): File {
    val dir = File(cacheDir, "files/${UUID.randomUUID()}").apply { mkdirs() }
    return File(dir, name.replace('/', '-').ifEmpty { "file" }).apply { writeBytes(data) }
}

/** Copies of the files looked at before: cleared as the app starts. */
fun Context.clearFiles() { File(cacheDir, "files").deleteRecursively() }

private fun Context.send(file: File, action: String) {
    val uri = FileProvider.getUriForFile(this, "$packageName.files", file)
    val type = ChatAttachment.mime(file.name)
    val i = Intent(action).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    if (action == Intent.ACTION_SEND) i.setType(type).putExtra(Intent.EXTRA_STREAM, uri) else i.setDataAndType(uri, type)
    val chooser = Intent.createChooser(i, null)
    if (this !is Activity) chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    startActivity(chooser)
}

/** Text or code with its lines numbered; the link's line is marked, and in view. */
@Composable
private fun Lines(text: String, line: Int?) {
    val lines = remember(text) { text.split("\n") }
    val list = rememberLazyListState(line?.let { (it - 6).coerceIn(0, lines.size - 1) } ?: 0)
    val mono = Type.note.copy(fontFamily = FontFamily.Monospace)
    val digits = lines.size.toString().length
    SelectionContainer {
        LazyColumn(Modifier.fillMaxSize(), list, PaddingValues(vertical = 12.dp)) {
            items(lines.size) { i ->
                Row(Modifier.fillMaxWidth().background(if (i + 1 == line) palette.secondary.copy(alpha = 0.18f) else Color.Transparent).padding(horizontal = 14.dp, vertical = 1.5.dp), Arrangement.spacedBy(12.dp)) {
                    DisableSelection { Words("${i + 1}".padStart(digits), mono, color = palette.secondary) }
                    Words(lines[i], mono, Modifier.weight(1f))
                }
            }
        }
    }
}

/** Two fingers zoom, one moves it, two taps zoom in and back. */
@Composable
private fun Zoomed(bitmap: Bitmap, name: String) {
    var scale by remember { mutableFloatStateOf(1f) }
    var shift by remember { mutableStateOf(Offset.Zero) }
    Image(
        bitmap.asImageBitmap(), name,
        Modifier.fillMaxSize().clipToBounds()
            .pointerInput(Unit) {
                val middle = Offset(size.width / 2f, size.height / 2f)
                fun hold(o: Offset) = Offset(o.x.coerceIn(-middle.x * (scale - 1), middle.x * (scale - 1)), o.y.coerceIn(-middle.y * (scale - 1), middle.y * (scale - 1)))
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false)
                    do {
                        val e = awaitPointerEvent()
                        val was = scale
                        scale = (scale * e.calculateZoom()).coerceIn(1f, 8f)
                        val at = e.calculateCentroid(useCurrent = false)
                        // what is under the fingers stays under them
                        if (at != Offset.Unspecified) shift = hold((shift - (at - middle)) * (scale / was) + (at - middle) + e.calculatePan())
                        if (scale > 1f) e.changes.forEach { it.consume() }
                    } while (e.changes.any { it.pressed })
                }
            }
            .pointerInput(Unit) { detectTapGestures(onDoubleTap = { if (scale > 1f) { scale = 1f; shift = Offset.Zero } else scale = 3f }) }
            .graphicsLayer { scaleX = scale; scaleY = scale; translationX = shift.x; translationY = shift.y },
        contentScale = ContentScale.Fit,
    )
}

/** A PDF, its pages one under another, each drawn as it comes into view. */
@Composable
private fun Pages(file: File, broken: () -> Unit) {
    val pdf = remember { runCatching { PdfRenderer(ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)) }.getOrNull() }
    if (pdf == null) return LaunchedEffect(Unit) { broken() }
    // one page can be open at a time, and none when it closes
    val turn = remember { Mutex() }
    var closed by remember { mutableStateOf(false) }
    DisposableEffect(Unit) { onDispose { closed = true; if (turn.tryLock()) runCatching { pdf.close() } } }
    val count = remember { pdf.pageCount }
    LazyColumn(Modifier.fillMaxSize().background(palette.ground), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        items((0 until count).toList()) { n ->
            val page by produceState<Bitmap?>(null) {
                value = withContext(Dispatchers.Default) {
                    turn.withLock {
                        if (closed) { runCatching { pdf.close() }; null } else runCatching {
                            pdf.openPage(n).use { p ->
                                val w = 1440
                                Bitmap.createBitmap(w, (w.toFloat() * p.height / p.width).toInt().coerceIn(1, 6000), Bitmap.Config.ARGB_8888).also { b ->
                                    b.eraseColor(android.graphics.Color.WHITE)
                                    p.render(b, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                                }
                            }
                        }.getOrNull()
                    }
                }
            }
            Box(Modifier.fillMaxWidth().aspectRatio(page?.let { it.width.toFloat() / it.height } ?: 0.707f).background(Color.White)) {
                page?.let { Image(it.asImageBitmap(), "Page ${n + 1} of $count", Modifier.fillMaxSize()) }
            }
        }
        item { Words(plural(count, "page"), Type.small, Modifier.fillMaxWidth(), palette.secondary, align = TextAlign.Center) }
    }
}

/** Sound and video. The controls are Real's own: the system's MediaController takes the Back button for itself. */
@Composable
private fun Player(file: File, broken: () -> Unit) {
    var view by remember { mutableStateOf<VideoView?>(null) }
    var playing by remember { mutableStateOf(false) }
    var at by remember { mutableIntStateOf(0) }
    var length by remember { mutableIntStateOf(0) }
    var sliding by remember { mutableStateOf(false) }
    LaunchedEffect(playing) {
        while (playing) {
            view?.let { if (!sliding) at = it.currentPosition; playing = it.isPlaying }
            delay(100)
        }
    }
    Column(Modifier.fillMaxSize()) {
        Box(Modifier.weight(1f).fillMaxWidth(), Alignment.Center) {
            AndroidView(
                { context ->
                    VideoView(context).apply {
                        view = this
                        isFocusable = false
                        setOnPreparedListener { length = duration.coerceAtLeast(0); start(); playing = true }
                        setOnCompletionListener { playing = false; at = length }
                        setOnErrorListener { _, _, _ -> broken(); true }
                        setVideoPath(file.path)
                    }
                },
                Modifier.fillMaxWidth(), onRelease = { it.stopPlayback() },
            )
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            IconButton(if (playing) Icons.pause else Icons.play, if (playing) "Pause" else "Play") {
                view?.run { if (playing) pause() else start(); playing = !playing }
            }
            Slider(
                at.toFloat(), { sliding = true; at = it.toInt() }, Modifier.weight(1f).semantics { contentDescription = "Position" }, valueRange = 0f..length.coerceAtLeast(1).toFloat(),
                onValueChangeFinished = { view?.seekTo(at); sliding = false },
                colors = SliderDefaults.colors(palette.accent, palette.accent, inactiveTrackColor = palette.fill),
            )
            Words("${clock(at)} / ${clock(length)}", Type.small.copy(fontFeatureSettings = "tnum"), color = palette.secondary, lines = 1)
        }
    }
}

private fun clock(ms: Int) = "%d:%02d".format(Locale.ROOT, ms / 60_000, ms / 1000 % 60)
