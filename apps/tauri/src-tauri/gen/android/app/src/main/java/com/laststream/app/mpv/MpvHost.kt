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
import android.view.Gravity
import android.view.PixelCopy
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

object MpvHost {
    private const val TAG = "LaststreamMpv"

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
    private val surfaceLock = Any()
    @Volatile private var embedVo = false
    private var directAsked = false
    private var directBlocked = false
    private var subNeedsGpu = false
    private var tvDevice = false
    private var loadSeq = 0
    @Volatile private var margins = MpvProtocol.Margins()
    @Volatile private var videoSize = 0 to 0
    private val prewarmStarted = AtomicBoolean(false)
    @Volatile private var cachedCaPath: String? = null
    private const val OPAQUE_BG = 0xFF0B0B0C.toInt()
    private const val SURFACE_WAIT_MS = 500L
    private const val STOP_HIDE_DELAY_MS = 350L
    private val hideSurfaceTask = Runnable { hideSurface() }

    private val main = Handler(Looper.getMainLooper())
    private val calls = Handler(HandlerThread("mpv-calls").apply { start() }.looper)
    private val subs = Handler(HandlerThread("mpv-subs").apply { start() }.looper)
    private val out = Handler(HandlerThread("mpv-out").apply { start() }.looper)

    private val observed = HashSet<String>()
    private val lastEmit = HashMap<String, Long>()
    private val trailing = HashMap<String, Any?>()
    private var issued = 0L
    private var latest = 0L
    private var phase = 0
    @Volatile private var eofSeen = false
    @Volatile private var stopping = false
    @Volatile private var lastPos = 0.0
    @Volatile private var lastDur = 0.0
    @Volatile private var paused = true
    @Volatile private var fileOpen = false
    @Volatile private var pipActive = false
    @Volatile private var fullscreen = false
    private var audioFocusHeld = false

    fun available(context: Context): Boolean = ensureLib(context) != null

