package com.magickite.anywhere

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import android.content.ContentResolver
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

class ApiError(message: String, val status: Int = 0) : Exception(message)

data class Device(val name: String, val os: String, val isSelf: Boolean)

data class Session(
    val id: String,
    val cwd: String,
    val title: String,
    val lastPrompt: String?,
    val entrypoint: String?,
    val modified: Long,
    val active: Boolean,
    val running: Boolean,
)

sealed interface Block {
    data class Text(val text: String) : Block
    data class Tool(
        val id: String,
        val name: String,
        val summary: String,
        val input: Map<String, String>,
        val result: String? = null,
        val isError: Boolean = false,
    ) : Block
}

/** A file on a message: [path] on the device once sent, [uri] on the phone while it's being sent. */
data class Attachment(val name: String, val path: String? = null, val uri: android.net.Uri? = null, val mime: String = "") {
    val isImage get() = mime.startsWith("image/") || Regex("\\.(jpe?g|png|gif|webp|heic)$", RegexOption.IGNORE_CASE).containsMatchIn(name)
}

sealed interface Msg {
    data class User(val text: String, val files: List<Attachment> = emptyList()) : Msg
    data class Assistant(val blocks: List<Block>) : Msg
    data class Problem(val text: String) : Msg
}

/** Events of one chat turn, as the server sends them (see src/chat.js streamEvents). */
sealed interface ChatEvent {
    data class SessionStarted(val id: String, val cwd: String?) : ChatEvent
    data class Delta(val text: String) : ChatEvent
    data class Assistant(val blocks: List<Block>) : ChatEvent
    data class ToolResult(val toolId: String, val text: String, val isError: Boolean) : ChatEvent
    data class Result(val isError: Boolean, val text: String) : ChatEvent
    data class Failed(val text: String) : ChatEvent
    data object Done : ChatEvent
}

private val JSON = "application/json".toMediaType()

/** Talks to the AnywhereDevice server (https://anywhere.magickite) with the web token as a bearer token. */
class Api(server: String, private val token: String) {
    private val base = server.trim().trimEnd('/')
    private val http = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .pingInterval(20, TimeUnit.SECONDS)
        .build()

    private suspend fun post(path: String, body: JSONObject): JSONObject = call(path, body)
    private suspend fun get(path: String): Any = withContext(Dispatchers.IO) { raw(path, null) }

    private suspend fun call(path: String, body: JSONObject?): JSONObject = withContext(Dispatchers.IO) {
        val r = raw(path, body)
        r as? JSONObject ?: throw ApiError("Unexpected answer from the server.")
    }

    private fun raw(path: String, body: JSONObject?): Any {
        val req = try {
            Request.Builder().url(base + path)
                .header("Authorization", "Bearer $token")
                .header("Accept", "application/json")
                .apply { if (body != null) post(body.toString().toRequestBody(JSON)) }
                .build()
        } catch (e: IllegalArgumentException) {
            throw ApiError("That server address doesn't look right.")
        }
        try {
            http.newCall(req).execute().use { res ->
                val text = res.body?.string() ?: ""
                if (res.code == 401) throw ApiError("The server didn't accept the token.", 401)
                val parsed: Any = try {
                    if (text.trimStart().startsWith("[")) JSONArray(text) else JSONObject(text)
                } catch (e: Exception) {
                    JSONObject()
                }
                if (res.code >= 400) {
                    val msg = (parsed as? JSONObject)?.optString("error").orEmpty()
                        .ifBlank { if (res.code == 502 || res.code == 504) "The server is offline right now." else "Something went wrong (${res.code})." }
                    throw ApiError(msg, res.code)
                }
                return parsed
            }
        } catch (e: ApiError) {
            throw e
        } catch (e: IOException) {
            throw ApiError("Can't reach the server. Is Tailscale on?")
        }
    }

    suspend fun devices(): List<Device> {
        val arr = get("/api/devices") as? JSONArray ?: throw ApiError("Unexpected answer from the server.")
        return arr.objects().map { Device(it.getString("name"), it.optString("os"), it.optBoolean("isSelf")) }
    }

    suspend fun sessions(device: String): List<Session> {
        val j = post("/api/claude-sessions", JSONObject().put("deviceName", device).put("limit", 60))
        return j.getJSONArray("sessions").objects().map {
            Session(
                id = it.getString("id"),
                cwd = it.getString("cwd"),
                title = it.optString("title").ifBlank { "(untitled)" },
                lastPrompt = it.optStringOrNull("lastPrompt"),
                entrypoint = it.optStringOrNull("entrypoint"),
                modified = it.optLong("modified"),
                active = it.optBoolean("active"),
                running = it.optBoolean("running"),
            )
        }
    }

    suspend fun transcript(device: String, id: String): List<Msg> {
        val j = post("/api/claude-transcript", JSONObject().put("deviceName", device).put("id", id))
        return j.getJSONArray("messages").objects().mapNotNull { m ->
            when (m.optString("role")) {
                "user" -> Msg.User(m.optString("text"), m.optJSONArray("attachments")?.objects()?.map {
                    Attachment(it.optString("name"), it.optString("path"))
                } ?: emptyList())
                "assistant" -> Msg.Assistant(parseBlocks(m.optJSONArray("blocks")))
                else -> null
            }
        }
    }

