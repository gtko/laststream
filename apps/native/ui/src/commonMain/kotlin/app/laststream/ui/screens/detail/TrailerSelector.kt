package app.laststream.ui.screens.detail

import app.laststream.core.model.TitleDetail
import app.laststream.core.model.TrailerVideo

/**
 * Résolution et classement purs des bandes-annonces TMDB d'un [TitleDetail] (sans Compose).
 * Repli automatique sur [TitleDetail.trailerYoutubeKey] si [TitleDetail.trailers] est vide.
 */
object TrailerSelector {
    private val YOUTUBE_KEY = Regex("^[A-Za-z0-9_-]{6,20}$")

    fun isValidYoutubeKey(key: String?): Boolean = !key.isNullOrBlank() && YOUTUBE_KEY.matches(key)

    /** Bandes-annonces valides classées par langue préférée, type (Trailer > Teaser), officiel, date récente. */
    fun candidates(detail: TitleDetail, preferredLang: String = "fr"): List<TrailerVideo> {
        val raw = detail.trailers.ifEmpty {
            detail.trailerYoutubeKey?.let { listOf(TrailerVideo(key = it)) }.orEmpty()
        }
        return raw
            .filter { isValidYoutubeKey(it.key) }
            .distinctBy { it.key }
            .sortedWith(
                compareBy<TrailerVideo> { langRank(it.lang, preferredLang) }
                    .thenBy { typeRank(it.type) }
                    .thenBy { if (it.official) 0 else 1 }
                    .thenByDescending { it.publishedAt },
            )
    }

    /** Meilleure bande-annonce pour ce titre, ou null si aucune clé YouTube valide n'est disponible. */
    fun best(detail: TitleDetail, preferredLang: String = "fr"): TrailerVideo? =
        candidates(detail, preferredLang).firstOrNull()

    /** Candidate suivante qui n'a pas encore échoué (repli automatique comme `trailerFallback.ts`). */
    fun nextAvailable(
        trailers: List<TrailerVideo>,
        failedKeys: Set<String>,
        currentKey: String,
    ): TrailerVideo? = trailers.firstOrNull { it.key != currentKey && it.key !in failedKeys }

    fun watchUrl(key: String): String = "https://www.youtube.com/watch?v=$key"

    fun embedUrl(key: String, muted: Boolean = false, startSec: Int = 0): String {
        val mute = if (muted) 1 else 0
        val start = startSec.coerceAtLeast(0)
        return "https://www.youtube-nocookie.com/embed/$key?autoplay=1&mute=$mute&rel=0&playsinline=1&start=$start"
    }

    private fun langRank(lang: String, preferred: String): Int = when {
        lang.equals(preferred, ignoreCase = true) && preferred.isNotBlank() -> 0
        lang.equals("en", ignoreCase = true) -> 1
        lang.isBlank() -> 2
        else -> 3
    }

    private fun typeRank(type: String): Int = when {
        type.equals("Trailer", ignoreCase = true) -> 0
        type.equals("Teaser", ignoreCase = true) -> 1
        else -> 2
    }
}
