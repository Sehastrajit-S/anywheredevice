package com.magickite.anywhere

import android.app.Application
import android.content.Context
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

    init {
        if (signedIn) refreshSessions()
        viewModelScope.launch { release = latestRelease() }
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
        reload()
    }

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
        if (busy || text.isBlank()) return
        busy = true
        liveText = ""
        messages.add(Msg.User(text.trim()))
        socket = api.chat(device, c.id, c.cwd, fork, text.trim()) { ev ->
            viewModelScope.launch(Dispatchers.Main) { onEvent(ev) }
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
                    val title = if (c.id == null) (messages.firstOrNull() as? Msg.User)?.text?.take(60) ?: c.title else "${c.title} (copy)"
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
