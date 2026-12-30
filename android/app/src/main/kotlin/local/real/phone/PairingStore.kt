// The pairings on this phone, in the order they were made. A pairing's token opens the computer's Real, so they are in
// the Vault.
package local.real.phone

import android.content.Context
import kotlinx.serialization.Serializable
import realkit.Pairing
import realkit.RealJson

@Serializable
data class SavedMachine(val pairing: Pairing, val nickname: String? = null)

class PairingStore(context: Context) {
    private val vault = Vault(context, "machines")

    fun load(): List<SavedMachine> = vault.read()?.let { runCatching { RealJson.decodeFromString<List<SavedMachine>>(it) }.getOrNull() }.orEmpty()
    fun save(list: List<SavedMachine>) = vault.write(if (list.isEmpty()) null else RealJson.encodeToString(list))
}
