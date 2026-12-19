package app.laststream.ui.screens.trailer

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import app.laststream.core.model.ExternalTarget
import app.laststream.core.model.TrailerDevice

/**
 * Android : l'app YouTube officielle (YouTube pour Android TV, puis Fire TV, puis l'app du téléphone), puis le site dans
 * le navigateur. Une cible absente (aucune app pour l'ouvrir) passe à la suivante.
 */
private class AndroidTrailerOpener(private val context: Context) : TrailerOpener {
    override val device: TrailerDevice =
        if (context.packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK)) TrailerDevice.Tv else TrailerDevice.Phone

    override fun open(targets: List<ExternalTarget>): Boolean = targets.any { t ->
        runCatching {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(t.uri)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            t.pkg?.let { intent.setPackage(it) }
            context.startActivity(intent)
        }.isSuccess
    }
}

@Composable
internal actual fun rememberPlatformTrailerOpener(): TrailerOpener {
    val context = LocalContext.current
    return remember(context) { AndroidTrailerOpener(context) }
}
