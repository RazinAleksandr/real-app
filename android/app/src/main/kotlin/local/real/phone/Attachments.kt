// Photos, files and AJournal notes for the message being written (ios/Real/ChatAttachments.swift). A photo or file goes
// to the computer as soon as it is picked, so Send has only its path to paste, as a file dropped on the computer's own
// terminal. A note goes in as its file, which the computer writes.
package local.real.phone

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.util.UUID
import kotlin.math.max
import kotlin.math.roundToInt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import realkit.AttachmentSteps
import realkit.MessageAttachments

data class ChatAttachment(
    /** The file's name on the computer's side; a note's title. */
    val name: String,
    /** A photo's thumbnail (a note's first picture). */
    val thumb: Bitmap? = null,
    /** Where it is on the computer; null while it goes there. */
    val path: String? = null,
    val failed: Boolean = false,
    val note: NoteRef? = null,
    val id: String = UUID.randomUUID().toString(),
) {
    /** An AJournal note: how a message names its file (MessageAttachments.noteWord), its pictures there, its voice notes. */
    data class NoteRef(val id: String, val word: String? = null, val images: List<String> = emptyList(), val voices: Int = 0) {
        val line get() = listOfNotNull("Note", plural(images.size, "image").takeIf { images.isNotEmpty() }, plural(voices, "voice note").takeIf { voices > 0 }).joinToString(" · ")
    }

    val isImage get() = thumb != null && note == null
    val item get() = AttachmentSteps.Item(
        when {
            path == null -> emptyList()
            note != null -> listOf(note.word ?: MessageAttachments.quoted(path)) + note.images.map(MessageAttachments::quoted)
            else -> listOf(MessageAttachments.quoted(path))
        },
        note != null,
    )

    companion object {
        /** At most 10 a message, and 30 MB each (the computer's limit for an upload). */
        const val MOST = 10
        const val MAX_BYTES = 30L * 1024 * 1024

        /** "[Image #1] [report.pdf] text": how the message reads until the transcript has it. */
        fun label(text: String, items: List<ChatAttachment>): String {
            var n = 0
            return (items.map { a -> if (a.note != null) a.item.words.joinToString(" ") else if (a.isImage) "[Image #${++n}]" else "[${a.name}]" } + text).filter { it.isNotEmpty() }.joinToString(" ")
        }

        fun mime(name: String) = MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase()) ?: "application/octet-stream"
    }
}

/** A file picked on the phone: read, a photo made a JPEG. */
class Picked(val name: String, val data: ByteArray, val thumb: Bitmap?)

object Pick {
    class Refused(message: String) : Exception(message)

    /** "photo-2026-12-29T10-15-00-1.jpg" */
    private fun photoName(n: Int) = "photo-${LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH-mm-ss"))}-$n.jpg"

    suspend fun photo(context: Context, uri: Uri, n: Int): Picked = withContext(Dispatchers.IO) {
        val raw = read(context, uri, "the photo", Long.MAX_VALUE)
        val image = decode(raw, 2048) ?: throw Refused("Couldn’t read the photo.")
        val out = ByteArrayOutputStream()
        image.compress(Bitmap.CompressFormat.JPEG, 80, out)
        Picked(photoName(n), out.toByteArray(), small(image))
    }

    suspend fun file(context: Context, uri: Uri): Picked = withContext(Dispatchers.IO) {
        val (name, size) = runCatching {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) to (if (c.isNull(1)) 0L else c.getLong(1)) else null }
        }.getOrNull() ?: ((uri.lastPathSegment ?: "file") to 0L)
        if (size > ChatAttachment.MAX_BYTES) throw tooLarge(name)
        val data = read(context, uri, name, ChatAttachment.MAX_BYTES)
        Picked(name, data, if (ChatAttachment.mime(name).startsWith("image/")) decode(data, 512)?.let(::small) else null)
    }

    private fun tooLarge(name: String) = Refused("$name is over 30 MB, the most a chat takes.")

    /** All of it, but never more than `most` in memory. */
    private fun read(context: Context, uri: Uri, name: String, most: Long): ByteArray {
        val out = ByteArrayOutputStream()
        try {
            (context.contentResolver.openInputStream(uri) ?: throw Refused("Couldn’t read $name.")).use { s ->
                val buffer = ByteArray(64 * 1024)
                while (true) {
                    val n = s.read(buffer)
                    if (n < 0) break
                    if (out.size() + n > most) throw tooLarge(name)
                    out.write(buffer, 0, n)
                }
            }
        } catch (e: Refused) {
            throw e
        } catch (_: Exception) {
            throw Refused("Couldn’t read $name.")
        }
        return out.toByteArray()
    }

    private fun small(b: Bitmap) = b.scaled(256f / max(b.width, b.height))
    private fun Bitmap.scaled(k: Float) = if (k >= 1f) this else Bitmap.createScaledBitmap(this, (width * k).roundToInt().coerceAtLeast(1), (height * k).roundToInt().coerceAtLeast(1), true)

    /** A picture no larger than `long` px on its long side, turned as the camera held it, on white where it is clear. */
    fun decode(data: ByteArray, long: Int): Bitmap? = runCatching {
        val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(data, 0, data.size, o)
        if (o.outWidth <= 0) return null
        var sample = 1
        while (max(o.outWidth, o.outHeight) / (sample * 2) >= long) sample *= 2
        val b = BitmapFactory.decodeByteArray(data, 0, data.size, BitmapFactory.Options().apply { inSampleSize = sample }) ?: return null
        val turn = when (runCatching { ExifInterface(ByteArrayInputStream(data)).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1) }.getOrDefault(1)) {
            ExifInterface.ORIENTATION_ROTATE_90 -> 90f
            ExifInterface.ORIENTATION_ROTATE_180 -> 180f
            ExifInterface.ORIENTATION_ROTATE_270 -> 270f
            else -> 0f
        }
        val sized = b.scaled(long / max(b.width, b.height).toFloat())
        val upright = if (turn == 0f) sized else Bitmap.createBitmap(sized, 0, 0, sized.width, sized.height, Matrix().apply { postRotate(turn) }, true)
        if (!upright.hasAlpha()) upright else Bitmap.createBitmap(upright.width, upright.height, Bitmap.Config.ARGB_8888).also { flat ->
            Canvas(flat).apply { drawColor(android.graphics.Color.WHITE); drawBitmap(upright, 0f, 0f, null) }
        }
    }.getOrNull()
}

