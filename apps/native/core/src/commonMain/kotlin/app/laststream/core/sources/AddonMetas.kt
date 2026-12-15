package app.laststream.core.sources

import app.laststream.core.api.long
import app.laststream.core.api.objects
import app.laststream.core.api.str
import app.laststream.core.model.AddonCatalog
import app.laststream.core.model.CatalogDisplay
import app.laststream.core.model.HomeRow
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleSummary
import kotlinx.serialization.json.JsonObject

/** Fiche d'un catalogue d'extension, réduite à ce que l'accueil affiche, avec ses identifiants IMDb / TMDB. */
data class AddonMeta(
    val id: String,
    val name: String,
    val type: MediaType,
    val poster: String? = null,
    val background: String? = null,
    val year: Int? = null,
    val imdb: String? = null,
    val tmdb: String? = null,
    val description: String? = null,
)

/**
 * Catalogues d'extension sur l'accueil (ui/addonRows.ts, data/addonCatalog.ts) : une rangée par catalogue `home` d'une
 * extension dont l'accueil est activé, lue depuis l'appareil. Fonctions pures.
 */
object AddonMetas {
    private val IMDB = Regex("^tt\\d{5,10}$")
    private val TMDB_ID = Regex("^tmdb:(\\d+)$")

    /** Type d'affichage d'un type de catalogue (`movie`, `series`/`tv`), null pour les autres (chaînes…). */
    fun typeOf(raw: String): MediaType? = when (raw) {
        "movie" -> MediaType.Movie
        "series", "tv", "anime" -> MediaType.Series
        else -> null
    }

    /** Fiches valides (identifiant et nom) d'une page `{metas: [...]}`. */
    fun parsePage(raw: JsonObject, catalogType: String): List<AddonMeta> {
        val fallback = typeOf(catalogType) ?: return emptyList()
        return raw.objects("metas").mapNotNull { m -> metaOf(m, fallback) }
    }

    private fun metaOf(m: JsonObject, fallback: MediaType): AddonMeta? {
        val id = m.str("id") ?: return null
        val name = m.str("name") ?: return null
        val tmdb = TMDB_ID.find(id)?.groupValues?.get(1) ?: positive(m.long("moviedb_id")) ?: positive(m.long("tmdb_id"))
        val imdb = id.takeIf { IMDB.matches(it) } ?: m.str("imdb_id")?.takeIf { IMDB.matches(it) }
        return AddonMeta(
            id = id, name = name, type = m.str("type")?.let(::typeOf) ?: fallback,
            poster = image(m.str("poster")), background = image(m.str("background")),
            year = (m.str("releaseInfo") ?: m.long("year")?.toString())?.let { Regex("\\d{4}").find(it)?.value?.toInt() },
            imdb = imdb, tmdb = tmdb, description = m.str("description"),
        )
    }

    private fun positive(v: Long?): String? = v?.takeIf { it > 0 }?.toString()

    private fun image(v: String?): String? = v?.trim()?.takeIf { Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(it) }

    /**
     * Titre d'affichage : seul un identifiant TMDB permet d'ouvrir la fiche ; [resolved] donne celui trouvé pour un
     * identifiant IMDb (`find`). Sans TMDB, la fiche est écartée (pas de carte morte).
     */
    fun toTitle(meta: AddonMeta, resolved: Map<String, String> = emptyMap()): TitleSummary? {
        val tmdb = meta.tmdb ?: meta.imdb?.let { resolved[it] } ?: return null
        return TitleSummary(
            id = tmdb, type = meta.type, title = meta.name, year = meta.year, posterUrl = meta.poster,
            backdropUrl = meta.background, overview = meta.description, imdbId = meta.imdb,
        )
    }

    /** Catalogues à afficher sur l'accueil (les autres sont réservés à la recherche ou masqués). */
    fun homeCatalogs(catalogs: List<AddonCatalog>): List<AddonCatalog> =
        catalogs.filter { it.display == CatalogDisplay.Home && typeOf(it.type) != null }

    /** Identifiant de rangée d'accueil : `addon:<base>:<type>:<catalogue>`. */
    fun rowId(base: String, cat: AddonCatalog): String = "addon:$base:${cat.type}:${cat.id}"

    /** Rangée d'accueil (« Populaires · Cinemeta »), null si elle est vide (masquée sans message). */
    fun row(base: String, addonName: String, cat: AddonCatalog, items: List<TitleSummary>): HomeRow? =
        if (items.isEmpty()) null else HomeRow(rowId(base, cat), "${cat.name} · $addonName", items.distinctBy { it.id })
}
