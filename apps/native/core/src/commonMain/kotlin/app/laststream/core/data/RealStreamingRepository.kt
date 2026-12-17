package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.bool
import app.laststream.core.api.obj
import app.laststream.core.model.ChannelHit
import app.laststream.core.model.FollowedChannel
import app.laststream.core.model.LaterVideo
import app.laststream.core.model.StreamFeed
import app.laststream.core.model.StreamPlatform
import app.laststream.core.model.StreamingRules
import app.laststream.core.model.UpcomingItem
import app.laststream.core.model.VideosPage
import app.laststream.core.repo.Settings
import app.laststream.core.repo.StreamingRepository
import io.ktor.http.HttpMethod
import io.ktor.http.encodeURLPathPart
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Espace Streaming sur l'API de prod, comme apps/web/src/data/channels.ts et data/videoSeen.ts : flag `GET /flags`
 * (`chaines`), listes dans les réglages du profil (`channels`, `channelsLater`, `channelsSeen`, synchronisés entre
 * appareils, copie sur l'appareil pour l'affichage immédiat), nouveautés `lt/channels/feed|videos|upcoming|browse|search`.
 */
class RealStreamingRepository(
    private val api: ApiClient,
    private val state: ProfileState,
    private val local: Settings,
) : StreamingRepository {
    private val json = Json { encodeDefaults = true }
    private val mEnabled = MutableStateFlow(false)
    private val mChannels = MutableStateFlow<List<FollowedChannel>>(emptyList())
    private val mLater = MutableStateFlow<List<LaterVideo>>(emptyList())
    private val mSeen = MutableStateFlow<List<String>>(emptyList())
    private val mSeenSet = MutableStateFlow<Set<String>>(emptySet())
    private var loadedFor: String? = null

    override val enabled: StateFlow<Boolean> = mEnabled
    override val channels: StateFlow<List<FollowedChannel>> = mChannels
    override val later: StateFlow<List<LaterVideo>> = mLater
    override val seen: StateFlow<Set<String>> = mSeenSet

    private val profileId: String get() = state.profile?.id ?: "local"
    private fun key(k: String) = "laststream.$k.$profileId"

    /** Copie de l'appareil, relue au changement de profil. */
    private fun ensureLocal() {
        if (loadedFor == profileId) return
        loadedFor = profileId
        mChannels.value = StreamingRules.cleanChannels(decode(local.get(key(CHANNELS))) { StreamingJson.followed(it) })
        mLater.value = StreamingRules.cleanLater(decode(local.get(key(LATER))) { StreamingJson.later(it) })
        useSeen(StreamingRules.decodeSeen(local.get(key(SEEN))))
    }

    private fun <T> decode(raw: String?, read: (JsonElement) -> List<T>): List<T> =
        raw?.let { runCatching { read(json.parseToJsonElement(it)) }.getOrNull() }.orEmpty()

    private fun useSeen(ids: List<String>) {
        mSeen.value = ids
        mSeenSet.value = ids.toSet()
    }

    override suspend fun refresh() {
        ensureLocal()
        val flags = runCatching { api.rootOrNull("flags") }.rethrowCancellation()
        // Serveur sans flags (404) : tout coupé ; injoignable : la valeur en vigueur reste.
        flags.onSuccess { mEnabled.value = (it as? JsonObject)?.bool("chaines") == true && state.profile?.kid != true }
        val id = state.profile?.id ?: return
        val settings = runCatching {
            (api.user("/profiles/${id.encodeURLPathPart()}/settings", JsonElement.serializer(), profileId = id) as? JsonObject)?.obj("settings")
        }.rethrowCancellation().getOrNull() ?: return
        settings[CHANNELS]?.let { mChannels.value = StreamingRules.cleanChannels(StreamingJson.followed(it)); storeChannels() }
        settings[LATER]?.let { mLater.value = StreamingRules.cleanLater(StreamingJson.later(it)); storeLater() }
        StreamingJson.seen(settings[SEEN])?.let { useSeen(StreamingRules.decodeSeen(it)); local.set(key(SEEN), StreamingRules.encodeSeen(mSeen.value)) }
    }

    private fun storeChannels() = local.set(key(CHANNELS), json.encodeToString(ListSerializer(FollowedChannel.serializer()), mChannels.value))

    private fun storeLater() = local.set(key(LATER), json.encodeToString(ListSerializer(LaterVideo.serializer()), mLater.value))

    /** Envoie un réglage au compte (profil ouvert seulement). */
    private suspend fun push(k: String, value: JsonElement) {
        val id = state.profile?.id ?: return
        api.userUnit("/profiles/${id.encodeURLPathPart()}/settings", HttpMethod.Put, JsonObject(mapOf(k to value)), profileId = id)
    }

    private fun ids(p: String) = mChannels.value.filter { it.p == p }.joinToString(",") { it.id }

    override suspend fun feed(): StreamFeed {
        val yt = ids(StreamPlatform.YOUTUBE)
        val tw = ids(StreamPlatform.TWITCH)
        if (yt.isEmpty() && tw.isEmpty()) return StreamFeed()
        return StreamingJson.feed(api.ltFresh("channels/feed", mapOf("yt" to yt, "tw" to tw), FEED_TIMEOUT_MS))
    }

    override suspend fun videos(offset: Int): VideosPage {
        val yt = ids(StreamPlatform.YOUTUBE)
        if (yt.isEmpty()) return VideosPage(emptyList(), false)
        return StreamingJson.videosPage(api.ltFresh("channels/videos", mapOf("yt" to yt, "offset" to offset.toString()), VIDEOS_TIMEOUT_MS))
    }

    override suspend fun upcoming(): List<UpcomingItem> {
        val yt = ids(StreamPlatform.YOUTUBE)
        val tw = ids(StreamPlatform.TWITCH)
        if (yt.isEmpty() && tw.isEmpty()) return emptyList()
        return StreamingJson.upcoming(api.ltFresh("channels/upcoming", mapOf("yt" to yt, "tw" to tw), UPCOMING_TIMEOUT_MS))
    }

    override suspend fun discover(platform: String, theme: String): List<ChannelHit> {
        val q = if (platform == StreamPlatform.TWITCH) mapOf("p" to platform) else mapOf("p" to platform, "cat" to theme)
        return StreamingJson.hits(api.ltFresh("channels/browse", q, FEED_TIMEOUT_MS))
    }

    override suspend fun searchChannels(query: String, platform: String): List<ChannelHit> =
        StreamingJson.hits(api.ltFresh("channels/search", mapOf("q" to query, "p" to platform), FEED_TIMEOUT_MS))

    override suspend fun avatars(channels: List<FollowedChannel>): Map<String, String> {
        val yt = channels.filter { it.p == StreamPlatform.YOUTUBE }.joinToString(",") { it.id }
        val tw = channels.filter { it.p == StreamPlatform.TWITCH }.joinToString(",") { it.id }
        if (yt.isEmpty() && tw.isEmpty()) return emptyMap()
        return StreamingJson.avatars(api.ltFresh("channels/avatars", mapOf("yt" to yt, "tw" to tw), AVATARS_TIMEOUT_MS))
    }

    override suspend fun follow(channel: FollowedChannel): Result<Boolean> = runCatching {
        ensureLocal()
        val next = StreamingRules.follow(mChannels.value, channel) ?: return@runCatching false
        saveChannels(next)
        true
    }.rethrowCancellation()

    override suspend fun unfollow(platform: String, id: String) {
        ensureLocal()
        runCatching { saveChannels(mChannels.value.filterNot { it.p == platform && it.id == id }) }.rethrowCancellation()
    }

    private suspend fun saveChannels(list: List<FollowedChannel>) {
        mChannels.value = list
        storeChannels()
        push(CHANNELS, json.encodeToJsonElement(ListSerializer(FollowedChannel.serializer()), list))
    }

    override suspend fun toggleLater(video: LaterVideo): Result<Boolean> = runCatching {
        ensureLocal()
        val (list, on) = StreamingRules.toggleLater(mLater.value, video)
        mLater.value = list
        storeLater()
        push(LATER, json.encodeToJsonElement(ListSerializer(LaterVideo.serializer()), list))
        on
    }.rethrowCancellation()

    override suspend fun markSeen(videoId: String, seen: Boolean) {
        ensureLocal()
        if (!StreamingRules.isYoutubeVideoId(videoId) || (videoId in mSeenSet.value) == seen) return
        useSeen(StreamingRules.setSeen(mSeen.value, videoId, seen))
        val packed = StreamingRules.encodeSeen(mSeen.value)
        local.set(key(SEEN), packed)
        runCatching { push(SEEN, JsonPrimitive(packed)) }.rethrowCancellation()
    }

    private companion object {
        const val CHANNELS = "channels"
        const val LATER = "channelsLater"
        const val SEEN = "channelsSeen"
        const val FEED_TIMEOUT_MS = 15_000L
        const val VIDEOS_TIMEOUT_MS = 30_000L
        const val UPCOMING_TIMEOUT_MS = 20_000L
        const val AVATARS_TIMEOUT_MS = 20_000L
    }
}
