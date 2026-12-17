package app.laststream.core.repo

import app.laststream.core.model.ChannelHit
import app.laststream.core.model.EpgProgram
import app.laststream.core.model.FollowedChannel
import app.laststream.core.model.LaterVideo
import app.laststream.core.model.StreamFeed
import app.laststream.core.model.TvChannel
import app.laststream.core.model.TvGuide
import app.laststream.core.model.TvShow
import app.laststream.core.model.UpcomingItem
import app.laststream.core.model.VideosPage
import kotlinx.coroutines.flow.StateFlow

/**
 * Espace TV (apps/web/src/data/showsApi.ts, ui/tv.ts) : catalogue de chaînes gratuites du serveur (`lt/tv/channels`, TNT,
 * Pluto TV, Samsung TV Plus…), guide (`lt/tv/epg`), émissions TMDB et replay gratuit. Les flux se lisent directement ou
 * par le relais HLS signé que le serveur annonce avec chaque chaîne, exactement comme le web : jamais d'autre relais.
 */
interface TvRepository {
    /** Chaînes principales (TNT numérotée) et leurs programmes des prochaines 40 heures. Lève si le catalogue est injoignable. */
    suspend fun guide(): TvGuide

    /** Tout le catalogue de chaînes du pays, classé par pertinence (TNT d'abord, FAST ensuite). */
    suspend fun channels(): List<TvChannel>

    /** Programmes de quelques chaînes entre deux instants (secondes) ; vide si le guide ne répond pas. */
    suspend fun programs(epgIds: List<String>, fromSec: Long, toSec: Long): List<EpgProgram>

    /** Émissions du moment, avec leurs diffusions au guide, dans l'ordre d'affichage. */
    suspend fun shows(): List<TvShow>

    /** Émissions de [shows] disponibles gratuitement en replay (service gratuit de la chaîne), 12 au plus. */
    suspend fun replay(shows: List<TvShow>): List<TvShow>
}

/**
 * Espace Streaming (apps/web/src/data/channels.ts, flag « youtube-twitch ») : chaînes YouTube et Twitch suivies, gardées
 * dans les réglages du profil (synchronisés entre appareils), nouveautés lues sur `lt/channels/…`. La lecture se fait
 * dans les lecteurs officiels.
 */
interface StreamingRepository {
    /** Flag « youtube-twitch » actif et profil adulte. */
    val enabled: StateFlow<Boolean>
    val channels: StateFlow<List<FollowedChannel>>
    /** « À regarder plus tard ». */
    val later: StateFlow<List<LaterVideo>>
    /** Vidéos YouTube vues (coche « Vu »). */
    val seen: StateFlow<Set<String>>

    /** Relit le flag et les listes du profil sur le compte (hors ligne : la copie de l'appareil reste). */
    suspend fun refresh()

    /** Nouvelles vidéos et lives des chaînes suivies. */
    suspend fun feed(): StreamFeed

    /** Onglet Vidéos : vidéos des chaînes YouTube suivies, plus récentes d'abord, à partir de [offset]. */
    suspend fun videos(offset: Int): VideosPage

    /** Lives et premières prévus dans les 7 jours. */
    suspend fun upcoming(): List<UpcomingItem>

    /** Chaînes à découvrir (lives Twitch populaires, thèmes YouTube). */
    suspend fun discover(platform: String, theme: String = ""): List<ChannelHit>

    /** Recherche d'une chaîne par son nom, son adresse ou son @pseudo. */
    suspend fun searchChannels(query: String, platform: String): List<ChannelHit>

    /** Images des chaînes suivies (`lt/channels/avatars?yt=…&tw=…`, identifiant → adresse HTTPS). */
    suspend fun avatars(channels: List<FollowedChannel>): Map<String, String> = emptyMap()

    /** Suit une chaîne (en tête) ; `false` si la liste est pleine. */
    suspend fun follow(channel: FollowedChannel): Result<Boolean>

    suspend fun unfollow(platform: String, id: String)

    /** Met une vidéo de côté ou l'enlève ; renvoie le nouvel état. */
    suspend fun toggleLater(video: LaterVideo): Result<Boolean>

    /** Coche ou décoche « Vu ». */
    suspend fun markSeen(videoId: String, seen: Boolean)
}
