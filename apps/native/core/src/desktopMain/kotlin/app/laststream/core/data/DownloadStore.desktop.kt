package app.laststream.core.data

import java.io.BufferedOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.IOException

/** Fichiers des téléchargements dans un dossier du système de fichiers (bureau). */
class FileDownloadStore(private val dir: File) : StreamedDownloadStore {
    private fun file(name: String) = File(dir, sanitizeDownloadName(name))

    private fun storeError(e: IOException, needed: Int = 0): DownloadStoreException {
        val free = existingAncestor(dir)?.usableSpace ?: 0L
        return DownloadStoreException(if (needed > 0 && free < needed) "store_full" else "store_failed", e)
    }

    override fun size(name: String): Long = file(name).takeIf { it.isFile }?.length() ?: 0L

    override fun append(name: String, bytes: ByteArray, len: Int) {
        dir.mkdirs()
        try {
            FileOutputStream(file(name), true).use { it.write(bytes, 0, len) }
        } catch (e: IOException) {
            throw storeError(e, len)
        }
    }

    override fun open(name: String): DownloadSink {
        dir.mkdirs()
        val out = try {
            BufferedOutputStream(FileOutputStream(file(name), true), WRITE_BUFFER_BYTES)
        } catch (e: IOException) {
            throw storeError(e)
        }
        return object : DownloadSink {
            override fun append(bytes: ByteArray, len: Int) {
                try {
                    out.write(bytes, 0, len)
                } catch (e: IOException) {
                    throw storeError(e, len)
                }
            }

            override fun close() {
                try {
                    out.close()
                } catch (e: IOException) {
                    throw storeError(e)
                }
            }
        }
    }

    override fun truncate(name: String) {
        val target = file(name)
        if (!target.isFile) return
        try {
            FileOutputStream(target, false).close()
        } catch (e: IOException) {
            throw storeError(e)
        }
    }

    override fun remove(name: String) {
        file(name).delete()
    }

    override fun pathOf(name: String): String = file(name).absolutePath

    override fun usage(): Pair<Long, Long?> {
        val used = dir.listFiles()?.filter { it.isFile }?.sumOf { it.length() } ?: 0L
        val free = existingAncestor(dir)?.usableSpace?.takeIf { it > 0 }
        return used to free
    }

    companion object {
        private const val WRITE_BUFFER_BYTES = 256 * 1024

        private fun existingAncestor(start: File): File? =
            generateSequence(start) { it.parentFile }.firstOrNull { it.exists() }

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
