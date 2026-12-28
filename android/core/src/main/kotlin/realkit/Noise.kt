// Noise_NK_25519_ChaChaPoly_SHA256 (https://noiseprotocol.org/noise.html) on Bouncy Castle's lightweight API: the same
// handshake as server/lib/noise.js and ios/RealKit's Noise.swift. The phone is the initiator and knows the computer's
// static key from the QR code. All three run the same vectors (server/test/relay-vectors.json).
package realkit

import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import org.bouncycastle.crypto.InvalidCipherTextException
import org.bouncycastle.crypto.modes.ChaCha20Poly1305
import org.bouncycastle.crypto.params.AEADParameters
import org.bouncycastle.crypto.params.KeyParameter
import org.bouncycastle.math.ec.rfc7748.X25519

class NoiseException(val kind: Kind) : Exception(kind.name) {
    enum class Kind { LOW_ORDER, OUT_OF_ORDER, SHORT_MESSAGE, NONCE_EXHAUSTED, BAD_KEY, DECRYPT }
}

private fun fail(kind: NoiseException.Kind): Nothing = throw NoiseException(kind)

/** A key and a counter. `decrypt` throws on a forged, altered, replayed or reordered message. */
class CipherState internal constructor(private val key: ByteArray? = null) {
    private var n = 0L

    private fun run(encrypt: Boolean, input: ByteArray, ad: ByteArray): ByteArray {
        val nonce = ByteArray(12)
        for (i in 0 until 8) nonce[4 + i] = (n ushr (8 * i)).toByte()
        val c = ChaCha20Poly1305()
        c.init(encrypt, AEADParameters(KeyParameter(key), 128, nonce, ad))
        val out = ByteArray(c.getOutputSize(input.size))
        val at = c.processBytes(input, 0, input.size, out, 0)
        c.doFinal(out, at)
        return out
    }

    fun encrypt(plaintext: ByteArray, ad: ByteArray = EMPTY): ByteArray {
        if (key == null) return plaintext
        if (n == -1L) fail(NoiseException.Kind.NONCE_EXHAUSTED) // 2^64 - 1 is reserved
        return run(true, plaintext, ad).also { n++ }
    }

    fun decrypt(ciphertext: ByteArray, ad: ByteArray = EMPTY): ByteArray {
        if (key == null) return ciphertext
        if (n == -1L) fail(NoiseException.Kind.NONCE_EXHAUSTED)
        if (ciphertext.size < 16) fail(NoiseException.Kind.DECRYPT)
        try {
            return run(false, ciphertext, ad).also { n++ }
        } catch (_: InvalidCipherTextException) {
            fail(NoiseException.Kind.DECRYPT)
        }
    }
}

internal val EMPTY = ByteArray(0)

private fun sha256(d: ByteArray) = MessageDigest.getInstance("SHA-256").digest(d)

private fun hmac(key: ByteArray, d: ByteArray): ByteArray =
    Mac.getInstance("HmacSHA256").run { init(SecretKeySpec(key, "HmacSHA256")); doFinal(d) }

private fun hkdf2(ck: ByteArray, ikm: ByteArray): Pair<ByteArray, ByteArray> {
    val t = hmac(ck, ikm)
    val o1 = hmac(t, byteArrayOf(1))
    return o1 to hmac(t, o1 + 2)
}

private fun dh(priv: ByteArray, pub: ByteArray): ByteArray {
    if (pub.size != 32) fail(NoiseException.Kind.BAD_KEY)
    val out = ByteArray(32)
    // false when the shared secret is all zeros: a low-order key
    if (!X25519.calculateAgreement(priv, 0, pub, 0, out, 0)) fail(NoiseException.Kind.LOW_ORDER)
    return out
}

private fun privateKey(raw: ByteArray?): ByteArray {
    if (raw != null) return if (raw.size == 32) raw.copyOf() else fail(NoiseException.Kind.BAD_KEY)
    return ByteArray(32).also { X25519.generatePrivateKey(SecureRandom(), it) }
}

private fun publicKey(priv: ByteArray) = ByteArray(32).also { X25519.generatePublicKey(priv, 0, it, 0) }

