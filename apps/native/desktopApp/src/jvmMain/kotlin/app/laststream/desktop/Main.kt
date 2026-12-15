package app.laststream.desktop

import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Window
import androidx.compose.ui.window.application
import androidx.compose.ui.window.rememberWindowState
import app.laststream.core.Platform
import app.laststream.core.createAppGraph
import app.laststream.ui.App
import java.io.File

/**
 * Point d'entrée bureau (Windows, macOS, Linux). `-Dlaststream.demo=true` démarre en mode démo (films libres, sans
 * compte) ; sinon le graphe réel de l'API de prod, et « Essayer la démo » reste proposé sur l'écran de connexion.
 */
fun main() {
    val demo = System.getProperty("laststream.demo")?.toBoolean() == true
    val graph = createAppGraph(null)
    val images = imageCacheDir()
    application {
        Window(onCloseRequest = ::exitApplication, title = "Laststream", state = rememberWindowState(width = 1440.dp, height = 900.dp)) {
            // Échap ne ferme pas la fenêtre (onExit null) : il revient en arrière, comme sur le web.
            App(Platform.Desktop, graph, demo = demo, imageCacheDir = images)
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
