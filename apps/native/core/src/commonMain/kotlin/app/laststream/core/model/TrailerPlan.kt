package app.laststream.core.model

/** Appareil qui lit la bande-annonce : téléphone ou tablette Android, Android TV, ordinateur. */
enum class TrailerDevice { Phone, Tv, Desktop }

/** Application ou page à ouvrir : adresse [uri], et paquet Android [pkg] visé (null : application par défaut). */
data class ExternalTarget(val uri: String, val pkg: String? = null)

/** Comment lire une bande-annonce. */
sealed interface TrailerRoute {
    /** Lecteur de l'app : fichier direct, ou page YouTube quand le lecteur sait la lire (bureau avec yt-dlp). */
    data class Native(val url: String, val trailer: Trailer) : TrailerRoute

    /** App ou site YouTube officiel : cibles essayées dans l'ordre, la première qui s'ouvre l'emporte. */
    data class External(val targets: List<ExternalTarget>, val trailer: Trailer) : TrailerRoute

    data object Unavailable : TrailerRoute
}

/**
 * Choix de lecture d'une bande-annonce (ui/trailerPlay.ts, trailerFallback.ts du web, qui la lit dans une fenêtre
 * YouTube) : lecteur de l'app quand une source directe existe (ou quand il sait lire YouTube), sinon l'app YouTube
 * officielle (Android TV : l'app TV, puis Fire TV), puis le site YouTube dans le navigateur. Fonctions pures.
 */
object TrailerPlan {
    const val YOUTUBE_TV = "com.google.android.youtube.tv"
    const val YOUTUBE_FIRETV = "com.amazon.firetv.youtube"
    const val YOUTUBE = "com.google.android.youtube"

    fun watchUrl(key: String): String = "https://www.youtube.com/watch?v=$key"

    /** Candidates de la fiche, sinon la clé seule (anciennes données), sans les vidéos déjà en échec sur cet appareil. */
    fun candidates(trailers: List<Trailer>, fallbackKey: String?, failed: Set<String> = emptySet()): List<Trailer> {
        val list = trailers.ifEmpty { listOfNotNull(fallbackKey?.takeIf { it.isNotBlank() }?.let { Trailer(it) }) }
        return list.distinct().filter { it.key !in failed || it.directUrl != null }
    }

    /** Cibles externes d'une vidéo YouTube selon l'appareil. */
    fun externalTargets(key: String, device: TrailerDevice): List<ExternalTarget> {
        val web = watchUrl(key)
        val app = "vnd.youtube:$key"
        return when (device) {
            TrailerDevice.Tv -> listOf(ExternalTarget(web, YOUTUBE_TV), ExternalTarget(web, YOUTUBE_FIRETV), ExternalTarget(app), ExternalTarget(web))
            TrailerDevice.Phone -> listOf(ExternalTarget(app, YOUTUBE), ExternalTarget(web, YOUTUBE), ExternalTarget(web))
            TrailerDevice.Desktop -> listOf(ExternalTarget(web))
        }
    }

    /** Lecture de la première candidate. [nativeYoutube] : le lecteur de l'app sait lire une page YouTube. */
    fun route(candidates: List<Trailer>, device: TrailerDevice, nativeYoutube: Boolean): TrailerRoute {
        val direct = candidates.firstOrNull { it.directUrl != null }
        if (direct != null) return TrailerRoute.Native(direct.directUrl!!, direct)
        val first = candidates.firstOrNull() ?: return TrailerRoute.Unavailable
        if (nativeYoutube) return TrailerRoute.Native(watchUrl(first.key), first)
        return TrailerRoute.External(externalTargets(first.key, device), first)
    }

    /** Candidate suivante après l'échec de [failed] (trailerFallback.ts `nextTrailer`), null s'il n'en reste pas. */
    fun next(candidates: List<Trailer>, failed: Trailer): Trailer? = candidates.dropWhile { it != failed }.drop(1).firstOrNull()
}
