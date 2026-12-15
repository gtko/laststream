package app.laststream.core.props

import app.laststream.core.model.AgoUnit
import app.laststream.core.model.FeedVideo
import app.laststream.core.model.FollowedChannel
import app.laststream.core.model.LaterVideo
import app.laststream.core.model.StreamPlatform
import app.laststream.core.model.StreamingRules
import app.laststream.core.model.UpcomingItem
import io.kotest.property.Arb
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.boolean
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.long
import io.kotest.property.arbitrary.string
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Concept 9 — propriétés des règles de l'espace Streaming (StreamingRules). */
class StreamingPropertyTest {
    private val idChars = ('a'..'z') + ('A'..'Z') + ('0'..'9') + listOf('_', '-')
    private val videoId = arbitrary { (1..11).map { idChars[Arb.int(0 until idChars.size).bind()] }.joinToString("") }
    private val anyId = arbitrary { if (Arb.boolean().bind()) videoId.bind() else Arb.string(0..14).bind() }
    private val channel = arbitrary {
        val p = Arb.element(StreamPlatform.YOUTUBE, StreamPlatform.TWITCH, "xx").bind()
        val id = when (p) {
            StreamPlatform.YOUTUBE -> "UC" + (1..22).map { idChars[Arb.int(0 until idChars.size).bind()] }.joinToString("")
            else -> "Streamer_" + Arb.int(0..99).bind()
        }
        FollowedChannel(p, id, Arb.string(0..50).bind())
    }

    @Test
    fun cleanChannelsGardeDesChainesValidesEtUniques() = runTest {
        checkAll(PROPS, Arb.list(channel, 0..70)) { raw ->
            val clean = StreamingRules.cleanChannels(raw)
            assertTrue(clean.size <= StreamingRules.MAX_CHANNELS)
            assertEquals(clean.map { it.p + it.id }.distinct(), clean.map { it.p + it.id })
            assertTrue(clean.all { it.p != "xx" && it.n.length <= 32 && it.n.isNotEmpty() })
            assertEquals(clean, StreamingRules.cleanChannels(clean))
            val fit = StreamingRules.fitChannels(clean)
            assertEquals(clean.take(fit.size), fit)
        }
    }

    @Test
    fun suivreMetLaChaineEnTete() = runTest {
        checkAll(PROPS, Arb.list(channel, 0..55), channel) { raw, ch ->
            val list = StreamingRules.cleanChannels(raw)
            val after = StreamingRules.follow(list, ch)
            val valid = StreamingRules.cleanChannels(listOf(ch)).firstOrNull()
            if (after != null && valid != null) assertEquals(valid.p + valid.id, after.first().p + after.first().id)
            if (after == null) assertTrue(list.count { !(it.p == ch.p && it.id == ch.id) } >= StreamingRules.MAX_CHANNELS)
        }
    }

    @Test
    fun aRegarderPlusTardBascule() = runTest {
        checkAll(PROPS, Arb.list(videoId, 0..30), videoId, Arb.string(0..90)) { ids, id, title ->
            val list = StreamingRules.cleanLater(ids.map { LaterVideo(it, title, title) })
            assertTrue(list.size <= StreamingRules.MAX_LATER && list.all { it.t.length <= 70 && it.c.length <= 30 })
            val (on, added) = StreamingRules.toggleLater(list, LaterVideo(id, title))
            assertEquals(list.none { it.id == id }, added)
            if (added && id.length == 11) assertEquals(id, on.first().id)
            if (!added) assertTrue(on.none { it.id == id })
            assertEquals(StreamingRules.fitLater(on), on)
        }
    }

    @Test
    fun vuesSeRelisent() = runTest {
        checkAll(PROPS, Arb.list(anyId, 0..40), videoId, Arb.boolean()) { ids, id, on ->
            val valid = ids.filter(StreamingRules::isYoutubeVideoId).distinct()
            assertEquals(valid.take(StreamingRules.SEEN_MAX), StreamingRules.decodeSeen(StreamingRules.encodeSeen(ids)))
            val after = StreamingRules.setSeen(valid, id, on)
            if (id.length == 11) assertEquals(on, id in after)
            assertTrue(StreamingRules.decodeSeen(StreamingRules.encodeSeen(ids) + "x").isEmpty())
        }
    }

    @Test
    fun ilYAUneDureePositive() = runTest {
        checkAll(PROPS, Arb.long(0L, 4_000_000_000_000L), Arb.long(0L, 60L * 86_400_000L)) { now, delta ->
            val (n, unit) = StreamingRules.ago(now - delta, now)
            assertTrue(n >= 0)
            val expected = when {
                delta < 3_600_000 -> AgoUnit.Minute
                delta < 86_400_000 -> AgoUnit.Hour
                delta < 7 * 86_400_000L -> AgoUnit.Day
                else -> AgoUnit.Week
            }
            assertEquals(expected, unit)
            assertEquals(0 to AgoUnit.Minute, StreamingRules.ago(now + delta, now))
        }
    }

    @Test
    fun adressesOfficiellesEtProchainesDiffusions() = runTest {
        checkAll(PROPS, Arb.list(videoId, 0..10), Arb.list(videoId, 0..10), Arb.boolean()) { vids, ups, yt ->
            val videos = vids.map { FeedVideo(it, "t", "UC", "c") }
            val p = if (yt) StreamPlatform.YOUTUBE else StreamPlatform.TWITCH
            val upcoming = ups.map { UpcomingItem(p, it, "login", "c", "t", "2026-12-15T20:00:00Z") }
            val left = StreamingRules.withoutUpcoming(videos, upcoming)
            assertTrue(left.none { yt && it.id in ups })
            assertEquals(videos.filterNot { yt && it.id in ups }, left)
            upcoming.forEach { u ->
                val url = StreamingRules.upcomingUrl(u)
                assertEquals(if (yt) StreamingRules.youtubeUrl(u.id) else StreamingRules.twitchUrl("login"), url)
            }
        }
    }
}
