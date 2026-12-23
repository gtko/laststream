package app.laststream.ui.screens.player

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.laststream.core.api.ApiException
import app.laststream.core.i18n.PlayerTexts
import app.laststream.core.model.CastMember
import app.laststream.core.model.DetectedFace
import app.laststream.core.model.FaceBox
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.WhoAiActor
import app.laststream.core.model.WhoAiAnswer
import app.laststream.core.model.WhoAiCharacter
import app.laststream.core.model.WhoAiRequest
import app.laststream.core.model.WhoCastLine
import app.laststream.core.model.WhoLocalFace
import app.laststream.core.model.WhoLogic
import app.laststream.core.model.faces.CastFace
import app.laststream.core.model.faces.FaceAnalysis
import app.laststream.core.model.faces.FaceEvent
import app.laststream.core.model.faces.FaceTitle
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.FaceRepository
import app.laststream.player.PlayerEngine
import app.laststream.player.VideoFrame
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeout
import kotlin.math.abs

/**
 * État et coordination de « Qui est à l'écran ? » : capture de l'image en pause, reconnaissance sur l'appareil
 * ([FaceRepository] : visages comparés au casting, personnages des dessins animés), et appel à la demande de
 * `POST /{config}/lt/who-ai`. Les empreintes sont oubliées à la fermeture du lecteur ([dispose]).
 */
