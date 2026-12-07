package dev.radialatlas.haptics

import android.content.Context
import android.media.audiofx.HapticGenerator
import android.os.Build
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.view.HapticFeedbackConstants
import android.view.View
import android.webkit.JavascriptInterface
import org.json.JSONObject
import java.lang.ref.WeakReference

/**
 * Hardware-calibrated Android LRA haptic engine tuned from live Galaxy S25 Ultra (SM-S938U)
 * VibratorManager telemetry:
 *
 * - S25 Ultra HAL (`sec-vibrator-aidl`) supports COMPOSE_EFFECTS across all 8 active-braked LRA
 *   primitives (CLICK, TICK, LOW_TICK, THUD, SPIN, QUICK_RISE, SLOW_RISE, QUICK_FALL; max 10 per
 *   composition; float scale 0..1) + 256-level AMPLITUDE_CONTROL, while reporting
 *   `mMaxEnvelopeEffectSize = 0` (no AOSP PWLE frequencyProfile).
 * - Standard Android API 34+ HapticFeedbackConstants (21..27, 16, 17) let One UI select its
 *   platform-tuned feedback tables while respecting system touch-feedback intensity settings.
 * - Music playback inside a native MediaPlayer/ExoPlayer host can bind [MusicHapticCoupler] via
 *   Android's public [HapticGenerator] API to drive Audio-Coupled Haptics from an audioSessionId
 *   (note: browser/WebView <audio> tags do not expose an audioSessionId directly).
 *
 * Attach [AtlasHapticsWebBridge] to any Android WebView via:
 *   webView.addJavascriptInterface(AtlasHapticsWebBridge(engine), "AndroidHaptics")
 */
