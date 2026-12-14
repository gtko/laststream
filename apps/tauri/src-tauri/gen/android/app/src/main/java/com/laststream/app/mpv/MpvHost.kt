package com.laststream.app.mpv

import android.app.ActivityManager
import android.app.PictureInPictureParams
import android.content.Context
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.util.Base64
import android.util.Log
import android.util.Rational
import android.view.Surface
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import dev.jdtech.mpv.MPVLib
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * mpv sous la page web (lecteur unifié, LAST-1755) : comme la coque PC, la vidéo est dessinée par mpv dans une surface placée
 * SOUS la WebView, rendue transparente pendant la lecture ; toute l'interface du lecteur est celle de la page. La page parle le
 * protocole de la coque PC (MpvProtocol) par le plugin `LaststreamMpv`.
 *
 * Fils : les appels de la page passent sur `calls` (dans l'ordre), les sous-titres externes sur `subs` (un `sub-add` réseau peut
 * durer), et toutes les émissions vers la page sur `out` (ordre garanti). La surface et la fenêtre se règlent sur le fil principal.
 */
object MpvHost {
    private const val TAG = "LaststreamMpv"

    /** Sortie vers la page : `signal(événement, charge)`. */
    fun interface Sink { fun signal(event: String, payload: Any?) }

    @Volatile var sink: Sink? = null

    private var lib: MPVLib? = null
    private var failed = false
    private var activity: AppCompatActivity? = null
    private var webView: WebView? = null
    private var surface: SurfaceView? = null
    @Volatile private var surfaceReady = false
    @Volatile private var pendingSurface: Surface? = null
    @Volatile private var attachedSurface: Surface? = null
    @Volatile private var surfaceLatch: CountDownLatch? = null
    @Volatile private var embedVo = false
    private val prewarmStarted = AtomicBoolean(false)
    @Volatile private var cachedCaPath: String? = null
    private const val OPAQUE_BG = 0xFF0C0B11.toInt()
    private const val SURFACE_WAIT_MS = 500L
    private const val STOP_HIDE_DELAY_MS = 350L
    private val hideSurfaceTask = Runnable { hideSurface() }

    private val main = Handler(Looper.getMainLooper())
    private val calls = Handler(HandlerThread("mpv-calls").apply { start() }.looper)
    private val subs = Handler(HandlerThread("mpv-subs").apply { start() }.looper)
    private val out = Handler(HandlerThread("mpv-out").apply { start() }.looper)

    // ---------- État de lecture ----------
    private val observed = HashSet<String>()
    private val lastEmit = HashMap<String, Long>()
    private val trailing = HashMap<String, Any?>()
    private var issued = 0L
    private var latest = 0L
    /** 0 : ouverture, 1 : fichier chargé, 2 : première image annoncée. */
    private var phase = 0
    /** Fin de fichier déduite de l'état (libmpv 1.0.0 ne donne pas la raison de `end-file`). */
    @Volatile private var eofSeen = false
    /** `stop` demandé par la page : la fin de fichier qui suit est un arrêt, pas une erreur (jusqu'au fichier suivant). */
    @Volatile private var stopping = false
    @Volatile private var lastPos = 0.0
    @Volatile private var lastDur = 0.0
    @Volatile private var paused = true
    @Volatile private var fileOpen = false
    @Volatile private var pipActive = false
    @Volatile private var fullscreen = false
    private var audioFocusHeld = false

    /** libmpv se charge-t-il sur cet appareil ? (bibliothèques de l'APK, architecture prise en charge). */
    fun available(context: Context): Boolean = ensureLib(context) != null

    /** La page et son activité : la surface se placera sous cette WebView. */
    fun attach(activity: AppCompatActivity, webView: WebView?) {
        this.activity = activity
        if (webView != null) this.webView = webView
    }

