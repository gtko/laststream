package com.laststream.app.player

import android.graphics.Bitmap
import android.graphics.RenderEffect
import android.graphics.Shader
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.util.Base64
import android.view.Gravity
import android.view.PixelCopy
import android.view.SurfaceView
import android.view.TextureView
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import com.getcapacitor.JSObject
import java.io.ByteArrayOutputStream

/** Réglage envoyé par la page (`setSensitive`). */
data class SensitiveConfig(val enabled: Boolean = false, val blur: Boolean = true, val fps: Int = 3, val reveal: Boolean = false)

/**
 * Floutage des scènes sensibles (LAST-1736) dans le lecteur natif : pendant la lecture, l'image affichée est copiée en
 * 224 × 224 (PixelCopy, réduite par la copie elle-même) `fps` fois par seconde et envoyée à la page (`sensitiveFrame`), qui
 * l'analyse sur l'appareil et répond (`sensitiveResult`). Le masque est posé ici, entre la vidéo et les contrôles : image
 * floutée (ou noire en mode « cacher ») et étiquette. Rien n'est gardé : seule la dernière image sert au flou.
 */
class SensitiveOverlay(
    private val host: PlayerActivity,
    private val kit: UiKit,
    root: FrameLayout,
    private val video: ViewGroup,
    private val playing: () -> Boolean,
) {
    private val layer = FrameLayout(host).apply { visibility = View.GONE; setBackgroundColor(0xFF000000.toInt()); isClickable = false }
    private val image = ImageView(host).apply { scaleType = ImageView.ScaleType.FIT_XY }
    private val tag = LinearLayout(host).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(kit.dp(16), kit.dp(10), kit.dp(12), kit.dp(10))
        background = kit.round(Tokens.GLASS, 999f)
    }
    private val label = kit.text("", 15f, Tokens.TEXT, 700)
    private val main = Handler(Looper.getMainLooper())
    private var thread: HandlerThread? = null
    private var config = SensitiveConfig()
    private var busySince = 0L
    private var hidden = false
    private var revealed = false
    private var last: Bitmap? = null

    init {
        layer.addView(image, FrameLayout.LayoutParams(-1, -1))
        tag.addView(label)
        layer.addView(tag, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER))
        // Entre la vidéo (index 0) et l'interface : les contrôles restent utilisables pendant le masquage.
        root.addView(layer, 1, FrameLayout.LayoutParams(-1, -1))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) image.setRenderEffect(RenderEffect.createBlurEffect(60f, 60f, Shader.TileMode.CLAMP))
    }

    fun configure(c: SensitiveConfig) {
        config = c
        main.removeCallbacks(tick)
        tag.removeAllViews()
        tag.addView(label)
        if (c.reveal) {
            tag.addView(kit.spacer(12, 0))
            tag.addView(kit.pill(null, "Afficher") { revealed = true; show(false, "") })
        }
        if (c.enabled) main.post(tick) else { show(false, ""); release() }
    }

    /** Décision de la page pour la dernière image envoyée. */
    fun onResult(isHidden: Boolean, text: String) {
        if (!config.enabled) return
        busySince = 0L
        if (!isHidden) revealed = false // scène finie : la suivante sera de nouveau masquée
        show(isHidden && !revealed, text)
    }

    fun destroy() {
        config = SensitiveConfig()
        main.removeCallbacks(tick)
        release()
    }

    private fun show(on: Boolean, text: String) {
        hidden = on
        if (on) {
            label.text = text.ifEmpty { "Scène masquée" }
            val bmp = last
            image.visibility = if (config.blur && bmp != null) View.VISIBLE else View.GONE
            if (bmp != null && config.blur) image.setImageBitmap(bmp)
            if (layer.visibility != View.VISIBLE) layer.visibility = View.VISIBLE
        } else if (layer.visibility != View.GONE) {
            layer.visibility = View.GONE
            image.setImageDrawable(null)
        }
    }

    private fun release() {
        thread?.quitSafely()
        thread = null
        image.setImageDrawable(null)
        last?.recycle()
        last = null
    }

    private val tick = object : Runnable {
        override fun run() {
            if (!config.enabled) return
            main.postDelayed(this, (1000L / config.fps.coerceIn(1, 6)))
            val now = System.currentTimeMillis()
            // Une image à la fois ; une réponse perdue (page occupée) n'arrête pas l'analyse plus de 2 s.
            if (!playing() || (busySince != 0L && now - busySince < 2000L)) return
            busySince = now
            capture { bmp ->
                if (bmp == null || !config.enabled) { bmp?.recycle(); busySince = 0L; return@capture }
                val out = ByteArrayOutputStream()
                bmp.compress(Bitmap.CompressFormat.JPEG, 80, out)
                // Image floutée du masque (avant Android 12, sans RenderEffect : réduite à 12 × 12 puis agrandie, ce qui la floute).
                val shown = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) bmp else Bitmap.createScaledBitmap(bmp, 12, 12, true).also { bmp.recycle() }
                val old = last
                last = shown
                if (hidden && config.blur) image.setImageBitmap(shown)
                if (old != null && old !== shown) old.recycle()
                PlayerHub.emit("sensitiveFrame", JSObject().put("jpeg", Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)))
            }
        }
    }

    private fun surfaceOf(v: View): View? {
        if (v is SurfaceView || v is TextureView) return if (v.width > 0 && v.height > 0) v else null
        if (v is ViewGroup) for (i in 0 until v.childCount) surfaceOf(v.getChildAt(i))?.let { return it }
        return null
    }

    /** Copie réduite à 224 × 224 (la copie fait la réduction : aucune image pleine taille en mémoire). */
    private fun capture(done: (Bitmap?) -> Unit) {
        when (val surface = surfaceOf(video)) {
            is TextureView -> done(surface.getBitmap(SIZE, SIZE))
            is SurfaceView -> {
                val bmp = try { Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888) } catch (_: Throwable) { null }
                if (bmp == null) { done(null); return }
                val t = thread ?: HandlerThread("sensitive-copy").apply { start() }.also { thread = it }
                try {
                    PixelCopy.request(surface, bmp, { result ->
                        main.post { if (result == PixelCopy.SUCCESS) done(bmp) else { bmp.recycle(); done(null) } }
                    }, Handler(t.looper))
                } catch (_: Throwable) {
                    bmp.recycle()
                    done(null)
                }
            }
            else -> done(null)
        }
    }

    private companion object { const val SIZE = 224 }
}
