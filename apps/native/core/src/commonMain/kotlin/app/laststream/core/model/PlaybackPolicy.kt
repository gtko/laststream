package app.laststream.core.model

/** Ce que fait « Lecture » sur une fiche. */
enum class PlayAction { Play, Trailer, Unavailable }

/**
 * Lecture selon les sources (mediaServers/presence.ts, owned.ts) : sans aucune source, « Lecture » laisse la place à la
 * bande-annonce ; avec seulement la médiathèque, on ne lit que ce qu'elle possède ; l'option d'accueil « Seulement ce que
 * je possède » ne garde que ces titres. Fonctions pures.
 */
object PlaybackPolicy {
    /** [servers] : serveurs de médias activés ; [addons] : extensions activées (null : pas encore connu). */
    fun decideMode(servers: Int, addons: Int?): SourceMode = when {
        addons == null || addons > 0 -> SourceMode.Open
        servers > 0 -> SourceMode.Owned
        else -> SourceMode.None
    }

    /** Action du bouton « Lecture » ; [owned] : le titre est-il dans la médiathèque (null : inconnu). */
    fun playAction(mode: SourceMode, owned: Boolean?, hasTrailer: Boolean): PlayAction = when {
        mode == SourceMode.Open -> PlayAction.Play
        mode == SourceMode.Owned && owned != false -> PlayAction.Play
        hasTrailer -> PlayAction.Trailer
        else -> PlayAction.Unavailable
    }

    /** Clés d'un titre : `movie:550` (TMDB) et `imdb:tt0137523`. */
    fun ownedKeys(type: MediaType, tmdb: String?, imdb: String?): List<String> = listOfNotNull(
        tmdb?.takeIf { it.isNotBlank() }?.let { (if (type == MediaType.Movie) "movie:" else "tv:") + it },
        imdb?.takeIf { it.isNotBlank() }?.let { "imdb:$it" },
    )

    /** Le titre est-il possédé, d'après l'ensemble des clés possédées (`movie:550`, `imdb:tt…`). */
    fun owns(owned: Set<String>, title: TitleSummary): Boolean =
        ownedKeys(title.type, title.id, title.imdbId).any { it in owned }

    /** Filtre de l'accueil : seulement en mode `Owned`, option active ; sinon tout reste visible. */
    fun homeFilter(mode: SourceMode, ownedOnly: Boolean, owned: Set<String>): ((TitleSummary) -> Boolean)? =
        if (mode != SourceMode.Owned || !ownedOnly) null else { t -> owns(owned, t) }

    /** Sources de la médiathèque et des extensions réunies, sans doublon d'adresse ; les premières gardent leur score. */
    fun combine(media: List<StreamSource>, addons: List<StreamSource>): List<StreamSource> =
        (media + addons).distinctBy { it.url }.sortedByDescending { it.score }
}
