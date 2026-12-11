package dev.dori.kiosk

import androidx.compose.animation.core.*
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.Dp
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.sin

enum class Mood { IDLE, ACTIVE, NEEDS_ANSWER, OFFLINE }

// OmO waits on the owner only for an ask this device shows; a lane waiting on a Slack thread is not answerable here.
fun moodOf(feed: Feed, error: String?): Mood = when {
    error != null -> Mood.OFFLINE
    feed.asks.items.isNotEmpty() -> Mood.NEEDS_ANSWER
    (feed.counts["working"] ?: 0) > 0 -> Mood.ACTIVE
    else -> Mood.IDLE
}

private val INK = Color(0xFF041617)
private val PAPER = Color(0xFFF4F4F4)
private val ALERT = Color(0xFFFFB300)
private val GRAYSCALE = ColorFilter.colorMatrix(ColorMatrix().apply { setToSaturation(0f) })

// Eye bounds in the icon's 1024-unit viewport, measured from the official SVG's eye paths.
private val EYES = listOf(Rect(330f, 500f, 430f, 640f), Rect(616f, 500f, 722f, 636f))

@Composable
fun OmoCharacter(mood: Mood, size: Dp, modifier: Modifier = Modifier) {
    val t = rememberInfiniteTransition(label = "omo")
    val breath by t.animateFloat(0f, 1f, infiniteRepeatable(tween(1800, easing = FastOutSlowInEasing), RepeatMode.Reverse), label = "breath")
    val hop by t.animateFloat(0f, 1f, infiniteRepeatable(tween(560, easing = LinearEasing)), label = "hop")
    val sway by t.animateFloat(-1f, 1f, infiniteRepeatable(tween(1100, easing = FastOutSlowInEasing), RepeatMode.Reverse), label = "sway")
    val blink by t.animateFloat(
        0f, 0f,
        infiniteRepeatable(keyframes { durationMillis = 4200; 0f at 3900; 1f at 3960; 1f at 4080; 0f at 4140 }),
        label = "blink",
    )
    Box(modifier.size(size)) {
        Image(
            painterResource(R.drawable.omo_icon),
            contentDescription = "OmO",
            colorFilter = if (mood == Mood.OFFLINE) GRAYSCALE else null,
            modifier = Modifier
                .size(size)
                .graphicsLayer {
                    transformOrigin = TransformOrigin(0.5f, 1f)
                    when (mood) {
                        Mood.OFFLINE -> {
                            alpha = 0.6f
                            rotationZ = -8f + 3f * breath
                            scaleY = 0.96f + 0.03f * breath
                        }
                        Mood.IDLE -> {
                            scaleX = 1f + 0.015f * breath
                            scaleY = 1f + 0.04f * breath
                        }
                        Mood.ACTIVE -> {
                            val lift = abs(sin(PI * hop)).toFloat()
                            translationY = -0.14f * this.size.height * lift
                            scaleY = 0.92f + 0.12f * lift
                            scaleX = 1.06f - 0.08f * lift
                        }
                        Mood.NEEDS_ANSWER -> {
                            rotationZ = 10f + 5f * sway
                            translationX = 0.02f * this.size.width * sway
                        }
                    }
                }
                .drawWithContent {
                    drawContent()
                    if (mood == Mood.OFFLINE || (mood != Mood.ACTIVE && blink > 0.5f)) closedEyes()
                },
        )
        if (mood == Mood.NEEDS_ANSWER) {
            Box(Modifier.size(size).drawWithContent { alertBubble(0.5f + 0.5f * breath) })
        }
    }
}

private fun DrawScope.closedEyes() {
    val k = size.width / 1024f
    for (e in EYES) {
        drawOval(INK, Offset(e.left * k, e.top * k), Size(e.width * k, e.height * k))
        drawLine(PAPER, Offset((e.left + 14f) * k, e.center.y * k), Offset((e.right - 14f) * k, e.center.y * k), strokeWidth = 18f * k, cap = StrokeCap.Round)
    }
}

private fun DrawScope.alertBubble(pulse: Float) {
    val k = size.width / 1024f
    val c = Offset(900f * k, 130f * k)
    val r = (95f + 20f * pulse) * k
    drawCircle(ALERT, r, c)
    drawLine(INK, Offset(c.x, c.y - r * 0.55f), Offset(c.x, c.y + r * 0.15f), strokeWidth = r * 0.28f, cap = StrokeCap.Round)
    drawCircle(INK, r * 0.15f, Offset(c.x, c.y + r * 0.55f))
}
