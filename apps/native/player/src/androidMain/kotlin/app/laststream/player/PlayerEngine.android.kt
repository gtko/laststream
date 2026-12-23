package app.laststream.player

import android.view.SurfaceHolder
import android.view.SurfaceView
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView

/**
 * Lecteur libmpv. [PlayerAndroid.init] doit avoir été appelé avant (MainActivity) : sinon IllegalStateException.
 * Chaque lecteur garde une instance mpv jusqu'à [PlayerEngine.release] (qui la rend en réserve pour le suivant).
 */
actual fun createPlayerEngine(): PlayerEngine = MpvEngine()

/**
 * Image de mpv dans un `SurfaceView` (décodage MediaCodec rendu sans copie), sous l'interface Compose : le `SurfaceView` perce
 * la fenêtre, tout ce que Compose dessine après lui (commandes, sous-titres de l'interface) reste au-dessus. Rien d'opaque ne
 * doit être dessiné PAR-DESSUS cette zone par un parent.
 *
 * - création de la surface : attachée à mpv (fil `mpv-cmd`) ; changement de taille : `android-surface-size` ;
 * - destruction (app en arrière-plan, composable retiré) : sortie vidéo coupée et surface détachée avant de rendre la main,
 *   et lecture mise en pause (pas de son d'une vidéo qu'on ne voit plus) ; l'image dans l'image garde sa surface ;
 * - écran gardé allumé pendant la lecture seulement (`keepScreenOn` de la vue, sans toucher à la fenêtre de l'activité).
 */
@Composable
actual fun VideoSurface(engine: PlayerEngine, modifier: Modifier) {
    val mpv = engine as? MpvEngine
    if (mpv == null) {
        Box(modifier.background(Color.Black))
        return
    }
    val context = LocalContext.current
    val view = remember(mpv) {
        SurfaceView(context).apply {
            holder.addCallback(object : SurfaceHolder.Callback {
                override fun surfaceCreated(holder: SurfaceHolder) = mpv.onSurfaceCreated(holder.surface)
                override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
                    mpv.onSurfaceChanged(width, height)
                    mpv.sampler = SurfaceSampler(holder.surface, width, height)
                }
                override fun surfaceDestroyed(holder: SurfaceHolder) {
                    mpv.sampler = null
                    if (!mpv.state.value.paused) mpv.setPaused(true)
                    mpv.onSurfaceDestroyed()
                }
            })
        }
    }
    LaunchedEffect(mpv) {
        mpv.state.collect { s ->
            val on = !s.paused
            if (view.keepScreenOn != on) view.keepScreenOn = on
        }
    }
    DisposableEffect(mpv) {
        onDispose { view.keepScreenOn = false }
    }
    AndroidView(factory = { view }, modifier = modifier)
}
