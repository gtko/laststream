package app.laststream.ui.screens.detail

import app.laststream.core.model.CastMember
import app.laststream.core.model.Friend
import app.laststream.core.model.FriendWatching
import app.laststream.core.model.Handle
import app.laststream.core.model.MediaType
import app.laststream.core.model.PresenceStatus
import app.laststream.core.model.TitleDetail
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.Settings
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

private class MapSettings : Settings {
    val map = mutableMapOf<String, String>()
    override fun get(key: String): String? = map[key]
    override fun set(key: String, value: String?) {
        if (value == null) map.remove(key) else map[key] = value
    }
}

class DetailEnrichLogicTest {
    private val sampleMovie = TitleSummary(id = "42", type = MediaType.Movie, title = "Dune", year = 2021, rating = 8.2)
    private val sampleSeries = TitleSummary(id = "99", type = MediaType.Series, title = "Arcane", year = 2021, rating = 9.0)

    @Test
    fun ratingStoreClampToggleFormatAndPersist() {
        assertNull(DetailRatingStore.clampStars(null))
        assertNull(DetailRatingStore.clampStars(0.0))
        assertNull(DetailRatingStore.clampStars(Double.NaN))
        assertEquals(3.5, DetailRatingStore.clampStars(3.4))
        assertEquals(5.0, DetailRatingStore.clampStars(7.0))
        assertEquals(0.5, DetailRatingStore.clampStars(0.1))

        assertEquals(4.5, DetailRatingStore.toggleStar(null, 4.5))
        assertNull(DetailRatingStore.toggleStar(4.5, 4.5))
        assertNull(DetailRatingStore.toggleStar(4.5, 0.0))

        assertEquals("★★★★½", DetailRatingStore.starsText(4.5))
        assertEquals("★★★", DetailRatingStore.starsText(3.0))
        assertEquals("", DetailRatingStore.starsText(0.0))
        assertEquals("4,5 / 5", DetailRatingStore.formatStars(4.5, french = true))
        assertEquals("4.5 / 5", DetailRatingStore.formatStars(4.5, french = false))
        assertEquals("4 / 5", DetailRatingStore.formatStars(4.0, french = true))
        assertEquals("", DetailRatingStore.formatStars(0.0, french = true))

        val r1 = DetailRatingStore.toggleReaction(emptySet(), "love")
        assertTrue("love" in r1)
        assertTrue(DetailRatingStore.toggleReaction(r1, "love").isEmpty())
        assertEquals("♥ Coup de cœur", DetailRatingStore.reactionLabel("love", french = true))
        assertEquals("♥ Loved it", DetailRatingStore.reactionLabel("love", french = false))
        assertEquals("unknown", DetailRatingStore.reactionLabel("unknown", french = true))
        assertEquals(280, DetailRatingStore.sanitizeReview("a".repeat(320)).length)

        val settings = MapSettings()
        assertTrue(DetailRatingStore.load(settings, MediaType.Movie, "42").isEmpty)
        val saved = DetailPersonalRating(stars = 4.5, review = "Superbe film", reactions = setOf("love", "gripping"))
        assertFalse(saved.isEmpty)
        DetailRatingStore.save(settings, MediaType.Movie, "42", saved)
        val loaded = DetailRatingStore.load(settings, MediaType.Movie, "42")
        assertEquals(4.5, loaded.stars)
        assertEquals("Superbe film", loaded.review)
        assertEquals(setOf("love", "gripping"), loaded.reactions)

        DetailRatingStore.save(settings, MediaType.Series, "99", DetailPersonalRating())
        assertTrue(DetailRatingStore.load(settings, MediaType.Series, "99").isEmpty)
    }

    @Test
    fun shareModelUrlMessageAndFriendsFilter() {
        assertEquals("https://ls.app/#/detail/movie/42", DetailShareModel.shareUrl("https://ls.app/", MediaType.Movie, "42"))
        assertEquals("https://laststream.app/#/detail/series/99", DetailShareModel.shareUrl("", MediaType.Series, "99"))

        val msgFr = DetailShareModel.shareMessage(sampleMovie, "https://ls.app/#/detail/movie/42", "À voir !", french = true)
        assertTrue(msgFr.contains("À voir !") && msgFr.contains("Film") && msgFr.contains("2021"))
        val msgEn = DetailShareModel.shareMessage(sampleSeries, "https://ls.app/#/detail/series/99", "", french = false)
        assertTrue(msgEn.contains("Series") && !msgEn.startsWith("\n"))

        val friends = listOf(
            Friend("1", Handle("Alice", "0001"), "#fff"),
            Friend("2", Handle("Bob", "0002"), "#fff", muted = true),
            Friend("3", Handle("Charlie", "0003"), "#fff", nickname = "Chacha"),
        )
        assertEquals(2, DetailShareModel.filterFriends(friends, "").size)
        assertEquals(listOf("3"), DetailShareModel.filterFriends(friends, "chacha").map { it.pid })
        assertEquals(listOf("1"), DetailShareModel.filterFriends(friends, "0001").map { it.pid })
    }

