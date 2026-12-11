package dev.dori.kiosk

import android.os.Bundle
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

private const val POLL_MS = 7_000L
private val INK_BG = Color(0xFF0B0C0F)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setContent {
            MaterialTheme(colorScheme = darkColorScheme(primary = AMBER, onPrimary = ON_AMBER, background = INK_BG, surface = INK_BG)) {
                Surface(Modifier.fillMaxSize()) { if (BuildConfig.FEED_URL.isBlank()) NotConfiguredScreen() else StatusScreen() }
            }
        }
        hideSystemBars()
    }

    // A dialog takes window focus and brings the bars back; hide them again when the kiosk screen regains focus.
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideSystemBars()
    }

    private fun hideSystemBars() {
        window.insetsController?.apply {
            hide(WindowInsets.Type.systemBars())
            systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
    }
}

@Composable
private fun StatusScreen() {
    var feed by remember { mutableStateOf<Feed?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    // A sent answer wakes the poll at once, so the list shows the ask settled instead of still open.
    val wake = remember { Channel<Unit>(Channel.CONFLATED) }
    LaunchedEffect(Unit) {
        while (true) {
            runCatching { withContext(Dispatchers.IO) { fetchFeed(BuildConfig.FEED_URL) } }
                .onSuccess { feed = it; error = null }
                .onFailure { error = it.javaClass.simpleName }
            withTimeoutOrNull(POLL_MS) { wake.receive() }
        }
    }
    val f = feed
    if (f == null) NoFeedScreen(error) else HomeScreen(f, error, refresh = { wake.trySend(Unit) })
}
