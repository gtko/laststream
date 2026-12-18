package app.laststream.ui.screens.player

import android.content.ActivityNotFoundException
import android.provider.OpenableColumns
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.io.InputStream

/** mpv reçoit un chemin privé. Le nom fourni par le gestionnaire de documents ne sert qu'au choix de l'extension. */
internal fun copySubtitle(dir: File, name: String, input: InputStream, limit: Int = 8 * 1024 * 1024): File? {
    if (!subtitleFileName(name)) return null
    dir.mkdirs()
    val file = File.createTempFile("sub-", "." + name.substringAfterLast('.').lowercase(), dir)
    var complete = false
    try {
        var total = 0
        file.outputStream().use { out ->
            val bytes = ByteArray(8192)
            while (true) {
                val n = input.read(bytes)
                if (n < 0) break
                if (n == 0 || n > limit - total) return null
                out.write(bytes, 0, n)
                total += n
            }
        }
        complete = total > 0
        return file.takeIf { complete }
    } finally {
        if (!complete) file.delete()
    }
}

private fun copyPickedSubtitle(context: android.content.Context, uri: android.net.Uri): File? {
    val resolver = context.contentResolver
    val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
        ?.use { if (it.moveToFirst()) it.getString(0) else null } ?: return null
    val dir = context.cacheDir.resolve("subtitles")
    val expiry = System.currentTimeMillis() - 86_400_000L
    dir.listFiles()?.filter { it.lastModified() < expiry }?.forEach { it.delete() }
    return resolver.openInputStream(uri)?.use { copySubtitle(dir, name, it) }
}

@Composable
internal actual fun rememberSubtitlePicker(onPicked: (String) -> Unit): () -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val pending = remember(onPicked) { mutableStateOf<((String) -> Unit)?>(null) }
    fun failed() = Toast.makeText(context, "Impossible d’ouvrir ce fichier de sous-titres.", Toast.LENGTH_SHORT).show()
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        val receive = pending.value
        pending.value = null
        if (uri == null || receive == null) return@rememberLauncherForActivityResult
        scope.launch {
            val file = runCatching { withContext(Dispatchers.IO) { copyPickedSubtitle(context, uri) } }
                .onFailure { if (it is CancellationException) throw it }
                .getOrNull()
            if (file != null) receive(file.absolutePath) else failed()
        }
    }
    return {
        pending.value = onPicked
        try {
            picker.launch(arrayOf("*/*"))
        } catch (_: ActivityNotFoundException) {
            pending.value = null
            failed()
        }
    }
}
