package app.laststream.ui.screens.player

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.laststream.core.i18n.WhoStrings
import app.laststream.core.model.faces.CastFace
import app.laststream.core.model.faces.FaceAnalysis
import app.laststream.core.model.faces.FaceEvent
import app.laststream.core.model.faces.FaceTitle
import app.laststream.core.repo.FaceRepository
import app.laststream.core.repo.Settings
import app.laststream.player.PlayerEngine
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeout

/**
 * « Qui est à l'écran ? » au lecteur (web : player/sessionWho.ts) : capture de l'image en pause, analyse sur l'appareil,
 * résultat affiché par-dessus l'image (points du scan, cadres, panneau à gauche). Une analyse à la fois ; la reprise de la
 * lecture ou un déplacement referme tout. À la fermeture du lecteur, les empreintes sont oubliées ([dispose]).
 */
@Stable
internal class WhoController(
    private val faces: FaceRepository,
    private val engine: PlayerEngine,
    private val scope: CoroutineScope,
    private val lowEnd: Boolean,
    private val settings: Settings,
) {
    /** Couche affichée (analyse en cours ou terminée). */
    var open by mutableStateOf(false); private set
    var working by mutableStateOf(false); private set
    var status by mutableStateOf(""); private set
    var analysis by mutableStateOf<FaceAnalysis?>(null); private set
    /** Visages repérés avant les empreintes : les points du scan se posent dessus. */
    var spotted by mutableStateOf<FaceEvent.Spotted?>(null); private set
    var selected by mutableIntStateOf(0); private set
    var auto by mutableStateOf(WhoLogic.autoEnabled(settings.get(WhoLogic.AUTO_KEY))); private set
    /** Dessin animé : têtes comparées aux personnages ; sans personnage reconnu, les personnages et leurs voix. */
    var animated by mutableStateOf(false); private set
    private var job: Job? = null
    private var warmJob: Job? = null
    /** Position de l'image analysée, pour refermer après un déplacement. */
    var openedAt = 0.0; private set

    val available: Boolean get() = WhoLogic.available(lowEnd, faces.supported, engine.capabilities.frameCapture)
    val autoAllowed: Boolean get() = WhoLogic.autoAllowed(auto, lowEnd, faces.supported, engine.capabilities.frameCapture)

    /** Analyse de l'image en cours (à la pause, ou à la demande). Sans moteur : rien (le panneau du casting prend le relais). */
    fun analyze(title: FaceTitle, isAnimated: Boolean = false, auto: Boolean = false) {
        if (!available) return
        job?.cancel()
        val s = WhoStrings.current
        open = true
        animated = isAnimated
        analysis = null
        spotted = null
        selected = 0
        openedAt = engine.state.value.positionSec
        status = if (isAnimated) s.lookingChars else s.looking
        working = true
        job = scope.launch { run(title.copy(animated = isAnimated), s, auto) }
    }

    private suspend fun run(title: FaceTitle, s: WhoStrings, auto: Boolean) {
        val me = currentCoroutineContext()[Job]
        val outcome = try {
            withTimeout(WhoLogic.TIMEOUT_MS) {
                val frame = engine.captureFrame(WhoLogic.FRAME_WIDTH) ?: error("no_frame")
                faces.identify(frame.jpeg, title) { ev -> if (me?.isActive != false) onEvent(ev, s) }
            }
        } catch (e: CancellationException) {
            if (!currentCoroutineContext().isActive) throw e
            null
        } catch (_: Exception) {
            null
        }
        // Une analyse remplacée ou refermée entre-temps n'écrit plus rien.
        currentCoroutineContext().ensureActive()
        // Ouverture automatique sans rien à montrer (aucun visage, aucun personnage reconnu, échec) : refermé sans bruit.
        if (auto && WhoLogic.autoCloses(outcome)) { close(); return }
        working = false
        analysis = outcome
        status = outcome?.let { WhoLogic.summary(s, it) } ?: s.failed
        selected = outcome?.matches?.indexOfFirst { it.person != null }?.coerceAtLeast(0) ?: 0
    }

    private fun onEvent(ev: FaceEvent, s: WhoStrings) {
        if (ev is FaceEvent.Spotted) spotted = ev
        status = WhoLogic.status(s, ev, faces.downloadBytes)
    }

    /** Pause qui doit lancer l'analyse automatique (lecture commencée, rien d'autre d'ouvert). */
    fun autoOnPause(paused: Boolean, started: Boolean, idle: Boolean) = paused && started && idle && !open && autoAllowed

    /** Lecture reprise ou image déplacée : l'analyse se referme. */
    fun follow(position: Double, paused: Boolean) {
        if (open && WhoLogic.closes(openedAt, position, paused)) close()
    }

    fun close() {
        job?.cancel()
        job = null
        open = false
        working = false
        analysis = null
        spotted = null
    }

    fun select(index: Int) {
        val n = analysis?.matches?.size ?: 0
        if (n > 0) selected = index.coerceIn(0, n - 1)
    }

    fun move(by: Int) {
        selected = WhoLogic.step(selected, by, analysis?.matches?.size ?: 0)
    }

    /** « Ce n'est pas la bonne personne ? » : l'acteur choisi nomme le visage et sert aux pauses suivantes. */
    fun choose(index: Int, person: CastFace) {
        val a = analysis ?: return
        val m = a.matches.getOrNull(index) ?: return
        faces.learn(person.charKey ?: person.id, m.prints)
        val updated = WhoLogic.chosen(a, index, person)
        analysis = updated
        status = WhoLogic.summary(WhoStrings.current, updated)
    }

    fun toggleAuto() {
        auto = !auto
        settings.set(WhoLogic.AUTO_KEY, if (auto) null else "0")
    }

    /** Pendant la lecture : portraits du casting préparés d'avance (si l'appareil le permet et que tout est installé). */
    fun warm(title: FaceTitle) {
        if (!autoAllowed || warmJob?.isActive == true) return
        warmJob = scope.launch {
            runCatching { if (faces.installed()) faces.warm(title) }.onFailure { if (it is CancellationException) throw it }
        }
    }

    /** Fermeture du lecteur : analyse arrêtée, empreintes oubliées. */
    fun dispose() {
        close()
        warmJob?.cancel()
        faces.forget()
    }
}
