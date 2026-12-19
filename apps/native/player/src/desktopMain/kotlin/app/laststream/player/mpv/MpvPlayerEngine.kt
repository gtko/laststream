package app.laststream.player.mpv

import app.laststream.player.LoadOptions
import app.laststream.player.PictureMode
import app.laststream.player.PlayerCapabilities
import app.laststream.player.PlayerEngine
import app.laststream.player.PlayerEvent
import app.laststream.player.PlayerFx
import app.laststream.player.PlayerState
import app.laststream.player.TrackKind
import app.laststream.player.Tuning
import app.laststream.player.VideoFrame as PlayerFrame
import com.sun.jna.Native
import com.sun.jna.Pointer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.flow.updateAndGet
import kotlinx.coroutines.withContext
import java.io.File

/**
 * Lecteur bureau : libmpv par JNA.
 * - Les commandes partent en asynchrone (`mpv_command_async`) : jamais d'attente sur le fil de l'interface.
 * - Un fil dédié (« mpv-evenements ») lit les événements de mpv et tient [state] / [events] à jour.
 * - L'image passe par [renderer] (API de rendu logicielle), dessinée par `VideoSurface`.
 * Toutes les méthodes peuvent être appelées depuis n'importe quel fil (l'API client de mpv est sûre entre fils).
 */