    /** Préchauffe les certificats CA et libmpv sur un fil IO en arrière-plan dès le lancement de l'app (évite le gel au 1er Play). */
    @JvmStatic
    fun prewarm(context: Context) {
        if (!prewarmStarted.compareAndSet(false, true)) return
        val appCtx = context.applicationContext
        Thread({
            try {
                cachedCaPath = systemCaFile(appCtx)
                ensureLib(appCtx)
            } catch (t: Throwable) {
                Log.w(TAG, "préchauffage libmpv ignoré", t)
            }
        }, "mpv-prewarm").apply { isDaemon = true; priority = Thread.NORM_PRIORITY - 1 }.start()
    }

    /** Active ou désactive la sortie `mediacodec_embed` (repli automatique sur `gpu` + `mediacodec` en cas de refus). */
    @JvmStatic
    fun setEmbedVo(enabled: Boolean) {
        embedVo = enabled
        val m = lib ?: return
        calls.post { if (surfaceReady) applyVideoOutput(m) }
    }

    /** Pression mémoire Android (LMK) : réduit immédiatement le tampon démuxeur mpv sur les appareils à petite mémoire. */
    @JvmStatic
    fun onTrimMemory(level: Int) {
        val m = lib ?: return
        val trimmed = MpvProtocol.trimBufferBytes(level, totalMem) ?: return
        calls.post {
            try {
                m.setPropertyString("demuxer-max-bytes", trimmed.first.toString())
                m.setPropertyString("demuxer-max-back-bytes", trimmed.second.toString())
                Log.i(TAG, "trimMemory level=$level → buffer=${trimmed.first / (1024 * 1024)}/${trimmed.second / (1024 * 1024)} MiB")
            } catch (t: Throwable) {
                Log.w(TAG, "réduction du tampon refusée", t)
            }
        }
    }

