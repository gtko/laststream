package app.laststream.desktop

import app.laststream.core.data.UpdateHost
import java.io.File
import java.security.MessageDigest
import kotlin.system.exitProcess

/** Installeur Windows de mise à jour : téléchargé dans le dossier temporaire, lancé, puis l'app se ferme pour être remplacée. */
internal class WindowsUpdateHost(
    override val installed: String,
    private val file: File = File(System.getProperty("java.io.tmpdir"), "Laststream-mise-a-jour.exe"),
    private val start: (File) -> Unit = { ProcessBuilder(it.absolutePath).start() },
    private val quit: () -> Unit = { exitProcess(0) },
) : UpdateHost {
    override val channel = "windows"

    override fun begin() = file.writeBytes(ByteArray(0))

    override fun append(bytes: ByteArray, count: Int) = file.appendBytes(bytes.copyOf(count))

    override fun sha256(): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.forEachBlock { bytes, n -> digest.update(bytes, 0, n) }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    override fun discard() {
        file.delete()
    }

    override fun launch() {
        start(file)
        quit()
    }

    companion object {
        /** Seulement dans l'app installée sous Windows : lancée par Gradle, elle n'a pas de version de paquet. */
        fun ofInstalledApp(): WindowsUpdateHost? {
            val version = System.getProperty("jpackage.app-version") ?: return null
            return if (System.getProperty("os.name").lowercase().startsWith("windows")) WindowsUpdateHost(version) else null
        }
    }
}
