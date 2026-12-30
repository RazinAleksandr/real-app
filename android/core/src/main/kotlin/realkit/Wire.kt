// What travels inside a relay session, as in server/lib/relay-wire.js: JSON messages, each split into chunks of one
// flag byte (1 = more chunks follow) and up to 60000 bytes of the JSON text. Binary bodies ride as base64.
package realkit

import java.io.ByteArrayOutputStream
import java.net.URI
import java.net.URLDecoder
import java.util.Base64
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json

/** The computer's JSON: a field this app does not know is ignored, an absent one is null. */
val RealJson = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }

/** One message of the session (server/lib/relay-wire.js lists them). Absent fields are left out of the JSON. */
@Serializable
data class WireMessage(
    val t: String,
    val id: Int? = null,
    val m: String? = null,
    val p: String? = null,
    val ct: String? = null,
    val b: String? = null,
    val b64: String? = null,
    val d: String? = null,
    val s: Int? = null,
    val code: Int? = null,
    val token: String? = null,
    val secret: String? = null,
    val label: String? = null,
    val error: String? = null,
    val mac: String? = null,
    val device: Device? = null,
) {
    @Serializable
    data class Device(val id: String, val label: String = "")
}

class WireException(message: String) : Exception(message)

object Wire {
    const val CHUNK = 60000
    const val MAX_MESSAGE = 32 * 1024 * 1024

    fun encode(msg: WireMessage): List<ByteArray> {
        val bytes = RealJson.encodeToString(WireMessage.serializer(), msg).toByteArray()
        return (0 until maxOf(bytes.size, 1) step CHUNK).map { o ->
            val end = minOf(o + CHUNK, bytes.size)
            ByteArray(end - o + 1).also {
                it[0] = if (end < bytes.size) 1 else 0
                bytes.copyInto(it, 1, o, end)
            }
        }
    }

    /** Feed decrypted chunks in order; a message comes back with its last chunk. */
    class Reassembler {
        private val parts = ByteArrayOutputStream()

        fun push(chunk: ByteArray): WireMessage? {
            if (chunk.isEmpty() || chunk[0] !in 0..1) throw WireException("bad chunk")
            parts.write(chunk, 1, chunk.size - 1)
            if (parts.size() > MAX_MESSAGE) throw WireException("too large")
            if (chunk[0].toInt() == 1) return null
            val text = parts.toByteArray().decodeToString()
            parts.reset()
            try {
                return RealJson.decodeFromString(WireMessage.serializer(), text)
            } catch (_: SerializationException) {
                throw WireException("bad message")
            }
        }
    }

    /** Bound into every handshake, so a session for one computer never verifies as another's. */
    fun prologue(hostId: String) = "real-relay/1 $hostId".toByteArray()
}

object Base64Url {
    fun encode(d: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(d)
    fun decode(s: String): ByteArray? = runCatching { Base64.getUrlDecoder().decode(s) }.getOrNull()
}

/** What the computer's QR code carries: `https://<relay>/#pair=v1.<hostId>.<key>.<one-time secret>`. */
class Offer(val base: String, val hostId: String, val key: ByteArray, val secret: String) {
    override fun equals(other: Any?) =
        other is Offer && base == other.base && hostId == other.hostId && key.contentEquals(other.key) && secret == other.secret
    override fun hashCode() = hostId.hashCode()

    companion object {
        private val pattern = Regex("v1\\.([A-Za-z0-9_-]{22})\\.([A-Za-z0-9_-]{43})\\.([A-Za-z0-9_-]{22,64})")

        /** From the scanned text: the whole link (its `#pair=` or `?pair=`), as the camera reads it. */
        fun parse(text: String): Offer? {
            val url = runCatching { URI(text.trim()) }.getOrNull() ?: return null
            val host = url.host ?: return null
            // plain http only for a relay on this device or, in the emulator, on its computer
            if (url.scheme != "https" && !(url.scheme == "http" && host in setOf("127.0.0.1", "localhost", "10.0.2.2"))) return null
            val query = url.rawQuery?.split('&')?.firstOrNull { it.startsWith("pair=") }?.removePrefix("pair=")
                ?.let { URLDecoder.decode(it, "UTF-8") }
            val raw = url.fragment?.takeIf { it.startsWith("pair=") }?.removePrefix("pair=") ?: query ?: return null
            val m = pattern.matchEntire(raw) ?: return null
            val key = Base64Url.decode(m.groupValues[2])?.takeIf { it.size == 32 } ?: return null
            val port = if (url.port >= 0) ":${url.port}" else ""
            return Offer("${url.scheme}://$host$port", m.groupValues[1], key, m.groupValues[3])
        }
    }
}
