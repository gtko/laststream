package app.laststream.core.model

/** Application source prise en charge par l'assistant de migration (réf. web `data/migration/types.ts`). */
enum class MigrationSource { Stremio, Simkl, Nuvio }

/** Ce que l'élément devient dans Laststream. L'ordre est celui de l'écriture : la progression reflète le dernier état. */
enum class MigrationCategory { Library, Watchlist, Favorites, Watched, Progress }

/** Identifiants connus d'un titre, cherchés dans l'ordre TMDB, IMDb, TVDB. */
data class MigrationRef(val tmdb: Long? = null, val imdb: String? = null, val tvdb: Long? = null) {
    val known: Boolean get() = tmdb != null || imdb != null || tvdb != null

    companion object {
        private val IMDB = Regex("^tt\\d{1,12}$")
        private val OTHER = Regex("^(tmdb|tvdb):(\\d{1,15})")

        fun imdbOf(raw: String?): String? = raw?.trim()?.takeIf { IMDB.matches(it) }

        /** `tt123`, `tmdb:123`, `tvdb:123` ; les identifiants propres à un addon (`kitsu:`…) ne donnent rien. */
        fun ofMediaId(id: String): MigrationRef {
            imdbOf(id.substringBefore(':'))?.let { return MigrationRef(imdb = it) }
            val (kind, n) = OTHER.find(id)?.destructured ?: return MigrationRef()
            return if (kind == "tmdb") MigrationRef(tmdb = n.toLong()) else MigrationRef(tvdb = n.toLong())
        }
    }
}

/** Pourquoi un élément n'est pas importé. */
enum class MigrationProblem { UnsupportedType, NoIdentifier, Dropped, NotOnTmdb, NoWatchedEpisode, UnreadableEpisodes, Refused }

/** Élément lu dans une source. [skip] : reconnu mais impossible à importer, il figure au rapport. */
data class MigrationEntry(
    val title: String,
    val ref: MigrationRef,
    val type: MediaType,
    val category: MigrationCategory,
    /** Épisodes vus (catégorie Watched) ou épisode en cours (catégorie Progress) d'une série. */
    val episodes: List<EpisodeRef> = emptyList(),
    val positionSec: Long = 0,
    val durationSec: Long = 0,
    /** Champ « watched » Stremio d'une série, décodé avec la liste de ses épisodes. */
    val stremioWatched: String? = null,
    val skip: MigrationProblem? = null,
)

/** Remarque sur le contenu lu. */
enum class MigrationNote { Empty, Unreadable, NothingFound }

/** Contenu lu dans une source, avant toute écriture. */
data class MigrationBundle(val source: MigrationSource, val entries: List<MigrationEntry>, val note: MigrationNote? = null) {
    /** Éléments importables des catégories cochées, dans l'ordre d'écriture. */
    fun usable(categories: Set<MigrationCategory>): List<MigrationEntry> =
        entries.filter { it.skip == null && it.category in categories }.distinct().sortedBy { it.category }

    val counts: Map<MigrationCategory, Int> get() = usable(MigrationCategory.entries.toSet()).groupingBy { it.category }.eachCount()
}

/** Élément non importé, avec sa raison. */
data class MigrationIssue(val title: String, val problem: MigrationProblem)

/** Bilan réel d'un import : seules les écritures confirmées par le serveur comptent comme importées. */
data class MigrationReport(
    val source: MigrationSource,
    val imported: Map<MigrationCategory, Int>,
    val skipped: List<MigrationIssue>,
    val failed: List<MigrationIssue>,
    /** Éléments non traités : le réseau a coupé en route. Relancer reprend sans doublon. */
    val remaining: Int = 0,
) {
    val total: Int get() = imported.values.sum()
}

/** Échec de lecture du compte Stremio. */
enum class StremioFailure { Credentials, Network, Other }

class StremioException(val failure: StremioFailure) : Exception("stremio_${failure.name.lowercase()}")
