package dev.dori.kiosk

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

private data class Pending(val shown: String, val body: JsonObject, val decline: Boolean = false)

private val DECLINE = Pending("답하지 않으면 이 답을 기다리던 작업은 진행되지 않아", JsonObject(mapOf("cancel" to JsonPrimitive(true))), decline = true)

private val TAP = Modifier.heightIn(min = 56.dp)
private val BODY = Color(0xFFD5DAE0)
private val CODE_BG = Color(0xFF2E333B)
private val SETTLED_BG = Color(0xFF15181D)
private val SETTLED_INK = Color(0xFFB8C0C8)

private fun kindLabel(kind: String) = when (kind) {
    "approve" -> "승인"
    "choice" -> "하나 선택"
    "multi" -> "여러 개 선택"
    "text" -> "글로 답"
    else -> kind.ifEmpty { "질문" }
}

// A 200 (answered, cancelled or already so by this device) leaves the detail screen, so only failures get a label.
private fun failureLabel(status: Int?): String = when (status) {
    409 -> "이미 다른 답이 있어"
    403 -> "이 기기에서는 보낼 수 없어"
    404 -> "이미 없어진 질문이야"
    null -> "보내지 못했어 (연결 실패)"
    else -> "보내지 못했어 ($status)"
}

private fun decision(value: String, reason: String) =
    JsonObject(mapOf("decision" to JsonPrimitive(value), "reason" to JsonPrimitive(reason.trim())))

// The body as the feed laid it out; a feed without `blocks` still sends the plain `body`.
private fun AskCard.bodyBlocks(): List<Block> =
    blocks.ifEmpty { body.lines().filter { it.isNotBlank() }.map { Block("text", listOf(Span(it))) } }

private fun styled(spans: List<Span>): AnnotatedString = buildAnnotatedString {
    spans.forEach { s ->
        when (s.style) {
            "bold" -> withStyle(SpanStyle(fontWeight = FontWeight.Bold, color = Color.White)) { append(s.text) }
            "code" -> withStyle(SpanStyle(fontFamily = FontFamily.Monospace, background = CODE_BG, color = Color.White)) { append("\u2009${s.text}\u2009") }
            else -> append(s.text)
        }
    }
}

@Composable
private fun AskBody(blocks: List<Block>, modifier: Modifier = Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        blocks.forEachIndexed { i, b ->
            when (b.kind) {
                "heading" -> Text(styled(b.spans), Modifier.padding(top = if (i == 0) 0.dp else 6.dp), fontSize = 19.sp, lineHeight = 26.sp, color = Color.White)
                "bullet" -> Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("•", fontSize = 18.sp, lineHeight = 26.sp, color = AMBER, fontWeight = FontWeight.Bold)
                    Text(styled(b.spans), fontSize = 18.sp, lineHeight = 26.sp, color = BODY)
                }
                else -> Text(styled(b.spans), fontSize = 18.sp, lineHeight = 26.sp, color = BODY)
            }
        }
    }
}

@Composable
private fun AskHeader(ask: AskCard, questionSize: Int = 23) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
        Surface(shape = MaterialTheme.shapes.small, color = AMBER) {
            Text(kindLabel(ask.kind), Modifier.padding(horizontal = 12.dp, vertical = 4.dp), fontSize = 17.sp, fontWeight = FontWeight.Bold, color = ON_AMBER)
        }
        Text(ageLabel(ask.askedAt), fontSize = 17.sp, color = MUTED)
    }
    Text(ask.question, fontSize = questionSize.sp, lineHeight = (questionSize + 7).sp, fontWeight = FontWeight.SemiBold)
}

@Composable
fun AskCardView(ask: AskCard, canAnswer: Boolean, openDetail: () -> Unit, modifier: Modifier = Modifier) {
    ElevatedCard(modifier.fillMaxWidth()) {
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            AskHeader(ask)
            // The feed's summary skips a leading heading; a feed without it falls back to the first body line.
            ask.summary.ifBlank { ask.bodyBlocks().firstOrNull()?.let { styled(it.spans).text }.orEmpty() }.takeIf { it.isNotBlank() }?.let {
                Text(it, fontSize = 18.sp, lineHeight = 25.sp, maxLines = 2, overflow = TextOverflow.Ellipsis, color = BODY)
            }
            FilledTonalButton(onClick = openDetail, modifier = TAP.fillMaxWidth()) {
                Text(if (canAnswer) "자세히 보고 답하기 ›" else "자세히 보기 ›", fontSize = 20.sp)
            }
        }
    }
}

@Composable
fun AskDetailScreen(ask: AskCard, canAnswer: Boolean, canCancel: Boolean, onClose: () -> Unit, onSettled: () -> Unit) {
    BackHandler(onBack = onClose)
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("질문 자세히", fontSize = 30.sp, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            FilledTonalButton(onClick = onClose, modifier = TAP) { Text("닫기", fontSize = 19.sp) }
        }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 24.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            AskHeader(ask, questionSize = 26)
            HorizontalDivider(color = CODE_BG)
            AskBody(ask.bodyBlocks())
            Spacer(Modifier.height(12.dp))
        }
        Surface(color = Color(0xFF15181D), tonalElevation = 3.dp) {
            Column(Modifier.fillMaxWidth().padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                AskAnswerArea(ask, canAnswer, canCancel, onSettled)
            }
        }
    }
}

