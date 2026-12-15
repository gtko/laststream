package app.laststream.core.model

import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json

/**
 * Chaînes favorites de l'espace TV (apps/web/src/ui/tv.ts `toggleFav`, data/tvChannelList.ts, data/tvFavRow.ts) : gardées
 * sur l'appareil, par profil, avec un instantané de chaque chaîne pour l'afficher hors du catalogue chargé. Ordre d'ajout
 * conservé ; la rangée d'accueil les montre des plus récentes aux plus anciennes.
 */
object TvFavorites {
    private const val KEY = "ls_tv_fav"
    /** Au plus 16 cartes dans la rangée « Tes chaînes favorites ». */
    const val ROW_MAX = 16
    /** Guide demandé pour 24 favoris au plus. */
    const val FETCH_MAX = 24
    /** Au-delà, le programme suivant n'est pas montré : la carte parlerait d'une heure trop lointaine. */
    private const val NEXT_WITHIN_SEC = 3 * 3600L
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = false }
    private val serializer = ListSerializer(TvChannel.serializer())

    /** Clé de réglage local des favoris d'un profil (`ls_tv_fav:{profil}`), comme le web. */
    fun storageKey(profileId: String?): String = if (profileId.isNullOrBlank()) KEY else "$KEY:$profileId"

    /** Favoris lus d'un réglage ; liste vide si absent ou illisible, doublons écartés (le premier reste). */
    fun decode(raw: String?): List<TvChannel> {
        if (raw.isNullOrBlank()) return emptyList()
        val list = runCatching { json.decodeFromString(serializer, raw) }.getOrNull() ?: return emptyList()
        return list.distinctBy { it.id }
    }

    fun encode(list: List<TvChannel>): String = json.encodeToString(serializer, list.distinctBy { it.id })

    /** Ajoute la chaîne (en fin de liste) ou la retire ; renvoie la nouvelle liste et si elle est désormais favorite. */
    fun toggle(list: List<TvChannel>, channel: TvChannel): Pair<List<TvChannel>, Boolean> =
        if (list.any { it.id == channel.id }) list.filter { it.id != channel.id } to false else (list + channel) to true

    /** Guide TV : les favoris d'abord, l'ordre de départ gardé dans chaque groupe. */
    fun favoritesFirst(channels: List<TvChannel>, favorites: List<TvChannel>): List<TvChannel> {
        val ids = favorites.mapTo(HashSet()) { it.id }
        val (on, off) = channels.partition { it.id in ids }
        return on + off
    }

    /** Chaînes de la rangée d'accueil : les plus récentes d'abord, la version du catalogue quand il la connaît. */
    fun rowChannels(favorites: List<TvChannel>, catalog: List<TvChannel>): List<TvChannel> {
        val byId = catalog.associateBy { it.id }
        return favorites.asReversed().map { byId[it.id] ?: it }.take(FETCH_MAX)
    }

    /**
     * Une carte par favori, dans l'ordre reçu : programme en cours, sinon le suivant s'il démarre dans les 3 h ; une chaîne
     * sans programme connu est écartée. Au plus [max] cartes.
     */
    fun airings(channels: List<TvChannel>, programs: Map<String, List<EpgProgram>>, now: Long, max: Int = ROW_MAX): List<TvAiring> {
        val out = ArrayList<TvAiring>()
        for (ch in channels) {
            if (out.size >= max) break
            val sorted = programs[ch.epgId].orEmpty().sortedBy { it.start }
            val p = sorted.firstOrNull { it.start <= now && now < it.stop }
                ?: sorted.firstOrNull { it.start >= now && it.start - now <= NEXT_WITHIN_SEC }
                ?: continue
            out += TvAiring(ch, p)
        }
        return out
    }
}
