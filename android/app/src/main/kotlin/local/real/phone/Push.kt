// Notifications from every paired computer when a chat waits for an answer or is done (ios/Real/Notifications.swift):
// ask once paired, give each computer an address of this phone and the key it seals for, show what comes, and open the
// chat on a tap. An address the push service no longer knows is made again; when that fails, the app says so.
package local.real.phone

import android.Manifest
import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationCompat
import androidx.core.content.edit
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.Serializable
import realkit.MachineId
import realkit.RealApi
import realkit.RealJson
import realkit.WebPush

/** This phone's address for one computer: `sender` is that computer's key, `name` the app's own name for the address. */
@Serializable
private data class Address(val host: String, val sender: String, val name: String, val keys: WebPush.Keys, val endpoint: String? = null, val checked: Long = 0)

private class Addresses(c: Context) {
    private val vault = Vault(c, "push")
    fun load(): List<Address> = vault.read()?.let { runCatching { RealJson.decodeFromString<List<Address>>(it) }.getOrNull() }.orEmpty()
    fun of(host: String) = load().firstOrNull { it.host == host }
    fun put(a: Address) = vault.write(RealJson.encodeToString(load().filter { it.host != a.host } + a))
    fun take(host: String): Address? {
        val all = load()
        val a = all.firstOrNull { it.host == host } ?: return null
        val left = all - a
        vault.write(if (left.isEmpty()) null else RealJson.encodeToString(left))
        return a
    }
}

/** The computers' side of it: everything here runs on the main thread. */
class Push(private val app: Context) {
    private val prefs = app.getSharedPreferences("app", Context.MODE_PRIVATE)
    private val addresses = Addresses(app)
    private val busy = HashSet<String>()

    enum class State(val label: String) { ON("On"), OFF("Off"), NOT_ASKED("Not Set Up") }

    /** What the system says; read again when the app comes back from its page. */
    var state by mutableStateOf(now()); private set
    /** Whether the system's question was shown: after a No only its page helps. */
    var asked by mutableStateOf(prefs.getBoolean(ASKED, false)); private set
    /** Computers whose notifications cannot come now, by hostId, and why. */
    val problems = mutableStateMapOf<String, String>()

    private fun now() = when {
        app.getSystemService(NotificationManager::class.java).areNotificationsEnabled() -> State.ON
        prefs.getBoolean(ASKED, false) -> State.OFF
        else -> State.NOT_ASKED
    }

    fun look() { state = now() }

    fun wasAsked() {
        prefs.edit { putBoolean(ASKED, true) }
        asked = true
        look()
    }

    /**
     * Gives a computer this phone's address, also when it has it already (it may have lost it). A new address, and one
     * not looked at for half a day, is tried with a message this phone does not show; a dead one is made again.
     */
    suspend fun register(host: String, api: RealApi, fresh: Boolean = false) {
        look()
        if (state != State.ON || !busy.add(host)) return
        try {
            val sender = api.pushKey()
            var a = addresses.of(host)?.takeIf { it.sender == sender && !fresh }
            for (again in listOf(false, true)) {
                if (a == null) {
                    drop(host, api)
                    a = Address(host, sender, "wp:${UUID.randomUUID()}", WebPush.Keys.create()).also(addresses::put)
                }
                val endpoint = PushToken.get(app, sender, a.name)
                if (endpoint == null) { problems[host] = "Google Play services on this phone gave no address for them."; return }
                a.endpoint?.let { old -> if (old != endpoint) runCatching { api.unsubscribePush(old) } }
                val known = endpoint == a.endpoint && System.currentTimeMillis() - a.checked < CHECK
                a = a.copy(endpoint = endpoint).also(addresses::put)
                api.subscribePush(endpoint, a.keys, "Android phone")
                if (known) break
                trying = System.currentTimeMillis()
                val said = api.testPush(endpoint)
                if (said.sent > 0) { addresses.put(a.copy(checked = System.currentTimeMillis())); break }
                // a refusal that is not "gone" is the computer's connection: the next time it connects tries again
                if (said.removed == 0) { problems[host] = "The computer could not reach Google’s push service."; return }
                if (again) { problems[host] = "Google’s push service refused this phone’s address."; return }
                a = null
            }
            problems -= host
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // the session ended on the way: the next one registers
        } finally {
            busy -= host
        }
    }

    /** That computer sends nothing more to this phone, also when it cannot be told now. */
    suspend fun drop(host: String, api: RealApi?) {
        problems -= host
        val a = addresses.take(host) ?: return
        if (api != null && a.endpoint != null) runCatching { api.unsubscribePush(a.endpoint) }
        PushToken.drop(app, a.sender, a.name)
    }

