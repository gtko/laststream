package app.laststream.player

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import android.util.Log
import android.view.Surface
import app.laststream.player.mpv.MpvConfig
import app.laststream.player.mpv.TrackPicker
import dev.jdtech.mpv.MPVLib
import dev.jdtech.mpv.MPVLib.MpvEvent
import dev.jdtech.mpv.MPVLib.MpvFormat
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Lecteur libmpv d'Android.
 *
 * Fils, jamais le fil principal pour parler à mpv (sauf le détachement synchrone de la surface, exigé par Android) :
 * - `mpv-cmd` : prise de l'instance, chargement, réglages, lecture des pistes, mesures (dans l'ordre des appels) ;
 * - `mpv-subs` : `sub-add` (un sous-titre réseau peut prendre plusieurs secondes) ;
 * - fil d'événements natif de libmpv : les observateurs ne font que noter des valeurs et publier l'état.
 *
 * L'état publié est reconstruit au plus 4 fois par seconde pour la position et le tampon (une valeur par image sinon) ;
 * les autres changements (pause, pistes, première image…) sont publiés tout de suite. Aucune allocation par image.
 */
internal class MpvEngine : PlayerEngine {
    private val _state = MutableStateFlow(PlayerState())
    override val state: StateFlow<PlayerState> = _state.asStateFlow()
    private val _events = MutableSharedFlow<PlayerEvent>(extraBufferCapacity = 16, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    override val events: SharedFlow<PlayerEvent> = _events.asSharedFlow()

    private val ctx: Context = PlayerAndroid.context()
    private val cmdThread = HandlerThread("mpv-cmd").apply { start() }
    private val cmd = Handler(cmdThread.looper)
    private val subsThread = HandlerThread("mpv-subs").apply { start() }
    private val subs = Handler(subsThread.looper)

    @Volatile private var lib: MPVLib? = null
    @Volatile private var released = false
    private var lowEndApplied = PlayerAndroid.device.lowEnd

    // ---------- Valeurs observées (écrites par le fil d'événements de mpv) ----------
    @Volatile private var pos = 0.0
    @Volatile private var dur = 0.0
    @Volatile private var pauseProp = false
    @Volatile private var idle = true
    @Volatile private var loading = false
    @Volatile private var pausedForCache = false
    @Volatile private var seeking = false
    @Volatile private var cacheAhead = 0.0
    @Volatile private var volume = 100
    @Volatile private var muted = false
    @Volatile private var speed = 1.0
    @Volatile private var tracks: List<Track> = emptyList()
    @Volatile private var started = false
    @Volatile private var videoW = 0
    @Volatile private var videoH = 0
    /** 0 : ouverture, 1 : fichier chargé, 2 : première image. */
    @Volatile private var phase = 0

    // ---------- Choix des pistes ----------
    @Volatile private var options = LoadOptions()
    @Volatile private var userPickedAudio = false
    @Volatile private var userPickedSub = false

    // ---------- Surface ----------
    private val surfaceLock = Any()
    @Volatile private var pendingSurface: Surface? = null
    private var attachedSurface: Surface? = null
    @Volatile private var surfaceLatch: CountDownLatch? = null

    // ---------- Contrat ----------

    override val capabilities: PlayerCapabilities get() = PlayerAndroid.capabilities

    override fun load(url: String, options: LoadOptions) {
        if (released) return
        if (!MpvConfig.isMediaUrl(url)) { _events.tryEmit(PlayerEvent.Error("Adresse de média refusée")); return }
        this.options = options
        cmd.post { doLoad(url, options) }
    }

    private fun doLoad(url: String, o: LoadOptions) {
        val m = lib ?: run { _events.tryEmit(PlayerEvent.Error("Lecteur vidéo indisponible sur cet appareil")); return }
        userPickedAudio = false
        userPickedSub = false
        phase = 0
        started = false
        loading = true
        idle = false
        pos = o.startSec.coerceAtLeast(0.0)
        dur = 0.0
        cacheAhead = 0.0
        videoW = 0
        videoH = 0
        tracks = emptyList()
        publishNow()
        try {
            val h = MpvConfig.headers(o.headers)
            m.setPropertyString("user-agent", h.userAgent ?: PlayerAndroid.defaultUserAgent.orEmpty())
            m.setPropertyString("referrer", h.referrer.orEmpty())
            m.command(arrayOf("change-list", "http-header-fields", "clr", ""))
            // `append` : une valeur à la fois, les virgules d'un en-tête ne sont pas prises pour des séparateurs.
            for (f in h.fields) m.command(arrayOf("change-list", "http-header-fields", "append", f))
            if (o.lowEnd && !lowEndApplied) {
                for ((k, v) in MpvConfig.LOW_END_OPTIONS) quietly { m.setPropertyString(k, v) }
                lowEndApplied = true
            }
            // Pistes choisies par TrackPicker au chargement ; l'audio de mpv sert d'ici là.
            m.setPropertyString("aid", "auto")
            m.setPropertyString("sid", "no")
            m.setPropertyBoolean("pause", false)
            // Tampon par défaut (plafonné selon la mémoire) : une réduction pour pression mémoire ne dure qu'un fichier.
            val (fwd, back) = MpvConfig.bufferBytes(PlayerAndroid.device.totalMemBytes)
            m.setPropertyString("demuxer-max-bytes", fwd)
            m.setPropertyString("demuxer-max-back-bytes", back)
        } catch (t: Throwable) { Log.w(TAG, "réglages du chargement", t) }
        pauseProp = false
        requestAudioFocus()
        prepareSurfaceBeforeLoad(m)
        val args = MpvConfig.loadfileArgs(url, o.startSec)
        try {
            m.command(args)
        } catch (t: Throwable) {
            // libmpv antérieur à 0.38 : `loadfile <url> replace <options>`, sans l'index -1.
            try {
                if (args.size == 5) m.command(arrayOf(args[0], args[1], args[2], args[4])) else throw t
            } catch (e: Throwable) {
                loading = false
                idle = true
                publishNow()
                _events.tryEmit(PlayerEvent.Error("Chargement impossible"))
            }
        }
    }

    override fun setPaused(paused: Boolean) {
        pauseProp = paused
        if (!paused && !idle) requestAudioFocus()
        publishNow()
        post { it.setPropertyBoolean("pause", paused) }
    }

    override fun seek(sec: Double) {
        if (!sec.isFinite()) return
        val target = sec.coerceAtLeast(0.0)
        pos = target
        publishNow()
        post { it.command(arrayOf("seek", target.toString(), "absolute")) }
    }

    /** Saut relatif par mpv (images clés : rapide sur la box), sans dépendre de la position publiée. */
    override fun seekRelative(deltaSec: Double) {
        if (!deltaSec.isFinite()) return
        pos = (pos + deltaSec).coerceAtLeast(0.0)
        publishNow()
        post { it.command(arrayOf("seek", deltaSec.toString(), "relative")) }
    }

    override fun setVolume(volume: Int) {
        val v = volume.coerceIn(0, 130)
        this.volume = v
        publishNow()
        post { it.setPropertyDouble("volume", v.toDouble()) }
    }

    override fun setMuted(muted: Boolean) {
        this.muted = muted
        publishNow()
        post { it.setPropertyBoolean("mute", muted) }
    }

    override fun setSpeed(speed: Double) {
        if (!speed.isFinite()) return
        val s = speed.coerceIn(0.25, 4.0)
        this.speed = s
        publishNow()
        post { it.setPropertyDouble("speed", s) }
    }

    override fun selectTrack(kind: TrackKind, id: Int?) {
        when (kind) {
            TrackKind.Audio -> userPickedAudio = true
            TrackKind.Subtitle -> userPickedSub = true
            TrackKind.Video -> {}
        }
        post { it.setPropertyString(propOf(kind), id?.toString() ?: "no") }
    }

    override fun addExternalSubtitle(url: String, title: String?, language: String?) {
        if (released || !MpvConfig.isMediaUrl(url)) return
        val m = lib
        subs.post {
            val l = m ?: lib ?: return@post
            try {
                // `auto` : ajoutée sans être activée ; TrackPicker décide ensuite (sauf choix de l'utilisateur).
                l.command(arrayOf("sub-add", url, "auto", title.orEmpty(), language.orEmpty()))
                cmd.post { if (!userPickedSub) autoSelect(l, audio = false) }
            } catch (t: Throwable) { Log.w(TAG, "sous-titre externe refusé", t) }
        }
    }

    override fun stop() {
        loading = false
        idle = true
        publishNow()
        abandonAudioFocus()
        post { it.command(arrayOf("stop")) }
    }

    override fun release() {
        if (released) return
        released = true
        PlayerAndroid.engines -= this
        abandonAudioFocus()
        cmd.removeCallbacksAndMessages(null)
        subs.removeCallbacksAndMessages(null)
        cmd.post {
            val m = lib
            lib = null
            if (m != null) {
                m.removeObserver(observer)
                quietly {
                    m.command(arrayOf("stop"))
                    // Réglages propres à ce lecteur remis à zéro avant de passer l'instance au suivant.
                    m.setPropertyBoolean("pause", false)
                    m.setPropertyDouble("volume", 100.0)
                    m.setPropertyBoolean("mute", false)
                    m.setPropertyDouble("speed", 1.0)
                }
                synchronized(surfaceLock) { detachLocked(m) }
                PlayerAndroid.giveBack(m)
            }
            subsThread.quitSafely()
            cmdThread.quitSafely()
        }
    }

    override suspend fun captureFrame(maxWidth: Int): VideoFrame? = withContext(Dispatchers.IO) {
        val m = lib ?: return@withContext null
        if (idle || !started) return@withContext null
        val capW = MpvConfig.frameMaxWidth(maxWidth, PlayerAndroid.device.totalMemBytes)
        val f = File(ctx.cacheDir, "mpv-frame-${System.identityHashCode(this@MpvEngine)}.jpg")
        try {
            f.delete()
            // `video` : l'image seule, sans sous-titres.
            m.command(arrayOf("screenshot-to-file", f.absolutePath, "video"))
            if (!f.exists()) return@withContext null
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(f.absolutePath, bounds)
            val opts = BitmapFactory.Options().apply {
                inSampleSize = MpvConfig.sampleSizeFor(bounds.outWidth, bounds.outHeight, capW)
                inPreferredConfig = if (PlayerAndroid.device.lowMemory) Bitmap.Config.RGB_565 else Bitmap.Config.ARGB_8888
            }
            val bmp = BitmapFactory.decodeFile(f.absolutePath, opts) ?: return@withContext null
            val (w, h) = MpvConfig.scaledSize(bmp.width, bmp.height, capW)
            val scaled = if (w == bmp.width) bmp else Bitmap.createScaledBitmap(bmp, w, h, true)
            val bytes = ByteArrayOutputStream().also { scaled.compress(Bitmap.CompressFormat.JPEG, 85, it) }.toByteArray()
            if (scaled !== bmp) scaled.recycle()
            bmp.recycle()
            VideoFrame(w, h, bytes)
        } catch (t: Throwable) {
            Log.w(TAG, "capture impossible", t)
            null
        } finally {
            f.delete()
        }
    }

    // ---------- Pression mémoire ----------

    fun trimBuffer(forward: Long, back: Long) = post {
        it.setPropertyString("demuxer-max-bytes", forward.toString())
        it.setPropertyString("demuxer-max-back-bytes", back.toString())
        Log.i(TAG, "tampon réduit : ${forward / (1024 * 1024)} / ${back / (1024 * 1024)} Mio")
    }

    // ---------- Surface (appelé par VideoSurface sur le fil principal) ----------

    fun onSurfaceCreated(surface: Surface) {
        pendingSurface = surface
        surfaceLatch?.countDown()
        cmd.post { lib?.let { attachPending(it) } }
    }

    fun onSurfaceChanged(width: Int, height: Int) {
        post { it.setPropertyString("android-surface-size", "${width}x$height") }
    }

    /** Synchrone : Android exige que la surface ne serve plus quand `surfaceDestroyed` rend la main. */
    fun onSurfaceDestroyed() {
        pendingSurface = null
        val m = lib ?: return
        synchronized(surfaceLock) { detachLocked(m) }
    }

    private fun detachLocked(m: MPVLib) {
        if (attachedSurface == null) return
        attachedSurface = null
        try {
            m.setPropertyString("vo", "null")
            m.setOptionString("force-window", "no")
            m.detachSurface()
        } catch (t: Throwable) { Log.w(TAG, "détachement de la surface", t) }
    }

    private fun attachPending(m: MPVLib) {
        synchronized(surfaceLock) {
            val s = pendingSurface ?: return
            if (attachedSurface === s || !s.isValid) return
            try {
                m.attachSurface(s)
                attachedSurface = s
                m.setOptionString("force-window", "yes")
                m.setPropertyString("vo", MpvConfig.VIDEO_OUTPUT)
            } catch (t: Throwable) { Log.w(TAG, "surface refusée", t) }
        }
    }

    /** Attend brièvement la surface avant `loadfile` (sinon la sortie vidéo se réinitialise en plein chargement). */
    private fun prepareSurfaceBeforeLoad(m: MPVLib) {
        if (pendingSurface == null) {
            val latch = CountDownLatch(1)
            surfaceLatch = latch
            if (pendingSurface == null) quietly { latch.await(SURFACE_WAIT_MS, TimeUnit.MILLISECONDS) }
            surfaceLatch = null
        }
        attachPending(m)
    }

    // ---------- Événements de mpv ----------

    private val observer = object : MPVLib.EventObserver {
        /** Changement sans valeur : `track-list` (suivie sans format) ou propriété devenue indisponible (entre deux fichiers). */
        override fun eventProperty(property: String) {
            when (property) {
                "track-list" -> scheduleTrackRead()
                "video-params/dw" -> { videoW = 0; publishNow() }
                "video-params/dh" -> { videoH = 0; publishNow() }
                "duration" -> { dur = 0.0; publishNow() }
                "demuxer-cache-duration" -> { cacheAhead = 0.0; publishThrottled() }
            }
        }

        override fun eventProperty(property: String, value: Long) {
            when (property) {
                "video-params/dw" -> { videoW = value.toInt(); publishNow() }
                "video-params/dh" -> { videoH = value.toInt(); publishNow() }
            }
        }

        override fun eventProperty(property: String, value: Double) {
            when (property) {
                "time-pos" -> { pos = value; publishThrottled() }
                "demuxer-cache-duration" -> { cacheAhead = value; publishThrottled() }
                "duration" -> { dur = value; publishNow() }
                "volume" -> { volume = Math.round(value).toInt(); publishNow() }
                "speed" -> { speed = value; publishNow() }
            }
        }

        override fun eventProperty(property: String, value: Boolean) {
            when (property) {
                "pause" -> { pauseProp = value; if (!value && !idle) requestAudioFocus(); publishNow() }
                "paused-for-cache" -> { pausedForCache = value; publishNow() }
                "seeking" -> { seeking = value; publishNow() }
                "mute" -> { muted = value; publishNow() }
                "idle-active" -> if (value) { idle = true; loading = false; publishNow() }
            }
        }

        override fun event(eventId: Int) {
            when (eventId) {
                MpvEvent.MPV_EVENT_START_FILE -> { phase = 0; idle = false; loading = true; publishNow() }
                MpvEvent.MPV_EVENT_FILE_LOADED -> {
                    phase = 1
                    cmd.post { lib?.let { autoSelect(it, audio = true) } }
                    startStats()
                }
                MpvEvent.MPV_EVENT_PLAYBACK_RESTART -> {
                    if (phase == 1) { phase = 2; started = true }
                    loading = false
                    publishNow()
                }
            }
        }

        /** libmpv 1.1.0 donne la raison de fin (et le code d'erreur) : plus besoin de la déduire de l'état. */
        override fun eventEndFile(reason: Int, error: Int) {
            // Arrêt ou remplacement par le fichier suivant : rien à signaler (l'état « au repos » vient de `idle-active`).
            val ev = MpvConfig.endFileEvent(reason, error) ?: return
            if (ev is PlayerEvent.Error) Log.w(TAG, "fin de fichier en erreur ($error)")
            idle = true
            loading = false
            publishNow()
            abandonAudioFocus()
            _events.tryEmit(ev)
        }
    }

    // ---------- Pistes ----------

    private val trackRead = Runnable { trackReadPending = false; lib?.let { tracks = readTracks(it); publishNow() } }
    @Volatile private var trackReadPending = false

    private fun scheduleTrackRead() {
        if (trackReadPending) return
        trackReadPending = true
        cmd.post(trackRead)
    }

    /** Liste des pistes par les sous-propriétés de `track-list` (pas de JSON à analyser). */
    private fun readTracks(m: MPVLib): List<Track> = try {
        val n = m.getPropertyInt("track-list/count") ?: 0
        (0 until n).mapNotNull { i ->
            val p = "track-list/$i/"
            val kind = when (m.getPropertyString(p + "type")) {
                "audio" -> TrackKind.Audio
                "sub" -> TrackKind.Subtitle
                "video" -> TrackKind.Video
                else -> null
            } ?: return@mapNotNull null
            val id = m.getPropertyInt(p + "id") ?: return@mapNotNull null
            Track(
                id = id,
                kind = kind,
                title = m.getPropertyString(p + "title"),
                language = m.getPropertyString(p + "lang"),
                codec = m.getPropertyString(p + "codec"),
                default = m.getPropertyBoolean(p + "default") == true,
                forced = m.getPropertyBoolean(p + "forced") == true,
                external = m.getPropertyBoolean(p + "external") == true,
                selected = m.getPropertyBoolean(p + "selected") == true,
            )
        }
    } catch (t: Throwable) { Log.w(TAG, "pistes illisibles", t); emptyList() }

    /** Choix automatique (fil `mpv-cmd`) : audio au chargement, sous-titres aussi après chaque `sub-add`. */
    private fun autoSelect(m: MPVLib, audio: Boolean) {
        val list = readTracks(m)
        val o = options
        val choice = TrackPicker.pick(list, o.audioLanguages, o.subtitleLanguages)
        try {
            if (audio && !userPickedAudio && choice.audioId != null) m.setPropertyInt("aid", choice.audioId)
            if (!userPickedSub) m.setPropertyString("sid", choice.subtitleId?.toString() ?: "no")
        } catch (t: Throwable) { Log.w(TAG, "choix des pistes", t) }
        tracks = readTracks(m)
        publishNow()
    }

    private fun propOf(kind: TrackKind) = when (kind) {
        TrackKind.Audio -> "aid"
        TrackKind.Subtitle -> "sid"
        TrackKind.Video -> "vid"
    }

    // ---------- Publication de l'état ----------

    private val publishLock = Any()
    @Volatile private var lastThrottled = 0L
    @Volatile private var trailingPending = false
    private val trailing = Runnable { trailingPending = false; publishNow() }

    private fun publishThrottled() {
        val now = SystemClock.uptimeMillis()
        if (now - lastThrottled >= THROTTLE_MS) {
            publishNow()
        } else if (!trailingPending) {
            // Dernière valeur envoyée à la fin de l'intervalle : l'interface finit toujours sur la valeur juste.
            trailingPending = true
            cmd.postDelayed(trailing, THROTTLE_MS)
        }
    }

    private fun publishNow() {
        synchronized(publishLock) {
            lastThrottled = SystemClock.uptimeMillis()
            _state.value = PlayerState(
                positionSec = pos,
                durationSec = dur,
                paused = pauseProp || idle,
                buffering = !idle && (loading || pausedForCache || seeking),
                bufferedAheadSec = cacheAhead,
                volume = volume,
                muted = muted,
                speed = speed,
                tracks = tracks,
                started = started,
                videoWidth = videoW,
                videoHeight = videoH,
            )
        }
    }

    // ---------- Focus audio ----------

    private val audioManager = ctx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    @Volatile private var focusHeld = false
    private val focusRequest: AudioFocusRequest = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
        .setAudioAttributes(
            AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MOVIE).build(),
        )
        .setOnAudioFocusChangeListener { change ->
            when (change) {
                AudioManager.AUDIOFOCUS_LOSS -> { focusHeld = false; setPaused(true) }
                AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> setPaused(true)
            }
        }
        .build()