@Stable
internal class WhoController(
    private val engine: PlayerEngine,
    private val graph: AppGraph,
    private val scope: CoroutineScope,
    private val recognition: FaceRepository = graph.faces,
) {
    var scanning by mutableStateOf(false); private set
    var frame by mutableStateOf<VideoFrame?>(null); private set
    var faces by mutableStateOf<List<DetectedFace>>(emptyList()); private set
    var selectedFace by mutableIntStateOf(0); private set
    var animated by mutableStateOf(false); private set
    var analyzedAt by mutableStateOf<Double?>(null); private set
    /** Étape en cours (téléchargement des modèles, comparaison au casting…), null hors analyse. */
    var status by mutableStateOf<String?>(null); private set
    var captureFailed by mutableStateOf(false); private set
    var aiLoading by mutableStateOf(false); private set
    var aiAnswer by mutableStateOf<WhoAiAnswer?>(null); private set
    var identifiedByFace by mutableStateOf<Map<Int, WhoAiAnswer>>(emptyMap()); private set
    var aiError by mutableStateOf<String?>(null); private set

    private var analysis by mutableStateOf<FaceAnalysis?>(null)
    private var scanJob: Job? = null
    private var warmJob: Job? = null
    private var aiJob: Job? = null

    /** Capture la frame courante et lance la détection locale (0° et 180°). */
    fun analyze(
        request: PlayRequest,
        genres: List<String>,
        cast: List<CastMember>,
        positionSec: Double,
        force: Boolean = false,
    ) {
        if (!force && alreadyAnalyzed(positionSec)) return
        val key = "${if (request.title.type == MediaType.Series) "tv" else "movie"}:${request.title.id}"
        animated = WhoLogic.isAnimatedTitle(genres, cast, key)
        analyzedAt = positionSec
        captureFailed = false
        aiAnswer = null
        identifiedByFace = emptyMap()
        aiError = null
        scanJob?.cancel()
        if (!engine.capabilities.frameCapture) {
            scanning = false
            return
        }
        scanning = true
        status = null
        faces = emptyList()
        selectedFace = 0
        analysis = null
        scanJob = scope.launch {
            val captured = runCatching { engine.captureFrame(ANALYSIS_WIDTH) }.getOrNull()
            currentCoroutineContext().ensureActive()
            frame = captured
            captureFailed = captured == null || captured.jpeg.isEmpty()
            if (captured != null && captured.jpeg.isNotEmpty() && recognition.supported) {
                val found = recognize(captured, WhoMapping.title(request, cast, animated))
                currentCoroutineContext().ensureActive()
                show(found)
            }
            status = null
            scanning = false
        }
    }

    /** Analyse sur l'appareil, abandonnée après [TIMEOUT_MS] ; null si le moteur est indisponible ou trop lent. */
    private suspend fun recognize(captured: VideoFrame, title: FaceTitle): FaceAnalysis? {
        val me = currentCoroutineContext()[Job]
        return try {
            withTimeout(TIMEOUT_MS) {
                recognition.identify(captured.jpeg, title) { event -> if (me?.isActive != false) onEvent(event) }
            }
        } catch (_: TimeoutCancellationException) {
            null
        } catch (_: Exception) {
            // Lecture reprise pendant l'analyse : l'annulation continue ; sinon, moteur indisponible.
            currentCoroutineContext().ensureActive()
            null
        }
    }

    private fun onEvent(event: FaceEvent) {
        if (event is FaceEvent.Spotted) {
            faces = event.faces.map { DetectedFace(WhoMapping.normalized(it.box, event.width, event.height), confidence = it.score) }
        }
        status = WhoMapping.status(event, recognition.downloadBytes)
    }

    private fun show(found: FaceAnalysis?) {
        // Dessin animé : les têtes sans personnage reconnu ne sont pas montrées.
        val matches = found?.matches.orEmpty().filter { !animated || it.person != null }
        analysis = found?.copy(matches = matches)
        faces = matches.map { DetectedFace(WhoMapping.normalized(it.box, found?.width ?: 0, found?.height ?: 0), confidence = it.likeness / 100f) }
        identifiedByFace = matches.mapIndexedNotNull { i, m -> WhoMapping.answer(m)?.let { i to it } }.toMap()
        selectedFace = matches.indexOfFirst { it.person != null }.coerceAtLeast(0)
        aiAnswer = identifiedByFace[selectedFace]
    }

    /** Autres acteurs ressemblant au visage choisi, tant que son nom n'est pas sûr. */
    val alternatives: List<CastFace>
        get() {
            val m = analysis?.matches?.getOrNull(selectedFace) ?: return emptyList()
            if (m.person != null && !m.likely) return emptyList()
            return m.candidates.map { it.person }.filter { it.id != m.person?.id }
        }

    /** « Ce n'est pas la bonne personne ? » : l'acteur choisi nomme le visage et sert aux pauses suivantes. */
    fun choose(person: CastFace) {
        val a = analysis ?: return
        val m = a.matches.getOrNull(selectedFace) ?: return
        recognition.learn(person.charKey ?: person.id, m.prints)
        val named = m.copy(person = person, likely = false)
        analysis = a.copy(matches = a.matches.mapIndexed { i, old -> if (i == selectedFace) named else old })
        val answer = WhoMapping.answer(named) ?: return
        identifiedByFace = identifiedByFace + (selectedFace to answer)
        aiAnswer = answer
    }

    /** Pendant la lecture : portraits du casting préparés d'avance, si les modèles sont déjà là. */
    fun warm(request: PlayRequest, genres: List<String>, cast: List<CastMember>) {
        if (!recognition.supported || !engine.capabilities.frameCapture || cast.isEmpty() || warmJob?.isActive == true) return
        val key = "${if (request.title.type == MediaType.Series) "tv" else "movie"}:${request.title.id}"
        warmJob = scope.launch {
            runCatching {
                if (recognition.installed()) {
                    recognition.warm(WhoMapping.title(request, cast, WhoLogic.isAnimatedTitle(genres, cast, key)))
                }
            }
            currentCoroutineContext().ensureActive()
        }
    }

    private fun alreadyAnalyzed(positionSec: Double): Boolean {
        val prev = analyzedAt ?: return false
        val inFlightOrDone = scanning || frame != null || faces.isNotEmpty() || captureFailed
        return inFlightOrDone && abs(prev - positionSec) < 0.5
    }

    fun selectFace(index: Int) {
        if (faces.isEmpty()) return
        val next = index.coerceIn(0, faces.lastIndex)
        if (next == selectedFace) return
        selectedFace = next
        aiAnswer = identifiedByFace[next]
        aiError = null
    }

    fun stepFace(delta: Int) {
        if (faces.isEmpty()) return
        selectFace((selectedFace + delta + faces.size) % faces.size)
    }

    /** Envoie l'image capturée, les visages détectés et le casting à `/lt/who-ai`. */
    fun askAi(request: PlayRequest, positionSec: Double, language: String, cast: List<CastMember>) {
        if (aiLoading) return
        aiJob?.cancel()
        val targetFace = selectedFace
        aiLoading = true
        aiError = null
        aiAnswer = null
        aiJob = scope.launch {
            // Image réduite pour l'envoi : celle de l'analyse locale est plus grande et ne quitte jamais l'appareil.
            val current = runCatching { engine.captureFrame(VideoFrame.AI_MAX_WIDTH) }.getOrNull()
            if (current == null || current.jpeg.isEmpty()) {
                captureFailed = true
                aiLoading = false
                aiError = PlayerTexts.current.whoAiError
                return@launch
            }
            val req = buildRequest(request, current, positionSec, language, cast)
            val result = graph.playback.askWhoAi(req)
            aiLoading = false
            result.fold(
                onSuccess = {
                    aiAnswer = it
                    if (it.ok) identifiedByFace = identifiedByFace + (targetFace to it)
                },
                onFailure = { aiError = errorMessage(it) },
            )
        }
    }

    private fun buildRequest(
        request: PlayRequest,
        captured: VideoFrame,
        positionSec: Double,
        language: String,
        cast: List<CastMember>,
    ): WhoAiRequest {
        val castLines = cast.mapNotNull { m ->
            val id = m.id.toIntOrNull() ?: return@mapNotNull null
            WhoCastLine(id = id, name = m.name, role = m.character.orEmpty())
        }
        val localFaces = faces.mapIndexed { idx, f ->
            val known = identifiedByFace[idx]
            val name = known?.actor?.name.orEmpty()
            val pct = known?.actor?.note?.filter { it.isDigit() }?.toIntOrNull()
                ?: (f.confidence * 100f).toInt().coerceIn(0, 100)
            WhoLocalFace(f.box.x, f.box.y, f.box.w, f.box.h, name = name, pct = pct)
        }
        val chosen = faces.getOrNull(selectedFace)?.box
        return WhoAiRequest(
            image = WhoLogic.toJpegDataUrl(captured.jpeg),
            tmdbId = request.title.id,
            type = request.title.type,
            season = request.season,
            episode = request.episode,
            time = positionSec.coerceAtLeast(0.0),
            language = if (language == "en") "en-US" else "fr-FR",
            title = request.title.title,
            cast = castLines,
            local = localFaces,
            face = chosen,
            animated = animated,
        )
    }

    private fun errorMessage(err: Throwable): String {
        val p = PlayerTexts.current
        val api = err as? ApiException ?: return p.whoAiError
        return when {
            api.status == 429 && api.code == "ai_quota_month" -> p.whoAiQuotaMonth
            api.status == 429 -> p.whoAiQuotaDay
            else -> p.whoAiError
        }
    }

    fun reset() {
        scanJob?.cancel()
        aiJob?.cancel()
        scanning = false
        status = null
        analysis = null
        frame = null
        faces = emptyList()
        selectedFace = 0
        analyzedAt = null
        captureFailed = false
        aiLoading = false
        aiAnswer = null
        identifiedByFace = emptyMap()
        aiError = null
    }

    /** Fermeture du lecteur : analyse arrêtée, empreintes oubliées. */
    fun dispose() {
        reset()
        warmJob?.cancel()
        recognition.forget()
    }

    companion object {
        /** Image analysée sur l'appareil : assez grande pour les visages du second plan. */
        const val ANALYSIS_WIDTH = 1280
        const val TIMEOUT_MS = 45_000L

        /** Portraits préparés d'avance après ce temps de lecture. */
        const val WARM_AFTER_MS = 8_000L
        const val AUTO_PAUSE_DELAY_MS = 300L
    }
}