    /** For tests: the push service forgets this phone's address, and the app looks at it again. */
    suspend fun kill(host: String) = addresses.of(host)?.let { PushToken.drop(app, it.sender, it.name); addresses.put(it.copy(checked = 0)) }

    companion object {
        const val OPEN = "local.real.phone.CHAT"
        private const val ASKED = "askedToNotify"
        private const val CHECK = 12 * 3_600_000L
        private const val ID = 73
        /** When this app sent itself a message to try an address: it is not shown. */
        @Volatile private var trying = 0L

        private fun tag(host: String, chat: String) = "$host/$chat"

        fun hide(c: Context, host: String, chat: String) = c.getSystemService(NotificationManager::class.java).cancel(tag(host, chat), ID)

        /** A message from the push service: it is for the computer whose keys open it. */
        fun came(c: Context, body: ByteArray) {
            val (host, m) = Addresses(c).load().firstNotNullOfOrNull { a -> WebPush.open(body, a.keys)?.let { a.host to it } } ?: return
            when (m.kind) {
                "test" -> if (System.currentTimeMillis() - trying < 60_000) return
                // on time also while the phone sleeps, when its own alarm may be late; whichever comes first takes the other off
                "reminder" -> return m.noteId?.let { Reminders.due(c, it) } ?: Unit
            }
            show(c, host, m)
        }

        private fun show(c: Context, host: String, m: WebPush.Message) {
            val nm = c.getSystemService(NotificationManager::class.java)
            val channel = when (m.kind) {
                "needs_input" -> NotificationChannel("needs", "Needs you", NotificationManager.IMPORTANCE_HIGH)
                "moment" -> NotificationChannel("proactive", "Proactive", NotificationManager.IMPORTANCE_DEFAULT)
                else -> NotificationChannel("done", "Done", NotificationManager.IMPORTANCE_DEFAULT)
            }
            nm.createNotificationChannel(channel)
            // one a chat: what it says now takes the place of what it said before
            val tag = tag(host, m.agentId ?: m.suggestionId ?: m.kind.orEmpty())
            val text = preview(m.body).text
            val open = Intent(c, MainActivity::class.java).setAction(OPEN).setData(Uri.fromParts("real", tag, null))
                .putExtra("host", host).putExtra("chat", m.agentId).putExtra("kind", m.kind)
            nm.notify(
                tag, ID,
                NotificationCompat.Builder(c, channel.id).setSmallIcon(R.drawable.ic_notification).setContentTitle(m.title).setContentText(text)
                    .setStyle(NotificationCompat.BigTextStyle().bigText(text)).setCategory(NotificationCompat.CATEGORY_MESSAGE).setAutoCancel(true)
                    .setPriority(if (channel.id == "needs") NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_DEFAULT)
                    .setContentIntent(PendingIntent.getActivity(c, 0, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
                    .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).build(),
            )
        }
    }
}

/** Only Google Play services may send here (the manifest's permission). The app may be closed: its screens do not start. */
class PushReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        if (isOrderedBroadcast) resultCode = Activity.RESULT_OK
        i.getByteArrayExtra("rawData")?.let { Push.came(c, it) }
    }
}

/** What a tapped notification is about. */
class Tapped(val host: String?, val chat: String?, val kind: String?)

/** Turns notifications on: the system's question the first time, then its page for the app. */
@Composable
fun turnOnNotifications(): () -> Unit {
    val c = LocalContext.current
    val model = LocalModel.current
    val question = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { model.push.wasAsked(); model.registerPush() }
    return {
        // the demo asks for nothing
        val may = model.demo == null && android.os.Build.VERSION.SDK_INT >= 33 && (!model.push.asked || (c as? Activity)?.let { ActivityCompat.shouldShowRequestPermissionRationale(it, Manifest.permission.POST_NOTIFICATIONS) } == true)
        if (model.push.state != Push.State.ON && may) question.launch(Manifest.permission.POST_NOTIFICATIONS)
        else c.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, c.packageName))
    }
}

/** Once paired and connected: the system asks the first time (never in the demo). */
@Composable
fun AskToNotify() {
    val model = LocalModel.current
    val ask = turnOnNotifications()
    val due = model.demo == null && model.ready && model.push.state == Push.State.NOT_ASKED && !model.push.asked
    LaunchedEffect(due) { if (due) ask() }
}

/** The chat a notification of this computer names, with this phone's id for it. */
fun AppModel.tapped(t: Tapped) {
    if (demo != null) leaveDemo()
    val m = machines.firstOrNull { it.id == t.host } ?: return
    val chat = MachineId.add(t.chat, m.suffix)
    // a moment's card unfolds in its chat; an idea has no chat
    if (t.kind == "moment") { if (chat == null) proactive.showing = true else proactive.ask(chat) }
    opening = chat ?: return
}
