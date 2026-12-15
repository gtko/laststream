package app.laststream.android

import android.app.UiModeManager
import android.content.res.Configuration
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import app.laststream.core.Platform
import app.laststream.player.PlayerAndroid
import app.laststream.ui.App

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Lecteur mpv : Context applicatif pour createPlayerEngine() et préchauffage en arrière-plan (sans effet ensuite).
        PlayerAndroid.init(this)
        val ui = getSystemService(UiModeManager::class.java)
        val tv = ui?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION ||
            packageManager.hasSystemFeature("android.software.leanback")
        setContent { App(if (tv) Platform.AndroidTv else Platform.AndroidPhone) }
    }
}
