package dev.dori.kiosk

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

@Serializable data class Host(val load1: Double, val memUsedPct: Int, val uptimeDays: Int)
@Serializable data class Lane(val key: String, val title: String, val state: String, val lastReportKind: String? = null, val lastReportAt: String? = null)
@Serializable data class Span(val text: String, val style: String? = null)
@Serializable data class Block(val kind: String, val spans: List<Span> = emptyList())
@Serializable data class AskCard(
    val id: String,
    val kind: String,
    val question: String,
    val body: String = "",
    val blocks: List<Block> = emptyList(),
    val summary: String = "",
    val options: List<String> = emptyList(),
    val askedAt: String? = null,
)
// A recently settled ask, shown disabled under the open ones; `result` is answered, declined or withdrawn.
@Serializable data class SettledAsk(
    val id: String,
    val kind: String,
    val question: String,
    val settledAt: String? = null,
    val result: String = "answered",
    val decision: String? = null,
    val answer: String = "",
    val via: String? = null,
)
@Serializable data class Asks(val pending: Int? = null, val items: List<AskCard> = emptyList(), val settled: List<SettledAsk> = emptyList())
@Serializable data class Feed(val generatedAt: String, val host: Host, val lanes: List<Lane>, val asks: Asks, val counts: Map<String, Int>, val canAnswer: Boolean = false, val canCancel: Boolean = false)

private val json = Json { ignoreUnknownKeys = true }

// Sends one answer for an ask and returns the HTTP status; the feed decides whether this device may answer.
// Both calls go through the app's own tailnet node once it is enrolled, else through the system network.
fun postAnswer(feedUrl: String, askId: String, answer: JsonObject): Int {
    val url = feedUrl.replace(Regex("/status\\.json$"), "/asks/$askId/answer")
    if (EmbeddedTailnet.enrolled) return EmbeddedTailnet.fetch("POST", url, answer.toString().toByteArray(), 19_000).status
    val conn = URL(url).openConnection() as HttpURLConnection
    conn.connectTimeout = 4000
    conn.readTimeout = 15000
    conn.requestMethod = "POST"
    conn.doOutput = true
    conn.setRequestProperty("content-type", "application/json")
    return try {
        conn.outputStream.use { it.write(answer.toString().toByteArray()) }
        conn.responseCode
    } finally {
        conn.disconnect()
    }
}

fun fetchFeed(url: String): Feed {
    if (EmbeddedTailnet.enrolled) {
        val res = EmbeddedTailnet.fetch("GET", url, null, 8_000)
        if (res.status != 200) throw IOException("HTTP ${res.status}")
        return json.decodeFromString(Feed.serializer(), res.body.decodeToString())
    }
    val conn = URL(url).openConnection() as HttpURLConnection
    conn.connectTimeout = 4000
    conn.readTimeout = 4000
    return try {
        json.decodeFromString(Feed.serializer(), conn.inputStream.bufferedReader().readText())
    } finally {
        conn.disconnect()
    }
}
