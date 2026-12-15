package app.laststream.core.data

import java.io.File
import java.io.FileOutputStream
import java.io.IOException

/** Fichiers des téléchargements dans un dossier du système de fichiers (bureau, et Android via son dossier privé). */
class FileDownloadStore(private val dir: File) : DownloadStore {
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

    override fun usage(): Pair<Long, Long?> {
        val used = dir.listFiles()?.filter { it.isFile }?.sumOf { it.length() } ?: 0L
        return used to (dir.takeIf { it.exists() } ?: dir.parentFile)?.usableSpace?.takeIf { it > 0 }
    }

    companion object {
        /** `%LOCALAPPDATA%\Laststream\Downloads` sous Windows, `~/.laststream/downloads` ailleurs. */
        fun defaultDir(
            osName: String = System.getProperty("os.name").orEmpty(),
            localAppData: String? = System.getenv("LOCALAPPDATA"),
            home: String = System.getProperty("user.home").orEmpty(),
        ): File =
            if (osName.startsWith("Windows", ignoreCase = true) && !localAppData.isNullOrBlank()) File(File(localAppData, "Laststream"), "Downloads")
            else File(File(home, ".laststream"), "downloads")
    }
}

actual fun platformDownloadStore(context: Any?): DownloadStore = FileDownloadStore(FileDownloadStore.defaultDir())
