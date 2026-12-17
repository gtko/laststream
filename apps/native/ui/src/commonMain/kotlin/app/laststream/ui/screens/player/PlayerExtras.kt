package app.laststream.ui.screens.player

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.laststream.core.model.CastMember
import app.laststream.core.model.Episode
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.SkipKind
import app.laststream.core.model.SkipSegment
import app.laststream.core.repo.AppGraph
import app.laststream.player.Tuning
import app.laststream.player.MediaChapter
import app.laststream.player.PictureMode
import app.laststream.player.PicturePreset
import app.laststream.player.PictureSettings
import app.laststream.player.PlayerEngine
import app.laststream.player.PlayerFx
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/**
 * Fonctions du lecteur complet autour de l'image : passer l'intro / le générique (repères du serveur, du fichier et posés à
 * la main), chapitres automatiques, « Qui est à l'écran » (casting), « Précédemment », mode nuit, image améliorée, extrait
 * de 15 s. Les deux moteurs exposent les mêmes réglages par `PlayerEngine` ; la logique est dans des objets purs testés
 * ([SkipLogic], [AutoChapters], [RecapBuilder], [OwnMarks]).
 */
@Stable
internal class PlayerExtras(
    private val engine: PlayerEngine,
    private val graph: AppGraph,
    private val scope: CoroutineScope,
) {
    /** Repères retenus : posés à la main, puis chapitres nommés du fichier, puis lastAddon. */
    var segments by mutableStateOf<List<SkipSegment>>(emptyList()); private set
    var chapters by mutableStateOf<List<AutoChapter>>(emptyList()); private set
    var cast by mutableStateOf<List<CastMember>>(emptyList()); private set
    var genres by mutableStateOf<List<String>>(emptyList()); private set
    var recap by mutableStateOf<Recap?>(null); private set
    val who = WhoController(engine, graph, scope)
    var night by mutableStateOf(graph.settings.get(NIGHT) == "1"); private set
    var picture by mutableStateOf(PictureMode.entries.firstOrNull { it.name == graph.settings.get(PICTURE) } ?: PictureMode.Off); private set
    var pictureSettings by mutableStateOf(PictureSettings()); private set
    var sensitiveLevel by mutableStateOf(SensitiveLevel.entries.firstOrNull { it.name == graph.settings.get(SENSITIVE_LEVEL) } ?: SensitiveLevel.Off); private set
    var sensitiveSegments by mutableStateOf<List<SensitiveSegment>>(emptyList())
    /** Saut automatique de l'intro et du récap (réglage de l'appareil). */
    var autoSkip by mutableStateOf(graph.settings.get(AUTO_INTRO) == "1"); private set
    /** Segment déjà sauté automatiquement (une fois par segment et par lecture). */
    private val autoSkipped = mutableSetOf<Pair<SkipKind, Double>>()
    private var server: List<SkipSegment> = emptyList()
    private var own: List<SkipSegment> = emptyList()
    private var fileChapters: List<MediaChapter> = emptyList()
    private var cues: List<Cue> = emptyList()
    private var duration = 0.0
    private var request: PlayRequest? = null
    private var job: Job? = null

    val capabilities get() = engine.capabilities

    /** Nouvelle lecture (titre, épisode ou source) : repères, casting et « Précédemment » relus. */
    fun onLoad(req: PlayRequest, episodes: suspend () -> List<Episode>) {
        val sameTitle = request?.let { it.title.id == req.title.id && it.season == req.season && it.episode == req.episode } == true
        request = req
        applyEffects()
        if (sameTitle) return
        autoSkipped.clear()
        who.reset()
        server = emptyList()
        own = OwnMarks.decode(graph.settings.get(OwnMarks.key(req.title.id, req.season, req.episode)))
        recompute()
        job?.cancel()
        job = scope.launch {
            server = runCatching { graph.playback.skipInfo(req).segments }.getOrDefault(emptyList())
            recompute()
            val detail = runCatching { graph.catalog.detail(req.title.type, req.title.id) }.getOrNull()
            cast = detail?.cast.orEmpty()
            genres = detail?.genres.orEmpty()
            val season = req.season
            val episode = req.episode
            recap = if (req.title.type == MediaType.Series && season != null && episode != null) {
                runCatching { RecapBuilder.build(episodes(), season, episode) }.getOrNull()
            } else null
        }
    }

    /** Durée, chapitres du fichier ou répliques connus : repères et chapitres recalculés. */
    fun onMedia(durationSec: Double, named: List<MediaChapter>, subtitleCues: List<Cue> = cues) {
        if (durationSec == duration && named == fileChapters && subtitleCues == cues) return
        duration = durationSec
        fileChapters = named
        cues = subtitleCues
        recompute()
    }

    private fun recompute() {
        segments = SkipLogic.merge(own, SkipLogic.merge(SkipLogic.fromChapters(fileChapters, duration), server))
        chapters = AutoChapters.build(duration, cues, segments, fileChapters)
    }

    /** Repères de la barre : intro, générique… et débuts de scènes. */
    fun marks(): List<SeekMark> = SkipLogic.marks(segments, duration) + AutoChapters.marks(chapters, duration)

    /** Segment à sauter automatiquement à [t] (réglages : intro et récap), une seule fois ; null sinon. */
    fun autoSkipAt(t: Double, intro: Boolean, recap: Boolean): SkipSegment? {
        val s = SkipLogic.active(segments, t) ?: return null
        if (!SkipLogic.autoSkip(s, intro, recap) || !autoSkipped.add(s.kind to s.startSec)) return null
        return s
    }

    /** Passe le segment (bouton « Passer l'intro »). */
    fun skip(s: SkipSegment) {
        autoSkipped += s.kind to s.startSec
        engine.seek(s.endSec)
    }

    fun jumpChapter(t: Double, dir: Int): Boolean {
        val to = AutoChapters.jump(chapters, t, dir) ?: return false
        engine.seek(to)
        return true
    }

    fun toggleAutoSkip() {
        autoSkip = !autoSkip
        graph.settings.set(AUTO_INTRO, if (autoSkip) "1" else null)
    }

    fun toggleNight() {
        night = !night
        graph.settings.set(NIGHT, if (night) "1" else null)
        engine.tune(Tuning.NightAudio(night))
    }

    fun choosePicture(mode: PictureMode) {
        picture = mode
        graph.settings.set(PICTURE, mode.name.takeIf { mode != PictureMode.Off })
        engine.tune(Tuning.Picture(mode))
    }

    fun applyPicturePreset(preset: PicturePreset) {
        val base = PlayerFx.presetSettings(preset)
        updatePictureSettings(base.copy(zoom = pictureSettings.zoom, aspectOverride = pictureSettings.aspectOverride))
    }

    fun updatePictureSettings(settings: PictureSettings) {
        pictureSettings = settings
        engine.tune(Tuning.PictureAdjust(settings))
    }

    fun resetPictureSettings() = updatePictureSettings(PictureSettings())

    fun chooseSensitiveLevel(level: SensitiveLevel) {
        sensitiveLevel = level
        graph.settings.set(SENSITIVE_LEVEL, level.name.takeIf { level != SensitiveLevel.Off })
    }

    private fun applyEffects() {
        if (night) engine.tune(Tuning.NightAudio(true))
        if (picture != PictureMode.Off) engine.tune(Tuning.Picture(picture))
        if (pictureSettings != PictureSettings()) engine.tune(Tuning.PictureAdjust(pictureSettings))
    }

    /** Repère posé à la main : gardé sur l'appareil (prioritaire) et envoyé à lastAddon. */
    fun saveMark(kind: SkipKind, range: MarkRange, onDone: (Boolean) -> Unit) {
        val req = request ?: return onDone(false)
        if (!range.valid) return onDone(false)
        val seg = SkipSegment(kind, range.start, range.end, own = true)
        val key = OwnMarks.key(req.title.id, req.season, req.episode)
        graph.settings.set(key, OwnMarks.put(graph.settings.get(key), seg))
        own = OwnMarks.decode(graph.settings.get(key))
        recompute()
        val d = duration
        scope.launch { graph.playback.submitSkip(req, seg, d); onDone(true) }
    }

    /** Extrait des 15 dernières secondes vues, écrit par le moteur. */
    fun clip(onDone: (Result<String>) -> Unit) {
        val st = engine.state.value
        val range = PlayerFx.clipRange(st.positionSec, st.durationSec)
            ?: return onDone(Result.failure(IllegalStateException("clip")))
        clipRange(range.first, range.second, onDone)
    }

    /** Extrait sur une plage choisie [fromSec]..[toSec], écrit par le moteur. */
    fun clipRange(fromSec: Double, toSec: Double, onDone: (Result<String>) -> Unit) {
        val name = request?.title?.title ?: "laststream"
        if (!engine.capabilities.clips || toSec <= fromSec) return onDone(Result.failure(IllegalStateException("clip")))
        scope.launch { onDone(engine.saveClip(fromSec, toSec, name)) }
    }

    companion object {
        const val NIGHT = "laststream.player.night"
        const val PICTURE = "laststream.player.picture"
        const val AUTO_INTRO = "laststream.player.autoSkipIntro"
        const val SENSITIVE_LEVEL = "laststream.player.sensitiveLevel"
    }
}