    private fun requestAudioFocus() {
        if (focusHeld || released) return
        focusHeld = audioManager?.requestAudioFocus(focusRequest) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
    }

    private fun abandonAudioFocus() {
        if (!focusHeld) return
        focusHeld = false
        audioManager?.abandonAudioFocusRequest(focusRequest)
    }

    // ---------- Mesures (recette sur appareil : `adb logcat -s LaststreamMpv`) ----------

    private val statsTick = object : Runnable {
        override fun run() {
            val m = lib ?: return
            if (idle) return
            fun p(n: String) = runCatching { m.getPropertyString(n) }.getOrNull()
            Log.i(TAG, "stats hwdec=${p("hwdec-current")} codec=${p("video-codec")} size=${p("width")}x${p("height")} " +
                "fps=${p("estimated-vf-fps")} drop=${p("frame-drop-count")} decdrop=${p("decoder-frame-drop-count")} " +
                "cache=${p("demuxer-cache-duration")}s buffering=${p("paused-for-cache")} speed=${p("cache-speed")}")
            cmd.postDelayed(this, STATS_EVERY_MS)
        }
    }

    private fun startStats() {
        cmd.removeCallbacks(statsTick)
        cmd.postDelayed(statsTick, STATS_EVERY_MS)
    }

    /** Appel à mpv sur le fil `mpv-cmd`, ignoré si le lecteur est libéré ou sans instance. */
    private inline fun post(crossinline block: (MPVLib) -> Unit) {
        if (released) return
        cmd.post {
            val m = lib ?: return@post
            try { block(m) } catch (t: Throwable) { Log.w(TAG, "appel à mpv en erreur", t) }
        }
    }