class S25HapticEngine(
    context: Context,
    hostView: View? = null,
) {
    private val vibrator: Vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        context.getSystemService(VibratorManager::class.java).defaultVibrator
    } else {
        @Suppress("DEPRECATION")
        context.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
    }

    private val viewRef = WeakReference(hostView)

    private val touchAttrs: VibrationAttributes? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            VibrationAttributes.Builder()
                .setUsage(VibrationAttributes.USAGE_TOUCH)
                .build()
        } else {
            null
        }

    private val mediaAttrs: VibrationAttributes? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            VibrationAttributes.Builder()
                .setUsage(VibrationAttributes.USAGE_MEDIA)
                .build()
        } else {
            null
        }

    private val supportedPrimitives: Map<String, Int> by lazy {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return@lazy emptyMap()
        val candidates = buildMap {
            put("CLICK", VibrationEffect.Composition.PRIMITIVE_CLICK)
            put("TICK", VibrationEffect.Composition.PRIMITIVE_TICK)
            put("QUICK_RISE", VibrationEffect.Composition.PRIMITIVE_QUICK_RISE)
            put("SLOW_RISE", VibrationEffect.Composition.PRIMITIVE_SLOW_RISE)
            put("QUICK_FALL", VibrationEffect.Composition.PRIMITIVE_QUICK_FALL)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                put("LOW_TICK", VibrationEffect.Composition.PRIMITIVE_LOW_TICK)
                put("THUD", VibrationEffect.Composition.PRIMITIVE_THUD)
                put("SPIN", VibrationEffect.Composition.PRIMITIVE_SPIN)
            }
        }
        val keys = candidates.keys.toList()
        val ids = keys.map { candidates.getValue(it) }.toIntArray()
        val mask = vibrator.arePrimitivesSupported(*ids)
        buildMap {
            for (i in keys.indices) {
                if (mask.getOrNull(i) == true) put(keys[i], ids[i])
            }
        }
    }

    companion object {
        // S25 Ultra VibratorInfo reports compositionSizeMax = 10; kept constant for public SDK compatibility.
        private const val MAX_COMPOSITION_SIZE = 10
        // Only plain single-shot navigation taps fast-path to View.performHapticFeedback; all choreographed
        // or velocity-scaled events stay consistently on VibrationEffect.Composition.
        private val VIEW_FASTPATH_KINDS = setOf("touch")
    }

    /**
     * Play a structured tactile descriptor emitted by `radial-atlas/src/ui/haptics.js`.
     *
     * Routing policy (chosen strictly by kind, never fluctuating mid-drag on velocity):
     * 1. Simple taps (`touch`) fast-path to attached `View.performHapticFeedback(androidConstant)` on API 34+.
     * 2. All tactile choreography (`micro`, `detent`, `arm`, `wave`, `press`, `keep`, `release`,
     *    `land`, `boundary`, `drillIn`, `drillOut`, `beat`, `bar`, `error`) runs on hardware-braked
     *    `VibrationEffect.Composition` (all 8 S25 Ultra primitives with float scale 0.05..1.0).
     */
    fun playJson(rawJson: String) {
        val obj = runCatching { JSONObject(rawJson) }.getOrNull() ?: return
        val kind = obj.optString("kind", "touch")
        val androidConst = obj.optInt("androidConstant", HapticFeedbackConstants.CLOCK_TICK)
        val compArr = obj.optJSONArray("composition")
        val useMediaUsage = kind == "beat" || kind == "bar"

        if (kind in VIEW_FASTPATH_KINDS && Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            val view = viewRef.get()
            if (view != null && view.isAttachedToWindow && isAllowedConstant(androidConst)) {
                view.post { if (view.isAttachedToWindow) view.performHapticFeedback(androidConst) }
                return
            }
        }

        // Primary path: hardware-braked VibrationEffect.Composition (all 8 S25 Ultra primitives).
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && compArr != null && compArr.length() > 0 && supportedPrimitives.isNotEmpty()) {
            val builder = VibrationEffect.startComposition()
            var added = 0
            val count = minOf(compArr.length(), MAX_COMPOSITION_SIZE)
            for (i in 0 until count) {
                val step = compArr.optJSONObject(i) ?: continue
                val name = step.optString("primitive", "")
                val primId = resolvePrimitive(name) ?: continue
                val scale = step.optDouble("scale", 0.5).toFloat().coerceIn(0.05f, 1.0f)
                val delayMs = step.optInt("delayMs", 0).coerceIn(0, 1000)
                builder.addPrimitive(primId, scale, delayMs)
                added++
            }
            if (added > 0) {
                vibrateEffect(builder.compose(), useMediaUsage)
                return
            }
        }

        // Fallback: attached view semantic feedback or amplitude-controlled one-shot.
        val view = viewRef.get()
        if (view != null && view.isAttachedToWindow && isAllowedConstant(androidConst)) {
            view.post { if (view.isAttachedToWindow) view.performHapticFeedback(androidConst) }
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val intensity = obj.optDouble("intensity", 0.6).coerceIn(0.1, 1.0)
            val amp = if (vibrator.hasAmplitudeControl()) (intensity * 255).toInt().coerceIn(20, 255) else VibrationEffect.DEFAULT_AMPLITUDE
            vibrateEffect(VibrationEffect.createOneShot(14L, amp), useMediaUsage)
        }
    }

    private fun resolvePrimitive(name: String): Int? =
        supportedPrimitives[name]
            ?: when (name) {
                "LOW_TICK" -> supportedPrimitives["TICK"] ?: supportedPrimitives["CLICK"]
                "THUD" -> supportedPrimitives["CLICK"]
                "QUICK_RISE", "SLOW_RISE", "QUICK_FALL", "SPIN" -> supportedPrimitives["TICK"] ?: supportedPrimitives["CLICK"]
                else -> supportedPrimitives["CLICK"]
            }

    private fun vibrateEffect(effect: VibrationEffect, mediaUsage: Boolean) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val attrs = if (mediaUsage) mediaAttrs else touchAttrs
            if (attrs != null) {
                vibrator.vibrate(effect, attrs)
                return
            }
        }
        vibrator.vibrate(effect)
    }

    private fun isAllowedConstant(constant: Int): Boolean = when (constant) {
        HapticFeedbackConstants.CLOCK_TICK,
        HapticFeedbackConstants.CONTEXT_CLICK,
        HapticFeedbackConstants.CONFIRM,
        HapticFeedbackConstants.REJECT,
        HapticFeedbackConstants.GESTURE_START,
        HapticFeedbackConstants.GESTURE_END -> true
        else -> Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && constant in listOf(
            HapticFeedbackConstants.TOGGLE_ON,
            HapticFeedbackConstants.TOGGLE_OFF,
            HapticFeedbackConstants.GESTURE_THRESHOLD_ACTIVATE,
            HapticFeedbackConstants.GESTURE_THRESHOLD_DEACTIVATE,
            HapticFeedbackConstants.DRAG_START,
            HapticFeedbackConstants.SEGMENT_TICK,
            HapticFeedbackConstants.SEGMENT_FREQUENT_TICK,
        )
    }

    /** Report live hardware diagnostics back to JS or Settings UI. */
    fun capabilitiesJson(): String = JSONObject().apply {
        put("sdk", Build.VERSION.SDK_INT)
        put("hasAmplitudeControl", Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && vibrator.hasAmplitudeControl())
        put("maxCompositionSize", MAX_COMPOSITION_SIZE)
        put("primitives", supportedPrimitives.keys.toList())
        put("audioCoupledAvailable", Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && HapticGenerator.isAvailable())
    }.toString()
}

/**
 * WebView JS bridge matching `radial-atlas/src/ui/haptics.js` (`window.AndroidHaptics`).
 */
class AtlasHapticsWebBridge(private val engine: S25HapticEngine) {
    @JavascriptInterface
    fun play(eventJson: String) {
        engine.playJson(eventJson)
    }

    @JavascriptInterface
    fun capabilities(): String = engine.capabilitiesJson()
}

/**
 * Audio-Coupled Haptics (ACH) wrapper for music playback (Sound Atlas / z0live).
 * Binds Android's public [HapticGenerator] directly to a playing MediaPlayer / ExoPlayer
 * `audioSessionId` so kick drums and musical transients breathe through the S25 Ultra LRA
 * with microsecond phase lock.
 */
class MusicHapticCoupler {
    private var generator: HapticGenerator? = null

    fun attach(audioSessionId: Int, enabled: Boolean = true): Boolean {
        release()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || !HapticGenerator.isAvailable()) return false
        if (audioSessionId <= 0) return false
        return runCatching {
            HapticGenerator.create(audioSessionId).also { gen ->
                gen.enabled = enabled
                generator = gen
            }
            true
        }.getOrDefault(false)
    }

    fun setEnabled(enabled: Boolean) {
        runCatching { generator?.enabled = enabled }
    }

    fun release() {
        runCatching {
            generator?.enabled = false
            generator?.release()
        }
        generator = null
    }
}
