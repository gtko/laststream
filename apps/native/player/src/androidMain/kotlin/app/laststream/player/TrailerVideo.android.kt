package app.laststream.player

import android.annotation.SuppressLint
import android.graphics.Color
import android.os.Handler
import android.os.Looper
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView

/** Android : le lecteur mpv lit les fichiers directs ; une page YouTube s'ouvre dans l'app YouTube officielle. */
actual fun createTrailerEngine(): PlayerEngine = MpvEngine()

actual fun trailerEngineReadsYoutube(): Boolean = false

/** Android : YouTube s'ouvre dans l'app officielle, rien à préparer. */
actual suspend fun prepareYoutubeSupport(): Boolean = false

/** Vue web du système (Android TV comprise) : lecteur YouTube intégré ou balise vidéo, comme le web. */
actual fun ambientSupported(source: AmbientSource): Boolean = true

/** Pont JavaScript → interface : états de la page, renvoyés sur le fil principal. */
private class AmbientBridge(private val onState: (String) -> Unit) {
    private val main = Handler(Looper.getMainLooper())

    @JavascriptInterface
    fun state(s: String) {
        main.post { onState(s) }
    }
}

/**
 * Aperçu dans une vue web dessinée dans l'arbre Compose (pas de `SurfaceView` : voile, textes et fondus passent
 * par-dessus) ; ni focus ni toucher (la télécommande reste sur l'interface), détruite avec le composable.
 */
@SuppressLint("SetJavaScriptEnabled", "ClickableViewAccessibility")
@Composable
actual fun AmbientVideo(source: AmbientSource, playing: Boolean, muted: Boolean, onStatus: (AmbientStatus) -> Unit, modifier: Modifier) {
    val context = LocalContext.current
    val status = rememberUpdatedState(onStatus)
    val web = remember(source) {
        WebView(context).apply {
            setBackgroundColor(Color.BLACK)
            isFocusable = false
            isFocusableInTouchMode = false
            isClickable = false
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
            setOnTouchListener { _, _ -> true }
            settings.javaScriptEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.domStorageEnabled = true
            webChromeClient = WebChromeClient()
            addJavascriptInterface(AmbientBridge { s -> AmbientHtml.status(s)?.let { status.value(it) } }, "Ls")
            loadDataWithBaseURL(AmbientHtml.ORIGIN, AmbientHtml.page(source, muted), "text/html", "utf-8", null)
        }
    }
    DisposableEffect(web) {
        onDispose {
            web.stopLoading()
            web.removeJavascriptInterface("Ls")
            web.loadUrl("about:blank")
            web.destroy()
        }
    }
    LaunchedEffect(web, playing) {
        if (playing) web.onResume() else web.onPause()
        web.evaluateJavascript(if (playing) "lsPlay()" else "lsPause()", null)
    }
    LaunchedEffect(web, muted) { web.evaluateJavascript("lsMute($muted)", null) }
    BoxWithConstraints(modifier.clipToBounds()) {
        val r = AmbientFit.cover(maxWidth.value, maxHeight.value, center = false)
        Box(Modifier.offset(r[0].dp, r[1].dp).requiredSize(r[2].dp, r[3].dp).align(Alignment.TopStart)) {
            AndroidView(factory = { web }, modifier = Modifier.matchParentSize())
        }
    }
}
