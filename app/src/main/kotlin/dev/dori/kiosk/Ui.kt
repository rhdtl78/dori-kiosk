package dev.dori.kiosk

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

val AMBER = Color(0xFFFFB300)
val ON_AMBER = Color(0xFF1C1400)
val TEAL = Color(0xFF4DD0A8)
val RED = Color(0xFFFF6B6B)
val MUTED = Color(0xFF9AA3AD)

enum class LaneState(val label: String, val color: Color, val moving: Boolean) {
    WAITING("답 기다림", AMBER, true),
    BLOCKED("막힘", RED, true),
    WORKING("작업중", TEAL, true),
    IDLE("쉬는 중", MUTED, false),
    PAUSED("멈춤", Color(0xFF6C7A89), false);

    companion object {
        fun of(state: String) = entries.firstOrNull { it.name.equals(state, ignoreCase = true) } ?: IDLE
    }
}

fun Feed.lanesByUrgency(): List<Lane> = lanes.sortedBy { LaneState.of(it.state).ordinal }

private val clock = DateTimeFormatter.ofPattern("HH:mm").withZone(ZoneId.systemDefault())

fun clockOf(iso: String): String = runCatching { clock.format(Instant.parse(iso)) }.getOrDefault("--:--")

fun ageLabel(iso: String?): String {
    val at = iso?.let { runCatching { Instant.parse(it) }.getOrNull() } ?: return ""
    val minutes = Duration.between(at, Instant.now()).toMinutes().coerceAtLeast(0)
    return when {
        minutes < 1 -> "방금"
        minutes < 60 -> "${minutes}분 전"
        minutes < 60 * 24 -> "${minutes / 60}시간 전"
        else -> "${minutes / (60 * 24)}일 전"
    }
}

fun oldestAskAge(feed: Feed): String = ageLabel(feed.asks.items.mapNotNull { it.askedAt }.minOrNull())

@Composable
fun LaneRow(lane: Lane) {
    val state = LaneState.of(lane.state)
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        Box(Modifier.size(14.dp).background(state.color, CircleShape))
        Text(
            lane.title,
            Modifier.weight(1f),
            fontSize = 19.sp,
            lineHeight = 25.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            color = if (state.moving) MaterialTheme.colorScheme.onSurface else MUTED,
        )
        Text(state.label, fontSize = 17.sp, fontWeight = FontWeight.SemiBold, color = state.color)
    }
}

@Composable
fun StaleBanner(feed: Feed, error: String?) {
    if (error == null) return
    Surface(color = RED.copy(alpha = 0.18f), shape = MaterialTheme.shapes.medium, modifier = Modifier.fillMaxWidth()) {
        Text(
            "연결 끊김 · ${clockOf(feed.generatedAt)} 기준 화면이에요",
            Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
            fontSize = 18.sp,
            fontWeight = FontWeight.SemiBold,
            color = RED,
        )
    }
}

@Composable
fun Footer(feed: Feed, onLongPress: (() -> Unit)? = null) {
    // A long press opens the tailnet settings without adding a control to the kiosk screen.
    val press = if (onLongPress == null) Modifier else Modifier.pointerInput(onLongPress) { detectTapGestures(onLongPress = { onLongPress() }) }
    Text("갱신 ${clockOf(feed.generatedAt)} · 서버 부하 ${feed.host.load1} · 메모리 ${feed.host.memUsedPct}%", press, fontSize = 15.sp, color = MUTED)
}

@Composable
fun NoFeedScreen(error: String?, openTailnet: (() -> Unit)? = null) {
    Column(Modifier.fillMaxSize().padding(32.dp), verticalArrangement = Arrangement.spacedBy(24.dp, Alignment.CenterVertically), horizontalAlignment = Alignment.CenterHorizontally) {
        OmoCharacter(if (error != null) Mood.OFFLINE else Mood.IDLE, 220.dp)
        Text(if (error != null) "Dori에 연결할 수 없어요" else "불러오는 중…", fontSize = 30.sp, fontWeight = FontWeight.Bold)
        if (error != null) Text("Tailscale 연결을 확인해 주세요.\n7초마다 다시 시도해요.", fontSize = 19.sp, lineHeight = 27.sp, textAlign = TextAlign.Center, color = MUTED)
        if (openTailnet != null) FilledTonalButton(onClick = openTailnet, modifier = Modifier.heightIn(min = 56.dp)) { Text("앱 내장 tailnet 설정", fontSize = 19.sp) }
    }
}

@Composable
fun NotConfiguredScreen() {
    Column(Modifier.fillMaxSize().padding(32.dp), verticalArrangement = Arrangement.spacedBy(24.dp, Alignment.CenterVertically), horizontalAlignment = Alignment.CenterHorizontally) {
        OmoCharacter(Mood.OFFLINE, 220.dp)
        Text("피드 주소가 없어요", fontSize = 30.sp, fontWeight = FontWeight.Bold)
        Text(
            "피드 주소를 넣어 다시 빌드해 주세요.\n./gradlew assembleDebug -PfeedUrl=http://<feed-host>:8787/status.json",
            fontSize = 19.sp,
            lineHeight = 27.sp,
            textAlign = TextAlign.Center,
            color = MUTED,
        )
    }
}

@Composable
fun ListScreen(title: String, onClose: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxSize().padding(horizontal = 20.dp)) {
        Row(Modifier.fillMaxWidth().padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(title, fontSize = 30.sp, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            FilledTonalButton(onClick = onClose, modifier = Modifier.heightIn(min = 56.dp)) { Text("닫기", fontSize = 19.sp) }
        }
        content()
    }
}

@Composable
fun InboxScreen(feed: Feed, refresh: () -> Unit, onClose: () -> Unit) {
    var detailId by remember { mutableStateOf<String?>(null) }
    val detail = feed.asks.items.firstOrNull { it.id == detailId }
    if (detail != null) {
        AskDetailScreen(detail, feed.canAnswer, feed.canCancel, onClose = { detailId = null }, onSettled = { detailId = null; refresh() })
        return
    }
    ListScreen("답할 것 ${feed.asks.items.size}", onClose) {
        LazyColumn(verticalArrangement = Arrangement.spacedBy(16.dp), contentPadding = PaddingValues(bottom = 24.dp)) {
            items(feed.asks.items, key = { it.id }) { AskCardView(it, feed.canAnswer, openDetail = { detailId = it.id }) }
            if (feed.asks.settled.isNotEmpty()) {
                item(key = "settled-header") { Text("답한 질문 · 최근 24시간", Modifier.padding(top = 8.dp), fontSize = 18.sp, fontWeight = FontWeight.Bold, color = MUTED) }
                items(feed.asks.settled, key = { "settled:${it.id}" }) { SettledCardView(it) }
            }
        }
    }
}

@Composable
fun LanesScreen(feed: Feed, error: String?, onClose: () -> Unit) = ListScreen("레인 ${feed.lanes.size}", onClose) {
    StaleBanner(feed, error)
    LazyColumn(Modifier.weight(1f)) { items(feed.lanesByUrgency()) { LaneRow(it) } }
    Footer(feed)
    Spacer(Modifier.height(16.dp))
}
