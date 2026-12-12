package dev.dori.kiosk

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
fun TailnetScreen(onClose: () -> Unit) {
    BackHandler(onBack = onClose)
    val state = EmbeddedTailnet.state
    val enrolled = EmbeddedTailnet.enrolled
    var key by remember { mutableStateOf("") }
    var confirmReset by remember { mutableStateOf(false) }
    ListScreen("앱 내장 tailnet", onClose) {
        Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Text(statusLine(state, enrolled), fontSize = 22.sp, fontWeight = FontWeight.Bold, color = if (state is TailnetState.Failed) RED else TEAL)
            Text("이름 ${EmbeddedTailnet.hostname}", fontSize = 18.sp, color = MUTED)
            if (enrolled) {
                Text("피드 연결이 이 앱 안의 tailnet 노드로 가요. Tailscale 앱의 VPN은 꺼도 돼요.", fontSize = 18.sp, lineHeight = 26.sp, color = MUTED)
                OutlinedButton(onClick = { confirmReset = true }, modifier = Modifier.heightIn(min = 56.dp)) { Text("등록 해제", fontSize = 19.sp) }
            } else {
                Text("관리자에게 받은 1회용 pre-auth 키를 넣으면 이 앱이 직접 tailnet에 들어가요. 등록 전에는 기기의 네트워크(Tailscale 앱)를 그대로 써요.", fontSize = 18.sp, lineHeight = 26.sp, color = MUTED)
                OutlinedTextField(
                    value = key,
                    onValueChange = { key = it },
                    label = { Text("pre-auth 키") },
                    singleLine = true,
                    visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false),
                    modifier = Modifier.fillMaxWidth(),
                )
                Button(
                    onClick = { EmbeddedTailnet.enroll(key); key = "" },
                    enabled = key.isNotBlank() && state != TailnetState.Connecting,
                    modifier = Modifier.heightIn(min = 56.dp),
                ) { Text("등록", fontSize = 19.sp) }
            }
        }
    }
    val offered = EmbeddedTailnet.offeredKey
    if (offered != null) {
        AlertDialog(
            onDismissRequest = EmbeddedTailnet::declineOffer,
            title = { Text("받은 키로 등록할까?") },
            text = { Text("앱 밖에서(adb 등) pre-auth 키가 들어왔어요. 직접 보낸 게 아니면 취소하세요.") },
            confirmButton = { TextButton(onClick = { EmbeddedTailnet.enroll(offered) }) { Text("등록") } },
            dismissButton = { TextButton(onClick = EmbeddedTailnet::declineOffer) { Text("취소") } },
        )
    }
    if (confirmReset) {
        AlertDialog(
            onDismissRequest = { confirmReset = false },
            title = { Text("등록을 해제할까?") },
            text = { Text("이 앱의 tailnet 노드 키를 지워요. 다시 쓰려면 새 키가 필요해요.") },
            confirmButton = { TextButton(onClick = { confirmReset = false; EmbeddedTailnet.reset() }) { Text("해제") } },
            dismissButton = { TextButton(onClick = { confirmReset = false }) { Text("돌아가기") } },
        )
    }
}

private fun statusLine(state: TailnetState, enrolled: Boolean): String = when (state) {
    is TailnetState.Up -> "연결됨 · ${state.ip}"
    TailnetState.Connecting -> "연결하는 중…"
    is TailnetState.Failed -> "실패 · ${state.reason.take(160)}"
    TailnetState.Off -> if (enrolled) "멈춤" else "등록 안 됨 · 기기 네트워크 사용"
}
