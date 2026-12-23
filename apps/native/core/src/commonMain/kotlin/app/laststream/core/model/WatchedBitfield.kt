package app.laststream.core.model

import kotlin.io.encoding.Base64

/** Épisode tel que listé par Cinemeta : `id` du type `tt123:1:2`. */
data class BitfieldVideo(val id: String, val season: Int?, val episode: Int?, val released: String? = null)

/**
 * Champ « watched » d'une série Stremio : `<épisode ancre>:<longueur>:<base64(zlib(bits))>`. Le bit i vaut 1 si le i-ème
 * épisode (tri saison, numéro, date) est vu ; l'ancre recale les bits quand des épisodes ont été ajoutés avant elle.
 */
object WatchedBitfield {
    private val order = compareBy<BitfieldVideo>({ it.season ?: Int.MIN_VALUE }, { it.episode ?: Int.MIN_VALUE }, { it.released.orEmpty() })

    /** Épisodes vus (hors saison 0) ; vide si le champ est illisible ou si l'ancre n'est plus dans la liste. */
    fun decode(serialized: String, videos: List<BitfieldVideo>, inflate: (ByteArray) -> ByteArray): List<EpisodeRef> {
        val parts = serialized.split(':')
        if (parts.size < 3) return emptyList()
        val length = parts[parts.size - 2].toIntOrNull() ?: return emptyList()
        val sorted = videos.sortedWith(order)
        val anchor = sorted.indexOfFirst { it.id == parts.dropLast(2).joinToString(":") }
        if (anchor < 0) return emptyList()
        val bits = inflate(Base64.decode(parts.last()))
        val offset = length - anchor - 1
        return sorted.mapIndexedNotNull { i, v ->
            val season = v.season?.takeIf { it > 0 }
            if (season != null && v.episode != null && bits.isSet(i + offset)) EpisodeRef(season, v.episode) else null
        }
    }

    private fun ByteArray.isSet(i: Int): Boolean = i >= 0 && (i shr 3) < size && (this[i shr 3].toInt() shr (i and 7)) and 1 == 1
}