    fun attach(activity: AppCompatActivity, webView: WebView?) {
        this.activity = activity
        if (webView != null) this.webView = webView
    }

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
            calls.removeCallbacks(restoreBuffer)
            calls.postDelayed(restoreBuffer, RESTORE_BUFFER_MS)
        }
    }

    private const val RESTORE_BUFFER_MS = 20_000L
    private val wantedBuffer = HashMap<String, String>()
    private val restoreBuffer = object : Runnable {
        override fun run() {
            val m = lib ?: return
            if (!fileOpen) return
            val info = memoryInfo(appContext ?: return) ?: return
            if (!MpvProtocol.canRestoreBuffer(info.availMem, info.threshold, info.lowMemory)) {
                calls.postDelayed(this, RESTORE_BUFFER_MS)
                return
            }
            try {
                for ((name, value) in wantedBuffer) m.setPropertyString(name, value)
                Log.i(TAG, "tampon rétabli : $wantedBuffer")
            } catch (t: Throwable) {
                Log.w(TAG, "tampon non rétabli", t)
            }
        }
    }

    @Synchronized
    private fun ensureLib(context: Context): MPVLib? {
        lib?.let { return it }
        if (failed) return null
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

    @Volatile private var totalMem = 0L

    @Volatile private var appContext: Context? = null

    private fun memoryInfo(context: Context): ActivityManager.MemoryInfo? = try {
        ActivityManager.MemoryInfo().also { (context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getMemoryInfo(it) }
    } catch (_: Throwable) { null }

    private fun configure(m: MPVLib, context: Context) {
        appContext = context.applicationContext
        totalMem = memoryInfo(context)?.totalMem ?: 0L
        val tv = isTv(context)
        tvDevice = tv
        val opts = mutableListOf(
            "config" to "no", "terminal" to "no", "msg-level" to "all=warn",
            "vo" to "null", "gpu-context" to "android", "opengl-es" to "yes",
            "hwdec" to MpvProtocol.HWDEC, "hwdec-codecs" to "all",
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
        opts += MpvProtocol.NO_SCRIPT_OPTIONS
        if (tv) opts += MpvProtocol.TV_FAST_OPTIONS
        val ca = cachedCaPath ?: systemCaFile(context)?.also { cachedCaPath = it }
        if (ca != null) { opts += "tls-verify" to "yes"; opts += "tls-ca-file" to ca } else opts += "tls-verify" to "no"
        for ((k, v) in opts) {
            try { m.setOptionString(k, v) } catch (t: Throwable) { Log.w(TAG, "option $k=$v refusée", t) }
        }
    }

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
                is MpvProtocol.Call.Direct -> { directAsked = call.on; updateOutput(m) }
                is MpvProtocol.Call.Frame -> frame(m, context, call.id, call.maxWidth)
                else -> {}
            }
        } catch (t: Throwable) {
            Log.w(TAG, "appel en erreur", t)
        }
    }

    private fun observe(m: MPVLib, name: String, kind: MpvProtocol.Kind) {
        if (!observed.add(name)) {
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
            is String -> {
                val capped = MpvProtocol.capBuffer(name, value, totalMem)
                if (name == "demuxer-max-bytes" || name == "demuxer-max-back-bytes") wantedBuffer[name] = capped
                m.setPropertyString(name, capped)
            }
        }
        if (value is Double && name.startsWith("video-margin-ratio-")) {
            margins = margins.with(name, value)
            main.post { layoutSurface() }
        }
        if (name == "sid") updateOutput(m)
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
            loadSeq += 1
            if (call.opensFile) {
                directBlocked = false
                subNeedsGpu = false
                videoSize = 0 to 0
                embedVo = wantsDirect()
                prepareSurfaceBeforeLoad(m)
                applyVideoOutput(m)
            } else {
                stopping = true
                main.post { onStopped() }
            }
        }
        try {
            m.command(call.args.toTypedArray())
        } catch (t: Throwable) {
            val a = call.args
            if (a.size == 5 && a[3] == "-1") m.command(arrayOf(a[0], a[1], a[2], a[4])) else throw t
        }
    }

    private fun frame(m: MPVLib, context: Context, id: Long, maxWidth: Int) {
        val payload = JSONObject().put("id", id)
        val capW = MpvProtocol.frameMaxWidth(maxWidth, totalMem)
        if (embedVo) { copyFrame(payload, capW); return }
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

    private fun copyFrame(payload: JSONObject, maxWidth: Int) {
        val s = attachedSurface
        val (w, h) = MpvProtocol.scaledSize(videoSize.first, videoSize.second, maxWidth)
        if (s == null || !s.isValid || w <= 0 || h <= 0) { emit("mpv-frame", payload.put("error", "unavailable")); return }
        try {
            val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
            PixelCopy.request(s, bmp, { result ->
                if (result != PixelCopy.SUCCESS) emit("mpv-frame", payload.put("error", "unavailable"))
                else {
                    val bytes = ByteArrayOutputStream().also { bmp.compress(Bitmap.CompressFormat.JPEG, 85, it) }.toByteArray()
                    emit("mpv-frame", payload.put("width", w).put("height", h).put("jpeg", Base64.encodeToString(bytes, Base64.NO_WRAP)))
                }
                bmp.recycle()
            }, out)
        } catch (t: Throwable) {
            Log.w(TAG, "capture impossible", t)
            emit("mpv-frame", payload.put("error", "unavailable"))
        }
    }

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
        override fun eventProperty(property: String, value: String) {
            if (property == "video-params") calls.post { onVideoParams() }
            emitProp(property, value)
        }

        override fun event(eventId: Int) {
            when (eventId) {
                MPVLib.MpvEvent.MPV_EVENT_START_FILE -> { fileOpen = false; phase = 0; stopping = false; eofSeen = false; lastPos = 0.0; lastDur = 0.0 }
                MPVLib.MpvEvent.MPV_EVENT_FILE_LOADED -> { fileOpen = true; phase = 1; startStats(); calls.post { onFileLoaded() }; main.post { syncScreenOn() } }
                MPVLib.MpvEvent.MPV_EVENT_PLAYBACK_RESTART -> if (phase == 1) {
                    phase = 2
                    emit("mpv-event-video-ready", JSONObject().put("loadId", latest).put("ready", true))
                }
                MPVLib.MpvEvent.MPV_EVENT_IDLE -> { fileOpen = false; main.post { syncScreenOn() } }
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

    fun announce() {
        emit("player-capabilities", JSONObject().put("backends", org.json.JSONArray().put("mpv")).put("frame", true))
    }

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

    private fun attachPendingSurface(m: MPVLib): Unit = synchronized(surfaceLock) {
        val s = pendingSurface ?: return
        if (attachedSurface === s && surfaceReady) return
        try {
            m.attachSurface(s)
            attachedSurface = s
            m.setOptionString("force-window", "yes")
            surfaceReady = true
            currentVo = "null"
            applyVideoOutput(m)
        } catch (t: Throwable) { Log.w(TAG, "surface refusée", t) }
    }

    private var currentVo = ""

    private fun wantsDirect(): Boolean = tvDevice && directAsked && !directBlocked && !subNeedsGpu

    private fun applyVideoOutput(m: MPVLib) {
        synchronized(surfaceLock) {
            if (attachedSurface == null || !surfaceReady) return
            val vo = MpvProtocol.videoOutput(embedVo)
            if (vo != currentVo) {
                try {
                    m.setPropertyString("vo", vo)
                    currentVo = vo
                    Log.i(TAG, "sortie vidéo $vo")
                } catch (t: Throwable) {
                    Log.w(TAG, "sortie vidéo $vo refusée", t)
                    if (embedVo) {
                        embedVo = false
                        directBlocked = true
                        try { m.setPropertyString("vo", MpvProtocol.videoOutput(false)); currentVo = MpvProtocol.videoOutput(false) } catch (e: Throwable) { Log.w(TAG, "repli vo=gpu refusé", e) }
                    }
                }
            }
        }
        emit("mpv-video-output", JSONObject().put("direct", embedVo))
        main.post { layoutSurface() }
    }

    private fun updateOutput(m: MPVLib) {
        if (!tvDevice) return
        val codec = try { m.getPropertyString("current-tracks/sub/codec") } catch (_: Throwable) { null }
        subNeedsGpu = MpvProtocol.subtitleNeedsGpu(codec, videoSize.second)
        val want = wantsDirect()
        if (want == embedVo) return
        embedVo = want
        applyVideoOutput(m)
    }

    private fun videoTrack(m: MPVLib): Int? {
        val n = m.getPropertyInt("track-list/count") ?: return null
        return (0 until n).firstOrNull {
            m.getPropertyString("track-list/$it/type") == "video" && m.getPropertyBoolean("track-list/$it/albumart") != true
        }?.let { m.getPropertyInt("track-list/$it/id") }
    }

    private val directTries = longArrayOf(500L, 1000L, 2500L, 5000L)

    private fun onFileLoaded() {
        val m = lib ?: return
        onVideoParams()
        updateOutput(m)
        checkDirect(m, loadSeq, 0)
    }

    private fun checkDirect(m: MPVLib, seq: Int, attempt: Int) {
        calls.postDelayed({
            if (seq == loadSeq && fileOpen && embedVo) {
                val last = attempt == directTries.lastIndex
                when (directState(m, last && !paused)) {
                    MpvProtocol.DirectCheck.FALLBACK -> leaveDirect(m)
                    MpvProtocol.DirectCheck.WAIT -> if (!last) checkDirect(m, seq, attempt + 1)
                    MpvProtocol.DirectCheck.OK -> {}
                }
            }
        }, directTries[attempt])
    }

    private fun directState(m: MPVLib, lastTry: Boolean): MpvProtocol.DirectCheck = try {
        MpvProtocol.directCheck(m.getPropertyString("hwdec-current"), m.getPropertyString("vid") != "no", videoTrack(m) != null, lastTry)
    } catch (t: Throwable) {
        Log.w(TAG, "contrôle de la sortie directe", t)
        MpvProtocol.DirectCheck.WAIT
    }

    private fun leaveDirect(m: MPVLib) {
        Log.w(TAG, "sortie directe impossible pour ce fichier, repli sur vo=gpu")
        directBlocked = true
        embedVo = false
        applyVideoOutput(m)
        try {
            if (m.getPropertyString("vid") == "no") videoTrack(m)?.let { m.setPropertyInt("vid", it) }
        } catch (t: Throwable) { Log.w(TAG, "piste vidéo non rétablie", t) }
    }

    private fun onVideoParams() {
        val m = lib ?: return
        val w = m.getPropertyInt("video-params/dw") ?: 0
        val h = m.getPropertyInt("video-params/dh") ?: 0
        if (w <= 0 || h <= 0) return
        videoSize = w to h
        updateOutput(m)
        val fps = MpvProtocol.matchableFps(m.getPropertyDouble("container-fps") ?: 0.0)
        main.post { layoutSurface(); matchFrameRate(fps) }
    }

    private var matchedFps = 0f

    private fun matchFrameRate(fps: Float) {
        if (!tvDevice || Build.VERSION.SDK_INT < Build.VERSION_CODES.R || fps == matchedFps) return
        val s = surface?.holder?.surface?.takeIf { it.isValid } ?: return
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) s.setFrameRate(fps, Surface.FRAME_RATE_COMPATIBILITY_FIXED_SOURCE, Surface.CHANGE_FRAME_RATE_ALWAYS)
            else s.setFrameRate(fps, Surface.FRAME_RATE_COMPATIBILITY_FIXED_SOURCE)
            matchedFps = fps
        } catch (t: Throwable) { Log.w(TAG, "fréquence d'écran refusée", t) }
    }

    private fun layoutSurface() {
        val sv = surface ?: return
        val parent = sv.parent as? FrameLayout ?: return
        val lp = sv.layoutParams as? FrameLayout.LayoutParams ?: return
        val full = ViewGroup.LayoutParams.MATCH_PARENT
        val area = webView
        val box = if (embedVo && area != null) MpvProtocol.videoBox(area.width, area.height, videoSize.first, videoSize.second, margins) else null
        val next = if (box == null) MpvProtocol.Box(0, 0, full, full) else box
        if (lp.width == next.width && lp.height == next.height && lp.leftMargin == next.left && lp.topMargin == next.top) return
        if (box != null) parent.setBackgroundColor(Color.BLACK)
        lp.gravity = Gravity.TOP or Gravity.LEFT
        lp.width = next.width
        lp.height = next.height
        lp.leftMargin = next.left
        lp.topMargin = next.top
        sv.layoutParams = lp
    }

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
                matchedFps = 0f
                synchronized(surfaceLock) {
                    surfaceReady = false
                    pendingSurface = null
                    attachedSurface = null
                    currentVo = "null"
                    try {
                        m.setPropertyString("vo", "null")
                        m.setOptionString("force-window", "no")
                        m.detachSurface()
                    } catch (t: Throwable) { Log.w(TAG, "détachement de la surface", t) }
                }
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

    private fun hideSurface() {
        if (fileOpen) return
        matchFrameRate(0f)
        surface?.visibility = View.GONE
        webView?.setBackgroundColor(OPAQUE_BG)
    }

    private fun onStopped() {
        paused = true
        syncScreenOn()
        abandonAudioFocus()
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

    private fun syncScreenOn() {
        val w = activity?.window ?: return
        if (!paused && fileOpen) w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else w.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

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

    private fun pauseNow() {
        val m = lib ?: return
        calls.post { try { m.setPropertyBoolean("pause", true) } catch (_: Throwable) {} }
    }

    private fun setFullscreen(on: Boolean) {
        val a = activity ?: return
        fullscreen = on
        val c = WindowCompat.getInsetsController(a.window, a.window.decorView)
        if (on) {
            c.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            c.hide(WindowInsetsCompat.Type.systemBars())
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

    private const val STATS_EVERY_MS = 10_000L
    private val statsTick = object : Runnable {
        override fun run() {
            val m = lib ?: return
            if (!fileOpen) return
            try {
                fun p(n: String) = try { m.getPropertyString(n) } catch (_: Throwable) { null }
                if (embedVo && directState(m, false) == MpvProtocol.DirectCheck.FALLBACK) leaveDirect(m)
                Log.i(TAG, "stats vo=${p("current-vo")} hwdec=${p("hwdec-current")} codec=${p("video-codec")} size=${p("width")}x${p("height")} " +
                    "fps=${p("estimated-vf-fps")} drop=${p("frame-drop-count")} decdrop=${p("decoder-frame-drop-count")} " +
                    "cache=${p("demuxer-cache-time")}s buffering=${p("paused-for-cache")} speed=${p("cache-speed")}")
            } catch (_: Throwable) {}
            calls.postDelayed(this, STATS_EVERY_MS)
        }
    }

    private fun startStats() {
        calls.removeCallbacks(statsTick)
        calls.postDelayed(statsTick, STATS_EVERY_MS)
    }

    private fun canPip(a: AppCompatActivity): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && a.packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)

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

    fun onUserLeaveHint(): Boolean = fileOpen && !paused && enterPip()

    fun onPipChanged(inPip: Boolean) {
        pipActive = inPip
        emit("win-pip-changed", JSONObject().put("pip", inPip))
    }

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

    fun setDeviceVolume(level: Double): Double {
        val am = activity?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return -1.0
        val max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
        val idx = Math.round(level.coerceIn(0.0, 1.0) * max).toInt()
        try { am.setStreamVolume(AudioManager.STREAM_MUSIC, idx, 0) } catch (_: Exception) {}
        return am.getStreamVolume(AudioManager.STREAM_MUSIC).toDouble() / max
    }

    fun deviceVolume(): Double {
        val am = activity?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return -1.0
        val max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
        return am.getStreamVolume(AudioManager.STREAM_MUSIC).toDouble() / max
    }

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
