package app.laststream.core.demo

import app.laststream.core.model.MediaType
import app.laststream.core.repo.RatingsSource
import app.laststream.core.repo.TitleRatings

/** Notes factices pour la démo hors ligne : les mêmes pastilles pour chaque titre, jamais d'appel réseau. */
class DemoRatingsSource : RatingsSource {
    override suspend fun ratings(type: MediaType, id: String): TitleRatings =
        TitleRatings(imdb = 7.6, rottenTomatoes = 88.0, metacritic = 71.0, letterboxd = 3.8, tmdb = 74.0)
}
