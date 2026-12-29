// The phone side of the Real relay, as web/src/relay.js and ios/RealKit's RelayClient.swift: one WebSocket to the relay,
// a Noise NK handshake against the computer's key from the QR code, then the device token (or, the first time, the
// one-time secret), then HTTP requests and WebSockets multiplexed inside the encrypted session. The relay sees only
// ciphertext.
package realkit

import java.util.Base64
import java.util.concurrent.TimeUnit
import kotlin.math.min
import kotlin.math.pow
import kotlin.random.Random
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.channels.ReceiveChannel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString

/** What the app keeps, encrypted, after the first pairing. */
@Serializable
data class Pairing(val base: String, val hostId: String, val key: String, val token: String, val mac: String? = null, val deviceId: String? = null)

sealed interface RelayAuth {
    data class Token(val token: String) : RelayAuth
    data class Pair(val secret: String, val label: String) : RelayAuth
}

class RelayResponse(val status: Int, val contentType: String, val body: ByteArray)

sealed class RelayException(message: String) : Exception(message) {
    class NotReachable(why: String?) : RelayException(why?.let { "The computer is not reachable ($it)" } ?: "The computer is not reachable")
    class Timeout : RelayException("The computer did not answer")
    class ConnectionLost : RelayException("The connection to the computer was lost")
    /** Held back: sending to the agents' AI services is not allowed on this phone. */
    class NotAllowed : RelayException("Not sent. Allow sending in Settings → AI Services.")
}

data class RelayStatus(
    val state: State = State.IDLE,
    val error: String? = null,
    val mac: String? = null,
    /** Failed attempts in a row to reach the relay (0 once the computer answers): a network problem, not a computer that is away. */
    val retries: Int = 0,
) {
    enum class State { IDLE, CONNECTING, WAITING, HANDSHAKE, AUTH, READY, FAILED, STOPPED }

    val ready get() = state == State.READY
    val settled get() = state == State.READY || state == State.FAILED || state == State.STOPPED
}

