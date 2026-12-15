package app.laststream.core.data

import android.content.Context
import android.os.Environment
import java.io.File
import java.io.FileOutputStream
import java.io.IOException

/** Dossier privé de l'app (films externes de l'app si disponibles, sinon mémoire interne) : rien à autoriser. */
class AndroidDownloadStore(private val dir: File) : DownloadStore {
    private fun file(name: String) = File(dir, name)

    override fun size(name: String): Long = file(name).takeIf { it.isFile }?.length() ?: 0L

    override fun append(name: String, bytes: ByteArray, len: Int) {
        dir.mkdirs()
        try {
            FileOutputStream(file(name), true).use { it.write(bytes, 0, len) }
        } catch (e: IOException) {
            throw DownloadStoreException(if (dir.usableSpace < len) "store_full" else "store_failed", e)
        }
    }

    override fun truncate(name: String) {
        if (file(name).isFile) FileOutputStream(file(name), false).close()
    }

    override fun remove(name: String) {
        file(name).delete()
    }

    override fun pathOf(name: String): String = file(name).absolutePath

    override fun usage(): Pair<Long, Long?> = (dir.listFiles()?.filter { it.isFile }?.sumOf { it.length() } ?: 0L) to dir.usableSpace.takeIf { it > 0 }
}

actual fun platformDownloadStore(context: Any?): DownloadStore {
    val ctx = context as? Context ?: throw IllegalArgumentException("createAppGraph attend le Context Android")
    val dir = ctx.getExternalFilesDir(Environment.DIRECTORY_MOVIES) ?: File(ctx.filesDir, "downloads")
    return AndroidDownloadStore(dir)
}
