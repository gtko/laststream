package app.laststream.player.mpv

import com.sun.jna.Library
import com.sun.jna.Native
import java.io.File

internal enum class DesktopOs { Windows, MacOs, Linux;
    companion object {
        fun current(osName: String = System.getProperty("os.name").orEmpty()): DesktopOs {
            val name = osName.lowercase()
            return when {
                name.startsWith("windows") -> Windows
                name.startsWith("mac") || name.contains("darwin") -> MacOs
                else -> Linux
            }
        }
    }
}

/**
 * Chargement de libmpv : d'abord à côté de l'app (ressources du paquet Compose Desktop, dossier de l'exécutable), puis
 * par le chargeur du système. Le résultat est mémorisé : une seule tentative par processus.
 */
internal object MpvLoader {
    /** Noms de fichier de libmpv (API 2.x), du plus probable au moins probable. */
    fun libraryNames(os: DesktopOs): List<String> = when (os) {
        // Builds shinchiro / zhongfly : libmpv-2.dll ; builds MSYS2 et anciens : mpv-2.dll.
        DesktopOs.Windows -> listOf("libmpv-2.dll", "mpv-2.dll")
        DesktopOs.MacOs -> listOf("libmpv.2.dylib", "libmpv.dylib")
        DesktopOs.Linux -> listOf("libmpv.so.2", "libmpv.so")
    }

    /**
     * Dossiers où chercher libmpv avant le système, dans l'ordre :
     *  - `laststream.mpv.dir` (réglage de dépannage ou de test) ;
     *  - `compose.application.resources.dir` : ressources du paquet (voir la tâche `stageLibmpv` de desktopApp) ;
     *  - le dossier de l'exécutable du lanceur jpackage (`jpackage.app-path`) et son voisin `app/` ;
     *  - le dossier de travail (lancement en développement) ;
     *  - macOS : Homebrew (/opt/homebrew/lib, /usr/local/lib), que dlopen ne parcourt pas toujours.
     */
    fun searchDirs(os: DesktopOs, props: (String) -> String? = System::getProperty): List<File> = buildList {
        props("laststream.mpv.dir")?.let { add(File(it)) }
        props("compose.application.resources.dir")?.let { add(File(it)) }
        props("jpackage.app-path")?.let { File(it).absoluteFile.parentFile }?.let { dir ->
            add(dir)
            add(File(dir, "app"))
        }
        props("user.dir")?.let { add(File(it)) }
        if (os == DesktopOs.MacOs) {
            add(File("/opt/homebrew/lib"))
            add(File("/usr/local/lib"))
        }
    }.distinctBy { it.absolutePath }

    /** Candidats à essayer : chemins absolus existants puis noms nus (chargeur du système). */
    fun candidates(os: DesktopOs, dirs: List<File>, exists: (File) -> Boolean = File::isFile): List<String> {
        val names = libraryNames(os)
        val local = dirs.flatMap { dir -> names.map { File(dir, it) } }.filter(exists).map { it.absolutePath }
        return local + names
    }

    private val options = mapOf(Library.OPTION_STRING_ENCODING to "UTF-8")

    /** Bibliothèque chargée, ou raison de l'échec (message lisible). */
    val loaded: Result<MpvLib> by lazy { load() }

    private fun load(): Result<MpvLib> {
        val os = DesktopOs.current()
        val errors = mutableListOf<String>()
        for (candidate in candidates(os, searchDirs(os))) {
            try {
                val lib = Native.load(candidate, MpvLib::class.java, options)
                val version = lib.mpv_client_api_version()
                if (version < Mpv.MIN_API_VERSION) {
                    errors += "$candidate : API ${version shr 16}.${version and 0xffff} trop ancienne"
                    continue
                }
                return Result.success(lib)
            } catch (error: UnsatisfiedLinkError) {
                errors += "$candidate : ${error.message?.lineSequence()?.firstOrNull()}"
            }
        }
        return Result.failure(UnsatisfiedLinkError("libmpv introuvable (${errors.joinToString(" ; ")})"))
    }
}
