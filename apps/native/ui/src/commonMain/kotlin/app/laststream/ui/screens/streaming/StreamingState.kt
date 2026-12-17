package app.laststream.ui.screens.streaming

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.laststream.core.api.parseIsoMillis
import app.laststream.core.i18n.TvTexts
import app.laststream.core.model.AgoUnit
import app.laststream.core.model.ChannelHit
import app.laststream.core.model.FeedVideo
import app.laststream.core.model.FollowedChannel
import app.laststream.core.model.StreamFeed
import app.laststream.core.model.StreamPlatform
import app.laststream.core.model.StreamingRules
import app.laststream.core.model.TvTime
import app.laststream.core.model.UpcomingItem
import app.laststream.core.repo.StreamingRepository
import kotlinx.coroutines.CancellationException

private inline fun <T> attempt(block: () -> T): T? = try {
    block()
} catch (e: CancellationException) {
    throw e
} catch (_: Exception) {
    null
}

/**
 * Données de l'espace Streaming (apps/web/src/ui/channels/streaming.ts `showStreaming`) : nouveautés, prochaines
 * diffusions, lives populaires (onglet En direct sans live), vidéos de l'onglet Vidéos (défilement infini, moreVideos.ts).
 */
@Stable
internal class StreamingState(private val repo: StreamingRepository) {
    var feed by mutableStateOf<StreamFeed?>(null); private set
    var upcoming by mutableStateOf<List<UpcomingItem>>(emptyList()); private set
    /** Lives populaires : null pendant le chargement, vide si indisponibles. */
    var popular by mutableStateOf<List<ChannelHit>?>(null); private set
    var videos by mutableStateOf<List<FeedVideo>>(emptyList()); private set
    var more by mutableStateOf(true); private set
    var avatars by mutableStateOf<Map<String, String>>(emptyMap()); private set
    private var loadingMore = false
    private val avatarTried = HashSet<String>()

    /** Relit les nouveautés (échec : flux vide marqué partiel, comme le web). */
    suspend fun load() {
        repo.refresh()
        feed = attempt { repo.feed() } ?: StreamFeed(partial = true)
        upcoming = attempt { repo.upcoming() }.orEmpty()
    }

    /** Charge les avatars manquants des chaînes suivies (une seule tentative par identifiant sur la session). */
    suspend fun loadAvatars(channels: List<FollowedChannel>) {
        val missing = channels.filter { it.id !in avatars && avatarTried.add(it.p + ":" + it.id) }
        if (missing.isEmpty()) return
        val fetched = attempt { repo.avatars(missing) }.orEmpty()
        if (fetched.isNotEmpty()) avatars = avatars + fetched
    }

    /** Mémorise les avatars déjà connus dans des cartes de recherche / découverte. */
    fun rememberAvatars(hits: List<ChannelHit>) {
        val fresh = hits.mapNotNull { h -> h.avatar?.takeIf { h.id !in avatars }?.let { h.id to it } }.toMap()
        if (fresh.isNotEmpty()) avatars = avatars + fresh
    }

    /** Lives Twitch populaires, une fois. */
    suspend fun loadPopular() {
        if (popular != null) return
        popular = attempt { repo.discover(StreamPlatform.TWITCH) }.orEmpty()
    }

    /** Page suivante de l'onglet Vidéos (une à la fois, rien quand il n'y en a plus). */
    suspend fun loadMore() {
        if (loadingMore || !more) return
        loadingMore = true
        val page = attempt { repo.videos(videos.size) }
        if (page == null) more = false else {
            val known = videos.map { it.id }.toSet()
            videos = videos + page.videos.filter { it.id !in known }
            more = page.more && page.videos.isNotEmpty()
        }
        loadingMore = false
    }
}

/** « il y a 3 h » d'une date ISO 8601, vide si illisible. */
internal fun agoLabel(iso: String, nowMs: Long, t: TvTexts): String {
    val at = parseIsoMillis(iso) ?: return ""
    val (n, unit) = StreamingRules.ago(at, nowMs)
    if (unit == AgoUnit.Minute && n < 1) return t.justNow
    val template = when (unit) {
        AgoUnit.Minute -> t.agoMinutes
        AgoUnit.Hour -> t.agoHours
        AgoUnit.Day -> t.agoDays
        AgoUnit.Week -> t.agoWeeks
    }
    return template.replace("{n}", n.toString())
}

/** « depuis 2 h 14 » : durée d'un live. */
internal fun sinceLabel(iso: String, nowMs: Long, t: TvTexts): String {
    val at = parseIsoMillis(iso) ?: return ""
    val min = ((nowMs - at) / 60_000).coerceAtLeast(0)
    return if (min < 60) t.sinceMin.replace("{m}", min.toString())
    else t.sinceHours.replace("{h}", (min / 60).toString()).replace("{m}", (min % 60).toString().padStart(2, '0'))
}

/** Quand commence une diffusion prévue : « Dans 25 min », « Aujourd'hui · 21:00 », « Demain · 18:30 », « 2026-12-18 · 20:00 ». */
internal fun whenLabel(iso: String, nowMs: Long, offsetMin: Int, t: TvTexts): String {
    val at = parseIsoMillis(iso) ?: return ""
    val min = (at - nowMs) / 60_000
    if (min <= 0) return t.anyMinute
    if (min < 60) return t.inMinutes.replace("{m}", min.toString())
    val sec = at / 1000
    val hour = TvTime.hhmm(sec, offsetMin)
    val days = TvTime.localDay(sec, offsetMin) - TvTime.localDay(nowMs / 1000, offsetMin)
    return when (days) {
        0L -> t.today.replace("{h}", hour)
        1L -> t.tomorrow.replace("{h}", hour)
        else -> TvTime.localDate(sec, offsetMin) + " · " + hour
    }
}

/** « 1 240 » / « 12,4 k » : nombre de spectateurs. */
internal fun countLabel(n: Int): String = when {
    n >= 1_000_000 -> ((n / 100_000) / 10.0).toString().removeSuffix(".0") + " M"
    n >= 10_000 -> ((n / 100) / 10.0).toString().removeSuffix(".0") + " k"
    else -> n.toString()
}
