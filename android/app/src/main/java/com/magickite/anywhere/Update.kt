package com.magickite.anywhere

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

// The newest APK is published on the magickite landing page with a small JSON next to it (see publish.sh).
private const val RELEASE_URL = "https://magickite/anywhere.json"

data class Release(val code: Int, val name: String, val url: String) {
    val newer get() = code > BuildConfig.VERSION_CODE
}

/** The published release, or null when it can't be checked (offline, Tailscale off). Never throws. */
suspend fun latestRelease(): Release? = withContext(Dispatchers.IO) {
    try {
        val conn = URL(RELEASE_URL).openConnection() as HttpURLConnection
        conn.connectTimeout = 5_000
        conn.readTimeout = 5_000
        conn.useCaches = false
        try {
            if (conn.responseCode != 200) return@withContext null
            val j = JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
            Release(j.getInt("versionCode"), j.getString("versionName"), j.optString("url", "https://magickite/anywhere.apk"))
        } finally {
            conn.disconnect()
        }
    } catch (e: Exception) {
        null
    }
}
