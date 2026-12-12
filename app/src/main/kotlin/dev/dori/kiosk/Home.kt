package dev.dori.kiosk

import androidx.activity.compose.BackHandler
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private const val LANES_ON_HOME = 4

private enum class Screen { HOME, INBOX, LANES }

@Composable
fun HomeScreen(feed: Feed, error: String?, refresh: () -> Unit, openTailnet: (() -> Unit)?) {
    var screen by remember { mutableStateOf(Screen.HOME) }
    // The inbox stays open after the last answer, showing it settled; it closes when nothing is left to show.
    val shown = if (screen == Screen.INBOX && feed.asks.items.isEmpty() && feed.asks.settled.isEmpty()) Screen.HOME else screen
    if (shown != Screen.HOME) BackHandler { screen = Screen.HOME }
    when (shown) {
        Screen.HOME -> AmbientScreen(feed, error, openInbox = { screen = Screen.INBOX }, openLanes = { screen = Screen.LANES }, openTailnet)
        Screen.INBOX -> InboxScreen(feed, refresh) { screen = Screen.HOME }
        Screen.LANES -> LanesScreen(feed, error) { screen = Screen.HOME }
    }
}

private fun Feed.count(state: LaneState) = counts[state.name.lowercase()] ?: 0

private fun laneLine(feed: Feed): String =
    listOf(LaneState.WORKING, LaneState.WAITING, LaneState.BLOCKED)
        .filter { feed.count(it) > 0 }
        .joinToString(" · ") { "${it.label} ${feed.count(it)}" }
        .ifEmpty { "새 질문이 오면 알려줄게" }

@Composable
private fun AmbientScreen(feed: Feed, error: String?, openInbox: () -> Unit, openLanes: () -> Unit, openTailnet: (() -> Unit)?) {
    val asks = feed.asks.items.size
    val mood = moodOf(feed, error)
    val tint by animateColorAsState(
        when (mood) {
            Mood.OFFLINE -> Color(0xFF26282C)
            Mood.NEEDS_ANSWER -> Color(0xFF4A3500)
            Mood.ACTIVE -> Color(0xFF0D3A31)
            Mood.IDLE -> Color(0xFF15181D)
        },
        tween(1200),
        label = "tint",
    )
    val lanes = feed.lanesByUrgency()
    val onHome = lanes.filter { LaneState.of(it.state).moving }.take(LANES_ON_HOME)
    Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(tint, Color(0xFF0B0C0F))))) {
        Column(Modifier.fillMaxSize().padding(horizontal = 24.dp, vertical = 20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            StaleBanner(feed, error)
            Spacer(Modifier.weight(0.4f))
            if (asks > 0) AskHero(asks, oldestAskAge(feed), openInbox) else StatusHero(feed, mood)
            Spacer(Modifier.height(16.dp))
            OmoCharacter(mood, 220.dp, Modifier.clickable(enabled = asks > 0, onClick = openInbox))
            Spacer(Modifier.weight(0.6f))
            onHome.forEach { LaneRow(it) }
            val rest = lanes.size - onHome.size
            if (rest > 0) {
                TextButton(onClick = openLanes, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                    Text(if (onHome.isEmpty()) "레인 ${lanes.size}개 모두 보기 ›" else "+${rest}개 레인 모두 보기 ›", fontSize = 19.sp, color = MUTED)
                }
            }
            Footer(feed, onLongPress = openTailnet)
        }
    }
}

@Composable
private fun AskHero(asks: Int, oldest: String, openInbox: () -> Unit) {
    Surface(color = AMBER, shape = RoundedCornerShape(32.dp), modifier = Modifier.fillMaxWidth().clickable(onClick = openInbox)) {
        Row(Modifier.padding(horizontal = 28.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(20.dp)) {
            Text("$asks", fontSize = 112.sp, lineHeight = 120.sp, fontWeight = FontWeight.Black, color = ON_AMBER)
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("답할 게 있어", fontSize = 32.sp, fontWeight = FontWeight.Black, color = ON_AMBER)
                Text("가장 오래된 건 $oldest", fontSize = 20.sp, color = ON_AMBER)
                Text("눌러서 답하기 ›", fontSize = 20.sp, fontWeight = FontWeight.Bold, color = ON_AMBER)
            }
        }
    }
}

@Composable
private fun StatusHero(feed: Feed, mood: Mood) {
    val working = feed.count(LaneState.WORKING)
    val headline = when {
        mood == Mood.OFFLINE -> "연결이 끊겼어"
        working > 0 -> "${working}개 레인 일하는 중"
        else -> "다들 쉬는 중"
    }
    val sub = if (mood == Mood.OFFLINE) "다시 연결하는 중 · 7초마다 시도" else laneLine(feed)
    Surface(color = Color(0xFF2A2E35), shape = RoundedCornerShape(32.dp)) {
        Column(Modifier.padding(horizontal = 28.dp, vertical = 20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(headline, fontSize = 38.sp, lineHeight = 46.sp, fontWeight = FontWeight.Black, textAlign = TextAlign.Center, color = Color.White)
            Text(sub, fontSize = 20.sp, textAlign = TextAlign.Center, color = MUTED)
        }
    }
}
