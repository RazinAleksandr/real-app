// Voice recordings of a note. While one runs a service holds the microphone, so it goes on with the screen off or in
// another app; a call pauses it. The sound goes straight into the note's folder as ADTS, a stream that plays up to its
// last second even when the phone dies, and becomes an ordinary m4a when it ends.
package local.real.phone

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaMetadataRetriever
import android.media.MediaMuxer
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.os.Build
import android.os.IBinder
import android.os.SystemClock
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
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
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import java.io.File
import java.nio.ByteBuffer
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import kotlin.math.log10
import kotlin.math.sin
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import realkit.NewFile
import realkit.Note

class VoiceRecorder(private val app: Application, private val store: JournalStore) {
    /** The note it records into; null: it does not record. */
    var noteId by mutableStateOf<String?>(null); private set
    /** Seconds recorded, without the pauses. */
    var elapsed by mutableStateOf(0.0); private set
    /** 0…1 */
    var level by mutableStateOf(0f); private set
    /** A call has the microphone: it goes on after it. */
    var paused by mutableStateOf(false); private set

    private var recorder: MediaRecorder? = null
    private var file: NewFile? = null
    private var ticking: Job? = null

    /** Starts; false when the microphone cannot be had. The permission is there already. */
    suspend fun start(note: String, model: AppModel): Boolean {
        if (noteId != null) return false
        VoicePlayer.stop()
        noteId = note
        elapsed = 0.0
        val f = runCatching { store.recording(note, "voice-" + LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH-mm-ss")) + ".aac") }.getOrNull()
        @Suppress("DEPRECATION")
        val r = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(app) else MediaRecorder()
        val on = f != null && runCatching {
            r.setAudioSource(MediaRecorder.AudioSource.MIC)
            r.setOutputFormat(MediaRecorder.OutputFormat.AAC_ADTS)
            r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            r.setAudioChannels(1)
            r.setAudioSamplingRate(44_100)
            r.setAudioEncodingBitRate(96_000)
            r.setOutputFile(store.blob(note, f).path)
            r.prepare()
            ContextCompat.startForegroundService(app, Intent(app, RecordingService::class.java))
            r.start()
        }.isSuccess
        if (!on) {
            r.release()
            noteId = null
            app.stopService(Intent(app, RecordingService::class.java))
            if (f != null) store.detach(note, f.name)
            return false
        }
        recorder = r
        file = f
        paused = false
        val audio = app.getSystemService(AudioManager::class.java)
        ticking = model.scope.launch {
            var last = SystemClock.elapsedRealtime()
            while (true) {
                delay(100)
                val now = SystemClock.elapsedRealtime()
                if (!paused) elapsed += (now - last) / 1000.0
                last = now
                level = if (paused) 0f else runCatching { ((20 * log10(r.maxAmplitude.coerceAtLeast(1) / 32767f) + 50) / 50).coerceIn(0f, 1f) }.getOrDefault(0f)
                val call = audio.mode == AudioManager.MODE_IN_CALL || audio.mode == AudioManager.MODE_IN_COMMUNICATION
                if (call != paused) runCatching { if (call) r.pause() else r.resume() }.onSuccess { paused = call }
            }
        }
        return true
    }

    private fun stop(): NewFile? {
        ticking?.cancel()
        runCatching { recorder?.stop() } // it throws when nothing was recorded
        recorder?.release()
        recorder = null
        noteId = null
        app.stopService(Intent(app, RecordingService::class.java))
        return file.also { file = null }
    }

    /** Done: the sound is the note's now. */
    suspend fun finish(note: String) {
        if (noteId == null || noteId != note) return
        val f = stop() ?: return
        val raw = store.blob(note, f)
        val whole = withContext(Dispatchers.IO) {
            val m4a = File(raw.path + ".m4a")
            runCatching { Sound.wrap(raw, m4a) && m4a.renameTo(raw) }.getOrDefault(false).also { m4a.delete() }
        }
        if (raw.length() == 0L) return store.detach(note, f.name)
        store.recorded(note, f.key, if (whole) f.name.removeSuffix("aac") + "m4a" else f.name, if (whole) "audio/mp4" else "audio/aac")
    }

    fun discard(note: String) {
        if (noteId == note) stop()?.let { store.detach(note, it.name) }
    }
}

private object Sound {
    /** An ADTS stream as an m4a, its sound untouched. */
    fun wrap(from: File, to: File): Boolean {
        val x = MediaExtractor()
        try {
            x.setDataSource(from.path)
            if (x.trackCount == 0) return false
            x.selectTrack(0)
            val out = MediaMuxer(to.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            val track = out.addTrack(x.getTrackFormat(0))
            out.start()
            val data = ByteBuffer.allocate(64 * 1024)
            val info = MediaCodec.BufferInfo()
            var n = 0
            while (true) {
                val size = x.readSampleData(data, 0)
                if (size < 0) break
                info.set(0, size, x.sampleTime, MediaCodec.BUFFER_FLAG_KEY_FRAME)
                out.writeSampleData(track, data, info)
                n++
                x.advance()
            }
            if (n == 0) return false
            out.stop()
            out.release()
            return true
        } finally {
            x.release()
        }
    }

    fun length(f: File): Double? = runCatching {
        val r = MediaMetadataRetriever()
        try { r.setDataSource(f.path); r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toDouble()?.div(1000) } finally { r.release() }
    }.getOrNull()
}

/** Keeps the microphone while a recording runs, with its notification: a tap comes back to the note. */
class RecordingService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(CHANNEL, "Voice recording", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val n = NotificationCompat.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_notification).setContentTitle("Recording a note").setContentText("Tap to go back to it.")
            .setContentIntent(open).setOngoing(true).setUsesChronometer(true).setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE).build()
        runCatching { ServiceCompat.startForeground(this, 71, n, if (Build.VERSION.SDK_INT >= 30) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0) }.onFailure { stopSelf() }
        return START_NOT_STICKY
    }