@Composable
private fun AskAnswerArea(ask: AskCard, canAnswer: Boolean, canCancel: Boolean, onSettled: () -> Unit) {
    var pending by remember(ask.id) { mutableStateOf<Pending?>(null) }
    var sending by remember(ask.id) { mutableStateOf(false) }
    var result by remember(ask.id) { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    if (canAnswer) AnswerControls(ask, enabled = !sending) { pending = it } else SlackOnly(ask)
    if (canCancel) {
        TextButton(enabled = !sending, modifier = TAP.fillMaxWidth(), onClick = { pending = DECLINE }) { Text("답 안 함", fontSize = 19.sp, color = MUTED) }
    }
    result?.let { Text(it, fontSize = 18.sp, fontWeight = FontWeight.SemiBold, color = TEAL) }

    pending?.let { p ->
        AlertDialog(
            onDismissRequest = { if (!sending) pending = null },
            title = { Text(if (p.decline) "이 질문에 답하지 않을까?" else "이렇게 답할까?", fontSize = 26.sp, fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(ask.question, fontSize = 19.sp, lineHeight = 26.sp, color = MUTED)
                    Text(p.shown, fontSize = 24.sp, lineHeight = 31.sp, fontWeight = FontWeight.Bold)
                }
            },
            confirmButton = {
                Button(enabled = !sending, modifier = TAP, onClick = {
                    sending = true
                    scope.launch {
                        val status = runCatching { withContext(Dispatchers.IO) { postAnswer(BuildConfig.FEED_URL, ask.id, p.body) } }.getOrNull()
                        sending = false
                        pending = null
                        if (status == 200) onSettled() else { result = failureLabel(status) }
                    }
                }) { Text(if (sending) "보내는 중…" else if (p.decline) "답 안 함" else "보내기", fontSize = 20.sp) }
            },
            dismissButton = { OutlinedButton(enabled = !sending, modifier = TAP, onClick = { pending = null }) { Text("돌아가기", fontSize = 20.sp) } },
        )
    }
}

@Composable
private fun AnswerControls(ask: AskCard, enabled: Boolean, choose: (Pending) -> Unit) {
    when (ask.kind) {
        "approve" -> {
            var reason by remember(ask.id) { mutableStateOf("") }
            OutlinedTextField(reason, { reason = it.take(500) }, Modifier.fillMaxWidth(), label = { Text("이유 (선택)") }, singleLine = true)
            val because = if (reason.isBlank()) "" else " (이유: ${reason.trim()})"
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Button(enabled = enabled, modifier = TAP.weight(1f), onClick = { choose(Pending("승인$because", decision("approve", reason))) }) { Text("승인", fontSize = 21.sp) }
                OutlinedButton(enabled = enabled, modifier = TAP.weight(1f), onClick = { choose(Pending("거절$because", decision("deny", reason))) }) { Text("거절", fontSize = 21.sp) }
            }
        }
        "choice" -> ask.options.forEach { option ->
            OutlinedButton(enabled = enabled, onClick = { choose(Pending(option, JsonObject(mapOf("choice" to JsonPrimitive(option))))) }, modifier = TAP.fillMaxWidth()) {
                Text(option, Modifier.fillMaxWidth(), fontSize = 18.sp, lineHeight = 24.sp)
            }
        }
        "multi" -> {
            var picked by remember(ask.id) { mutableStateOf(setOf<String>()) }
            ask.options.forEach { option ->
                Row(
                    TAP.fillMaxWidth().toggleable(option in picked, enabled, Role.Checkbox) { on -> picked = if (on) picked + option else picked - option },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Checkbox(option in picked, null, enabled = enabled)
                    Text(option, fontSize = 18.sp, lineHeight = 24.sp)
                }
            }
            val ordered = ask.options.filter { it in picked }
            Button(enabled = enabled && ordered.isNotEmpty(), modifier = TAP.fillMaxWidth(), onClick = {
                choose(Pending(ordered.joinToString(", "), JsonObject(mapOf("choices" to JsonArray(ordered.map { JsonPrimitive(it) })))))
            }) { Text(if (ordered.isEmpty()) "보낼 항목을 골라 줘" else "선택한 ${ordered.size}개 보내기", fontSize = 20.sp) }
        }
        else -> SlackOnly(ask)
    }
}

private fun settledLine(ask: SettledAsk): String = when (ask.result) {
    "declined" -> "답 안 함"
    "withdrawn" -> "질문이 취소됨"
    else -> listOfNotNull(
        "답함",
        when (ask.decision) {
            "approve" -> "승인"
            "deny" -> "거절"
            else -> ask.answer.ifBlank { null }
        },
        ask.via?.let { "via $it" },
    ).joinToString(" · ")
}

// A settled ask: greyed, with no controls and no detail screen.
@Composable
fun SettledCardView(ask: SettledAsk, modifier: Modifier = Modifier) {
    Surface(modifier.fillMaxWidth(), shape = MaterialTheme.shapes.medium, color = SETTLED_BG, contentColor = MUTED) {
        Column(Modifier.padding(horizontal = 20.dp, vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Surface(shape = MaterialTheme.shapes.small, color = CODE_BG) {
                    Text(kindLabel(ask.kind), Modifier.padding(horizontal = 12.dp, vertical = 4.dp), fontSize = 17.sp, fontWeight = FontWeight.Bold, color = MUTED)
                }
                Text(ageLabel(ask.settledAt), fontSize = 17.sp, color = MUTED)
            }
            Text(ask.question, fontSize = 20.sp, lineHeight = 27.sp, maxLines = 2, overflow = TextOverflow.Ellipsis, color = MUTED)
            Text(settledLine(ask), fontSize = 18.sp, fontWeight = FontWeight.SemiBold, color = SETTLED_INK)
        }
    }
}

@Composable
private fun SlackOnly(ask: AskCard) {
    val choices = if (ask.kind == "approve") listOf("승인", "거절") else ask.options
    choices.forEach { Text("• $it", fontSize = 18.sp) }
    Text("이 질문은 Slack에서 답해줘", fontSize = 17.sp, color = MUTED)
}
