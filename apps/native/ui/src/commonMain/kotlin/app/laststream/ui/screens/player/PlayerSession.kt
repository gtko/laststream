package app.laststream.ui.screens.player

import app.laststream.ui.screens.sources.playableSources
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.laststream.core.i18n.Strings
import app.laststream.core.model.Episode
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.StreamSource
import app.laststream.core.repo.AppGraph
import app.laststream.player.LoadOptions
import app.laststream.player.PlayerEngine
import app.laststream.ui.screens.detail.tx
import app.laststream.ui.screens.settings.AppPreferences
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/** Étape de la lecture : recherche des sources, chargement de la source, lecture, erreur sans source de repli. */
enum class PlayerPhase { Searching, Loading, Playing, Error }

/** Portée des derniers enregistrements de progression : survit à la sortie de l'écran. */
internal val ProgressScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

/**
 * Séance de lecture : trouve les sources, lance la meilleure, passe à la suivante en cas d'erreur, enregistre la
 * progression, enchaîne l'épisode suivant. L'état de lecture lui-même (position, pause) reste dans `engine.state` et
 * n'est lu qu'au plus près de l'affichage.
 */
@Stable
internal class PlayerSession(
    val engine: PlayerEngine,
    private val graph: AppGraph,
    private val prefs: AppPreferences,
    private val scope: CoroutineScope,
    initial: PlayRequest,
    /** TV modeste (≤ 1080p) : lecture allégée, « Qui est à l'écran ? » coupé. */
    val lowEnd: Boolean,
) {
    var request by mutableStateOf(initial); private set
    var phase by mutableStateOf(PlayerPhase.Searching); private set
    /** Sources classées dans l'ordre d'essai. */
    var sources by mutableStateOf<List<StreamSource>>(emptyList()); private set
    var current by mutableStateOf<StreamSource?>(null); private set
    /** Contraintes du choix automatique (plafonds de résolution et de débit, durée) de la dernière recherche. */
    var budget by mutableStateOf(SourceBudget()); private set
    var errorMessage by mutableStateOf<String?>(null); private set
    /** Message bref (« Source suivante… »), effacé par l'écran. */
    var notice by mutableStateOf<String?>(null)
    /** Épisodes de la saison en cours (titre de l'épisode, suivant). */
    var episodes by mutableStateOf<List<Episode>>(emptyList()); private set
    var nextEpisode by mutableStateOf<Episode?>(null); private set

    /** Appelé à chaque chargement d'une source (nouvelle lecture, repli, changement de source). */
    var onLoaded: (PlayRequest, StreamSource) -> Unit = { _, _ -> }

    private val failed = mutableSetOf<String>()
    private var job: Job? = null
    /** Fin de la scène culte encore à atteindre (`PlayRequest.pauseAtSec`) et suivi de la position qui la guette. */
    private var pauseAt: Double? = null
    private var sceneWatch: Job? = null

    /** Épisode en cours, s'il est connu. */
    val currentEpisode: Episode? get() = episodes.firstOrNull { it.season == request.season && it.number == request.episode }

    fun start(req: PlayRequest = request) {
        request = req
        pauseAt = req.pauseAtSec
        if (pauseAt != null && sceneWatch == null) sceneWatch = scope.launch { engine.state.collect { onPosition(it.positionSec) } }
        job?.cancel()
        job = scope.launch {
            phase = PlayerPhase.Searching
            errorMessage = null
            current = null
            failed.clear()
            val handoff = SourceHandoff.take(req)
            val list = handoff?.first ?: runCatching { playableSources(graph, req) }.getOrElse {
                fail(Strings.current.serverUnreachable)
                return@launch
            }
            budget = sourceBudget(prefs, engine.capabilities.maxVideoHeight, req.episode != null)
            sources = SourceChoice.rank(list, budget)
            if (sources.isEmpty()) {
                fail(Strings.current.noSourceForTitle)
                return@launch
            }
            val t = req.title
            val start = req.startSec.takeIf { it > 0 }
                ?: runCatching { graph.library.resumePosition(t.type, t.id, req.season, req.episode) }.getOrNull()
                ?: 0.0
            val first = handoff?.second?.let { id -> sources.firstOrNull { it.id == id } } ?: sources.first()
            load(first, start)
            loadEpisodes(req)
        }
    }

    private fun fail(message: String) {
        phase = PlayerPhase.Error
        errorMessage = message
    }

    private fun load(src: StreamSource, at: Double) {
        current = src
        phase = PlayerPhase.Loading
        engine.load(
            src.url,
            LoadOptions(
                startSec = at,
                headers = src.headers,
                audioLanguages = prefs.audioLanguages(),
                subtitleLanguages = prefs.subtitleLanguages(),
                lowEnd = lowEnd,
            ),
        )
        onLoaded(request, src)
    }

    private suspend fun loadEpisodes(req: PlayRequest) {
        val s = req.season ?: return
        val e = req.episode ?: return
        if (req.title.type != MediaType.Series) return
        val eps = runCatching { graph.catalog.episodes(req.title.id, s) }.getOrElse { emptyList() }
        episodes = eps
        nextEpisode = eps.firstOrNull { it.number == e + 1 }
            ?: runCatching { graph.catalog.episodes(req.title.id, s + 1) }.getOrNull()?.firstOrNull { it.number == 1 }
    }

    /** Scène culte : arrivée à sa fin, la lecture se met en pause une seule fois (Lecture continue le film). */
    fun onPosition(positionSec: Double) {
        val end = pauseAt ?: return
        if (positionSec < end) return
        pauseAt = null
        engine.setPaused(true)
    }

    /** Première image affichée : la lecture a commencé. */
    fun onStarted() {
        if (phase == PlayerPhase.Loading) phase = PlayerPhase.Playing
    }

    /** Erreur du moteur : on passe à la source suivante (en gardant la position), sinon on affiche l'erreur. */
    fun onError(message: String) {
        if (phase == PlayerPhase.Error || phase == PlayerPhase.Searching) return
        current?.let { failed += it.id }
        val next = SourceChoice.nextAfter(sources, failed)
        if (next == null) {
            fail(tx("Aucune source n’a pu être lue.", "No source could be played.") + if (message.isNotBlank()) " ($message)" else "")
            return
        }
        notice = tx("Source suivante…", "Trying the next source…")
        val st = engine.state.value
        load(next, if (st.started) st.positionSec else request.startSec)
    }

    /** Changer de source à la main (panneau Sources) en gardant la position. */
    fun switchTo(src: StreamSource) {
        if (src.id == current?.id) return
        val st = engine.state.value
        failed.remove(src.id)
        load(src, if (st.started) st.positionSec else request.startSec)
    }

    fun retry() {
        failed.clear()
        start(request.copy(startSec = engine.state.value.positionSec.takeIf { it > 1 } ?: request.startSec))
    }

    /** Enregistre la position (ignorée avant 1 s ou sans durée). Envoi hors de l'écran : il survit à la sortie. */
    fun saveProgress(finished: Boolean = false) {
        val st = engine.state.value
        val duration = st.durationSec
        if (duration <= 0) return
        val pos = if (finished) duration else st.positionSec
        if (pos <= 1) return
        val req = request
        ProgressScope.launch { runCatching { graph.library.saveProgress(req, pos, duration) } }
    }

    /** Une autre source reste à essayer (repli sur blocage). */
    fun hasAlternative(): Boolean = SourceChoice.nextAfter(sources, failed + listOfNotNull(current?.id)) != null

    /** Lance un épisode choisi dans la liste des épisodes. */
    fun playEpisode(ep: Episode) {
        saveProgress()
        start(PlayRequest(request.title, ep.season, ep.number, 0.0))
    }

    /** Épisodes de la saison en cours et de la précédente (« Précédemment »). */
    suspend fun recapEpisodes(req: PlayRequest): List<Episode> {
        val s = req.season ?: return emptyList()
        return (maxOf(1, s - 1)..s).flatMap { runCatching { graph.catalog.episodes(req.title.id, it) }.getOrDefault(emptyList()) }
    }

    /** Lance l'épisode suivant (fin de l'épisode ou bouton « Épisode suivant »). Faux s'il n'y en a pas. */
    fun playNext(): Boolean {
        val ep = nextEpisode ?: return false
        saveProgress(finished = true)
        nextEpisode = null
        start(PlayRequest(request.title, ep.season, ep.number, 0.0))
        return true
    }
}

/** Contraintes du choix automatique d'après les réglages « Résolution maximale » et « Débit de ma connexion ». */
internal fun sourceBudget(prefs: AppPreferences, deviceMax: Int, episode: Boolean): SourceBudget = SourceBudget(
    maxHeight = SourceBalance.capHeight(prefs.options.maxResolution.value, deviceMax),
    maxKbps = SourceBalance.maxKbps(SourceBalance.bandwidthMbps(prefs.options.bandwidth.value)),
    minutes = if (episode) SourceBalance.EPISODE_MINUTES else SourceBalance.MOVIE_MINUTES,
)
