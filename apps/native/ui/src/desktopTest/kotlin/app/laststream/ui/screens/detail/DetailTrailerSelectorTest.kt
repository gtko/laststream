package app.laststream.ui.screens.detail

import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleDetail
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.TrailerVideo
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class DetailTrailerSelectorTest {
    private val summary = TitleSummary(id = "457", type = MediaType.Movie, title = "Test Film")

    @Test
    fun validatesYoutubeKeys() {
        assertTrue(TrailerSelector.isValidYoutubeKey("dQw4w9WgXcQ"))
        assertTrue(TrailerSelector.isValidYoutubeKey("abc_123-XYZ"))
        assertFalse(TrailerSelector.isValidYoutubeKey(null))
        assertFalse(TrailerSelector.isValidYoutubeKey(""))
        assertFalse(TrailerSelector.isValidYoutubeKey("short"))
        assertFalse(TrailerSelector.isValidYoutubeKey("bad/key?x=1"))
    }

    @Test
    fun ranksByLanguageTypeOfficialAndDateAndDeduplicates() {
        val detail = TitleDetail(
            summary = summary,
            trailers = listOf(
                TrailerVideo(key = "invalid!", name = "Bad", type = "Trailer", lang = "fr", official = true),
                TrailerVideo(key = "enTeaser01", name = "EN Teaser", type = "Teaser", lang = "en", official = true, publishedAt = "2026-01-01"),
                TrailerVideo(key = "frTeaser01", name = "FR Teaser", type = "Teaser", lang = "fr", official = true, publishedAt = "2026-01-01"),
                TrailerVideo(key = "frTrailOld", name = "FR Old", type = "Trailer", lang = "fr", official = true, publishedAt = "2025-01-01"),
                TrailerVideo(key = "frTrailNew", name = "FR New", type = "Trailer", lang = "fr", official = true, publishedAt = "2026-02-01"),
                TrailerVideo(key = "frTrailNew", name = "FR New Dup", type = "Trailer", lang = "fr", official = true, publishedAt = "2026-02-01"),
                TrailerVideo(key = "frFan00001", name = "FR Unofficial", type = "Trailer", lang = "fr", official = false, publishedAt = "2026-03-01"),
                TrailerVideo(key = "deTrail001", name = "DE Trailer", type = "Trailer", lang = "de", official = true, publishedAt = "2026-03-01"),
            ),
        )
        val ranked = TrailerSelector.candidates(detail, preferredLang = "fr")
        assertEquals(
            listOf("frTrailNew", "frTrailOld", "frFan00001", "frTeaser01", "enTeaser01", "deTrail001"),
            ranked.map { it.key },
        )
        assertEquals("frTrailNew", TrailerSelector.best(detail, "fr")?.key)
    }

    @Test
    fun fallsBackToLegacyTrailerYoutubeKey() {
        val detail = TitleDetail(summary = summary, trailerYoutubeKey = "legacyKey11")
        val best = TrailerSelector.best(detail, "fr")
        assertEquals("legacyKey11", best?.key)

        val empty = TitleDetail(summary = summary, trailerYoutubeKey = "bad!")
        assertNull(TrailerSelector.best(empty, "fr"))
    }

    @Test
    fun buildsCleanWatchAndEmbedUrls() {
        assertEquals("https://www.youtube.com/watch?v=dQw4w9WgXcQ", TrailerSelector.watchUrl("dQw4w9WgXcQ"))
        assertEquals(
            "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&mute=1&rel=0&playsinline=1&start=20",
            TrailerSelector.embedUrl("dQw4w9WgXcQ", muted = true, startSec = 20),
        )
        assertEquals(
            "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&mute=0&rel=0&playsinline=1&start=0",
            TrailerSelector.embedUrl("dQw4w9WgXcQ", muted = false, startSec = -5),
        )
    }

    @Test
    fun nextAvailableSkipsCurrentAndFailedKeys() {
        val list = listOf(
            TrailerVideo(key = "key00001"),
            TrailerVideo(key = "key00002"),
            TrailerVideo(key = "key00003"),
        )
        assertEquals("key00002", TrailerSelector.nextAvailable(list, setOf("key00001"), "key00001")?.key)
        assertEquals("key00003", TrailerSelector.nextAvailable(list, setOf("key00001", "key00002"), "key00002")?.key)
        assertNull(TrailerSelector.nextAvailable(list, setOf("key00001", "key00002", "key00003"), "key00003"))
    }
}
