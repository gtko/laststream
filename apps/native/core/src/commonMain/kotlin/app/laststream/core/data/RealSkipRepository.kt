package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.bool
import app.laststream.core.api.num
import app.laststream.core.api.objects
import app.laststream.core.api.str
import app.laststream.core.model.EpisodeRef
import app.laststream.core.model.MediaType
import app.laststream.core.model.SkipKind
import kotlinx.coroutines.CancellationException
import app.laststream.core.model.SkipSegment
import app.laststream.core.repo.SkipRepository
import kotlinx.serialization.json.JsonObject

/**
 * [SkipRepository] sur `GET /{config}/lt/skip/:type/:imdbId/:season/:episode` (services/core/src/lt/routes.ts) : un film
 * passe saison 0 et épisode 0. Lecture tolérante comme `normalizeSkip` du web : toute erreur ou entrée invalide donne
 * une liste vide, jamais d'exception. Sans [api] (graphe de démonstration), aucun segment.
 */
class RealSkipRepository(private val api: ApiClient? = null) : SkipRepository {
    override suspend fun segments(type: MediaType, imdbId: String, episode: EpisodeRef?): List<SkipSegment> {
        val client = api ?: return emptyList()
        if (!IMDB_ID.matches(imdbId)) return emptyList()
        val kind = if (type == MediaType.Series) "series" else "movie"
        val path = "skip/$kind/$imdbId/${episode?.season ?: 0}/${episode?.episode ?: 0}"
        val body = try {
            client.lt(path) as? JsonObject
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        } ?: return emptyList()
        return parse(body)
    }

    internal companion object {
        private val IMDB_ID = Regex("^tt\\d+$")
        private const val MIN_LENGTH_SEC = 3.0
        private const val MIN_CONFIDENCE = 0.5
        private const val MIN_CREDITS_CONFIDENCE = 0.6

        private val KINDS = mapOf("intro" to SkipKind.Intro, "recap" to SkipKind.Recap, "credits" to SkipKind.Credits, "preview" to SkipKind.Preview)

        fun parse(body: JsonObject): List<SkipSegment> =
            body.objects("segments").mapNotNull(::segment).sortedBy { it.startSec }

        private fun segment(raw: JsonObject): SkipSegment? {
            val kind = KINDS[raw.str("kind")] ?: return null
            val start = raw.num("start") ?: return null
            val end = raw.num("end") ?: return null
            if (start < 0 || !start.isFinite() || !end.isFinite() || end - start < MIN_LENGTH_SEC) return null
            val confidence = raw.num("confidence")
            val inferred = raw.bool("inferred") == true
            val minConfidence = if (kind == SkipKind.Credits) MIN_CREDITS_CONFIDENCE else MIN_CONFIDENCE
            if (confidence != null && confidence < minConfidence) return null
            // Un générique déduit d'une autre saison n'est pas fiable : seule la carte « épisode suivant » du web le tolère.
            if (kind == SkipKind.Credits && inferred) return null
            return SkipSegment(kind, start, end)
        }
    }
}
