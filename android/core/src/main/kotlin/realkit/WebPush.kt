// The receiving half of Web Push (RFC 8291, RFC 8188): this phone's keys for one computer and the decryption of what it
// sends. The push service carries the message sealed; only the computer and this phone can read it.
package realkit

import java.math.BigInteger
import java.nio.ByteBuffer
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.SecureRandom
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPrivateKeySpec
import java.security.spec.ECPublicKeySpec
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlinx.serialization.Serializable

object WebPush {
    /** One subscription's keys, base64url: a P-256 pair (the private scalar, the public point) and 16 random bytes. */
    @Serializable
    data class Keys(val secret: String, val p256dh: String, val auth: String) {
        companion object {
            fun create(): Keys {
                val pair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
                val point = (pair.public as ECPublicKey).w
                return Keys(
                    b64(fixed((pair.private as ECPrivateKey).s)), b64(byteArrayOf(4) + fixed(point.affineX) + fixed(point.affineY)),
                    b64(ByteArray(16).also(SecureRandom()::nextBytes)),
                )
            }
        }
    }

    /** What the computer says in a notification (server/lib/push.js). */
    @Serializable
    data class Message(
        val title: String = "Real", val body: String = "",
        /** needs_input · done · moment · reminder · test */
        val kind: String? = null,
        val agentId: String? = null, val noteId: String? = null, val suggestionId: String? = null,
    )

    /** The message, or null when it was not sealed for these keys. */
    fun open(body: ByteArray, keys: Keys): Message? = runCatching { RealJson.decodeFromString<Message>(decrypt(body, keys).decodeToString()) }.getOrNull()

    fun decrypt(body: ByteArray, keys: Keys): ByteArray {
        val from = ByteBuffer.wrap(body)
        val salt = ByteArray(16).also(from::get)
        val record = from.int
        val sender = ByteArray(from.get().toInt() and 0xff).also(from::get)
        require(sender.size == 65 && sender[0].toInt() == 4) { "not a P-256 point" }
        val sealed = ByteArray(from.remaining()).also(from::get)
        require(sealed.size <= record) { "more than one record" }

        val curve = AlgorithmParameters.getInstance("EC").run { init(ECGenParameterSpec("secp256r1")); getParameterSpec(ECParameterSpec::class.java) }
        val factory = KeyFactory.getInstance("EC")
        val point = ECPoint(BigInteger(1, sender.copyOfRange(1, 33)), BigInteger(1, sender.copyOfRange(33, 65)))
        val shared = KeyAgreement.getInstance("ECDH").run {
            init(factory.generatePrivate(ECPrivateKeySpec(BigInteger(1, unb64(keys.secret)), curve)))
            doPhase(factory.generatePublic(ECPublicKeySpec(point, curve)), true)
            generateSecret()
        }
        val one = byteArrayOf(1)
        val ikm = hmac(hmac(unb64(keys.auth), shared), "WebPush: info\u0000".toByteArray(), unb64(keys.p256dh), sender, one)
        val prk = hmac(salt, ikm)
        val key = hmac(prk, "Content-Encoding: aes128gcm\u0000".toByteArray(), one).copyOf(16)
        val nonce = hmac(prk, "Content-Encoding: nonce\u0000".toByteArray(), one).copyOf(12)
        val padded = Cipher.getInstance("AES/GCM/NoPadding").run { init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce)); doFinal(sealed) }
        // the last record ends with a 2 and zeros
        val end = padded.indexOfLast { it.toInt() != 0 }
        require(end >= 0 && padded[end].toInt() == 2) { "bad padding" }
        return padded.copyOf(end)
    }

    private fun hmac(key: ByteArray, vararg parts: ByteArray): ByteArray =
        Mac.getInstance("HmacSHA256").run { init(SecretKeySpec(key, "HmacSHA256")); parts.forEach(::update); doFinal() }

    /** 32 bytes, whatever the number's own length. */
    private fun fixed(n: BigInteger): ByteArray = n.toByteArray().let { if (it.size >= 32) it.copyOfRange(it.size - 32, it.size) else ByteArray(32 - it.size) + it }

    private fun b64(b: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(b)
    private fun unb64(s: String): ByteArray = Base64.getUrlDecoder().decode(s)
}
