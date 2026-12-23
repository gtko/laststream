package app.laststream.core.data

/** Flux d'écriture ouvert pour un transfert : évite de rouvrir et fermer le fichier à chaque morceau. */
interface DownloadSink {
    fun append(bytes: ByteArray, len: Int)
    fun close()
}

/**
 * Fichiers des téléchargements sur la plateforme (downloads/types.ts `DownloadStore`) : Android, dossier privé de l'app ;
 * bureau, dossier « Laststream/Téléchargements » de l'utilisateur. Écriture en ajout à la fin (reprise par `Range`).
 */
interface DownloadStore {
    /** Octets déjà écrits pour [name] (0 si absent) : point de reprise. */
    fun size(name: String): Long
    /** Ajoute [len] octets de [bytes] à la fin du fichier [name] (créé au besoin). Lève si le stockage est plein. */
    fun append(name: String, bytes: ByteArray, len: Int)
    /** Vide le fichier (le serveur a renvoyé le fichier entier au lieu de la suite). */
    fun truncate(name: String)
    fun remove(name: String)
    /** Chemin absolu lisible par le lecteur natif. */
    fun pathOf(name: String): String
    /** Octets occupés et espace libre de l'appareil (null si inconnu). */
    fun usage(): Pair<Long, Long?>
}

/** Magasin capable de garder un flux d'écriture ouvert pendant tout un transfert (disque bureau / Android). */
interface StreamedDownloadStore : DownloadStore {
    fun open(name: String): DownloadSink
}

private val UNSAFE_FILE_CHARS = Regex("[^A-Za-z0-9._-]")
private val WINDOWS_RESERVED_NAMES = setOf(
    "CON", "PRN", "AUX", "NUL",
    "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
    "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
)

/** Nom de fichier sûr pour Windows et Android : sans séparateur, caractère interdit ni nom de périphérique réservé. */
fun sanitizeDownloadName(name: String): String {
    val clean = name.replace(UNSAFE_FILE_CHARS, "_").trimStart('.').trimEnd('.', ' ')
    if (clean.isEmpty()) return "download.mkv"
    val stem = clean.substringBefore('.').uppercase()
    return if (stem in WINDOWS_RESERVED_NAMES) "dl_$clean" else clean
}

/** Stockage de la plateforme : `context` Android, ou null sur bureau. */
expect fun platformDownloadStore(context: Any?): DownloadStore

/** Écriture impossible : [code] vaut `store_full` (stockage plein) ou `store_failed`. */
class DownloadStoreException(val code: String, cause: Throwable? = null) : Exception(code, cause)

/** Stockage en mémoire (tests, et repli quand la plateforme n'en fournit pas). */
class MemoryDownloadStore : DownloadStore {
    private val files = mutableMapOf<String, ByteArray>()

    override fun size(name: String): Long = files[name]?.size?.toLong() ?: 0L
    override fun append(name: String, bytes: ByteArray, len: Int) {
        files[name] = (files[name] ?: ByteArray(0)) + bytes.copyOf(len)
    }
    override fun truncate(name: String) {
        files[name] = ByteArray(0)
    }
    override fun remove(name: String) {
        files.remove(name)
    }
    override fun pathOf(name: String): String = "memory://$name"
    override fun usage(): Pair<Long, Long?> = files.values.sumOf { it.size.toLong() } to null
}
