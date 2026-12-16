package app.laststream.core.demo

import app.laststream.core.model.ChannelHit
import app.laststream.core.model.FeedLive
import app.laststream.core.model.FeedVideo
import app.laststream.core.model.FollowedChannel
import app.laststream.core.model.LaterVideo
import app.laststream.core.model.StreamFeed
import app.laststream.core.model.StreamPlatform
import app.laststream.core.model.StreamingRules
import app.laststream.core.model.UpcomingItem
import app.laststream.core.model.VideosPage
import app.laststream.core.repo.StreamingRepository
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** Espace Streaming de démonstration : la chaîne YouTube de la fondation Blender et ses films libres, un live fictif. */
class DemoStreamingRepository : StreamingRepository {
    private val blender = FollowedChannel(StreamPlatform.YOUTUBE, "UCSMOQeBJ2RAnuFungnQOxLg", "Blender")
    private val streamer = FollowedChannel(StreamPlatform.TWITCH, "demo_streamer", "Démo Live")
    private val videoIds = listOf(
        "aqz-KE-bpKQ" to "Big Buck Bunny", "eRsGyueVLvQ" to "Sintel", "R6MlUcmOul8" to "Tears of Steel",
        "Y-rmzh0PI3c" to "Cosmos Laundromat", "TLkA0RELQ1g" to "Elephants Dream",
    )
    private val all = videoIds.mapIndexed { i, (id, title) ->
        FeedVideo(id, title, blender.id, blender.n, published = "2026-12-${(14 - i).toString().padStart(2, '0')}T18:00:00Z", thumb = "https://i.ytimg.com/vi/$id/hqdefault.jpg")
    }

    private val mEnabled = MutableStateFlow(true)
    private val mChannels = MutableStateFlow(listOf(blender, streamer))
    private val mLater = MutableStateFlow(listOf(LaterVideo(all[1].id, all[1].title, blender.n)))
    private val mSeen = MutableStateFlow(setOf(all[4].id))

    override val enabled: StateFlow<Boolean> = mEnabled
    override val channels: StateFlow<List<FollowedChannel>> = mChannels
    override val later: StateFlow<List<LaterVideo>> = mLater
    override val seen: StateFlow<Set<String>> = mSeen

    override suspend fun refresh() {}

    override suspend fun feed(): StreamFeed {
        val followed = mChannels.value
        val videos = if (followed.any { it.id == blender.id }) all.take(3) else emptyList()
        val lives = if (followed.any { it.id == streamer.id }) {
            listOf(FeedLive(streamer.id, streamer.n, "Atelier Blender en direct", game = "Art", viewers = 1240, startedAt = "2026-12-15T09:00:00Z"))
        } else emptyList()
        return StreamFeed(videos, lives, twitch = true)
    }

    override suspend fun videos(offset: Int): VideosPage {
        if (mChannels.value.none { it.p == StreamPlatform.YOUTUBE }) return VideosPage(emptyList(), false)
        val page = all.drop(offset).take(PAGE)
        return VideosPage(page, offset + page.size < all.size)
    }

    override suspend fun upcoming(): List<UpcomingItem> =
        if (mChannels.value.isEmpty()) emptyList()
        else listOf(UpcomingItem(StreamPlatform.TWITCH, "slot-1", streamer.id, streamer.n, "Modélisation d’un phare", "2026-12-16T19:00:00Z", category = "Art"))

    private val hits = listOf(
        ChannelHit(StreamPlatform.TWITCH, "demo_streamer", "Démo Live", meta = "Art", live = true),
        ChannelHit(StreamPlatform.TWITCH, "autre_live", "Autre live", meta = "Musique", live = true),
        ChannelHit(StreamPlatform.YOUTUBE, blender.id, "Blender", meta = "Animation"),
    )

    override suspend fun discover(platform: String, theme: String): List<ChannelHit> = hits.filter { it.platform == platform }

    override suspend fun searchChannels(query: String, platform: String): List<ChannelHit> =
        hits.filter { it.platform == platform && it.name.contains(query.trim(), ignoreCase = true) }

    override suspend fun follow(channel: FollowedChannel): Result<Boolean> {
        val next = StreamingRules.follow(mChannels.value, channel) ?: return Result.success(false)
        mChannels.value = next
        return Result.success(true)
    }

    override suspend fun unfollow(platform: String, id: String) {
        mChannels.value = mChannels.value.filterNot { it.p == platform && it.id == id }
    }

    override suspend fun toggleLater(video: LaterVideo): Result<Boolean> {
        val (list, on) = StreamingRules.toggleLater(mLater.value, video)
        mLater.value = list
        return Result.success(on)
    }

    override suspend fun markSeen(videoId: String, seen: Boolean) {
        mSeen.value = StreamingRules.setSeen(mSeen.value.toList(), videoId, seen).toSet()
    }

    private companion object {
        const val PAGE = 3
    }
}
