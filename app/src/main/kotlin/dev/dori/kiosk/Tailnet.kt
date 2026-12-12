package dev.dori.kiosk

import android.content.Context
import android.os.Build
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.io.File
import dev.dori.kiosk.tailnet.Tailnet as Node

sealed interface TailnetState {
    data object Off : TailnetState
    data object Connecting : TailnetState
    data class Up(val ip: String) : TailnetState
    data class Failed(val reason: String) : TailnetState
}

class TailnetResponse(val status: Int, val body: ByteArray)

// The app's own tailnet node (tailnet/tailnet.go). Once enrolled, the feed requests go through it
// instead of the system network, so the device needs no Tailscale VPN. Builds without
// -PtailnetControlUrl leave it off.
object EmbeddedTailnet {
    val available get() = BuildConfig.TAILNET_CONTROL_URL.isNotBlank()

    var state: TailnetState by mutableStateOf(TailnetState.Off)
        private set

    val enrolled get() = available && prefs.getBoolean(ENROLLED, false)

    val hostname: String by lazy {
        val model = Build.MODEL.lowercase().replace(Regex("[^a-z0-9]+"), "-").trim('-')
        val variant = BuildConfig.APPLICATION_ID.removePrefix("dev.dori.kiosk").replace('.', '-')
        "dori-kiosk-$model$variant"
    }

    private lateinit var prefs: android.content.SharedPreferences
    private lateinit var dir: File

    // One lane: starts, stops and enrollment never overlap and run in the order asked.
    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    private val lane = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))

    fun init(context: Context) {
        prefs = context.getSharedPreferences("tailnet", Context.MODE_PRIVATE)
        // App-private and excluded from backups: the node key must not move to another device.
        dir = File(context.noBackupFilesDir, "tailnet")
    }

    fun resume() = lane.launch {
        if (!enrolled) return@launch
        state = TailnetState.Connecting
        state = connect(authKey = "", timeoutMs = 30_000)
    }

    fun pause() = lane.launch { if (enrolled) Node.stop() }

    // A key is used once; an enrolled app ignores new keys until it is reset.
    fun enroll(authKey: String) = lane.launch {
        if (!available || enrolled || authKey.isBlank()) return@launch
        state = TailnetState.Connecting
        Node.stop()
        dir.deleteRecursively()
        val result = connect(authKey.trim(), timeoutMs = 60_000)
        if (result is TailnetState.Up) prefs.edit().putBoolean(ENROLLED, true).apply()
        else forget()
        state = result
    }

    fun reset() = lane.launch {
        forget()
        state = TailnetState.Off
    }

    fun fetch(method: String, url: String, body: ByteArray?, timeoutMs: Int): TailnetResponse {
        val res = Node.fetch(method, url, if (body == null) "" else "application/json", body, timeoutMs.toLong())
        return TailnetResponse(res.status.toInt(), res.body ?: ByteArray(0))
    }

    private fun connect(authKey: String, timeoutMs: Long): TailnetState = runCatching {
        Node.start(dir.path, hostname, BuildConfig.TAILNET_CONTROL_URL, authKey)
        TailnetState.Up(Node.waitUp(timeoutMs))
    }.getOrElse { TailnetState.Failed(it.message ?: it.javaClass.simpleName) }

    private fun forget() {
        Node.stop()
        dir.deleteRecursively()
        prefs.edit().remove(ENROLLED).apply()
    }

    private const val ENROLLED = "enrolled"
}