/** Every field below is touched only on `confined`, one coroutine at a time; the public calls hop there. */
class RelayClient(
    private val base: String,
    private val hostId: String,
    private val key: ByteArray,
    private var auth: RelayAuth,
    private val allowed: () -> Boolean,
    private val http: OkHttpClient = sharedHttp,
    dispatcher: CoroutineDispatcher = Dispatchers.Default,
    private val onPaired: (Pairing) -> Unit = {},
) {
    constructor(p: Pairing, allowed: () -> Boolean) :
        this(p.base, p.hostId, requireNotNull(Base64Url.decode(p.key)), RelayAuth.Token(p.token), allowed) { _status.value = RelayStatus(mac = p.mac) }

    private val confined = dispatcher.limitedParallelism(1)
    private val scope = CoroutineScope(SupervisorJob() + confined)
    private val _status = MutableStateFlow(RelayStatus())
    val status: StateFlow<RelayStatus> get() = _status

    private var ws: WebSocket? = null
    private var generation = 0
    private var stopped = false
    private var handshake: NoiseInitiator? = null
    private var tx: CipherState? = null
    private var rx: CipherState? = null
    private var reassembler = Wire.Reassembler()
    private var attempt = 0
    private var retry: Job? = null
    private var pinger: Job? = null
    private var lastSeen = 0L
    private var nextId = 1
    private val pending = mutableMapOf<Int, CompletableDeferred<RelayResponse>>()
    private val sockets = mutableMapOf<Int, RelaySocket>()

    fun start() {
        scope.launch {
            if (_status.value.state != RelayStatus.State.IDLE && _status.value.state != RelayStatus.State.STOPPED) return@launch
            stopped = false
            connect()
        }
    }

    fun stop() {
        scope.launch {
            stopped = true
            retry?.cancel()
            drop()
            set(RelayStatus.State.STOPPED)
        }
    }

    /** The app came to the foreground or the network came back: reconnect now instead of waiting out the backoff. */
    fun kick() {
        scope.launch {
            if (stopped || _status.value.state == RelayStatus.State.FAILED || _status.value.state == RelayStatus.State.IDLE) return@launch
            val socket = ws
            if (_status.value.ready && socket != null) {
                // a connection that died while the phone slept says nothing: no answer in 5 s, and it is made again
                val gen = generation
                val asked = now()
                socket.send("ping")
                delay(5_000)
                if (gen == generation && lastSeen < asked) closed(gen, now = true)
                return@launch
            }
            retry?.cancel()
            if (ws == null) connect()
        }
    }

    /** Waits until the session is ready, failed or stopped, or the time passes. */
    suspend fun whenSettled(timeoutMs: Long = 10_000): RelayStatus {
        withTimeoutOrNull(timeoutMs) { status.first { it.settled } }
        return status.value
    }

    // requests

    /** An HTTP request to the computer's /api, through the session. Waits for the session when it is not ready yet. */
    suspend fun request(method: String, path: String, body: ByteArray? = null, contentType: String = "application/json"): RelayResponse {
        val text = contentType.startsWith("application/json") || contentType.startsWith("text/")
        val msg = WireMessage(
            t = "req", m = method, p = path, ct = body?.let { contentType },
            b = body?.takeIf { text }?.decodeToString(),
            b64 = body?.takeIf { !text }?.let { Base64.getEncoder().encodeToString(it) },
        )
        if (!allows(msg)) throw RelayException.NotAllowed()
        if (!status.value.ready) whenSettled(REQUEST_TIMEOUT)
        return withContext(confined) {
            if (!_status.value.ready) throw RelayException.NotReachable(_status.value.error)
            val id = ++nextId
            val answer = CompletableDeferred<RelayResponse>()
            pending[id] = answer
            try {
                if (!send(msg.copy(id = id))) throw RelayException.ConnectionLost()
                withTimeoutOrNull(REQUEST_TIMEOUT) { answer.await() } ?: throw RelayException.Timeout()
            } finally {
                pending.remove(id)
            }
        }
    }

    /** A WebSocket to the computer (/ws/events, /ws/term) through the session. */
    fun socket(path: String): RelaySocket {
        val s = RelaySocket(path, this)
        scope.launch {
            if (s.closedByUser) return@launch
            s.id = ++nextId
            sockets[s.id] = s
            if (_status.value.ready) return@launch open(s)
            delay(12_000)
            if (!s.sent && sockets.remove(s.id) != null) s.finish(1006)
        }
        return s
    }

    internal fun socketSend(s: RelaySocket, text: String) {
        scope.launch { if (s.opened) send(WireMessage(t = "wsm", id = s.id, d = text)) }
    }

    internal fun socketClose(s: RelaySocket) {
        scope.launch {
            if (sockets.remove(s.id) != null && s.sent) send(WireMessage(t = "wsc", id = s.id))
            s.finish(1000)
        }
    }

    private fun open(s: RelaySocket) {
        s.sent = send(WireMessage(t = "wso", id = s.id, p = s.path))
    }

    // connection

    private fun set(state: RelayStatus.State, error: String? = _status.value.error) {
        _status.value = _status.value.copy(state = state, error = error, retries = attempt)
    }

    private fun now() = System.nanoTime() / 1_000_000

    private fun connect() {
        if (stopped) return
        val gen = ++generation
        handshake = null
        tx = null
        rx = null
        reassembler = Wire.Reassembler()
        lastSeen = now()
        set(RelayStatus.State.CONNECTING)
        // in the order they come: one queue for the listener's thread, one reader
        val frames = Channel<Any>(Channel.UNLIMITED)
        val url = base.replaceFirst("http", "ws") + "/relay/client?id=$hostId"
        ws = http.newWebSocket(Request.Builder().url(url).build(), object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, text: String) { frames.trySend(text) }
            override fun onMessage(webSocket: WebSocket, bytes: ByteString) { frames.trySend(bytes) }
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null); frames.close() }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { frames.close() }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { frames.close() }
        })
        scope.launch {
            for (f in frames) {
                if (generation != gen) return@launch
                lastSeen = now()
                if (f is ByteString) binary(f.toByteArray()) else text(f as String)
            }
            closed(gen)
        }
        pinger?.cancel()
        pinger = scope.launch {
            while (isActive) {
                delay(20_000)
                if (now() - lastSeen > 70_000) return@launch closed(gen)
                ws?.send("ping")
            }
        }
    }

    private fun closed(gen: Int, now: Boolean = false) {
        if (gen != generation) return
        drop()
        if (stopped || _status.value.state == RelayStatus.State.FAILED) return
        attempt += 1
        val wait = if (now) 0.0 else min(15.0, 0.4 * 2.0.pow(min(attempt - 1, 5))) + Random.nextDouble(0.3)
        set(RelayStatus.State.CONNECTING)
        retry?.cancel()
        retry = scope.launch {
            delay((wait * 1000).toLong())
            connect()
        }
    }

    /** The connection is gone: fail what waits on it and close the sockets (their owners reconnect). */
    private fun drop() {
        generation += 1
        pinger?.cancel()
        ws?.cancel()
        ws = null
        handshake = null
        tx = null
        rx = null
        pending.values.toList().forEach { it.completeExceptionally(RelayException.ConnectionLost()) }
        pending.clear()
        val open = sockets.values.toList()
        sockets.clear()
        open.forEach { it.finish(1006) }
    }

    @Serializable
    private data class HostFrame(val t: String, val online: Boolean? = null)

    private fun text(s: String) {
        if (s == "pong") return
        val f = runCatching { RealJson.decodeFromString<HostFrame>(s) }.getOrNull()?.takeIf { it.t == "host" } ?: return
        if (f.online != true) return set(RelayStatus.State.WAITING)
        if (_status.value.state != RelayStatus.State.WAITING && _status.value.state != RelayStatus.State.CONNECTING) return
        try {
            val hs = NoiseInitiator(key, Wire.prologue(hostId))
            val m1 = hs.writeMessage1("""{"v":1}""".toByteArray())
            handshake = hs
            ws?.send(m1.toByteString())
            set(RelayStatus.State.HANDSHAKE)
        } catch (e: NoiseException) {
            broken(e)
        }
    }

    private fun binary(d: ByteArray) {
        try {
            val hs = handshake
            if (hs != null) {
                val r = hs.readMessage2(d)
                handshake = null
                tx = r.send
                rx = r.recv
                set(RelayStatus.State.AUTH)
                send(when (val a = auth) {
                    is RelayAuth.Token -> WireMessage(t = "auth", token = a.token)
                    is RelayAuth.Pair -> WireMessage(t = "pair", secret = a.secret, label = a.label)
                })
                return
            }
            val plain = rx?.decrypt(d) ?: return
            reassembler.push(plain)?.let(::message)
        } catch (e: NoiseException) {
            broken(e)
        } catch (e: WireException) {
            broken(e)
        }
    }

    private fun broken(e: Exception) {
        set(_status.value.state, "session: ${e.message}")
        closed(generation)
    }

    private fun allows(msg: WireMessage) = allowed() || !AISharing.needsConsent(msg)

    /** The one way out of the phone: every request, key and answer is encrypted and sent here. */
    private fun send(msg: WireMessage): Boolean {
        val socket = ws ?: return false
        val cipher = tx ?: return false
        if (!allows(msg)) return false
        return Wire.encode(msg).all { socket.send(cipher.encrypt(it).toByteString()) }
    }

    private fun message(m: WireMessage) {
        when (m.t) {
            "auth-ok" -> {
                attempt = 0
                _status.value = _status.value.copy(mac = m.mac ?: _status.value.mac)
                m.token?.let { token ->
                    auth = RelayAuth.Token(token)
                    onPaired(Pairing(base, hostId, Base64Url.encode(key), token, m.mac, m.device?.id))
                }
                set(RelayStatus.State.READY, error = null)
                sockets.values.filter { !it.sent }.forEach(::open)
            }
            "auth-fail" -> {
                val e = m.error ?: "auth_failed"
                if (e in FATAL) {
                    set(RelayStatus.State.FAILED, e)
                    drop()
                }
            }
            "res" -> pending.remove(m.id)?.complete(
                RelayResponse(m.s ?: 0, m.ct.orEmpty(), m.b64?.let { Base64.getDecoder().decode(it) } ?: m.b.orEmpty().toByteArray()),
            )
            "wsopen" -> sockets[m.id]?.open()
            "wsm" -> sockets[m.id]?.receive(m.d?.toByteArray() ?: m.b64?.let { Base64.getDecoder().decode(it) } ?: return)
            "wsclose" -> sockets.remove(m.id)?.finish(m.code ?: 1000)
        }
    }

    companion object {
        /** Errors after which reconnecting cannot help: the phone must scan the QR code again. */
        val FATAL = setOf("unknown_device", "offer_expired", "bad_secret", "too_many_devices", "auth_required")
        const val REQUEST_TIMEOUT = 45_000L

        private val sharedHttp by lazy {
            OkHttpClient.Builder().connectTimeout(15, TimeUnit.SECONDS).readTimeout(0, TimeUnit.SECONDS).build()
        }
    }
}

/** A WebSocket to the computer inside the session. Its messages come in order in `events`; Closed is the last one. */
class RelaySocket internal constructor(internal val path: String, private val client: RelayClient) {
    sealed interface Event {
        data object Open : Event
        class Data(val bytes: ByteArray) : Event {
            val text get() = bytes.decodeToString()
        }
        /** 1000: ended on the computer; anything else: the connection dropped. */
        data class Closed(val code: Int) : Event
    }

    internal var id = 0
    internal var sent = false
    internal var opened = false
    @Volatile internal var closedByUser = false
    private var done = false
    private val queue = Channel<Event>(Channel.UNLIMITED)
    val events: ReceiveChannel<Event> get() = queue

    internal fun open() {
        if (opened || done) return
        opened = true
        queue.trySend(Event.Open)
    }

    internal fun receive(bytes: ByteArray) { if (opened) queue.trySend(Event.Data(bytes)) }

    internal fun finish(code: Int) {
        if (done) return
        done = true
        opened = false
        queue.trySend(Event.Closed(code))
        queue.close()
    }

    fun send(text: String) = client.socketSend(this, text)

    fun close() {
        closedByUser = true
        client.socketClose(this)
    }
}
