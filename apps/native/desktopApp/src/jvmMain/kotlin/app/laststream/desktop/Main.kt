package app.laststream.desktop

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.WindowPlacement
import app.laststream.ui.screens.player.LocalWindowControls
import app.laststream.ui.screens.player.WindowControls
import app.laststream.ui.screens.settings.LocalAppVersion
import androidx.compose.ui.window.Window
import androidx.compose.ui.window.application
import androidx.compose.ui.window.rememberWindowState
import app.laststream.core.Platform
import app.laststream.core.createAppGraph
import app.laststream.player.LocalSkiaDirectContextProvider
import app.laststream.player.findSkiaDirectContext
import app.laststream.ui.App
import app.laststream.ui.screens.settings.LocalRenderInfo
import java.io.File

/**
 * Point d'entrée bureau (Windows, macOS, Linux). `-Dlaststream.demo=true` démarre en mode démo (films libres, sans
 * compte) ; sinon le graphe réel de l'API de prod, et « Essayer la démo » reste proposé sur l'écran de connexion.
 */
/** Version affichée dans Réglages › À propos (celle du paquet). */
private val APP_VERSION = System.getProperty("jpackage.app-version") ?: "2.0.0-native"

fun main() {
    // Active OpenGL sur Windows (si non forcé autrement) pour le rendu vidéo GPU zéro copie de libmpv.
    if (System.getProperty("skiko.renderApi") == null &&
        System.getProperty("os.name", "").lowercase().startsWith("windows")
    ) {
        System.setProperty("skiko.renderApi", "OPENGL")
    }
    DesktopPerf.install()
    val demo = System.getProperty("laststream.demo")?.toBoolean() == true
    // Mesures et entraînement AppCDS (DesktopPerf) : démo déjà connectée, ouverte sur l'accueil.
    val graph = if (DesktopPerf.homeDemo) DesktopPerf.signedInDemo() else createAppGraph(null, updateHost = WindowsUpdateHost.ofInstalledApp())
    val images = imageCacheDir()
    application {
        val state = rememberWindowState(width = 1440.dp, height = 900.dp)
        Window(onCloseRequest = ::exitApplication, title = "Laststream", state = state, icon = painterResource("laststream-icon.png")) {
            var renderInfo by remember { mutableStateOf<String?>(null) }
            FirstFrameMark(window) { renderInfo = it }
            TrainingExit(::exitApplication)
            // Plein écran du lecteur (bouton et double-clic) : bascule la fenêtre entière.
            val controls = remember(state) {
                object : WindowControls {
                    override val isFullscreen get() = state.placement == WindowPlacement.Fullscreen
                    override fun toggleFullscreen() {
                        state.placement = if (isFullscreen) WindowPlacement.Floating else WindowPlacement.Fullscreen
                    }
                }
            }
            CompositionLocalProvider(
                LocalWindowControls provides controls,
                LocalAppVersion provides APP_VERSION,
                LocalRenderInfo provides renderInfo,
                LocalSkiaDirectContextProvider provides { findSkiaDirectContext(window) },
            ) {
                // Échap ne ferme pas la fenêtre (onExit null) : il revient en arrière, comme sur le web.
                App(Platform.Desktop, graph, demo = demo, imageCacheDir = images, keyPresser = remember(window) { WindowKeyPresser(window) })
            }
        }
    }
}

/** Cache disque des images : dossier de cache de l'utilisateur, propre à chaque système. */
private fun imageCacheDir(): String {
    val os = System.getProperty("os.name").lowercase()
    val home = System.getProperty("user.home")
    val base = when {
        os.startsWith("windows") -> System.getenv("LOCALAPPDATA")?.let { File(it, "Laststream") } ?: File(home, "AppData/Local/Laststream")
        os.startsWith("mac") -> File(home, "Library/Caches/Laststream")
        else -> File(System.getenv("XDG_CACHE_HOME") ?: "$home/.cache", "laststream")
    }
    return File(base, "images").absolutePath
}
