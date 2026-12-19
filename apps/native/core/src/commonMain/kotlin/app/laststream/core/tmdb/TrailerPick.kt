package app.laststream.core.tmdb

import app.laststream.core.api.obj
import app.laststream.core.api.objects
import app.laststream.core.api.str
import app.laststream.core.model.Trailer
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Bandes-annonces candidates d'une fiche TMDB (data/trailers.ts `pickTrailers`, simplifié) : vidéos YouTube de type
 * Trailer ou Teaser, langue du profil d'abord, puis Trailer avant Teaser, officielle, la plus récente. Les suivantes
 * servent de repli quand YouTube refuse la première (ui/trailerFallback.ts `nextTrailer`).
 */
object TrailerPick {
    /** Candidates gardées (le web en garde 5). */
    const val MAX = 5

    private val DUB_FR = Regex("""\bvff?\b|version fran[cç]a(?:is|ise)|\bdoubl[ée]e?s?\b""", RegexOption.IGNORE_CASE)
    private val SUBTITLED = Regex("""\bvost(?:fr)?\b|sous[- ]titr|\bsubtitle[sd]?\b""", RegexOption.IGNORE_CASE)
    private val FR_BANNER = Regex("""bande[- ]annonce""", RegexOption.IGNORE_CASE)

    /** Langue parlée : une mention de doublage dans le nom prime sur l'étiquette TMDB (souvent fausse). */
    fun audioLang(name: String?, iso: String?): String? = when {
        name != null && DUB_FR.containsMatchIn(name) -> "fr"
        name != null && FR_BANNER.containsMatchIn(name) && !SUBTITLED.containsMatchIn(name) -> "fr"
        else -> iso?.takeIf { it.isNotBlank() }
    }

    /** Version originale (sous-titrée ou dans une autre langue que [lang]). */
    fun isVo(name: String?, iso: String?, lang: String): Boolean =
        (name != null && SUBTITLED.containsMatchIn(name)) || audioLang(name, iso).let { it != null && it != lang }

    /** Candidates triées, sans doublon, au plus [max]. */
    fun candidates(raw: JsonObject, lang: String, max: Int = MAX): List<Trailer> {
        val videos = raw.obj("videos")?.objects("results").orEmpty()
            .filter { it.str("site") == "YouTube" && it.str("key") != null && (it.str("type") == "Trailer" || it.str("type") == "Teaser") }
        return videos.sortedWith(
            compareBy<JsonObject> { if (audioLang(it.str("name"), it.str("iso_639_1")) == lang && !isVo(it.str("name"), it.str("iso_639_1"), lang)) 0 else 1 }
                .thenBy { if (it.str("type") == "Trailer") 0 else 1 }
                .thenBy { if ((it["official"] as? JsonPrimitive)?.content == "true") 0 else 1 }
                .thenByDescending { it.str("published_at") ?: "" },
        ).map { v ->
            val name = v.str("name")
            Trailer(v.str("key")!!, isVo(name, v.str("iso_639_1"), lang), name)
        }.distinctBy { it.key }.take(max)
    }
}
