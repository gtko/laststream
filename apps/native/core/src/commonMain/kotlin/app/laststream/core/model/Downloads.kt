package app.laststream.core.model

/** Transition interdite par la machine d'états. */
class InvalidTransitionException(val from: DownloadState, val to: DownloadState) : IllegalStateException("transition interdite : $from → $to")

/**
 * Téléchargements (apps/web/src/downloads/state.ts, queue.ts, resolver.ts) : machine d'états, file réordonnable, choix
 * du flux au moment de télécharger (le lien n'est jamais gardé), lecture de `Content-Range`. Fonctions pures : l'heure
 * est passée en paramètre.
 */
object Downloads {
    const val MAX_NETWORK_RETRIES = 5
    /** Avancement publié tous les [PROGRESS_BYTES] octets écrits (et à la fin). */
    const val PROGRESS_BYTES = 1024L * 1024

    /** Transitions autorisées depuis chaque état (`Done` est terminal). */
    val TRANSITIONS: Map<DownloadState, Set<DownloadState>> = mapOf(
        DownloadState.Pending to setOf(DownloadState.Running, DownloadState.Paused),
        DownloadState.Running to setOf(DownloadState.Paused, DownloadState.Done, DownloadState.Error, DownloadState.Pending),
        DownloadState.Paused to setOf(DownloadState.Pending),
        DownloadState.Error to setOf(DownloadState.Pending),
        DownloadState.Done to emptySet(),
    )

    fun canTransition(from: DownloadState, to: DownloadState): Boolean = to in TRANSITIONS.getValue(from)

    /** Copie de [item] dans l'état [to] ; l'erreur est effacée sauf si [error] est donnée. Lève si c'est interdit. */
    fun transition(item: DownloadItem, to: DownloadState, now: Long, error: DownloadErrorCode? = null): DownloadItem {
        if (!canTransition(item.state, to)) throw InvalidTransitionException(item.state, to)
        val started = if (to == DownloadState.Running) item.startedAt ?: now else item.startedAt
        return item.copy(state = to, updatedAt = now, error = error, startedAt = started)
    }

    /** Identifiant stable : `movie:550`, `tv:1399:1:3` pour un épisode. */
    fun idOf(title: TitleSummary, season: Int?, episode: Int?): String {
        val base = (if (title.type == MediaType.Movie) "movie:" else "tv:") + title.id
        return if (season != null && episode != null) "$base:$season:$episode" else base
    }

    /** File : téléchargements non terminés, dans l'ordre choisi (à défaut, celui d'ajout). */
    fun queue(items: List<DownloadItem>): List<DownloadItem> =
        items.filter { it.state != DownloadState.Done }.sortedWith(compareBy<DownloadItem> { it.order ?: Int.MAX_VALUE }.thenBy { it.createdAt }.thenBy { it.id })

    /** Terminés, le plus récent d'abord. */
    fun finished(items: List<DownloadItem>): List<DownloadItem> =
        items.filter { it.state == DownloadState.Done }.sortedByDescending { it.updatedAt }

    /**
     * Déplace [id] d'un cran ([by] = -1 plus tôt, +1 plus tard) ou en tête ([top]) ; renvoie les éléments renumérotés,
     * ou null si rien ne bouge. Un transfert lancé n'est pas interrompu.
     */
    fun move(items: List<DownloadItem>, id: String, by: Int, top: Boolean = false): List<DownloadItem>? {
        val ids = queue(items).map { it.id }.toMutableList()
        val from = ids.indexOf(id)
        if (from < 0) return null
        val target = if (top) 0 else from + by
        if (target !in ids.indices || target == from) return null
        ids.removeAt(from)
        ids.add(target, id)
        val rank = ids.withIndex().associate { (i, v) -> v to i }
        return items.map { rank[it.id]?.let { r -> it.copy(order = r) } ?: it }
    }

    /** Téléchargements à lancer : les premiers `Pending` de la file, dans la limite de [concurrency] transferts. */
    fun toStart(items: List<DownloadItem>, concurrency: Int): List<DownloadItem> {
        val running = items.count { it.state == DownloadState.Running }
        return queue(items).filter { it.state == DownloadState.Pending }.take((concurrency - running).coerceAtLeast(0))
    }

    /** Indices du flux choisi (jamais son adresse). */
    fun matchOf(s: StreamSource): DownloadMatch = DownloadMatch(s.filename, s.sizeBytes, s.origin, s.quality, s.language)

    /**
     * Flux à télécharger parmi ceux que renvoie le titre à nouveau : même fichier, sinon même taille, sinon même source et
     * qualité, sinon le premier (le meilleur). Null s'il n'y en a aucun.
     */
    fun pick(streams: List<StreamSource>, match: DownloadMatch): StreamSource? =
        streams.firstOrNull { match.filename != null && it.filename == match.filename }
            ?: streams.firstOrNull { match.sizeBytes != null && it.sizeBytes == match.sizeBytes }
            ?: streams.firstOrNull { match.origin != null && it.origin == match.origin && it.quality == match.quality }
            ?: streams.firstOrNull()

    /** Taille totale d'un en-tête `Content-Range: bytes 0-99/1234`, null si absente ou inconnue (`*`). */
    fun totalOf(contentRange: String?): Long? =
        contentRange?.let { Regex("^bytes\\s+\\d+-\\d+/(\\d+)$", RegexOption.IGNORE_CASE).find(it.trim())?.groupValues?.get(1)?.toLongOrNull() }

    /** Début d'un `Content-Range`, null si illisible. */
    fun startOf(contentRange: String?): Long? =
        contentRange?.let { Regex("^bytes\\s+(\\d+)-", RegexOption.IGNORE_CASE).find(it.trim())?.groupValues?.get(1)?.toLongOrNull() }

    /** Nouvel essai automatique : réseau (dans la limite des essais) et lien périmé ; les autres erreurs attendent l'utilisateur. */
    fun retryable(code: DownloadErrorCode, attempts: Int): Boolean =
        (code == DownloadErrorCode.Network || code == DownloadErrorCode.LinkExpired) && attempts < MAX_NETWORK_RETRIES

    /** Nom de fichier sûr pour le stockage local : identifiant, sans séparateur ni caractère réservé. */
    fun fileNameOf(id: String, container: String?): String =
        id.replace(Regex("[^A-Za-z0-9._-]"), "_") + "." + (container?.lowercase()?.takeIf { Regex("^[a-z0-9]{2,5}$").matches(it) } ?: "mkv")

    /** Conteneur d'après le nom de fichier de la release (`.mkv`, `.mp4`…), null si inconnu. */
    fun containerOf(filename: String?): String? =
        filename?.substringAfterLast('.', "")?.lowercase()?.takeIf { it in setOf("mkv", "mp4", "avi", "mov", "webm", "ts", "m4v") }
}
