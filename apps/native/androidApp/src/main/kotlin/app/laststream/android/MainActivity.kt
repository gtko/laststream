package app.laststream.android

import android.app.UiModeManager
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.graphics.Color
import android.os.Bundle
import android.view.KeyEvent
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.CompositionLocalProvider
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import app.laststream.core.Platform
import app.laststream.core.createAppGraph
import app.laststream.core.model.PhoneKey
import app.laststream.player.PlayerAndroid
import app.laststream.ui.App
import app.laststream.ui.screens.settings.LocalAppVersion
import app.laststream.ui.shell.AppLifecycle
import app.laststream.ui.shell.KeyPresser

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Interface d'un bord à l'autre (imposé dès Android 15), icônes système claires sur le fond sombre.
        enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
        // Lecteur mpv : Context applicatif pour createPlayerEngine() et préchauffage en arrière-plan (sans effet ensuite).
        PlayerAndroid.init(this)
        val ui = getSystemService(UiModeManager::class.java)
        val tv = ui?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION ||
            packageManager.hasSystemFeature("android.software.leanback")
        // Graphe réel (API de prod), un par processus : il survit aux recréations de l'activité.
        val platform = if (tv) Platform.AndroidTv else Platform.AndroidPhone
        val graph = GraphStore.get(applicationContext, platform)
        val version = packageManager.getPackageInfo(packageName, 0).versionName.orEmpty()
        val images = cacheDir.resolve("images").absolutePath
        setContent {
            CompositionLocalProvider(LocalAppVersion provides version) { App(
                platform = platform,
                graph = graph,
                onExit = { finish() },
                // Retour reçu sans élément focalisé (toucher) : même logique que la touche Retour de la télécommande.
                systemBack = { onBack -> BackHandler(onBack = onBack) },
                imageCacheDir = images,
                keyPresser = KeyPresser(::pressKey),
                onFullscreen = { on -> if (!tv) phoneFullscreen(on) },
            ) }
        }
    }

    /** Lecture sur téléphone : à l'horizontale, sans barres (un glissement depuis le bord les ramène un instant). */
    private fun phoneFullscreen(on: Boolean) {
        val bars = WindowCompat.getInsetsController(window, window.decorView)
        bars.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        if (on) bars.hide(WindowInsetsCompat.Type.systemBars()) else bars.show(WindowInsetsCompat.Type.systemBars())
        requestedOrientation = if (on) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_FULL_USER
    }

    /** Touche demandée par un téléphone : elle suit le même chemin que celles de la télécommande. */
    private fun pressKey(key: PhoneKey) {
        val code = when (key) {
            PhoneKey.Up -> KeyEvent.KEYCODE_DPAD_UP
            PhoneKey.Down -> KeyEvent.KEYCODE_DPAD_DOWN
            PhoneKey.Left -> KeyEvent.KEYCODE_DPAD_LEFT
            PhoneKey.Right -> KeyEvent.KEYCODE_DPAD_RIGHT
            PhoneKey.Ok -> KeyEvent.KEYCODE_DPAD_CENTER
            PhoneKey.Back -> KeyEvent.KEYCODE_BACK
        }
        dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, code))
        dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_UP, code))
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
        graph ?: createAppGraph(context, platform, AndroidUpdateHost(context)).also { graph = it }
}
