package app.laststream.core.tmdb

import app.laststream.core.api.int
import app.laststream.core.api.objects
import app.laststream.core.api.str
import app.laststream.core.i18n.UiStrings
import app.laststream.core.model.Episode
import app.laststream.core.model.Season
import kotlinx.serialization.json.JsonObject

/**
 * Saisons et épisodes canoniques du serveur (`GET /{config}/lt/series/{tmdbId}/episodes`, lt/episodes.ts : TVDB, groupe
 * TMDB ou TMDB). C'est cette numérotation qu'utilisent les extensions Stremio (`streamId`).
 */
data class SeriesEpisodes(val seasons: List<Season>, val episodes: List<Episode>) {
    fun season(n: Int): List<Episode> = episodes.filter { it.season == n }.sortedBy { it.number }
    fun find(season: Int, episode: Int): Episode? = episodes.firstOrNull { it.season == season && it.number == episode }
}

object ServerEpisodes {
    fun parse(raw: JsonObject, strings: UiStrings): SeriesEpisodes {
        val seasons = raw.objects("seasons").mapNotNull { s ->
            val n = s.int("number") ?: return@mapNotNull null
            Season(n, s.str("name") ?: strings.seasonNumber(n), s.int("episodeCount") ?: 0, s.str("poster")?.let { TmdbImages.resize(it, "w500") })
        }.filter { it.episodeCount > 0 }
        val episodes = raw.objects("episodes").mapNotNull { e ->
            val season = e.int("season") ?: return@mapNotNull null
            val n = e.int("episode") ?: return@mapNotNull null
            Episode(
                season = season,
                number = n,
                title = e.str("name") ?: strings.episodeNumber(n),
                overview = e.str("overview"),
                stillUrl = e.str("still")?.let { TmdbImages.resize(it, "w500") },
                runtimeMin = e.int("runtime"),
                airDate = e.str("airDate"),
                streamId = e.str("streamId"),
            )
        }
        return SeriesEpisodes(seasons.filter { it.number > 0 } + seasons.filter { it.number == 0 }, episodes)
    }
}
