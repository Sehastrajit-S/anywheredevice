package com.magickite.anywhere

import android.app.Application
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.provider.OpenableColumns
import android.util.LruCache
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.WebSocket

const val DEFAULT_SERVER = "https://anywhere.magickite"

/** A file picked for the next message, with its size (needed to upload it in chunks). */
data class PendingFile(val att: Attachment, val size: Long)

/** The chat on screen: an existing session, or a new one that starts in [cwd] when the first message is sent. */
data class OpenChat(val id: String?, val cwd: String, val title: String, val active: Boolean = false)

class AppModel(app: Application) : AndroidViewModel(app) {
    private val prefs = app.getSharedPreferences("anywhere", Context.MODE_PRIVATE)

    var server by mutableStateOf(prefs.getString("server", DEFAULT_SERVER) ?: DEFAULT_SERVER)
        private set
    var token by mutableStateOf(prefs.getString("token", "") ?: "")
        private set
    var device by mutableStateOf(prefs.getString("device", "") ?: "")
        private set
    val signedIn get() = token.isNotBlank() && device.isNotBlank()

    private var api = Api(server, token)

    // Drawer
    val sessions = mutableStateListOf<Session>()
    var sessionsLoading by mutableStateOf(false)
        private set
    var sessionsError by mutableStateOf<String?>(null)
        private set

    // Open chat
    var chat by mutableStateOf<OpenChat?>(null)
        private set
    val messages = mutableStateListOf<Msg>()
    var liveText by mutableStateOf("")          // reply text streaming in, before its final message arrives
        private set
    var loading by mutableStateOf(false)
        private set
    var busy by mutableStateOf(false)            // a turn is running
        private set
    private var socket: WebSocket? = null
    private val ownWrites = mutableMapOf<String, Long>()   // chat id -> when this app last finished a turn in it

    /** Open elsewhere? A chat this app wrote to in the last few minutes only looks busy because of us. */
    private fun activeElsewhere(s: Session): Boolean {
        val ours = ownWrites[s.id]?.let { System.currentTimeMillis() - it < 180_000 } ?: false
        return s.active && !ours
    }

    var release by mutableStateOf<Release?>(null)
        private set

    // Attachments for the next message, and what the upload is doing ("Sending photo.jpg (40%)").
    val pending = mutableStateListOf<PendingFile>()
    var uploadStatus by mutableStateOf<String?>(null)
        private set
    private val thumbs = LruCache<String, Bitmap>(40)

    init {
        if (signedIn) refreshSessions()
        checkUpdate()
    }

    /** Looks for a newer published build: at start, and each time the app comes back to the front. */
    fun checkUpdate() {
        viewModelScope.launch { latestRelease()?.let { release = it } }
    }

    /** Checks the server and token, picks the device whose sessions are shown, and saves it all. */
    suspend fun signIn(newServer: String, newToken: String): String? {
        val candidate = Api(newServer, newToken.trim())
        return try {
            val devices = candidate.devices().filter { it.os != "windows" }
            val pick = devices.firstOrNull { it.isSelf } ?: devices.firstOrNull()
                ?: return "The server has no Linux or macOS device to run Claude on."
            server = newServer.trim().trimEnd('/')
            token = newToken.trim()
            device = pick.name
            prefs.edit().putString("server", server).putString("token", token).putString("device", device).apply()
            api = candidate
            Notifier.setCursor(getApplication(), -1)
            Notifier.sync(getApplication())
            refreshSessions()
            null
        } catch (e: ApiError) {
            e.message
        }
    }

    fun signOut() {
        prefs.edit().remove("token").remove("device").apply()
        token = ""
        device = ""
        sessions.clear()
        closeChat()
        Notifier.sync(getApplication())
    }

    fun refreshSessions() {
        if (!signedIn) return
        viewModelScope.launch {
            sessionsLoading = true
            try {
                val list = api.sessions(device).map { it.copy(active = activeElsewhere(it)) }
                sessions.clear()
                sessions.addAll(list)
                sessionsError = null
                chat?.let { c -> list.firstOrNull { it.id == c.id }?.let { s -> if (!busy) chat = c.copy(active = s.active) } }
            } catch (e: ApiError) {
                sessionsError = e.message
            }
            sessionsLoading = false
        }
    }

