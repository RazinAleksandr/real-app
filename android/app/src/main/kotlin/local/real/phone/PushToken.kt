// A push address (a Web Push endpoint) from the phone's Google Play services, the way a browser gets one: the only
// sender it takes is the computer whose public key asked for it. No Firebase project and no Google library.
package local.real.phone

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull

object PushToken {
    private const val GMS = "com.google.android.gms"
    private const val REGISTER = "com.google.android.c2dm.intent.REGISTER"
    private const val ENDPOINT = "https://fcm.googleapis.com/fcm/send/"

    /** The address for `sender` (its public key, base64url) under this app's own name for it; null: the services gave none. */
    suspend fun get(c: Context, sender: String, name: String): String? = ask(c, sender, name, false)?.getString("registration_id")?.takeIf { it.isNotEmpty() }?.let { ENDPOINT + it }

    /** The address stops working; the push service tells the computer so. A new one needs a new name. */
    suspend fun drop(c: Context, sender: String, name: String) { ask(c, sender, name, true) }

    private suspend fun ask(c: Context, sender: String, name: String, delete: Boolean): Bundle? = withTimeoutOrNull(20_000) {
        val data = Bundle().apply {
            putString("scope", "GCM")
            for (k in listOf("sender", "subscription", "X-subscription")) putString(k, sender)
            for (k in listOf("subtype", "X-subtype")) putString(k, name)
            if (delete) putString("delete", "1")
        }
        suspendCancellableCoroutine { out ->
            val app = c.applicationContext
            var link: ServiceConnection? = null
            fun end(answer: Bundle?) {
                link?.let { runCatching { app.unbindService(it) } }
                link = null
                if (out.isActive) out.resume(answer)
            }
            val answers = Messenger(Handler(Looper.getMainLooper()) { m -> end(m.data.getBundle("data")); true })
            val made = object : ServiceConnection {
                override fun onServiceConnected(n: ComponentName, b: IBinder) {
                    // a request with an answer: what 1, any number of its own
                    val m = Message.obtain(null, 1, 1, 0).apply { replyTo = answers; this.data = Bundle().apply { putBoolean("oneWay", false); putString("pkg", app.packageName); putBundle("data", data) } }
                    runCatching { Messenger(b).send(m) }.onFailure { end(null) }
                }
                override fun onServiceDisconnected(n: ComponentName) = end(null)
                override fun onNullBinding(n: ComponentName) = end(null)
            }
            link = made
            out.invokeOnCancellation { Handler(Looper.getMainLooper()).post { end(null) } }
            if (!runCatching { app.bindService(Intent(REGISTER).setPackage(GMS), made, Context.BIND_AUTO_CREATE) }.getOrDefault(false)) end(null)
        }
    }
}
