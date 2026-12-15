package app.laststream.core.data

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