    /** Folders to offer for a new chat: the ones recent chats ran in, newest first. */
    fun recentFolders(): List<String> = sessions.map { it.cwd }.distinct().take(8)

    fun open(s: Session) {
        if (busy) return
        chat = OpenChat(s.id, s.cwd, s.title, s.active)
        Notifier.cancelFor(getApplication(), s.id)
        reload()
    }

    /** Tapped a notification: open that chat (the drawer list may not have it yet). */
    fun openFromNotification(id: String, cwd: String?, title: String?) {
        if (busy || !signedIn) return
        if (chat?.id == id) { reload(); return }
        val s = sessions.firstOrNull { it.id == id }
        if (s != null) { open(s); return }
        chat = OpenChat(id, cwd ?: "/", title ?: "Chat")
        Notifier.cancelFor(getApplication(), id)
        reload()
        refreshSessions()
    }

    // ---- attachments ----

    fun attach(uris: List<Uri>) {
        val cr = getApplication<Application>().contentResolver
        for (u in uris) {
            if (pending.size >= 10) { uploadStatus = "Up to 10 files per message."; break }
            if (pending.any { it.att.uri == u }) continue
            var name = "file"
            var size = -1L
            runCatching {
                cr.query(u, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                    if (c.moveToFirst()) {
                        c.getString(0)?.let { name = it }
                        if (!c.isNull(1)) size = c.getLong(1)
                    }
                }
            }
            if (size < 0) size = runCatching { cr.openAssetFileDescriptor(u, "r")?.use { it.length } ?: -1L }.getOrDefault(-1L)
            if (size <= 0) { uploadStatus = "Couldn't read $name."; continue }
            if (size > 25L * 1024 * 1024) { uploadStatus = "$name is over 25 MB."; continue }
            val mime = cr.getType(u) ?: ""
            pending.add(PendingFile(Attachment(name, uri = u, mime = mime), size))
            uploadStatus = null
        }
    }

    fun unattach(f: PendingFile) { pending.remove(f) }

    /** A small picture of an attached image: from the phone while sending, from the server afterwards. */
    suspend fun thumbnail(a: Attachment): Bitmap? {
        val key = a.uri?.toString() ?: a.path ?: return null
        thumbs.get(key)?.let { return it }
        val bytes = try {
            if (a.uri != null) withContext(Dispatchers.IO) {
                getApplication<Application>().contentResolver.openInputStream(a.uri)?.use { it.readBytes() }
            } else api.attachmentBytes(device, a.path!!)
        } catch (e: Exception) { null } ?: return null
        val bmp = withContext(Dispatchers.Default) { decodeSmall(bytes, 360) } ?: return null
        thumbs.put(key, bmp)
        return bmp
    }

    /** The full picture, for the viewer. */
    suspend fun fullImage(a: Attachment): Bitmap? {
        val bytes = try {
            if (a.uri != null) withContext(Dispatchers.IO) {
                getApplication<Application>().contentResolver.openInputStream(a.uri)?.use { it.readBytes() }
            } else api.attachmentBytes(device, a.path!!)
        } catch (e: Exception) { null } ?: return null
        return withContext(Dispatchers.Default) { decodeSmall(bytes, 2048) }
    }

    suspend fun testNotification(): String = try { api.testNotification(); "Sent. It should pop up in a second." } catch (e: ApiError) { e.message ?: "Failed." }

    fun newChat(cwd: String) {
        if (busy) return
        chat = OpenChat(null, cwd.trim().trimEnd('/').ifBlank { "/" }, "New chat")
        messages.clear()
        liveText = ""
    }

    fun closeChat() {
        if (busy) return
        chat = null
        messages.clear()
    }

    /** Loads the open chat's history from the server (also after a dropped connection). */
    fun reload() {
        val c = chat ?: return
        val id = c.id ?: return
        viewModelScope.launch {
            loading = true
            try {
                val list = api.transcript(device, id)
                if (chat?.id == id && !busy) {
                    messages.clear()
                    messages.addAll(list)
                    liveText = ""
                }
            } catch (e: ApiError) {
                if (chat?.id == id) {
                    messages.clear()
                    messages.add(Msg.Problem(e.message ?: "Couldn't load this chat."))
                }
            }
            loading = false
        }
    }

