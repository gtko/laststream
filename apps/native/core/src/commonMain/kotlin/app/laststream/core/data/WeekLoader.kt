package app.laststream.core.data

import app.laststream.core.api.objects
import app.laststream.core.api.str
import app.laststream.core.model.CivilDate
import app.laststream.core.model.MediaType
import app.laststream.core.model.Week
import app.laststream.core.model.WeekLane
import app.laststream.core.model.WeekRelease
import app.laststream.core.tmdb.LocaleContext
import app.laststream.core.tmdb.TmdbMapper
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.JsonObject

/**
 * « Sorties de la semaine » (web : homeEditorial.ts `loadWeek`) : trois voies du lundi au dimanche, films au cinéma (types
 * de sortie 2|3) et en numérique (4) dans la région du profil, nouvelles séries disponibles. Gardée pour la semaine.
 */
internal class WeekLoader(private val tmdb: TmdbClient, private val ctx: () -> LocaleContext) {
    private var memo: Pair<String, List<WeekRelease>>? = null

    suspend fun load(today: CivilDate, region: String): List<WeekRelease> = coroutineScope {
        val monday = Week.mondayOf(today)
        memo?.takeIf { it.first == monday.iso }?.let { return@coroutineScope it.second }
        val from = monday.iso
        val to = monday.plusDays(6).iso
        val lanes = listOf(
            async { movieLane(WeekLane.Cinema, "2|3", from, to) },
            async { movieLane(WeekLane.Digital, "4", from, to) },
            async { seriesLane(from, to, region) },
        ).awaitAll().flatten()
        lanes.also { memo = monday.iso to it }
    }

    private suspend fun movieLane(lane: WeekLane, types: String, from: String, to: String): List<WeekRelease> {
        val page = runCatching {
            tmdb.get("discover/movie", mapOf("release_date.gte" to from, "release_date.lte" to to, "with_release_type" to types, "sort_by" to "popularity.desc", "include_adult" to "false"))
        }.rethrowCancellation().getOrNull() ?: return emptyList()
        return readable(page).mapNotNull { raw ->
            val date = raw.str("release_date")?.take(10)?.takeIf { it in from..to } ?: from
            TmdbMapper.summary(raw, ctx(), MediaType.Movie)?.let { WeekRelease(date, lane, it) }
        }.take(LANE_MAX)
    }

    private suspend fun seriesLane(from: String, to: String, region: String): List<WeekRelease> {
        val page = runCatching {
            tmdb.get(
                "discover/tv",
                mapOf("first_air_date.gte" to from, "first_air_date.lte" to to, "sort_by" to "popularity.desc", "without_genres" to "10763,10764,10767", "watch_region" to region, "with_watch_monetization_types" to "flatrate|free|ads"),
            )
        }.rethrowCancellation().getOrNull() ?: return emptyList()
        return readable(page).mapNotNull { raw ->
            val date = raw.str("first_air_date")?.take(10)?.takeIf { it in from..to } ?: return@mapNotNull null
            TmdbMapper.summary(raw, ctx(), MediaType.Series)?.let { WeekRelease(date, WeekLane.Series, it) }
        }.take(LANE_MAX)
    }

    /** Résultats avec une image et un titre lisible (traduit, ou déjà dans la langue du profil, ou anglais). */
    private fun readable(page: JsonObject): List<JsonObject> = page.objects("results").filter { r ->
        val name = r.str("title") ?: r.str("name") ?: ""
        val orig = r.str("original_title") ?: r.str("original_name") ?: ""
        val ol = r.str("original_language") ?: ""
        (r.str("poster_path") != null || r.str("backdrop_path") != null) && name.isNotEmpty() && (name != orig || ol == ctx().lang || ol == "en")
    }

    companion object {
        const val LANE_MAX = 12
    }
}
