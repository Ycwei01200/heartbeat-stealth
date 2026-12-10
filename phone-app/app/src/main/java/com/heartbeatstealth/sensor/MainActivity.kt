package com.heartbeatstealth.sensor

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import com.heartbeatstealth.sensor.net.PulseSender
import com.heartbeatstealth.sensor.signals.PresageProvider
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

/**
 * The phone side of Heartbeat Stealth.
 * Runs the Presage SmartSpectra SDK on the front camera, shows the live pulse,
 * and forwards each reading to the game server on the laptop.
 * Camera frames never leave the phone: only the numbers (pulse, breathing rate, status) are sent.
 */
class MainActivity : ComponentActivity() {
    private lateinit var provider: PresageProvider
    private lateinit var sender: PulseSender

    private lateinit var statusLabel: TextView
    private lateinit var hintLabel: TextView
    private lateinit var pulseLabel: TextView
    private lateinit var confidenceLabel: TextView
    private lateinit var linkLabel: TextView
    private lateinit var serverField: EditText
    private lateinit var toggleButton: Button

    private val prefs by lazy { getSharedPreferences("settings", MODE_PRIVATE) }

    private val cameraPermission = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        if (granted) startMeasuring() else statusLabel.text = "Camera permission is required"
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        buildUi()

        sender = PulseSender(serverField.text.toString())

        if (BuildConfig.PRESAGE_API_KEY.isBlank()) {
            statusLabel.text = "No API key: set presage.apiKey in local.properties and rebuild"
            toggleButton.isEnabled = false
            return
        }

        provider = PresageProvider(BuildConfig.PRESAGE_API_KEY)
        provider.attachPreview(findViewById<PreviewView>(PREVIEW_ID).surfaceProvider)
        provider.observeStatus(this) { status ->
            statusLabel.text = "Status: $status"
            toggleButton.text = if (provider.isActive) "Stop" else "Start"
            sender.sendStatus(status, hintLabel.text.toString())
        }
        provider.observeHint(this) { hint ->
            hintLabel.text = hint
            sender.sendStatus(if (provider.isActive) "RUNNING" else "IDLE", hint)
        }
        provider.observeError(this) { message -> statusLabel.text = "Error: $message" }
        provider.observePulse(this) { reading ->
            pulseLabel.text = "${reading.bpm.roundToInt()} bpm"
            confidenceLabel.text = "SDK confidence: %.2f".format(reading.confidence)
            sender.sendPulse(reading.bpm, reading.confidence, reading.timestampUs)
        }
        provider.observeBreathing(this) { rpm, t -> sender.sendBreathing(rpm, t) }

        // Refresh the "link to laptop" line once a second.
        lifecycleScope.launch {
            while (true) {
                linkLabel.text = "Laptop: ${sender.lastResult}"
                delay(1000)
            }
        }
    }

    override fun onPause() {
        super.onPause()
        // NonCancellable: make sure the camera really stops even if the activity is being destroyed.
        if (::provider.isInitialized) lifecycleScope.launch(NonCancellable) { runCatching { provider.stop() } }
    }

    override fun onDestroy() {
        super.onDestroy()
        if (::sender.isInitialized) sender.close()
    }

    private fun onToggle() {
        applyServerAddress()
        if (provider.isActive) {
            lifecycleScope.launch { runCatching { provider.stop() } }
        } else if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
            == PackageManager.PERMISSION_GRANTED
        ) {
            startMeasuring()
        } else {
            cameraPermission.launch(Manifest.permission.CAMERA)
        }
    }

    private fun applyServerAddress() {
        var url = serverField.text.toString().trim()
        if (url.isNotEmpty() && !url.startsWith("http")) url = "http://$url"
        if (url.isEmpty()) url = DEFAULT_SERVER
        serverField.setText(url)
        sender.baseUrl = url.trimEnd('/')
        prefs.edit().putString("server", url).apply()
    }

    private fun startMeasuring() {
        pulseLabel.text = "-- bpm"
        confidenceLabel.text = "Waiting for first reading (about 12 s)…"
        lifecycleScope.launch {
            runCatching { provider.start() }
                .onFailure { statusLabel.text = "Start failed: ${it.message}" }
        }
    }

    private fun buildUi() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(0xFF070A12.toInt())
            setPadding(32, 96, 32, 48)
        }
        val title = label(18f, Color.WHITE, bold = true).apply { text = "Heartbeat Stealth · sensor" }
        root.addView(title)
        val preview = PreviewView(this).apply {
            id = PREVIEW_ID
            scaleType = PreviewView.ScaleType.FILL_CENTER
            implementationMode = PreviewView.ImplementationMode.COMPATIBLE
        }
        root.addView(preview, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))

        statusLabel = label(15f, Color.WHITE).apply { text = "Status: IDLE" }
        hintLabel = label(14f, 0xFFFBBF24.toInt())
        pulseLabel = label(52f, 0xFFFF5D73.toInt(), bold = true).apply { text = "-- bpm" }
        confidenceLabel = label(13f, 0x99FFFFFF.toInt())
        linkLabel = label(13f, 0xFF5EEAD4.toInt()).apply { text = "Laptop: not sent yet" }
        serverField = EditText(this).apply {
            setText(prefs.getString("server", DEFAULT_SERVER))
            setTextColor(Color.WHITE)
            setHintTextColor(0x66FFFFFF)
            hint = "Laptop address, e.g. http://192.168.1.20:8787"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            isSingleLine = true
            textSize = 14f
        }
        toggleButton = Button(this).apply {
            text = "Start"
            setAllCaps(false)
            setOnClickListener { onToggle() }
        }
        val note = label(11f, 0x77FFFFFF).apply {
            text = "Entertainment/wellness only, not a medical device. Video stays on this phone."
        }
        listOf(statusLabel, hintLabel, pulseLabel, confidenceLabel, linkLabel, serverField, toggleButton, note)
            .forEach(root::addView)
        setContentView(root)
    }

    private fun label(sizeSp: Float, color: Int, bold: Boolean = false) = TextView(this).apply {
        textSize = sizeSp
        setTextColor(color)
        gravity = Gravity.CENTER
        if (bold) typeface = Typeface.DEFAULT_BOLD
        setPadding(0, 8, 0, 8)
    }

    private companion object {
        const val PREVIEW_ID = 0x5EE1
        const val DEFAULT_SERVER = "http://127.0.0.1:8787"
    }
}