    /** Sends a message. [fork]: continue a copy of the chat (new session id) instead of the chat itself. */
    fun send(text: String, fork: Boolean = false) {
        val c = chat ?: return
        val files = pending.toList()
        if (busy || (text.isBlank() && files.isEmpty())) return
        busy = true
        liveText = ""
        pending.clear()
        val userMsg = Msg.User(text.trim(), files.map { it.att })
        messages.add(userMsg)
        val title = if (c.id != null) c.title else null
        viewModelScope.launch {
            val ids = mutableListOf<String>()
            try {
                val cr = getApplication<Application>().contentResolver
                files.forEachIndexed { i, f ->
                    val label = if (files.size > 1) "Sending ${i + 1} of ${files.size}: ${f.att.name}" else "Sending ${f.att.name}"
                    uploadStatus = label
                    ids += api.upload(cr, f.att, f.size) { sent ->
                        val pct = (sent * 100 / f.size.coerceAtLeast(1)).toInt()
                        viewModelScope.launch(Dispatchers.Main) { uploadStatus = "$label ($pct%)" }
                    }
                }
            } catch (e: ApiError) {
                uploadStatus = null
                messages.remove(userMsg)
                pending.addAll(files)                     // keep them so Send can be tried again
                messages.add(Msg.Problem(e.message ?: "Couldn't send the files."))
                busy = false
                return@launch
            }
            uploadStatus = null
            socket = api.chat(device, c.id, c.cwd, fork, text.trim(), title, ids) { ev ->
                viewModelScope.launch(Dispatchers.Main) { onEvent(ev) }
            }
        }
    }

    fun stop() {
        socket?.let { api.stop(it) }
    }

    private fun onEvent(ev: ChatEvent) {
        when (ev) {
            is ChatEvent.SessionStarted -> {
                val c = chat ?: return
                if (c.id != ev.id) {
                    val first = messages.firstOrNull() as? Msg.User
                    val title = if (c.id == null) first?.text?.takeIf { it.isNotBlank() }?.take(60) ?: first?.files?.firstOrNull()?.name ?: c.title
                    else "${c.title} (copy)"
                    chat = c.copy(id = ev.id, title = title, active = false)
                }
            }
            is ChatEvent.Delta -> liveText += ev.text
            is ChatEvent.Assistant -> {
                liveText = ""
                val last = messages.lastOrNull()
                if (last is Msg.Assistant) messages[messages.lastIndex] = Msg.Assistant(last.blocks + ev.blocks)
                else messages.add(Msg.Assistant(ev.blocks))
            }
            is ChatEvent.ToolResult -> {
                for (i in messages.indices.reversed()) {
                    val m = messages[i] as? Msg.Assistant ?: continue
                    if (m.blocks.none { it is Block.Tool && it.id == ev.toolId }) continue
                    messages[i] = Msg.Assistant(m.blocks.map {
                        if (it is Block.Tool && it.id == ev.toolId) it.copy(result = ev.text, isError = ev.isError) else it
                    })
                    break
                }
            }
            is ChatEvent.Result -> {
                liveText = ""
                if (ev.isError) messages.add(Msg.Problem(ev.text.ifBlank { "Claude stopped with an error." }))
            }
            is ChatEvent.Failed -> messages.add(Msg.Problem(ev.text))
            ChatEvent.Done -> {
                busy = false
                socket = null
                chat?.id?.let { ownWrites[it] = System.currentTimeMillis() }
                chat = chat?.copy(active = false)
                if (liveText.isNotBlank()) {              // stopped mid-reply: keep what arrived
                    messages.add(Msg.Assistant(listOf(Block.Text(liveText))))
                    liveText = ""
                }
                refreshSessions()
            }
        }
    }
}

/** Decodes an image no bigger than about [max] pixels on its long side. */
fun decodeSmall(bytes: ByteArray, max: Int): Bitmap? {
    val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, o)
    if (o.outWidth <= 0) return null
    var sample = 1
    while (maxOf(o.outWidth, o.outHeight) / (sample * 2) >= max) sample *= 2
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
}