    /**
     * Runs one turn: continue [sessionId] (or start a new chat in [cwd] when it is null). Events arrive on a
     * background thread. Returns the socket; send {"type":"stop"} through [stop] to cancel.
     */
    fun chat(
        device: String, sessionId: String?, cwd: String, fork: Boolean, text: String, title: String?,
        attachments: List<String>, onEvent: (ChatEvent) -> Unit,
    ): WebSocket {
        val wsUrl = base.replaceFirst(Regex("^http"), "ws") + "/ws"
        val req = Request.Builder().url(wsUrl).header("Authorization", "Bearer $token").build()
        val msg = JSONObject().put("type", "chat").put("device", device).put("text", text)
        if (title != null) msg.put("title", title)
        if (attachments.isNotEmpty()) msg.put("attachments", JSONArray(attachments))
        if (sessionId != null) msg.put("session", JSONObject().put("id", sessionId).put("cwd", cwd).put("fork", fork))
        else msg.put("cwd", cwd)
        var finished = false
        fun finish(ev: ChatEvent) {
            if (finished) return
            finished = true
            onEvent(ev)
        }
        return http.newWebSocket(req, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                webSocket.send(msg.toString())
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                val m = try { JSONObject(text) } catch (e: Exception) { return }
                when (m.optString("type")) {
                    "chat" -> parseEvent(m.optJSONObject("event"))?.let(onEvent)
                    "error" -> onEvent(ChatEvent.Failed(m.optString("data")))
                    "done" -> { finish(ChatEvent.Done); webSocket.close(1000, null) }
                }
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                if (finished) return
                val why = if (response?.code == 401) "The server didn't accept the token."
                else "Connection lost. Claude keeps working on the server; pull to refresh in a moment."
                onEvent(ChatEvent.Failed(why))
                finish(ChatEvent.Done)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = finish(ChatEvent.Done)
        })
    }

    /**
     * Uploads one file in chunks (the server takes at most [CHUNK]-sized bodies); returns its upload id for
     * [chat]. [onProgress] gets the bytes sent so far.
     */
    suspend fun upload(cr: ContentResolver, a: Attachment, size: Long, onProgress: (Long) -> Unit): String = withContext(Dispatchers.IO) {
        val start = call("/api/uploads", JSONObject().put("name", a.name).put("size", size).put("mime", a.mime))
        val id = start.getString("id")
        val chunk = start.optInt("chunk", 512 * 1024).coerceIn(64 * 1024, 768 * 1024)
        val input = cr.openInputStream(a.uri ?: throw ApiError("No file")) ?: throw ApiError("Couldn't open ${a.name}.")
        input.use { ins ->
            val buf = ByteArray(chunk)
            var offset = 0L
            while (offset < size) {
                var n = 0
                while (n < chunk) { val r = ins.read(buf, n, chunk - n); if (r < 0) break; n += r }
                if (n <= 0) break
                val body = buf.copyOf(n).toRequestBody("application/octet-stream".toMediaType())
                var tries = 0
                while (true) {
                    try {
                        val req = Request.Builder().url("$base/api/uploads/$id?offset=$offset")
                            .header("Authorization", "Bearer $token").put(body).build()
                        http.newCall(req).execute().use { res ->
                            if (res.code >= 400) {
                                val err = runCatching { JSONObject(res.body?.string() ?: "").optString("error") }.getOrNull()
                                throw ApiError(err?.ifBlank { null } ?: "Upload failed (${res.code}).", res.code)
                            }
                        }
                        break
                    } catch (e: IOException) {
                        if (++tries >= 4) throw ApiError("Upload of ${a.name} failed: can't reach the server.")
                        Thread.sleep(1000L * tries)
                    }
                }
                offset += n
                onProgress(offset)
            }
            if (offset != size) throw ApiError("${a.name} changed while it was being sent.")
        }
        id
    }

    /** An attached file, read back from the device (thumbnails). */
    suspend fun attachmentBytes(device: String, path: String): ByteArray = withContext(Dispatchers.IO) {
        val url = "$base/api/attachment".toHttpUrl().newBuilder().addQueryParameter("device", device).addQueryParameter("path", path).build()
        val req = Request.Builder().url(url).header("Authorization", "Bearer $token").build()
        try {
            http.newCall(req).execute().use { res ->
                if (res.code >= 400) throw ApiError("HTTP ${res.code}", res.code)
                res.body?.bytes() ?: ByteArray(0)
            }
        } catch (e: IOException) { throw ApiError("Can't reach the server.") }
    }

    suspend fun testNotification() { call("/api/notifications/test", JSONObject()) }

    fun stop(ws: WebSocket) {
        ws.send(JSONObject().put("type", "stop").toString())
    }
}

private fun parseEvent(e: JSONObject?): ChatEvent? = when (e?.optString("type")) {
    "session" -> ChatEvent.SessionStarted(e.getString("id"), e.optStringOrNull("cwd"))
    "delta" -> ChatEvent.Delta(e.optString("text"))
    "assistant" -> ChatEvent.Assistant(parseBlocks(e.optJSONArray("blocks")))
    "tool_result" -> ChatEvent.ToolResult(e.optString("toolId"), e.optString("text"), e.optBoolean("isError"))
    "result" -> ChatEvent.Result(e.optBoolean("isError"), e.optString("text"))
    else -> null
}

private fun parseBlocks(arr: JSONArray?): List<Block> = arr?.objects()?.mapNotNull { b ->
    when (b.optString("type")) {
        "text" -> Block.Text(b.optString("text"))
        "tool" -> {
            val input = b.optJSONObject("input")
            val map = input?.keys()?.asSequence()?.associateWith { input.opt(it).toString() } ?: emptyMap()
            Block.Tool(
                id = b.optString("id"),
                name = b.optString("name"),
                summary = b.optString("summary"),
                input = map,
                result = b.optStringOrNull("result"),
                isError = b.optBoolean("isError"),
            )
        }
        else -> null
    }
} ?: emptyList()

fun JSONArray.objects(): List<JSONObject> = (0 until length()).mapNotNull { optJSONObject(it) }
fun JSONObject.optStringOrNull(key: String): String? = if (isNull(key) || !has(key)) null else optString(key)
