package app.laststream.ui.screens.detail

/** Libellés de la fiche enrichie (Vu, Suivre, notes, reprise), français et anglais, choisis selon la langue de l'interface. */
internal object DetailStrings {
    val watched get() = tx("Vu", "Watched")
    val markWatched get() = tx("Marquer comme vu", "Mark as watched")
    val markUnwatched get() = tx("Marquer comme non vu", "Mark as unwatched")
    val follow get() = tx("Suivre", "Follow")
    val unfollow get() = tx("Ne plus suivre", "Unfollow")
    val followed get() = tx("Titre suivi", "Following")
    val unfollowed get() = tx("Titre non suivi", "Not following")
    val seasonWatched get() = tx("Marquer la saison vue", "Mark season watched")
    val seasonUnwatched get() = tx("Marquer la saison non vue", "Mark season unwatched")
    val seriesWatched get() = tx("Marquer la série vue", "Mark series watched")
    val seriesUnwatched get() = tx("Marquer la série non vue", "Mark series unwatched")
    val episodeHint get() = tx("Appui long sur un épisode : vu / non vu", "Long-press an episode: watched / unwatched")
    val saveFailed get() = tx("Action impossible, réessaie.", "Could not save, try again.")
    val ratings get() = tx("Notes", "Ratings")

    fun resumeAt(clock: String): String = tx("Reprendre à $clock", "Resume at $clock")
    fun watchedToast(on: Boolean): String = if (on) tx("Marqué comme vu", "Marked as watched") else tx("Marqué comme non vu", "Marked as unwatched")
}
