// What this phone keeps secret (pairings, the keys of its notifications): encrypted with a key that never leaves the
// Android Keystore, so it is not in a backup and not readable outside the app.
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

class Vault(context: Context, private val name: String) {
    private val prefs = context.getSharedPreferences("pairings", Context.MODE_PRIVATE)

    /** Null: nothing kept, or its key was lost by the system (a restored phone, a reset Keystore): it cannot be brought back. */
    fun read(): String? = prefs.getString(name, null)?.let { raw ->
        runCatching {
            val data = Base64.decode(raw, Base64.NO_WRAP)
            val c = Cipher.getInstance(CIPHER).apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, data, 0, 12)) }
            c.doFinal(data, 12, data.size - 12).decodeToString()
        }.getOrNull()
    }

    fun write(text: String?) {
        if (text == null) return prefs.edit(commit = true) { remove(name) }
        val c = Cipher.getInstance(CIPHER).apply { init(Cipher.ENCRYPT_MODE, key()) }
        val data = c.iv + c.doFinal(text.toByteArray())
        prefs.edit(commit = true) { putString(name, Base64.encodeToString(data, Base64.NO_WRAP)) }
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
        const val ALIAS = "real-pairings"
        const val CIPHER = "AES/GCM/NoPadding"
    }
}
