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
import app.laststream.core.repo.AppGraph
import app.laststream.player.CastPortraitRef
import app.laststream.player.DetectedRegion
import app.laststream.player.FaceDetector
import app.laststream.player.FaceRecognizer
import app.laststream.player.PlayerEngine
import app.laststream.player.VideoFrame
import app.laststream.player.createFaceDetector
import app.laststream.player.createFaceRecognizer
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlin.math.abs

/**
 * État et coordination de « Qui est à l'écran ? » : capture de l'image en pause, détection locale des visages
 * (0° et 180°, sans blocage du fil UI), et appel à la demande de `POST /{config}/lt/who-ai`.
 */
@Stable
internal class WhoController(
    private val engine: PlayerEngine,
    private val graph: AppGraph,
    private val scope: CoroutineScope,
    private val detector: FaceDetector = createFaceDetector(),
    private val recognizer: FaceRecognizer = createFaceRecognizer(),
) {
    var scanning by mutableStateOf(false); private set
    var frame by mutableStateOf<VideoFrame?>(null); private set
    var faces by mutableStateOf<List<DetectedFace>>(emptyList()); private set
    var selectedFace by mutableIntStateOf(0); private set
    var animated by mutableStateOf(false); private set
    var analyzedAt by mutableStateOf<Double?>(null); private set
    var captureFailed by mutableStateOf(false); private set
    var aiLoading by mutableStateOf(false); private set
    var aiAnswer by mutableStateOf<WhoAiAnswer?>(null); private set
    var identifiedByFace by mutableStateOf<Map<Int, WhoAiAnswer>>(emptyMap()); private set
    var aiError by mutableStateOf<String?>(null); private set

    private var scanJob: Job? = null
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
        scanJob = scope.launch {
            val captured = runCatching { engine.captureFrame(MAX_AI_WIDTH) }.getOrNull()
            frame = captured
            captureFailed = captured == null || captured.jpeg.isEmpty()
            val detected = if (captured != null && captured.jpeg.isNotEmpty() && !animated) {
                runCatching { detector.detect(captured) }.getOrDefault(emptyList())
            } else {
                emptyList()
            }
            faces = detected.map { DetectedFace(FaceBox(it.x, it.y, it.w, it.h), it.upsideDown, it.confidence) }
            selectedFace = 0
            if (captured != null && detected.isNotEmpty() && cast.isNotEmpty()) {
                val matched = identifyLocally(captured, detected, cast)
                if (matched.isNotEmpty()) {
                    identifiedByFace = matched
                    aiAnswer = matched[0]
                }
            }
            scanning = false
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
            val current = frame ?: runCatching { engine.captureFrame(MAX_AI_WIDTH) }.getOrNull()?.also { frame = it }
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

    private suspend fun identifyLocally(
        captured: VideoFrame,
        detected: List<DetectedRegion>,
        cast: List<CastMember>,
    ): Map<Int, WhoAiAnswer> {
        val refs = cast.mapNotNull { m ->
            val url = m.photoUrl?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
            CastPortraitRef(m.id, m.name, m.character.orEmpty(), url)
        }
        if (refs.isEmpty()) return emptyMap()
        val matches = runCatching { recognizer.identify(captured, detected, refs) }.getOrDefault(emptyList())
        return matches.associate { m ->
            val role = m.role.takeIf { it.isNotBlank() }
            val intro = buildString {
                append(m.name)
                if (role != null) append(" ($role)")
                append(" · ${m.likeness} %")
            }
            m.faceIndex to WhoAiAnswer(
                ok = true,
                intro = intro,
                actor = WhoAiActor(id = m.castId.toIntOrNull(), name = m.name, note = "${m.likeness} %", profilePath = m.photoUrl),
                character = role?.let { WhoAiCharacter(it) },
                model = "local",
            )
        }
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

    companion object {
        const val MAX_AI_WIDTH = 640
        const val AUTO_PAUSE_DELAY_MS = 300L
    }
}
