package app.laststream.core.tmdb

import app.laststream.core.api.int
import app.laststream.core.api.obj
import app.laststream.core.api.objects
import app.laststream.core.api.str
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject

/** Entrée TMDB `release_dates` pour une région (parité `apps/web/src/data/released.ts`). */
data class ReleaseDateEntry(val type: Int, val releaseDate: String)

/** Dates de sortie regroupées par code pays ISO 3166-1 (`FR`, `US`…). */
data class ReleaseRegion(val iso31661: String, val releaseDates: List<ReleaseDateEntry>)

/**
 * Disponibilité d'un film dans la région :
 * - [available] : un fournisseur dans la région, ou une sortie numérique (4) / physique (5) / télé (6) passée,
 *   ou une sortie en salle de plus de deux ans (classique de catalogue).
 * - [cinemaSince] : date (AAAA-MM-JJ) de sortie en salle si le film est uniquement au cinéma pour l'instant.
 */
data class MovieAvailability(val available: Boolean, val cinemaSince: String?)

/**
 * Règle « sorti / disponible » portée de `apps/web/src/data/released.ts` et `apps/web/src/ui/avail.ts`.
 * Empêche les films encore uniquement au cinéma (sans source numérique/physique/TV/streaming) d'apparaître
 * dans la une et les rangées normales, et ne garde qu'eux dans la rangée « Au cinéma en ce moment ».
 */
object MovieAvailabilityRules {
    /** Fenêtre récente vérifiée auprès de TMDB (`release_dates` + `watch/providers`). */
    const val RECENT_DAYS = 150
    /** Au-delà de deux ans, une sortie en salle n'est plus « au cinéma » : titre de catalogue. */
    const val CINEMA_MAX_DAYS = 730

    private val PROVIDER_KEYS = listOf("flatrate", "free", "ads", "rent", "buy")
    private val DIGITAL_TYPES = setOf(4, 5, 6)
    private val THEATRICAL_TYPES = setOf(1, 2, 3)

    /** Une date de sortie (AAAA-MM-JJ) est passée ou aujourd'hui ; vide : inconnue, donc non sortie. */
    fun releasedByDate(date: String?, today: String): Boolean =
        !date.isNullOrBlank() && date.take(10) <= today

    /** Vrai si le film est sorti depuis moins de [RECENT_DAYS] jours (ou date absente/future) et doit être vérifié. */
    fun needsCheck(releaseDate: String?, today: String): Boolean {
        val d = releaseDate?.take(10)?.takeIf { it.length == 10 } ?: return true
        val diff = daysBetween(d, today) ?: return true
        return diff <= RECENT_DAYS
    }

    /** Au moins un fournisseur dans la région : abonnement, gratuit, publicité, location ou achat. */
    fun hasProviders(providers: JsonObject?, region: String): Boolean {
        val r = providers?.obj("results")?.obj(region) ?: return false
        return PROVIDER_KEYS.any { k -> (r[k] as? JsonArray)?.isNotEmpty() == true }
    }

    /** Extrait les régions `release_dates.results` d'une fiche film TMDB. */
    fun parseReleaseRegions(raw: JsonObject): List<ReleaseRegion> =
        raw.obj("release_dates")?.objects("results").orEmpty().mapNotNull { reg ->
            val code = reg.str("iso_3166_1") ?: return@mapNotNull null
            val entries = reg.objects("release_dates").mapNotNull { entry ->
                val type = entry.int("type") ?: return@mapNotNull null
                val date = entry.str("release_date")?.take(10)?.takeIf { it.length == 10 } ?: return@mapNotNull null
                ReleaseDateEntry(type, date)
            }
            ReleaseRegion(code, entries)
        }

    /** Calcule la disponibilité d'un film à partir de sa fiche TMDB (`release_dates,watch/providers`). */
    fun fromTmdbMovie(raw: JsonObject, region: String, today: String): MovieAvailability =
        evaluate(
            results = parseReleaseRegions(raw),
            region = region,
            primary = raw.str("release_date"),
            today = today,
            providers = hasProviders(raw.obj("watch/providers"), region),
        )

    /** Règle pure identique à `movieAvailability` dans `apps/web/src/data/released.ts`. */
    fun evaluate(
        results: List<ReleaseRegion>,
        region: String,
        primary: String?,
        today: String,
        providers: Boolean,
    ): MovieAvailability {
        val own = results.firstOrNull { it.iso31661 == region }?.releaseDates.orEmpty()
        val usable = when {
            own.isNotEmpty() -> own
            else -> results.firstOrNull { it.iso31661 == "US" }?.releaseDates
                ?: results.flatMap { it.releaseDates }
        }
        if (usable.isEmpty()) {
            return MovieAvailability(available = providers || releasedByDate(primary, today), cinemaSince = null)
        }
        val digital = usable.any { it.type in DIGITAL_TYPES && it.releaseDate.take(10) <= today }
        if (providers || digital) return MovieAvailability(available = true, cinemaSince = null)
        val theatrical = usable
            .filter { it.type in THEATRICAL_TYPES && it.releaseDate.take(10) <= today }
            .map { it.releaseDate.take(10) }
            .sorted()
        val firstTheatrical = theatrical.firstOrNull()
        if (firstTheatrical != null) {
            val age = daysBetween(firstTheatrical, today)
            if (age != null && age > CINEMA_MAX_DAYS) {
                return MovieAvailability(available = true, cinemaSince = null)
            }
        }
        return MovieAvailability(available = false, cinemaSince = firstTheatrical)
    }

    /** Nombre de jours entre `from` et `to` (AAAA-MM-JJ), pur KMP sans dépendance JVM. */
    fun daysBetween(from: String, to: String): Long? {
        val a = epochDay(from) ?: return null
        val b = epochDay(to) ?: return null
        return b - a
    }

    private fun epochDay(iso: String): Long? {
        if (iso.length < 10 || iso[4] != '-' || iso[7] != '-') return null
        val y = iso.substring(0, 4).toLongOrNull() ?: return null
        val m = iso.substring(5, 7).toLongOrNull() ?: return null
        val d = iso.substring(8, 10).toLongOrNull() ?: return null
        if (m !in 1L..12L || d !in 1L..31L) return null
        val yr = if (m <= 2L) y - 1L else y
        val era = (if (yr >= 0L) yr else yr - 399L) / 400L
        val yoe = yr - era * 400L
        val doy = (153L * (m + if (m > 2L) -3L else 9L) + 2L) / 5L + d - 1L
        val doe = yoe * 365L + yoe / 4L - yoe / 100L + doy
        return era * 146097L + doe - 719468L
    }
}