    // Déclaré après toutes les propriétés : le bloc posté sur `mpv-cmd` peut s'exécuter avant la fin du constructeur.
    init {
        PlayerAndroid.engines += this
        cmd.post {
            val m = PlayerAndroid.takeInstance() ?: return@post
            if (released) { PlayerAndroid.giveBack(m); return@post }
            m.addObserver(observer)
            lib = m
            attachPending(m)
        }
    }

    companion object {
        private const val TAG = "LaststreamMpv"
        private const val SURFACE_WAIT_MS = 500L
        private const val THROTTLE_MS = 250L
        private const val STATS_EVERY_MS = 10_000L

        /** Propriétés suivies, une fois par instance mpv (l'instance est réutilisée d'un lecteur à l'autre). */
        fun observeAll(m: MPVLib) {
            m.observeProperty("time-pos", MpvFormat.MPV_FORMAT_DOUBLE)
            m.observeProperty("duration", MpvFormat.MPV_FORMAT_DOUBLE)
            m.observeProperty("demuxer-cache-duration", MpvFormat.MPV_FORMAT_DOUBLE)
            m.observeProperty("speed", MpvFormat.MPV_FORMAT_DOUBLE)
            m.observeProperty("volume", MpvFormat.MPV_FORMAT_DOUBLE)
            m.observeProperty("pause", MpvFormat.MPV_FORMAT_FLAG)
            m.observeProperty("paused-for-cache", MpvFormat.MPV_FORMAT_FLAG)
            m.observeProperty("seeking", MpvFormat.MPV_FORMAT_FLAG)
            m.observeProperty("mute", MpvFormat.MPV_FORMAT_FLAG)
            m.observeProperty("idle-active", MpvFormat.MPV_FORMAT_FLAG)
            m.observeProperty("track-list", MpvFormat.MPV_FORMAT_NONE)
            m.observeProperty("video-params/dw", MpvFormat.MPV_FORMAT_INT64)
            m.observeProperty("video-params/dh", MpvFormat.MPV_FORMAT_INT64)
        }
    }
}

/** Appel dont l'échec est sans conséquence (réglage facultatif, nettoyage). */
internal inline fun quietly(block: () -> Unit) {
    try { block() } catch (_: Throwable) {}
}
