package com.heartbeatstealth.sensor.signals

import androidx.camera.core.Preview
import androidx.lifecycle.LifecycleOwner
import com.presagetech.smartspectra.CameraSelection
import com.presagetech.smartspectra.ProcessingStatus
import com.presagetech.smartspectra.SmartSpectraConfig
import com.presagetech.smartspectra.SmartSpectraSdk

/** One pulse estimate from the SDK. `confidence` is the SDK's own confidence value, not accuracy. */
data class PulseReading(val bpm: Float, val confidence: Float, val timestampUs: Long)

/**
 * The only place in the app that talks to the Presage SmartSpectra SDK.
 * It configures the SDK, starts/stops measuring, and turns SDK metrics into [PulseReading]s.
 */
class PresageProvider(apiKey: String) {
    private val sdk = SmartSpectraSdk.shared
    private var lastPulseTimestamp = Long.MIN_VALUE

    init {
        sdk.config.apiKey = apiKey
        sdk.config.imageOutputEnabled = false
        sdk.useCamera(CameraSelection.Front)
        // Pulse comes from the cardio bundle; breathing is kept for later game mechanics.
        sdk.config.requestedMetrics =
            SmartSpectraConfig.cardioMetrics + SmartSpectraConfig.breathingMetrics
    }

    /** Shows the SDK's camera feed in a CameraX PreviewView, so the player can frame face and chest. */
    fun attachPreview(surfaceProvider: Preview.SurfaceProvider) {
        sdk.config.previewSurfaceProvider = surfaceProvider
    }

    val isActive: Boolean
        get() = when (sdk.processingStatus.value) {
            ProcessingStatus.RUNNING, ProcessingStatus.STARTING -> true
            else -> false
        }

    suspend fun start() {
        lastPulseTimestamp = Long.MIN_VALUE
        lastBreathTimestamp = Long.MIN_VALUE
        sdk.start()
    }

    suspend fun stop() {
        when (sdk.processingStatus.value) {
            ProcessingStatus.RUNNING, ProcessingStatus.STARTING, ProcessingStatus.STOPPING -> sdk.stop()
            else -> Unit
        }
    }

    fun observeStatus(owner: LifecycleOwner, onStatus: (String) -> Unit) {
        sdk.processingStatus.observe(owner) { status -> onStatus(status?.name ?: "IDLE") }
    }

    /** Framing/lighting hints from the SDK, e.g. when the face or chest is out of frame. */
    fun observeHint(owner: LifecycleOwner, onHint: (String) -> Unit) {
        sdk.validationStatus.observe(owner) { status ->
            onHint(status?.hint?.takeIf { it.isNotBlank() } ?: status?.code?.name?.replace('_', ' ') ?: "")
        }
    }

    fun observeError(owner: LifecycleOwner, onError: (String) -> Unit) {
        sdk.error.observe(owner) { error -> if (error != null) onError(error.message ?: "Unknown error") }
    }

    private var lastBreathTimestamp = Long.MIN_VALUE

    /** Calls [onBreathing] with each new breathing rate (breaths per minute). */
    fun observeBreathing(owner: LifecycleOwner, onBreathing: (Float, Long) -> Unit) {
        sdk.metrics.observe(owner) { metrics ->
            if (metrics == null || !metrics.hasBreathing()) return@observe
            metrics.breathing.rateList
                .filter { it.timestamp > lastBreathTimestamp && it.value > 0f }
                .forEach { sample ->
                    lastBreathTimestamp = sample.timestamp
                    onBreathing(sample.value, sample.timestamp)
                }
        }
    }

    /** Calls [onPulse] once for each new pulse value. The SDK sends values when it has them, not at a fixed rate. */
    fun observePulse(owner: LifecycleOwner, onPulse: (PulseReading) -> Unit) {
        sdk.metrics.observe(owner) { metrics ->
            if (metrics == null || !metrics.hasCardio()) return@observe
            metrics.cardio.pulseRateList
                .filter { it.timestamp > lastPulseTimestamp && it.value > 0f }
                .forEach { sample ->
                    lastPulseTimestamp = sample.timestamp
                    onPulse(PulseReading(sample.value, sample.confidence, sample.timestamp))
                }
        }
    }
}
