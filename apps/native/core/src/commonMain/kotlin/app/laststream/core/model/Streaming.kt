package app.laststream.core.model

import kotlinx.serialization.Serializable

// Espace Streaming (apps/web/src/data/channels.ts, ui/channels/*, flag « youtube-twitch ») : chaînes YouTube et Twitch
// suivies, nouvelles vidéos, lives, prochaines diffusions, « À regarder plus tard », coche « Vu ».

/** Plateformes : `yt` (YouTube, identifiant UC…) et `tw` (Twitch, login en minuscules). */
object StreamPlatform {
    const val YOUTUBE = "yt"
    const val TWITCH = "tw"
}

/** Chaîne suivie, telle que rangée dans le réglage `channels` du profil (`p`, `id`, `n`). */
@Serializable
data class FollowedChannel(val p: String, val id: String, val n: String)

/** Vidéo mise de côté (réglage `channelsLater` du profil) : identifiant YouTube, titre et chaîne coupés. */
@Serializable
data class LaterVideo(val id: String, val t: String = "", val c: String = "")

/** Nouvelle vidéo YouTube d'une chaîne suivie (`lt/channels/feed`, `lt/channels/videos`). */
data class FeedVideo(
    val id: String,
    val title: String,
    val channelId: String,
    val channel: String,
    /** Date de publication ISO 8601. */
    val published: String = "",
    val thumb: String? = null,
    val views: Long? = null,
)

/** Live Twitch d'une chaîne suivie. */
data class FeedLive(
    val login: String,
    val channel: String,
    val title: String,
    val game: String = "",
    val viewers: Int = 0,
    val startedAt: String = "",
    val thumb: String? = null,
)

/** Nouveautés des chaînes suivies ; [twitch] : le serveur sait interroger Twitch ; [partial] : réponse incomplète. */
data class StreamFeed(
    val videos: List<FeedVideo> = emptyList(),
    val lives: List<FeedLive> = emptyList(),
    val twitch: Boolean = false,
    val partial: Boolean = false,
)

/** Page de l'onglet Vidéos (défilement infini) ; [more] : il reste des vidéos plus anciennes. */
data class VideosPage(val videos: List<FeedVideo>, val more: Boolean)

/** Live ou première prévus (`lt/channels/upcoming`). */
data class UpcomingItem(
    val platform: String,
    /** YouTube : identifiant de la vidéo ; Twitch : identifiant du créneau. */
    val id: String,
    /** YouTube : identifiant UC… ; Twitch : login. */
    val channelId: String,
    val channel: String,
    val title: String,
    /** Début prévu, ISO 8601. */
    val start: String,
    val category: String = "",
    val thumb: String? = null,
    val premiere: Boolean = false,
)

/** Chaîne proposée par la recherche ou la découverte (`lt/channels/search`, `lt/channels/browse`). */
data class ChannelHit(
    val platform: String,
    val id: String,
    val name: String,
    val avatar: String? = null,
    val meta: String = "",
    val live: Boolean = false,
)
