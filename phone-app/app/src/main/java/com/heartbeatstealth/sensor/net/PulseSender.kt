package com.heartbeatstealth.sensor.net

import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

/**
 * Sends readings to the game server on the laptop as small JSON POSTs.
 *
 * Default target is http://127.0.0.1:8787, which works over USB after `adb reverse tcp:8787 tcp:8787`.
 * Over Wi-Fi, type the laptop's LAN address (the game server prints it on start).
 * Uses only the standard library and one background thread, so the UI never blocks on the network.
 */
class PulseSender(baseUrl: String) {
    @Volatile var baseUrl: String = baseUrl.trimEnd('/')
    private val worker = Executors.newSingleThreadExecutor()
    private val pending = AtomicInteger(0)

    /** Last delivery result, for the on-screen status line. */
    @Volatile var lastResult: String = "not sent yet"
        private set

    fun sendPulse(bpm: Float, confidence: Float, timestampUs: Long) {
        if (!bpm.isFinite()) return
        val conf = if (confidence.isFinite()) confidence.toString() else "null"
        post("""{"type":"pulse","bpm":$bpm,"confidence":$conf,"t":$timestampUs}""")
    }

    fun sendBreathing(rpm: Float, timestampUs: Long) {
        if (rpm.isFinite()) post("""{"type":"breathing","rpm":$rpm,"t":$timestampUs}""")
    }

    fun sendStatus(status: String, hint: String) =
        post("""{"type":"status","status":${quote(status)},"hint":${quote(hint)}}""")

    private fun post(json: String) {
        // Drop messages if the network is slow, rather than building a backlog of stale readings.
        if (pending.get() > 8) return
        pending.incrementAndGet()
        val target = baseUrl
        try {
            worker.execute { deliver(target, json) }
        } catch (e: java.util.concurrent.RejectedExecutionException) {
            pending.decrementAndGet() // sender already closed
        }
    }

    private fun deliver(target: String, json: String) {
        run {
            try {
                val conn = URL("$target/api/signal").openConnection() as HttpURLConnection
                conn.requestMethod = "POST"
                conn.connectTimeout = 1500
                conn.readTimeout = 1500
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json")
                conn.outputStream.use { it.write(json.toByteArray()) }
                val code = conn.responseCode
                conn.disconnect()
                lastResult = if (code in 200..299) "connected" else "server replied $code"
            } catch (e: Exception) {
                lastResult = "not reachable (${e.javaClass.simpleName})"
            } finally {
                pending.decrementAndGet()
            }
        }
    }

    fun close() = worker.shutdownNow()

    private fun quote(s: String) =
        "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", " ") + "\""
}