internal class MpvPlayerEngine(
    private val lib: MpvLib,
    extraOptions: Map<String, String> = emptyMap(),
) : PlayerEngine {
    private val handle: Pointer = lib.mpv_create() ?: error("mpv_create a échoué")
    private val _state = MutableStateFlow(PlayerState())
    private val _events = MutableSharedFlow<PlayerEvent>(extraBufferCapacity = 16, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    override val state: StateFlow<PlayerState> = _state.asStateFlow()
    override val events: SharedFlow<PlayerEvent> = _events.asSharedFlow()

    private val reducer = StateReducer()
    val renderer: SwVideoRenderer
    private val eventThread: Thread
    @Volatile private var released = false

    // Chargement en cours : préférences de pistes et sous-titres externes à ajouter une fois le fichier ouvert.
    private val loadLock = Any()
    private var currentOptions = LoadOptions()
    private var fileLoaded = false
    private val pendingSubtitles = mutableListOf<List<String>>()

    init {
        for ((name, value) in MpvOptions.initial(extraOptions)) {
            val err = lib.mpv_set_option_string(handle, name, value)
            if (err < 0) System.err.println("mpv : option $name=$value refusée (${lib.mpv_error_string(err)})")
        }
        val err = lib.mpv_initialize(handle)
        if (err < 0) {
            lib.mpv_terminate_destroy(handle)
            error("mpv_initialize : ${lib.mpv_error_string(err)}")
        }
        lib.mpv_request_log_messages(handle, "error")
        StateReducer.observed.forEachIndexed { index, prop -> lib.mpv_observe_property(handle, index + 1L, prop.name, prop.format) }
        renderer = SwVideoRenderer(lib, handle) { _state.update { it.copy(started = true) } }
        eventThread = Thread(::eventLoop, "mpv-evenements").apply { isDaemon = true; start() }
    }

    override fun load(url: String, options: LoadOptions) {
        if (released) return
        synchronized(loadLock) {
            currentOptions = options
            fileLoaded = false
            pendingSubtitles.clear()
        }
        _state.update { reducer.reset(it) }
        renderer.clear()
        MpvOptions.loadSteps(url, options).forEach(::send)
    }

    override fun setPaused(paused: Boolean) = setProperty("pause", if (paused) "yes" else "no")
    override fun seek(sec: Double) = command(listOf("seek", MpvOptions.formatSeconds(sec.coerceAtLeast(0.0)), "absolute"))
    override fun seekRelative(deltaSec: Double) = command(listOf("seek", MpvOptions.formatSeconds(deltaSec), "relative"))
    override fun setVolume(volume: Int) = setProperty("volume", volume.coerceIn(0, 130).toString())
    override fun setMuted(muted: Boolean) = setProperty("mute", if (muted) "yes" else "no")
    override fun setSpeed(speed: Double) = setProperty("speed", MpvOptions.formatSeconds(speed.coerceIn(0.25, 4.0)))
    override fun selectTrack(kind: TrackKind, id: Int?) = send(MpvOptions.trackProperty(kind, id))

    override fun addExternalSubtitle(url: String, title: String?, language: String?) {
        val select = synchronized(loadLock) {
            Languages.same(language, currentOptions.subtitleLanguages.firstOrNull())
        }
        val cmd = MpvOptions.externalSubtitleCommand(url, title, language, select)
        // `sub-add` échoue tant que le fichier n'est pas ouvert : mis de côté jusqu'à FILE_LOADED.
        val now = synchronized(loadLock) { if (fileLoaded) true else { pendingSubtitles += cmd; false } }
        if (now) command(cmd)
    }

    override val capabilities = PlayerCapabilities(
        nightAudio = true,
        pictureModes = setOf(PictureMode.Film, PictureMode.Anime),
        clips = true,
        subtitleSync = true,
        frameCapture = true,
    )

    /**
     * Image affichée sans sous-titres (« Qui est à l'écran ? ») : capture de mpv (`screenshot-to-file … video`, commande
     * synchrone hors du fil de l'interface) relue par Skia, réduite à [maxWidth] de large, en JPEG.
     */
    override suspend fun captureFrame(maxWidth: Int): PlayerFrame? = withContext(Dispatchers.IO) {
        if (released || !_state.value.started) return@withContext null
        val file = File.createTempFile("laststream-frame", ".jpg")
        try {
            file.delete()
            val err = lib.mpv_command(handle, arrayOf("screenshot-to-file", file.absolutePath, "video", null))
            if (err < 0 || !file.isFile) return@withContext null
            FrameJpeg.scaled(file.readBytes(), maxWidth)
        } catch (e: Exception) {
            System.err.println("mpv : capture impossible (${e.message})")
            null
        } finally {
            file.delete()
        }
    }

    // Rendu logiciel : le profil d'image passe par des filtres vidéo de ffmpeg (voir PlayerFx.properties).
    override fun tune(tuning: Tuning) = PlayerFx.properties(tuning, gpu = false).forEach { (k, v) -> setProperty(k, v) }

    override suspend fun saveClip(fromSec: Double, toSec: Double, name: String): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            check(!released) { "lecteur libéré" }
            val dir = ClipFolder.pick(System.getProperty("user.home") ?: ".").apply { mkdirs() }
            val file = File(dir, PlayerFx.clipFileName(name, toSec))
            // Commande synchrone (hors du fil de l'interface) : on sait quand le fichier est écrit.
            val err = lib.mpv_command(handle, (PlayerFx.clipCommand(fromSec, toSec, file.absolutePath) + null).toTypedArray())
            check(err >= 0 && file.length() > 0) { lib.mpv_error_string(err) ?: "extrait impossible" }
            file.absolutePath
        }
    }

    override fun stop() {
        command(listOf("stop"))
        renderer.clear()
    }

    override fun release() {
        synchronized(this) {
            if (released) return
            released = true
        }
        // Ordre imposé par mpv : contexte de rendu libéré avant le cœur ; le fil d'événements sorti de mpv_wait_event
        // avant mpv_terminate_destroy (les deux ne doivent pas se croiser).
        renderer.close()
        lib.mpv_wakeup(handle)
        eventThread.join(2_000)
        lib.mpv_terminate_destroy(handle)
    }

    private fun send(step: MpvStep) = when (step) {
        is MpvStep.Set -> setProperty(step.name, step.value)
        is MpvStep.Command -> command(step.args)
    }

    private fun setProperty(name: String, value: String) {
        if (released) return
        // Pose par commande asynchrone (`set` prend la forme texte) : pas d'attente sur le cœur de mpv.
        command(listOf("set", name, value))
    }

    private fun command(args: List<String>) {
        if (released) return
        val err = lib.mpv_command_async(handle, 0, (args + null).toTypedArray())
        if (err < 0) System.err.println("mpv : commande ${args.firstOrNull()} refusée (${lib.mpv_error_string(err)})")
    }

    private fun eventLoop() {
        while (!released) {
            val event = lib.mpv_wait_event(handle, -1.0)
            val id = event.getInt(0)
            val error = event.getInt(4)
            val data: Pointer? = event.getPointer(16)
            when (id) {
                Mpv.EVENT_SHUTDOWN -> return
                Mpv.EVENT_PROPERTY_CHANGE -> data?.let(::onPropertyChange)
                Mpv.EVENT_FILE_LOADED -> onFileLoaded()
                Mpv.EVENT_END_FILE -> data?.let { onEndFile(it.getInt(0), it.getInt(4)) }
                Mpv.EVENT_COMMAND_REPLY -> if (error < 0) {
                    System.err.println("mpv : échec d'une commande (${lib.mpv_error_string(error)})")
                }
                Mpv.EVENT_LOG_MESSAGE -> data?.let {
                    val prefix = it.getPointer(0)?.getString(0, "UTF-8")
                    val text = it.getPointer(Native.POINTER_SIZE * 2L)?.getString(0, "UTF-8")?.trimEnd()
                    System.err.println("mpv [$prefix] $text")
                }
            }
        }
    }

    private fun onPropertyChange(prop: Pointer) {
        val name = prop.getPointer(0)?.getString(0, "UTF-8") ?: return
        val format = prop.getInt(Native.POINTER_SIZE.toLong())
        val value = prop.getPointer(Native.POINTER_SIZE * 2L)?.let { readValue(it, format) }
        val next = _state.updateAndGet { reducer.reduce(it, name, value) }
        if (name == "dwidth" || name == "dheight") renderer.setVideoSize(next.videoWidth, next.videoHeight)
    }

    private fun readValue(data: Pointer, format: Int): Any? = when (format) {
        Mpv.FORMAT_DOUBLE -> data.getDouble(0)
        Mpv.FORMAT_FLAG -> data.getInt(0) != 0
        Mpv.FORMAT_INT64 -> data.getLong(0)
        Mpv.FORMAT_STRING -> data.getPointer(0)?.getString(0, "UTF-8")
        else -> null
    }

    private fun onFileLoaded() {
        val (options, subtitles) = synchronized(loadLock) {
            fileLoaded = true
            (currentOptions to pendingSubtitles.toList()).also { pendingSubtitles.clear() }
        }
        // Liste des pistes lue directement : l'observation de `track-list` peut arriver après FILE_LOADED.
        val tracks = lib.mpv_get_property_string(handle, "track-list")?.let { ptr ->
            try { TrackSelection.parseTrackList(ptr.getString(0, "UTF-8")) } finally { lib.mpv_free(ptr) }
        }.orEmpty()
        val (audio, subtitle) = TrackSelection.choose(tracks, options.audioLanguages, options.subtitleLanguages)
        if (audio != null) send(MpvOptions.trackProperty(TrackKind.Audio, audio))
        send(MpvOptions.trackProperty(TrackKind.Subtitle, subtitle))
        subtitles.forEach(::command)
    }

    private fun onEndFile(reason: Int, error: Int) {
        when (reason) {
            Mpv.END_FILE_EOF -> _events.tryEmit(PlayerEvent.Ended)
            Mpv.END_FILE_ERROR -> _events.tryEmit(PlayerEvent.Error(lib.mpv_error_string(error) ?: "erreur de lecture ($error)"))
        }
        if (reason == Mpv.END_FILE_EOF || reason == Mpv.END_FILE_ERROR) _state.update { it.copy(buffering = false, paused = true) }
    }
}

/** Remplaçant quand libmpv manque : chaque chargement émet une erreur lisible au lieu de planter l'app. */
internal class UnavailablePlayerEngine(private val reason: String) : PlayerEngine {
    private val _state = MutableStateFlow(PlayerState())
    private val _events = MutableSharedFlow<PlayerEvent>(replay = 1, extraBufferCapacity = 4)
    override val state: StateFlow<PlayerState> = _state.asStateFlow()
    override val events: SharedFlow<PlayerEvent> = _events.asSharedFlow()
    override fun load(url: String, options: LoadOptions) { _events.tryEmit(PlayerEvent.Error(reason)) }
    override fun setPaused(paused: Boolean) {}
    override fun seek(sec: Double) {}
    override fun setVolume(volume: Int) {}
    override fun setMuted(muted: Boolean) {}
    override fun setSpeed(speed: Double) {}
    override fun selectTrack(kind: TrackKind, id: Int?) {}
    override fun addExternalSubtitle(url: String, title: String?, language: String?) {}
    override fun stop() {}
    override fun release() {}
}
