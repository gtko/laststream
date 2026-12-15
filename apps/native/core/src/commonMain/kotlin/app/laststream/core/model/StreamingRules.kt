package app.laststream.core.model

import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlin.math.roundToInt

/** Unité d'une durée relative (« il y a 3 heures »). */
enum class AgoUnit { Minute, Hour, Day, Week }

/**
 * Règles de l'espace Streaming (apps/web/src/data/channels.ts, data/videoSeen.ts, ui/channels/upcoming.ts) : listes du
 * profil propres et bornées (le serveur garde 4 Ko par réglage), vidéos vues compactées, adresses des lecteurs officiels.
 */
object StreamingRules {
    private val YT_ID = Regex("^UC[A-Za-z0-9_-]{22}$")
    private val YT_VIDEO = Regex("^[A-Za-z0-9_-]{11}$")
    private val TW_LOGIN = Regex("^[a-z0-9_]{3,25}$")
    private val SEEN_CHARS = Regex("^[A-Za-z0-9_-]*$")
    const val MAX_CHANNELS = 50
    const val MAX_LATER = 25
    /** 4096 octets par réglage, guillemets compris : 370 identifiants de 11 caractères au plus. */
    const val SEEN_MAX = 370
    private const val NAME_MAX = 32
    private const val LATER_TITLE_MAX = 70
    private const val LATER_CHANNEL_MAX = 30
    private const val SETTING_MAX_BYTES = 4000
    private const val ID_LEN = 11
    private val json = Json { encodeDefaults = true }

    fun isYoutubeVideoId(id: String): Boolean = YT_VIDEO.matches(id)

    private fun validChannel(p: String, id: String) = if (p == StreamPlatform.YOUTUBE) YT_ID.matches(id) else TW_LOGIN.matches(id)

    /** Chaînes propres : plateformes et identifiants valides, sans doublon, noms coupés à 32 caractères, 50 au plus. */
    fun cleanChannels(raw: List<FollowedChannel>): List<FollowedChannel> {
        val seen = HashSet<String>()
        val out = ArrayList<FollowedChannel>()
        for (c in raw) {
            if (c.p != StreamPlatform.YOUTUBE && c.p != StreamPlatform.TWITCH) continue
            val id = if (c.p == StreamPlatform.TWITCH) c.id.lowercase() else c.id
            if (!validChannel(c.p, id) || !seen.add(c.p + ":" + id)) continue
            out += FollowedChannel(c.p, id, c.n.trim().take(NAME_MAX).trim().ifEmpty { id })
            if (out.size >= MAX_CHANNELS) break
        }
        return out
    }

    /** Vidéos mises de côté : identifiants valides, sans doublon, titres coupés, 25 au plus. */
    fun cleanLater(raw: List<LaterVideo>): List<LaterVideo> =
        raw.filter { isYoutubeVideoId(it.id) }.distinctBy { it.id }.take(MAX_LATER)
            .map { LaterVideo(it.id, it.t.take(LATER_TITLE_MAX), it.c.take(LATER_CHANNEL_MAX)) }

    /** Coupe la liste (les derniers d'abord) jusqu'à ce qu'elle tienne dans un réglage du serveur. */
    fun fitChannels(list: List<FollowedChannel>): List<FollowedChannel> =
        fit(list) { json.encodeToString(ListSerializer(FollowedChannel.serializer()), it) }

    fun fitLater(list: List<LaterVideo>): List<LaterVideo> =
        fit(list) { json.encodeToString(ListSerializer(LaterVideo.serializer()), it) }

    private fun <T> fit(list: List<T>, encode: (List<T>) -> String): List<T> {
        var out = list
        while (out.isNotEmpty() && encode(out).encodeToByteArray().size > SETTING_MAX_BYTES) out = out.dropLast(1)
        return out
    }

    /** Suit une chaîne (en tête) ; null si la liste est déjà pleine. */
    fun follow(list: List<FollowedChannel>, ch: FollowedChannel): List<FollowedChannel>? {
        val rest = list.filterNot { it.p == ch.p && it.id == ch.id }
        if (rest.size >= MAX_CHANNELS) return null
        return fitChannels(cleanChannels(listOf(ch) + rest))
    }

    /** Met une vidéo de côté ou l'enlève ; renvoie la nouvelle liste et le nouvel état. */
    fun toggleLater(list: List<LaterVideo>, v: LaterVideo): Pair<List<LaterVideo>, Boolean> {
        val on = list.none { it.id == v.id }
        return (if (on) fitLater(cleanLater(listOf(v) + list)) else list.filterNot { it.id == v.id }) to on
    }

    /** Vidéos vues → chaîne compacte (identifiants valides collés, sans doublon, 370 au plus, la plus récente d'abord). */
    fun encodeSeen(ids: List<String>): String = ids.filter(::isYoutubeVideoId).distinct().take(SEEN_MAX).joinToString("")

    /** Chaîne compacte → identifiants ; une valeur abîmée donne une liste vide. */
    fun decodeSeen(raw: String?): List<String> {
        if (raw == null || raw.length % ID_LEN != 0 || !SEEN_CHARS.matches(raw)) return emptyList()
        return raw.chunked(ID_LEN).distinct().take(SEEN_MAX)
    }

    /** Coche ou décoche une vidéo (la plus récente en tête). */
    fun setSeen(ids: List<String>, id: String, on: Boolean): List<String> {
        val rest = ids.filterNot { it == id }
        return decodeSeen(encodeSeen(if (on) listOf(id) + rest else rest))
    }

    /** Nouvelles vidéos sans celles déjà annoncées en « Prochaines diffusions » (premières YouTube). */
    fun withoutUpcoming(videos: List<FeedVideo>, upcoming: List<UpcomingItem>): List<FeedVideo> {
        val ids = upcoming.filter { it.platform == StreamPlatform.YOUTUBE }.map { it.id }.toSet()
        return videos.filterNot { it.id in ids }
    }

    /** Durée relative arrondie (minutes sous l'heure, heures sous le jour, jours sous la semaine, puis semaines). */
    fun ago(thenMs: Long, nowMs: Long): Pair<Int, AgoUnit> {
        val sec = (nowMs - thenMs).coerceAtLeast(0) / 1000.0
        return when {
            sec < 3600 -> (sec / 60).roundToInt() to AgoUnit.Minute
            sec < 86_400 -> (sec / 3600).roundToInt() to AgoUnit.Hour
            sec < 7 * 86_400 -> (sec / 86_400).roundToInt() to AgoUnit.Day
            else -> (sec / (7 * 86_400)).roundToInt() to AgoUnit.Week
        }
    }

    /** Lecteur officiel d'une vidéo YouTube. */
    fun youtubeUrl(videoId: String): String = "https://www.youtube.com/watch?v=$videoId"

    /** Chaîne Twitch (le live s'y lance). */
    fun twitchUrl(login: String): String = "https://www.twitch.tv/$login"

    /** Adresse officielle d'une prochaine diffusion : la vidéo YouTube prévue, ou la chaîne Twitch. */
    fun upcomingUrl(u: UpcomingItem): String = if (u.platform == StreamPlatform.YOUTUBE) youtubeUrl(u.id) else twitchUrl(u.channelId)
}
