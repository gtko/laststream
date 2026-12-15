package app.laststream.core.model

// Fiche d'un titre d'extension sans identifiant TMDB (apps/web/src/ui/addonFiche.ts) : tout vient de l'extension, lue depuis
// l'appareil. L'adresse de l'extension peut contenir un jeton : elle n'est jamais affichée ni journalisée.

/** Titre d'une extension : [base] de l'extension (sans `/manifest.json`), [type] et [id] Stremio. */
data class AddonRef(val base: String, val type: String, val id: String)

/** Épisode (ou vidéo) d'un titre d'extension : [id] est celui à demander à la route `stream` ; [title] peut être vide. */
data class AddonVideo(val id: String, val title: String = "", val season: Int? = null, val episode: Int? = null, val overview: String? = null)

/** Ce qu'affiche la fiche : l'aperçu de la rangée complété par la route `meta` de l'extension. */
data class AddonTitle(
    val ref: AddonRef,
    val name: String,
    val mediaType: MediaType,
    val poster: String? = null,
    val background: String? = null,
    val year: Int? = null,
    val description: String? = null,
    val genres: List<String> = emptyList(),
    val runtime: String? = null,
    val videos: List<AddonVideo> = emptyList(),
)

/**
 * Identifiant de carte d'un titre d'extension : `addon~<type>~<id>~<base>`, porté par [TitleSummary.id] pour que la carte
 * ouvre la fiche d'extension plutôt que la fiche TMDB. Fonctions pures.
 */
object AddonRefs {
    private const val PREFIX = "addon~"

    fun isAddon(id: String): Boolean = id.startsWith(PREFIX)

    /** Identifiant de carte, null si le type ou l'identifiant contient `~` ou si un champ est vide (pas de carte morte). */
    fun encode(ref: AddonRef): String? {
        val bad = ref.base.isBlank() || ref.type.isBlank() || ref.id.isBlank() || '~' in ref.type || '~' in ref.id
        return if (bad) null else PREFIX + ref.type + "~" + ref.id + "~" + ref.base
    }

    fun decode(id: String): AddonRef? {
        if (!isAddon(id)) return null
        val parts = id.removePrefix(PREFIX).split('~', limit = 3)
        if (parts.size < 3 || parts.any { it.isBlank() }) return null
        return AddonRef(base = parts[2], type = parts[0], id = parts[1])
    }

    /** Épisodes par saison (saison 0 = bonus, en dernier), chacun rangé par numéro. */
    fun seasons(videos: List<AddonVideo>): List<Pair<Int, List<AddonVideo>>> =
        videos.groupBy { it.season ?: 0 }.toList()
            .sortedWith(compareBy({ it.first == 0 }, { it.first }))
            .map { (s, list) -> s to list.sortedBy { it.episode ?: Int.MAX_VALUE } }

    /** Vidéo lue par « Lecture » : le titre lui-même (film), sinon le premier épisode de la première saison. */
    fun playTarget(title: AddonTitle): AddonVideo? =
        if (title.videos.isEmpty()) AddonVideo(title.ref.id, title.name) else seasons(title.videos).firstOrNull()?.second?.firstOrNull()

    /** Carte affichée pour ce titre (identifiant d'extension), null si l'identifiant n'est pas encodable. */
    fun card(title: AddonTitle): TitleSummary? = encode(title.ref)?.let { id ->
        TitleSummary(id, title.mediaType, title.name, title.year, title.poster, title.background, overview = title.description)
    }

    /** Demande de lecture d'une vidéo de ce titre : saison et épisode quand ils sont connus. */
    fun request(title: AddonTitle, video: AddonVideo): PlayRequest? = card(title)?.let { PlayRequest(it, video.season, video.episode) }
}