    private companion object { const val CHANNEL = "recording" }
}

/** Plays one recording at a time. */
object VoicePlayer {
    /** "<note>/<file>" of the one that plays. */
    var playing by mutableStateOf<String?>(null); private set
    private var player: MediaPlayer? = null
    private var focus: (() -> Unit)? = null

    fun stop() {
        player?.release()
        player = null
        playing = null
        focus?.invoke()
        focus = null
    }

    /** From a time (a passage of the transcript, an idea). */
    fun play(context: Context, key: String, file: File, from: Double = 0.0) {
        stop()
        val attributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
        val p = MediaPlayer()
        if (runCatching { p.setAudioAttributes(attributes); p.setDataSource(file.path); p.prepare(); if (from > 0) p.seekTo((from * 1000).toInt()); p.start() }.isFailure) return p.release()
        val audio = context.getSystemService(AudioManager::class.java)
        val ask = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT).setAudioAttributes(attributes).setOnAudioFocusChangeListener { if (it < 0) stop() }.build()
        audio.requestAudioFocus(ask)
        focus = { audio.abandonAudioFocusRequest(ask) }
        p.setOnCompletionListener { stop() }
        player = p
        playing = key
    }
}

/** A recording: play or stop, its waveform, its length. */
@Composable
fun VoiceTile(noteId: String, name: String, modifier: Modifier = Modifier, start: Double = 0.0) {
    val store = LocalModel.current.journal
    val context = androidx.compose.ui.platform.LocalContext.current
    val key = "$noteId/$name"
    val playing = VoicePlayer.playing == key
    var file by remember(key) { mutableStateOf<File?>(null) }
    var length by remember(key) { mutableStateOf<Double?>(null) }
    LaunchedEffect(key, store.loaded) {
        file = store.files.file(noteId, name)
        length = file?.let { f -> withContext(Dispatchers.IO) { Sound.length(f) } }
    }
    Row(modifier.clip(CircleShape).background(palette.fill).padding(start = 4.dp, end = 14.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        val f = file
        Box(
            Modifier.size(48.dp).clip(CircleShape).clickable(f != null, role = Role.Button) { if (playing) VoicePlayer.stop() else if (f != null) VoicePlayer.play(context, key, f, start) },
            contentAlignment = Alignment.Center,
        ) { Box(Modifier.size(36.dp).alpha(if (f == null) 0.4f else 1f).background(palette.button, CircleShape), contentAlignment = Alignment.Center) { Glyph(if (playing) Icons.stop else Icons.play, 18.dp, Color.White, if (playing) "Stop" else "Play") } }
        Waveform(name, playing, Modifier.weight(1f, fill = false))
        Words(length?.let(Note::clock) ?: "Voice", Type.note, color = palette.secondary, lines = 1)
    }
}

/** 28 bars, the same for the same recording. */
@Composable
private fun Waveform(seed: String, active: Boolean, modifier: Modifier) {
    val bars = remember(seed) {
        var h = seed.toByteArray().fold(5381L) { a, b -> a * 33 + b }
        List(28) { i -> h = h * 6364136223846793005L + 1442695040888963407L; 0.25f + 0.75f * ((h ushr 33) % 100) / 100f * (0.6f + 0.4f * sin(i / 3f)) }
    }
    val color = if (active) palette.accent else palette.faint
    Canvas(modifier.width(124.dp).height(26.dp).clearAndSetSemantics {}) {
        val step = size.width / bars.size
        val w = 2.5.dp.toPx()
        bars.forEachIndexed { i, v -> val h = (4 + 20 * v).dp.toPx(); drawRoundRect(color, Offset(i * step, (size.height - h) / 2), Size(w, h), CornerRadius(w)) }
    }
}