    @Synchronized
    private fun ensureLib(context: Context): MPVLib? {
        lib?.let { return it }
        if (failed) return null
        // libmpv demande Android 8 (API 26) ; en dessous, la page garde l'ancien lecteur natif (libVLC).
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) { failed = true; return null }
        return try {
            val m = MPVLib.create(context.applicationContext) ?: run { failed = true; return null }
            configure(m, context)
            m.init()
            m.setOptionString("force-window", "no")
            m.setOptionString("idle", "yes")
            m.addObserver(observer)
            lib = m
            m
        } catch (t: Throwable) {
            Log.e(TAG, "libmpv indisponible", t)
            failed = true
            null
        }
    }

    /** Mémoire de l'appareil (octets, 0 si inconnue) : plafonne le tampon de lecture demandé par la page. */
    @Volatile private var totalMem = 0L

    private fun readTotalMem(context: Context): Long = try {
        val info = ActivityManager.MemoryInfo()
        (context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getMemoryInfo(info)
        info.totalMem
    } catch (_: Throwable) { 0L }

    private fun configure(m: MPVLib, context: Context) {
        totalMem = readTotalMem(context)
        val tv = isTv(context)
        val opts = mutableListOf(
            "config" to "no", "terminal" to "no", "msg-level" to "all=warn",
            "vo" to MpvProtocol.videoOutput(embedVo), "gpu-context" to "android", "opengl-es" to "yes",
            "hwdec" to MpvProtocol.hwdecFor(embedVo), "hwdec-codecs" to "all",
            "ao" to "audiotrack,opensles", "audio-client-name" to "Laststream",
            "input-default-bindings" to "no", "input-vo-keyboard" to "no", "osc" to "no",
            "keep-open" to "no", "save-position-on-quit" to "no",
            "network-timeout" to "30", "rtsp-transport" to "lavf",
            "stream-lavf-o" to "reconnect=1,reconnect_streamed=1,reconnect_on_network_error=1,reconnect_on_http_error=%23%408,429,500,502,503,504,reconnect_delay_max=15",
            "cache" to "yes", "cache-secs" to "3600", "demuxer-readahead-secs" to "3600",
            "demuxer-max-bytes" to MpvProtocol.capBuffer("demuxer-max-bytes", "${64 * 1024 * 1024}", totalMem),
            "demuxer-max-back-bytes" to "${16 * 1024 * 1024}",
            "cache-pause-wait" to MpvProtocol.capBuffer("cache-pause-wait", "5", totalMem),
            "screenshot-format" to "jpg", "screenshot-jpeg-quality" to "85",
            "sub-visibility" to "yes", "sub-auto" to "no",
        )
        // Box Android TV (Mali-G31 MP2 / 4× Cortex-A55 / 2 Go) : rendu GPU minimal, sonde démuxeur rapide, pause tampon courte.
        if (tv) opts += MpvProtocol.TV_FAST_OPTIONS
        val ca = cachedCaPath ?: systemCaFile(context)?.also { cachedCaPath = it }
        if (ca != null) { opts += "tls-verify" to "yes"; opts += "tls-ca-file" to ca } else opts += "tls-verify" to "no"
        for ((k, v) in opts) {
            try { m.setOptionString(k, v) } catch (t: Throwable) { Log.w(TAG, "option $k=$v refusée", t) }
        }
    }

    /** Autorités de certification du système (PEM) réunies dans un fichier, pour les liens HTTPS lus par ffmpeg. */
    private fun systemCaFile(context: Context): String? = try {
        val dir = File("/system/etc/security/cacerts")
        val files = dir.listFiles()?.filter { it.isFile }.orEmpty()
        if (files.isEmpty()) null else {
            val f = File(context.cacheDir, "mpv-cacert.pem")
            if (!f.exists() || f.length() == 0L || f.lastModified() < dir.lastModified()) {
                val sb = StringBuilder()
                for (c in files) {
                    val text = c.readText()
                    val start = text.indexOf("-----BEGIN CERTIFICATE-----")
                    val end = text.indexOf("-----END CERTIFICATE-----")
                    if (start >= 0 && end > start) sb.append(text, start, end + 25).append('\n')
                }
                f.writeText(sb.toString())
            }
            f.absolutePath
        }
    } catch (t: Throwable) { Log.w(TAG, "certificats illisibles", t); null }

    // ---------- Appels de la page ----------

    /** Message brut `[méthode, paramètre]` de la page. */
    fun send(context: Context, raw: String) {
        val call = MpvProtocol.parse(raw)
        if (call == null) { Log.w(TAG, "appel refusé : ${raw.take(120)}"); return }
        when (call) {
            is MpvProtocol.Call.Fullscreen -> { main.post { setFullscreen(call.on) }; return }
            is MpvProtocol.Call.Pip -> { main.post { if (call.on) enterPip() }; return }
            MpvProtocol.Call.Ignored -> return
            else -> {}
        }
        calls.post { run(context, call) }
    }

    private fun run(context: Context, call: MpvProtocol.Call) {
        val m = ensureLib(context) ?: return
        try {
            when (call) {
                is MpvProtocol.Call.Observe -> observe(m, call.name, call.kind)
                is MpvProtocol.Call.Set -> set(m, call.name, call.value)
                is MpvProtocol.Call.Command -> command(m, call)
                is MpvProtocol.Call.Frame -> frame(m, context, call.id, call.maxWidth)
                else -> {}
            }
        } catch (t: Throwable) {
            Log.w(TAG, "appel en erreur", t)
        }
    }

    private fun observe(m: MPVLib, name: String, kind: MpvProtocol.Kind) {
        if (!observed.add(name)) {
            // Déjà suivi (nouvelle page, rechargement) : la valeur courante est renvoyée pour que la page parte d'un état juste.
            emitProp(name, read(m, name, kind), force = true)
            return
        }
        val fmt = when (kind) {
            MpvProtocol.Kind.FLAG -> MPVLib.MpvFormat.MPV_FORMAT_FLAG
            MpvProtocol.Kind.INT -> MPVLib.MpvFormat.MPV_FORMAT_INT64
            MpvProtocol.Kind.DOUBLE -> MPVLib.MpvFormat.MPV_FORMAT_DOUBLE
            MpvProtocol.Kind.TEXT -> MPVLib.MpvFormat.MPV_FORMAT_STRING
        }
        m.observeProperty(name, fmt)
    }

    private fun read(m: MPVLib, name: String, kind: MpvProtocol.Kind): Any? = try {
        when (kind) {
            MpvProtocol.Kind.FLAG -> m.getPropertyBoolean(name)
            MpvProtocol.Kind.INT -> m.getPropertyInt(name)?.toLong()
            MpvProtocol.Kind.DOUBLE -> m.getPropertyDouble(name)
            MpvProtocol.Kind.TEXT -> m.getPropertyString(name)
        }
    } catch (_: Throwable) { null }

    private fun set(m: MPVLib, name: String, value: Any) {
        when (value) {
            is Boolean -> m.setPropertyBoolean(name, value)
            is Double -> {
                val kind = MpvProtocol.PROPERTIES[name]
                if (kind == MpvProtocol.Kind.INT || (kind != MpvProtocol.Kind.DOUBLE && value == Math.floor(value))) m.setPropertyInt(name, value.toInt())
                else m.setPropertyDouble(name, value)
            }
            is String -> m.setPropertyString(name, MpvProtocol.capBuffer(name, value, totalMem))
        }
        if (name == "pause" && value is Boolean) onPauseChanged(value)
    }

    private fun command(m: MPVLib, call: MpvProtocol.Call.Command) {
        if (call.isSubtitle) {
            subs.post { try { m.command(call.args.toTypedArray()) } catch (t: Throwable) { Log.w(TAG, "sous-titre en erreur", t) } }
            return
        }
        if (call.changesMedia) {
            issued += 1
            latest = issued
            phase = 0
            emit("mpv-event-video-ready", JSONObject().put("loadId", issued).put("ready", false))
            if (call.opensFile) {
                prepareSurfaceBeforeLoad(m)
            } else {
                stopping = true
                main.post { onStopped() }
            }
        }
        try {
            m.command(call.args.toTypedArray())
        } catch (t: Throwable) {
            // libmpv antérieur à 0.38 : `loadfile <url> replace <options>`, sans l'index -1.
            val a = call.args
            if (a.size == 5 && a[3] == "-1") m.command(arrayOf(a[0], a[1], a[2], a[4])) else throw t
        }
    }

    /** Image affichée, sans sous-titres : capture JPEG de mpv, décodée à la bonne taille (inSampleSize) pour éviter les pics RAM. */
    private fun frame(m: MPVLib, context: Context, id: Long, maxWidth: Int) {
        val payload = JSONObject().put("id", id)
        val capW = MpvProtocol.frameMaxWidth(maxWidth, totalMem)
        try {
            val f = File(context.cacheDir, "mpv-frame.jpg")
            f.delete()
            m.command(arrayOf("screenshot-to-file", f.absolutePath, "video"))
            if (!f.exists()) { emit("mpv-frame", payload.put("error", "unavailable")); return }
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(f.absolutePath, bounds)
            val decodeOpts = BitmapFactory.Options().apply {
                inSampleSize = MpvProtocol.sampleSizeFor(bounds.outWidth, bounds.outHeight, capW)
                inPreferredConfig = if (totalMem in 1 until MpvProtocol.LOW_MEM_BYTES) Bitmap.Config.RGB_565 else Bitmap.Config.ARGB_8888
            }
            val bmp = BitmapFactory.decodeFile(f.absolutePath, decodeOpts)
            f.delete()
            if (bmp == null) { emit("mpv-frame", payload.put("error", "unavailable")); return }
            val (w, h) = MpvProtocol.scaledSize(bmp.width, bmp.height, capW)
            val scaled = if (w == bmp.width) bmp else Bitmap.createScaledBitmap(bmp, w, h, true)
            val bytes = ByteArrayOutputStream().also { scaled.compress(Bitmap.CompressFormat.JPEG, 85, it) }.toByteArray()
            if (scaled !== bmp) scaled.recycle()
            bmp.recycle()
            emit("mpv-frame", payload.put("width", w).put("height", h).put("jpeg", Base64.encodeToString(bytes, Base64.NO_WRAP)))
        } catch (t: Throwable) {
            Log.w(TAG, "capture impossible", t)
            emit("mpv-frame", payload.put("error", "unavailable"))
        }
    }

    // ---------- Évènements de mpv ----------

    private val observer = object : MPVLib.EventObserver {
        override fun eventProperty(property: String) = emitProp(property, null)
        override fun eventProperty(property: String, value: Long) = emitProp(property, value)
        override fun eventProperty(property: String, value: Double) {
            if (property == "time-pos") lastPos = value else if (property == "duration") lastDur = value
            emitProp(property, value)
        }
        override fun eventProperty(property: String, value: Boolean) {
            if (property == "pause") onPauseChanged(value)
            if (property == "eof-reached" && value) eofSeen = true
            emitProp(property, value)
        }
        override fun eventProperty(property: String, value: String) = emitProp(property, value)

        override fun event(eventId: Int) {
            when (eventId) {
                MPVLib.MpvEvent.MPV_EVENT_START_FILE -> { fileOpen = false; phase = 0; stopping = false; eofSeen = false; lastPos = 0.0; lastDur = 0.0 }
                MPVLib.MpvEvent.MPV_EVENT_FILE_LOADED -> { fileOpen = true; phase = 1; startStats(); main.post { syncScreenOn() } }
                MPVLib.MpvEvent.MPV_EVENT_PLAYBACK_RESTART -> if (phase == 1) {
                    phase = 2
                    emit("mpv-event-video-ready", JSONObject().put("loadId", latest).put("ready", true))
                }
                MPVLib.MpvEvent.MPV_EVENT_IDLE -> { fileOpen = false; main.post { syncScreenOn() } }
                // libmpv 1.0.0 ne transmet pas la raison de fin : déduite de l'état (voir MpvProtocol.endReasonOf).
                MPVLib.MpvEvent.MPV_EVENT_END_FILE -> {
                    emit("mpv-event-ended", MpvProtocol.ended(if (stopping) 2 else MpvProtocol.endReasonOf(fileOpen, eofSeen, lastPos, lastDur)))
                    eofSeen = false
                }
            }
        }
    }

    private fun emitProp(name: String, raw: Any?, force: Boolean = false) {
        if (name !in MpvProtocol.PROPERTIES) return
        val value = MpvProtocol.propValue(name, raw) ?: return
        val gap = MpvProtocol.throttleMs(name)
        if (gap > 0 && !force) {
            val now = System.currentTimeMillis()
            synchronized(trailing) {
                val last = lastEmit[name] ?: 0L
                if (now - last < gap) {
                    // Dernière valeur gardée et envoyée à la fin de l'intervalle : la page finit toujours sur la valeur juste.
                    val waiting = trailing.containsKey(name)
                    trailing[name] = value
                    if (!waiting) out.postDelayed({ flushTrailing(name) }, gap - (now - last))
                    return
                }
                lastEmit[name] = now
            }
        }
        emit("mpv-prop-change", JSONObject().put("name", name).put("data", value))
    }

    private fun flushTrailing(name: String) {
        val v: Any?
        synchronized(trailing) {
            if (!trailing.containsKey(name)) return
            v = trailing.remove(name)
            lastEmit[name] = System.currentTimeMillis()
        }
        sink?.signal("mpv-prop-change", JSONObject().put("name", name).put("data", v))
    }

    private fun emit(event: String, payload: Any?) {
        out.post { sink?.signal(event, payload) }
    }

    /** Capacités annoncées à la page : mpv seul, avec capture d'image. */
    fun announce() {
        emit("player-capabilities", JSONObject().put("backends", org.json.JSONArray().put("mpv")).put("frame", true))
    }

    // ---------- Surface sous la page ----------

    /** Attend brièvement que la SurfaceView soit prête et attachée avant `loadfile` (évite une réinit VO/EGL en plein chargement). */
    private fun prepareSurfaceBeforeLoad(m: MPVLib) {
        main.removeCallbacks(hideSurfaceTask)
        if (surfaceReady && pendingSurface != null) {
            main.post { ensureSurface() }
            attachPendingSurface(m)
            return
        }
        val latch = CountDownLatch(1)
        surfaceLatch = latch
        main.post { ensureSurface() }
        try { latch.await(SURFACE_WAIT_MS, TimeUnit.MILLISECONDS) } catch (_: InterruptedException) {}
        surfaceLatch = null
        attachPendingSurface(m)
    }

    private fun attachPendingSurface(m: MPVLib) {
        val s = pendingSurface ?: return
        if (attachedSurface === s && surfaceReady) return
        try {
            m.attachSurface(s)
            attachedSurface = s
            m.setOptionString("force-window", "yes")
            applyVideoOutput(m)
            surfaceReady = true
        } catch (t: Throwable) { Log.w(TAG, "surface refusée", t) }
    }

    /** Applique le VO/hwdec choisi (repli sûr sur `vo=gpu` + `mediacodec,mediacodec-copy` si `mediacodec_embed` échoue). */
    private fun applyVideoOutput(m: MPVLib) {
        val vo = MpvProtocol.videoOutput(embedVo)
        val hw = MpvProtocol.hwdecFor(embedVo)
        try {
            m.setPropertyString("hwdec", hw)
            m.setPropertyString("vo", vo)
        } catch (t: Throwable) {
            if (embedVo) {
                Log.w(TAG, "mediacodec_embed refusé, repli sur vo=gpu + hwdec=mediacodec", t)
                embedVo = false
                try {
                    m.setPropertyString("hwdec", MpvProtocol.hwdecFor(false))
                    m.setPropertyString("vo", MpvProtocol.videoOutput(false))
                } catch (e: Throwable) { Log.w(TAG, "repli vo=gpu refusé", e) }
            } else {
                Log.w(TAG, "sortie vidéo refusée", t)
            }
        }
    }

    /** Surface vidéo glissée sous la WebView, qui devient transparente (la page masque le reste pendant la lecture). */
    private fun ensureSurface() {
        main.removeCallbacks(hideSurfaceTask)
        val existing = surface
        if (existing != null) {
            if (existing.visibility != View.VISIBLE) existing.visibility = View.VISIBLE
            webView?.setBackgroundColor(Color.TRANSPARENT)
            if (existing.holder.surface?.isValid == true && pendingSurface != null) surfaceLatch?.countDown()
            return
        }
        val a = activity ?: return
        val wv = webView
        val sv = SurfaceView(a)
        sv.holder.addCallback(object : SurfaceHolder.Callback {
            override fun surfaceCreated(holder: SurfaceHolder) {
                pendingSurface = holder.surface
                surfaceLatch?.countDown()
                val m = lib ?: return
                calls.post { attachPendingSurface(m) }
            }
            override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
                val m = lib ?: return
                calls.post { try { m.setPropertyString("android-surface-size", "${width}x$height") } catch (_: Throwable) {} }
            }
            override fun surfaceDestroyed(holder: SurfaceHolder) {
                val m = lib ?: return
                surfaceReady = false
                pendingSurface = null
                attachedSurface = null
                // Synchrone : la surface ne doit plus servir quand cette méthode rend la main.
                try {
                    m.setPropertyString("vo", "null")
                    m.setOptionString("force-window", "no")
                    m.detachSurface()
                } catch (t: Throwable) { Log.w(TAG, "détachement de la surface", t) }
            }
        })
        val parent = wv?.parent as? ViewGroup
        if (wv != null && parent is FrameLayout) {
            parent.addView(sv, parent.indexOfChild(wv), FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        } else {
            val content = a.findViewById<ViewGroup>(android.R.id.content)
            content.addView(sv, 0, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        }
        wv?.setBackgroundColor(Color.TRANSPARENT)
        surface = sv
    }

    /** Masque la SurfaceView et rend la WebView opaque après un arrêt (supprime la surcouche transparente permanente en navigation). */
    private fun hideSurface() {
        if (fileOpen) return
        surface?.visibility = View.GONE
        webView?.setBackgroundColor(OPAQUE_BG)
    }

    private fun onStopped() {
        paused = true
        syncScreenOn()
        abandonAudioFocus()
        // Court délai : `stop` suivi aussitôt d'un `loadfile` (changement de source / épisode suivant) garde la surface chaude ;
        // un arrêt réel masque la SurfaceView et remet la WebView opaque.
        main.removeCallbacks(hideSurfaceTask)
        main.postDelayed(hideSurfaceTask, STOP_HIDE_DELAY_MS)
    }

    private fun onPauseChanged(p: Boolean) {
        paused = p
        main.post {
            syncScreenOn()
            if (!p) requestAudioFocus()
        }
    }

    /** Écran allumé pendant la lecture seulement. */
    private fun syncScreenOn() {
        val w = activity?.window ?: return
        if (!paused && fileOpen) w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else w.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    // ---------- Focus audio ----------

    private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
        if (change == AudioManager.AUDIOFOCUS_LOSS) audioFocusHeld = false
        if (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) pauseNow()
    }

    @Suppress("DEPRECATION")
    private fun requestAudioFocus() {
        if (audioFocusHeld) return
        val am = activity?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
        audioFocusHeld = am.requestAudioFocus(focusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
    }

    @Suppress("DEPRECATION")
    private fun abandonAudioFocus() {
        if (!audioFocusHeld) return
        (activity?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager)?.abandonAudioFocus(focusListener)
        audioFocusHeld = false
    }

    /** Pause posée par le système (appel, autre app, arrière-plan) : la page la voit par `pause`. */
    private fun pauseNow() {
        val m = lib ?: return
        calls.post { try { m.setPropertyBoolean("pause", true) } catch (_: Throwable) {} }
    }

    // ---------- Fenêtre : plein écran, image dans l'image, cycle de vie ----------

    private fun setFullscreen(on: Boolean) {
        val a = activity ?: return
        fullscreen = on
        val c = WindowCompat.getInsetsController(a.window, a.window.decorView)
        if (on) {
            c.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            c.hide(WindowInsetsCompat.Type.systemBars())
            // Téléphone : la vidéo plein écran se regarde en paysage (les deux sens) ; une TV l'est déjà.
            if (!isTv(a)) a.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        } else {
            a.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_FULL_USER
            if (a.resources.configuration.orientation != android.content.res.Configuration.ORIENTATION_LANDSCAPE) c.show(WindowInsetsCompat.Type.systemBars())
        }
        emit("win-visibility-changed", JSONObject().put("isFullscreen", on))
    }

    val isFullscreen: Boolean get() = fullscreen

    private fun isTv(c: Context): Boolean =
        c.packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK) ||
            (c.resources.configuration.uiMode and Configuration.UI_MODE_TYPE_MASK) == Configuration.UI_MODE_TYPE_TELEVISION

    // ---------- Mesures (recette sur appareil : `adb logcat -s LaststreamMpv`) ----------

    private const val STATS_EVERY_MS = 10_000L
    private val statsTick = object : Runnable {
        override fun run() {
            val m = lib ?: return
            if (!fileOpen) return
            try {
                fun p(n: String) = try { m.getPropertyString(n) } catch (_: Throwable) { null }
                Log.i(TAG, "stats hwdec=${p("hwdec-current")} codec=${p("video-codec")} size=${p("width")}x${p("height")} " +
                    "fps=${p("estimated-vf-fps")} drop=${p("frame-drop-count")} decdrop=${p("decoder-frame-drop-count")} " +
                    "cache=${p("demuxer-cache-time")}s buffering=${p("paused-for-cache")} speed=${p("cache-speed")}")
            } catch (_: Throwable) { /* mesure seulement */ }
            calls.postDelayed(this, STATS_EVERY_MS)
        }
    }

    /** Une ligne de mesures toutes les 10 s pendant la lecture (décodage matériel, images perdues, tampon). */
    private fun startStats() {
        calls.removeCallbacks(statsTick)
        calls.postDelayed(statsTick, STATS_EVERY_MS)
    }

    private fun canPip(a: AppCompatActivity): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && a.packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)

    /** Image dans l'image du système, au format de la vidéo. */
    fun enterPip(): Boolean {
        val a = activity ?: return false
        if (!canPip(a) || !fileOpen || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
        return try {
            val m = lib
            val w = m?.getPropertyInt("video-params/dw") ?: 16
            val h = m?.getPropertyInt("video-params/dh") ?: 9
            val r = Rational(w.coerceAtLeast(1), h.coerceAtLeast(1))
            val ratio = if (r.toFloat() > 2.39f) Rational(239, 100) else if (r.toFloat() < 0.42f) Rational(42, 100) else r
            a.enterPictureInPictureMode(PictureInPictureParams.Builder().setAspectRatio(ratio).build())
        } catch (t: Throwable) { Log.w(TAG, "image dans l'image refusée", t); false }
    }

    /** L'utilisateur quitte l'app (bouton Accueil) : la lecture en cours continue en image dans l'image. Vrai si c'est le cas. */
    fun onUserLeaveHint(): Boolean = fileOpen && !paused && enterPip()

    fun onPipChanged(inPip: Boolean) {
        pipActive = inPip
        emit("win-pip-changed", JSONObject().put("pip", inPip))
    }

    /** Activité arrêtée hors image dans l'image : la lecture se met en pause (comme l'ancien lecteur). */
    fun onHostStopped() {
        if (!pipActive && fileOpen) pauseNow()
    }

    fun onHostDestroyed(a: AppCompatActivity) {
        if (activity !== a) return
        main.removeCallbacks(hideSurfaceTask)
        val m = lib
        if (m != null) calls.post { try { m.command(arrayOf("stop")) } catch (_: Throwable) {} }
        abandonAudioFocus()
        surface = null
        pendingSurface = null
        attachedSurface = null
        surfaceReady = false
        webView = null
        activity = null
    }

    /** Volume du système (geste vertical du lecteur) : `level` 0..1 ; renvoie le niveau appliqué. */
    fun setDeviceVolume(level: Double): Double {
        val am = activity?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return -1.0
        val max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
        val idx = Math.round(level.coerceIn(0.0, 1.0) * max).toInt()
        try { am.setStreamVolume(AudioManager.STREAM_MUSIC, idx, 0) } catch (_: Exception) { /* « Ne pas déranger » */ }
        return am.getStreamVolume(AudioManager.STREAM_MUSIC).toDouble() / max
    }

    fun deviceVolume(): Double {
        val am = activity?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return -1.0
        val max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
        return am.getStreamVolume(AudioManager.STREAM_MUSIC).toDouble() / max
    }

    /** Luminosité de la fenêtre (geste vertical) : `level` 0..1, ou négatif pour revenir au réglage du système. */
    fun setBrightness(level: Double) {
        val a = activity ?: return
        val lp = a.window.attributes
        lp.screenBrightness = if (level < 0) WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE else level.coerceIn(0.02, 1.0).toFloat()
        a.window.attributes = lp
    }

    fun brightness(): Double {
        val a = activity ?: return -1.0
        val b = a.window.attributes.screenBrightness
        if (b >= 0) return b.toDouble()
        return try { android.provider.Settings.System.getInt(a.contentResolver, android.provider.Settings.System.SCREEN_BRIGHTNESS) / 255.0 } catch (_: Exception) { 0.5 }
    }
}
