package com.magickite.anywhere

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

/*
 * Notifications: "Claude is done" and "Claude needs you". The server keeps a short list of events (turns from
 * this app, plus desktop and terminal sessions through Claude Code hooks); WatchService, a foreground service,
 * long-polls it (GET /api/notifications?after=…&wait=50) and shows new ones. No Google/Firebase: it all stays
 * on the tailnet. Started on app launch, after a reboot and after an update.
 */

data class ClaudeEvent(
    val id: Long, val time: Long, val kind: String, val source: String,
    val sessionId: String?, val cwd: String?, val title: String, val text: String,
)

object Notifier {
    const val CH_INPUT = "claude-input"
    const val CH_DONE = "claude-done"
    const val CH_SERVICE = "watch"
    const val EXTRA_SESSION = "session"
    const val EXTRA_CWD = "cwd"
    const val EXTRA_TITLE = "title"

    /** The chat on screen while the app is in front (null otherwise): no notification for what you're looking at. */
    @Volatile var visibleChat: String? = null
    @Volatile var appInFront = false

    fun prefs(ctx: Context): SharedPreferences = ctx.getSharedPreferences("anywhere_notify", Context.MODE_PRIVATE)
    private fun main(ctx: Context) = ctx.getSharedPreferences("anywhere", Context.MODE_PRIVATE)

    fun enabled(ctx: Context) = prefs(ctx).getBoolean("enabled", true)
    fun appChats(ctx: Context) = prefs(ctx).getBoolean("app", true)
    fun otherSessions(ctx: Context) = prefs(ctx).getBoolean("others", true)
    fun set(ctx: Context, key: String, on: Boolean) { prefs(ctx).edit().putBoolean(key, on).apply(); sync(ctx) }

    fun canNotify(ctx: Context) = Build.VERSION.SDK_INT < 33 ||
        ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
    fun unrestricted(ctx: Context) =
        (ctx.getSystemService(Context.POWER_SERVICE) as PowerManager).isIgnoringBatteryOptimizations(ctx.packageName)

    fun server(ctx: Context): Pair<String, String>? {
        val p = main(ctx)
        val s = p.getString("server", null)?.trim()?.trimEnd('/') ?: DEFAULT_SERVER
        val t = p.getString("token", "") ?: ""
        return if (t.isBlank()) null else s to t
    }

    /** Start or stop the service to match the settings and sign-in. Safe to call from anywhere. */
    fun sync(ctx: Context) {
        val i = Intent(ctx, WatchService::class.java)
        if (enabled(ctx) && server(ctx) != null) {
            try { ContextCompat.startForegroundService(ctx, i) } catch (e: Exception) { /* not allowed from the background now */ }
        } else ctx.stopService(i)
    }

    fun channels(ctx: Context) {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CH_INPUT, "Claude needs you", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "Claude asked a question or wants permission"; enableVibration(true)
        })
        nm.createNotificationChannel(NotificationChannel(CH_DONE, "Claude finished", NotificationManager.IMPORTANCE_DEFAULT).apply {
            description = "A reply or task is done"
        })
        nm.createNotificationChannel(NotificationChannel(CH_SERVICE, "Watching for replies", NotificationManager.IMPORTANCE_MIN).apply {
            description = "The always-on connection that delivers notifications. You can hide this one."; setShowBadge(false)
        })
    }

    fun cursor(ctx: Context): Long = prefs(ctx).getLong("after", -1)
    fun setCursor(ctx: Context, v: Long) = prefs(ctx).edit().putLong("after", v).apply()

    fun wanted(ctx: Context, e: ClaudeEvent): Boolean {
        if (e.source == "test") return true
        if (e.source == "app" && !appChats(ctx)) return false
        if (e.source != "app" && !otherSessions(ctx)) return false
        return !(appInFront && e.sessionId != null && e.sessionId == visibleChat)
    }

    fun openIntent(ctx: Context, e: ClaudeEvent): Intent =
        Intent(ctx, MainActivity::class.java).setAction("anywhere.open.${e.sessionId ?: e.id}")
            .putExtra(EXTRA_SESSION, e.sessionId).putExtra(EXTRA_CWD, e.cwd).putExtra(EXTRA_TITLE, e.title)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)

    @SuppressLint("MissingPermission")
    fun show(ctx: Context, e: ClaudeEvent) {
        if (!canNotify(ctx) || !wanted(ctx, e)) return
        val id = (e.sessionId ?: e.id.toString()).hashCode()
        val pi = PendingIntent.getActivity(ctx, id, openIntent(ctx, e), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val input = e.kind == "input"
        val head = when (e.kind) { "input" -> "Claude needs you"; "error" -> "Claude stopped"; else -> "Claude is done" }
        val where = when (e.source) { "desktop" -> " · desktop"; "cli" -> " · terminal"; else -> "" }
        val body = e.text.ifBlank { head }
        val n = Notification.Builder(ctx, if (input) CH_INPUT else CH_DONE)
            .setSmallIcon(R.drawable.ic_stat_anywhere)
            .setContentTitle(e.title)
            .setSubText(head + where)
            .setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setWhen(e.time).setShowWhen(true)
            .setColor(0xFFC8643B.toInt())
            .setCategory(if (input) Notification.CATEGORY_REMINDER else Notification.CATEGORY_STATUS)
            .setContentIntent(pi).setAutoCancel(true)
            .setGroup("claude")      // never bundled with the service's own notification (a tap would miss the chat)
            .build()
        ctx.getSystemService(NotificationManager::class.java).notify(id, n)
    }

    fun cancelFor(ctx: Context, sessionId: String) =
        ctx.getSystemService(NotificationManager::class.java).cancel(sessionId.hashCode())
}