/** The attachments over the composer: a photo's thumbnail, a file's name or a note's card, each with a spinner while it
 * goes to the computer, and × to take it out. */
@Composable
fun AttachmentStrip(items: List<ChatAttachment>, remove: (ChatAttachment) -> Unit) =
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), Arrangement.spacedBy(8.dp)) {
        for (a in items) Box(Modifier.height(72.dp).clip(RoundedCornerShape(14.dp)).background(palette.fill)) {
            val state = if (a.failed) "Not sent" else if (a.path == null) "Sending" else null
            Row(
                Modifier.fillMaxHeight().semantics(mergeDescendants = true) { if (a.isImage) contentDescription = "Photo ${a.name}"; if (state != null) stateDescription = state },
                Arrangement.spacedBy(10.dp), Alignment.CenterVertically,
            ) {
                if (a.isImage) Image(a.thumb!!.asImageBitmap(), null, Modifier.size(72.dp), contentScale = ContentScale.Crop) else {
                    Box(Modifier.padding(start = 10.dp).size(if (a.note != null) 48.dp else 24.dp).clip(RoundedCornerShape(8.dp)).background(if (a.note != null) palette.fill else Color.Transparent), Alignment.Center) {
                        if (a.thumb != null) Image(a.thumb.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) else Glyph(if (a.note != null) Icons.journal else Icons.file, 24.dp)
                    }
                    Column(Modifier.widthIn(max = 150.dp), Arrangement.spacedBy(2.dp)) {
                        Words(a.name, Type.note.copy(fontWeight = FontWeight.SemiBold), lines = if (a.note != null) 1 else 2)
                        if (a.note != null) Words(a.note.line, Type.small, color = palette.secondary, lines = 1)
                    }
                    Box(Modifier.size(38.dp))
                }
            }
            if (a.isImage && state != null) Box(Modifier.size(72.dp).background(Color.Black.copy(alpha = 0.35f)))
            val center = if (a.isImage) Modifier.align(Alignment.Center) else Modifier.align(Alignment.BottomEnd).padding(10.dp)
            if (a.failed) Glyph(Icons.warning, 22.dp, if (a.isImage) Color.White else palette.failed, modifier = center)
            else if (a.path == null) CircularProgressIndicator(center.size(20.dp), if (a.isImage) Color.White else palette.secondary, 2.dp)
            // a small × in a target of 48 dp
            Box(
                Modifier.align(Alignment.TopEnd).size(48.dp).clickable(role = Role.Button) { remove(a) }.semantics { contentDescription = if (a.isImage) "Remove Photo" else "Remove ${a.name}" }.padding(4.dp), Alignment.TopEnd,
            ) { Box(Modifier.size(24.dp).background(Color.Black.copy(alpha = 0.6f), CircleShape), Alignment.Center) { Glyph(Icons.close, 14.dp, Color.White) } }
        }
    }
