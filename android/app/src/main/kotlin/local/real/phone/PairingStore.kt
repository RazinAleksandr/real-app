// The pairings on this phone, in the order they were made, encrypted with a key that never leaves the Android Keystore.
// A pairing's token opens the computer's Real, so it is not in a backup and not readable outside the app.
package local.real.phone

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.core.content.edit
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.serialization.Serializable
import realkit.Pairing
import realkit.RealJson

@Serializable
data class SavedMachine(val pairing: Pairing, val nickname: String? = null)

class PairingStore(context: Context) {
    private val prefs = context.getSharedPreferences("pairings", Context.MODE_PRIVATE)

    fun load(): List<SavedMachine> {
        val raw = prefs.getString(NAME, null) ?: return emptyList()
        // a key the system lost (a restored phone, a reset Keystore) cannot be brought back: pair again
        return runCatching {
            val data = Base64.decode(raw, Base64.NO_WRAP)
            val c = Cipher.getInstance(CIPHER).apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, data, 0, 12)) }
            RealJson.decodeFromString<List<SavedMachine>>(c.doFinal(data, 12, data.size - 12).decodeToString())
        }.getOrElse { emptyList() }
    }

    fun save(list: List<SavedMachine>) {
        if (list.isEmpty()) return prefs.edit(commit = true) { remove(NAME) }
        val c = Cipher.getInstance(CIPHER).apply { init(Cipher.ENCRYPT_MODE, key()) }
        val data = c.iv + c.doFinal(RealJson.encodeToString(list).toByteArray())
        prefs.edit(commit = true) { putString(NAME, Base64.encodeToString(data, Base64.NO_WRAP)) }
    }

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(
                KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build(),
            )
            generateKey()
        }
    }

    private companion object {
        const val NAME = "machines"
        const val ALIAS = "real-pairings"
        const val CIPHER = "AES/GCM/NoPadding"
    }
}