class WatchService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var job: Job? = null
    private var watching: Pair<String, String>? = null
    @Volatile private var online: Boolean? = null
    private val nudge = MutableStateFlow(0)      // bumped when the network changes: retry right away
    private var netCb: ConnectivityManager.NetworkCallback? = null
    private val http = OkHttpClient.Builder().connectTimeout(10, TimeUnit.SECONDS).readTimeout(75, TimeUnit.SECONDS).build()

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        Notifier.channels(this)
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) { nudge.value++ }
            override fun onLost(network: Network) { nudge.value++ }
        }
        runCatching { getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(cb); netCb = cb }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val n = status()
        if (Build.VERSION.SDK_INT >= 34) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE) else startForeground(ID, n)
        val srv = Notifier.server(this)
        if (!Notifier.enabled(this) || srv == null) { stopSelf(); return START_NOT_STICKY }
        if (srv != watching || job?.isActive != true) {
            job?.cancel()
            watching = srv
            job = scope.launch { watch(srv.first, srv.second) }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        netCb?.let { runCatching { getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(it) } }
        scope.cancel()
        super.onDestroy()
    }

    private suspend fun watch(base: String, token: String) {
        var backoff = 5_000L
        while (scope.isActive) {
            try {
                poll(base, token)
                backoff = 5_000L
                setOnline(true)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                setOnline(false)
                val seen = nudge.value
                withTimeoutOrNull(backoff) { nudge.first { it != seen } }
                backoff = minOf(backoff * 2, 120_000L)
            }
        }
    }

    private suspend fun poll(base: String, token: String) {
        val after = Notifier.cursor(this)
        val first = after < 0
        val o = JSONObject(get(base, token, if (first) "/api/notifications" else "/api/notifications?after=$after&wait=50"))
        val last = o.optLong("last")
        val arr = o.optJSONArray("events")
        val evs = arr?.objects()?.map {
            ClaudeEvent(
                it.optLong("id"), it.optLong("time"), it.optString("kind"), it.optString("source"),
                it.optStringOrNull("sessionId"), it.optStringOrNull("cwd"), it.optString("title").ifBlank { "Claude" }, it.optString("text"),
            )
        } ?: emptyList()
        if (evs.isNotEmpty()) {
            val wl = (getSystemService(Context.POWER_SERVICE) as PowerManager).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "anywhere:notify")
            wl.acquire(10_000)
            try { evs.forEach { Notifier.show(this, it) } } finally { if (wl.isHeld) wl.release() }
        }
        // Ids are the server's clock; on first contact, or if it went backwards, follow the server.
        val next = if (first || last < after) last else maxOf(after, evs.maxOfOrNull { it.id } ?: after)
        if (next != after) Notifier.setCursor(this, next)
    }

    private suspend fun get(base: String, token: String, path: String): String = withContext(Dispatchers.IO) {
        val req = Request.Builder().url(base + path).header("Authorization", "Bearer $token").build()
        http.newCall(req).execute().use { res ->
            val body = res.body?.string() ?: ""
            if (res.code >= 400) throw IOException("HTTP ${res.code}")
            body
        }
    }

    private fun setOnline(ok: Boolean) {
        if (online == ok) return
        online = ok
        getSystemService(NotificationManager::class.java).notify(ID, status())
    }

    private fun status(): Notification {
        val pi = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return Notification.Builder(this, Notifier.CH_SERVICE)
            .setSmallIcon(R.drawable.ic_stat_anywhere)
            .setContentTitle("Watching for Claude's replies")
            .setContentText(when (online) { true -> "Connected to your server"; false -> "Server not reachable, retrying"; null -> "Connecting…" })
            .setOngoing(true).setShowWhen(false).setContentIntent(pi).setGroup("watch")
            .build()
    }

    companion object { const val ID = 4301 }
}

/** Starts the service again after a reboot or an app update. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED || intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) Notifier.sync(ctx)
    }
}
