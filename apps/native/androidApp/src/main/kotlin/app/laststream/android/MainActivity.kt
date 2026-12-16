package app.laststream.android

import android.app.UiModeManager
import android.content.res.Configuration
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import app.laststream.core.Platform
import app.laststream.core.createAppGraph
import app.laststream.player.PlayerAndroid
import app.laststream.ui.App
import app.laststream.ui.shell.AppLifecycle

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Lecteur mpv : Context applicatif pour createPlayerEngine() et préchauffage en arrière-plan (sans effet ensuite).
        PlayerAndroid.init(this)
        val ui = getSystemService(UiModeManager::class.java)
        val tv = ui?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION ||
            packageManager.hasSystemFeature("android.software.leanback")
        // Graphe réel (API de prod), un par processus : il survit aux recréations de l'activité.
        val platform = if (tv) Platform.AndroidTv else Platform.AndroidPhone
        val graph = GraphStore.get(applicationContext, platform)
        val images = cacheDir.resolve("images").absolutePath
        setContent {
            App(
                platform = platform,
                graph = graph,
                onExit = { finish() },
                // Retour reçu sans élément focalisé (toucher) : même logique que la touche Retour de la télécommande.
                systemBack = { onBack -> BackHandler(onBack = onBack) },
                imageCacheDir = images,
            )
        }
    }

    override fun onResume() {
        super.onResume()
        // Retour au premier plan : « Reprendre » et Ma liste sont relus (lecture sur un autre appareil entre-temps).
        AppLifecycle.onResume()
    }
}

/** Graphe réel unique du processus. */
private object GraphStore {
    private var graph: app.laststream.core.repo.AppGraph? = null
    fun get(context: android.content.Context, platform: Platform): app.laststream.core.repo.AppGraph =
        graph ?: createAppGraph(context, platform).also { graph = it }
}
