package app.laststream.core.repo

import app.laststream.core.model.MediaType

/** Notes d'un titre par source (MDBList) : IMDb sur 10, Letterboxd sur 5, les autres sur 100 ; absentes = null. */
data class TitleRatings(
    val imdb: Double? = null,
    val rottenTomatoes: Double? = null,
    val rottenTomatoesAudience: Double? = null,
    val metacritic: Double? = null,
    val letterboxd: Double? = null,
    val tmdb: Double? = null,
    val trakt: Double? = null,
) {
    val isEmpty: Boolean get() = listOfNotNull(imdb, rottenTomatoes, rottenTomatoesAudience, metacritic, letterboxd, tmdb, trakt).isEmpty()
}

/** Source des notes d'un titre. `id` : identifiant IMDb (tt…) de préférence, sinon TMDB. Null si aucune note disponible. */
interface RatingsSource {
    suspend fun ratings(type: MediaType, id: String): TitleRatings?
}
