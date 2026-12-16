package app.laststream.ui.screens.player

import app.laststream.core.model.Friend
import app.laststream.core.model.FriendWatching
import app.laststream.core.model.FriendsSnapshot
import app.laststream.core.model.Handle
import app.laststream.core.model.MediaType
import app.laststream.core.model.PartyMedia
import app.laststream.core.model.PartyRoom
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.PresenceStatus
import app.laststream.core.model.StreamSource
import app.laststream.core.model.TitleSummary
import io.kotest.property.Arb
import io.kotest.property.PropTestConfig
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.boolean
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.long
import io.kotest.property.arbitrary.numericDouble
import io.kotest.property.arbitrary.orNull
import io.kotest.property.checkAll
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Propriétés (graine fixe) et cas limites : 4K légère, logique sociale lecteur et plage d'extrait. */
class PlayerWebParityPropertyTest {
    private val props = PropTestConfig(seed = 20261216L, iterations = 250)

    private val richSource = arbitrary {
        val id = Arb.int(0..50).bind()
        val res = Arb.element(listOf("2160p", "4K", "1080p", "720p")).bind()
        val kind = Arb.element(listOf("WEB-DL", "BluRay", "REMUX", "BDREMUX", "WEBRip")).bind()
        val codec = Arb.element(listOf("HEVC", "AV1", "H264", "")).bind()
        val hdr = Arb.element(listOf("DV", "HDR10+", "HDR", "")).bind()
        StreamSource(
            id = "s$id",
            label = listOf("Film", res, kind, hdr, codec).filter { it.isNotEmpty() }.joinToString("."),
            url = "https://cdn.test/$id",
            origin = "Addon",
            quality = res,
            sizeBytes = Arb.long(500_000_000L..70_000_000_000L).orNull().bind(),
            score = Arb.numericDouble(0.0, 100.0).bind(),
        )
    }

    @Test
    fun sourceLegereToujoursAvantSourceLourdeAMemePlafondEtDecodeur() = runBlocking<Unit> {
        checkAll(
            props,
            Arb.list(richSource, 0..12),
            Arb.element(listOf(0, 1080, 2160)),
            Arb.element(listOf(null, 3600.0, 7200.0)),
        ) { list, maxH, dur ->
            val ranked = SourceChoice.rank(list, maxH, emptySet(), dur)
            assertEquals(list.size, ranked.size)
            assertEquals(ranked.firstOrNull(), SourceChoice.recommended(list, maxH, emptySet(), dur))
            ranked.zipWithNext().forEach { (a, b) ->
                val fitsA = maxH <= 0 || SourceChoice.heightOf(a) <= maxH
                val fitsB = maxH <= 0 || SourceChoice.heightOf(b) <= maxH
                if (fitsA == fitsB) {
                    val heavyA = SourceChoice.isHeavy(a, dur)
                    val heavyB = SourceChoice.isHeavy(b, dur)
                    assertFalse(heavyA && !heavyB, "une source lourde ne doit jamais précéder une source légère")
                    if (heavyA == heavyB) assertTrue(a.score >= b.score)
                }
            }
        }
    }

    @Test
    fun isLightweight4kImplique2160pNonRemuxEtNonLourde() = runBlocking<Unit> {
        checkAll(props, richSource, Arb.element(listOf(null, 3600.0, 7200.0))) { s, dur ->
            if (SourceChoice.isLightweight4k(s, dur)) {
                assertEquals(2160, SourceChoice.heightOf(s))
                assertFalse(SourceChoice.isRemux(s))
                assertFalse(SourceChoice.isHeavy(s, dur))
            }
        }
    }

    @Test
    fun clipWindowResteDansLesBornesDeLaVideo() = runBlocking<Unit> {
        checkAll(
            props,
            Arb.numericDouble(0.0, 7200.0),
            Arb.numericDouble(20.0, 7200.0),
            Arb.element(ClipShareLogic.DURATIONS),
            Arb.element(listOf(-10.0, -5.0, 0.0, 5.0, 10.0)),
        ) { pos, dur, len, delta ->
            val w = ClipShareLogic.rangeEndingAt(pos, dur, len)
            assertTrue(w.startSec >= 0.0)
            assertTrue(w.endSec <= dur + 1e-6)
            assertTrue(w.startSec <= w.endSec)
            assertTrue(w.lengthSec <= ClipShareLogic.MAX_SEC + 1e-6)
            val shifted = ClipShareLogic.shift(w, delta, dur)
            assertTrue(shifted.startSec >= 0.0)
            assertTrue(shifted.endSec <= dur + 1e-6)
            assertTrue(shifted.startSec <= shifted.endSec)
        }
    }

    @Test
    fun socialLogicFiltreAmisSalonsEtMessageDePartage() {
        val movie = TitleSummary("m1", MediaType.Movie, "Dune")
        val series = TitleSummary("s1", MediaType.Series, "Severance")
        val f1 = Friend("p1", Handle("Alice", "01"), "#FF5A36", PresenceStatus.Online, watching = FriendWatching(movie, positionSec = 600.0))
        val f2 = Friend("p2", Handle("Bob", "02"), "#33AAFF", PresenceStatus.Offline, watching = FriendWatching(movie, positionSec = 300.0))
        val f3 = Friend("p3", Handle("Chloé", "03"), "#22CC88", PresenceStatus.Online, favorite = true, watching = FriendWatching(series, season = 1, episode = 2, positionSec = 120.0))
        val snap = FriendsSnapshot(friends = listOf(f2, f1), household = listOf(f3))

        assertEquals(listOf(f1), PlayerSocialLogic.friendsWatching(snap, PlayRequest(movie)))
        assertEquals(listOf(f3), PlayerSocialLogic.friendsWatching(snap, PlayRequest(series, season = 1, episode = 2)))
        assertEquals(emptyList(), PlayerSocialLogic.friendsWatching(snap, PlayRequest(series, season = 1, episode = 3)))
        assertEquals(listOf(f3, f1, f2), PlayerSocialLogic.orderedFriends(snap))

        val r1 = PartyRoom("r1", "Dune", "Alice", PartyMedia(MediaType.Movie, tmdbId = "m1"), participants = 2, maxParticipants = 10)
        val rFull = PartyRoom("r2", "Dune", "Bob", PartyMedia(MediaType.Movie, tmdbId = "m1"), participants = 10, maxParticipants = 10)
        val rOther = PartyRoom("r3", "Autre", "Chloé", PartyMedia(MediaType.Movie, tmdbId = "m9"), participants = 1, maxParticipants = 10)
        assertEquals(listOf(r1), PlayerSocialLogic.roomsForTitle(listOf(r1, rFull, rOther), PlayRequest(movie)))

        val frMsg = PlayerSocialLogic.shareMessage(PlayRequest(series, 1, 2), 125.0, "/clips/c.mkv", french = true)
        assertTrue(frMsg.contains("Severance") && frMsg.contains("S1 · É2") && frMsg.contains("2:05") && frMsg.contains("/clips/c.mkv"))
        val enMsg = PlayerSocialLogic.shareMessage(PlayRequest(movie), 65.0, null, french = false)
        assertTrue(enMsg.contains("Dune") && enMsg.contains("1:05"))
    }

    @Test
    fun clipRangeLabelFormatFrEtEn() = runBlocking<Unit> {
        checkAll(props, Arb.boolean()) { fr ->
            val label = ClipShareLogic.rangeLabel(ClipWindow(85.0, 100.0), french = fr)
            assertTrue(label.contains("1:25") && label.contains("1:40") && label.contains("15 s"))
        }
    }
}
