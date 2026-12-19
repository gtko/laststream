package app.laststream.ui.screens.player

import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import java.io.File

/**
 * Android : l'extrait est copié dans la galerie (Films/Laststream, MediaStore, sans permission depuis Android 10), puis la
 * feuille de partage du système le propose aux applis (messagerie, réseaux). Le presse-papiers reçoit le lien du fichier.
 */
internal class AndroidClipSharer(private val ctx: Context) : ClipSharer {
    override fun share(path: String, text: String): Boolean = runCatching {
        val uri = publish(File(path)) ?: return false
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "video/x-matroska"
            putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_TEXT, text)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        ctx.startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    }.getOrDefault(false)

    override fun reveal(path: String): Boolean = runCatching {
        val uri = publish(File(path)) ?: return false
        ctx.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "video/*").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    }.getOrDefault(false)

    override fun copy(text: String): Boolean = runCatching {
        val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        cm.setPrimaryClip(ClipData.newPlainText("Laststream", text))
        true
    }.getOrDefault(false)

    private val published = mutableMapOf<String, Uri>()

    /** Copie dans MediaStore (une fois par fichier) ; null avant Android 10 ou en cas d'échec. */
    private fun publish(file: File): Uri? {
        published[file.path]?.let { return it }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || !file.exists()) return null
        val values = ContentValues().apply {
            put(MediaStore.Video.Media.DISPLAY_NAME, file.name)
            put(MediaStore.Video.Media.MIME_TYPE, "video/x-matroska")
            put(MediaStore.Video.Media.RELATIVE_PATH, "Movies/Laststream")
        }
        val uri = ctx.contentResolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values) ?: return null
        ctx.contentResolver.openOutputStream(uri)?.use { out -> file.inputStream().use { it.copyTo(out) } } ?: return null
        published[file.path] = uri
        return uri
    }
}

@Composable
internal actual fun rememberClipSharer(): ClipSharer {
    val ctx = LocalContext.current
    return remember(ctx) { AndroidClipSharer(ctx.applicationContext) }
}