    @Test
    fun watchWithModelRanksFriendsAndFormatsLabels() {
        val friends = listOf(
            Friend("off", Handle("Zoe", "1"), "#000", status = PresenceStatus.Offline),
            Friend("fav", Handle("Max", "2"), "#000", status = PresenceStatus.Offline, favorite = true),
            Friend("on", Handle("Leo", "3"), "#000", status = PresenceStatus.Online),
            Friend("watch", Handle("Nina", "4"), "#000", status = PresenceStatus.Online, watching = FriendWatching(sampleMovie)),
            Friend("muted", Handle("Ghost", "5"), "#000", status = PresenceStatus.Online, muted = true),
        )
        val ranked = DetailWatchWithModel.rankFriends(friends, MediaType.Movie, "42")
        assertEquals(listOf("watch", "on", "fav", "off"), ranked.map { it.friend.pid })
        assertEquals(WatchWithReason.WatchingSame, ranked[0].reason)
        assertEquals(WatchWithReason.Online, ranked[1].reason)
        assertEquals(WatchWithReason.Favorite, ranked[2].reason)
        assertEquals(WatchWithReason.Offline, ranked[3].reason)

        for (r in WatchWithReason.entries) {
            assertTrue(DetailWatchWithModel.reasonLabel(r, true).isNotBlank())
            assertTrue(DetailWatchWithModel.reasonLabel(r, false).isNotBlank())
        }
        assertEquals("Lancer une Watch Party", DetailWatchWithModel.launchLabel(emptyList(), true))
        assertEquals("Start Watch Party", DetailWatchWithModel.launchLabel(emptyList(), false))
        assertEquals("Lancer avec Nina", DetailWatchWithModel.launchLabel(listOf("Nina"), true))
        assertEquals("Start with Nina", DetailWatchWithModel.launchLabel(listOf("Nina"), false))
        assertEquals("Lancer avec Nina + 2", DetailWatchWithModel.launchLabel(listOf("Nina", "Leo", "Max"), true))
        assertEquals("Start with Nina + 2", DetailWatchWithModel.launchLabel(listOf("Nina", "Leo", "Max"), false))

        assertEquals("Dans 2 h", DetailWatchWithModel.offsetLabel(2, true))
        assertEquals("Demain", DetailWatchWithModel.offsetLabel(24, true))
        assertEquals("Dans 2 jours", DetailWatchWithModel.offsetLabel(48, true))
        assertEquals("In 5 h", DetailWatchWithModel.offsetLabel(5, false))
        assertEquals(10_000L + 2 * 3_600_000L, DetailWatchWithModel.eveningStartsAt(10_000L, 2))
    }

    @Test
    fun whyModelAndVfWatchStoreAndEpisodeEndTime() {
        val fullDetail = TitleDetail(
            summary = sampleMovie,
            genres = listOf("Sci-Fi", "Aventure"),
            directors = listOf("Denis Villeneuve"),
            cast = listOf(CastMember("1", "Timothée Chalamet"), CastMember("2", "Zendaya")),
        )
        val reasonsFr = DetailWhyModel.reasons(fullDetail, inList = true, following = true, personal = DetailPersonalRating(stars = 5.0), french = true)
        assertTrue(reasonsFr.size >= 5)
        val reasonsEn = DetailWhyModel.reasons(fullDetail.copy(summary = sampleSeries), inList = false, following = true, personal = null, french = false)
        assertTrue(reasonsEn.any { it.heading == "Created by" })
        val fallback = DetailWhyModel.reasons(TitleDetail(TitleSummary("1", MediaType.Movie, "X")), false, false, null, true)
        assertEquals(1, fallback.size)
        val onlyList = DetailWhyModel.reasons(TitleDetail(TitleSummary("1", MediaType.Movie, "X")), true, false, null, false)
        assertTrue(onlyList.any { it.body.contains("My List") })

        val settings = MapSettings()
        assertNull(VfWatchStore.load(settings, "99"))
        val entry = VfWatchEntry("99", "Arcane", season = 2, episode = 3, lang = "fr", wholeSeries = true)
        VfWatchStore.save(settings, entry)
        assertEquals(entry, VfWatchStore.load(settings, "99"))
        assertEquals("VF · S2 É3 et suivants", VfWatchStore.summaryLabel(entry, true))
        assertEquals("French dub (VF) · S2 E3", VfWatchStore.summaryLabel(entry.copy(wholeSeries = false), false))
        for (lang in VfWatchStore.DUB_LANGS) {
            assertTrue(VfWatchStore.dubName(lang, true).isNotBlank())
            assertTrue(VfWatchStore.dubName(lang, false).isNotBlank())
        }
        VfWatchStore.remove(settings, "99")
        assertNull(VfWatchStore.load(settings, "99"))

        assertEquals("", EndTime.episodeEndsText(null, null, 0L, 0, true))
        assertEquals("", EndTime.episodeEndsText(0, null, 0L, 0, true))
        assertEquals("Fini vers 1 h 00", EndTime.episodeEndsText(60, 0.0, 0L, 0, true))
        assertEquals("Ends around 12:30 AM", EndTime.episodeEndsText(60, 1800.0, 0L, 0, false))
    }
}
