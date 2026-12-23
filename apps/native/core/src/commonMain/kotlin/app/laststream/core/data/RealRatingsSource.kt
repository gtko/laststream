package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.bool
import app.laststream.core.api.num
import app.laststream.core.api.obj
import app.laststream.core.api.asObject
import app.laststream.core.model.MediaType
import app.laststream.core.repo.RatingsSource
import app.laststream.core.repo.TitleRatings
import io.ktor.http.encodeURLPathPart

/** Notes MDBList via `GET /{config}/lt/mdblist/:type/:id` (services/core/src/lt/routes.ts) ; réponse « indisponible » = aucune note. */
class RealRatingsSource(private val api: ApiClient) : RatingsSource {
    override suspend fun ratings(type: MediaType, id: String): TitleRatings? {
        val kind = if (type == MediaType.Series) "series" else "movie"
        val body = api.lt("mdblist/$kind/${id.encodeURLPathPart()}").asObject ?: return null
        if (body.bool("unavailable") == true) return null
        val r = body.obj("ratings") ?: return null
        val ratings = TitleRatings(
            imdb = r.num("imdb"),
            rottenTomatoes = r.num("rottentomatoes"),
            rottenTomatoesAudience = r.num("rottentomatoes_audience"),
            metacritic = r.num("metacritic"),
            letterboxd = r.num("letterboxd"),
            tmdb = r.num("tmdb"),
            trakt = r.num("trakt"),
        )
        return ratings.takeUnless { it.isEmpty }
    }
}
