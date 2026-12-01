package com.laststream.app.player

import android.graphics.Bitmap
import android.os.Handler
import android.os.HandlerThread
import android.text.TextUtils
import android.util.Base64
import android.view.Gravity
import android.view.PixelCopy
import android.view.SurfaceView
import android.view.TextureView
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import com.getcapacitor.JSObject
import com.laststream.app.R
import java.io.ByteArrayOutputStream

/**
 * « Qui est à l'écran ? » (LAST-1692) dans le lecteur natif : copie de l'image en pause (PixelCopy), envoyée à la page qui fait la
 * reconnaissance sur l'appareil (évènement `whoFrame`), puis cadres et étiquettes posés sur la vidéo à la réponse (`whoResult`).
 * L'image n'est ni gardée ni envoyée ailleurs : le bitmap est libéré dès qu'il est encodé.
 *
 * `openWeb(event, data)` : réduit le lecteur en vignette puis transmet l'évènement à la page (filmographie, casting).
 */
class WhoOverlay(
    private val host: PlayerActivity,
    private val kit: UiKit,
    private val parent: FrameLayout,
    private val video: ViewGroup,
    private val openWeb: (String, JSObject) -> Boolean,
) {
    private val layer = FrameLayout(host).apply { visibility = View.GONE }
    private val faces = FrameLayout(host)
    private val bar = LinearLayout(host).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(kit.dp(16), kit.dp(14), kit.dp(16), kit.dp(14))
        background = kit.round(Tokens.SHEET, 16f, Tokens.BORDER, 1)
        isClickable = true // les touchers sur le bandeau n'atteignent pas la vidéo
    }
    private var requestId = 0
    private var shown: WhoResult? = null

    val isOpen: Boolean get() = layer.visibility == View.VISIBLE

    init {
        layer.addView(faces, FrameLayout.LayoutParams(-1, -1))
        layer.addView(bar, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER_HORIZONTAL or Gravity.BOTTOM).apply { bottomMargin = kit.dp(120) })
        parent.addView(layer, FrameLayout.LayoutParams(-1, -1))
        // Rotation ou changement de taille : les cadres suivent la surface vidéo.
        video.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> shown?.let { if (isOpen) placeFaces(it) } }
    }

    /** Ouvre le calque et demande la reconnaissance de l'image affichée. */
    fun start() {
        val id = ++requestId
        shown = null
        faces.removeAllViews()
        layer.visibility = View.VISIBLE
        layer.bringToFront()
        setBar("Je regarde qui est à l’écran…", busy = true)
        capture { bmp ->
            if (id != requestId || !isOpen) { bmp?.recycle(); return@capture }
            if (bmp == null) { setBar("Pas d’image à analyser pour l’instant.", castButton = true); return@capture }
            val (w, h) = WhoLogic.scaledSize(bmp.width, bmp.height)
            val small = if (w == bmp.width) bmp else Bitmap.createScaledBitmap(bmp, w, h, true).also { bmp.recycle() }
            val out = ByteArrayOutputStream()
            small.compress(Bitmap.CompressFormat.JPEG, 88, out)
            small.recycle()
            PlayerHub.emit(
                "whoFrame",
                JSObject().put("id", id).put("width", w).put("height", h).put("jpeg", Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)),
            )
        }
    }

    /** Réponse de la page ; une réponse à une demande remplacée ou fermée est ignorée. */
    fun onResult(r: WhoResult) {
        if (r.id != requestId || !isOpen) return
        shown = r
        placeFaces(r)
        setBar(r.message.ifEmpty { "Je ne reconnais personne du casting avec certitude." }, castButton = true, note = r.faces.isNotEmpty())
    }

    fun close() {
        requestId++
        shown = null
        faces.removeAllViews()
        layer.visibility = View.GONE
    }

    // ---------- Image ----------

    /** Surface de libVLC : SurfaceView par défaut, TextureView si le lecteur l'a demandée. */
    private fun surfaceOf(v: View): View? {
        if (v is SurfaceView || v is TextureView) return if (v.width > 0 && v.height > 0) v else null
        if (v is ViewGroup) for (i in 0 until v.childCount) surfaceOf(v.getChildAt(i))?.let { return it }
        return null
    }

    private fun capture(done: (Bitmap?) -> Unit) {
        val surface = surfaceOf(video)
        when (surface) {
            is TextureView -> done(surface.bitmap)
            is SurfaceView -> {
                val bmp = try { Bitmap.createBitmap(surface.width, surface.height, Bitmap.Config.ARGB_8888) } catch (_: Throwable) { null }
                if (bmp == null) { done(null); return }
                val thread = HandlerThread("who-copy").apply { start() }
                try {
                    PixelCopy.request(surface, bmp, { result ->
                        thread.quitSafely()
                        host.runOnUiThread { if (result == PixelCopy.SUCCESS) done(bmp) else { bmp.recycle(); done(null) } }
                    }, Handler(thread.looper))
                } catch (_: Throwable) {
                    thread.quitSafely()
                    bmp.recycle()
                    done(null)
                }
            }
            else -> done(null)
        }
    }

    // ---------- Affichage ----------

    private fun setBar(message: String, busy: Boolean = false, castButton: Boolean = false, note: Boolean = false) {
        bar.removeAllViews()
        val head = LinearLayout(host).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        if (busy) head.addView(RingView(host, 2.5f, 0x40FFFFFF, Tokens.TEXT), LinearLayout.LayoutParams(kit.dp(18), kit.dp(18)).apply { marginEnd = kit.dp(10) })
        head.addView(kit.text(message, 15f, Tokens.TEXT, 700).apply { maxWidth = kit.dp(420) })
        bar.addView(head)
        val actions = LinearLayout(host).apply { orientation = LinearLayout.HORIZONTAL }
        if (castButton) {
            actions.addView(kit.pill(null, "Voir tout le casting", accent = true) { if (openWeb("whoCast", JSObject())) close() else host.toast("Indisponible ici") })
            actions.addView(kit.spacer(8, 0))
        }
        actions.addView(kit.pill(R.drawable.ic_close, "Fermer") { close() })
        bar.addView(actions, LinearLayout.LayoutParams(-2, -2).apply { topMargin = kit.dp(10) })
        if (note) {
            bar.addView(
                kit.text("Analyse faite sur ton appareil : l’image n’est ni envoyée ni gardée.", 12f, Tokens.DIM, 500).apply { maxWidth = kit.dp(420) },
                LinearLayout.LayoutParams(-2, -2).apply { topMargin = kit.dp(8) },
            )
        }
    }

    private fun placeFaces(r: WhoResult) {
        faces.removeAllViews()
        val surface = surfaceOf(video) ?: return
        // Position de la surface vidéo dans le calque (les deux couvrent l'écran, mais la surface garde les proportions du film).
        val s = IntArray(2)
        val l = IntArray(2)
        surface.getLocationInWindow(s)
        layer.getLocationInWindow(l)
        for (f in r.faces) {
            val (x, y, w, h) = WhoLogic.boxOnView(f, s[0] - l[0], s[1] - l[1], surface.width, surface.height).toList()
            val box = View(host).apply {
                background = if (f.named) kit.round(0x00000000, 14f, Tokens.TEXT, 2) else kit.round(0x00000000, 14f, 0x8CFFFFFF.toInt(), 1)
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            }
            faces.addView(box, FrameLayout.LayoutParams(w, h).apply { leftMargin = x; topMargin = y })
            if (!f.named) continue
            val tag = LinearLayout(host).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER_HORIZONTAL
                setPadding(kit.dp(12), kit.dp(8), kit.dp(12), kit.dp(8))
                background = kit.focusBackground(12f, 0xDB0C0C10.toInt())
                isClickable = true
                isFocusable = true
                contentDescription = f.name + ", voir sa filmographie"
                setOnClickListener {
                    if (openWeb("whoPerson", JSObject().put("id", f.personId))) close() else host.toast("Indisponible ici")
                }
            }
            tag.addView(kit.text(f.name, 15f, Tokens.TEXT, 800, sora = true).apply { maxLines = 1; ellipsize = TextUtils.TruncateAt.END })
            if (f.role.isNotEmpty()) tag.addView(kit.text(f.role, 12f, Tokens.SECONDARY, 500).apply { gravity = Gravity.CENTER; maxLines = 2 })
            tag.addView(kit.text("Filmographie", 12f, Tokens.ACCENT, 700), LinearLayout.LayoutParams(-2, -2).apply { topMargin = kit.dp(2) })
            val tagW = kit.dp(170)
            val above = WhoLogic.labelAbove(f)
            faces.addView(tag, FrameLayout.LayoutParams(tagW, -2).apply {
                leftMargin = (x + w / 2 - tagW / 2).coerceIn(0, maxOf(0, faces.width - tagW))
                if (above) { gravity = Gravity.TOP or Gravity.START; topMargin = maxOf(0, y - kit.dp(80)) } else topMargin = y + h + kit.dp(8)
            })
        }
    }
}