private class SymmetricState(prologue: ByteArray) {
    var h = "Noise_NK_25519_ChaChaPoly_SHA256".toByteArray() // exactly 32 bytes: the initial h without hashing
    private var ck = h
    private var cs = CipherState()

    init { mixHash(prologue) }

    fun mixHash(d: ByteArray) { h = sha256(h + d) }

    fun mixKey(ikm: ByteArray) {
        val (next, k) = hkdf2(ck, ikm)
        ck = next
        cs = CipherState(k)
    }

    fun encryptAndHash(pt: ByteArray) = cs.encrypt(pt, h).also { mixHash(it) }

    fun decryptAndHash(ct: ByteArray) = cs.decrypt(ct, h).also { mixHash(ct) }

    fun split(): Pair<CipherState, CipherState> {
        val (k1, k2) = hkdf2(ck, EMPTY)
        return CipherState(k1) to CipherState(k2)
    }
}

class NoiseSession(val payload: ByteArray, val send: CipherState, val recv: CipherState, val hash: ByteArray)

private const val MIN_MESSAGE = 32 + 16 // e + an empty payload's tag

/** The phone: -> e, es   <- e, ee. `ephemeral` is for test vectors only. */
class NoiseInitiator(private val remoteStatic: ByteArray, prologue: ByteArray, ephemeral: ByteArray? = null) {
    private val ss = SymmetricState(prologue)
    private val e = privateKey(ephemeral)
    private var stage = 0

    init {
        if (remoteStatic.size != 32) fail(NoiseException.Kind.BAD_KEY)
        ss.mixHash(remoteStatic)
    }

    fun writeMessage1(payload: ByteArray = EMPTY): ByteArray {
        if (stage != 0) fail(NoiseException.Kind.OUT_OF_ORDER)
        stage = 1
        val pub = publicKey(e)
        ss.mixHash(pub)
        ss.mixKey(dh(e, remoteStatic))
        return pub + ss.encryptAndHash(payload)
    }

    fun readMessage2(msg: ByteArray): NoiseSession {
        if (stage != 1) fail(NoiseException.Kind.OUT_OF_ORDER)
        stage = 2
        if (msg.size < MIN_MESSAGE) fail(NoiseException.Kind.SHORT_MESSAGE)
        val re = msg.copyOf(32)
        ss.mixHash(re)
        ss.mixKey(dh(e, re))
        val payload = ss.decryptAndHash(msg.copyOfRange(32, msg.size))
        val (c1, c2) = ss.split()
        return NoiseSession(payload, send = c1, recv = c2, hash = ss.h)
    }
}

/** The computer's side, for tests: the computer itself runs server/lib/noise.js. */
class NoiseResponder(staticPriv: ByteArray, prologue: ByteArray, private val ephemeral: ByteArray? = null) {
    private val ss = SymmetricState(prologue)
    private val s = privateKey(staticPriv)
    private var re = EMPTY
    private var stage = 0

    init { ss.mixHash(publicKey(s)) }

    fun readMessage1(msg: ByteArray): ByteArray {
        if (stage != 0) fail(NoiseException.Kind.OUT_OF_ORDER)
        stage = 1
        if (msg.size < MIN_MESSAGE) fail(NoiseException.Kind.SHORT_MESSAGE)
        re = msg.copyOf(32)
        ss.mixHash(re)
        ss.mixKey(dh(s, re))
        return ss.decryptAndHash(msg.copyOfRange(32, msg.size))
    }

    /** The message, and the session from the computer's side. */
    fun writeMessage2(payload: ByteArray = EMPTY): Pair<ByteArray, NoiseSession> {
        if (stage != 1) fail(NoiseException.Kind.OUT_OF_ORDER)
        stage = 2
        val e = privateKey(ephemeral)
        val pub = publicKey(e)
        ss.mixHash(pub)
        ss.mixKey(dh(e, re))
        val message = pub + ss.encryptAndHash(payload)
        val (c1, c2) = ss.split()
        return message to NoiseSession(payload, send = c2, recv = c1, hash = ss.h)
    }
}
