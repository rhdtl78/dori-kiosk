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
// -PtailnetControlUrl, or for a device ABI the node was not built for, leave it off.
object EmbeddedTailnet {
    val available get() =
        BuildConfig.TAILNET_CONTROL_URL.isNotBlank() && Build.SUPPORTED_ABIS.first() in BuildConfig.TAILNET_ABIS.split(',')

    var state: TailnetState by mutableStateOf(TailnetState.Off)
        private set

    // A key that arrived from outside the app (an intent extra), held in memory until the owner
    // confirms it on screen: any app can send an intent to the launcher activity.
    var offeredKey: String? by mutableStateOf(null)
        private set

    // The marker lives with the node state, which is excluded from backups, so a restored app
    // never believes it is enrolled without the node key.
    val enrolled get() = available && marker.exists()

    val hostname: String by lazy {
        val model = Build.MODEL.lowercase().replace(Regex("[^a-z0-9]+"), "-").trim('-')
        val variant = BuildConfig.APPLICATION_ID.removePrefix("dev.dori.kiosk").replace('.', '-')
        "dori-kiosk-$model$variant"
    }

    private lateinit var dir: File
    private val marker get() = File(dir, "enrolled")

    // Starts, stops and state changes run on one lane, in the order asked. Waiting for the node runs
    // outside it so a stop is never queued behind a wait; a wait that outlived its start (generation
    // changed) publishes nothing.
    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    private val lane = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))
    private val waits = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    @Volatile private var generation = 0

    fun init(context: Context) {
        dir = File(context.noBackupFilesDir, "tailnet")
    }

    fun resume() = lane.launch { if (enrolled) start(authKey = "", timeoutMs = 30_000) }

    // Without the node (no control server, or an ABI it was not built for) the native library may be
    // missing, so nothing here may touch it.
    fun pause() = lane.launch {
        if (!available) return@launch
        generation++
        Node.stop()
        if (enrolled) state = TailnetState.Off
    }

    fun offer(authKey: String) {
        if (available && !enrolled && authKey.isNotBlank()) offeredKey = authKey.trim()
    }

    fun declineOffer() {
        offeredKey = null
    }

    // A key is used once; an enrolled app ignores new keys until it is reset.
    fun enroll(authKey: String) = lane.launch {
        offeredKey = null
        if (!available || enrolled || authKey.isBlank()) return@launch
        generation++
        Node.stop()
        if (!clear()) {
            state = TailnetState.Failed("이전 노드 상태를 지우지 못했어요")
            return@launch
        }
        // Marked before the key is spent: if the wait times out or the app dies after the control
        // server registered the node, the next start reuses the saved identity instead of losing it.
        // A failed enrollment keeps it too; 등록 해제 clears it.
        val marked = runCatching { dir.mkdirs(); marker.createNewFile() }
        marked.exceptionOrNull()?.let {
            state = TailnetState.Failed(reasonOf(it))
            return@launch
        }
        start(authKey.trim(), timeoutMs = 60_000)
    }

    fun reset() = lane.launch {
        generation++
        Node.stop()
        state = if (clear()) TailnetState.Off else TailnetState.Failed("노드 키를 지우지 못했어요")
    }

    fun fetch(method: String, url: String, body: ByteArray?, timeoutMs: Int): TailnetResponse {
        val sent = generation
        val res = Node.fetch(method, url, if (body == null) "" else "application/json", body, timeoutMs.toLong())
        // A node that came back after a failed wait shows as connected again, unless it was stopped or
        // reset since this request started.
        lane.launch {
            if (sent == generation && state !is TailnetState.Up) Node.ip().takeIf { it.isNotEmpty() }?.let { state = TailnetState.Up(it) }
        }
        return TailnetResponse(res.status.toInt(), res.body ?: ByteArray(0))
    }

    private fun start(authKey: String, timeoutMs: Long) {
        val started = ++generation
        state = TailnetState.Connecting
        try {
            Node.start(dir.path, hostname, BuildConfig.TAILNET_CONTROL_URL, authKey)
        } catch (e: Exception) {
            state = TailnetState.Failed(reasonOf(e))
            return
        }
        waits.launch {
            val result = runCatching { Node.waitUp(timeoutMs) }
            lane.launch {
                if (started != generation) return@launch
                state = result.fold(onSuccess = { TailnetState.Up(it) }, onFailure = { TailnetState.Failed(reasonOf(it)) })
            }
        }
    }

    // The marker goes last, so a partial delete leaves the app enrolled (and still on the node) rather
    // than back on the system network with a node key left behind.
    private fun clear(): Boolean {
        if (!dir.exists()) return true
        // An unreadable directory is a failed delete, not an empty one.
        val others = dir.listFiles()?.filter { it != marker } ?: return false
        return others.all { it.deleteRecursively() } && (!marker.exists() || marker.delete()) && dir.delete()
    }

    private fun reasonOf(e: Throwable) = e.message ?: e.javaClass.simpleName
}
