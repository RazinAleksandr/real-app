// A note's reminders on this phone: an alarm at its time, a notification with Later and Done, both also without the
// computer (what they change waits in the journal). The computer's own reminder event only refreshes the note.
package local.real.phone

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalContext
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.core.content.edit
import realkit.Note

object Reminders {
    private const val CHANNEL = "reminders"
    private const val TIMES = "times"
    private var set: Map<String, Long>? = null

    fun allowed(c: Context) = Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    private fun prefs(c: Context) = c.getSharedPreferences("reminders", Context.MODE_PRIVATE)

    /** `code` keeps a note's two alarms apart. */
    private fun alarm(c: Context, id: String, code: Int) =
        PendingIntent.getBroadcast(c, code, Intent(c, ReminderReceiver::class.java).setAction(ReminderReceiver.DUE).setData(Uri.fromParts("note", id, null)), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    /** Exact where Android lets an app be exact. Elsewhere two alarms, and the first to come takes the other off: one at most
     * 10 minutes late, which waits while the phone sleeps deeply, and one that wakes it but may be up to an hour late. */
    private fun set(c: Context, id: String, at: Long) {
        val alarms = c.getSystemService(AlarmManager::class.java)
        if (Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms()) return alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarm(c, id, 0))
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarm(c, id, 0))
        alarms.setWindow(AlarmManager.RTC_WAKEUP, at, 10 * 60_000L, alarm(c, id, 1))
    }

    fun cancel(c: Context, id: String) = c.getSystemService(AlarmManager::class.java).let { for (code in 0..1) it.cancel(alarm(c, id, code)) }

    /** The reminders to come are the alarms on this phone; one moved, done or gone takes its alarm and notification off. */
    fun sync(c: Context, notes: List<Note>) {
        val now = System.currentTimeMillis()
        val next = notes.filter { it.remindAt != null }.associate { it.id to it.remindAt!!.toLong() }
        val before = set ?: prefs(c).getStringSet(TIMES, emptySet())!!.associate { it.substringBefore(' ') to it.substringAfter(' ').toLong() }
        if (next == before && set != null) return
        for ((id, _) in before) if (id !in next) { cancel(c, id); hide(c, id) }
        for ((id, at) in next) {
            if (before[id] != at) hide(c, id)
            // set again also when nothing changed: the phone may have been turned off meanwhile
            if (at > now) set(c, id, at)
        }
        set = next
        prefs(c).edit { putStringSet(TIMES, next.map { "${it.key} ${it.value}" }.toSet()) }
    }

    fun hide(c: Context, id: String) = c.getSystemService(NotificationManager::class.java).cancel(id, 72)

    fun show(c: Context, n: Note, place: String?) {
        if (!allowed(c)) return
        val m = c.getSystemService(NotificationManager::class.java)
        m.createNotificationChannel(NotificationChannel(CHANNEL, "Reminders", NotificationManager.IMPORTANCE_HIGH))
        fun act(action: String) = PendingIntent.getBroadcast(c, 0, Intent(c, ReminderReceiver::class.java).setAction(action).setData(Uri.fromParts("note", n.id, null)), PendingIntent.FLAG_IMMUTABLE)
        val open = PendingIntent.getActivity(c, 0, Intent(c, MainActivity::class.java).setAction(OPEN).setData(Uri.fromParts("note", n.id, null)), PendingIntent.FLAG_IMMUTABLE)
        m.notify(n.id, 72, NotificationCompat.Builder(c, CHANNEL).setSmallIcon(R.drawable.ic_notification).setContentTitle(n.headline).setContentText(place)
            .setCategory(NotificationCompat.CATEGORY_REMINDER).setPriority(NotificationCompat.PRIORITY_HIGH).setAutoCancel(true).setContentIntent(open)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).addAction(0, "Later", act(ReminderReceiver.LATER)).addAction(0, "Done", act(ReminderReceiver.DONE)).build())
    }

    const val OPEN = "local.real.phone.NOTE"
}

/** Asks to notify, the first time a reminder is set (Android 13 and later). */
@Composable
fun askToNotify(): () -> Unit {
    val c = LocalContext.current
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
    return { if (!Reminders.allowed(c)) launcher.launch(Manifest.permission.POST_NOTIFICATIONS) }
}

class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        // the app's model reads the notes this phone keeps; after a restart of the phone that alone sets the alarms again
        val store = (c.applicationContext as RealApplication).model.journal
        val id = i.data?.schemeSpecificPart ?: return
        val n = store.note(id) ?: return
        when (i.action) {
            DUE -> if (n.isDue(System.currentTimeMillis() + 60_000)) { Reminders.cancel(c, id); Reminders.show(c, n, store.placeName(n)) }
            LATER -> { Reminders.hide(c, id); store.remind(id, System.currentTimeMillis() + 3_600_000.0) }
            DONE -> { Reminders.hide(c, id); store.remind(id, null) }
        }
    }

    companion object {
        const val DUE = "local.real.phone.DUE"
        const val LATER = "local.real.phone.LATER"
        const val DONE = "local.real.phone.DONE"
    }
}
