package app.laststream.core.data

import app.laststream.core.api.bool
import app.laststream.core.api.int
import app.laststream.core.api.long
import app.laststream.core.api.objects
import app.laststream.core.api.str
import app.laststream.core.model.ChannelHit
import app.laststream.core.model.FeedLive
import app.laststream.core.model.FeedVideo
import app.laststream.core.model.FollowedChannel
import app.laststream.core.model.LaterVideo
import app.laststream.core.model.StreamFeed
import app.laststream.core.model.StreamPlatform
import app.laststream.core.model.UpcomingItem
import app.laststream.core.model.VideosPage
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** Lecture des réponses `lt/channels/…` (services/core/src/lt/channels.ts) et des réglages du profil (`channels`, …). */
internal object StreamingJson {
    private fun https(s: String?): String? = s?.takeIf { it.startsWith("https://") }

    fun video(o: JsonObject): FeedVideo? {
        val id = o.str("id")?.takeIf { it.isNotBlank() } ?: return null
        return FeedVideo(
            id, o.str("title").orEmpty(), o.str("channelId").orEmpty(), o.str("channel").orEmpty(),
            published = o.str("published").orEmpty(), thumb = https(o.str("thumb")), views = o.long("views"),
        )
    }

    fun live(o: JsonObject): FeedLive? {
        val login = o.str("login")?.takeIf { it.isNotBlank() } ?: return null
        return FeedLive(
            login, o.str("channel") ?: login, o.str("title").orEmpty(), game = o.str("game").orEmpty(),
            viewers = o.int("viewers") ?: 0, startedAt = o.str("startedAt").orEmpty(), thumb = https(o.str("thumb")),
        )
    }

    fun feed(el: JsonElement): StreamFeed {
        val o = el as? JsonObject ?: return StreamFeed(partial = true)
        return StreamFeed(
            o.objects("videos").mapNotNull(::video), o.objects("lives").mapNotNull(::live),
            twitch = o.bool("twitch") == true, partial = o.bool("partial") == true,
        )
    }

    fun videosPage(el: JsonElement): VideosPage {
        val o = el as? JsonObject ?: return VideosPage(emptyList(), false)
        return VideosPage(o.objects("videos").mapNotNull(::video), o.bool("more") == true)
    }

    fun upcoming(el: JsonElement): List<UpcomingItem> = (el as? JsonObject)?.objects("items").orEmpty().mapNotNull { o ->
        val id = o.str("id") ?: return@mapNotNull null
        val start = o.str("start") ?: return@mapNotNull null
        UpcomingItem(
            platform = if (o.str("platform") == StreamPlatform.TWITCH) StreamPlatform.TWITCH else StreamPlatform.YOUTUBE,
            id = id, channelId = o.str("channelId").orEmpty(), channel = o.str("channel").orEmpty(), title = o.str("title").orEmpty(),
            start = start, category = o.str("category").orEmpty(), thumb = https(o.str("thumb")), premiere = o.bool("premiere") == true,
        )
    }

    fun hits(el: JsonElement): List<ChannelHit> = (el as? JsonObject)?.objects("hits").orEmpty().mapNotNull { o ->
        val id = o.str("id") ?: return@mapNotNull null
        ChannelHit(
            platform = if (o.str("platform") == StreamPlatform.TWITCH) StreamPlatform.TWITCH else StreamPlatform.YOUTUBE,
            id = id, name = o.str("name") ?: id, avatar = https(o.str("avatar")), meta = o.str("meta").orEmpty(), live = o.bool("live") == true,
        )
    }

    /** Réglage `channels` (liste brute, nettoyée ensuite par les règles). */
    fun followed(el: JsonElement?): List<FollowedChannel> = (el as? JsonArray).orEmpty().filterIsInstance<JsonObject>().mapNotNull { o ->
        val p = o.str("p") ?: return@mapNotNull null
        val id = o.str("id") ?: return@mapNotNull null
        FollowedChannel(p, id, o.str("n").orEmpty())
    }

    fun later(el: JsonElement?): List<LaterVideo> = (el as? JsonArray).orEmpty().filterIsInstance<JsonObject>().mapNotNull { o ->
        o.str("id")?.let { LaterVideo(it, o.str("t").orEmpty(), o.str("c").orEmpty()) }
    }

    /** Réglage `channelsSeen` : chaîne compacte, null si absent ou d'un autre type. */
    fun seen(el: JsonElement?): String? = (el as? JsonPrimitive)?.takeIf { it.isString }?.content

    /** Réponse `lt/channels/avatars` : objet plat identifiant → URL HTTPS. */
    fun avatars(el: JsonElement): Map<String, String> = (el as? JsonObject).orEmpty().mapNotNull { (k, v) ->
        val url = (v as? JsonPrimitive)?.takeIf { it.isString }?.content?.let(::https)
        if (k.isBlank() || url == null) null else k to url
    }.toMap()
}
