package app.laststream.desktop

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.awt.ComposeWindow
import app.laststream.core.demo.DemoGraph
import app.laststream.core.repo.AppGraph
import app.laststream.ui.design.PerfProbe
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking

/**
 * Mode mesure de l'app de bureau (apps/native/docs/performance.md, job `perf` de native-ci) ; inactif par défaut.
 *
 *  - `-Dlaststream.perf=true` : écrit sur la sortie standard une ligne `laststream-perf <repère> <ms>` à la première image
 *    (`first-frame`) et à la première image de l'accueil rempli (`home`), en millisecondes depuis le lancement du
 *    processus. Le script scripts/perf/desktop-startup.mjs lance la vraie distribution et lit ces lignes.
 *  - `-Dlaststream.demo=home` : démo déjà connectée, profil choisi : l'app s'ouvre directement sur l'accueil.
 *  - `-Dcompose.aot.training-run=true` (posé par Compose pendant la création de l'archive AppCDS) : ouvre l'accueil de
 *    la démo, attend qu'il soit dessiné puis quitte, pour que l'archive contienne les classes du démarrage réel.
 */
internal object DesktopPerf {
    private val enabled = System.getProperty("laststream.perf")?.toBoolean() == true
    val training = System.getProperty("compose.aot.training-run")?.toBoolean() == true
    private val processStart = ProcessHandle.current().info().startInstant().orElse(null)

    /** Démarrage direct sur l'accueil de la démo (mesure, entraînement AppCDS). */
    val homeDemo = training || System.getProperty("laststream.demo") == "home"

    /** Repère de temps (mode mesure) ou fin de l'entraînement AppCDS une fois l'accueil dessiné. */
    var onHomeShown: (() -> Unit)? = null

    fun install() {
        if (!enabled && !training) return
        PerfProbe.onMark = { name ->
            mark(name)
            if (name == "home") onHomeShown?.invoke()
        }
    }

    fun mark(name: String) {
        if (!enabled) return
        val ms = processStart?.let { System.currentTimeMillis() - it.toEpochMilli() } ?: -1
        println("laststream-perf $name $ms")
        System.out.flush()
    }

    fun info(name: String, value: String) {
        if (!enabled) return
        println("laststream-perf-info $name $value")
        System.out.flush()
    }

    /** Graphe de démo connecté sur son premier profil (pas de réseau). */
    fun signedInDemo(): AppGraph = DemoGraph().also { g ->
        runBlocking {
            g.auth.signIn("", "")
            g.auth.selectProfile("p1")
        }
    }
}

/**
 * Émet `first-frame` une fois la première image de la fenêtre dessinée, puis le moteur de rendu de Skiko
 * (`render-api OPENGL|DIRECT3D|METAL|SOFTWARE…` : un repli logiciel sur un vrai PC est un problème de pilote).
 */
@Composable
internal fun FirstFrameMark(window: ComposeWindow, onRenderApi: (String) -> Unit) {
    LaunchedEffect(Unit) {
        // La première attente reprend au début de la première image, la seconde quand elle est dessinée.
        withFrameNanos { }
        withFrameNanos { }
        DesktopPerf.mark("first-frame")
        val api = window.renderApi.name
        DesktopPerf.info("render-api", api)
        onRenderApi(renderApiLabel(api))
    }
}

/** Libellé de « Réglages › À propos » pour un moteur de Skiko (GraphicsApi). */
internal fun renderApiLabel(api: String): String = when {
    api.startsWith("SOFTWARE") -> "Logiciel ($api) : pas d'accélération GPU"
    api == "DIRECT3D" -> "Direct3D 12 (GPU)"
    api == "OPENGL" -> "OpenGL (GPU)"
    api == "METAL" -> "Metal (GPU)"
    api == "ANGLE" -> "ANGLE (GPU)"
    api == "VULKAN" -> "Vulkan (GPU)"
    else -> api
}

/** Entraînement AppCDS : quitte 3 s après l'affichage de l'accueil (le temps de charger ses animations). */
@Composable
internal fun TrainingExit(exit: () -> Unit) {
    if (!DesktopPerf.training) return
    var homeShown by remember { mutableStateOf(false) }
    DisposableEffect(Unit) {
        DesktopPerf.onHomeShown = { homeShown = true }
        onDispose { DesktopPerf.onHomeShown = null }
    }
    LaunchedEffect(homeShown) {
        // Garde-fou : jamais plus de 60 s, même si l'accueil ne s'affiche pas.
        delay(if (homeShown) 3_000 else 60_000)
        exit()
    }
}
