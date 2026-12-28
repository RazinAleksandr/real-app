// Pictures: read upright and small enough to show, and made ready for a note. The demo's photos and sounds are drawn here.
package local.real.phone

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.ImageDecoder
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.min
import kotlin.math.sin

object Pictures {
    /** At most `side` pixels on its longer side, turned as the camera held it. null: not a picture this phone can read. */
    fun decode(f: File, side: Int): Bitmap? = runCatching {
        if (Build.VERSION.SDK_INT >= 28) ImageDecoder.decodeBitmap(ImageDecoder.createSource(f)) { d, info, _ ->
            val k = side.toFloat() / maxOf(info.size.width, info.size.height)
            if (k < 1) d.setTargetSize((info.size.width * k).toInt().coerceAtLeast(1), (info.size.height * k).toInt().coerceAtLeast(1))
            d.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        } else old(f, side)
    }.getOrNull()

    private fun old(f: File, side: Int): Bitmap? {
        val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(f.path, o)
        o.inSampleSize = (maxOf(o.outWidth, o.outHeight) / side).coerceAtLeast(1)
        o.inJustDecodeBounds = false
        val b = BitmapFactory.decodeFile(f.path, o) ?: return null
        val turn = when (ExifInterface(f.path).getAttributeInt(ExifInterface.TAG_ORIENTATION, 0)) { 6 -> 90f; 3 -> 180f; 8 -> 270f; else -> return b }
        return Bitmap.createBitmap(b, 0, 0, b.width, b.height, Matrix().apply { postRotate(turn) }, true)
    }

    /** A picked photo as the note keeps it: a JPEG without the place it was taken. */
    fun jpeg(context: Context, from: Uri, to: File) {
        val raw = File(to.path + ".raw")
        try {
            context.contentResolver.openInputStream(from)!!.use { i -> raw.outputStream().use(i::copyTo) }
            val b = decode(raw, 4096) ?: error("This picture could not be read.")
            to.outputStream().use { b.compress(Bitmap.CompressFormat.JPEG, 85, it) }
        } finally {
            raw.delete()
        }
    }
}

object DemoFiles {
    fun make(name: String, f: File): File? {
        f.parentFile?.mkdirs()
        when (name.substringAfterLast('.')) {
            "jpg" -> f.outputStream().use { board(name).compress(Bitmap.CompressFormat.JPEG, 85, it) }
            "m4a" -> f.writeBytes(hum(if (name.startsWith("voice-memo")) 13 else 6))
            else -> return null
        }
        return f
    }

    /** A whiteboard sketch: boxes, arrows, a red mark (ios/Real/Fixtures.swift drawBoard). */
    private fun board(name: String): Bitmap {
        val seed = name.sumOf { it.code }
        val b = Bitmap.createBitmap(800, 600, Bitmap.Config.ARGB_8888)
        val c = Canvas(b)
        c.drawPaint(Paint().apply { shader = LinearGradient(0f, 0f, 800f, 600f, 0xFFF5F5F5.toInt(), 0xFFDBDEDB.toInt(), Shader.TileMode.CLAMP) })
        val pen = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; color = 0xE6242B3D.toInt(); strokeCap = Paint.Cap.ROUND }
        val boxes = (0..2).map { i -> (70f + i * 240 to 170f + (i + seed) % 2 * 120).let { (x, y) -> RectF(x, y, x + 170, y + 110) } }
        for (r in boxes) {
            pen.strokeWidth = 5f
            c.drawRoundRect(r, 10f, 10f, pen)
            pen.strokeWidth = 3f
            for (l in 0..1) {
                val y = r.top + 38 + l * 28
                c.drawPath(Path().apply { moveTo(r.left + 22, y); cubicTo(r.centerX() - 20, y - 6, r.centerX() + 20, y + 7, r.right - 30 - l * 30, y + 2) }, pen)
            }
        }
        pen.strokeWidth = 4f
        for ((a, z) in boxes.zipWithNext()) c.drawPath(Path().apply {
            val (x, y) = z.left - 10 to z.centerY()
            moveTo(a.right + 8, a.centerY())
            quadTo((a.right + z.left) / 2, min(a.centerY(), y) - 40, x, y)
            lineTo(x - 16, y - 12); moveTo(x, y); lineTo(x - 4, y - 20)
        }, pen)
        c.drawOval(RectF(boxes[seed % 3]).apply { inset(-22f, -18f) }, pen.apply { color = 0xD9CC332E.toInt() })
        return b
    }

    /** A quiet hum with pauses, as a WAV: the demo has no voice of its own. */
    private fun hum(seconds: Int): ByteArray {
        val rate = 8000
        val n = seconds * rate
        val out = ByteBuffer.allocate(44 + n * 2).order(ByteOrder.LITTLE_ENDIAN)
        out.put("RIFF".toByteArray()).putInt(36 + n * 2).put("WAVEfmt ".toByteArray()).putInt(16).putShort(1).putShort(1).putInt(rate).putInt(rate * 2).putShort(2).putShort(16).put("data".toByteArray()).putInt(n * 2)
        for (i in 0 until n) {
            val t = i.toDouble() / rate
            out.putShort((1600 * sin(2 * PI * (150 + 25 * sin(t * 5)) * t) * sin(PI * t * 1.7).let { it * it }).toInt().toShort())
        }
        return out.array()
    }
}
