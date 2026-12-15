package app.laststream.core.tmdb

/**
 * Adresses des images TMDB. Règle du projet : tailles w92, w500 ou w1280 seulement, jamais `original` (poids et bande
 * passante, surtout sur TV).
 */
object TmdbImages {
    private const val BASE = "https://image.tmdb.org/t/p/"

    /** Vignettes (photos du casting, avatars). */
    fun small(path: String?): String? = url("w92", path)

    /** Affiches, logos, images d'épisodes. */
    fun medium(path: String?): String? = url("w500", path)

    /** Fonds plein écran. */
    fun large(path: String?): String? = url("w1280", path)

    private fun url(size: String, path: String?): String? {
        val p = path?.trim().orEmpty()
        if (p.isEmpty()) return null
        if (p.startsWith("https://")) return resize(p, size)
        return BASE + size + (if (p.startsWith("/")) p else "/$p")
    }

    /** Chemin TMDB (`/abc.jpg`) d'une adresse d'image TMDB complète, null si ce n'en est pas une. */
    fun pathOf(url: String?): String? {
        val m = url?.let { Regex("""^https://image\.tmdb\.org/t/p/[^/]+(/[^/?#]+)$""").find(it) } ?: return null
        return m.groupValues[1]
    }

    /** Ramène une adresse TMDB complète à la taille voulue (une autre adresse est rendue telle quelle). */
    fun resize(url: String, size: String): String = pathOf(url)?.let { BASE + size + it } ?: url
}
